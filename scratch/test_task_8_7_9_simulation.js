/**
 * Simulation and Validation Script for Task 8.7.9
 */

import { generateEmbedding } from '../src/embeddings/index.js';
import { VectorStore } from '../src/vectorstore/index.js';
import {
  convertDistanceToSimilarity,
  classifyConfidence,
  extractSources,
  stemToken,
  INSTITUTIONAL_ANCHORS,
  GENERIC_ATTRIBUTES,
  QUERY_SYNONYMS,
} from '../src/retrieval/index.js';
import { generateAnswer } from '../src/generation/index.js';

// Enhanced Degree Normalization
export function normalizeDegreeAliasesUpdated(query) {
  if (!query || typeof query !== 'string') return query || '';
  return query
    .replace(/\b(?:bs[\s_-]?(?:\(|\[)?\s*se(?:\s*(?:\)|\]))?|b\.s\.?[\s_-]?(?:\(|\[)?\s*s\.?e\.?(?:\s*(?:\)|\]))?)(?!\w)/gi, 'BS Software Engineering BSSE')
    .replace(/\b(?:bs[\s_-]?(?:\(|\[)?\s*cs(?:\s*(?:\)|\]))?|b\.s\.?[\s_-]?(?:\(|\[)?\s*c\.?s\.?(?:\s*(?:\)|\]))?)(?!\w)/gi, 'BS Computer Science BSCS')
    .replace(/\b(?:bs[\s_-]?(?:\(|\[)?\s*it(?:\s*(?:\)|\]))?|b\.s\.?[\s_-]?(?:\(|\[)?\s*i\.?t\.?(?:\s*(?:\)|\]))?)(?!\w)/gi, 'BS Information Technology BSIT');
}

export function isFeeQuery(query) {
  if (!query || typeof query !== 'string') return false;
  return /\b(?:fees?|tuition|dues?|charges?|fee\s+structure)\b/i.test(query);
}

export function extractSpecificEntityTokensUpdated(query) {
  if (!query || typeof query !== 'string') return [];
  const normalized = normalizeDegreeAliasesUpdated(query);
  const STOPWORDS = new Set([
    'a', 'about', 'an', 'are', 'as', 'at', 'be', 'by', 'for', 'from', 'how', 'in',
    'is', 'it', 'of', 'on', 'or', 'that', 'the', 'this', 'to', 'was', 'what',
    'when', 'where', 'which', 'who', 'will', 'with', 'can', 'you', 'provide', 'do', 'does',
    'did', 'have', 'has', 'had', 'i', 'me', 'my', 'we', 'our', 'your', 'please',
    'tell', 'give', 'any', 'some', 'there', 'their', 'much', 'many', 'get', 'show',
    'explain', 'and', 'not', 'current',
    'want', 'wants', 'take', 'taking', 'apply', 'applying', 'need', 'needs',
    'join', 'joining', 'like', 'know', 'find', 'check', 'list', 'lists', 'interested',
    'ma', 'me', 'mein', 'konse', 'kaunse', 'konsa', 'kaunsa', 'kon', 'kaun',
    'hotein', 'hote', 'hota', 'hoti', 'ha', 'hai', 'hain',
    'ka', 'ke', 'ki', 'ko', 'par', 'pe', 'kya', 'kia',
    'batao', 'bataen', 'batayein', 'bata', 'kitne', 'kitna', 'kitni',
    'chahiye', 'chahye', 'hoga', 'hogi', 'honge',
  ]);
  const raw = normalized
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/[\s-]+/)
    .filter((t) => t.length > 1 && !STOPWORDS.has(t));
  return raw.filter((t) => {
    const s = stemToken(t);
    return !INSTITUTIONAL_ANCHORS.has(s) && !GENERIC_ATTRIBUTES.has(s);
  });
}

export function evaluateEvidenceSufficiencyUpdated(query, candidates) {
  if (!query || typeof query !== 'string') {
    return { isSufficient: false, reason: 'Invalid or empty query' };
  }
  if (!candidates || candidates.length === 0) {
    return { isSufficient: false, reason: 'No retrieved candidates' };
  }

  const normalized = normalizeDegreeAliasesUpdated(query);
  const specificTokens = extractSpecificEntityTokensUpdated(normalized);
  if (specificTokens.length === 0) {
    return { isSufficient: true, reason: 'Supported by general institutional context' };
  }

  const candidateTexts = candidates
    .map((c) => ((c.title || '') + ' ' + (c.text || '')).toLowerCase())
    .join(' ');
  const docTokens = new Set(
    candidateTexts.replace(/[^a-z0-9\s-]/g, ' ').split(/[\s-]+/).map(stemToken)
  );

  const localSynonyms = {
    ...QUERY_SYNONYMS,
    computing: ['computer', 'science', 'software', 'engineering', 'bscs', 'bsse'],
  };

  const matchedTokens = specificTokens.filter((t) => {
    const s = stemToken(t);
    if (docTokens.has(s)) return true;
    const syns = localSynonyms[t] || [];
    return syns.some((syn) => docTokens.has(stemToken(syn)));
  });
  const missingTokens = specificTokens.filter((t) => {
    const s = stemToken(t);
    if (docTokens.has(s)) return false;
    const syns = localSynonyms[t] || [];
    return !syns.some((syn) => docTokens.has(stemToken(syn)));
  });

  const matchRatio = matchedTokens.length / specificTokens.length;
  const isMissingCritical = missingTokens.length > 0 && (specificTokens.length <= 2 || matchRatio < 0.75);

  if (isMissingCritical) {
    return {
      isSufficient: false,
      reason: `Official website index does not contain evidence for specific entity/terms: ${missingTokens.join(', ')}`,
      details: {
        specificTokens,
        matchedTokens,
        missingTokens,
        matchRatio,
      },
    };
  }

  return {
    isSufficient: true,
    reason: `Specific entity evidence confirmed in retrieved context: ${matchedTokens.join(', ')}`,
    details: {
      specificTokens,
      matchedTokens,
      missingTokens,
      matchRatio,
    },
  };
}

export function computeLexicalScoreUpdated(chunkText, chunkTitle, queryTokens, rawQuery = '') {
  const cleanTitle = (chunkTitle || '').toLowerCase();
  const cleanBody = (chunkText || '').toLowerCase();
  const combined = cleanTitle + ' ' + cleanBody;

  const STOPWORDS = new Set([
    'a', 'about', 'an', 'are', 'as', 'at', 'be', 'by', 'for', 'from', 'how', 'in',
    'is', 'it', 'of', 'on', 'or', 'that', 'the', 'this', 'to', 'was', 'what',
    'when', 'where', 'which', 'who', 'will', 'with', 'can', 'you', 'provide', 'do', 'does',
    'did', 'have', 'has', 'had', 'i', 'me', 'my', 'we', 'our', 'your', 'please',
    'tell', 'give', 'any', 'some', 'there', 'their', 'much', 'many', 'get', 'show',
    'explain', 'and', 'not', 'current',
  ]);

  const docTokens = combined
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/[\s-]+/)
    .filter((t) => t.length > 1 && !STOPWORDS.has(t))
    .map(stemToken);

  const tokenFreq = new Map();
  for (const t of docTokens) {
    tokenFreq.set(t, (tokenFreq.get(t) || 0) + 1);
  }

  let score = 0;
  for (const qt of queryTokens) {
    const count = tokenFreq.get(qt) || 0;
    if (count > 0) {
      const isAnchor = INSTITUTIONAL_ANCHORS.has(qt);
      const weight = isAnchor ? 0.35 : 1.5;
      score += weight * (1 + Math.log(count));
    }
  }

  // Exact phrase bonuses
  if (rawQuery && typeof rawQuery === 'string') {
    const cleanQ = rawQuery.toLowerCase().replace(/[^a-z0-9\s-]/g, ' ');
    const qWords = cleanQ.split(/\s+/).filter((w) => w.length > 2 && !STOPWORDS.has(w));
    for (let i = 0; i < qWords.length - 1; i++) {
      const w1 = stemToken(qWords[i]);
      const w2 = stemToken(qWords[i + 1]);
      if (INSTITUTIONAL_ANCHORS.has(w1) && INSTITUTIONAL_ANCHORS.has(w2)) continue;
      const bigram = qWords[i] + ' ' + qWords[i + 1];
      if (combined.includes(bigram)) score += 3.5;
      if (cleanTitle.includes(bigram)) score += 3.5;
    }
  }

  // Disambiguations
  const lowerQuery = (rawQuery || '').toLowerCase();
  if (lowerQuery.includes('vice')) {
    if (combined.includes('vice chancellor') || combined.includes('vice-chancellor') || combined.includes('vc@')) score += 4.0;
    if (!combined.includes('vice') && !combined.includes('vc')) score -= 5.0;
  }

  if (lowerQuery.includes('program') || lowerQuery.includes('programme') || lowerQuery.includes('degree') || lowerQuery.includes('course')) {
    if (cleanTitle.includes('program programmes') || cleanTitle.includes('programmes offered') || combined.includes('programmes offered') || combined.includes('programs offered')) {
      score += 4.5;
    }
  }

  if (/\bcampuses\b/i.test(lowerQuery) || (lowerQuery.includes('campus') && lowerQuery.includes('located'))) {
    if (cleanTitle.includes('education city') || combined.includes('education city')) score += 4.5;
  }

  // Fee schedule & tuition rate disambiguation:
  // Prefer actual monetary fee table chunks over general scholarship policy text
  if (/\b(?:fees?|tuition|dues?|charges?|rate)\b/i.test(lowerQuery)) {
    if (combined.includes('pkr') || combined.includes('per cr. hrs') || combined.includes('cr hr')) {
      score += 5.0;
    }
    if (combined.includes('scholarship policy') && !combined.includes('pkr') && !combined.includes('per cr. hrs')) {
      score -= 4.0;
    }
  }

  return Math.max(0, score);
}

export async function retrieveRelevantContextSimulated(query, options = {}) {
  const topK = options.topK || 5;
  const threshold = 0.48;
  const vectorStore = new VectorStore();

  const normalizedQuery = normalizeDegreeAliasesUpdated(query);
  const isFee = isFeeQuery(normalizedQuery);
  const isCatalog = /\b(?:programs?|programmes?|degrees?)\b/i.test(normalizedQuery) && /\b(?:offered?|available|list)\b/i.test(normalizedQuery);
  const isPluralCampusQuery = /\bcampuses\b/i.test(normalizedQuery);
  const hasInstitutionalAnchor = /\bindus\b|\biu\b/i.test(normalizedQuery);
  const specificEntityTokens = extractSpecificEntityTokensUpdated(normalizedQuery);

  let embeddingQuery;
  if (isCatalog) {
    embeddingQuery = 'Programmes Offered: Undergraduate, Post-Graduate, Transnational, and Professional degree programs at Indus University';
  } else if (isFee) {
    embeddingQuery = `Fee Structure & Scholarship Policy Fall 2026 ${normalizedQuery} Indus University`;
  } else if (!hasInstitutionalAnchor && specificEntityTokens.length === 0) {
    embeddingQuery = `${normalizedQuery} Indus University`;
  } else {
    embeddingQuery = normalizedQuery;
  }

  const queryVector = await generateEmbedding(embeddingQuery);
  await vectorStore.assertConnection();
  const rawMatches = await vectorStore.queryByVector(queryVector, 60);

  // Targeted fee candidate selection
  if (isFee) {
    try {
      const col = await vectorStore.getCollection();
      const feeRes = await col.get({
        where: { sourceUrl: 'https://www.indus.edu.pk/fee.php' },
        include: ['documents', 'metadatas', 'embeddings'],
      });
      const existingIds = new Set(rawMatches.map((m) => m.id));
      if (feeRes && Array.isArray(feeRes.ids)) {
        feeRes.ids.forEach((id, idx) => {
          if (!existingIds.has(id)) {
            const cEmb = feeRes.embeddings ? feeRes.embeddings[idx] : null;
            let dist = 1.0;
            if (cEmb && Array.isArray(cEmb) && queryVector) {
              let dot = 0;
              for (let j = 0; j < 384; j++) dot += queryVector[j] * cEmb[j];
              dist = Math.max(0, 2 - 2 * dot);
            }
            rawMatches.push({
              id,
              document: feeRes.documents ? feeRes.documents[idx] : '',
              metadata: feeRes.metadatas ? feeRes.metadatas[idx] : {},
              distance: dist,
            });
          }
        });
      }
    } catch (err) {}
  }

  const candidates = rawMatches.map((match, idx) => {
    const rawDistance = typeof match.distance === 'number' ? match.distance : 0;
    const similarity = Number(convertDistanceToSimilarity(rawDistance).toFixed(4));
    const metadata = match.metadata || {};
    return {
      id: match.id,
      text: match.document || '',
      sourceUrl: metadata.sourceUrl || '',
      title: metadata.title || '',
      chunkIndex: Number(metadata.chunkIndex ?? 0),
      docIndex: Number(metadata.docIndex ?? 0),
      distance: rawDistance,
      similarity,
      denseRank: idx + 1,
      metadata,
    };
  });

  const topSimilarity = candidates.length > 0 ? candidates[0].similarity : 0;
  const confidence = classifyConfidence(topSimilarity, threshold);
  if (confidence === 'insufficient') {
    return {
      query,
      status: 'insufficient_evidence',
      confidence: 'insufficient',
      isSufficientEvidence: false,
      topSimilarity,
      threshold,
      results: [],
      candidates: candidates.slice(0, topK),
      sources: [],
    };
  }

  const evidenceCheck = evaluateEvidenceSufficiencyUpdated(normalizedQuery, candidates);
  if (!evidenceCheck.isSufficient) {
    return {
      query,
      status: 'insufficient_evidence',
      confidence: 'insufficient',
      isSufficientEvidence: false,
      topSimilarity,
      threshold,
      evidenceReason: evidenceCheck.reason,
      results: [],
      candidates: candidates.slice(0, topK),
      sources: extractSources(candidates.slice(0, topK)),
    };
  }

  // Reranking & Diversity
  const localSynonyms = {
    ...QUERY_SYNONYMS,
    computing: ['computer', 'science', 'software', 'engineering', 'bscs', 'bsse'],
  };
  const baseTokens = normalizedQuery.toLowerCase().replace(/[^a-z0-9\s-]/g, ' ').split(/[\s-]+/).filter((t) => t.length > 1);
  const expanded = new Set();
  for (const t of baseTokens) {
    expanded.add(stemToken(t));
    const syns = localSynonyms[t];
    if (syns) {
      for (const s of syns) expanded.add(stemToken(s));
    }
  }
  const queryTokens = Array.from(expanded);

  const scored = candidates.map((c) => ({
    ...c,
    lexScore: computeLexicalScoreUpdated(c.text, c.title, queryTokens, normalizedQuery),
  }));

  const sortedByLex = [...scored].sort((a, b) => b.lexScore - a.lexScore);
  const lexRankMap = new Map();
  sortedByLex.forEach((c, idx) => lexRankMap.set(c.id, idx + 1));

  const fused = scored.map((c) => {
    const lexRank = lexRankMap.get(c.id) || 60;
    const rrfScore = Number(((0.35 / (30 + c.denseRank)) + (0.65 / (10 + lexRank))).toFixed(6));
    return { ...c, lexicalRank: lexRank, rrfScore };
  });

  fused.sort((a, b) => b.rrfScore - a.rrfScore);

  const qualified = fused.filter((c) => c.similarity >= threshold);
  const subThreshold = fused.filter((c) => c.similarity < threshold);
  const orderedCandidates = [...qualified, ...subThreshold];

  const diversified = [];
  const urlCounts = new Map();
  const overflow = [];

  for (const c of orderedCandidates) {
    const url = c.sourceUrl;
    const count = urlCounts.get(url) || 0;
    const maxPerUrl = (isCatalog && url.includes('course.php')) || (isFee && url.includes('fee.php')) ? 4 : 2;
    if (count < maxPerUrl) {
      urlCounts.set(url, count + 1);
      diversified.push(c);
    } else {
      overflow.push(c);
    }
  }

  const finalCandidates = [...diversified, ...overflow];
  const filteredResults = finalCandidates.filter((c) => c.similarity >= threshold);
  const returnedResults = filteredResults.slice(0, topK);

  return {
    query,
    status: 'supported',
    confidence,
    isSufficientEvidence: true,
    topSimilarity,
    threshold,
    results: returnedResults,
    candidates: finalCandidates.slice(0, topK),
    sources: extractSources(returnedResults),
  };
}

async function run() {
  console.log('='.repeat(90));
  console.log('TASK 8.7.9: SIMULATION TESTING OF TARGETED FIXES');
  console.log('='.repeat(90));

  const testQueries = [
    'what is fees of bs se',
    'what is fee of bs(se)',
    'what is fee structure of bs software engineering',
    'fee of computing',
    'tuition fee of BSCS',
    'What is the eligibility for BS Computer Science?',
    'who is vc of indus?',
    'Can you provide the syllabus and admission requirements for the PhD in Quantum Computing program?',
    'what is the fee of MBBS in Indus University?',
  ];

  for (const q of testQueries) {
    console.log('\n' + '-'.repeat(80));
    console.log(`QUERY: "${q}"`);
    console.log('-'.repeat(80));

    const ret = await retrieveRelevantContextSimulated(q, { topK: 5 });
    console.log(`Retrieval Status: ${ret.status} | TopSim: ${ret.topSimilarity} | Sufficient: ${ret.isSufficientEvidence}`);
    console.log(`Matched Chunks: ${ret.results.length}`);
    ret.results.forEach((r, i) => {
      console.log(`  [${i+1}] ID: ${r.id} | Sim: ${r.similarity} | Title: "${r.title}"`);
      console.log(`      Snippet: ${r.text.slice(0, 100).replace(/\n/g, ' ')}`);
    });

    // Generate answer
    const gen = await generateAnswer({
      query: q,
      retrievalResult: ret,
    });
    console.log(`Generation Status: ${gen.status} | Model: ${gen.model}`);
    console.log(`Answer:\n  ${gen.answer.replace(/\n/g, ' ')}`);
    console.log(`Cited Sources: ${JSON.stringify(gen.citedSources?.map(s => s.url) || [])}`);
  }
}

run().catch(console.error);
