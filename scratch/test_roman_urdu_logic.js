/**
 * Test Roman Urdu Stopwords & Catalog Intent on Target Queries
 */

import {
  stemToken,
  INSTITUTIONAL_ANCHORS,
  GENERIC_ATTRIBUTES,
  QUERY_SYNONYMS,
  convertDistanceToSimilarity,
  classifyConfidence,
  extractSources,
} from '../src/retrieval/index.js';
import { VectorStore } from '../src/vectorstore/index.js';
import { generateEmbedding } from '../src/embeddings/index.js';
import { generateAnswer } from '../src/generation/index.js';

// Proposed addition to STOPWORDS: Roman Urdu conversational question & framing words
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

// Extended STOPWORDS including Roman Urdu
const EXTENDED_STOPWORDS = new Set([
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

function testNormalizeDegreeAliases(query) {
  if (!query || typeof query !== 'string') return query || '';
  return query
    .replace(/\b(?:bs[\s_-]?se|b\.s\.?[\s_-]?s\.?e\.?)\b/gi, 'BS Software Engineering BSSE')
    .replace(/\b(?:bs[\s_-]?cs|b\.s\.?[\s_-]?c\.?s\.?)\b/gi, 'BS Computer Science BSCS')
    .replace(/\b(?:bs[\s_-]?it|b\.s\.?[\s_-]?i\.?t\.?)\b/gi, 'BS Information Technology BSIT');
}

function testExtractSpecificEntityTokens(query) {
  if (!query || typeof query !== 'string') return [];
  const normalized = testNormalizeDegreeAliases(query);
  const raw = normalized
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/[\s-]+/)
    .filter((t) => t.length > 1 && !EXTENDED_STOPWORDS.has(t));
  return raw.filter((t) => {
    const s = stemToken(t);
    return !INSTITUTIONAL_ANCHORS.has(s) && !GENERIC_ATTRIBUTES.has(s);
  });
}

function testIsProgramCatalogQuery(query) {
  if (!query || typeof query !== 'string') return false;
  const specificTokens = testExtractSpecificEntityTokens(query);
  if (specificTokens.length > 0) {
    return false;
  }
  const q = query.toLowerCase();
  const hasProgramTerm = /\b(?:programs?|programmes?|degrees?|courses?|undergraduate|postgraduate|academics?)\b/i.test(q);
  // Catalog intent should recognize English catalog words as well as Roman Urdu question words ('konse', 'kaunse', 'kya')
  const hasCatalogIntent = /\b(?:offered?|available|list|all|what|options?|catalog|catalogue|konse|kaunse|konsa|kaunsa|kya|kia|batao|bataen)\b/i.test(q) ||
    // Or if query simply asks about programs/degrees without specific major
    (/\b(?:programs?|programmes?)\b/i.test(q) && /\b(?:undergraduate|postgraduate|degree|degrees)\b/i.test(q));
  return hasProgramTerm && hasCatalogIntent;
}

async function runTest() {
  console.log('='.repeat(80));
  console.log('TESTING PROPOSED FIX FOR ROMAN URDU PROGRAM QUERIES');
  console.log('='.repeat(80));

  const testQueries = [
    'undergraduate degree ma konse programs ha',
    'programs konse offered hotein ha indus ma',
    'program offered in indus',
    'i want to take admission in bs se',
    'BS Software Engineering admission requirements',
    'who is the head of computing department',
    'Does Indus University have a campus in London?',
  ];

  for (const q of testQueries) {
    console.log(`\nQuery: "${q}"`);
    const entities = testExtractSpecificEntityTokens(q);
    const isCat = testIsProgramCatalogQuery(q);
    console.log(`  Specific Entities: ${JSON.stringify(entities)}`);
    console.log(`  Is Program Catalog Query: ${isCat}`);
  }
}

runTest();
