import test from 'node:test';
import assert from 'node:assert/strict';
import {
  generateEmbedding,
  generateBatchEmbeddings,
  validateEmbedding,
  preprocessText,
  calculateCosineSimilarity,
  formatEmbeddingText,
} from '../../src/embeddings/index.js';

test('Embeddings Module - Preprocessing', () => {
  assert.strictEqual(preprocessText('   Indus \n\n  University \t  Karachi   '), 'Indus University Karachi');
  assert.strictEqual(preprocessText(''), ' ');
  assert.strictEqual(preprocessText(null), ' ');
  assert.strictEqual(preprocessText(undefined), ' ');
});

test('Embeddings Module - Vector Dimension and Finiteness', async () => {
  const text = 'Indus University offers undergraduate degrees in Computer Science and Engineering.';
  const vector = await generateEmbedding(text);

  assert.ok(Array.isArray(vector), 'Vector must be an Array');
  assert.strictEqual(vector.length, 384, 'Vector must have exactly 384 dimensions');

  // Verify all elements are finite numbers
  for (let i = 0; i < vector.length; i++) {
    assert.strictEqual(typeof vector[i], 'number', `Element ${i} must be a number`);
    assert.ok(Number.isFinite(vector[i]), `Element ${i} must be finite`);
  }

  // validateEmbedding should pass without throwing
  assert.doesNotThrow(() => validateEmbedding(vector, 384));
});

test('Embeddings Module - Batch Generation', async () => {
  const texts = [
    'Admissions for Fall 2026 are open at Indus University.',
    'Faculty of Management Sciences offers BBA and MBA programs.',
    'Quality Enhancement Cell ensures academic standards.',
  ];

  const batchResults = await generateBatchEmbeddings(texts, { batchSize: 2 });
  assert.strictEqual(batchResults.length, 3);

  for (const vec of batchResults) {
    assert.strictEqual(vec.length, 384);
    assert.doesNotThrow(() => validateEmbedding(vec, 384));
  }
});

test('Embeddings Module - Semantic Similarity Ordering for University Texts', async () => {
  // Query about fee structure
  const query = 'How much is the semester tuition fee?';
  const relevantText = 'The tuition fee for undergraduate engineering programs is 85,000 PKR per semester.';
  const irrelevantText = 'The sports complex includes a badminton court and gymnasium for registered students.';

  const queryVec = await generateEmbedding(query);
  const relevantVec = await generateEmbedding(relevantText);
  const irrelevantVec = await generateEmbedding(irrelevantText);

  const simRelevant = calculateCosineSimilarity(queryVec, relevantVec);
  const simIrrelevant = calculateCosineSimilarity(queryVec, irrelevantVec);

  // Relevant text should score significantly higher than sports complex text
  assert.ok(
    simRelevant > simIrrelevant,
    `Relevant similarity (${simRelevant.toFixed(4)}) should be greater than irrelevant similarity (${simIrrelevant.toFixed(4)})`
  );
  assert.ok(simRelevant > 0.45, `Relevant similarity (${simRelevant.toFixed(4)}) should be reasonably high`);
});

test('Embeddings Module - Validation Rejections', () => {
  assert.throws(() => validateEmbedding(null, 384), /Embedding vector validation failed/);
  assert.throws(() => validateEmbedding(new Array(100).fill(0.1), 384), /expected dimension 384/);
  assert.throws(() => {
    const badVec = new Array(384).fill(0.1);
    badVec[10] = NaN;
    validateEmbedding(badVec, 384);
  }, /non-finite value/);
});

test('Embeddings Module - Title-Aware Formatting', () => {
  // Title + text standard formatting
  const formatted = formatEmbeddingText('Keep In Touch | Indus University', 'ST-2D, Block-17, Gulshan-e-Iqbal');
  assert.strictEqual(
    formatted,
    'Document title: Keep In Touch | Indus University\nContent: ST-2D, Block-17, Gulshan-e-Iqbal'
  );

  // Missing or empty title returns clean content
  assert.strictEqual(formatEmbeddingText('', 'Some chunk text'), 'Some chunk text');
  assert.strictEqual(formatEmbeddingText(null, 'Some chunk text'), 'Some chunk text');
  assert.strictEqual(formatEmbeddingText(undefined, 'Some chunk text'), 'Some chunk text');

  // Avoids duplicating title if text already contains it
  const alreadyContained = formatEmbeddingText(
    'Indus University Karachi',
    'Welcome to Indus University Karachi campus.'
  );
  assert.strictEqual(alreadyContained, 'Welcome to Indus University Karachi campus.');
});

