/**
 * Local Embeddings Module
 *
 * Scope & Constraints:
 * - Generates 384-dimensional dense vector embeddings locally using @xenova/transformers (all-MiniLM-L6-v2).
 * - Runs fully local via ONNX Runtime without sending university text to any paid external API.
 * - Enforces identical preprocessing and model configuration for chunk indexing and future user queries.
 * - Validates that every embedding contains exactly 384 finite numeric values.
 * - Supports batching for memory and CPU efficiency.
 */

import { pipeline, env } from '@xenova/transformers';
import { setGlobalDispatcher, ProxyAgent } from 'undici';
import { config } from '../config/index.js';

// Setup proxy if environment specifies it (e.g., behind institutional firewalls)
const proxyUrl = process.env.HTTPS_PROXY || process.env.HTTP_PROXY || process.env.https_proxy || process.env.http_proxy;
if (proxyUrl) {
  try {
    setGlobalDispatcher(new ProxyAgent(proxyUrl));
  } catch (err) {
    // Ignore proxy dispatcher error if already assigned or invalid
  }
}

// Disable remote downloading after model is cached if needed, but allow local cache loading
env.allowLocalModels = true;

let pipelinePromise = null;

/**
 * Returns the singleton feature extraction pipeline.
 * Caches the loaded model in memory for fast subsequent inferences.
 */
export async function getEmbeddingPipeline() {
  if (!pipelinePromise) {
    const modelName = config.embeddings.model || 'Xenova/all-MiniLM-L6-v2';
    pipelinePromise = pipeline('feature-extraction', modelName).catch((err) => {
      pipelinePromise = null;
      throw new Error(`Failed to load local embedding model [${modelName}]: ${err.message}`);
    });
  }
  return pipelinePromise;
}

/**
 * Preprocesses text identically for document chunks and user queries.
 * @param {string} text - Raw input text
 * @returns {string} Cleaned, normalized text
 */
export function preprocessText(text) {
  if (typeof text !== 'string') {
    return ' ';
  }
  const cleaned = text
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
  return cleaned.length > 0 ? cleaned : ' ';
}

/**
 * Formats a chunk's document title and content for title-aware embedding generation.
 * Follows consistent schema: "Document title: {title}\nContent: {text}".
 * Preserves clean body text without duplication if the title is already present.
 *
 * @param {string} [title] - Webpage title from metadata
 * @param {string} text - Chunk body text
 * @returns {string} Text formatted for embedding
 */
export function formatEmbeddingText(title, text) {
  const cleanText = typeof text === 'string' ? text.trim() : '';
  const cleanTitle = typeof title === 'string' ? title.trim() : '';

  if (!cleanTitle) {
    return cleanText;
  }

  // Avoid duplicating title if chunk text already contains the full title prominently
  if (cleanText.toLowerCase().includes(cleanTitle.toLowerCase())) {
    return cleanText;
  }

  return `Document title: ${cleanTitle}\nContent: ${cleanText}`;
}

/**
 * Validates that an embedding vector is a valid 384-dimensional array of finite numbers.
 * @param {number[]|Float32Array} vector
 * @param {number} expectedDim
 */
export function validateEmbedding(vector, expectedDim = 384) {
  if (!vector || (vector.length !== expectedDim)) {
    throw new Error(`Embedding vector validation failed: expected dimension ${expectedDim}, got ${vector ? vector.length : 'null'}`);
  }
  for (let i = 0; i < vector.length; i++) {
    if (typeof vector[i] !== 'number' || !Number.isFinite(vector[i])) {
      throw new Error(`Embedding vector validation failed: non-finite value at index ${i}: ${vector[i]}`);
    }
  }
}

/**
 * Generates a 384-dimensional embedding for a single text string.
 * @param {string} text - Input text
 * @returns {Promise<number[]>} 384-dimensional normalized vector
 */
export async function generateEmbedding(text) {
  const extractor = await getEmbeddingPipeline();
  const cleaned = preprocessText(text);

  const output = await extractor(cleaned, {
    pooling: 'mean',
    normalize: true,
  });

  const vector = Array.from(output.data);
  const expectedDim = config.embeddings.dimension || 384;
  validateEmbedding(vector, expectedDim);

  return vector;
}

/**
 * Generates embeddings for a batch of texts in manageable chunks.
 * @param {string[]} texts - Array of input texts
 * @param {object} [options]
 * @param {number} [options.batchSize] - Batch size (defaults to config.embeddings.batchSize)
 * @param {function} [options.onProgress] - Callback (processedCount, totalCount)
 * @returns {Promise<number[][]>} Array of 384-dimensional embeddings
 */
export async function generateBatchEmbeddings(texts = [], options = {}) {
  if (!Array.isArray(texts)) {
    throw new TypeError('texts must be an array');
  }

  const batchSize = Math.max(1, Number(options.batchSize) || config.embeddings.batchSize || 32);
  const results = new Array(texts.length);

  for (let i = 0; i < texts.length; i += batchSize) {
    const slice = texts.slice(i, i + batchSize);
    const batchEmbeddings = await Promise.all(
      slice.map((text) => generateEmbedding(text))
    );

    for (let j = 0; j < batchEmbeddings.length; j++) {
      results[i + j] = batchEmbeddings[j];
    }

    if (typeof options.onProgress === 'function') {
      options.onProgress(Math.min(i + batchSize, texts.length), texts.length);
    }
  }

  return results;
}

/**
 * Computes cosine similarity between two 384-dimensional vectors.
 * Because vectors are L2-normalized, the cosine similarity equals their dot product.
 * @param {number[]} vecA
 * @param {number[]} vecB
 * @returns {number} Cosine similarity in range [-1, 1]
 */
export function calculateCosineSimilarity(vecA, vecB) {
  validateEmbedding(vecA);
  validateEmbedding(vecB);

  let dotProduct = 0;
  for (let i = 0; i < vecA.length; i++) {
    dotProduct += vecA[i] * vecB[i];
  }
  return dotProduct;
}
