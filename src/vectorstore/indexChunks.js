/**
 * Standalone Indexing Runner
 *
 * Reads: data/processed/embedded-chunks.json (or data/processed/chunks.json)
 * Indexes into: Persistent ChromaDB collection
 * Writes: data/processed/indexing-report.json
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from '../config/index.js';
import { VectorStore } from './index.js';
import { runEmbeddingGeneration } from '../embeddings/generateEmbeddings.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export async function runIndexing(options = {}) {
  console.log('--- Starting Indus University Vector Indexing ---');
  const startTime = Date.now();

  const resetIndex = Boolean(options.reset || process.argv.includes('--reset') || process.argv.includes('--clean'));
  const embeddedPath = path.resolve(config.embeddings.embeddedChunksPath || './data/processed/embedded-chunks.json');
  const chunksPath = path.resolve(config.embeddings.chunksInputPath || './data/processed/chunks.json');
  const reportPath = path.resolve(config.vectorStore.indexingReportPath || './data/processed/indexing-report.json');

  let chunksToLoad = [];
  try {
    const rawData = await fs.readFile(embeddedPath, 'utf-8');
    chunksToLoad = JSON.parse(rawData);
    console.log(`[Indexing] Loaded ${chunksToLoad.length} precomputed embedded chunks from: ${embeddedPath}`);
  } catch (err) {
    console.log(`[Indexing] Precomputed embedded chunks not found. Generating embeddings first...`);
    const { embeddedChunks } = await runEmbeddingGeneration();
    chunksToLoad = embeddedChunks;
  }

  if (!Array.isArray(chunksToLoad) || chunksToLoad.length === 0) {
    throw new Error('No chunks available for indexing.');
  }

  const vectorStore = new VectorStore();
  await vectorStore.assertConnection();

  if (resetIndex) {
    console.log(`[Indexing] Reset flag supplied. Clearing collection [${vectorStore.collectionName}]...`);
    await vectorStore.clear();
  }

  console.log(`[Indexing] Upserting ${chunksToLoad.length} chunks into collection [${vectorStore.collectionName}]...`);
  let lastReportedPct = 0;

  const { totalIndexed, skippedCount } = await vectorStore.upsertChunks(chunksToLoad, {
    batchSize: 100,
    onProgress: (done, total) => {
      const pct = Math.floor((done / total) * 100);
      if (pct >= lastReportedPct + 20 || done === total) {
        lastReportedPct = pct;
        console.log(`[Indexing] Progress: ${done}/${total} chunks upserted (${pct}%)`);
      }
    },
  });

  const currentCount = await vectorStore.count();
  console.log(`[Indexing] ChromaDB collection [${vectorStore.collectionName}] now contains ${currentCount} records.`);

  // Sample verification
  const sampleChunk = chunksToLoad[0];
  const retrievedSample = await vectorStore.getChunk(sampleChunk.id);

  const durationMs = Date.now() - startTime;
  const report = {
    indexedAt: new Date().toISOString(),
    collectionName: vectorStore.collectionName,
    storagePath: config.vectorStore.path,
    chromaHost: vectorStore.host,
    chromaPort: vectorStore.port,
    totalRecordsInCollection: currentCount,
    chunksUpserted: totalIndexed,
    skippedCount,
    durationMs,
    sampleVerification: {
      id: retrievedSample?.id,
      textPreview: retrievedSample?.text?.slice(0, 80),
      sourceUrl: retrievedSample?.metadata?.sourceUrl,
      title: retrievedSample?.metadata?.title,
      embeddingLength: retrievedSample?.embedding?.length,
    },
  };

  await fs.mkdir(path.dirname(reportPath), { recursive: true });
  await fs.writeFile(reportPath, JSON.stringify(report, null, 2), 'utf-8');
  console.log(`[Indexing] Report saved to: ${reportPath}`);
  console.log(`[Indexing] Completed in ${(durationMs / 1000).toFixed(2)}s`);

  return { totalIndexed, currentCount, report };
}

// Execute directly if run as CLI script
if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename)) {
  runIndexing()
    .then(() => process.exit(0))
    .catch((err) => {
      console.error('[Indexing] Fatal indexing error:', err);
      process.exit(1);
    });
}
