/**
 * Retrieval Evaluator Module
 *
 * Computes retrieval quality metrics:
 * - Precision@K
 * - Recall@K (Binary Hit Rate & Multi-target Coverage)
 * - Mean Reciprocal Rank (MRR)
 * - Mean Average Precision (MAP)
 * - Distinguishes URL-level relevance from chunk-level relevance
 * - Reports queries where expected evidence was not retrieved
 */

/**
 * Normalizes URL for lenient domain matching
 */
export function normalizeUrl(url) {
  if (!url || typeof url !== 'string') return '';
  const stripped = url
    .toLowerCase()
    .trim()
    .replace(/^https?:\/\/(www\.)?indus\.edu\.pk/, '')
    .replace(/[?#].*$/, '')
    .replace(/^\/+|\/+$/g, '');

  if (!stripped || stripped === 'index.php' || stripped === 'index.html') {
    return '/';
  }
  return stripped;
}

/**
 * Checks if a chunk matches any expected URL (URL-level relevance)
 */
export function chunkMatchesExpected(chunk, expectedUrls = []) {
  if (!chunk || !expectedUrls || expectedUrls.length === 0) return false;
  const chunkUrl = normalizeUrl(chunk.sourceUrl || chunk.url || '');
  if (!chunkUrl) return false;

  return expectedUrls.some((exp) => {
    const normExp = normalizeUrl(exp);
    if (!normExp) return false;
    if (normExp === '/' || chunkUrl === '/') {
      return chunkUrl === normExp;
    }
    if (chunkUrl === normExp) return true;
    if (chunkUrl.includes(normExp)) return true;

    // Check if distinct file/path component matches exactly
    const expBase = normExp.split('/').pop().replace(/[?#].*$/, '');
    const chunkBase = chunkUrl.split('/').pop().replace(/[?#].*$/, '');
    return Boolean(expBase) && expBase === chunkBase;
  });
}

/**
 * Checks if a chunk matches specific expected chunk IDs (Chunk-level relevance)
 */
export function chunkMatchesExpectedId(chunk, expectedChunkIds = []) {
  if (!chunk || !expectedChunkIds || expectedChunkIds.length === 0) return false;
  const chunkId = chunk.id || '';
  if (!chunkId) return false;
  return expectedChunkIds.some((expId) => chunkId === expId || chunkId.includes(expId));
}

/**
 * Precision@K: Fraction of top-K retrieved chunks that come from target sources.
 * For negative queries (expectedUrls = []), Precision@K is 1.0 if 0 relevant chunks (or if abstained), else 0.0.
 */
export function calculatePrecisionAtK(retrievedChunks = [], expectedUrls = [], k = 5, expectedChunkIds = []) {
  const topChunks = retrievedChunks.slice(0, k);
  if (topChunks.length === 0) return 0.0;

  if ((!expectedUrls || expectedUrls.length === 0) && (!expectedChunkIds || expectedChunkIds.length === 0)) {
    // Negative query with no expected URLs
    return 1.0;
  }

  let matchCount = 0;
  for (const chunk of topChunks) {
    const urlMatch = chunkMatchesExpected(chunk, expectedUrls);
    const idMatch = expectedChunkIds.length > 0 ? chunkMatchesExpectedId(chunk, expectedChunkIds) : true;
    if (urlMatch && idMatch) {
      matchCount++;
    }
  }

  return matchCount / Math.max(1, k);
}

/**
 * Recall@K (Binary Hit Rate): Returns 1.0 if at least one chunk in top-K matches target sources, else 0.0.
 */
export function calculateRecallAtK(retrievedChunks = [], expectedUrls = [], k = 5, expectedChunkIds = []) {
  if ((!expectedUrls || expectedUrls.length === 0) && (!expectedChunkIds || expectedChunkIds.length === 0)) {
    // Negative query with no expected URLs
    return 1.0;
  }

  const topChunks = retrievedChunks.slice(0, k);
  const hasHit = topChunks.some((chunk) => {
    const urlMatch = chunkMatchesExpected(chunk, expectedUrls);
    const idMatch = expectedChunkIds.length > 0 ? chunkMatchesExpectedId(chunk, expectedChunkIds) : true;
    return urlMatch && idMatch;
  });
  return hasHit ? 1.0 : 0.0;
}

/**
 * Multi-Target Coverage: Fraction of expected distinct URLs that appear in top-K chunks.
 */
export function calculateTargetCoverage(retrievedChunks = [], expectedUrls = [], k = 5) {
  if (!expectedUrls || expectedUrls.length === 0) return 1.0;

  const topChunks = retrievedChunks.slice(0, k);
  let coveredCount = 0;

  for (const exp of expectedUrls) {
    const isCovered = topChunks.some((c) => chunkMatchesExpected(c, [exp]));
    if (isCovered) coveredCount++;
  }

  return coveredCount / expectedUrls.length;
}

/**
 * Reciprocal Rank (RR): 1 / (rank of first relevant chunk). Returns 0.0 if no match.
 */
export function calculateReciprocalRank(retrievedChunks = [], expectedUrls = []) {
  if (!expectedUrls || expectedUrls.length === 0) return 0.0;

  for (let idx = 0; idx < retrievedChunks.length; idx++) {
    if (chunkMatchesExpected(retrievedChunks[idx], expectedUrls)) {
      return 1.0 / (idx + 1);
    }
  }

  return 0.0;
}

/**
 * Average Precision@K: Evaluates ranking quality across multiple relevant chunks.
 */
export function calculateAveragePrecision(retrievedChunks = [], expectedUrls = [], k = 5) {
  if (!expectedUrls || expectedUrls.length === 0) return 1.0;

  const topChunks = retrievedChunks.slice(0, k);
  let cumulativeHits = 0;
  let runningPrecisionSum = 0;

  for (let i = 0; i < topChunks.length; i++) {
    const isHit = chunkMatchesExpected(topChunks[i], expectedUrls);
    if (isHit) {
      cumulativeHits++;
      runningPrecisionSum += cumulativeHits / (i + 1);
    }
  }

  if (cumulativeHits === 0) return 0.0;
  return runningPrecisionSum / Math.min(expectedUrls.length, topChunks.length);
}

/**
 * Complete evaluation of a single query's retrieval result
 */
export function evaluateRetrieval(queryItem, retrievalResult, k = 5) {
  const chunks = retrievalResult?.results || [];
  const expectedUrls = queryItem.targetUrls || queryItem.expectedUrls || [];
  const expectedChunkIds = queryItem.expectedChunkIds || queryItem.targetChunkIds || [];
  const isNegative = queryItem.expectedStatus === 'insufficient_evidence';

  const precisionAtK = calculatePrecisionAtK(chunks, expectedUrls, k, expectedChunkIds);
  const recallAtK = calculateRecallAtK(chunks, expectedUrls, k, expectedChunkIds);
  const reciprocalRank = calculateReciprocalRank(chunks, expectedUrls);
  const targetCoverage = calculateTargetCoverage(chunks, expectedUrls, k);
  const averagePrecision = calculateAveragePrecision(chunks, expectedUrls, k);

  const isSufficient = Boolean(retrievalResult?.isSufficientEvidence);
  // For negative queries, sufficiency should be false; for supported queries, true
  const sufficiencyCorrect = isNegative ? !isSufficient : isSufficient;
  const evidenceRetrieved = isNegative ? sufficiencyCorrect : recallAtK > 0;

  return {
    queryId: queryItem.id,
    k,
    chunkCount: chunks.length,
    precisionAtK,
    recallAtK,
    reciprocalRank,
    targetCoverage,
    averagePrecision,
    isSufficient,
    sufficiencyCorrect,
    evidenceRetrieved,
    topSimilarity: retrievalResult?.topSimilarity || null,
    matchedChunks: chunks
      .map((c, idx) => ({
        rank: idx + 1,
        id: c.id,
        url: c.sourceUrl,
        similarity: c.similarity,
        isUrlMatch: chunkMatchesExpected(c, expectedUrls),
        isChunkMatch: expectedChunkIds.length > 0 ? chunkMatchesExpectedId(c, expectedChunkIds) : null,
      }))
      .filter((c) => c.isUrlMatch),
  };
}
