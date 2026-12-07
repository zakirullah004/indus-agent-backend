/**
 * Health Check Routes
 */
import { Router } from 'express';
import { VectorStore } from '../vectorstore/index.js';
import { defaultLlmProvider } from '../generation/llmProvider.js';
import { isMongoAlive } from '../db/mongoClient.js';

const router = Router();

router.get('/', async (req, res) => {
  let vectorStoreStatus = 'unknown';
  try {
    const store = new VectorStore();
    const alive = await store.isAlive();
    vectorStoreStatus = alive ? 'healthy' : 'disconnected';
  } catch {
    vectorStoreStatus = 'disconnected';
  }

  let llmStatus = 'unknown';
  try {
    const avail = await defaultLlmProvider.isAvailable();
    llmStatus = avail.available ? 'healthy' : 'unavailable';
  } catch {
    llmStatus = 'unavailable';
  }

  let dbStatus = 'disconnected';
  try {
    const mongoHealth = await isMongoAlive();
    dbStatus = mongoHealth.status;
  } catch {
    dbStatus = 'disconnected';
  }

  res.status(200).json({
    status: 'ok',
    service: 'indus-rag-backend',
    timestamp: new Date().toISOString(),
    components: {
      vectorStore: {
        status: vectorStoreStatus,
        collection: 'indus_university_docs',
      },
      llmProvider: {
        status: llmStatus,
        provider: defaultLlmProvider.providerName,
        model: defaultLlmProvider.modelName,
      },
      database: {
        type: 'mongodb',
        status: dbStatus,
      },
    },
  });
});

export default router;
