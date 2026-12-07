/**
 * Persistent ChromaDB Vector Store Module
 *
 * Scope & Constraints:
 * - Manages storage, persistence, and indexing of chunk embeddings and associated metadata.
 * - Connects to local persistent ChromaDB collection (default: 'indus_university_docs').
 * - Preserves deterministic chunk IDs, text, sourceUrl, page title, and chunk metadata.
 * - Idempotent upserting prevents duplicate records on rebuild.
 * - Pure local storage without paid external services.
 */

import { ChromaClient } from 'chromadb';
import { config } from '../config/index.js';
import { validateEmbedding, generateEmbedding, formatEmbeddingText } from '../embeddings/index.js';

export class VectorStore {
  /**
   * @param {object} [options]
   * @param {string} [options.host] - Chroma host (default: localhost)
   * @param {number} [options.port] - Chroma port (default: 8000)
   * @param {boolean} [options.ssl] - SSL enabled (default: false)
   * @param {string} [options.collectionName] - Collection name
   */
  constructor(options = {}) {
    this.host = options.host || config.vectorStore.host || 'localhost';
    this.port = Number(options.port || config.vectorStore.port || 8000);
    this.ssl = Boolean(options.ssl ?? config.vectorStore.ssl ?? false);
    this.collectionName = options.collectionName || config.vectorStore.collectionName || 'indus_university_docs';

    this.client = new ChromaClient({
      host: this.host,
      port: this.port,
      ssl: this.ssl,
    });

    this._collection = null;
  }

  /**
   * Checks if the ChromaDB server is reachable.
   * @returns {Promise<boolean>}
   */
  async isAlive() {
    try {
      const hb = await this.client.heartbeat();
      return typeof hb === 'number' || typeof hb === 'bigint';
    } catch (err) {
      return false;
    }
  }

  /**
   * Ensures the ChromaDB connection is active, throwing actionable error if not.
   */
  async assertConnection() {
    const alive = await this.isAlive();
    if (!alive) {
      throw new Error(
        `ChromaDB server is not reachable at http://${this.host}:${this.port}.\n` +
        `Please ensure the local Chroma server is running with persistent storage:\n` +
        `  npm run chroma:start\n` +
        `or:\n` +
        `  chroma run --path ./data/chromadb --port ${this.port}`
      );
    }
  }

  /**
   * Retrieves or creates the Chroma collection.
   */
  async getCollection() {
    await this.assertConnection();
    if (!this._collection) {
      this._collection = await this.client.getOrCreateCollection({
        name: this.collectionName,
        embeddingFunction: null, // Embeddings are generated locally via src/embeddings
        metadata: {
          description: 'Indus University official website chunk embeddings',
          model: config.embeddings.model || 'Xenova/all-MiniLM-L6-v2',
          dimension: 384,
        },
      });
    }
    return this._collection;
  }

  /**
   * Safely formats and validates a chunk for insertion into ChromaDB.
   * @param {object} chunk
   * @returns {Promise<{ id: string, embedding: number[], document: string, metadata: object }|null>}
   */
  async formatChunk(chunk) {
    if (!chunk || typeof chunk !== 'object') {
      return null;
    }

    const id = chunk.id || (chunk.metadata && chunk.metadata.chunkId);
    if (!id || typeof id !== 'string' || id.trim() === '') {
      return null;
    }

    const document = typeof chunk.text === 'string' ? chunk.text : '';
    if (document.trim() === '') {
      return null;
    }

    let embedding = chunk.embedding;
    if (!embedding || !Array.isArray(embedding) || embedding.length !== 384) {
      // If embedding is missing or invalid, generate it dynamically with title-awareness
      const textToEmbed = formatEmbeddingText(chunk.title, document);
      embedding = await generateEmbedding(textToEmbed);
    } else {
      validateEmbedding(embedding, 384);
    }

    // Chroma metadata requires primitive string, number, or boolean values
    const metadata = {
      sourceUrl: String(chunk.sourceUrl || ''),
      title: String(chunk.title || ''),
      chunkIndex: Number(chunk.metadata?.chunkIndex ?? 0),
      totalChunks: Number(chunk.metadata?.totalChunks ?? 1),
      docIndex: Number(chunk.metadata?.docIndex ?? 0),
      crawledAt: String(chunk.metadata?.crawledAt || ''),
      contentHash: String(chunk.metadata?.contentHash || ''),
    };

    return {
      id: id.trim(),
      embedding,
      document,
      metadata,
    };
  }

  /**
   * Upserts chunks into the Chroma collection idempotently in batches.
   * Deterministic chunk IDs ensure re-running does not produce duplicate records.
   * @param {Array<object>} rawChunks
   * @param {object} [options]
   * @param {number} [options.batchSize]
   * @param {function} [options.onProgress]
   * @returns {Promise<{ totalIndexed: number, skippedCount: number }>}
   */
  async upsertChunks(rawChunks = [], options = {}) {
    if (!Array.isArray(rawChunks)) {
      throw new TypeError('rawChunks must be an array');
    }

    const collection = await this.getCollection();
    const batchSize = Math.max(1, Number(options.batchSize) || 100);

    let totalIndexed = 0;
    let skippedCount = 0;

    for (let i = 0; i < rawChunks.length; i += batchSize) {
      const slice = rawChunks.slice(i, i + batchSize);
      const formattedItems = [];

      for (const item of slice) {
        try {
          const formatted = await this.formatChunk(item);
          if (formatted) {
            formattedItems.push(formatted);
          } else {
            skippedCount++;
          }
        } catch (err) {
          skippedCount++;
        }
      }

      if (formattedItems.length > 0) {
        const ids = formattedItems.map((f) => f.id);
        const embeddings = formattedItems.map((f) => f.embedding);
        const documents = formattedItems.map((f) => f.document);
        const metadatas = formattedItems.map((f) => f.metadata);

        await collection.upsert({
          ids,
          embeddings,
          documents,
          metadatas,
        });

        totalIndexed += formattedItems.length;
      }

      if (typeof options.onProgress === 'function') {
        options.onProgress(Math.min(i + batchSize, rawChunks.length), rawChunks.length);
      }
    }

    return { totalIndexed, skippedCount };
  }

  /**
   * Retrieves a single chunk record by ID.
   * @param {string} id
   * @returns {Promise<object|null>}
   */
  async getChunk(id) {
    if (!id || typeof id !== 'string') return null;
    const collection = await this.getCollection();
    const result = await collection.get({
      ids: [id],
      include: ['documents', 'metadatas', 'embeddings'],
    });

    if (!result || !result.ids || result.ids.length === 0) {
      return null;
    }

    return {
      id: result.ids[0],
      text: result.documents ? result.documents[0] : null,
      metadata: result.metadatas ? result.metadatas[0] : null,
      embedding: result.embeddings ? result.embeddings[0] : null,
    };
  }

  /**
   * Returns total number of documents currently stored in the collection.
   * @returns {Promise<number>}
   */
  async count() {
    const collection = await this.getCollection();
    return await collection.count();
  }

  /**
   * Queries the vector database by vector embedding.
   * @param {number[]} queryVector - 384-dimensional vector
   * @param {number} [topK=4]
   * @param {object} [where] - Optional Chroma filter
   * @returns {Promise<Array<object>>}
   */
  async queryByVector(queryVector, topK = 4, where = undefined) {
    validateEmbedding(queryVector, 384);
    const collection = await this.getCollection();

    const queryParams = {
      queryEmbeddings: [queryVector],
      nResults: Math.max(1, topK),
      include: ['documents', 'metadatas', 'distances'],
    };

    if (where) {
      queryParams.where = where;
    }

    const response = await collection.query(queryParams);

    const matches = [];
    if (response && response.ids && response.ids[0]) {
      const ids = response.ids[0];
      const docs = response.documents ? response.documents[0] : [];
      const metas = response.metadatas ? response.metadatas[0] : [];
      const dists = response.distances ? response.distances[0] : [];

      for (let i = 0; i < ids.length; i++) {
        matches.push({
          id: ids[i],
          document: docs[i],
          metadata: metas[i],
          distance: dists[i],
        });
      }
    }

    return matches;
  }

  /**
   * Resets/clears the collection to allow a fresh indexing rebuild.
   */
  async clear() {
    await this.assertConnection();
    try {
      await this.client.deleteCollection({ name: this.collectionName });
    } catch (err) {
      // Ignore if collection did not exist
    }
    this._collection = null;
    return await this.getCollection();
  }
}
