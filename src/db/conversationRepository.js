/**
 * Conversations Repository (Phase 2B)
 *
 * Manages visitor-owned persistent conversations in MongoDB (`conversations` collection).
 * Every lookup, update, listing, and soft-delete strictly enforces `visitorId` ownership
 * and excludes soft-deleted conversations (`isDeleted: true`).
 */
import crypto from 'node:crypto';
import { ObjectId } from 'mongodb';
import { getConversationsCollection } from './mongoClient.js';

export const DEFAULT_CONVERSATION_TITLE = 'New Conversation';
export const MAX_TITLE_LENGTH = 60;
export const DEFAULT_PAGE_LIMIT = 20;
export const MAX_PAGE_LIMIT = 50;

/**
 * Normalizes a visitorId string or ObjectId into a consistent ObjectId when valid.
 *
 * @param {string | ObjectId} visitorId
 * @returns {ObjectId | string}
 */
export function normalizeOwnerId(visitorId) {
  if (!visitorId) {
    throw new TypeError('visitorId is required');
  }
  if (visitorId instanceof ObjectId) {
    return visitorId;
  }
  const str = String(visitorId).trim();
  if (!str) {
    throw new TypeError('visitorId cannot be empty');
  }
  return ObjectId.isValid(str) ? new ObjectId(str) : str;
}

/**
 * Generates a deterministic, clean conversation title from a user query without calling an AI model.
 *
 * @param {unknown} rawQuery
 * @param {number} [maxLength=60]
 * @returns {string}
 */
export function generateConversationTitle(rawQuery, maxLength = MAX_TITLE_LENGTH) {
  if (typeof rawQuery !== 'string') {
    return DEFAULT_CONVERSATION_TITLE;
  }

  let cleaned = rawQuery.replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim();
  cleaned = cleaned.replace(/[?!.]+$/, '').trim();

  if (!cleaned) {
    return DEFAULT_CONVERSATION_TITLE;
  }

  // Capitalize initial ASCII letter for tidy display
  if (/^[a-z]/.test(cleaned)) {
    cleaned = cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
  }

  if (cleaned.length <= maxLength) {
    return cleaned;
  }

  const sliceLimit = Math.max(10, maxLength - 3);
  let truncated = cleaned.slice(0, sliceLimit);
  const lastSpace = truncated.lastIndexOf(' ');
  if (lastSpace > Math.floor(sliceLimit * 0.45)) {
    truncated = truncated.slice(0, lastSpace);
  }

  return `${truncated.trim()}...`;
}

/**
 * Builds a concise single-line preview snippet from message content.
 *
 * @param {unknown} text
 * @param {number} [maxLength=140]
 * @returns {string}
 */
export function buildMessagePreview(text, maxLength = 140) {
  if (typeof text !== 'string') return '';
  const singleLine = text.replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (singleLine.length <= maxLength) return singleLine;
  return `${singleLine.slice(0, maxLength - 3).trim()}...`;
}

/**
 * Projects a safe public conversation object without exposing internal MongoDB `_id` or `visitorId`.
 *
 * @param {object | null} doc
 * @returns {object | null}
 */
export function serializeConversation(doc) {
  if (!doc) return null;
  return {
    conversationId: doc.conversationId,
    title: doc.title || DEFAULT_CONVERSATION_TITLE,
    activeProgram: doc.activeProgram ?? null,
    messageCount: typeof doc.messageCount === 'number' ? doc.messageCount : 0,
    lastMessagePreview: doc.lastMessagePreview || '',
    createdAt: doc.createdAt instanceof Date ? doc.createdAt.toISOString() : doc.createdAt,
    updatedAt: doc.updatedAt instanceof Date ? doc.updatedAt.toISOString() : doc.updatedAt,
    lastMessageAt: doc.lastMessageAt instanceof Date ? doc.lastMessageAt.toISOString() : (doc.lastMessageAt || null),
  };
}

/**
 * Creates a new conversation owned by `visitorId`.
 *
 * @param {object} params
 * @param {string | ObjectId} params.visitorId
 * @param {string} [params.title]
 * @param {string | null} [params.activeProgram=null]
 * @param {object} [params.collection]
 * @returns {Promise<object>} Serialized conversation
 */
export async function createConversation({
  visitorId,
  title,
  activeProgram = null,
  collection,
} = {}) {
  const ownerId = normalizeOwnerId(visitorId);
  const col = collection || (await getConversationsCollection());
  const now = new Date();
  const cleanTitle =
    typeof title === 'string' && title.trim()
      ? generateConversationTitle(title, MAX_TITLE_LENGTH)
      : DEFAULT_CONVERSATION_TITLE;

  const doc = {
    _id: new ObjectId(),
    conversationId: crypto.randomUUID(),
    visitorId: ownerId,
    title: cleanTitle,
    activeProgram: activeProgram || null,
    messageCount: 0,
    lastMessagePreview: '',
    createdAt: now,
    updatedAt: now,
    lastMessageAt: now,
    isDeleted: false,
  };

  await col.insertOne(doc);
  return serializeConversation(doc);
}

/**
 * Finds an active (non-deleted) conversation strictly owned by `visitorId`.
 * Never resolves a conversation using `conversationId` alone.
 *
 * @param {object} params
 * @param {string} params.conversationId
 * @param {string | ObjectId} params.visitorId
 * @param {object} [params.collection]
 * @returns {Promise<object | null>}
 */
export async function findConversationByIdAndVisitor({
  conversationId,
  visitorId,
  collection,
} = {}) {
  if (!conversationId || typeof conversationId !== 'string' || !conversationId.trim()) {
    return null;
  }
  const ownerId = normalizeOwnerId(visitorId);
  const col = collection || (await getConversationsCollection());

  const doc = await col.findOne({
    conversationId: conversationId.trim(),
    visitorId: ownerId,
    isDeleted: false,
  });

  return serializeConversation(doc);
}

/**
 * Lists non-deleted conversations for the authenticated visitor, newest activity first.
 *
 * @param {object} params
 * @param {string | ObjectId} params.visitorId
 * @param {number} [params.page=1]
 * @param {number} [params.limit=20]
 * @param {object} [params.collection]
 * @returns {Promise<{ conversations: Array<object>, pagination: { page: number, limit: number, total: number, hasMore: boolean } }>}
 */
export async function listConversationsForVisitor({
  visitorId,
  page = 1,
  limit = DEFAULT_PAGE_LIMIT,
  collection,
} = {}) {
  const ownerId = normalizeOwnerId(visitorId);
  const col = collection || (await getConversationsCollection());

  const safePage = Math.max(1, Number.parseInt(page, 10) || 1);
  const safeLimit = Math.min(MAX_PAGE_LIMIT, Math.max(1, Number.parseInt(limit, 10) || DEFAULT_PAGE_LIMIT));
  const skip = (safePage - 1) * safeLimit;

  const filter = {
    visitorId: ownerId,
    isDeleted: false,
  };

  const [docs, total] = await Promise.all([
    col
      .find(filter)
      .sort({ lastMessageAt: -1, createdAt: -1 })
      .skip(skip)
      .limit(safeLimit)
      .toArray(),
    col.countDocuments(filter),
  ]);

  return {
    conversations: docs.map(serializeConversation),
    pagination: {
      page: safePage,
      limit: safeLimit,
      total,
      hasMore: skip + docs.length < total,
    },
  };
}

/**
 * Updates the title of an active visitor-owned conversation.
 *
 * @param {object} params
 * @param {string} params.conversationId
 * @param {string | ObjectId} params.visitorId
 * @param {string} params.title
 * @param {object} [params.collection]
 * @returns {Promise<boolean>}
 */
export async function updateConversationTitle({
  conversationId,
  visitorId,
  title,
  collection,
} = {}) {
  if (!conversationId || typeof conversationId !== 'string') return false;
  const ownerId = normalizeOwnerId(visitorId);
  const col = collection || (await getConversationsCollection());
  const cleanTitle = generateConversationTitle(title, MAX_TITLE_LENGTH);

  const res = await col.updateOne(
    { conversationId: conversationId.trim(), visitorId: ownerId, isDeleted: false },
    { $set: { title: cleanTitle, updatedAt: new Date() } }
  );

  return (res?.matchedCount || 0) > 0;
}

/**
 * Updates `activeProgram` on an active visitor-owned conversation.
 *
 * @param {object} params
 * @param {string} params.conversationId
 * @param {string | ObjectId} params.visitorId
 * @param {string | null} params.activeProgram
 * @param {object} [params.collection]
 * @returns {Promise<boolean>}
 */
export async function updateConversationActiveProgram({
  conversationId,
  visitorId,
  activeProgram,
  collection,
} = {}) {
  if (!conversationId || typeof conversationId !== 'string') return false;
  const ownerId = normalizeOwnerId(visitorId);
  const col = collection || (await getConversationsCollection());

  const res = await col.updateOne(
    { conversationId: conversationId.trim(), visitorId: ownerId, isDeleted: false },
    { $set: { activeProgram: activeProgram || null, updatedAt: new Date() } }
  );

  return (res?.matchedCount || 0) > 0;
}

/**
 * Atomically updates message count, preview, timestamps, activeProgram, and initial title (only if still default).
 *
 * @param {object} params
 * @param {string} params.conversationId
 * @param {string | ObjectId} params.visitorId
 * @param {number} [params.incrementMessages=1]
 * @param {string} [params.lastMessagePreview]
 * @param {string | null} [params.activeProgram]
 * @param {string} [params.titleIfDefault]
 * @param {Date} [params.activityAt]
 * @param {object} [params.collection]
 * @returns {Promise<boolean>}
 */
export async function updateConversationActivity({
  conversationId,
  visitorId,
  incrementMessages = 1,
  lastMessagePreview,
  activeProgram,
  titleIfDefault,
  activityAt = new Date(),
  collection,
} = {}) {
  if (!conversationId || typeof conversationId !== 'string') return false;
  const ownerId = normalizeOwnerId(visitorId);
  const col = collection || (await getConversationsCollection());
  const cleanId = conversationId.trim();

  const setFields = {
    updatedAt: activityAt,
    lastMessageAt: activityAt,
  };

  if (typeof lastMessagePreview === 'string') {
    setFields.lastMessagePreview = buildMessagePreview(lastMessagePreview);
  }
  if (activeProgram !== undefined) {
    setFields.activeProgram = activeProgram;
  }

  const updateDoc = {
    $set: setFields,
  };
  if (incrementMessages > 0) {
    updateDoc.$inc = { messageCount: incrementMessages };
  }

  const res = await col.updateOne(
    { conversationId: cleanId, visitorId: ownerId, isDeleted: false },
    updateDoc
  );

  // Set title from first user query ONLY if the conversation still has the placeholder default title
  if (titleIfDefault && typeof titleIfDefault === 'string') {
    const generated = generateConversationTitle(titleIfDefault, MAX_TITLE_LENGTH);
    await col.updateOne(
      {
        conversationId: cleanId,
        visitorId: ownerId,
        isDeleted: false,
        title: DEFAULT_CONVERSATION_TITLE,
      },
      { $set: { title: generated, updatedAt: activityAt } }
    );
  }

  return (res?.matchedCount || 0) > 0;
}

/**
 * Soft-deletes a conversation owned by `visitorId`.
 * Returns false if missing, already deleted, or owned by a different visitor.
 *
 * @param {object} params
 * @param {string} params.conversationId
 * @param {string | ObjectId} params.visitorId
 * @param {object} [params.collection]
 * @returns {Promise<boolean>}
 */
export async function softDeleteConversation({
  conversationId,
  visitorId,
  collection,
} = {}) {
  if (!conversationId || typeof conversationId !== 'string') return false;
  const ownerId = normalizeOwnerId(visitorId);
  const col = collection || (await getConversationsCollection());

  const res = await col.updateOne(
    { conversationId: conversationId.trim(), visitorId: ownerId, isDeleted: false },
    { $set: { isDeleted: true, updatedAt: new Date() } }
  );

  return (res?.modifiedCount || 0) > 0;
}

export default {
  DEFAULT_CONVERSATION_TITLE,
  MAX_TITLE_LENGTH,
  DEFAULT_PAGE_LIMIT,
  MAX_PAGE_LIMIT,
  normalizeOwnerId,
  generateConversationTitle,
  buildMessagePreview,
  serializeConversation,
  createConversation,
  findConversationByIdAndVisitor,
  listConversationsForVisitor,
  updateConversationTitle,
  updateConversationActiveProgram,
  updateConversationActivity,
  softDeleteConversation,
};
