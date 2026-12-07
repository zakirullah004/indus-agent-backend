/**
 * Messages Repository (Phase 2B)
 *
 * Manages persisted user and assistant messages in MongoDB (`messages` collection).
 * Every read and write is scoped to `visitorId` + `conversationId`.
 * Persists only the fields actually produced by the existing chatbot response.
 */
import crypto from 'node:crypto';
import { ObjectId } from 'mongodb';
import { getMessagesCollection } from './mongoClient.js';
import { normalizeOwnerId } from './conversationRepository.js';

export const DEFAULT_MESSAGES_LIMIT = 50;
export const MAX_MESSAGES_LIMIT = 100;

/**
 * Projects a clean message object for API consumers without exposing internal `_id` or `visitorId`.
 *
 * @param {object | null} doc
 * @returns {object | null}
 */
export function serializeMessage(doc) {
  if (!doc) return null;
  const out = {
    messageId: doc.messageId,
    conversationId: doc.conversationId,
    role: doc.role,
    content: doc.content,
    timestamp: doc.timestamp instanceof Date ? doc.timestamp.toISOString() : doc.timestamp,
  };

  if (doc.status !== undefined && doc.status !== null) out.status = doc.status;
  if (doc.isSufficientEvidence !== undefined) out.isSufficientEvidence = doc.isSufficientEvidence;
  if (Array.isArray(doc.citedSources)) out.citedSources = doc.citedSources;
  if (Array.isArray(doc.suggestions)) out.suggestions = doc.suggestions;
  if (Array.isArray(doc.evidence)) out.evidence = doc.evidence;
  if (doc.activeProgram !== undefined) out.activeProgram = doc.activeProgram;
  if (doc.topSimilarity !== undefined) out.topSimilarity = doc.topSimilarity;
  if (doc.model !== undefined) out.model = doc.model;
  if (doc.durationMs !== undefined) out.durationMs = doc.durationMs;

  return out;
}

/**
 * Persists a user message inside an authenticated visitor's conversation.
 *
 * @param {object} params
 * @param {string} params.conversationId
 * @param {string | ObjectId} params.visitorId
 * @param {string} params.content
 * @param {string} [params.status='completed']
 * @param {Date} [params.timestamp]
 * @param {object} [params.collection]
 * @returns {Promise<object>}
 */
export async function saveUserMessage({
  conversationId,
  visitorId,
  content,
  status = 'completed',
  timestamp = new Date(),
  collection,
} = {}) {
  const ownerId = normalizeOwnerId(visitorId);
  const col = collection || (await getMessagesCollection());

  const doc = {
    _id: new ObjectId(),
    messageId: crypto.randomUUID(),
    conversationId: String(conversationId).trim(),
    visitorId: ownerId,
    role: 'user',
    content: typeof content === 'string' ? content.trim() : String(content || ''),
    timestamp,
    status,
  };

  await col.insertOne(doc);
  return serializeMessage(doc);
}

/**
 * Persists an assistant message (or generation error record) with exact chatbot response metadata.
 *
 * @param {object} params
 * @param {string} params.conversationId
 * @param {string | ObjectId} params.visitorId
 * @param {string} params.content
 * @param {string} [params.status]
 * @param {boolean} [params.isSufficientEvidence]
 * @param {Array} [params.citedSources]
 * @param {Array} [params.suggestions]
 * @param {Array} [params.evidence]
 * @param {string | null} [params.activeProgram]
 * @param {number | null} [params.topSimilarity]
 * @param {string} [params.model]
 * @param {number} [params.durationMs]
 * @param {Date} [params.timestamp]
 * @param {object} [params.collection]
 * @returns {Promise<object>}
 */
export async function saveAssistantMessage({
  conversationId,
  visitorId,
  content,
  status,
  isSufficientEvidence,
  citedSources,
  suggestions,
  evidence,
  activeProgram,
  topSimilarity,
  model,
  durationMs,
  timestamp = new Date(),
  collection,
} = {}) {
  const ownerId = normalizeOwnerId(visitorId);
  const col = collection || (await getMessagesCollection());

  const doc = {
    _id: new ObjectId(),
    messageId: crypto.randomUUID(),
    conversationId: String(conversationId).trim(),
    visitorId: ownerId,
    role: 'assistant',
    content: typeof content === 'string' ? content : String(content || ''),
    timestamp,
    ...(status !== undefined ? { status } : {}),
    ...(isSufficientEvidence !== undefined ? { isSufficientEvidence: Boolean(isSufficientEvidence) } : {}),
    ...(Array.isArray(citedSources) ? { citedSources } : {}),
    ...(Array.isArray(suggestions) ? { suggestions } : {}),
    ...(Array.isArray(evidence) ? { evidence } : {}),
    ...(activeProgram !== undefined ? { activeProgram } : {}),
    ...(topSimilarity !== undefined ? { topSimilarity } : {}),
    ...(model !== undefined ? { model } : {}),
    ...(durationMs !== undefined ? { durationMs } : {}),
  };

  await col.insertOne(doc);
  return serializeMessage(doc);
}

/**
 * Retrieves chronological messages for a visitor-owned conversation with pagination.
 *
 * @param {object} params
 * @param {string} params.conversationId
 * @param {string | ObjectId} params.visitorId
 * @param {number} [params.page=1]
 * @param {number} [params.limit=50]
 * @param {object} [params.collection]
 * @returns {Promise<{ messages: Array<object>, pagination: { page: number, limit: number, total: number, hasMore: boolean } }>}
 */
export async function getMessagesForConversation({
  conversationId,
  visitorId,
  page = 1,
  limit = DEFAULT_MESSAGES_LIMIT,
  collection,
} = {}) {
  if (!conversationId || typeof conversationId !== 'string') {
    return {
      messages: [],
      pagination: { page: 1, limit: DEFAULT_MESSAGES_LIMIT, total: 0, hasMore: false },
    };
  }

  const ownerId = normalizeOwnerId(visitorId);
  const col = collection || (await getMessagesCollection());

  const safePage = Math.max(1, Number.parseInt(page, 10) || 1);
  const safeLimit = Math.min(MAX_MESSAGES_LIMIT, Math.max(1, Number.parseInt(limit, 10) || DEFAULT_MESSAGES_LIMIT));
  const skip = (safePage - 1) * safeLimit;

  const filter = {
    conversationId: conversationId.trim(),
    visitorId: ownerId,
  };

  const [docs, total] = await Promise.all([
    col
      .find(filter)
      .sort({ timestamp: 1, _id: 1 })
      .skip(skip)
      .limit(safeLimit)
      .toArray(),
    col.countDocuments(filter),
  ]);

  return {
    messages: docs.map(serializeMessage),
    pagination: {
      page: safePage,
      limit: safeLimit,
      total,
      hasMore: skip + docs.length < total,
    },
  };
}

/**
 * Loads the most recent valid turns (excluding error messages) in chronological `{ role, content }`
 * format expected by `contextualizeQuery()` and `pruneTurns()`.
 *
 * @param {object} params
 * @param {string} params.conversationId
 * @param {string | ObjectId} params.visitorId
 * @param {number} [params.maxTurns=4]
 * @param {object} [params.collection]
 * @returns {Promise<Array<{ role: string, content: string }>>}
 */
export async function getRecentContextMessages({
  conversationId,
  visitorId,
  maxTurns = 4,
  collection,
} = {}) {
  if (!conversationId || typeof conversationId !== 'string') {
    return [];
  }

  const ownerId = normalizeOwnerId(visitorId);
  const col = collection || (await getMessagesCollection());
  const maxMsgs = Math.max(2, maxTurns * 2);

  const recentDesc = await col
    .find({
      conversationId: conversationId.trim(),
      visitorId: ownerId,
      status: { $ne: 'error' },
    })
    .sort({ timestamp: -1, _id: -1 })
    .limit(maxMsgs)
    .toArray();

  return recentDesc
    .reverse()
    .map((m) => ({
      role: m.role,
      content: m.content,
    }));
}

export default {
  DEFAULT_MESSAGES_LIMIT,
  MAX_MESSAGES_LIMIT,
  serializeMessage,
  saveUserMessage,
  saveAssistantMessage,
  getMessagesForConversation,
  getRecentContextMessages,
};
