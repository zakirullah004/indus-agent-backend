/**
 * HttpOnly Cookie Visitor Authentication Middleware (Phase 2A)
 *
 * Authenticates returning browser sessions exclusively via HttpOnly cookies.
 * Does NOT accept Bearer tokens, localStorage headers, query parameters, or email lookups.
 */
import { config } from '../config/index.js';
import { DatabaseUnavailableError } from '../db/mongoClient.js';
import { findVisitorByToken, isValidTokenFormat } from '../db/visitorRepository.js';

/**
 * Parses an HTTP `Cookie` header string into a key-value object.
 *
 * @param {string | undefined} cookieHeader
 * @returns {Record<string, string>}
 */
export function parseCookies(cookieHeader) {
  const cookies = Object.create(null);
  if (!cookieHeader || typeof cookieHeader !== 'string') {
    return cookies;
  }

  const pairs = cookieHeader.split(';');
  for (const pair of pairs) {
    const eqIndex = pair.indexOf('=');
    if (eqIndex <= 0) continue;

    const key = pair.slice(0, eqIndex).trim();
    let val = pair.slice(eqIndex + 1).trim();
    if (!key) continue;

    if (val.startsWith('"') && val.endsWith('"') && val.length >= 2) {
      val = val.slice(1, -1);
    }

    try {
      cookies[key] = decodeURIComponent(val);
    } catch {
      cookies[key] = val;
    }
  }

  return cookies;
}

/**
 * Extracts the raw visitor token exclusively from the configured HttpOnly cookie.
 *
 * @param {import('express').Request} req
 * @returns {string | null}
 */
export function extractVisitorCookieToken(req) {
  const cookieName = config.visitorAuth?.cookieName || 'iu_visitor_token';
  const parsed = parseCookies(req.headers?.cookie);
  const token = parsed[cookieName];
  return isValidTokenFormat(token) ? token : null;
}

/**
 * Extracts the raw cryptographic browser-anchor token from the HttpOnly `iu_browser_id` cookie.
 *
 * @param {import('express').Request} req
 * @returns {string | null}
 */
export function extractBrowserCookieToken(req) {
  const cookieName = config.visitorAuth?.browserCookieName || 'iu_browser_id';
  const parsed = parseCookies(req.headers?.cookie);
  const token = parsed[cookieName];
  return isValidTokenFormat(token) ? token : null;
}

/**
 * Base cookie options for setting and clearing the HttpOnly visitor cookie.
 *
 * @returns {import('express').CookieOptions}
 */
export function getVisitorCookieOptions() {
  return {
    httpOnly: true,
    sameSite: 'lax',
    secure: config.nodeEnv === 'production',
    path: '/',
  };
}

/**
 * Sets the HttpOnly visitor authentication cookie on an Express response.
 *
 * @param {import('express').Response} res
 * @param {string} rawToken
 */
export function setVisitorCookie(res, rawToken) {
  const cookieName = config.visitorAuth?.cookieName || 'iu_visitor_token';
  const ttlDays = Math.max(1, Number(config.visitorAuth?.tokenTtlDays) || 90);
  res.cookie(cookieName, rawToken, {
    ...getVisitorCookieOptions(),
    maxAge: ttlDays * 24 * 60 * 60 * 1000,
  });
}

/**
 * Clears the HttpOnly visitor authentication cookie from an Express response.
 *
 * @param {import('express').Response} res
 */
export function clearVisitorCookie(res) {
  const cookieName = config.visitorAuth?.cookieName || 'iu_visitor_token';
  res.clearCookie(cookieName, getVisitorCookieOptions());
}

/**
 * Sets the persistent HttpOnly browser-anchor cookie identifying this browser across visitor switches.
 *
 * @param {import('express').Response} res
 * @param {string} rawBrowserToken
 */
export function setBrowserCookie(res, rawBrowserToken) {
  const cookieName = config.visitorAuth?.browserCookieName || 'iu_browser_id';
  const ttlDays = Math.max(1, Number(config.visitorAuth?.browserTtlDays) || 365);
  res.cookie(cookieName, rawBrowserToken, {
    ...getVisitorCookieOptions(),
    maxAge: ttlDays * 24 * 60 * 60 * 1000,
  });
}

/**
 * Factory creating Express visitor authentication middlewares.
 * Supports dependency injection of `getCollection` for unit/integration testing.
 *
 * @param {object} [options]
 * @param {Function} [options.getCollection] - Optional async provider returning `visitors` collection
 * @returns {{ requireVisitorAuth: Function, optionalVisitorAuth: Function }}
 */
export function createVisitorAuthMiddleware({ getCollection } = {}) {
  async function resolveVisitor(req, touch = true) {
    const rawToken = extractVisitorCookieToken(req);
    if (!rawToken) {
      return { rawToken: null, visitor: null };
    }

    const collection = getCollection ? await getCollection() : undefined;
    const visitor = await findVisitorByToken(rawToken, { collection, touch });
    return { rawToken, visitor };
  }

  /**
   * Requires a valid HttpOnly visitor cookie; returns 401 if missing/invalid, or 503 if DB unreachable.
   */
  async function requireVisitorAuth(req, res, next) {
    try {
      const { rawToken, visitor } = await resolveVisitor(req, true);
      if (!visitor) {
        return res.status(401).json({
          success: false,
          authenticated: false,
          error: 'VISITOR_AUTH_REQUIRED',
          message: 'A valid visitor session cookie is required. Please enter your email to continue.',
        });
      }

      req.visitor = visitor;
      req.visitorToken = rawToken;
      return next();
    } catch (err) {
      if (err instanceof DatabaseUnavailableError || err?.code === 'DATABASE_UNAVAILABLE') {
        return res.status(503).json({
          success: false,
          authenticated: false,
          error: 'DATABASE_UNAVAILABLE',
          message: 'Visitor session service is temporarily unavailable. Please try again later.',
        });
      }
      return next(err);
    }
  }

  /**
   * Resolves visitor session if present, without rejecting anonymous requests.
   */
  async function optionalVisitorAuth(req, res, next) {
    try {
      const { rawToken, visitor } = await resolveVisitor(req, false);
      req.visitor = visitor || null;
      req.visitorToken = visitor ? rawToken : null;
      return next();
    } catch (err) {
      if (err instanceof DatabaseUnavailableError || err?.code === 'DATABASE_UNAVAILABLE') {
        req.visitor = null;
        req.visitorToken = null;
        req.dbUnavailable = true;
        return next();
      }
      return next(err);
    }
  }

  return {
    requireVisitorAuth,
    optionalVisitorAuth,
  };
}

const defaultMiddlewares = createVisitorAuthMiddleware();

export const requireVisitorAuth = defaultMiddlewares.requireVisitorAuth;
export const optionalVisitorAuth = defaultMiddlewares.optionalVisitorAuth;

export default {
  parseCookies,
  extractVisitorCookieToken,
  extractBrowserCookieToken,
  getVisitorCookieOptions,
  setVisitorCookie,
  setBrowserCookie,
  clearVisitorCookie,
  createVisitorAuthMiddleware,
  requireVisitorAuth,
  optionalVisitorAuth,
};
