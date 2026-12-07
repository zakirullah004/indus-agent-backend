/**
 * Visitors Repository (Phase 2A)
 *
 * Manages visitor identity records strictly in the `visitors` collection.
 * Enforces email validation/normalization, 256-bit CSPRNG token generation,
 * SHA-256 token hashing, and non-unique email isolation across browsers.
 *
 * Note: Conversation/message storage is intentionally excluded from Phase 2A.
 */
import crypto from 'node:crypto';
import { ObjectId } from 'mongodb';
import { config } from '../config/index.js';
import { getVisitorsCollection } from './mongoClient.js';

const MAX_EMAIL_LENGTH = 254;
const TOKEN_HEX_PATTERN = /^[a-f0-9]{64}$/;
const EMAIL_DOMAIN_PATTERN = /^[a-z0-9.-]+\.[a-z]{2,}$/i;

/**
 * Validates email format and normalizes valid emails to lowercase trimmed form.
 * Rejects control characters, whitespace, consecutive dots, and invalid domain labels.
 *
 * @param {unknown} rawEmail
 * @returns {{ valid: boolean, email: string | null, reason?: string }}
 */
export function validateAndNormalizeEmail(rawEmail) {
  if (typeof rawEmail !== 'string') {
    return { valid: false, email: null, reason: 'Email must be a non-empty string.' };
  }

  const trimmed = rawEmail.trim();
  if (!trimmed) {
    return { valid: false, email: null, reason: 'Email address is required.' };
  }

  if (trimmed.length > MAX_EMAIL_LENGTH) {
    return { valid: false, email: null, reason: 'Email address exceeds maximum allowed length.' };
  }

  // Reject whitespace or ASCII control characters (prevents CRLF/header injection)
  if (/[\s\x00-\x1f\x7f]/.test(trimmed)) {
    return { valid: false, email: null, reason: 'Email address contains invalid whitespace or characters.' };
  }

  const parts = trimmed.split('@');
  if (parts.length !== 2) {
    return { valid: false, email: null, reason: 'Please enter a valid email address.' };
  }

  const [localPart, domainPart] = parts;
  if (!localPart || localPart.length > 64 || !domainPart || domainPart.length > 253) {
    return { valid: false, email: null, reason: 'Please enter a valid email address.' };
  }

  if (
    localPart.startsWith('.') ||
    localPart.endsWith('.') ||
    localPart.includes('..') ||
    domainPart.startsWith('.') ||
    domainPart.endsWith('.') ||
    domainPart.includes('..')
  ) {
    return { valid: false, email: null, reason: 'Please enter a valid email address.' };
  }

  if (!EMAIL_DOMAIN_PATTERN.test(domainPart)) {
    return { valid: false, email: null, reason: 'Please enter a valid email domain.' };
  }

  const labels = domainPart.split('.');
  if (labels.some((lbl) => !lbl || lbl.startsWith('-') || lbl.endsWith('-'))) {
    return { valid: false, email: null, reason: 'Please enter a valid email domain.' };
  }

  // Practical local-part character check (prevents malformed symbols while permitting standard RFC local parts)
  if (!/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+$/i.test(localPart)) {
    return { valid: false, email: null, reason: 'Email address contains unsupported characters.' };
  }

  return {
    valid: true,
    email: trimmed.toLowerCase(),
  };
}

/**
 * Generates a cryptographically secure 256-bit (64 hex chars) opaque token.
 *
 * @returns {string}
 */
export function generateVisitorToken() {
  return crypto.randomBytes(32).toString('hex');
}

/**
 * Computes the SHA-256 hex digest of a raw visitor token.
 * Plaintext tokens are never persisted in MongoDB.
 *
 * @param {string} rawToken
 * @returns {string}
 */
export function hashVisitorToken(rawToken) {
  if (typeof rawToken !== 'string' || rawToken.length === 0) {
    throw new TypeError('Token must be a non-empty string');
  }
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

/**
 * Checks whether a cookie token matches the expected 64-char hex format.
 *
 * @param {unknown} rawToken
 * @returns {boolean}
 */
export function isValidTokenFormat(rawToken) {
  return typeof rawToken === 'string' && TOKEN_HEX_PATTERN.test(rawToken);
}

/**
 * Returns a sanitized public visitor projection (never includes `tokenHash`).
 *
 * @param {object} doc
 * @returns {{ visitorId: string, email: string, createdAt: Date, lastSeenAt: Date } | null}
 */
export function serializeVisitor(doc) {
  if (!doc) return null;
  return {
    visitorId: String(doc._id),
    email: doc.email,
    createdAt: doc.createdAt,
    lastSeenAt: doc.lastSeenAt,
  };
}

/**
 * Computes expiration timestamp from configured visitor token TTL days.
 *
 * @param {Date} [fromDate=new Date()]
 * @returns {Date}
 */
function computeExpiresAt(fromDate = new Date()) {
  const ttlDays = Math.max(1, Number(config.visitorAuth?.tokenTtlDays) || 90);
  return new Date(fromDate.getTime() + ttlDays * 24 * 60 * 60 * 1000);
}

/**
 * Creates a brand-new visitor identity in MongoDB.
 * Always allocates a distinct `_id` and `tokenHash` even when the same email
 * was previously submitted from another browser. Optionally binds to `browserTokenHash`
 * so switching back to this email in the same browser can safely restore it.
 *
 * @param {object} params
 * @param {string} params.email - Raw or normalized email
 * @param {string | null} [params.browserTokenHash] - SHA-256 hash of browser anchor cookie
 * @param {object} [params.collection] - Optional injected MongoDB collection (for unit testing)
 * @returns {Promise<{ visitor: { visitorId: string, email: string, createdAt: Date, lastSeenAt: Date }, rawToken: string }>}
 */
export async function createVisitor({ email, browserTokenHash = null, collection } = {}) {
  const validation = validateAndNormalizeEmail(email);
  if (!validation.valid) {
    const err = new Error(validation.reason || 'Invalid email address.');
    err.statusCode = 400;
    err.name = 'InvalidEmailError';
    throw err;
  }

  const col = collection || (await getVisitorsCollection());
  const rawToken = generateVisitorToken();
  const tokenHash = hashVisitorToken(rawToken);
  const now = new Date();
  const expiresAt = computeExpiresAt(now);

  const doc = {
    _id: new ObjectId(),
    email: validation.email,
    tokenHash,
    ...(isValidTokenFormat(browserTokenHash) ? { browserTokenHash } : {}),
    sessionActive: true,
    isLoggedOut: false,
    createdAt: now,
    lastSeenAt: now,
    expiresAt,
  };

  await col.insertOne(doc);

  return {
    visitor: serializeVisitor(doc),
    rawToken,
  };
}

/**
 * Looks up an active (non-expired, non-logged-out) visitor strictly by hashed token.
 * Never looks up or authorizes visitors by email alone.
 *
 * @param {string} rawToken
 * @param {object} [options]
 * @param {object} [options.collection] - Optional injected MongoDB collection
 * @param {boolean} [options.touch=false] - Whether to refresh `lastSeenAt` and sliding expiry
 * @returns {Promise<{ visitorId: string, email: string, createdAt: Date, lastSeenAt: Date } | null>}
 */
export async function findVisitorByToken(rawToken, { collection, touch = false } = {}) {
  if (!isValidTokenFormat(rawToken)) {
    return null;
  }

  const col = collection || (await getVisitorsCollection());
  const tokenHash = hashVisitorToken(rawToken);
  const now = new Date();

  const doc = await col.findOne({
    tokenHash,
    expiresAt: { $gt: now },
  });

  if (!doc || doc.isLoggedOut === true || doc.sessionActive === false) {
    return null;
  }

  if (touch) {
    const nextExpiry = computeExpiresAt(now);
    await col.updateOne(
      { _id: doc._id },
      { $set: { lastSeenAt: now, expiresAt: nextExpiry } }
    );
    doc.lastSeenAt = now;
  }

  return serializeVisitor(doc);
}

/**
 * Finds an existing visitor identity scoped strictly to BOTH the cryptographic browser anchor
 * (`browserTokenHash`) and the normalized email address. Never matches across different browsers.
 *
 * @param {object} params
 * @param {string} params.browserTokenHash
 * @param {string} params.email
 * @param {object} [params.collection]
 * @returns {Promise<{ visitorId: string, email: string, createdAt: Date, lastSeenAt: Date } | null>}
 */
export async function findVisitorByBrowserAndEmail({ browserTokenHash, email, collection } = {}) {
  if (!isValidTokenFormat(browserTokenHash)) {
    return null;
  }
  const validation = validateAndNormalizeEmail(email);
  if (!validation.valid) {
    return null;
  }

  const col = collection || (await getVisitorsCollection());
  const doc = await col.findOne({
    browserTokenHash,
    email: validation.email,
  });

  // Verify exact ownership fields in-memory as defense against simplified test mocks
  if (!doc || doc.browserTokenHash !== browserTokenHash || doc.email !== validation.email) {
    return null;
  }

  return serializeVisitor(doc);
}

/**
 * Reactivates an existing browser-anchored visitor identity with a brand-new session token,
 * preserving the same `visitorId` (`_id`) so all saved conversations stay linked and accessible.
 *
 * @param {object} params
 * @param {string} params.visitorId
 * @param {string} [params.browserTokenHash]
 * @param {object} [params.collection]
 * @returns {Promise<{ visitor: { visitorId: string, email: string, createdAt: Date, lastSeenAt: Date }, rawToken: string } | null>}
 */
export async function restoreVisitorSession({ visitorId, browserTokenHash, collection } = {}) {
  if (!visitorId) return null;
  const col = collection || (await getVisitorsCollection());
  const rawToken = generateVisitorToken();
  const tokenHash = hashVisitorToken(rawToken);
  const now = new Date();
  const expiresAt = computeExpiresAt(now);
  const filterId = ObjectId.isValid(visitorId) ? new ObjectId(visitorId) : visitorId;

  const setFields = {
    tokenHash,
    sessionActive: true,
    isLoggedOut: false,
    lastSeenAt: now,
    expiresAt,
    ...(isValidTokenFormat(browserTokenHash) ? { browserTokenHash } : {}),
  };

  const result = await col.updateOne({ _id: filterId }, { $set: setFields });
  if ((result?.matchedCount || 0) === 0 && (result?.modifiedCount || 0) === 0) {
    return null;
  }

  const updated = await col.findOne({ tokenHash, expiresAt: { $gt: new Date(now.getTime() - 1000) } });
  return {
    visitor: serializeVisitor(updated) || {
      visitorId: String(filterId),
      email: '',
      createdAt: now,
      lastSeenAt: now,
    },
    rawToken,
  };
}

/**
 * Updates `lastSeenAt` and extends TTL for a known visitor ID (optionally anchoring `browserTokenHash`).
 *
 * @param {string} visitorId
 * @param {object} [options]
 * @param {string} [options.browserTokenHash]
 * @param {object} [options.collection]
 * @returns {Promise<boolean>}
 */
export async function touchVisitorById(visitorId, { browserTokenHash, collection } = {}) {
  if (!visitorId) return false;
  const col = collection || (await getVisitorsCollection());
  const now = new Date();
  const nextExpiry = computeExpiresAt(now);

  const filterId = ObjectId.isValid(visitorId) ? new ObjectId(visitorId) : visitorId;
  const setFields = {
    lastSeenAt: now,
    expiresAt: nextExpiry,
    ...(isValidTokenFormat(browserTokenHash) ? { browserTokenHash } : {}),
  };
  const result = await col.updateOne(
    { _id: filterId },
    { $set: setFields }
  );
  return (result?.modifiedCount || 0) > 0 || (result?.matchedCount || 0) > 0;
}

/**
 * Revokes an active visitor session token in MongoDB without deleting the visitor record
 * or severing ownership of saved conversations, preventing captured cookie replay after logout
 * while allowing same-browser restoration on re-entry.
 *
 * @param {string} rawToken
 * @param {object} [options]
 * @param {string} [options.browserTokenHash] - Optionally binds browser anchor on logout if missing
 * @param {object} [options.collection]
 * @returns {Promise<boolean>}
 */
export async function revokeVisitorByToken(rawToken, { browserTokenHash, collection } = {}) {
  if (!isValidTokenFormat(rawToken)) {
    return false;
  }

  const col = collection || (await getVisitorsCollection());
  const tokenHash = hashVisitorToken(rawToken);
  const existing = await col.findOne({ tokenHash });
  if (!existing || existing.tokenHash !== tokenHash) {
    return false;
  }

  const now = new Date();
  const revokedPlaceholder = `revoked_${crypto.randomBytes(16).toString('hex')}`;
  const setFields = {
    tokenHash: revokedPlaceholder,
    sessionActive: false,
    isLoggedOut: true,
    loggedOutAt: now,
    ...(isValidTokenFormat(browserTokenHash) && !existing.browserTokenHash ? { browserTokenHash } : {}),
  };

  const result = await col.updateOne({ _id: existing._id }, { $set: setFields });
  return (result?.modifiedCount || 0) > 0 || (result?.matchedCount || 0) > 0;
}

export default {
  validateAndNormalizeEmail,
  generateVisitorToken,
  hashVisitorToken,
  isValidTokenFormat,
  serializeVisitor,
  createVisitor,
  findVisitorByToken,
  touchVisitorById,
  revokeVisitorByToken,
};
