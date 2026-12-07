/**
 * Visitor Email Gate & Cookie Session Routes (Phase 2A)
 *
 * Endpoints:
 * - POST /api/visitors/gate   -> Validates email, issues HttpOnly cookie & isolated visitor record
 * - GET  /api/visitors/me     -> Verifies HttpOnly cookie and returns sanitized visitor profile
 * - POST /api/visitors/logout -> Revokes DB token hash and clears HttpOnly cookie
 */
import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { config } from '../config/index.js';
import { DatabaseUnavailableError } from '../db/mongoClient.js';
import {
  validateAndNormalizeEmail,
  generateVisitorToken,
  hashVisitorToken,
  createVisitor,
  findVisitorByBrowserAndEmail,
  restoreVisitorSession,
  touchVisitorById,
  revokeVisitorByToken,
} from '../db/visitorRepository.js';
import {
  createVisitorAuthMiddleware,
  extractVisitorCookieToken,
  extractBrowserCookieToken,
  setVisitorCookie,
  setBrowserCookie,
  clearVisitorCookie,
} from '../middleware/visitorAuth.js';

/**
 * Factory creating the `/api/visitors` router.
 *
 * @param {object} [options]
 * @param {Function} [options.getCollection] - Optional async provider returning `visitors` collection
 * @param {object} [options.rateLimitOptions] - Optional express-rate-limit overrides for testing
 * @returns {import('express').Router}
 */
export function createVisitorRouter({ getCollection, rateLimitOptions } = {}) {
  const router = Router();
  const { requireVisitorAuth, optionalVisitorAuth } = createVisitorAuthMiddleware({ getCollection });

  const gateRateLimiter = rateLimit({
    windowMs: rateLimitOptions?.windowMs ?? config.visitorAuth?.rateLimitWindowMs ?? 15 * 60 * 1000,
    max: rateLimitOptions?.max ?? config.visitorAuth?.rateLimitMax ?? 20,
    standardHeaders: true,
    legacyHeaders: false,
    handler: (req, res) => {
      res.status(429).json({
        success: false,
        error: 'RATE_LIMITED',
        message: 'Too many email submissions. Please wait a few minutes before trying again.',
      });
    },
  });

  /**
   * POST /api/visitors/gate
   * Validates email format, creates or preserves this browser's isolated visitor identity,
   * and sets an HttpOnly session cookie.
   */
  router.post('/gate', gateRateLimiter, optionalVisitorAuth, async (req, res, next) => {
    try {
      const rawEmail = req.body?.email;
      const validation = validateAndNormalizeEmail(rawEmail);

      if (!validation.valid) {
        return res.status(400).json({
          success: false,
          error: 'INVALID_EMAIL',
          message: 'Please enter a valid email address (for example, name@example.com).',
        });
      }

      if (req.dbUnavailable) {
        throw new DatabaseUnavailableError('Database service is temporarily unavailable.');
      }

      const collection = getCollection ? await getCollection() : undefined;
      const existingBrowserToken = extractBrowserCookieToken(req);
      const rawBrowserToken = existingBrowserToken || generateVisitorToken();
      const browserTokenHash = hashVisitorToken(rawBrowserToken);

      // If this exact browser already holds a valid cookie for the same normalized email,
      // refresh lastSeenAt, ensure browser anchor is bound, and re-confirm cookies without duplicates.
      if (req.visitor && req.visitor.email === validation.email && req.visitorToken) {
        await touchVisitorById(req.visitor.visitorId, { browserTokenHash, collection });
        setVisitorCookie(res, req.visitorToken);
        setBrowserCookie(res, rawBrowserToken);
        return res.status(200).json({
          success: true,
          visitor: req.visitor,
        });
      }

      // If this browser held an active cookie for a different email, revoke only the active session
      // token (preserving its visitor record and conversations so returning to that email works).
      if (req.visitorToken) {
        await revokeVisitorByToken(req.visitorToken, { browserTokenHash, collection });
      }

      // If this browser already established an identity for this email previously, restore it securely.
      if (existingBrowserToken) {
        const priorVisitor = await findVisitorByBrowserAndEmail({
          browserTokenHash,
          email: validation.email,
          collection,
        });

        if (priorVisitor) {
          const restored = await restoreVisitorSession({
            visitorId: priorVisitor.visitorId,
            browserTokenHash,
            collection,
          });
          if (restored) {
            setVisitorCookie(res, restored.rawToken);
            setBrowserCookie(res, rawBrowserToken);
            return res.status(200).json({
              success: true,
              restored: true,
              visitor: restored.visitor,
            });
          }
        }
      }

      // Create an independent browser-scoped visitor identity (even if another browser used the same email).
      const { visitor, rawToken } = await createVisitor({
        email: validation.email,
        browserTokenHash,
        collection,
      });

      setVisitorCookie(res, rawToken);
      setBrowserCookie(res, rawBrowserToken);

      return res.status(201).json({
        success: true,
        visitor,
      });
    } catch (err) {
      if (err instanceof DatabaseUnavailableError || err?.code === 'DATABASE_UNAVAILABLE') {
        return res.status(503).json({
          success: false,
          error: 'DATABASE_UNAVAILABLE',
          message: 'Unable to verify or save visitor session right now. Please try again later.',
        });
      }
      if (err?.statusCode === 400) {
        return res.status(400).json({
          success: false,
          error: 'INVALID_EMAIL',
          message: err.message,
        });
      }
      return next(err);
    }
  });

  /**
   * GET /api/visitors/me
   * Verifies the returning browser's HttpOnly cookie and returns sanitized visitor metadata.
   */
  router.get('/me', requireVisitorAuth, (req, res) => {
    return res.status(200).json({
      success: true,
      authenticated: true,
      visitor: req.visitor,
    });
  });

  /**
   * POST /api/visitors/logout
   * Revokes the browser's server-side token hash and clears the HttpOnly cookie.
   */
  router.post('/logout', async (req, res) => {
    const rawToken = extractVisitorCookieToken(req);
    const existingBrowserToken = extractBrowserCookieToken(req);
    let rawBrowserTokenToSet = null;

    if (rawToken) {
      try {
        const collection = getCollection ? await getCollection() : undefined;
        // If user logged in before browser-anchor rollout, bind a fresh browser cookie before logout
        // so returning to this email on the same browser preserves their conversations.
        const rawBrowserToken = existingBrowserToken || generateVisitorToken();
        const browserTokenHash = hashVisitorToken(rawBrowserToken);
        const revoked = await revokeVisitorByToken(rawToken, { browserTokenHash, collection });
        if (revoked && !existingBrowserToken) {
          rawBrowserTokenToSet = rawBrowserToken;
        }
      } catch {
        // Always clear client session cleanly even if DB is temporarily unreachable
      }
    }

    clearVisitorCookie(res);
    if (rawBrowserTokenToSet) {
      setBrowserCookie(res, rawBrowserTokenToSet);
    }

    return res.status(200).json({
      success: true,
      message: 'Visitor session cleared.',
    });
  });

  return router;
}

const visitorRoutes = createVisitorRouter();
export default visitorRoutes;
