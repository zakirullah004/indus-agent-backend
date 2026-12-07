/**
 * Integration Tests: Same-Browser Visitor Account Switching & History Restoration
 * Verifies:
 * - Visitor A creates conversations -> logs out -> Visitor B enters Email B -> sees only B's chats
 * - Visitor B creates conversations -> switches back to Email A in SAME browser -> restores Email A's chats
 * - Switching back to Email B preserves B's chats cleanly
 * - Captured logged-out session cookie cannot be replayed
 * - Different browser (without Browser 1's HttpOnly iu_browser_id cookie) entering Email A gets isolated empty history
 * - IDOR cross-visitor conversation access fails with 404
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import { ObjectId } from 'mongodb';
import { errorHandler } from '../../src/middleware/errorHandler.js';
import { createVisitorRouter } from '../../src/routes/visitorRoutes.js';
import { createConversationRouter } from '../../src/routes/conversationRoutes.js';
import { closeDb } from '../../src/db/mongoClient.js';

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
  };
}

class CookieJar {
  constructor() {
    this.map = new Map();
  }
  applySetCookie(headers) {
    const rawList = typeof headers.getSetCookie === 'function'
      ? headers.getSetCookie()
      : (headers.get('set-cookie') ? [headers.get('set-cookie')] : []);
    for (const raw of rawList) {
      if (!raw) continue;
      const first = raw.split(';')[0];
      const eq = first.indexOf('=');
      if (eq <= 0) continue;
      const name = first.slice(0, eq).trim();
      const val = first.slice(eq + 1).trim();
      if (!val || /Expires=Thu, 01 Jan 1970/i.test(raw)) {
        this.map.delete(name);
      } else {
        this.map.set(name, val);
      }
    }
  }
  header() {
    return Array.from(this.map.entries()).map(([k, v]) => `${k}=${v}`).join('; ');
  }
}

test('Same-browser visitor switching restores prior histories without leaking across browsers or exposing tokens', async () => {
  const visitorCol = createMockCollection();
  const convCol = createMockCollection();
  const msgCol = createMockCollection();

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
    })
  );
  testApp.use(errorHandler);

  const server = http.createServer(testApp);
  await new Promise((resolve) => server.listen(0, resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  try {
    const browser1 = new CookieJar();
    const browser2 = new CookieJar();

    // 1. Browser 1 submits Email A -> creates 2 conversations
    const gateA1 = await fetch(`${baseUrl}/api/visitors/gate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'emaila@indus.edu.pk' }),
    });
    assert.equal(gateA1.status, 201);
    browser1.applySetCookie(gateA1.headers);
    assert.ok(browser1.map.has('iu_visitor_token'));
    assert.ok(browser1.map.has('iu_browser_id'));
    const bodyA1 = await gateA1.json();
    assert.equal('rawToken' in bodyA1, false);
    assert.equal('tokenHash' in bodyA1.visitor, false);
    const visitorIdA = bodyA1.visitor.visitorId;
    const oldTokenA = browser1.map.get('iu_visitor_token');

    for (const title of ['Email A Chat 1', 'Email A Chat 2']) {
      const cRes = await fetch(`${baseUrl}/api/conversations`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: browser1.header() },
        body: JSON.stringify({ title }),
      });
      assert.equal(cRes.status, 201);
    }

    const listA = await (await fetch(`${baseUrl}/api/conversations`, {
      headers: { Cookie: browser1.header() },
    })).json();
    assert.equal(listA.conversations.length, 2);
    const convAId = listA.conversations[0].conversationId;

    // 2. Switch (logout) -> clears iu_visitor_token, keeps iu_browser_id, invalidates oldTokenA
    const logout1 = await fetch(`${baseUrl}/api/visitors/logout`, {
      method: 'POST',
      headers: { Cookie: browser1.header() },
    });
    assert.equal(logout1.status, 200);
    browser1.applySetCookie(logout1.headers);
    assert.equal(browser1.map.has('iu_visitor_token'), false);
    assert.equal(browser1.map.has('iu_browser_id'), true, 'Browser anchor must survive switch/logout');

    // Old captured session cookie must be rejected
    const replayOldA = await fetch(`${baseUrl}/api/visitors/me`, {
      headers: { Cookie: `iu_visitor_token=${oldTokenA}` },
    });
    assert.equal(replayOldA.status, 401);

    // 3. Browser 1 enters Email B -> isolated from Email A -> creates 1 conversation
    const gateB = await fetch(`${baseUrl}/api/visitors/gate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: browser1.header() },
      body: JSON.stringify({ email: 'emailb@indus.edu.pk' }),
    });
    assert.equal(gateB.status, 201);
    browser1.applySetCookie(gateB.headers);
    const bodyB = await gateB.json();
    assert.notEqual(bodyB.visitor.visitorId, visitorIdA);

    const listBEmpty = await (await fetch(`${baseUrl}/api/conversations`, {
      headers: { Cookie: browser1.header() },
    })).json();
    assert.equal(listBEmpty.conversations.length, 0);

    // IDOR attempt by B on A's conversation fails with 404
    const idorRes = await fetch(`${baseUrl}/api/conversations/${convAId}/messages`, {
      headers: { Cookie: browser1.header() },
    });
    assert.equal(idorRes.status, 404);

    const createB = await fetch(`${baseUrl}/api/conversations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: browser1.header() },
      body: JSON.stringify({ title: 'Email B Chat 1' }),
    });
    assert.equal(createB.status, 201);

    // 4. Switch back to Email A in Browser 1 -> restores visitorIdA and original 2 conversations
    const logout2 = await fetch(`${baseUrl}/api/visitors/logout`, {
      method: 'POST',
      headers: { Cookie: browser1.header() },
    });
    browser1.applySetCookie(logout2.headers);

    const gateAReturn = await fetch(`${baseUrl}/api/visitors/gate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: browser1.header() },
      body: JSON.stringify({ email: 'emaila@indus.edu.pk' }),
    });
    assert.equal(gateAReturn.status, 200);
    browser1.applySetCookie(gateAReturn.headers);
    const returnBody = await gateAReturn.json();
    assert.equal(returnBody.visitor.visitorId, visitorIdA);

    const listARestored = await (await fetch(`${baseUrl}/api/conversations`, {
      headers: { Cookie: browser1.header() },
    })).json();
    assert.equal(listARestored.conversations.length, 2);
    assert.ok(listARestored.conversations.every((c) => c.title.startsWith('Email A')));

    // 5. Switch back to Email B -> confirms B's conversation is still intact
    const logout3 = await fetch(`${baseUrl}/api/visitors/logout`, {
      method: 'POST',
      headers: { Cookie: browser1.header() },
    });
    browser1.applySetCookie(logout3.headers);

    const gateBReturn = await fetch(`${baseUrl}/api/visitors/gate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: browser1.header() },
      body: JSON.stringify({ email: 'emailb@indus.edu.pk' }),
    });
    assert.equal(gateBReturn.status, 200);
    browser1.applySetCookie(gateBReturn.headers);
    const listBRestored = await (await fetch(`${baseUrl}/api/conversations`, {
      headers: { Cookie: browser1.header() },
    })).json();
    assert.equal(listBRestored.conversations.length, 1);
    assert.equal(listBRestored.conversations[0].title, 'Email B Chat 1');

    // 6. Browser 2 enters Email A without Browser 1's cookie -> must get brand-new isolated identity & 0 chats
    const gateBrowser2 = await fetch(`${baseUrl}/api/visitors/gate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'emaila@indus.edu.pk' }),
    });
    assert.equal(gateBrowser2.status, 201);
    browser2.applySetCookie(gateBrowser2.headers);
    const bodyBrowser2 = await gateBrowser2.json();
    assert.notEqual(bodyBrowser2.visitor.visitorId, visitorIdA);

    const listBrowser2 = await (await fetch(`${baseUrl}/api/conversations`, {
      headers: { Cookie: browser2.header() },
    })).json();
    assert.equal(listBrowser2.conversations.length, 0);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
