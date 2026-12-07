/**
 * Phase 2A Unit Tests: Visitors Repository, Email Validation, Token Hashing & Isolation
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  validateAndNormalizeEmail,
  generateVisitorToken,
  hashVisitorToken,
  isValidTokenFormat,
  createVisitor,
  findVisitorByToken,
  findVisitorByBrowserAndEmail,
  restoreVisitorSession,
  revokeVisitorByToken,
} from '../../src/db/visitorRepository.js';

function createMockVisitorsCollection() {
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
          if (query.browserTokenHash && d.browserTokenHash !== query.browserTokenHash) return false;
          if (query.email && d.email !== query.email) return false;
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

test('Visitor Repository - Email validation and normalization', () => {
  const valid1 = validateAndNormalizeEmail('  Student.Name+test@Indus.EDU.PK  ');
  assert.equal(valid1.valid, true);
  assert.equal(valid1.email, 'student.name+test@indus.edu.pk');

  const valid2 = validateAndNormalizeEmail('ali@gmail.com');
  assert.equal(valid2.valid, true);
  assert.equal(valid2.email, 'ali@gmail.com');

  const invalidCases = [
    null,
    undefined,
    12345,
    '',
    '   ',
    'not-an-email',
    'user@localhost',
    'user@.com',
    'user@domain.',
    'user..name@domain.com',
    '.user@domain.com',
    'user@-domain.com',
    'user@domain.c',
    'user name@domain.com',
    'user@domain.com\r\nBcc:evil@x.com',
    `${'a'.repeat(65)}@domain.com`,
    `${'a'.repeat(245)}@domain.com`,
  ];

  for (const raw of invalidCases) {
    const res = validateAndNormalizeEmail(raw);
    assert.equal(res.valid, false, `Expected invalid for: ${String(raw)}`);
    assert.equal(res.email, null);
  }
});

test('Visitor Repository - Cryptographic token generation and SHA-256 hashing', () => {
  const t1 = generateVisitorToken();
  const t2 = generateVisitorToken();

  assert.equal(isValidTokenFormat(t1), true);
  assert.equal(t1.length, 64);
  assert.notEqual(t1, t2);

  const h1 = hashVisitorToken(t1);
  assert.equal(h1.length, 64);
  assert.notEqual(h1, t1);
  assert.equal(hashVisitorToken(t1), h1);

  assert.equal(isValidTokenFormat('short'), false);
  assert.equal(isValidTokenFormat('z'.repeat(64)), false);
});

test('Visitor Repository - Stores hashed token only and isolates duplicate emails', async () => {
  const col = createMockVisitorsCollection();

  // Browser 1 submits email
  const res1 = await createVisitor({ email: 'Student@Indus.edu.pk', collection: col });
  // Browser 2 submits the exact same email
  const res2 = await createVisitor({ email: 'student@indus.edu.pk', collection: col });

  assert.equal(col.docs.length, 2);
  assert.equal(res1.visitor.email, 'student@indus.edu.pk');
  assert.equal(res2.visitor.email, 'student@indus.edu.pk');
  assert.notEqual(res1.visitor.visitorId, res2.visitor.visitorId);
  assert.notEqual(res1.rawToken, res2.rawToken);

  // Plaintext token must NEVER be stored in DB or exposed in visitor object
  assert.equal('tokenHash' in res1.visitor, false);
  assert.equal('rawToken' in col.docs[0], false);
  assert.equal(col.docs[0].tokenHash, hashVisitorToken(res1.rawToken));
  assert.notEqual(col.docs[0].tokenHash, res1.rawToken);
});

test('Visitor Repository - Token lookup, expiration check, and logout revocation', async () => {
  const col = createMockVisitorsCollection();
  const { visitor, rawToken } = await createVisitor({ email: 'return@indus.edu.pk', collection: col });

  const found = await findVisitorByToken(rawToken, { collection: col, touch: true });
  assert.ok(found);
  assert.equal(found.visitorId, visitor.visitorId);
  assert.equal(found.email, 'return@indus.edu.pk');
  assert.equal('tokenHash' in found, false);

  // Tampered or malformed tokens must return null
  assert.equal(await findVisitorByToken('bad-token', { collection: col }), null);
  assert.equal(await findVisitorByToken('a'.repeat(64), { collection: col }), null);

  // Expired record must be rejected
  col.docs[0].expiresAt = new Date(Date.now() - 1000);
  assert.equal(await findVisitorByToken(rawToken, { collection: col }), null);

  // Restore expiry and test explicit revocation
  col.docs[0].expiresAt = new Date(Date.now() + 60_000);
  const revoked = await revokeVisitorByToken(rawToken, { collection: col });
  assert.equal(revoked, true);
  assert.equal(await findVisitorByToken(rawToken, { collection: col }), null);
  // Record must remain preserved in MongoDB (not deleted) for same-browser restoration
  assert.equal(col.docs.length, 1);
  assert.equal(col.docs[0].isLoggedOut, true);
});

test('Visitor Repository - Same-browser identity restoration preserves visitorId while isolating other browsers', async () => {
  const col = createMockVisitorsCollection();
  const browser1Token = generateVisitorToken();
  const browser1Hash = hashVisitorToken(browser1Token);
  const browser2Token = generateVisitorToken();
  const browser2Hash = hashVisitorToken(browser2Token);

  const created = await createVisitor({
    email: 'alice@indus.edu.pk',
    browserTokenHash: browser1Hash,
    collection: col,
  });

  // Revoke active token (simulate logout)
  assert.equal(await revokeVisitorByToken(created.rawToken, { collection: col }), true);
  assert.equal(await findVisitorByToken(created.rawToken, { collection: col }), null);

  // Different browser with same email must NOT find Browser 1's identity
  assert.equal(
    await findVisitorByBrowserAndEmail({
      browserTokenHash: browser2Hash,
      email: 'alice@indus.edu.pk',
      collection: col,
    }),
    null
  );

  // Same browser + same email restores exact same visitorId with a fresh rawToken
  const found = await findVisitorByBrowserAndEmail({
    browserTokenHash: browser1Hash,
    email: 'alice@indus.edu.pk',
    collection: col,
  });
  assert.ok(found);
  assert.equal(found.visitorId, created.visitor.visitorId);

  const restored = await restoreVisitorSession({
    visitorId: found.visitorId,
    browserTokenHash: browser1Hash,
    collection: col,
  });
  assert.ok(restored);
  assert.equal(restored.visitor.visitorId, created.visitor.visitorId);
  assert.notEqual(restored.rawToken, created.rawToken);
  assert.ok(await findVisitorByToken(restored.rawToken, { collection: col }));
  assert.equal(await findVisitorByToken(created.rawToken, { collection: col }), null);
});
