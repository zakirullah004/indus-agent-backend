/**
 * Text Cleaning Module
 *
 * Scope & Constraints:
 * - Normalizes whitespace and line breaks without altering factual information.
 * - Eliminates recurring boilerplate, social placeholders, and consecutive repeated lines.
 * - Strictly preserves numeric information: fee amounts (PKR, Rs.), eligibility percentages (%),
 *   GPA grades (4.0, 3.66), calendar dates, and telephone/email contacts.
 * - Strictly preserves table relationships represented by pipes (|) and heading levels (##).
 */

const REMOVE_LINE_PATTERNS = [
  /^\[?back to top\]?$/i,
  /^skip to (content|main|navigation)$/i,
  /^click here$/i,
  /^read more$/i,
  /^learn more$/i,
  /^apply now$/i,
  /^enroll now$/i,
  /^recent comments:?$/i,
  /^no comments yet\.?$/i,
  /^follow us on (facebook|instagram|twitter|linkedin|youtube)$/i,
  /^all rights reserved\.?$/i
];

/**
 * Normalizes text while strictly preserving factual university content.
 * @param {string} rawText
 * @returns {string}
 */
export function cleanText(rawText) {
  if (!rawText || typeof rawText !== 'string') {
    return '';
  }

  // 1. Standardize line endings and non-standard whitespace
  let text = rawText
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/[\u00A0\u200B\u200E\u200F\uFEFF]/g, ' ');

  // 2. Process line by line
  const rawLines = text.split('\n');
  const cleanedLines = [];
  let previousLine = null;

  for (const rawLine of rawLines) {
    // Normalize horizontal whitespace within the line
    let line = rawLine.replace(/[ \t]+/g, ' ').trim();

    // Check if line matches low-value navigational boilerplate
    const isBoilerplate = REMOVE_LINE_PATTERNS.some(pattern => pattern.test(line));
    if (isBoilerplate) {
      continue;
    }

    // Collapse consecutive duplicate lines (e.g. repeated marquee phrases)
    if (line.length > 0 && line === previousLine) {
      continue;
    }

    cleanedLines.push(line);
    if (line.length > 0) {
      previousLine = line;
    }
  }

  // 3. Reassemble lines and normalize multiple consecutive blank lines
  text = cleanedLines.join('\n');

  // Collapse 3 or more newlines to double newline (paragraph boundary)
  text = text
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return text;
}
