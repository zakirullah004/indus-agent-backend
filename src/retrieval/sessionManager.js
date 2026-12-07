/**
 * Session Context & Conversational Memory Manager
 *
 * Scope & Capabilities:
 * - Manages isolated conversation contexts identified by sessionId / conversationId.
 * - Strictly maintains a sliding window of the last 4 conversation turns (4 user + 4 assistant = 8 messages).
 * - Excludes turns beyond the last 4 from context to prevent prompt bloat and stale context bleeding.
 * - Supports session TTL expiration and graceful cleanup.
 * - Thread-safe in-memory storage for high-performance session tracking.
 */

import crypto from 'node:crypto';

export const MAX_TURNS = 4;
export const MAX_MESSAGES = MAX_TURNS * 2; // 8 messages (4 user + 4 assistant)
export const DEFAULT_TTL_MS = 60 * 60 * 1000; // 1 hour session TTL

/**
 * Pure function: Prunes a list of messages to strictly the last maxTurns turns.
 * 1 turn = 1 user message + 1 assistant response (i.e. 2 messages).
 *
 * @param {Array<{ role: string, content: string }>} messages
 * @param {number} [maxTurns=4]
 * @returns {Array<{ role: string, content: string }>}
 */
export function pruneTurns(messages = [], maxTurns = MAX_TURNS) {
  if (!Array.isArray(messages) || messages.length === 0) {
    return [];
  }
  const maxMessageCount = Math.max(1, maxTurns * 2);
  if (messages.length <= maxMessageCount) {
    return messages.map((m) => ({ role: m.role, content: m.content }));
  }
  return messages.slice(-maxMessageCount).map((m) => ({ role: m.role, content: m.content }));
}

export class SessionManager {
  /**
   * @param {object} [options]
   * @param {number} [options.maxTurns=4]
   * @param {number} [options.ttlMs=3600000]
   */
  constructor(options = {}) {
    this.maxTurns = options.maxTurns || MAX_TURNS;
    this.ttlMs = options.ttlMs || DEFAULT_TTL_MS;
    this.sessions = new Map();
  }

  /**
   * Generates a cryptographically random session ID.
   * @returns {string}
   */
  generateSessionId() {
    return `sess_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
  }

  /**
   * Retrieves an existing non-expired session or initializes a new one.
   *
   * @param {string} [sessionId]
   * @returns {{ id: string, history: Array<{ role: string, content: string }>, createdAt: number, updatedAt: number }}
   */
  getOrCreateSession(sessionId) {
    const now = Date.now();

    if (sessionId && typeof sessionId === 'string' && sessionId.trim() !== '') {
      const cleanId = sessionId.trim();
      const existing = this.sessions.get(cleanId);
      if (existing) {
        if (now - existing.updatedAt < this.ttlMs) {
          existing.updatedAt = now;
          return existing;
        }
        // Expired session
        this.sessions.delete(cleanId);
      }
      // Create new session with the requested cleanId
      const newSession = {
        id: cleanId,
        history: [],
        createdAt: now,
        updatedAt: now,
      };
      this.sessions.set(cleanId, newSession);
      return newSession;
    }

    // Auto-generate a new unique sessionId
    const newId = this.generateSessionId();
    const session = {
      id: newId,
      history: [],
      createdAt: now,
      updatedAt: now,
    };
    this.sessions.set(newId, session);
    return session;
  }

  /**
   * Retrieves a session by ID if it exists and has not expired.
   *
   * @param {string} sessionId
   * @returns {{ id: string, history: Array<{ role: string, content: string }>, createdAt: number, updatedAt: number } | null}
   */
  getSession(sessionId) {
    if (!sessionId || typeof sessionId !== 'string') return null;
    const cleanId = sessionId.trim();
    const session = this.sessions.get(cleanId);
    if (!session) return null;

    if (Date.now() - session.updatedAt >= this.ttlMs) {
      this.sessions.delete(cleanId);
      return null;
    }
    return session;
  }

  /**
   * Appends a complete conversation turn (user message + assistant response) to a session.
   * Automatically enforces the maxTurns sliding window.
   *
   * @param {string} sessionId
   * @param {string} userMessage
   * @param {string} assistantResponse
   * @returns {Array<{ role: string, content: string }>} Updated session history
   */
  addTurn(sessionId, userMessage, assistantResponse) {
    const session = this.getOrCreateSession(sessionId);
    const now = Date.now();

    session.history.push({
      role: 'user',
      content: typeof userMessage === 'string' ? userMessage.trim() : String(userMessage || ''),
    });
    session.history.push({
      role: 'assistant',
      content: typeof assistantResponse === 'string' ? assistantResponse.trim() : String(assistantResponse || ''),
    });

    // Prune history to strictly the last maxTurns turns (maxMessages)
    session.history = pruneTurns(session.history, this.maxTurns);
    session.updatedAt = now;

    return session.history;
  }

  /**
   * Returns the conversation history for a session (up to maxTurns).
   *
   * @param {string} sessionId
   * @returns {Array<{ role: string, content: string }>}
   */
  getHistory(sessionId) {
    const session = this.getSession(sessionId);
    if (!session) return [];
    return pruneTurns(session.history, this.maxTurns);
  }

  /**
   * Clears a specific session.
   *
   * @param {string} sessionId
   * @returns {boolean} True if deleted, false if not found
   */
  clearSession(sessionId) {
    if (!sessionId || typeof sessionId !== 'string') return false;
    return this.sessions.delete(sessionId.trim());
  }

  /**
   * Clears all active sessions (used in test setup/teardown).
   */
  clearAllSessions() {
    this.sessions.clear();
  }

  /**
   * Returns current active session count.
   * @returns {number}
   */
  getActiveSessionCount() {
    return this.sessions.size;
  }

  /**
   * Prunes all expired sessions from memory.
   */
  cleanupExpiredSessions() {
    const now = Date.now();
    for (const [id, session] of this.sessions.entries()) {
      if (now - session.updatedAt >= this.ttlMs) {
        this.sessions.delete(id);
      }
    }
  }
}

export const defaultSessionManager = new SessionManager();

export default {
  MAX_TURNS,
  MAX_MESSAGES,
  DEFAULT_TTL_MS,
  pruneTurns,
  SessionManager,
  defaultSessionManager,
};

