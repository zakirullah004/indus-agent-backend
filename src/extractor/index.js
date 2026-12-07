/**
 * Text Extraction Module
 *
 * Scope & Constraints:
 * - Parses raw HTML documents from official Indus University pages using Cheerio.
 * - Strips all navigation, portal login bars, modal overlays, headers, footers, scripts, and styles.
 * - Extracts accurate, page-specific titles (preferring meaningful H1/H2 when the HTML title is generic).
 * - Avoids concatenating adjacent navigation text (such as "PDF Notices") to the page title.
 * - Preserves structured content: headings, paragraphs, fee tables, grading scales, and eligibility lists.
 * - Captures metadata: page title, canonical URL, source URL.
 * - Evaluates content quality: retains concise high-value pages (contacts) while filtering non-informative stubs.
 */

import * as cheerio from 'cheerio';
import {
  normalizeUrl,
  isApprovedHost,
  isNonHtmlResource,
  isPrivateOrRestricted
} from '../crawler/urlUtils.js';

// Selectors for layout boilerplate, login modals, and non-content elements to remove
const ELEMENTS_TO_REMOVE = [
  'script',
  'style',
  'noscript',
  'iframe',
  'svg',
  'canvas',
  'form',
  'button',
  'input',
  'textarea',
  'select',
  'nav',
  'footer',
  'header',
  'aside',
  'dialog',
  'marquee',
  '[role="navigation"]',
  '[role="banner"]',
  '[role="contentinfo"]',
  // Navigation & boilerplate classes
  '.nav',
  '.navbar',
  '.header',
  '.footer',
  '.site-footer',
  '.site-header',
  '.menu',
  '.sidebar',
  '.breadcrumbs',
  '.pagination',
  '.social-share',
  '.social-media',
  '.share-buttons',
  '.advertisement',
  '.ad',
  // Specific Indus University portal login and modal elements
  '#indus_cms_portals',
  '.indus-modal-overlay',
  '.indus-modal-container',
  '.indus-modal-content',
  '.indus-modal-close-btn',
  '.indus-header-row',
  '.indus-header-title',
  '.indus-modal-cards-row',
  '.indus-login-card',
  '.indus-header-logo',
  '[id*="modal"]',
  '[class*="modal-overlay"]',
  '[class*="login-card"]'
];

// Patterns for generic university-wide titles that should be replaced with meaningful H1/H2
const GENERIC_TITLE_PATTERNS = [
  /^indus university$/i,
  /^indus university\s*\|\s*the top-ranked university in karachi/i,
  /^indus university\s*\|\s*best university in karachi/i,
  /^the top-ranked university in karachi/i,
  /^top-ranked university in karachi/i,
  /^best private university in karachi/i,
  /^welcome to indus university/i,
  /^home\s*\|\s*indus university/i,
  /^indus university\s*\|\s*home/i
];

/**
 * Checks if a given HTML title is the generic university-wide default title.
 * @param {string} title
 * @returns {boolean}
 */
export function isGenericUniversityTitle(title) {
  if (!title) return true;
  const cleaned = title.trim();
  return GENERIC_TITLE_PATTERNS.some(pattern => pattern.test(cleaned));
}

/**
 * Checks if the Content-Type header represents valid HTML content.
 * @param {string|null|undefined} contentType
 * @returns {boolean}
 */
export function isHtmlContentType(contentType) {
  if (!contentType || typeof contentType !== 'string') return false;
  const lower = contentType.toLowerCase();
  return lower.includes('text/html') || lower.includes('application/xhtml+xml');
}

/**
 * Evaluates whether extracted text is suitable for RAG ingestion or an empty/non-informative stub.
 * @param {string} text - Cleaned extracted text
 * @param {string} url - Page URL
 * @returns {{ isEligible: boolean, reason: string|null }}
 */
export function evaluatePageContent(text, url = '') {
  if (!text || typeof text !== 'string') {
    return { isEligible: false, reason: 'empty_or_no_text' };
  }

  const clean = text.trim();
  const charCount = clean.length;

  // Below 50 characters is definitely empty or near-empty
  if (charCount < 50) {
    return { isEligible: false, reason: 'empty_or_near_empty' };
  }

  // Check if page contains contact / location / email details (always eligible)
  const hasContactDetails =
    /@indus\.edu\.pk/i.test(clean) ||
    /\b\d{3}[-\s]?\d{7,8}\b/.test(clean) ||
    /021\s*34801430/i.test(clean) ||
    /Gulshan-e-Iqbal/i.test(clean) ||
    /National Stadium/i.test(clean) ||
    /\b(email|phone|tel|address|location|campus)\b/i.test(clean);

  if (hasContactDetails) {
    return { isEligible: true, reason: null };
  }

  // Extract substantive non-heading body text
  const nonHeadingLines = clean
    .split('\n')
    .map(l => l.trim())
    .filter(l => l.length > 0 && !l.startsWith('#'));
  const nonHeadingText = nonHeadingLines.join(' ').trim();

  // If a page has NO body text whatsoever (only headings, e.g. calendar stub), it's a non-informative stub
  if (nonHeadingText.length === 0) {
    return { isEligible: false, reason: 'stub_without_useful_content' };
  }

  // If non-heading body text is extremely short (< 25 chars) and has fewer than 5 words
  const words = nonHeadingText.split(/\s+/).filter(w => w.length > 1);
  if (words.length < 5) {
    return { isEligible: false, reason: 'stub_without_useful_content' };
  }

  return { isEligible: true, reason: null };
}

/**
 * Cleans extracted text to remove residual boilerplate and repeated marquee strings.
 * @param {string} rawText
 * @returns {string}
 */
export function cleanExtractedText(rawText) {
  if (!rawText) return '';

  return rawText
    .replace(/\r\n/g, '\n')
    // Remove persistent portal login lines if any escaped Cheerio DOM filtering
    .replace(/^##\s*Portal Login\s*$/gmi, '')
    .replace(/^Student Login\s*$/gmi, '')
    .replace(/^Faculty Login\s*$/gmi, '')
    .replace(/^Faculty Login Local\s*$/gmi, '')
    .replace(/^Student Admission\s*$/gmi, '')
    .replace(/^PDF Notices\s*$/gmi, '')
    // Collapse 3 or more repeated identical consecutive lines (e.g. repeated "Fall 2026")
    .replace(/(^[^\n]+)(\n\1){2,}/gm, '$1')
    // Normalize spaces and multiple blank lines
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .split('\n')
    .map(line => line.trim())
    .filter(line => line.length > 0)
    .join('\n\n')
    .trim();
}

/**
 * Extracts structured readable content, metadata, and internal links from HTML.
 * @param {string} htmlContent - Raw HTML string
 * @param {string} sourceUrl - The URL from which this HTML was fetched
 * @param {object} options
 * @returns {{ title: string, canonicalUrl: string|null, sourceUrl: string, text: string, links: string[] }}
 */
export function extractTextFromHtml(htmlContent, sourceUrl, options = {}) {
  if (!htmlContent || typeof htmlContent !== 'string') {
    return {
      title: '',
      canonicalUrl: null,
      sourceUrl: sourceUrl || '',
      text: '',
      links: []
    };
  }

  const $ = cheerio.load(htmlContent);

  // 1. Extract canonical URL if present and valid
  let canonicalUrl = null;
  const rawCanonical = $('link[rel="canonical"]').attr('href');
  if (rawCanonical) {
    const normalized = normalizeUrl(rawCanonical, sourceUrl);
    if (normalized && isApprovedHost(normalized)) {
      canonicalUrl = normalized;
    }
  }

  // 2. Discover internal links BEFORE removing elements
  const discoveredLinks = new Set();
  $('a[href]').each((_, el) => {
    const href = $(el).attr('href');
    if (!href) return;

    const normalized = normalizeUrl(href, sourceUrl);
    if (
      normalized &&
      isApprovedHost(normalized) &&
      !isNonHtmlResource(normalized) &&
      !isPrivateOrRestricted(normalized)
    ) {
      discoveredLinks.add(normalized);
    }
  });

  // 3. Extract meaningful Title BEFORE stripping headings
  // Targeted selection of document <head><title> strictly (avoiding SVG/body titles like "PDF Notices")
  let rawHtmlTitle = $('head > title, title').first().text().trim();
  rawHtmlTitle = rawHtmlTitle.replace(/PDF\s*Notices/gi, '').replace(/\s+/g, ' ').trim();

  // Inspect page headings for specific topics
  let candidateHeading = '';

  $('h1').each((_, el) => {
    if (candidateHeading) return;
    const hText = $(el).text().trim().replace(/\s+/g, ' ');
    if (
      hText &&
      hText.length >= 3 &&
      !/portal\s*login|student\s*login|navigation|menu/i.test(hText)
    ) {
      candidateHeading = hText;
    }
  });

  if (!candidateHeading) {
    $('h2').each((_, el) => {
      if (candidateHeading) return;
      const hText = $(el).text().trim().replace(/\s+/g, ' ');
      if (
        hText &&
        hText.length >= 4 &&
        !/portal\s*login|student\s*login|navigation|menu|our\s*dynamic\s*instagram/i.test(hText)
      ) {
        candidateHeading = hText;
      }
    });
  }

  // Determine if this is the root homepage
  let isRootHomepage = false;
  try {
    const parsedUrl = new URL(sourceUrl);
    isRootHomepage = parsedUrl.pathname === '/' || parsedUrl.pathname === '';
  } catch {
    isRootHomepage = false;
  }

  let finalTitle = '';
  if (isRootHomepage) {
    // Official clean title for homepage
    finalTitle = 'Indus University | The Top-Ranked University in Karachi';
  } else if (isGenericUniversityTitle(rawHtmlTitle)) {
    // If the HTML title is generic, prioritize the page-specific H1/H2
    if (candidateHeading) {
      finalTitle = candidateHeading.toLowerCase().includes('indus university')
        ? candidateHeading
        : `${candidateHeading} | Indus University`;
    } else {
      finalTitle = rawHtmlTitle || 'Indus University';
    }
  } else {
    // Page has a distinct specific title (e.g., "IU | QEC")
    finalTitle = rawHtmlTitle;
  }

  // 4. Remove scripts, styles, boilerplate, login modals, and navigation elements
  ELEMENTS_TO_REMOVE.forEach(selector => {
    $(selector).remove();
  });

  // Remove any remaining portal login divs identified by text content
  $('div, section').each((_, el) => {
    const text = $(el).children().length === 0 ? $(el).text().trim() : '';
    if (/^(portal login|student login|faculty login|faculty login local)$/i.test(text)) {
      $(el).remove();
    }
  });

  // 5. Select primary content container
  const container = $('main').length
    ? $('main')
    : $('article').length
      ? $('article')
      : $('#content').length
        ? $('#content')
        : $('.content').length
          ? $('.content')
          : $('body');

  // Preserve important action hyperlinks (e.g. Apply For Admission, Online Inquiry Form)
  container.find('a[href]').each((_, el) => {
    const href = $(el).attr('href');
    const text = $(el).text().trim();
    if (href && text && (/apply|inquiry|admission|portal/i.test(text) || /inquiry|login|apply/i.test(href))) {
      $(el).replaceWith(` [${text}](${href}) `);
    }
  });

  // 6. Format structured text preserving headings, paragraphs, and tables
  container.find('h1, h2, h3, h4, h5, h6').each((_, el) => {
    const headingText = $(el).text().trim();
    if (headingText) {
      $(el).text(`\n\n## ${headingText}\n\n`);
    }
  });

  container.find('p, li, blockquote').each((_, el) => {
    const text = $(el).text().trim();
    if (text) {
      $(el).text(`\n${text}\n`);
    }
  });

  container.find('tr').each((_, el) => {
    const rowCells = [];
    $(el).find('th, td').each((__, cell) => {
      const cellText = $(cell).text().trim();
      if (cellText) rowCells.push(cellText);
    });
    if (rowCells.length) {
      $(el).text(`\n${rowCells.join(' | ')}\n`);
    }
  });

  // Extract raw text
  const extractedRawText = container.text() || '';

  // Apply thorough text cleanup
  const cleanText = cleanExtractedText(extractedRawText);

  return {
    title: finalTitle,
    canonicalUrl,
    sourceUrl: sourceUrl || '',
    text: cleanText,
    links: Array.from(discoveredLinks)
  };
}
