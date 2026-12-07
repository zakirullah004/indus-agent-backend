/**
 * Conversation History Routes
 * Endpoints for creating, listing, reading messages of, and soft-deleting persistent conversations.
 */
import { Router } from 'express';
import { DatabaseUnavailableError } from '../db/mongoClient.js';
import { createVisitorAuthMiddleware } from '../middleware/visitorAuth.js';
import {
  createConversation,
  findConversationByIdAndVisitor,
  listConversationsForVisitor,
  softDeleteConversation,
} from '../db/conversationRepository.js';
import { getMessagesForConversation } from '../db/messageRepository.js';
import { defaultSessionManager } from '../retrieval/context.js';

/**
 * Create an Express router for persistent visitor conversations.
 * @param {object} [options]
 * @param {Function} [options.getConvCollection]
 * @param {Function} [options.getMsgCollection]
 * @param {Function} [options.getVisitorCollection]
 * @param {object} [options.sessionManager]
 * @returns {Router}
 */
export function createConversationRouter({
  getConvCollection,
  getMsgCollection,
  getVisitorCollection,
  sessionManager = defaultSessionManager,
} = {}) {
  const router = Router();
  const { requireVisitorAuth } = createVisitorAuthMiddleware({
    getCollection: getVisitorCollection,
  });

  // All conversation endpoints require an authenticated visitor cookie
  router.use(requireVisitorAuth);

  /**
   * POST /api/conversations
   * Create a new conversation owned by the authenticated visitor.
   */
  router.post('/', async (req, res, next) => {
    try {
      const { title, activeProgram } = req.body || {};

      if (title !== undefined && title !== null && typeof title !== 'string') {
        return res.status(400).json({
          success: false,
          error: 'BadRequest',
          code: 'INVALID_TITLE',
          message: 'Conversation title must be a string.',
        });
      }

      if (typeof title === 'string' && title.trim().length > 100) {
        return res.status(400).json({
          success: false,
          error: 'BadRequest',
          code: 'TITLE_TOO_LONG',
          message: 'Conversation title must not exceed 100 characters.',
        });
      }

      if (activeProgram !== undefined && activeProgram !== null && typeof activeProgram !== 'string') {
        return res.status(400).json({
          success: false,
          error: 'BadRequest',
          code: 'INVALID_PROGRAM',
          message: 'activeProgram must be a string or null.',
        });
      }

      const conversation = await createConversation({
        visitorId: req.visitor.visitorId,
        title: typeof title === 'string' && title.trim() ? title.trim() : undefined,
        activeProgram: typeof activeProgram === 'string' && activeProgram.trim() ? activeProgram.trim() : null,
        collection: getConvCollection ? await getConvCollection() : undefined,
      });

      return res.status(201).json({
        success: true,
        conversation,
      });
    } catch (error) {
      if (error instanceof DatabaseUnavailableError) {
        return res.status(503).json({
          success: false,
          error: 'ServiceUnavailable',
          code: 'DATABASE_UNAVAILABLE',
          message: 'Conversation service is temporarily unavailable.',
        });
      }
      return next(error);
    }
  });

  /**
   * GET /api/conversations
   * List non-deleted conversations for the authenticated visitor (most recent first).
   */
  router.get('/', async (req, res, next) => {
    try {
      const page = req.query.page !== undefined ? Number(req.query.page) : 1;
      const limit = req.query.limit !== undefined ? Number(req.query.limit) : 20;

      if (!Number.isFinite(page) || page < 1 || !Number.isFinite(limit) || limit < 1) {
        return res.status(400).json({
          success: false,
          error: 'BadRequest',
          code: 'INVALID_PAGINATION',
          message: 'page and limit must be positive numbers.',
        });
      }

      const result = await listConversationsForVisitor({
        visitorId: req.visitor.visitorId,
        page,
        limit,
        collection: getConvCollection ? await getConvCollection() : undefined,
      });

      return res.status(200).json({
        success: true,
        conversations: result.conversations,
        pagination: result.pagination,
      });
    } catch (error) {
      if (error instanceof DatabaseUnavailableError) {
        return res.status(503).json({
          success: false,
          error: 'ServiceUnavailable',
          code: 'DATABASE_UNAVAILABLE',
          message: 'Conversation service is temporarily unavailable.',
        });
      }
      return next(error);
    }
  });

  /**
   * GET /api/conversations/:conversationId/messages
   * Retrieve chronological messages for an owned, non-deleted conversation.
   */
  router.get('/:conversationId/messages', async (req, res, next) => {
    try {
      const { conversationId } = req.params;
      const page = req.query.page !== undefined ? Number(req.query.page) : 1;
      const limit = req.query.limit !== undefined ? Number(req.query.limit) : 50;

      if (!Number.isFinite(page) || page < 1 || !Number.isFinite(limit) || limit < 1) {
        return res.status(400).json({
          success: false,
          error: 'BadRequest',
          code: 'INVALID_PAGINATION',
          message: 'page and limit must be positive numbers.',
        });
      }

      const convCollection = getConvCollection ? await getConvCollection() : undefined;
      const conversation = await findConversationByIdAndVisitor({
        conversationId,
        visitorId: req.visitor.visitorId,
        collection: convCollection,
      });

      if (!conversation) {
        return res.status(404).json({
          success: false,
          error: 'NotFound',
          code: 'CONVERSATION_NOT_FOUND',
          message: 'Conversation not found.',
        });
      }

      const msgCollection = getMsgCollection ? await getMsgCollection() : undefined;
      const result = await getMessagesForConversation({
        conversationId,
        visitorId: req.visitor.visitorId,
        page,
        limit,
        collection: msgCollection,
      });

      return res.status(200).json({
        success: true,
        conversation,
        messages: result.messages,
        pagination: result.pagination,
      });
    } catch (error) {
      if (error instanceof DatabaseUnavailableError) {
        return res.status(503).json({
          success: false,
          error: 'ServiceUnavailable',
          code: 'DATABASE_UNAVAILABLE',
          message: 'Conversation service is temporarily unavailable.',
        });
      }
      return next(error);
    }
  });

  /**
   * DELETE /api/conversations/:conversationId
   * Soft-delete an owned conversation and clear any in-memory session mirror.
   */
  router.delete('/:conversationId', async (req, res, next) => {
    try {
      const { conversationId } = req.params;
      const deleted = await softDeleteConversation({
        conversationId,
        visitorId: req.visitor.visitorId,
        collection: getConvCollection ? await getConvCollection() : undefined,
      });

      if (!deleted) {
        return res.status(404).json({
          success: false,
          error: 'NotFound',
          code: 'CONVERSATION_NOT_FOUND',
          message: 'Conversation not found.',
        });
      }

      if (sessionManager && typeof sessionManager.clearSession === 'function') {
        sessionManager.clearSession(conversationId);
      }

      return res.status(200).json({
        success: true,
        message: 'Conversation deleted.',
        conversationId,
      });
    } catch (error) {
      if (error instanceof DatabaseUnavailableError) {
        return res.status(503).json({
          success: false,
          error: 'ServiceUnavailable',
          code: 'DATABASE_UNAVAILABLE',
          message: 'Conversation service is temporarily unavailable.',
        });
      }
      return next(error);
    }
  });

  return router;
}

export default createConversationRouter();
