import test from 'node:test';
import assert from 'node:assert/strict';
import { VectorStore } from '../../src/vectorstore/index.js';
import { generateEmbedding } from '../../src/embeddings/index.js';

const TEST_COLLECTION = `test_indus_suite_${Date.now()}`;

test('VectorStore - Connection & Heartbeat', async () => {
  const store = new VectorStore();
  const alive = await store.isAlive();
  assert.strictEqual(alive, true, 'Local ChromaDB server should be reachable on port 8000');
});

test('VectorStore - Upserting and Metadata Preservation', async () => {
  const store = new VectorStore({ collectionName: TEST_COLLECTION });
  await store.clear();

  const dummyVector = await generateEmbedding('Indus University Faculty of Engineering.');
  const mockChunks = [
    {
      id: 'doc_42_chunk_0',
      text: 'Department of Electrical Engineering offers accredited BE degree.',
      sourceUrl: 'https://www.indus.edu.pk/electrical-engineering.php',
      title: 'Electrical Engineering Department',
      metadata: {
        chunkIndex: 0,
        totalChunks: 1,
        docIndex: 42,
        crawledAt: '2026-10-26T12:00:00.000Z',
        contentHash: 'hash12345678',
      },
      embedding: dummyVector,
    },
  ];

  const result = await store.upsertChunks(mockChunks);
  assert.strictEqual(result.totalIndexed, 1);
  assert.strictEqual(result.skippedCount, 0);

  const retrieved = await store.getChunk('doc_42_chunk_0');
  assert.ok(retrieved, 'Should retrieve stored chunk');
  assert.strictEqual(retrieved.id, 'doc_42_chunk_0');
  assert.strictEqual(retrieved.text, mockChunks[0].text);
  assert.strictEqual(retrieved.metadata.sourceUrl, 'https://www.indus.edu.pk/electrical-engineering.php');
  assert.strictEqual(retrieved.metadata.title, 'Electrical Engineering Department');
  assert.strictEqual(retrieved.metadata.chunkIndex, 0);
  assert.strictEqual(retrieved.metadata.totalChunks, 1);
  assert.strictEqual(retrieved.metadata.docIndex, 42);
  assert.strictEqual(retrieved.metadata.contentHash, 'hash12345678');
  assert.strictEqual(retrieved.embedding.length, 384);
});

test('VectorStore - Idempotent Re-indexing (No Duplicate Accumulation)', async () => {
  const store = new VectorStore({ collectionName: TEST_COLLECTION });
  const initialCount = await store.count();

  const dummyVector = await generateEmbedding('Department of Electrical Engineering accredited.');
  const duplicateChunk = [
    {
      id: 'doc_42_chunk_0', // identical ID
      text: 'Department of Electrical Engineering offers updated accredited BE degree.',
      sourceUrl: 'https://www.indus.edu.pk/electrical-engineering.php',
      title: 'Electrical Engineering Department',
      metadata: { chunkIndex: 0, totalChunks: 1, docIndex: 42 },
      embedding: dummyVector,
    },
  ];

  // Re-run indexing with identical ID
  const result = await store.upsertChunks(duplicateChunk);
  assert.strictEqual(result.totalIndexed, 1);

  const finalCount = await store.count();
  assert.strictEqual(finalCount, initialCount, 'Re-indexing identical chunk ID must not increase record count');

  // Text should be updated
  const updated = await store.getChunk('doc_42_chunk_0');
  assert.strictEqual(updated.text, duplicateChunk[0].text);
});

test('VectorStore - Safe Handling of Missing or Malformed Chunks', async () => {
  const store = new VectorStore({ collectionName: TEST_COLLECTION });

  const malformedItems = [
    null,
    undefined,
    {},
    { id: '', text: 'No id' },
    { id: 'bad_text', text: '   ' }, // empty text
    {
      id: 'valid_chunk_recovery',
      text: 'Valid chunk text that dynamically generates embedding if missing',
      sourceUrl: 'https://www.indus.edu.pk/test',
      title: 'Test Page',
      metadata: { chunkIndex: 0, totalChunks: 1 },
      // embedding omitted intentionally
    },
  ];

  const result = await store.upsertChunks(malformedItems);
  assert.strictEqual(result.totalIndexed, 1, 'Only the valid chunk should be indexed');
  assert.strictEqual(result.skippedCount, 5, 'Five invalid chunks should be safely skipped');

  const retrieved = await store.getChunk('valid_chunk_recovery');
  assert.ok(retrieved);
  assert.strictEqual(retrieved.embedding.length, 384);
});

test('VectorStore - Persistence Across Separate Client Instances', async () => {
  const persistCol = `test_persist_${Date.now()}`;

  // Instance 1 writes
  const store1 = new VectorStore({ collectionName: persistCol });
  await store1.clear();

  const vec = await generateEmbedding('Academic Calendar for Spring 2026.');
  await store1.upsertChunks([
    {
      id: 'calendar_chunk_0',
      text: 'Classes commence on February 15, 2026.',
      sourceUrl: 'https://www.indus.edu.pk/academic-calendar.php',
      title: 'Academic Calendar',
      metadata: { chunkIndex: 0, totalChunks: 1, docIndex: 10 },
      embedding: vec,
    },
  ]);

  const count1 = await store1.count();
  assert.strictEqual(count1, 1);

  // Instance 2 simulates a fresh application startup/reopen
  const store2 = new VectorStore({ collectionName: persistCol });
  const count2 = await store2.count();
  assert.strictEqual(count2, 1, 'Records must persist across separate client instances');

  const retrieved = await store2.getChunk('calendar_chunk_0');
  assert.strictEqual(retrieved.text, 'Classes commence on February 15, 2026.');
  assert.strictEqual(retrieved.metadata.sourceUrl, 'https://www.indus.edu.pk/academic-calendar.php');

  // Clean up
  await store2.clear();
  await store1.client.deleteCollection({ name: persistCol });
  await store1.client.deleteCollection({ name: TEST_COLLECTION });
});
