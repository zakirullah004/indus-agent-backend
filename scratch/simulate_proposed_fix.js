/**
 * Simulation of proposed fix on live ChromaDB vector store & Generation
 */

import { VectorStore } from '../src/vectorstore/index.js';
import { generateEmbedding } from '../src/embeddings/index.js';
import {
  stemToken,
  INSTITUTIONAL_ANCHORS,
  GENERIC_ATTRIBUTES,
  QUERY_SYNONYMS,
  convertDistanceToSimilarity,
  classifyConfidence,
  extractSources,
  computeLexicalScore,
  tokenizeAndExpandQuery,
} from '../src/retrieval/index.js';
import { generateAnswer } from '../src/generation/index.js';
import { config } from '../src/config/index.js';

// Proposed Roman Urdu additions to STOPWORDS
const ROMAN_URDU_STOPWORDS = new Set([
  'ma', 'me', 'mein', 'main',
  'konse', 'kaunse', 'konsa', 'kaunsa', 'kon', 'kaun',
  'hotein', 'hote', 'hota', 'hoti', 'ha', 'hai', 'hain',
  'ka', 'ke', 'ki', 'ko',
  'kya', 'kia',
  'batao', 'bataen', 'batayein', 'bata',
  'kitne', 'kitna', 'kitni',
  'chahiye', 'chahye',
]);

const PROPOSED_STOPWORDS = new Set([
  'a', 'about', 'an', 'are', 'as', 'at', 'be', 'by', 'for', 'from', 'how', 'in',
  'is', 'it', 'of', 'on', 'or', 'that', 'the', 'this', 'to', 'was', 'what',
  'when', 'where', 'which', 'who', 'will', 'with', 'can', 'you', 'provide', 'do', 'does',
  'did', 'have', 'has', 'had', 'i', 'me', 'my', 'we', 'our', 'your', 'please',
  'tell', 'give', 'any', 'some', 'there', 'their', 'much', 'many', 'get', 'show',
  'explain', 'and', 'not', 'current',
  'want', 'wants', 'take', 'taking', 'apply', 'applying', 'need', 'needs',
  'join', 'joining', 'like', 'know', 'find', 'check', 'list', 'lists', 'interested',
  ...ROMAN_URDU_STOPWORDS,
]);

function normalizeDegreeAliases(query) {
  if (!query || typeof query !== 'string') return query || '';
  return query
    .replace(/\b(?:bs[\s_-]?se|b\.s\.?[\s_-]?s\.?e\.?)\b/gi, 'BS Software Engineering BSSE')
    .replace(/\b(?:bs[\s_-]?cs|b\.s\.?[\s_-]?c\.?s\.?)\b/gi, 'BS Computer Science BSCS')
    .replace(/\b(?:bs[\s_-]?it|b\.s\.?[\s_-]?i\.?t\.?)\b/gi, 'BS Information Technology BSIT');
}

function extractSpecificEntityTokens(query) {
  if (!query || typeof query !== 'string') return [];
  const normalized = normalizeDegreeAliases(query);
  const raw = normalized
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/[\s-]+/)
    .filter((t) => t.length > 1 && !PROPOSED_STOPWORDS.has(t));
  return raw.filter((t) => {
    const s = stemToken(t);
    return !INSTITUTIONAL_ANCHORS.has(s) && !GENERIC_ATTRIBUTES.has(s);
  });
}

function isProgramCatalogQuery(query) {
  if (!query || typeof query !== 'string') return false;
  const specificTokens = extractSpecificEntityTokens(query);
  if (specificTokens.length > 0) {
    return false;
  }
  const q = query.toLowerCase();
  const hasProgramTerm = /\b(?:programs?|programmes?|degrees?|courses?|undergraduate|postgraduate|academics?)\b/i.test(q);
  const hasCatalogIntent =
    /\b(?:offered?|available|list|all|what|options?|catalog|catalogue|konse|kaunse|konsa|kaunsa|kya|kia|batao|bataen)\b/i.test(q) ||
    (/\b(?:programs?|programmes?)\b/i.test(q) && /\b(?:undergraduate|postgraduate|degree|degrees)\b/i.test(q));
  return hasProgramTerm && hasCatalogIntent;
}

function evaluateEvidenceSufficiency(query, candidates) {
  if (!query || typeof query !== 'string') {
    return { isSufficient: false, reason: 'Invalid or empty query' };
  }
  if (!candidates || candidates.length === 0) {
    return { isSufficient: false, reason: 'No retrieved candidates' };
  }

  const normalized = normalizeDegreeAliases(query);
  const specificTokens = extractSpecificEntityTokens(normalized);
  if (specificTokens.length === 0) {
    return { isSufficient: true, reason: 'Supported by general institutional context' };
  }

  const candidateTexts = candidates
    .map((c) => ((c.title || '') + ' ' + (c.text || '')).toLowerCase())
    .join(' ');
  const docTokens = new Set(
    candidateTexts.replace(/[^a-z0-9\s-]/g, ' ').split(/[\s-]+/).map(stemToken)
  );

  const matchedTokens = specificTokens.filter((t) => {
    const s = stemToken(t);
    if (docTokens.has(s)) return true;
    const syns = QUERY_SYNONYMS[t] || [];
    return syns.some((syn) => docTokens.has(stemToken(syn)));
  });

  const missingTokens = specificTokens.filter((t) => {
    const s = stemToken(t);
    if (docTokens.has(s)) return false;
    const syns = QUERY_SYNONYMS[t] || [];
    return !syns.some((syn) => docTokens.has(stemToken(syn)));
  });

  const matchRatio = matchedTokens.length / specificTokens.length;
  const isMissingCritical = missingTokens.length > 0 && (specificTokens.length <= 2 || matchRatio < 0.75);

  if (isMissingCritical) {
    return {
      isSufficient: false,
      reason: `Official website index does not contain evidence for specific entity/terms: ${missingTokens.join(', ')}`,
      details: { specificTokens, matchedTokens, missingTokens, matchRatio },
    };
  }

  return {
    isSufficient: true,
    reason: `Specific entity evidence confirmed in retrieved context: ${matchedTokens.join(', ')}`,
    details: { specificTokens, matchedTokens, missingTokens, matchRatio },
  };
}

async function simulatedRetrieve(query, options = {}) {
  const topK = Math.max(1, Number(options.limit || options.topK || 5));
  const threshold = 0.48;
  const filterByThreshold = options.filterByThreshold !== false;
  const isHybrid = options.hybrid !== false;
  const metric = 'l2';

  const vectorStore = new VectorStore();
  const embedFn = generateEmbedding;

  const normalizedQuery = normalizeDegreeAliases(query.trim());
  const isCatalog = isProgramCatalogQuery(query.trim());

  let embeddingQuery;
  if (isCatalog) {
    embeddingQuery = 'Programmes Offered: Undergraduate, Post-Graduate, Transnational, and Professional degree programs at Indus University';
  } else {
    const hasInstitutionalAnchor = /\bindus\b|\biu\b/i.test(normalizedQuery);
    const specificEntityTokens = extractSpecificEntityTokens(normalizedQuery);
    if (!hasInstitutionalAnchor && specificEntityTokens.length === 0) {
      embeddingQuery = `${normalizedQuery} Indus University`;
    } else {
      embeddingQuery = normalizedQuery;
    }
  }

  const queryVector = await embedFn(embeddingQuery);
  await vectorStore.assertConnection();
  const candidatePoolSize = isHybrid ? Math.max(topK * 12, 60) : topK;
  const rawMatches = await vectorStore.queryByVector(queryVector, candidatePoolSize);

  if (isCatalog) {
    try {
      const col = await vectorStore.getCollection();
      const courseRes = await col.get({
        where: { sourceUrl: 'https://www.indus.edu.pk/course.php' },
        include: ['documents', 'metadatas', 'embeddings'],
      });
      const existingIds = new Set(rawMatches.map((m) => m.id));
      if (courseRes && Array.isArray(courseRes.ids)) {
        courseRes.ids.forEach((id, idx) => {
          if (!existingIds.has(id)) {
            const cEmb = courseRes.embeddings ? courseRes.embeddings[idx] : null;
            let dist = 1.0;
            if (cEmb && Array.isArray(cEmb) && queryVector) {
              let dot = 0;
              for (let j = 0; j < 384; j++) dot += queryVector[j] * cEmb[j];
              dist = Math.max(0, 2 - 2 * dot);
            }
            rawMatches.push({
              id,
              document: courseRes.documents ? courseRes.documents[idx] : '',
              metadata: courseRes.metadatas ? courseRes.metadatas[idx] : {},
              distance: dist,
            });
          }
        });
      }
    } catch (err) {}
  }

  const candidates = rawMatches.map((match, idx) => {
    const rawDistance = typeof match.distance === 'number' ? match.distance : 0;
    const similarity = Number(convertDistanceToSimilarity(rawDistance, metric).toFixed(4));
    const metadata = match.metadata || {};
    return {
      id: match.id,
      text: match.document || '',
      sourceUrl: metadata.sourceUrl || '',
      title: metadata.title || '',
      similarity,
      denseRank: idx + 1,
      metadata,
    };
  });

  const topSimilarity = candidates.length > 0 ? candidates[0].similarity : 0;
  const confidence = candidates.length === 0 ? 'insufficient' : classifyConfidence(topSimilarity, threshold);
  if (confidence === 'insufficient') {
    return {
      query,
      status: 'insufficient_evidence',
      confidence: 'insufficient',
      isSufficientEvidence: false,
      topSimilarity,
      results: [],
      candidates: candidates.slice(0, topK),
      sources: [],
    };
  }

  const evidenceCheck = evaluateEvidenceSufficiency(normalizedQuery, candidates);
  if (!evidenceCheck.isSufficient) {
    return {
      query,
      status: 'insufficient_evidence',
      confidence: 'insufficient',
      isSufficientEvidence: false,
      topSimilarity,
      evidenceReason: evidenceCheck.reason,
      results: [],
      candidates: candidates.slice(0, topK),
      sources: extractSources(candidates.slice(0, topK)),
    };
  }

  const filteredResults = candidates.filter((c) => c.similarity >= threshold);
  const returnedResults = filteredResults.slice(0, topK);
  return {
    query,
    status: 'supported',
    confidence,
    isSufficientEvidence: true,
    topSimilarity,
    results: returnedResults,
    candidates: candidates.slice(0, topK),
    sources: extractSources(returnedResults),
  };
}

async function main() {
  const queries = [
    'undergraduate degree ma konse programs ha',
    'programs konse offered hotein ha indus ma',
  ];

  for (const q of queries) {
    console.log(`\nTesting Query: "${q}"`);
    const ret = await simulatedRetrieve(q);
    console.log(`  Retrieval Status: ${ret.status} | Top Sim: ${ret.topSimilarity} | Matched: ${ret.results.length}`);
    console.log(`  Sources:`, ret.sources.map((s) => s.url));

    const gen = await generateAnswer({
      query: q,
      retrievalResult: ret,
    });
    console.log(`  Generation Status: ${gen.status} | Model: ${gen.model}`);
    console.log(`  Answer Snippet: "${gen.answer.slice(0, 160).replace(/\n/g, ' ')}..."`);
    console.log(`  Cited Sources:`, (gen.citedSources || []).map((s) => s.url));
  }
}

main().catch(console.error);
