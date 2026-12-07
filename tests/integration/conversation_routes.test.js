/**
 * Phase 2B Integration Tests: Conversation History REST API & Ownership Security
 * Tests cookie auth enforcement, creation, listing, message retrieval, IDOR isolation,
 * soft deletion + session cleanup, CORS DELETE preflight, and DB unavailability.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import { ObjectId } from 'mongodb';
import { createCorsMiddleware } from '../../src/app.js';
import { errorHandler } from '../../src/middleware/errorHandler.js';
import { createVisitorRouter } from '../../src/routes/visitorRoutes.js';
import { createConversationRouter } from '../../src/routes/conversationRoutes.js';
import { SessionManager } from '../../src/retrieval/sessionManager.js';
import { DatabaseUnavailableError, closeDb } from '../../src/db/mongoClient.js';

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
  if (!setCookieHeader) return null;
  return setCookieHeader.split(';')[0].trim();
}

async function createTestServer({ visitorCol, convCol, msgCol, sessionManager, failConvDb = false } = {}) {
  const testApp = express();
  testApp.use(createCorsMiddleware('http://localhost:3000'));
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
      getConvCollection: async () => {
        if (failConvDb) throw new DatabaseUnavailableError('Simulated MongoDB outage');
        return convCol;
      },
      getMsgCollection: async () => msgCol,
      sessionManager,
    })
  );
  testApp.use(errorHandler);

  const server = http.createServer(testApp);
  await new Promise((resolve) => server.listen(0, resolve));
  return { server, baseUrl: `http://127.0.0.1:${server.address().port}` };
}

test('Conversation Routes - Unauthenticated 401 enforcement & CORS DELETE preflight', async () => {
  const { server, baseUrl } = await createTestServer({
    visitorCol: createMockCollection(),
    convCol: createMockCollection(),
    msgCol: createMockCollection(),
  });

  try {
    // Preflight must allow DELETE for authenticated cross-origin history removal
    const preflight = await fetch(`${baseUrl}/api/conversations/test-id`, {
      method: 'OPTIONS',
      headers: {
        Origin: 'http://localhost:3000',
        'Access-Control-Request-Method': 'DELETE',
      },
    });
    assert.equal(preflight.status, 204);
    assert.ok(preflight.headers.get('access-control-allow-methods')?.includes('DELETE'));
    assert.equal(preflight.headers.get('access-control-allow-credentials'), 'true');

    // All endpoints reject missing cookie with 401
    for (const [method, path] of [
      ['POST', '/api/conversations'],
      ['GET', '/api/conversations'],
      ['GET', '/api/conversations/some-id/messages'],
      ['DELETE', '/api/conversations/some-id'],
    ]) {
      const res = await fetch(`${baseUrl}${path}`, { method });
      assert.equal(res.status, 401, `${method} ${path} must return 401 without cookie`);
    }

    // Invalid cookie also rejected
    const forged = await fetch(`${baseUrl}/api/conversations`, {
      headers: { Cookie: 'iu_visitor_token=forged_invalid_token_value' },
    });
    assert.equal(forged.status, 401);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('Conversation Routes - Lifecycle, IDOR cross-visitor isolation, validation, and soft delete', async () => {
  const visitorCol = createMockCollection();
  const convCol = createMockCollection();
  const msgCol = createMockCollection();
  const sessionManager = new SessionManager();

  const { server, baseUrl } = await createTestServer({
    visitorCol,
    convCol,
    msgCol,
    sessionManager,
  });

  try {
    // Gate Visitor A and Visitor B (even using same email in different browsers -> separate identities)
    const gateA = await fetch(`${baseUrl}/api/visitors/gate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'student@indus.edu.pk' }),
    });
    const cookieA = extractCookiePair(gateA.headers.get('set-cookie'));

    const gateB = await fetch(`${baseUrl}/api/visitors/gate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'student@indus.edu.pk' }),
    });
    const cookieB = extractCookiePair(gateB.headers.get('set-cookie'));

    // Validation: overly long title returns 400
    const badTitle = await fetch(`${baseUrl}/api/conversations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieA },
      body: JSON.stringify({ title: 'a'.repeat(101) }),
    });
    assert.equal(badTitle.status, 400);

    // Visitor A creates two conversations
    const create1 = await fetch(`${baseUrl}/api/conversations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieA },
      body: JSON.stringify({ title: 'BSCS Fee Inquiry' }),
    });
    assert.equal(create1.status, 201);
    const body1 = await create1.json();
    assert.equal(body1.success, true);
    assert.equal(body1.conversation.title, 'BSCS Fee Inquiry');

    const convId1 = body1.conversation.conversationId;
    sessionManager.addTurn(convId1, 'old q', 'old a');

    // Seed chronological messages directly in msgCol for Visitor A's conversation
    const visitorADoc = visitorCol.docs[0];
    await msgCol.insertOne({
      _id: new ObjectId(),
      messageId: 'm1',
      conversationId: convId1,
      visitorId: visitorADoc._id,
      role: 'user',
      content: 'What is the fee of BSCS?',
      timestamp: new Date(Date.now() - 2000),
      status: 'sent',
    });
    await msgCol.insertOne({
      _id: new ObjectId(),
      messageId: 'm2',
      conversationId: convId1,
      visitorId: visitorADoc._id,
      role: 'assistant',
      content: 'BSCS fee details are on the portal.',
      timestamp: new Date(Date.now() - 1000),
      status: 'supported',
      citedSources: ['https://www.indus.edu.pk/bscs.php'],
      suggestions: ['What are admission requirements?'],
    });

    // Visitor A lists conversations and fetches messages
    const listA = await fetch(`${baseUrl}/api/conversations`, {
      headers: { Cookie: cookieA },
    });
    assert.equal(listA.status, 200);
    const listABody = await listA.json();
    assert.equal(listABody.conversations.length, 1);
    assert.equal(listABody.conversations[0].conversationId, convId1);

    const msgsA = await fetch(`${baseUrl}/api/conversations/${convId1}/messages`, {
      headers: { Cookie: cookieA },
    });
    assert.equal(msgsA.status, 200);
    const msgsABody = await msgsA.json();
    assert.equal(msgsABody.messages.length, 2);
    assert.equal(msgsABody.messages[0].role, 'user');
    assert.equal(msgsABody.messages[1].role, 'assistant');
    assert.deepEqual(msgsABody.messages[1].citedSources, ['https://www.indus.edu.pk/bscs.php']);

    // Visitor B (same email, different browser) sees empty list and gets 404 on IDOR access/delete
    const listB = await fetch(`${baseUrl}/api/conversations`, {
      headers: { Cookie: cookieB },
    });
    assert.equal(listB.status, 200);
    assert.equal((await listB.json()).conversations.length, 0);

    const idorRead = await fetch(`${baseUrl}/api/conversations/${convId1}/messages`, {
      headers: { Cookie: cookieB },
    });
    assert.equal(idorRead.status, 404);

    const idorDelete = await fetch(`${baseUrl}/api/conversations/${convId1}`, {
      method: 'DELETE',
      headers: { Cookie: cookieB },
    });
    assert.equal(idorDelete.status, 404);

    // Visitor A soft-deletes conversation -> clears SessionManager mirror -> returns 404 afterwards
    const delA = await fetch(`${baseUrl}/api/conversations/${convId1}`, {
      method: 'DELETE',
      headers: { Cookie: cookieA },
    });
    assert.equal(delA.status, 200);
    assert.equal(sessionManager.getHistory(convId1).length, 0);

    const afterDelMsgs = await fetch(`${baseUrl}/api/conversations/${convId1}/messages`, {
      headers: { Cookie: cookieA },
    });
    assert.equal(afterDelMsgs.status, 404);

    const listAAfterDel = await fetch(`${baseUrl}/api/conversations`, {
      headers: { Cookie: cookieA },
    });
    assert.equal((await listAAfterDel.json()).conversations.length, 0);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('Conversation Routes - Sanitized 503 when MongoDB is unavailable', async () => {
  const visitorCol = createMockCollection();
  const { server, baseUrl } = await createTestServer({
    visitorCol,
    convCol: createMockCollection(),
    msgCol: createMockCollection(),
    failConvDb: true,
  });

  try {
    const gate = await fetch(`${baseUrl}/api/visitors/gate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'user@indus.edu.pk' }),
    });
    const cookie = extractCookiePair(gate.headers.get('set-cookie'));

    const res = await fetch(`${baseUrl}/api/conversations`, {
      headers: { Cookie: cookie },
    });
    assert.equal(res.status, 503);
    const body = await res.json();
    assert.equal(body.code, 'DATABASE_UNAVAILABLE');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
