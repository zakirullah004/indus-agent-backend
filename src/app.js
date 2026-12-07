/**
 * Express Application Setup
 */
import express from 'express';
import cors from 'cors';
import routes from './routes/index.js';
import { errorHandler } from './middleware/errorHandler.js';
import { config } from './config/index.js';

/**
 * Configurable CORS Middleware Factory
 * Supports wildcard for development or strict comma-separated origin allowlists.
 */
export function createCorsMiddleware(corsOriginConfig = config.corsOrigin) {
  if (corsOriginConfig === '*') {
    return cors({
      origin: '*',
      methods: ['GET', 'POST', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization'],
    });
  }

  const allowedOrigins = (corsOriginConfig || '')
    .split(',')
    .map((o) => o.trim().replace(/\/+$/, ''))
    .filter(Boolean);

  return cors({
    origin: (origin, callback) => {
      // Allow non-browser requests (e.g. server-to-server, curl) with no origin header
      if (!origin) {
        return callback(null, true);
      }
      const normalizedOrigin = origin.trim().replace(/\/+$/, '');
      if (allowedOrigins.includes(normalizedOrigin)) {
        return callback(null, true);
      }
      // Unapproved origin: do not grant CORS access
      return callback(null, false);
    },
    methods: ['GET', 'POST', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization'],
    credentials: true,
    maxAge: 86400,
  });
}

const app = express();

app.use(createCorsMiddleware());
app.use(express.json());

// API Routes
app.use('/api', routes);

// Centralized error handler
app.use(errorHandler);

export default app;
