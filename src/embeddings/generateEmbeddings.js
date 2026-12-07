/**
 * Standalone Embedding Generation Runner
 *
 * Reads: data/processed/chunks.json
 * Generates:
 * - data/processed/embedded-chunks.json (all chunks enriched with 384-dim embedding vectors)
 * - data/processed/embeddings-report.json (provenance & dimension metrics)
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from '../config/index.js';
import { generateBatchEmbeddings, validateEmbedding, formatEmbeddingText } from './index.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export async function runEmbeddingGeneration() {
  console.log('--- Starting Indus University Embedding Generation ---');
  const startTime = Date.now();

  const chunksInputPath = path.resolve(config.embeddings.chunksInputPath || './data/processed/chunks.json');
  const embeddedOutputPath = path.resolve(config.embeddings.embeddedChunksPath || './data/processed/embedded-chunks.json');
  const reportOutputPath = path.resolve(config.embeddings.embeddingsReportPath || './data/processed/embeddings-report.json');

  console.log(`[Embeddings] Loading chunks from: ${chunksInputPath}`);
  const rawData = await fs.readFile(chunksInputPath, 'utf-8');
  const chunks = JSON.parse(rawData);

  if (!Array.isArray(chunks) || chunks.length === 0) {
    throw new Error(`No chunks found at ${chunksInputPath}`);
  }

  console.log(`[Embeddings] Loaded ${chunks.length} chunks. Model: ${config.embeddings.model} (384-dim, title-aware)`);
  const texts = chunks.map((c) => formatEmbeddingText(c.title, c.text));

  let lastReportedPct = 0;
  const embeddings = await generateBatchEmbeddings(texts, {
    batchSize: config.embeddings.batchSize || 32,
    onProgress: (done, total) => {
      const pct = Math.floor((done / total) * 100);
      if (pct >= lastReportedPct + 10 || done === total) {
        lastReportedPct = pct;
        console.log(`[Embeddings] Progress: ${done}/${total} chunks embedded (${pct}%)`);
      }
    },
  });

  console.log('[Embeddings] Validating all generated embedding vectors...');
  for (let i = 0; i < embeddings.length; i++) {
    validateEmbedding(embeddings[i], 384);
  }

  const embeddedChunks = chunks.map((chunk, idx) => ({
    ...chunk,
    embedding: embeddings[idx],
  }));

  // Ensure output directory exists
  await fs.mkdir(path.dirname(embeddedOutputPath), { recursive: true });

  console.log(`[Embeddings] Saving ${embeddedChunks.length} embedded chunks to: ${embeddedOutputPath}`);
  await fs.writeFile(embeddedOutputPath, JSON.stringify(embeddedChunks, null, 2), 'utf-8');

  const durationMs = Date.now() - startTime;
  const report = {
    generatedAt: new Date().toISOString(),
    totalChunks: embeddedChunks.length,
    embeddingModel: config.embeddings.model,
    dimension: 384,
    titleAware: true,
    embeddingFormat: 'Document title: {title}\\nContent: {text}',
    allVectorsFinite: true,
    batchSize: config.embeddings.batchSize,
    durationMs,
    durationSeconds: +(durationMs / 1000).toFixed(2),
    sampleChunk: {
      id: embeddedChunks[0]?.id,
      sourceUrl: embeddedChunks[0]?.sourceUrl,
      title: embeddedChunks[0]?.title,
      sampleVectorSlice: embeddedChunks[0]?.embedding.slice(0, 5),
    },
  };

  await fs.writeFile(reportOutputPath, JSON.stringify(report, null, 2), 'utf-8');
  console.log(`[Embeddings] Report saved to: ${reportOutputPath}`);
  console.log(`[Embeddings] Finished embedding ${embeddedChunks.length} chunks in ${(durationMs / 1000).toFixed(2)}s`);

  return { embeddedChunks, report };
}

// Execute directly if run as CLI script
if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename)) {
  runEmbeddingGeneration()
    .then(() => process.exit(0))
    .catch((err) => {
      console.error('[Embeddings] Fatal generation error:', err);
      process.exit(1);
    });
}
