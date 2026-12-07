/**
 * Citation Validation & Attribution Module
 *
 * Validates, sanitizes, and maps citations in LLM-generated answers against
 * the authentic evidence chunks returned by the retrieval engine.
 * Enforces genuine claim-to-source relevance, extracts factually supporting excerpts,
 * and strips fabricated URLs or ungrounded claims.
 */

const STOP_WORDS = new Set([
  'the', 'is', 'are', 'was', 'were', 'of', 'in', 'and', 'to', 'a', 'an', 'that', 'for', 'on', 'with',
  'as', 'this', 'it', 'from', 'by', 'or', 'be', 'at', 'which', 'will', 'would', 'shall', 'should',
  'can', 'could', 'has', 'have', 'had', 'state', 'states', 'stated', 'according', 'source', 'sources',
  'indus', 'university', 'official', 'website', 'information', 'based', 'provided', 'following',
  'mentioned', 'mentions', 'about', 'details', 'details:', 'regarding', 'also', 'such', 'well',
  // Roman Urdu stop words
  'hai', 'hain', 'mein', 'hote', 'hota', 'hoti', 'hotein', 'konse', 'konsa', 'kya', 'kia',
  'batao', 'bataen', 'bata', 'den', 'dedo', 'kahan', 'kaha', 'ye', 'yeh', 'unka', 'uski', 'iska'
]);

/**
 * Strips repetitive, robotic source-attribution preambles from the start of an answer,
 * making responses direct and natural.
 * Preserves abstention statements where lack of official records is the actual answer.
 *
 * @param {string} text
 * @returns {string}
 */
export function stripRepetitivePreamble(text) {
  if (!text || typeof text !== 'string') return text || '';

  let cleaned = text.trim();

  // Preserve legitimate standalone abstention statements
  const isAbstentionStatement =
    /no\s+sufficient\s+evidence\s+was\s+found|could\s+not\s+be\s+verified|maloomat\s+dastiyab\s+nahi|معلومات\s*دستیاب\s*نہیں/i.test(cleaned);
  if (isAbstentionStatement) {
    return cleaned;
  }

  // Replace robotic negative record preamble with direct natural expression
  const docNotPreambleRegex = /^(?:official\s+)?(?:indus\s+university\s+)?website\s+records\s+do\s+not\s+(?:document|contain|provide)\s+(?:whether\s+)?/i;
  if (docNotPreambleRegex.test(cleaned)) {
    cleaned = cleaned.replace(docNotPreambleRegex, "I couldn't find confirmed information about whether ");
  }

  // English repetitive preamble regex:
  // Matches "According to...", "Based on...", "As per the official website...", etc.
  const englishPreambleRegex = /^(?:(?:according\s+to|based\s+on|as\s+per)\s+(?:the\s+)?(?:available\s+)?(?:official\s+)?(?:indus\s+university\s+)?(?:university\s+)?(?:website|records?|sources?|details?|information)(?:\s+of\s+(?:the\s+)?(?:official\s+)?indus\s+university)?(?:,\s*|\s*:\s*|\s+))+/i;

  // Roman Urdu repetitive preamble regex:
  // Matches "Official Indus University website records ke mutabiq", "Indus University mein official website records ke mutabiq", "Website records ke mutabiq", etc.
  const urduPreambleRegex = /^(?:(?:indus\s+university\s+(?:mein\s+|ke\s+)?)?(?:official\s+)?(?:indus\s+university\s+)?(?:official\s+)?(?:website\s+)?(?:records?\s+)?(?:ke\s+)?mutabiq(?:,\s*|\s*:\s*|\s+))+/i;

  // Urdu script repetitive preamble regex:
  const urduScriptPreambleRegex = /^(?:(?:انڈس\s*یونیورسٹی\s*(?:کی\s*)?)?(?:آفیشل\s*)?(?:ویب\s*سائٹ\s*)?(?:کے\s*ریکارڈ\s*)?کے\s*مطابق(?:،\s*|:\s*|\s+))+/;

  if (englishPreambleRegex.test(cleaned)) {
    cleaned = cleaned.replace(englishPreambleRegex, '');
  } else if (urduPreambleRegex.test(cleaned)) {
    cleaned = cleaned.replace(urduPreambleRegex, '');
  } else if (urduScriptPreambleRegex.test(cleaned)) {
    cleaned = cleaned.replace(urduScriptPreambleRegex, '');
  }

  cleaned = cleaned.trim();
  if (cleaned.length > 0) {
    cleaned = cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
  }

  return cleaned || text;
}

/**
 * Detects whether generated text expresses an abstention or negative assertion
 * regarding university information or degree offerings, and distinguishes
 * between full abstentions and compound/partial responses.
 *
 * Supports English, Roman Urdu, and Urdu script.
 *
 * @param {string} text
 * @returns {{
 *   isAbstaining: boolean,
 *   isPartial: boolean,
 *   hasNegativeClaim: boolean,
 *   hasPositiveClaim: boolean
 * }}
 */
export function detectAbstentionOrNegativeClaim(text) {
  if (!text || typeof text !== 'string') {
    return { isAbstaining: false, isPartial: false, hasNegativeClaim: false, hasPositiveClaim: false };
  }

  const clean = text.toLowerCase();

  // Full abstention / negative assertion patterns in English, Roman Urdu, and Urdu
  const fullAbstentionRegex =
    /(?:could\s+not|couldn't|cannot|unable\s+to)\s+(?:find|locate|confirm|verify)\s+(?:any\s+)?(?:confirmed\s+|official\s+)?(?:[a-z-]+\s+){0,2}(?:information|evidence|record|records|details?|fees?)/i.test(clean) ||
    /(?:no\s+sufficient\s+evidence\s+was\s+found|could\s+not\s+be\s+verified|not\s+detailed\s+in|not\s+listed\s+in\s+(?:the\s+)?(?:official\s+)?records?|not\s+published\s+in\s+(?:the\s+)?(?:official\s+)?(?:fee|website|university)\s+(?:schedule|records?)|not\s+part\s+of\s+(?:the\s+)?(?:university's\s+)?(?:academic\s+)?offerings?)/i.test(clean) ||
    /(?:official\s+)?records?\s+do\s+not\s+(?:contain|document|provide|list)/i.test(clean) ||
    /(?:does\s+not|doesn't)\s+(?:offer|provide|have|conduct)\s+(?:a\s+|an\s+)?(?:phd|degree|program|doctorate|bs|ms)/i.test(clean) ||
    /\b(?:dastiyab\s+nahi|dastyab\s+nahi|tasdeeq\s+nahi|tasdeeq\s+shuda\s+maloomat\s+nahi|nahi\s+mil\s+sakeen|publish\s+nahi\s+(?:ki\s+gayi|kiye\s+gaye)|offer\s+nahi\s+karta|karwata\s+nahi)\b/i.test(clean) ||
    /معلومات\s*دستیاب\s*نہیں|تصدیق\s*نہیں|پیش\s*نہیں\s*کرتا/.test(clean);

  // Positive affirmation patterns indicating supported degrees or confirmed facts
  let positiveAffirmation = false;
  if (/\b(?:does\s+not|doesn't|not)\s+offer\b/i.test(clean)) {
    // If the answer says "does not offer", check if there is ALSO a positive affirmation elsewhere in the answer
    positiveAffirmation =
      /\b(?:yes,?\s+indus\s+(?:university\s+)?offers?|indus\s+university\s+offers\s+(?:bs|ms|bachelor|master|the))\b/i.test(clean) ||
      /\b(?:haan,?\s+indus|indus\s+(?:university\s+)?mein\s+.*offer\s+hota)\b/i.test(clean);
  } else {
    positiveAffirmation =
      /\b(?:yes,?\s+indus|indus\s+university\s+offers?|offers?\s+(?:a\s+|the\s+)?(?:bachelor|master|bs|ms|doctor\s+of\s+physical\s+therapy|associate\s+degree))\b/i.test(clean) ||
      /\b(?:haan,?\s+indus|indus\s+(?:university\s+)?mein\s+.*offer\s+hota)\b/i.test(clean) ||
      /\b(?:located\s+at|st-2d|gulshan-e-iqbal|pkr\s*[\d,]+|per\s+credit\s+hour)\b/i.test(clean);
  }

  const hasNegativeClaim = fullAbstentionRegex ||
    /(?:not\s+(?:confirmed|detailed|mentioned|listed|available|offered|found)|no\s+(?:record|evidence|information|details?)\s+(?:is\s+)?available|unconfirmed|unverified|cannot\s+be\s+confirmed)/i.test(clean);

  // If answer contains BOTH a verified positive affirmation AND an unverified negative claim -> PARTIAL
  if (hasNegativeClaim && positiveAffirmation) {
    return {
      isAbstaining: false,
      isPartial: true,
      hasNegativeClaim: true,
      hasPositiveClaim: true,
    };
  }

  return {
    isAbstaining: fullAbstentionRegex,
    isPartial: false,
    hasNegativeClaim,
    hasPositiveClaim: positiveAffirmation,
  };
}

/**
 * Normalizes Markdown formatting: unescapes unnecessary backslashes and decodes HTML entities.
 *
 * @param {string} text
 * @returns {string}
 */
export function normalizeMarkdownFormatting(text) {
  if (!text || typeof text !== 'string') return '';
  let cleaned = text;

  // Unescape backslash-escaped Markdown formatting characters: \*\*bold\*\* -> **bold**, \_italic\_ -> _italic_
  cleaned = cleaned.replace(/\\([*_#[\]()\-+~`>])/g, '$1');

  // Decode common HTML character entities often injected by tokenizers or raw web content
  cleaned = cleaned
    .replace(/&#x20;/gi, ' ')
    .replace(/&#32;/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'");

  // Normalize bullet list markers: replace raw * bullets with clean - bullets if mixed
  cleaned = cleaned.replace(/^([ \t]*)\*[ \t]+/gm, '$1- ');

  return cleaned;
}

/**
 * Extracts salient content tokens from text (excluding generic stop words).
 * Supports English, Roman Urdu, and Unicode Urdu script tokens.
 *
 * @param {string} text
 * @returns {string[]}
 */
export function extractContentTerms(text) {
  if (!text || typeof text !== 'string') return [];
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s@.%-]/gu, ' ')
    .split(/\s+/)
    .filter((t) => t.length > 2 && !STOP_WORDS.has(t));
}

/**
 * Scans a chunk's text to find the most relevant supporting excerpt
 * for a generated answer / claim and query.
 * Returns null if no segment reaches the relevance threshold.
 *
 * @param {string} chunkText - Full text of the retrieved chunk
 * @param {string} answerText - Generated answer or claim text
 * @param {string} [query=''] - User query
 * @param {number} [windowSize=220] - Target excerpt length
 * @returns {{ excerpt: string, score: number } | null}
 */
export function findSupportingExcerpt(chunkText, answerText, query = '', windowSize = 220) {
  if (!chunkText || typeof chunkText !== 'string' || chunkText.trim().length === 0) {
    return null;
  }

  const answerTerms = extractContentTerms(answerText);
  const queryTerms = extractContentTerms(query);
  const allTerms = Array.from(new Set([...answerTerms, ...queryTerms]));
  if (allTerms.length === 0) return null;

  const lowerChunk = chunkText.toLowerCase();
  const matchPositions = [];

  for (const term of allTerms) {
    let pos = 0;
    while ((pos = lowerChunk.indexOf(term, pos)) !== -1) {
      // Weight highly distinctive tokens (emails, numbers/percentages, longer proper nouns)
      const weight = term.includes('@') || /^\d+%?$/.test(term) ? 4 : (term.length > 4 ? 2 : 1);
      matchPositions.push({ pos, len: term.length, weight, term });
      pos += term.length;
    }
  }

  if (matchPositions.length === 0) return null;

  let maxScore = 0;
  let bestWindowStart = 0;

  // Sliding window to locate region with highest density of unique matching terms
  const step = 15;
  for (let start = 0; start < chunkText.length; start += step) {
    const end = start + windowSize;
    let score = 0;
    const seenTerms = new Set();
    for (const m of matchPositions) {
      if (m.pos >= start && m.pos <= end) {
        if (!seenTerms.has(m.term)) {
          seenTerms.add(m.term);
          score += m.weight;
        }
      }
    }
    if (score > maxScore) {
      maxScore = score;
      bestWindowStart = start;
    }
  }

  // Minimum relevance threshold: must match key terms with score >= 4
  if (maxScore < 4) {
    return null;
  }

  // Center window around the median position of matched terms in the best window
  const windowTerms = matchPositions.filter(
    (m) => m.pos >= bestWindowStart && m.pos <= bestWindowStart + windowSize
  );
  const medianPos = windowTerms.length > 0
    ? windowTerms.reduce((sum, m) => sum + m.pos, 0) / windowTerms.length
    : bestWindowStart + windowSize / 2;

  let start = Math.max(0, Math.floor(medianPos - windowSize / 2));
  let end = Math.min(chunkText.length, start + windowSize);

  // Align start and end to word boundaries
  while (start > 0 && !/\s/.test(chunkText[start])) {
    start--;
  }
  while (end < chunkText.length && !/\s/.test(chunkText[end])) {
    end++;
  }

  let excerpt = chunkText
    .slice(start, end)
    .replace(/^#+\s*/gm, '')
    .replace(/^[—\-_*]+\s*/gm, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (start > 0 && !excerpt.startsWith('...')) excerpt = '...' + excerpt;
  if (end < chunkText.length && !excerpt.endsWith('...')) excerpt = excerpt + '...';

  return { excerpt, score: maxScore };
}

/**
 * Validates citations in generated text against retrieved evidence chunks.
 *
 * @param {string} rawAnswer - The text generated by the LLM
 * @param {Array<object>} evidenceChunks - Validated retrieved chunks used in the prompt
 * @param {Array<object>} retrievalSources - High-level deduplicated sources from retrieval
 * @param {string} [query=''] - The user query to aid claim-to-source alignment
 * @returns {{
 *   answer: string,
 *   citedSources: Array<{ index: number, title: string, url: string, excerpt?: string, hasSupportingEvidence?: boolean }>,
 *   allSources: Array<{ title: string, url: string, highestSimilarity?: number }>,
 *   hasHallucinatedUrls: boolean,
 *   strippedUrls: string[],
 *   isClaimSupported: boolean
 * }}
 */
export function validateAndEnforceCitations(rawAnswer, evidenceChunks = [], retrievalSources = [], query = '') {
  if (!rawAnswer || typeof rawAnswer !== 'string') {
    return {
      answer: '',
      citedSources: [],
      allSources: retrievalSources.map((s) => ({ title: s.title, url: s.url })),
      hasHallucinatedUrls: false,
      strippedUrls: [],
      isClaimSupported: false,
    };
  }

  // 1. Build authentic evidence URL and source map with relevant excerpt extraction
  const evidenceSourceMap = new Map(); // Index (1-based) -> Source Citation Object
  const validUrlSet = new Set();

  evidenceChunks.forEach((chunk, idx) => {
    const sourceIndex = idx + 1;
    const url = (chunk.sourceUrl || '').trim();
    const title = (chunk.title || 'Official Document').trim();
    const support = findSupportingExcerpt(chunk.text, rawAnswer, query);

    if (url) {
      evidenceSourceMap.set(sourceIndex, {
        index: sourceIndex,
        title,
        url,
        excerpt: support ? support.excerpt : undefined,
        hasSupportingEvidence: Boolean(support),
        score: support ? support.score : 0,
      });
      validUrlSet.add(url.toLowerCase());
    }
  });

  retrievalSources.forEach((source) => {
    if (source.url) {
      validUrlSet.add(source.url.toLowerCase());
    }
  });

  // Approved institutional online inquiry portal and official admission links
  validUrlSet.add('http://inquiry.induscms.com:81/ords/r/erasoft/a200/login');
  validUrlSet.add('http://inquiry.induscms.com:81/ords/r/erasoft/a200/login?session=1837020727331');
  validUrlSet.add('https://www.indus.edu.pk/admission.php');
  validUrlSet.add('https://www.indus.edu.pk/faq.php');

  // 2. Scan and validate any markdown or raw URLs in the generated text
  let sanitized = normalizeMarkdownFormatting(rawAnswer);
  const strippedUrls = [];
  let hasHallucinatedUrls = false;

  const urlRegex = /https?:\/\/[^\s)\]]+/gi;
  sanitized = sanitized.replace(urlRegex, (matchedUrl) => {
    const cleanUrl = matchedUrl.replace(/[.,;:!?]+$/, '');
    const isAuthentic = validUrlSet.has(cleanUrl.toLowerCase());
    if (!isAuthentic) {
      hasHallucinatedUrls = true;
      strippedUrls.push(cleanUrl);
      return ''; // Strip hallucinated URL
    }
    return matchedUrl;
  });

  // 3. Detect which [Source N] tags were cited by the model
  const citedSourceIndices = new Set();
  const sourceTagRegex = /\[Source\s*(\d+)\]/gi;
  let match;
  while ((match = sourceTagRegex.exec(sanitized)) !== null) {
    const idx = parseInt(match[1], 10);
    if (evidenceSourceMap.has(idx)) {
      citedSourceIndices.add(idx);
    }
  }

  // 4. Map citations to authentic evidence chunks:
  // If the model cited [Source N], attach the corresponding source.
  // If no explicit tags were placed in text, attach only chunks that actually support the claims.
  const citedSources = [];
  if (citedSourceIndices.size > 0) {
    for (const idx of citedSourceIndices) {
      citedSources.push(evidenceSourceMap.get(idx));
    }
  } else if (
    evidenceChunks.length > 0 &&
    !sanitized.includes('could not be verified') &&
    !sanitized.includes('no sufficient evidence') &&
    !sanitized.includes('dastiyab nahi') &&
    !sanitized.includes('معلومات دستیاب نہیں')
  ) {
    for (const [, item] of evidenceSourceMap.entries()) {
      if (item.hasSupportingEvidence && citedSources.length < 3) {
        citedSources.push(item);
      }
    }
  }

  // 5. Deduplicate cited sources by URL, prioritizing the chunk with a supporting excerpt
  const uniqueCitedSources = [];
  const seenCitedUrls = new Map();
  for (const s of citedSources) {
    const existing = seenCitedUrls.get(s.url);
    if (!existing) {
      seenCitedUrls.set(s.url, s);
      uniqueCitedSources.push(s);
    } else if (!existing.excerpt && s.excerpt) {
      const pos = uniqueCitedSources.indexOf(existing);
      if (pos !== -1) uniqueCitedSources[pos] = s;
      seenCitedUrls.set(s.url, s);
    }
  }

  // 6. Verify claim-to-source support:
  // An answer is considered supported if it is an abstention OR if at least one cited source contains genuine supporting evidence.
  const claimAnalysis = detectAbstentionOrNegativeClaim(sanitized);
  const isAbstention = claimAnalysis.isAbstaining;

  let activeCitedSources = uniqueCitedSources;
  if (isAbstention) {
    activeCitedSources = [];
  } else if (claimAnalysis.isPartial) {
    // For partial responses, retain citations that actually support the positive claim
    // and suppress chunks that were only matched on the unverified subject.
    activeCitedSources = uniqueCitedSources.filter((s) => {
      const url = (s.url || '').toLowerCase();
      return /course\.php|criteria\.php|fee\.php/.test(url) || Boolean(s.hasSupportingEvidence);
    });
  }

  const hasSupportingCitation = activeCitedSources.some((s) => Boolean(s.hasSupportingEvidence));
  const isClaimSupported = isAbstention || hasSupportingCitation;

  // 7. Format sources list for the response payload
  const allSources = (retrievalSources.length > 0 ? retrievalSources : evidenceChunks).map((s) => ({
    title: s.title || 'Official Document',
    url: s.url || s.sourceUrl,
    highestSimilarity: typeof s.highestSimilarity === 'number' ? s.highestSimilarity : s.similarity,
  }));

  // Clean double spaces and ensure normalized Markdown
  sanitized = normalizeMarkdownFormatting(sanitized);

  // Strip all inline [Source N] tags from sentences, paragraphs, and bullet points
  sanitized = sanitized.replace(/\[Source\s*\d+(?:,\s*Source\s*\d+)*\]/gi, '');
  // Clean up punctuation spacing after stripped inline tags (e.g., "word , " -> "word, ")
  sanitized = sanitized.replace(/\s+([.,;:])/g, '$1');

  // Strip redundant unverified disclaimer blocks if generated by model or appended in error
  sanitized = sanitized
    .replace(/(?:\r?\n)*\*{0,2}Unverified\s+from\s+indexed\s+web\s+content:?\*{0,2}\s*(?:This\s+response\s+could\s+not\s+be\s+conclusively\s+verified\s+from\s+indexed\s+university\s+web\s+documents\.?\s*(?:Please\s+confirm\s+with\s+the\s+relevant\s+department\s+or\s+admissions\s+office\.?)?)?/gi, '')
    .replace(/This\s+response\s+could\s+not\s+be\s+conclusively\s+verified\s+from\s+indexed\s+university\s+web\s+documents\.?\s*(?:Please\s+confirm\s+with\s+the\s+relevant\s+department\s+or\s+admissions\s+office\.?)?/gi, '')
    .trim();

  // Strip any existing model-generated Sources section to enforce clean, deduplicated authentic formatting
  sanitized = sanitized.replace(/(?:\r?\n)+\*{0,2}Sources\*{0,2}[\s\S]*$/i, '').trim();

  // Strip repetitive, robotic source-attribution preambles to ensure direct, natural responses
  if (!isAbstention) {
    sanitized = stripRepetitivePreamble(sanitized);
  }

  // If answer is supported by evidence and not an abstention, append clean standardized Sources section
  if (!isAbstention && activeCitedSources.length > 0) {
    const formattedSourcesBlock = [
      '**Sources**',
      ...activeCitedSources.map((s, idx) => `${idx + 1}. ${s.title} — [${s.url}](${s.url})`),
    ].join('\n');
    sanitized = `${sanitized}\n\n${formattedSourcesBlock}`;
  }

  sanitized = sanitized.replace(/[ \t]{2,}/g, ' ').replace(/\n{3,}/g, '\n\n').trim();

  return {
    answer: sanitized,
    citedSources: activeCitedSources,
    allSources,
    hasHallucinatedUrls,
    strippedUrls,
    isClaimSupported,
    isPartial: claimAnalysis.isPartial,
    isAbstention,
  };
}

export default {
  validateAndEnforceCitations,
  detectAbstentionOrNegativeClaim,
  stripRepetitivePreamble,
  findSupportingExcerpt,
  extractContentTerms,
};
