/**
 * Comprehensive Benchmark Dataset Index
 *
 * Aggregates all benchmark query categories and multi-turn sessions:
 * - General queries (Categories 1-8: Overview, Admissions, Programs, Eligibility, Fees, Scholarships, Faculties, Facilities & Contacts)
 * - Advanced Feature queries (Categories 9-11: Program Comparison, Program Finder, Negative/Partial Support)
 * - Linguistic queries (Category 12: Roman Urdu & Colloquial English)
 * - Multi-turn conversational sessions (Category 13: 5 realistic dialogue sessions)
 */

import { GENERAL_QUERIES } from './generalQueries.js';
import { FEATURE_QUERIES } from './featureQueries.js';
import { LINGUISTIC_QUERIES, MULTI_TURN_SESSIONS } from './multiTurnSessions.js';

export { GENERAL_QUERIES } from './generalQueries.js';
export { FEATURE_QUERIES } from './featureQueries.js';
export { LINGUISTIC_QUERIES, MULTI_TURN_SESSIONS } from './multiTurnSessions.js';

/**
 * Normalizes query items so both targetUrls and expectedUrls are always present
 */
function normalizeQueryItem(q) {
  const targetUrls = q.targetUrls || q.expectedUrls || [];
  return {
    ...q,
    targetUrls,
    expectedUrls: targetUrls,
    expectedFacts: q.expectedFacts || [],
    forbiddenClaims: q.forbiddenClaims || q.forbiddenPatterns || [],
    manualReviewRequired: Boolean(q.manualReviewRequired),
  };
}

/**
 * All standalone benchmark queries across Categories 1 to 12
 */
export const STANDALONE_BENCHMARK_QUERIES = [
  ...GENERAL_QUERIES.map(normalizeQueryItem),
  ...FEATURE_QUERIES.map(normalizeQueryItem),
  ...LINGUISTIC_QUERIES.map(normalizeQueryItem),
];

/**
 * Converts all multi-turn sessions into individual sequential turn query objects
 */
export function flattenSessionTurns() {
  const turns = [];
  for (const session of MULTI_TURN_SESSIONS) {
    for (const turn of session.turns) {
      turns.push(
        normalizeQueryItem({
          ...turn,
          id: `${session.sessionId}_T${turn.turnIndex}`,
          category: 'Multi-Turn Dialogue',
          sessionId: session.sessionId,
          style: 'Multi-Turn Conversational',
        })
      );
    }
  }
  return turns;
}

/**
 * Complete evaluation dataset combining all standalone queries and multi-turn session queries
 */
export const COMPLETE_BENCHMARK_DATASET = [
  ...STANDALONE_BENCHMARK_QUERIES,
  ...flattenSessionTurns(),
];

/**
 * Filter dataset by category
 */
export function getQueriesByCategory(category) {
  if (!category) return COMPLETE_BENCHMARK_DATASET;
  const lower = category.toLowerCase();
  return COMPLETE_BENCHMARK_DATASET.filter((q) => q.category.toLowerCase().includes(lower));
}

/**
 * Find query by unique ID
 */
export function getQueryById(id) {
  return COMPLETE_BENCHMARK_DATASET.find((q) => q.id === id);
}

/**
 * Recalculated exact dataset statistics
 */
export const DATASET_STATS = {
  totalGeneralQueries: GENERAL_QUERIES.length, // 70
  totalFeatureQueries: FEATURE_QUERIES.length, // 30
  totalLinguisticQueries: LINGUISTIC_QUERIES.length, // 10
  totalStandalone: STANDALONE_BENCHMARK_QUERIES.length, // 110
  totalSessions: MULTI_TURN_SESSIONS.length, // 5
  totalSessionTurns: flattenSessionTurns().length, // 16
  totalQueries: COMPLETE_BENCHMARK_DATASET.length, // 126
  categories: [
    'University Overview & Campuses',
    'Admissions & Procedures',
    'Academic Programs',
    'Eligibility Criteria',
    'Tuition Fees',
    'Scholarships & Financial Aid',
    'Faculties & Academics',
    'Facilities & Contacts',
    'Program Comparison',
    'Program Finder',
    'Negative & Partial Support',
    'Linguistic Diversity',
    'Multi-Turn Dialogue',
  ],
};
