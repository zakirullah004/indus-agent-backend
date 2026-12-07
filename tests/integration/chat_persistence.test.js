/**
 * Phase 2B Integration Tests: Persistent Chat Query Flow, Cross-Restart Context & Fault Resilience
 * Tests:
 * - Anonymous backward compatibility (no MongoDB required, unchanged response flow)
 * - Authenticated chat query creates conversation + title + saves user & assistant messages with metadata
 * - Follow-up turn resolves context from MongoDB without duplication (and survives simulated backend restart)
 * - Ownership (404) enforcement when querying another visitor's or deleted conversationId
 * - Graceful non-fatal degradation when MongoDB fails mid-chat (persisted: false + persistenceWarning)
 * - Partial persistence when LLM generation fails (saves error status without polluting future RAG context)
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import { ObjectId } from 'mongodb';
import { errorHandler } from '../../src/middleware/errorHandler.js';
import { createVisitorRouter } from '../../src/routes/visitorRoutes.js';
import { createConversationRouter } from '../../src/routes/conversationRoutes.js';
import { createChatRouter } from '../../src/routes/chatRoutes.js';
import { SessionManager } from '../../src/retrieval/sessionManager.js';
import { DatabaseUnavailableError, closeDb } from '../../src/db/mongoClient.js';
import { defaultLlmProvider, LLMTimeoutError } from '../../src/generation/llmProvider.js';

test.after(async () => {
  await closeDb();
});

function matchesFilter(doc, filter = {}) {
  for (const [key, cond] of Object.entries(filter)) {
    const val = doc[key];
    if (cond && typeof cond === 'object' && !Array.isArray(cond) && !(cond instanceof Date) && !(cond instanceof ObjectId)) {
      if ('$ne' in cond && val === cond.$ne) return false;
      if ('$gt' in cond && !(val > cond.$gt)) return false;
      continue;
    }
    if (cond instanceof ObjectId || val instanceof ObjectId) {
      if (String(val) !== String(cond)) return false;
    } else if (val !== cond) {
      return false;
    }
  }
  return true;
}

function createMockCollection() {
  const docs = [];
  return {
    docs,
    async insertOne(doc) {
      docs.push({ ...doc });
      return { acknowledged: true, insertedId: doc._id };
    },
    async findOne(filter) {
      return docs.find((d) => matchesFilter(d, filter)) || null;
    },
    find(filter = {}) {
      let result = docs.filter((d) => matchesFilter(d, filter));
      let skipCount = 0;
      let limitCount = result.length;

      const cursor = {
        sort(sortSpec) {
          const entries = Object.entries(sortSpec);
          result = [...result].sort((a, b) => {
            for (const [field, dir] of entries) {
              const av = a[field] instanceof Date ? a[field].getTime() : a[field];
              const bv = b[field] instanceof Date ? b[field].getTime() : b[field];
              if (av !== bv) {
                return dir >= 0 ? (av > bv ? 1 : -1) : (av < bv ? 1 : -1);
              }
            }
            return 0;
          });
          return cursor;
        },
        skip(n) {
          skipCount = n;
          return cursor;
        },
        limit(n) {
          limitCount = n;
          return cursor;
        },
        async toArray() {
          return result.slice(skipCount, skipCount + limitCount).map((d) => ({ ...d }));
        },
      };
      return cursor;
    },
    async countDocuments(filter = {}) {
      return docs.filter((d) => matchesFilter(d, filter)).length;
    },
    async updateOne(filter, update) {
      const idx = docs.findIndex((d) => matchesFilter(d, filter));
      if (idx === -1) return { matchedCount: 0, modifiedCount: 0 };
      if (update.$set) Object.assign(docs[idx], update.$set);
      if (update.$inc) {
        for (const [k, delta] of Object.entries(update.$inc)) {
          docs[idx][k] = (docs[idx][k] || 0) + delta;
        }
      }
      return { matchedCount: 1, modifiedCount: 1 };
    },
    async deleteOne(filter) {
      const idx = docs.findIndex((d) => matchesFilter(d, filter));
      if (idx === -1) return { deletedCount: 0 };
      docs.splice(idx, 1);
      return { deletedCount: 1 };
    },
  };
}

function extractCookiePair(setCookieHeader) {
  return setCookieHeader ? setCookieHeader.split(';')[0].trim() : null;
}

async function createAppServer({ visitorCol, convCol, msgCol, sessionManager, failConvWrites = false, failMsgWrites = false } = {}) {
  const testApp = express();
  testApp.use(express.json());
  testApp.use(
    '/api/visitors',
    createVisitorRouter({
      getCollection: async () => visitorCol,
      rateLimitOptions: { max: 50, windowMs: 60_000 },
    })
  );
  testApp.use(
    '/api/conversations',
    createConversationRouter({
      getVisitorCollection: async () => visitorCol,
      getConvCollection: async () => convCol,
      getMsgCollection: async () => msgCol,
      sessionManager,
    })
  );
  testApp.use(
    '/api/chat',
    createChatRouter({
      getVisitorCollection: async () => visitorCol,
      getConvCollection: async () => {
        if (failConvWrites) throw new DatabaseUnavailableError('MongoDB connection lost');
        return convCol;
      },
      getMsgCollection: async () => {
        if (failMsgWrites) throw new DatabaseUnavailableError('MongoDB message write failed');
        return msgCol;
      },
      sessionManager,
    })
  );
  testApp.use(errorHandler);

  const server = http.createServer(testApp);
  await new Promise((resolve) => server.listen(0, resolve));
  return { server, baseUrl: `http://127.0.0.1:${server.address().port}` };
}

test('Chat Persistence - Anonymous caller preserves existing stateless/session behavior without MongoDB', async () => {
  const visitorCol = createMockCollection();
  const convCol = createMockCollection();
  const msgCol = createMockCollection();
  const sessionManager = new SessionManager();

  const { server, baseUrl } = await createAppServer({
    visitorCol,
    convCol,
    msgCol,
    sessionManager,
  });

  try {
    const res = await fetch(`${baseUrl}/api/chat/query`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: 'How do I apply for admission?' }),
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.success, true);
    assert.equal(body.persisted, false);
    assert.ok(body.sessionId);
    assert.equal(convCol.docs.length, 0);
    assert.equal(msgCol.docs.length, 0);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('Chat Persistence - New conversation creation, RAG persistence, follow-up across simulated restart & ownership check', async () => {
  const visitorCol = createMockCollection();
  const convCol = createMockCollection();
  const msgCol = createMockCollection();

  const originalGenerate = defaultLlmProvider.generate.bind(defaultLlmProvider);
  let capturedPrompts = [];
  defaultLlmProvider.generate = async ({ userPrompt }) => {
    capturedPrompts.push(userPrompt);
    return {
      text: 'The BS Computer Science tuition fee and credit hours at Indus University are documented in [Source 1]. [https://www.indus.edu.pk/bscs.php]',
      model: 'mock-gemini-test',
      durationMs: 25,
    };
  };

  let server1;
  let server2;
  try {
    const s1 = await createAppServer({
      visitorCol,
      convCol,
      msgCol,
      sessionManager: new SessionManager(),
    });
    server1 = s1.server;

    const gateA = await fetch(`${s1.baseUrl}/api/visitors/gate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'persist.student@indus.edu.pk' }),
    });
    const cookieA = extractCookiePair(gateA.headers.get('set-cookie'));

    const gateB = await fetch(`${s1.baseUrl}/api/visitors/gate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'other.student@indus.edu.pk' }),
    });
    const cookieB = extractCookiePair(gateB.headers.get('set-cookie'));

    // Turn 1: Authenticated user asks new RAG query without conversationId -> creates conversation + saves turns
    const q1 = await fetch(`${s1.baseUrl}/api/chat/query`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieA },
      body: JSON.stringify({ query: 'What is the fee of BS Computer Science?' }),
    });
    assert.equal(q1.status, 200);
    const q1Body = await q1.json();
    assert.equal(q1Body.success, true);
    assert.equal(q1Body.persisted, true);
    assert.ok(q1Body.conversationId);
    assert.equal(convCol.docs.length, 1);
    assert.equal(convCol.docs[0].title, 'What is the fee of BS Computer Science');
    assert.equal(convCol.docs[0].messageCount, 2);
    assert.equal(convCol.docs[0].activeProgram, 'BS Computer Science BSCS');
    assert.equal(msgCol.docs.length, 2);
    assert.equal(msgCol.docs[0].role, 'user');
    assert.equal(msgCol.docs[1].role, 'assistant');
    assert.ok(Array.isArray(msgCol.docs[1].suggestions));

    // Visitor B trying to post to Visitor A's conversationId gets 404
    const idorChat = await fetch(`${s1.baseUrl}/api/chat/query`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieB },
      body: JSON.stringify({
        conversationId: q1Body.conversationId,
        query: 'And what is its duration?',
      }),
    });
    assert.equal(idorChat.status, 404);

    // Simulate backend restart: close server1, spin up server2 with brand new empty SessionManager
    await new Promise((resolve) => server1.close(resolve));
    server1 = null;

    const freshSessionManager = new SessionManager();
    const s2 = await createAppServer({
      visitorCol,
      convCol,
      msgCol,
      sessionManager: freshSessionManager,
    });
    server2 = s2.server;

    // Turn 2 after restart: Follow-up query omits program name; context must reload from MongoDB
    capturedPrompts = [];
    const q2 = await fetch(`${s2.baseUrl}/api/chat/query`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieA },
      body: JSON.stringify({
        conversationId: q1Body.conversationId,
        query: 'What is its duration?',
      }),
    });
    assert.equal(q2.status, 200);
    const q2Body = await q2.json();
    assert.equal(q2Body.persisted, true);
    assert.equal(q2Body.activeProgram, 'BS Computer Science BSCS');
    assert.ok(q2Body.contextualizedQuery?.includes('BS Computer Science'));
    assert.ok(
      capturedPrompts[0].includes('What is the fee of BS Computer Science?'),
      'Follow-up prompt must receive persisted Turn 1 context after restart'
    );

    // Verify GET /api/conversations/:id/messages reflects all 4 persisted messages cleanly
    const msgsRes = await fetch(`${s2.baseUrl}/api/conversations/${q1Body.conversationId}/messages`, {
      headers: { Cookie: cookieA },
    });
    assert.equal(msgsRes.status, 200);
    const msgsBody = await msgsRes.json();
    assert.equal(msgsBody.messages.length, 4);
    assert.equal(msgsBody.conversation.messageCount, 4);
  } finally {
    defaultLlmProvider.generate = originalGenerate;
    if (server1) await new Promise((resolve) => server1.close(resolve));
    if (server2) await new Promise((resolve) => server2.close(resolve));
  }
});

test('Chat Persistence - DB write failure does not crash chat response and reports persisted: false', async () => {
  const visitorCol = createMockCollection();
  const convCol = createMockCollection();
  const msgCol = createMockCollection();

  const { server, baseUrl } = await createAppServer({
    visitorCol,
    convCol,
    msgCol,
    sessionManager: new SessionManager(),
    failMsgWrites: true,
  });

  try {
    const gate = await fetch(`${baseUrl}/api/visitors/gate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'resilient@indus.edu.pk' }),
    });
    const cookie = extractCookiePair(gate.headers.get('set-cookie'));

    const res = await fetch(`${baseUrl}/api/chat/query`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ query: 'How do I apply for admission?' }),
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.success, true);
    assert.ok(body.answer.length > 0);
    assert.equal(body.persisted, false);
    assert.ok(body.persistenceWarning);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('Chat Persistence - LLM error saves user message & assistant error record without polluting future RAG context', async () => {
  const visitorCol = createMockCollection();
  const convCol = createMockCollection();
  const msgCol = createMockCollection();
  const sessionManager = new SessionManager();

  const originalGenerate = defaultLlmProvider.generate.bind(defaultLlmProvider);
  let shouldFail = true;
  let capturedPrompts = [];
  defaultLlmProvider.generate = async ({ userPrompt }) => {
    capturedPrompts.push(userPrompt);
    if (shouldFail) {
      throw new LLMTimeoutError(12000);
    }
    return {
      text: 'BS Computer Science spans 4 years (8 semesters) at Indus University. [https://www.indus.edu.pk/bscs.php]',
      model: 'mock-gemini-test',
      durationMs: 20,
    };
  };

  const { server, baseUrl } = await createAppServer({
    visitorCol,
    convCol,
    msgCol,
    sessionManager,
  });

  try {
    const gate = await fetch(`${baseUrl}/api/visitors/gate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'error.recovery@indus.edu.pk' }),
    });
    const cookie = extractCookiePair(gate.headers.get('set-cookie'));

    const errRes = await fetch(`${baseUrl}/api/chat/query`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ query: 'What is the fee of BS Computer Science?' }),
    });
    assert.equal(errRes.status, 504);
    const errBody = await errRes.json();
    assert.equal(errBody.persisted, true);
    assert.equal(msgCol.docs.length, 2);
    assert.equal(msgCol.docs[0].role, 'user');
    assert.equal(msgCol.docs[1].role, 'assistant');
    assert.equal(msgCol.docs[1].status, 'error');

    // Recovery turn: LLM error message must NOT be injected into future RAG prompt context
    shouldFail = false;
    capturedPrompts = [];
    const okRes = await fetch(`${baseUrl}/api/chat/query`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        conversationId: errBody.conversationId,
        query: 'Tell me the duration of BS Computer Science',
      }),
    });
    assert.equal(okRes.status, 200);
    assert.ok(!capturedPrompts[0].includes('timed out'), 'Previous error message must not pollute RAG prompt context');
  } finally {
    defaultLlmProvider.generate = originalGenerate;
    await new Promise((resolve) => server.close(resolve));
  }
});
