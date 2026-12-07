/**
 * URL Utilities for Indus University Crawler
 * Handles validation, normalization, non-HTML filtering, and robots.txt parsing.
 */

// Extensions known to be non-HTML assets
const NON_HTML_EXTENSIONS = new Set([
  'pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'odt', 'rtf',
  'jpg', 'jpeg', 'png', 'gif', 'bmp', 'svg', 'webp', 'ico', 'tiff', 'tif',
  'mp4', 'mp3', 'wav', 'avi', 'mov', 'mkv', 'webm', 'flv', 'ogg',
  'zip', 'rar', '7z', 'tar', 'gz', 'bz2',
  'css', 'js', 'json', 'xml', 'rss', 'atom',
  'woff', 'woff2', 'ttf', 'eot', 'otf',
  'exe', 'dmg', 'apk', 'bin', 'iso'
]);

// Private, authentication, or portal paths that should never be crawled
const PRIVATE_PATH_PATTERNS = [
  /^\/admin(\/|$)/i,
  /^\/wp-admin(\/|$)/i,
  /^\/login(\/|$)/i,
  /^\/signin(\/|$)/i,
  /^\/logout(\/|$)/i,
  /^\/portal(\/|$)/i,
  /^\/lms(\/|$)/i,
  /^\/cpanel(\/|$)/i,
  /^\/webmail(\/|$)/i,
  /^\/cgi-bin(\/|$)/i,
  /^\/student-portal(\/|$)/i,
  /^\/faculty-portal(\/|$)/i
];

// Query parameters that do not change page content (tracking/sessions)
const STRIP_QUERY_PARAMS = new Set([
  'utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content',
  'fbclid', 'gclid', 'ref', 'source', 'session', 'session_id', 'phpsessid', 'sid'
]);

/**
 * Checks if the given URL belongs to an approved official host using HTTPS.
 * @param {string|URL} url - The URL to inspect
 * @param {string[]} approvedHosts - Array of permitted hostnames
 * @returns {boolean}
 */
export function isApprovedHost(url, approvedHosts = ['www.indus.edu.pk', 'indus.edu.pk']) {
  try {
    const parsed = typeof url === 'string' ? new URL(url) : url;
    if (parsed.protocol !== 'https:') {
      return false;
    }
    const host = parsed.hostname.toLowerCase();
    return approvedHosts.includes(host);
  } catch {
    return false;
  }
}

/**
 * Normalizes a URL:
 * - Resolves relative URLs against baseUrl
 * - Enforces HTTPS
 * - Standardizes host to 'www.indus.edu.pk'
 * - Strips fragments (#...)
 * - Strips tracking and session query parameters
 * - Standardizes trailing slashes
 * @param {string} rawUrl
 * @param {string} baseUrl
 * @returns {string|null} Normalized URL or null if invalid
 */
export function normalizeUrl(rawUrl, baseUrl = 'https://www.indus.edu.pk') {
  if (!rawUrl || typeof rawUrl !== 'string') return null;

  try {
    // Discard javascript:, mailto:, tel: links
    const trimmed = rawUrl.trim();
    if (/^(javascript|mailto|tel|data|callto):/i.test(trimmed)) {
      return null;
    }

    const parsed = new URL(trimmed, baseUrl);

    // Only allow http/https protocols for normalization
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }

    // Force https protocol
    parsed.protocol = 'https:';

    // Standardize host: convert indus.edu.pk to www.indus.edu.pk
    let hostname = parsed.hostname.toLowerCase();
    if (hostname === 'indus.edu.pk') {
      hostname = 'www.indus.edu.pk';
    }
    parsed.hostname = hostname;

    // Clear hash fragment
    parsed.hash = '';

    // Filter query parameters
    const searchParams = new URLSearchParams(parsed.search);
    const keysToDelete = [];
    for (const [key] of searchParams.entries()) {
      if (STRIP_QUERY_PARAMS.has(key.toLowerCase()) || key.toLowerCase().startsWith('utm_')) {
        keysToDelete.push(key);
      }
    }
    for (const key of keysToDelete) {
      searchParams.delete(key);
    }

    // Sort remaining query params for deterministic canonicalization
    searchParams.sort();
    const cleanSearch = searchParams.toString();
    parsed.search = cleanSearch ? `?${cleanSearch}` : '';

    // Standardize pathname (remove redundant trailing slash unless it's root '/')
    if (parsed.pathname.length > 1 && parsed.pathname.endsWith('/')) {
      parsed.pathname = parsed.pathname.slice(0, -1);
    }

    return parsed.toString();
  } catch {
    return null;
  }
}

/**
 * Checks whether a URL points to a non-HTML file based on extension.
 * @param {string|URL} url
 * @returns {boolean}
 */
export function isNonHtmlResource(url) {
  try {
    const parsed = typeof url === 'string' ? new URL(url) : url;
    const pathname = parsed.pathname;
    const lastSlash = pathname.lastIndexOf('/');
    const filename = lastSlash !== -1 ? pathname.slice(lastSlash + 1) : pathname;

    const dotIndex = filename.lastIndexOf('.');
    if (dotIndex === -1) {
      return false; // No extension, likely a directory or dynamic route
    }

    const ext = filename.slice(dotIndex + 1).toLowerCase();
    return NON_HTML_EXTENSIONS.has(ext);
  } catch {
    return true; // Treat invalid URLs as non-crawlable
  }
}

/**
 * Checks if the URL targets a restricted/private path (LMS, Admin, Portals).
 * @param {string|URL} url
 * @returns {boolean}
 */
export function isPrivateOrRestricted(url) {
  try {
    const parsed = typeof url === 'string' ? new URL(url) : url;
    return PRIVATE_PATH_PATTERNS.some(pattern => pattern.test(parsed.pathname));
  } catch {
    return true;
  }
}

/**
 * Parses a robots.txt body to extract disallow/allow rules and sitemap URLs for user-agent '*'.
 * @param {string} robotsContent
 * @returns {{ disallowRules: RegExp[], sitemaps: string[] }}
 */
export function parseRobotsTxt(robotsContent) {
  const disallowRules = [];
  const sitemaps = [];

  if (!robotsContent || typeof robotsContent !== 'string') {
    return { disallowRules, sitemaps };
  }

  const lines = robotsContent.split(/\r?\n/);
  let appliesToAll = false;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;

    const colonIndex = line.indexOf(':');
    if (colonIndex === -1) continue;

    const directive = line.slice(0, colonIndex).trim().toLowerCase();
    const value = line.slice(colonIndex + 1).trim();

    if (directive === 'user-agent') {
      appliesToAll = value === '*';
    } else if (directive === 'sitemap') {
      if (value) sitemaps.push(value);
    } else if (appliesToAll && directive === 'disallow') {
      if (value) {
        // Convert robots.txt pattern to RegExp
        // e.g. /*.html$ -> /.*\.html$
        // Escape regex special chars except * and $
        const regexStr = '^' + value
          .replace(/[-[\]{}()+?.,\\^|#\s]/g, '\\$&')
          .replace(/\*/g, '.*')
          .replace(/\\\$$/, '$');
        try {
          disallowRules.push(new RegExp(regexStr));
        } catch {
          // Ignore invalid regex
        }
      }
    }
  }

  return { disallowRules, sitemaps };
}

/**
 * Checks if a URL path is disallowed by robots.txt rules.
 * @param {string|URL} url
 * @param {RegExp[]} disallowRules
 * @returns {boolean} True if disallowed
 */
export function isDisallowedByRobots(url, disallowRules = []) {
  if (!disallowRules.length) return false;
  try {
    const parsed = typeof url === 'string' ? new URL(url) : url;
    const pathWithQuery = parsed.pathname + parsed.search;
    return disallowRules.some(rule => rule.test(pathWithQuery) || rule.test(parsed.pathname));
  } catch {
    return true;
  }
}
