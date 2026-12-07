/**
 * Phase 2A Integration Tests: Visitor Gate, HttpOnly Cookie Auth, Rate Limiting, CORS & DB Resilience
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import { createCorsMiddleware } from '../../src/app.js';
import { errorHandler } from '../../src/middleware/errorHandler.js';
import { createVisitorRouter } from '../../src/routes/visitorRoutes.js';
import { DatabaseUnavailableError, closeDb } from '../../src/db/mongoClient.js';
import healthRoutes from '../../src/routes/healthRoutes.js';

test.after(async () => {
  await closeDb();
});

function createMockCollection() {
  const docs = [];
  return {
    docs,
    async insertOne(doc) {
      docs.push({ ...doc });
      return { acknowledged: true, insertedId: doc._id };
    },
    async findOne(query) {
      return (
        docs.find((d) => {
          if (query.tokenHash && d.tokenHash !== query.tokenHash) return false;
          if (query.expiresAt?.$gt && !(d.expiresAt > query.expiresAt.$gt)) return false;
          return true;
        }) || null
      );
    },
    async updateOne(filter, update) {
      const idx = docs.findIndex((d) => String(d._id) === String(filter._id));
      if (idx === -1) return { matchedCount: 0, modifiedCount: 0 };
      Object.assign(docs[idx], update.$set || {});
      return { matchedCount: 1, modifiedCount: 1 };
    },
    async deleteOne(filter) {
      const idx = docs.findIndex((d) => d.tokenHash === filter.tokenHash);
      if (idx === -1) return { deletedCount: 0 };
      docs.splice(idx, 1);
      return { deletedCount: 1 };
    },
  };
}

function extractCookiePair(setCookieHeader) {
  if (!setCookieHeader) return null;
  const firstSegment = setCookieHeader.split(';')[0];
  return firstSegment ? firstSegment.trim() : null;
}

async function createTestServer(routerOptions) {
  const testApp = express();
  testApp.use(createCorsMiddleware('http://localhost:3000'));
  testApp.use(express.json());
  testApp.use('/api/visitors', createVisitorRouter(routerOptions));
  testApp.use('/api/health', healthRoutes);
  testApp.use(errorHandler);

  const server = http.createServer(testApp);
  await new Promise((resolve) => server.listen(0, resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  return { server, baseUrl };
}

test('Visitor Gate & Cookie Auth - Full lifecycle, HttpOnly cookie, duplicate email isolation, logout', async () => {
  const mockCol = createMockCollection();
  const { server, baseUrl } = await createTestServer({
    getCollection: async () => mockCol,
    rateLimitOptions: { max: 20, windowMs: 60_000 },
  });

  try {
    // 1. Invalid email rejected cleanly with 400 and no cookie
    const badRes = await fetch(`${baseUrl}/api/visitors/gate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'not-valid-email' }),
    });
    assert.equal(badRes.status, 400);
    const badBody = await badRes.json();
    assert.equal(badBody.success, false);
    assert.equal(badBody.error, 'INVALID_EMAIL');
    assert.equal(badRes.headers.get('set-cookie'), null);

    // 2. Unauthenticated /me returns 401
    const unauthRes = await fetch(`${baseUrl}/api/visitors/me`);
    assert.equal(unauthRes.status, 401);
    const unauthBody = await unauthRes.json();
    assert.equal(unauthBody.authenticated, false);
    assert.equal(unauthBody.error, 'VISITOR_AUTH_REQUIRED');

    // 3. Browser A enters valid email -> 201 + HttpOnly cookie, no raw token in JSON
    const gateA = await fetch(`${baseUrl}/api/visitors/gate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'http://localhost:3000',
      },
      body: JSON.stringify({ email: '  Student.One@Indus.EDU.PK ' }),
    });
    assert.equal(gateA.status, 201);
    assert.equal(gateA.headers.get('access-control-allow-origin'), 'http://localhost:3000');
    assert.equal(gateA.headers.get('access-control-allow-credentials'), 'true');

    const setCookieA = gateA.headers.get('set-cookie') || '';
    assert.ok(setCookieA.includes('iu_visitor_token='), 'Must set iu_visitor_token cookie');
    assert.ok(/HttpOnly/i.test(setCookieA), 'Cookie must have HttpOnly flag');
    assert.ok(/SameSite=Lax/i.test(setCookieA), 'Cookie must have SameSite=Lax');

    const bodyA = await gateA.json();
    assert.equal(bodyA.success, true);
    assert.equal(bodyA.visitor.email, 'student.one@indus.edu.pk');
    assert.ok(bodyA.visitor.visitorId);
    assert.equal('rawToken' in bodyA, false);
    assert.equal('tokenHash' in bodyA.visitor, false);

    const cookieA = extractCookiePair(setCookieA);
    const rawTokenA = cookieA.split('=')[1];

    // 4. Bearer token in Authorization header MUST NOT be accepted (HttpOnly cookie only)
    const bearerRes = await fetch(`${baseUrl}/api/visitors/me`, {
      headers: { Authorization: `Bearer ${rawTokenA}` },
    });
    assert.equal(bearerRes.status, 401);

    // 5. Returning Browser A authenticates via cookie
    const meA = await fetch(`${baseUrl}/api/visitors/me`, {
      headers: { Cookie: cookieA },
    });
    assert.equal(meA.status, 200);
    const meBodyA = await meA.json();
    assert.equal(meBodyA.authenticated, true);
    assert.equal(meBodyA.visitor.visitorId, bodyA.visitor.visitorId);
    assert.equal(meBodyA.visitor.email, 'student.one@indus.edu.pk');

    // 6. Browser B submits the SAME email without a cookie -> gets an isolated separate visitor identity
    const gateB = await fetch(`${baseUrl}/api/visitors/gate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'student.one@indus.edu.pk' }),
    });
    assert.equal(gateB.status, 201);
    const bodyB = await gateB.json();
    const cookieB = extractCookiePair(gateB.headers.get('set-cookie') || '');
    assert.notEqual(bodyB.visitor.visitorId, bodyA.visitor.visitorId);
    assert.notEqual(cookieB, cookieA);

    // 7. Browser A re-submitting same email with valid cookie preserves visitorId (200)
    const repeatA = await fetch(`${baseUrl}/api/visitors/gate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: cookieA,
      },
      body: JSON.stringify({ email: 'student.one@indus.edu.pk' }),
    });
    assert.equal(repeatA.status, 200);
    const repeatBodyA = await repeatA.json();
    assert.equal(repeatBodyA.visitor.visitorId, bodyA.visitor.visitorId);

    // 8. Logout clears cookie and revokes server-side token hash
    const logoutA = await fetch(`${baseUrl}/api/visitors/logout`, {
      method: 'POST',
      headers: { Cookie: cookieA },
    });
    assert.equal(logoutA.status, 200);
    const clearHeader = logoutA.headers.get('set-cookie') || '';
    assert.ok(clearHeader.includes('iu_visitor_token=;'), 'Must clear cookie value');

    // Replaying revoked cookie must return 401
    const replayA = await fetch(`${baseUrl}/api/visitors/me`, {
      headers: { Cookie: cookieA },
    });
    assert.equal(replayA.status, 401);

    // Browser B session remains unaffected by Browser A logout
    const meB = await fetch(`${baseUrl}/api/visitors/me`, {
      headers: { Cookie: cookieB },
    });
    assert.equal(meB.status, 200);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('Visitor Gate - Rate limiting enforces 429', async () => {
  const mockCol = createMockCollection();
  const { server, baseUrl } = await createTestServer({
    getCollection: async () => mockCol,
    rateLimitOptions: { max: 2, windowMs: 60_000 },
  });

  try {
    for (let i = 0; i < 2; i++) {
      const r = await fetch(`${baseUrl}/api/visitors/gate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: `user${i}@indus.edu.pk` }),
      });
      assert.equal(r.status, 201);
    }

    const limited = await fetch(`${baseUrl}/api/visitors/gate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'user3@indus.edu.pk' }),
    });
    assert.equal(limited.status, 429);
    const body = await limited.json();
    assert.equal(body.error, 'RATE_LIMITED');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('Visitor Gate & Health - Graceful 503 when MongoDB unavailable without leaking URI', async () => {
  const { server, baseUrl } = await createTestServer({
    getCollection: async () => {
      throw new DatabaseUnavailableError('MongoDB connection refused at mongodb+srv://secret:pass@cluster0');
    },
    rateLimitOptions: { max: 20, windowMs: 60_000 },
  });

  try {
    const res = await fetch(`${baseUrl}/api/visitors/gate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'student@indus.edu.pk' }),
    });
    assert.equal(res.status, 503);
    const body = await res.json();
    assert.equal(body.success, false);
    assert.equal(body.error, 'DATABASE_UNAVAILABLE');
    assert.ok(!JSON.stringify(body).includes('mongodb+srv'), 'Must never leak connection string');
    assert.ok(!JSON.stringify(body).includes('secret:pass'), 'Must never leak credentials');

    // Sanitized /api/health check
    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    const healthBody = await healthRes.json();
    assert.equal(healthBody.status, 'ok');
    assert.equal(healthBody.components?.database?.type, 'mongodb');
    assert.ok(['healthy', 'disconnected', 'unconfigured'].includes(healthBody.components?.database?.status));
    assert.ok(!JSON.stringify(healthBody).includes('mongodb+srv'), 'Health must never leak connection string');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
