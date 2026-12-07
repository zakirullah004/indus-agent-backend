/**
 * Text Chunking Module
 *
 * Scope & Constraints:
 * - Divides cleaned documents into semantic chunks using configurable size and overlap.
 * - Respects paragraph (\n\n), table row (\n), sentence, and word boundaries.
 * - Preserves short high-value pages as single intact chunks without fragmentation.
 * - Injects complete provenance metadata into every chunk: sourceUrl, page title, crawledAt, chunkIndex, totalChunks, and stable ID.
 * - Enforces strict document isolation: never combines text from different pages into a single chunk.
 * - Detects and eliminates duplicate or near-identical chunks.
 */

import { cleanText } from './cleaner.js';

/**
 * Generates a stable, human-readable, deterministic identifier for a chunk.
 * @param {string} url - Source URL
 * @param {number} chunkIndex - Zero-indexed chunk position
 * @returns {string}
 */
export function generateChunkId(url, chunkIndex) {
  let slug = 'doc';
  try {
    const parsed = new URL(url);
    const pathPart = parsed.pathname
      .replace(/^\/|\/$/g, '')
      .replace(/[^a-zA-Z0-9_-]/g, '-');
    const queryPart = parsed.search
      ? '-' + parsed.search.replace(/^\?/, '').replace(/[^a-zA-Z0-9_-]/g, '-')
      : '';

    slug = (pathPart || 'home') + queryPart;
    // Cap slug length to 50 characters and strip trailing/leading hyphens
    slug = slug.slice(0, 50).replace(/^-+|-+$/g, '');
  } catch {
    slug = 'page';
  }

  return `${slug || 'doc'}-chunk-${chunkIndex}`;
}

/**
 * Normalizes chunk text to produce a fingerprint for deduplication.
 * @param {string} text
 * @returns {string}
 */
export function getChunkFingerprint(text) {
  return text
    .toLowerCase()
    .replace(/[^\w\s]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Splits a text into semantic blocks (paragraphs, table rows, or sentences).
 * @param {string} text
 * @param {number} maxBlockSize
 * @returns {string[]}
 */
export function splitIntoSemanticBlocks(text, maxBlockSize = 800) {
  if (!text || typeof text !== 'string') return [];

  // 1. Initial split on paragraph boundaries
  const rawParagraphs = text.split(/\n\n+/);
  const blocks = [];

  for (const para of rawParagraphs) {
    const trimmed = para.trim();
    if (!trimmed) continue;

    // If paragraph fits comfortably, keep as single block
    if (trimmed.length <= maxBlockSize) {
      blocks.push(trimmed);
      continue;
    }

    // 2. If paragraph exceeds maxBlockSize (e.g. large table or block), split on single line breaks
    const lines = trimmed.split(/\n+/).map(l => l.trim()).filter(Boolean);
    let currentLineBlock = '';

    for (const line of lines) {
      if ((currentLineBlock + '\n' + line).length <= maxBlockSize) {
        currentLineBlock = currentLineBlock ? currentLineBlock + '\n' + line : line;
      } else {
        if (currentLineBlock) {
          blocks.push(currentLineBlock);
        }
        // If single line exceeds maxBlockSize, split by sentence boundaries
        if (line.length > maxBlockSize) {
          const sentences = line.split(/(?<=[.!?])\s+/).filter(Boolean);
          let currentSentBlock = '';
          for (const sent of sentences) {
            if ((currentSentBlock + ' ' + sent).length <= maxBlockSize) {
              currentSentBlock = currentSentBlock ? currentSentBlock + ' ' + sent : sent;
            } else {
              if (currentSentBlock) blocks.push(currentSentBlock);
              currentSentBlock = sent;
            }
          }
          if (currentSentBlock) blocks.push(currentSentBlock);
          currentLineBlock = '';
        } else {
          currentLineBlock = line;
        }
      }
    }
    if (currentLineBlock) {
      blocks.push(currentLineBlock);
    }
  }

  return blocks;
}

/**
 * Partitions text from a single document into overlapping chunks.
 * @param {string} text - Cleaned document text
 * @param {object} metadata - Document metadata (url, title, crawledAt, docIndex)
 * @param {object} options - Chunking parameters
 * @returns {Array} List of chunk objects
 */
export function createChunks(text, metadata = {}, options = {}) {
  const chunkSize = options.chunkSize || 800;
  const chunkOverlap = options.chunkOverlap || 150;
  const minChunkLength = options.minChunkLength || 50;

  if (!text || typeof text !== 'string' || text.trim().length === 0) {
    return [];
  }

  const cleanDocText = cleanText(text);
  if (cleanDocText.length === 0) {
    return [];
  }

  const { url = '', title = 'Indus University', crawledAt = new Date().toISOString(), docIndex = 0 } = metadata;

  // Case 1: Short document that fits within a single chunk (e.g. contact page)
  if (cleanDocText.length <= chunkSize) {
    return [
      {
        id: generateChunkId(url, 0),
        sourceUrl: url,
        title,
        crawledAt,
        docIndex,
        chunkIndex: 0,
        totalChunks: 1,
        text: cleanDocText,
        charCount: cleanDocText.length,
        wordCount: cleanDocText.split(/\s+/).filter(Boolean).length
      }
    ];
  }

  // Case 2: Document exceeds chunkSize; build semantic chunks with overlap
  const blocks = splitIntoSemanticBlocks(cleanDocText, chunkSize);
  const rawChunks = [];
  let currentChunkText = '';

  for (let i = 0; i < blocks.length; i++) {
    const block = blocks[i];
    const candidate = currentChunkText ? currentChunkText + '\n\n' + block : block;

    if (candidate.length <= chunkSize) {
      currentChunkText = candidate;
    } else {
      if (currentChunkText.length >= minChunkLength) {
        rawChunks.push(currentChunkText.trim());
      }

      // Calculate overlap from current chunk's tail
      let overlapText = '';
      if (chunkOverlap > 0 && currentChunkText.length > chunkOverlap) {
        // Extract approximately chunkOverlap characters from end of current chunk
        const tail = currentChunkText.slice(-chunkOverlap);
        // Find first word or sentence boundary in the tail to start cleanly
        const firstSpace = tail.indexOf(' ');
        const firstNewline = tail.indexOf('\n');
        const boundary = firstNewline !== -1 ? firstNewline : firstSpace;
        overlapText = boundary !== -1 ? tail.slice(boundary).trim() : tail.trim();
      }

      currentChunkText = overlapText ? overlapText + '\n\n' + block : block;
    }
  }

  if (currentChunkText.trim().length >= minChunkLength) {
    rawChunks.push(currentChunkText.trim());
  } else if (rawChunks.length > 0 && currentChunkText.trim().length > 0) {
    // If leftover fragment is smaller than minChunkLength, append it to previous chunk
    rawChunks[rawChunks.length - 1] += '\n\n' + currentChunkText.trim();
  }

  // Final formatting with metadata and chunk identifiers
  return rawChunks.map((chunkText, index) => ({
    id: generateChunkId(url, index),
    sourceUrl: url,
    title,
    crawledAt,
    docIndex,
    chunkIndex: index,
    totalChunks: rawChunks.length,
    text: chunkText,
    charCount: chunkText.length,
    wordCount: chunkText.split(/\s+/).filter(Boolean).length
  }));
}

/**
 * Processes an entire collection of raw documents into deduplicated, metadata-enriched chunks.
 * @param {Array} documents - Raw crawled document array
 * @param {object} options - Configuration overrides
 * @returns {{ chunks: Array, report: object }}
 */
export function chunkDocuments(documents = [], options = {}) {
  const chunkSize = options.chunkSize || 800;
  const chunkOverlap = options.chunkOverlap || 150;
  const minChunkLength = options.minChunkLength || 50;

  const allChunks = [];
  let duplicateChunksSkipped = 0;
  let emptyDocumentsSkipped = 0;

  documents.forEach((doc, docIndex) => {
    if (!doc || !doc.text || doc.text.trim().length === 0) {
      emptyDocumentsSkipped++;
      return;
    }

    // Deduplication set scoped to the current document only
    const docSeenFingerprints = new Set();

    const docChunks = createChunks(doc.text, {
      url: doc.url || '',
      title: doc.title || 'Indus University',
      crawledAt: doc.crawledAt || new Date().toISOString(),
      docIndex
    }, {
      chunkSize,
      chunkOverlap,
      minChunkLength
    });

    for (const chunk of docChunks) {
      const fingerprint = getChunkFingerprint(chunk.text);
      // Skip duplicate chunks within the same document
      if (docSeenFingerprints.has(fingerprint)) {
        duplicateChunksSkipped++;
        continue;
      }
      docSeenFingerprints.add(fingerprint);
      allChunks.push(chunk);
    }
  });

  // Calculate statistics
  const charCounts = allChunks.map(c => c.charCount);
  const wordCounts = allChunks.map(c => c.wordCount);

  const report = {
    createdAt: new Date().toISOString(),
    config: {
      chunkSize,
      chunkOverlap,
      minChunkLength
    },
    counts: {
      inputDocuments: documents.length,
      processedDocuments: documents.length - emptyDocumentsSkipped,
      totalChunks: allChunks.length,
      duplicateChunksSkipped,
      emptyDocumentsSkipped
    },
    sizeStatistics: {
      minChars: charCounts.length ? Math.min(...charCounts) : 0,
      maxChars: charCounts.length ? Math.max(...charCounts) : 0,
      avgChars: charCounts.length ? Math.round(charCounts.reduce((a, b) => a + b, 0) / charCounts.length) : 0,
      minWords: wordCounts.length ? Math.min(...wordCounts) : 0,
      maxWords: wordCounts.length ? Math.max(...wordCounts) : 0,
      avgWords: wordCounts.length ? Math.round(wordCounts.reduce((a, b) => a + b, 0) / wordCounts.length) : 0
    }
  };

  return { chunks: allChunks, report };
}
