/**
 * Configuration Module
 * Centralizes environment variables, crawler boundaries, LLM endpoints, and RAG parameters.
 */
import dotenv from 'dotenv';
dotenv.config();

export const config = {
  port: process.env.PORT || 5000,
  nodeEnv: process.env.NODE_ENV || 'development',
  corsOrigin: process.env.CORS_ORIGIN || (process.env.NODE_ENV === 'production' ? 'https://www.indus.edu.pk' : 'http://localhost:3000'),

  // Crawler settings - restricted to official Indus University domain HTML pages only
  crawler: {
    targetBaseUrl: process.env.TARGET_BASE_URL || 'https://www.indus.edu.pk',
    approvedHosts: ['www.indus.edu.pk', 'indus.edu.pk'],
    maxPages: Number(process.env.CRAWLER_MAX_PAGES) || 120,
    maxDepth: Number(process.env.CRAWLER_MAX_DEPTH) || 3,
    rateLimitMs: Number(process.env.CRAWLER_RATE_LIMIT_MS) || 600,
    timeoutMs: Number(process.env.CRAWLER_TIMEOUT_MS) || 20000,
    userAgent: process.env.CRAWLER_USER_AGENT || 'IndusRAGBot/1.0 (+https://www.indus.edu.pk)',
    rawOutputDir: process.env.RAW_OUTPUT_DIR || './data/raw',
    minPageTextLength: Number(process.env.MIN_PAGE_TEXT_LENGTH) || 80,
  },

  // LLM and Embedding settings (preferring free, local components)
  llm: {
    provider: process.env.LLM_PROVIDER || 'local',
    baseUrl: process.env.LLM_BASE_URL || 'http://localhost:11434',
    model: process.env.LLM_MODEL || process.env.GEMINI_MODEL || (process.env.LLM_PROVIDER === 'gemini' ? 'gemini-3.5-flash-lite' : 'qwen2.5:3b'),
    timeoutMs: Number(process.env.LLM_TIMEOUT_MS) || 12000,
    temperature: Number(process.env.LLM_TEMPERATURE) || 0.0,
    geminiApiKey: process.env.GEMINI_API_KEY || '',
    geminiModel: process.env.GEMINI_MODEL || process.env.LLM_MODEL || 'gemini-3.5-flash-lite',
    geminiFallbackModel: process.env.GEMINI_FALLBACK_MODEL || 'gemini-3.1-flash-lite',
  },
  embeddings: {
    provider: process.env.EMBEDDING_PROVIDER || 'local',
    model: process.env.EMBEDDING_MODEL || 'Xenova/all-MiniLM-L6-v2',
    dimension: 384,
    batchSize: Number(process.env.EMBEDDING_BATCH_SIZE) || 32,
    chunksInputPath: process.env.CHUNKS_INPUT_PATH || './data/processed/chunks.json',
    embeddedChunksPath: process.env.EMBEDDED_CHUNKS_PATH || './data/processed/embedded-chunks.json',
    embeddingsReportPath: process.env.EMBEDDINGS_REPORT_PATH || './data/processed/embeddings-report.json',
  },

  // Vector store and RAG hyperparameters
  vectorStore: {
    path: process.env.VECTOR_STORE_PATH || './data/chromadb',
    collectionName: process.env.CHROMA_COLLECTION_NAME || 'indus_university_docs',
    host: process.env.CHROMA_HOST || 'localhost',
    port: Number(process.env.CHROMA_PORT) || 8000,
    ssl: process.env.CHROMA_SSL === 'true',
    indexingReportPath: process.env.INDEXING_REPORT_PATH || './data/processed/indexing-report.json',
    similarityThreshold: Number(process.env.SIMILARITY_THRESHOLD) || 0.48,
    topK: Number(process.env.TOP_K_RESULTS) || 5,
  },

  // Chunking and text cleaning parameters
  chunking: {
    chunkSize: Number(process.env.CHUNK_SIZE) || 800,
    chunkOverlap: Number(process.env.CHUNK_OVERLAP) || 150,
    minChunkLength: Number(process.env.MIN_CHUNK_LENGTH) || 50,
    rawInputPath: process.env.RAW_INPUT_PATH || './data/raw/documents.json',
    processedOutputDir: process.env.PROCESSED_OUTPUT_DIR || './data/processed',
  },

  // Realtime Voice Live API settings
  voice: {
    enabled: process.env.VOICE_ENABLED !== 'false',
    model: process.env.GEMINI_VOICE_MODEL || 'models/gemini-3.8-live',
    voiceName: process.env.GEMINI_VOICE_NAME || 'Puck',
    wsPath: process.env.VOICE_WS_PATH || '/api/chat/voice-live',
    inputSampleRate: 16000,
    outputSampleRate: 24000,
  },

  // MongoDB persistence & visitor authentication configuration
  mongodb: {
    uri: process.env.MONGODB_URI || '',
    dbName: process.env.MONGODB_DB_NAME || 'indus_chatbot',
    serverSelectionTimeoutMs: Number(process.env.MONGODB_TIMEOUT_MS) || 5000,
  },
  visitorAuth: {
    cookieName: 'iu_visitor_token',
    browserCookieName: 'iu_browser_id',
    tokenTtlDays: Number(process.env.VISITOR_TOKEN_TTL_DAYS) || 90,
    browserTtlDays: Number(process.env.VISITOR_BROWSER_TTL_DAYS) || 365,
    rateLimitWindowMs: Number(process.env.VISITOR_GATE_RATE_WINDOW_MS) || 15 * 60 * 1000,
    rateLimitMax: Number(process.env.VISITOR_GATE_RATE_LIMIT) || 20,
  },
};

/**
 * Validates request origin against configured CORS origin allowlist.
 *
 * @param {string|undefined} origin
 * @param {string} [corsOriginConfig]
 * @returns {boolean}
 */
export function isAllowedOrigin(origin, corsOriginConfig = config.corsOrigin) {
  if (corsOriginConfig === '*') {
    return true;
  }
  if (!origin) {
    // Non-browser or direct server connections are allowed in development/testing
    return config.nodeEnv !== 'production';
  }
  const allowedOrigins = (corsOriginConfig || '')
    .split(',')
    .map((o) => o.trim().replace(/\/+$/, ''))
    .filter(Boolean);
  const normalizedOrigin = origin.trim().replace(/\/+$/, '');
  return allowedOrigins.includes(normalizedOrigin);
}
