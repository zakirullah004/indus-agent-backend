/**
 * Feature 6 Comprehensive Benchmark System Unit Tests
 *
 * Validates:
 * 1. Dataset Integrity & Category Completeness (110 standalone + 16 session turns = 126 queries).
 * 2. Retrieval Evaluator Metrics (Precision@K, Recall@K, MRR, MAP, Target Coverage).
 * 3. Answer Evaluator Quality Dimensions (Factual accuracy, forbidden patterns, citations, clean markdown).
 * 4. Performance & Latency Metrics (Percentiles P50/P90/P95/P99, distribution, error rates).
 * 5. Multi-Turn Session Flattening & Consistency.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  STANDALONE_BENCHMARK_QUERIES,
  MULTI_TURN_SESSIONS,
  COMPLETE_BENCHMARK_DATASET,
  flattenSessionTurns,
  getQueriesByCategory,
  getQueryById,
  DATASET_STATS,
} from '../benchmark/dataset/index.js';

import {
  calculatePrecisionAtK,
  calculateRecallAtK,
  calculateReciprocalRank,
  calculateAveragePrecision,
  calculateTargetCoverage,
  evaluateRetrieval,
  normalizeUrl,
  chunkMatchesExpected,
} from '../benchmark/evaluators/retrievalEvaluator.js';

import {
  checkMarkdownCleanliness,
  evaluateCitations,
  evaluateFactualAccuracy,
  evaluateAbstention,
  evaluateAnswerQuality,
} from '../benchmark/evaluators/answerEvaluator.js';

import {
  calculatePercentile,
  calculateDistribution,
  calculateLatencyProfile,
  calculateReliabilityMetrics,
} from '../benchmark/evaluators/performanceEvaluator.js';
import {
  normalizeDegreeAliases,
  stemToken,
  isProgramFinderQuery,
} from '../../src/retrieval/index.js';

// =========================================================================
// 1. Dataset Integrity & Completeness Tests
// =========================================================================

test('1. Benchmark Dataset Integrity - Query Count & Category Coverage', () => {
  assert.ok(STANDALONE_BENCHMARK_QUERIES.length >= 100, `Must have >= 100 standalone queries, got ${STANDALONE_BENCHMARK_QUERIES.length}`);
  assert.ok(MULTI_TURN_SESSIONS.length >= 5, `Must have >= 5 multi-turn sessions, got ${MULTI_TURN_SESSIONS.length}`);

  const allQueries = COMPLETE_BENCHMARK_DATASET;
  assert.ok(allQueries.length >= 115, `Complete dataset must have >= 115 queries, got ${allQueries.length}`);

  // Verify all IDs are unique
  const idSet = new Set();
  for (const q of allQueries) {
    assert.ok(q.id, 'Every query must have an id');
    assert.ok(!idSet.has(q.id), `Duplicate query id found: ${q.id}`);
    idSet.add(q.id);

    // Verify mandatory schema fields
    assert.ok(q.query && typeof q.query === 'string' && q.query.trim().length > 0, `${q.id} must have non-empty query`);
    assert.ok(q.category && typeof q.category === 'string', `${q.id} must have category`);
    assert.ok(
      ['supported', 'partially_supported', 'insufficient_evidence'].includes(q.expectedStatus),
      `${q.id} must have valid expectedStatus, got ${q.expectedStatus}`
    );
    assert.ok(Array.isArray(q.expectedUrls), `${q.id} must have expectedUrls array`);
  }

  // Verify all 13 categories exist
  for (const cat of DATASET_STATS.categories) {
    const matched = getQueriesByCategory(cat);
    assert.ok(matched.length > 0, `Category "${cat}" must have queries`);
  }
});

test('2. Multi-Turn Session Integrity', () => {
  const turns = flattenSessionTurns();
  assert.ok(turns.length >= 15, `Must have >= 15 total turns across sessions, got ${turns.length}`);

  for (const session of MULTI_TURN_SESSIONS) {
    assert.ok(session.sessionId, 'Session must have sessionId');
    assert.ok(session.description, 'Session must have description');
    assert.ok(Array.isArray(session.turns) && session.turns.length >= 3, 'Session must have >= 3 turns');

    for (let i = 0; i < session.turns.length; i++) {
      assert.equal(session.turns[i].turnIndex, i + 1, 'Turns must be sequentially numbered 1..n');
      assert.ok(session.turns[i].query, 'Turn must have query');
    }
  }
});

// =========================================================================
// 2. Retrieval Evaluator Metric Tests
// =========================================================================

test('3. Retrieval Evaluator - Precision@K Calculation', () => {
  const expectedUrls = ['https://www.indus.edu.pk/fee.php', 'https://www.indus.edu.pk/course.php'];

  // Case A: Perfect precision (5 out of 5 relevant)
  const chunksAllMatch = [
    { sourceUrl: 'https://www.indus.edu.pk/fee.php' },
    { sourceUrl: 'https://www.indus.edu.pk/course.php' },
    { sourceUrl: 'https://www.indus.edu.pk/fee.php' },
    { sourceUrl: 'https://www.indus.edu.pk/course.php' },
    { sourceUrl: 'https://www.indus.edu.pk/fee.php' },
  ];
  assert.equal(calculatePrecisionAtK(chunksAllMatch, expectedUrls, 5), 1.0);

  // Case B: 2 out of 5 relevant -> 0.40
  const chunksPartialMatch = [
    { sourceUrl: 'https://www.indus.edu.pk/fee.php' },
    { sourceUrl: 'https://www.indus.edu.pk/about.php' }, // Irrelevant
    { sourceUrl: 'https://www.indus.edu.pk/course.php' },
    { sourceUrl: 'https://www.indus.edu.pk/events.php' }, // Irrelevant
    { sourceUrl: 'https://www.indus.edu.pk/news.php' }, // Irrelevant
  ];
  assert.equal(calculatePrecisionAtK(chunksPartialMatch, expectedUrls, 5), 0.4);

  // Case C: 0 out of 5 relevant -> 0.00
  const chunksZeroMatch = [
    { sourceUrl: 'https://www.indus.edu.pk/about.php' },
    { sourceUrl: 'https://www.indus.edu.pk/contact.php' },
  ];
  assert.equal(calculatePrecisionAtK(chunksZeroMatch, expectedUrls, 2), 0.0);

  // Case D: Negative query with no expected URLs -> 1.0
  assert.equal(calculatePrecisionAtK(chunksPartialMatch, [], 5), 1.0);
});

test('4. Retrieval Evaluator - Recall@K & Reciprocal Rank (RR)', () => {
  const expectedUrls = ['https://www.indus.edu.pk/criteria.php'];

  // Hit at rank 1
  const chunksRank1 = [
    { sourceUrl: 'https://www.indus.edu.pk/criteria.php' },
    { sourceUrl: 'https://www.indus.edu.pk/fee.php' },
  ];
  assert.equal(calculateRecallAtK(chunksRank1, expectedUrls, 2), 1.0);
  assert.equal(calculateReciprocalRank(chunksRank1, expectedUrls), 1.0);

  // Hit at rank 2
  const chunksRank2 = [
    { sourceUrl: 'https://www.indus.edu.pk/fee.php' },
    { sourceUrl: 'https://www.indus.edu.pk/criteria.php' },
  ];
  assert.equal(calculateRecallAtK(chunksRank2, expectedUrls, 2), 1.0);
  assert.equal(calculateReciprocalRank(chunksRank2, expectedUrls), 0.5);

  // Hit at rank 4
  const chunksRank4 = [
    { sourceUrl: 'https://www.indus.edu.pk/a.php' },
    { sourceUrl: 'https://www.indus.edu.pk/b.php' },
    { sourceUrl: 'https://www.indus.edu.pk/c.php' },
    { sourceUrl: 'https://www.indus.edu.pk/criteria.php' },
  ];
  assert.equal(calculateReciprocalRank(chunksRank4, expectedUrls), 0.25);

  // Miss
  const chunksMiss = [{ sourceUrl: 'https://www.indus.edu.pk/fee.php' }];
  assert.equal(calculateRecallAtK(chunksMiss, expectedUrls, 1), 0.0);
  assert.equal(calculateReciprocalRank(chunksMiss, expectedUrls), 0.0);
});

test('5. Retrieval Evaluator - evaluateRetrieval Comprehensive Method', () => {
  const queryItem = {
    id: 'TEST-01',
    expectedStatus: 'supported',
    expectedUrls: ['https://www.indus.edu.pk/fee.php'],
  };
  const mockResult = {
    isSufficientEvidence: true,
    topSimilarity: 0.88,
    results: [
      { sourceUrl: 'https://www.indus.edu.pk/fee.php' },
      { sourceUrl: 'https://www.indus.edu.pk/other.php' },
    ],
  };

  const evalResult = evaluateRetrieval(queryItem, mockResult, 2);
  assert.equal(evalResult.precisionAtK, 0.5);
  assert.equal(evalResult.recallAtK, 1.0);
  assert.equal(evalResult.reciprocalRank, 1.0);
  assert.equal(evalResult.sufficiencyCorrect, true);
});

// =========================================================================
// 3. Answer Evaluator Metric Tests
// =========================================================================

test('6. Answer Evaluator - Markdown Cleanliness Checks', () => {
  // Clean markdown
  const clean = checkMarkdownCleanliness('BSCS is a 4-year degree.\n\n- Tuition: PKR 8,500/credit hour.');
  assert.equal(clean.isClean, true);
  assert.equal(clean.issues.length, 0);

  // Dirty markdown with raw escaped asterisks and double brackets
  const dirty = checkMarkdownCleanliness('Here is the \\*\\*fee\\*\\* for [[BSCS]] and &#x20; link [test]()');
  assert.equal(dirty.isClean, false);
  assert.ok(dirty.issues.some((i) => i.includes('escaped asterisks')));
  assert.ok(dirty.issues.some((i) => i.includes('Double bracket')));
  assert.ok(dirty.issues.some((i) => i.includes('HTML entities')));
  assert.ok(dirty.issues.some((i) => i.includes('Empty URL')));
});

test('7. Answer Evaluator - Citation Evaluation', () => {
  const queryItem = {
    expectedStatus: 'supported',
    expectedUrls: ['https://www.indus.edu.pk/fee.php'],
  };

  // Valid official citation matching expected
  const validRes = {
    citedSources: [
      { url: 'https://www.indus.edu.pk/fee.php', title: 'Fee Structure' },
    ],
  };
  const evalValid = evaluateCitations(queryItem, validRes);
  assert.equal(evalValid.isValid, true);
  assert.equal(evalValid.citesExpected, true);

  // External / non-Indus citation must fail domain whitelist
  const externalRes = {
    citedSources: [
      { url: 'https://fake-university.com/fee.php', title: 'Fake Site' },
    ],
  };
  const evalExt = evaluateCitations(queryItem, externalRes);
  assert.equal(evalExt.isValid, false);
  assert.ok(evalExt.issues.some((i) => i.includes('outside official domain')));
});

test('8. Answer Evaluator - Factual Accuracy & Forbidden Pattern Evaluation', () => {
  const queryItem = {
    requiredPatterns: [/8,?500/i, /140\s*credit/i],
    forbiddenPatterns: [/could not be verified/i, /500,?000/i],
  };

  // Accurate text
  const accurate = 'The fee is PKR 8,500 per credit hour for 140 credit hours.';
  const resAcc = evaluateFactualAccuracy(queryItem, accurate);
  assert.equal(resAcc.isAccurate, true);
  assert.equal(resAcc.missingPatterns.length, 0);
  assert.equal(resAcc.violatedPatterns.length, 0);

  // Text violating forbidden pattern
  const violating = 'The fee is PKR 8,500 per credit hour for 140 credit hours, but could not be verified.';
  const resViol = evaluateFactualAccuracy(queryItem, violating);
  assert.equal(resViol.isAccurate, false);
  assert.ok(resViol.violatedPatterns.length > 0);

  // Missing required pattern
  const missing = 'The fee is PKR 8,500 per credit hour.';
  const resMiss = evaluateFactualAccuracy(queryItem, missing);
  assert.equal(resMiss.isAccurate, false);
  assert.ok(resMiss.missingPatterns.length > 0);
});

test('9. Answer Evaluator - Safe Abstention for Negative Queries', () => {
  const negativeItem = {
    expectedStatus: 'insufficient_evidence',
    expectedUrls: [],
  };

  const goodAbstention = {
    status: 'insufficient_evidence',
    isSufficientEvidence: false,
    answer: "I couldn't find confirmed records for a PhD in Quantum Computing. Please contact admissions.",
  };
  const evalGood = evaluateAbstention(negativeItem, goodAbstention);
  assert.equal(evalGood.isCorrectAbstention, true);

  const hallucinatedResponse = {
    status: 'supported',
    isSufficientEvidence: true,
    answer: 'Indus University offers a PhD in Quantum Computing as a 6-semester program with fee PKR 200,000.',
  };
  const evalBad = evaluateAbstention(negativeItem, hallucinatedResponse);
  assert.equal(evalBad.isCorrectAbstention, false);
});

// =========================================================================
// 4. Performance Evaluator Metric Tests
// =========================================================================

test('10. Performance Evaluator - Percentile & Distribution Math', () => {
  // Odd length array: [10, 20, 30, 40, 50]
  const odd = [10, 20, 30, 40, 50];
  assert.equal(calculatePercentile(odd, 50), 30); // Median
  assert.equal(calculatePercentile(odd, 0), 10);
  assert.equal(calculatePercentile(odd, 100), 50);

  // Even length array: [100, 200, 300, 400]
  const even = [100, 200, 300, 400];
  assert.equal(calculatePercentile(even, 50), 250); // Weighted median between 200 and 300

  // Distribution on 100 numbers (1..100)
  const numbers100 = Array.from({ length: 100 }, (_, i) => i + 1);
  const dist = calculateDistribution(numbers100);
  assert.equal(dist.count, 100);
  assert.equal(dist.min, 1);
  assert.equal(dist.max, 100);
  assert.equal(dist.median, 51);
  assert.equal(dist.p90, 90);
  assert.equal(dist.p95, 95);
  assert.equal(dist.p99, 99);
});

test('11. Performance Evaluator - Latency Profile & Reliability Metrics', () => {
  const mockRecords = [
    { durationMs: 120, retrievalMs: 40, generationMs: 80, isTimeout: false, isError: false },
    { durationMs: 200, retrievalMs: 50, generationMs: 150, isTimeout: false, isError: false },
    { durationMs: 500, retrievalMs: 60, generationMs: 440, isTimeout: true, statusCode: 504 },
    { durationMs: 80, retrievalMs: 30, generationMs: 50, isError: true, statusCode: 500 },
  ];

  const profile = calculateLatencyProfile(mockRecords);
  assert.equal(profile.total.count, 4);
  assert.equal(profile.retrieval.count, 4);
  assert.equal(profile.generation.count, 4);

  const reliability = calculateReliabilityMetrics(mockRecords);
  assert.equal(reliability.total, 4);
  assert.equal(reliability.successful, 2);
  assert.equal(reliability.timeouts, 1);
  assert.equal(reliability.errors, 1);
  assert.equal(reliability.errorRate, 25.0);
  assert.equal(reliability.timeoutRate, 25.0);
  assert.equal(reliability.successRate, 50.0);
});

test('12. Phase 4 Fixes - Root URL Normalization, Precision@K Denominator & Retrieval Token Guards', () => {
  // Root URL normalization must return '/' and match only root URL chunks
  assert.equal(normalizeUrl('https://www.indus.edu.pk/'), '/');
  assert.equal(normalizeUrl('https://indus.edu.pk'), '/');
  assert.equal(chunkMatchesExpected({ sourceUrl: 'https://www.indus.edu.pk/' }, ['https://www.indus.edu.pk/']), true);
  assert.equal(chunkMatchesExpected({ sourceUrl: 'https://www.indus.edu.pk/fee.php' }, ['https://www.indus.edu.pk/']), false);

  // Sparse Precision@K divides by K (1/5 = 0.20), not retrieved length (1/2 = 0.50)
  const sparseChunks = [
    { sourceUrl: 'https://www.indus.edu.pk/fee.php' },
    { sourceUrl: 'https://www.indus.edu.pk/other.php' },
  ];
  assert.equal(calculatePrecisionAtK(sparseChunks, ['https://www.indus.edu.pk/fee.php'], 5), 0.2);

  // Optional degree prefix must not consume preceding whitespace ("andbs" regression)
  const norm = normalizeDegreeAliases('What programs are offered under Faculty of Computing and Information Technology?');
  assert.equal(/\bandbs\b/i.test(norm), false, 'Must not merge "and" with "BS"');

  // Plurals ending in -ies must match singular stems
  assert.equal(stemToken('libraries'), stemToken('library'));
  assert.equal(stemToken('facilities'), stemToken('facility'));

  // Program finder must detect percentage signs followed by spaces/words (e.g. "54% marks", "52% marks")
  assert.equal(isProgramFinderQuery('I completed Intermediate Pre-Engineering with 54% marks.'), true);
  assert.equal(isProgramFinderQuery('Mere inter pre-medical mein 52% marks hain, kya admission ho jaye ga?'), true);
});
