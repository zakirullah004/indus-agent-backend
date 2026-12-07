#!/usr/bin/env node
/**
 * CLI Runner for Indus University Text Cleaning and Chunking Pipeline
 * Usage: npm run build:chunks
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { config } from '../config/index.js';
import { chunkDocuments } from './chunker.js';

console.log('='.repeat(60));
console.log('  INDUS UNIVERSITY RAG — TEXT CHUNKING PIPELINE');
console.log('='.repeat(60));

const inputPath = config.chunking?.rawInputPath || './data/raw/documents.json';
const outputDir = config.chunking?.processedOutputDir || './data/processed';

try {
  // Step 1: Read raw scraped documents
  console.log(`[Chunker] Reading raw documents from: ${inputPath}`);
  const rawData = await fs.readFile(inputPath, 'utf-8');
  const documents = JSON.parse(rawData);

  if (!Array.isArray(documents) || documents.length === 0) {
    throw new Error(`Invalid or empty documents array found in ${inputPath}`);
  }

  console.log(`[Chunker] Loaded ${documents.length} raw documents.`);
  console.log(`[Chunker] Configuration: Chunk Size=${config.chunking.chunkSize}, Overlap=${config.chunking.chunkOverlap}, Min Length=${config.chunking.minChunkLength}`);

  // Step 2: Chunk documents
  const { chunks, report } = chunkDocuments(documents, {
    chunkSize: config.chunking.chunkSize,
    chunkOverlap: config.chunking.chunkOverlap,
    minChunkLength: config.chunking.minChunkLength
  });

  // Step 3: Persist output files to data/processed/
  await fs.mkdir(outputDir, { recursive: true });

  const chunksOutputPath = path.join(outputDir, 'chunks.json');
  await fs.writeFile(chunksOutputPath, JSON.stringify(chunks, null, 2), 'utf-8');
  console.log(`[Chunker] Saved ${chunks.length} chunks to: ${chunksOutputPath}`);

  const reportOutputPath = path.join(outputDir, 'chunking-report.json');
  await fs.writeFile(reportOutputPath, JSON.stringify(report, null, 2), 'utf-8');
  console.log(`[Chunker] Saved summary report to: ${reportOutputPath}`);

  // Step 4: Display Summary Table
  console.log('\n' + '='.repeat(60));
  console.log('  CHUNKING COMPLETE — SUMMARY STATISTICS');
  console.log('='.repeat(60));
  console.log(`Input Documents:          ${report.counts.inputDocuments}`);
  console.log(`Processed Documents:      ${report.counts.processedDocuments}`);
  console.log(`Total Chunks Created:     ${report.counts.totalChunks}`);
  console.log(`Duplicate Chunks Skipped: ${report.counts.duplicateChunksSkipped}`);
  console.log(`Empty Documents Skipped:  ${report.counts.emptyDocumentsSkipped}`);
  console.log('-'.repeat(60));
  console.log('Size Statistics (Characters):');
  console.log(`  Min:  ${report.sizeStatistics.minChars} chars`);
  console.log(`  Max:  ${report.sizeStatistics.maxChars} chars`);
  console.log(`  Avg:  ${report.sizeStatistics.avgChars} chars`);
  console.log('Word Count Statistics:');
  console.log(`  Min:  ${report.sizeStatistics.minWords} words`);
  console.log(`  Max:  ${report.sizeStatistics.maxWords} words`);
  console.log(`  Avg:  ${report.sizeStatistics.avgWords} words`);
  console.log('='.repeat(60));

  process.exit(0);
} catch (error) {
  console.error('\n[Fatal Error] Chunking pipeline failed:', error);
  process.exit(1);
}
