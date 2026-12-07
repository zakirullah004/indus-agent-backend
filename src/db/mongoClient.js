/**
 * MongoDB Connection Manager (Visitors Persistence Foundation)
 *
 * Manages a lazy singleton MongoDB client without crashing the Express server
 * or RAG endpoints when MONGODB_URI is unconfigured or the database is unreachable.
 */
import { MongoClient } from 'mongodb';
import { config } from '../config/index.js';

export class DatabaseUnavailableError extends Error {
  constructor(message = 'Database service is temporarily unavailable.') {
    super(message);
    this.name = 'DatabaseUnavailableError';
    this.statusCode = 503;
    this.code = 'DATABASE_UNAVAILABLE';
  }
}

let client = null;
let dbInstance = null;
let connectPromise = null;
let indexesEnsured = false;

/**
 * Ensures idempotent indexes on `visitors`, `conversations`, and `messages` collections.
 *
 * @param {import('mongodb').Db} db
 */
async function ensureIndexes(db) {
  if (indexesEnsured) return;

  const visitors = db.collection('visitors');
  await visitors.createIndex(
    { tokenHash: 1 },
    { unique: true, name: 'idx_visitors_tokenHash_unique' }
  );
  await visitors.createIndex(
    { email: 1 },
    { name: 'idx_visitors_email_nonunique' }
  );
  await visitors.createIndex(
    { browserTokenHash: 1, email: 1 },
    { name: 'idx_visitors_browser_email' }
  );
  await visitors.createIndex(
    { expiresAt: 1 },
    { expireAfterSeconds: 0, name: 'idx_visitors_expiresAt_ttl' }
  );

  const conversations = db.collection('conversations');
  await conversations.createIndex(
    { conversationId: 1 },
    { unique: true, name: 'idx_conversations_conversationId_unique' }
  );
  await conversations.createIndex(
    { visitorId: 1, isDeleted: 1, lastMessageAt: -1 },
    { name: 'idx_conversations_visitor_active_lastMsg' }
  );

  const messages = db.collection('messages');
  await messages.createIndex(
    { messageId: 1 },
    { unique: true, name: 'idx_messages_messageId_unique' }
  );
  await messages.createIndex(
    { conversationId: 1, timestamp: 1 },
    { name: 'idx_messages_conversation_ts' }
  );
  await messages.createIndex(
    { visitorId: 1, conversationId: 1, timestamp: 1 },
    { name: 'idx_messages_visitor_conversation_ts' }
  );

  indexesEnsured = true;
}

/**
 * Lazily connects to MongoDB and initializes `visitors` indexes.
 * Never logs raw connection strings or credentials.
 *
 * @returns {Promise<import('mongodb').Db>}
 */
export async function connectDb() {
  if (dbInstance) {
    return dbInstance;
  }

  const uri = (config.mongodb?.uri || '').trim();
  if (!uri) {
    throw new DatabaseUnavailableError('MongoDB connection URI is not configured.');
  }

  if (connectPromise) {
    return connectPromise;
  }

  connectPromise = (async () => {
    try {
      const timeoutMs = Number(config.mongodb?.serverSelectionTimeoutMs) || 5000;
      const newClient = new MongoClient(uri, {
        serverSelectionTimeoutMS: timeoutMs,
        connectTimeoutMS: timeoutMs,
      });

      await newClient.connect();
      const dbName = config.mongodb?.dbName || 'indus_chatbot';
      const db = newClient.db(dbName);
      await ensureIndexes(db);

      client = newClient;
      dbInstance = db;
      return db;
    } catch (err) {
      if (client) {
        try {
          await client.close();
        } catch {
          // Ignore cleanup errors
        }
      }
      client = null;
      dbInstance = null;
      indexesEnsured = false;
      console.error(`[MongoDB Connection Error]: ${err.name || 'Error'} - unable to establish database connection`);
      throw new DatabaseUnavailableError('Database service is temporarily unavailable.');
    } finally {
      connectPromise = null;
    }
  })();

  return connectPromise;
}

/**
 * Returns the connected MongoDB `Db` handle.
 *
 * @returns {Promise<import('mongodb').Db>}
 */
export async function getDb() {
  return connectDb();
}

/**
 * Returns the `visitors` MongoDB collection.
 *
 * @returns {Promise<import('mongodb').Collection>}
 */
export async function getVisitorsCollection() {
  const db = await getDb();
  return db.collection('visitors');
}

/**
 * Returns the `conversations` MongoDB collection.
 *
 * @returns {Promise<import('mongodb').Collection>}
 */
export async function getConversationsCollection() {
  const db = await getDb();
  return db.collection('conversations');
}

/**
 * Returns the `messages` MongoDB collection.
 *
 * @returns {Promise<import('mongodb').Collection>}
 */
export async function getMessagesCollection() {
  const db = await getDb();
  return db.collection('messages');
}

/**
 * Safely checks MongoDB health without leaking URI credentials or stack traces.
 *
 * @returns {Promise<{ status: 'healthy' | 'disconnected' | 'unconfigured', alive: boolean }>}
 */
export async function isMongoAlive() {
  const uri = (config.mongodb?.uri || '').trim();
  if (!uri) {
    return { status: 'unconfigured', alive: false };
  }

  // If singleton client is already connected, reuse it for health check
  if (dbInstance) {
    try {
      await dbInstance.command({ ping: 1 });
      return { status: 'healthy', alive: true };
    } catch {
      return { status: 'disconnected', alive: false };
    }
  }

  // Otherwise use a short-lived client and close it so /api/health never leaves dangling sockets in tests
  const timeoutMs = Math.min(2500, Number(config.mongodb?.serverSelectionTimeoutMs) || 2500);
  const probeClient = new MongoClient(uri, {
    serverSelectionTimeoutMS: timeoutMs,
    connectTimeoutMS: timeoutMs,
    maxPoolSize: 1,
  });

  try {
    await probeClient.connect();
    const dbName = config.mongodb?.dbName || 'indus_chatbot';
    await probeClient.db(dbName).command({ ping: 1 });
    return { status: 'healthy', alive: true };
  } catch {
    return { status: 'disconnected', alive: false };
  } finally {
    try {
      await probeClient.close();
    } catch {
      // Ignore probe cleanup error
    }
  }
}

/**
 * Closes the active MongoDB client cleanly (used in test teardown / shutdown).
 */
export async function closeDb() {
  connectPromise = null;
  dbInstance = null;
  indexesEnsured = false;
  if (client) {
    const toClose = client;
    client = null;
    try {
      await toClose.close();
    } catch {
      // Ignore close error
    }
  }
}

export default {
  DatabaseUnavailableError,
  connectDb,
  getDb,
  getVisitorsCollection,
  getConversationsCollection,
  getMessagesCollection,
  isMongoAlive,
  closeDb,
};
