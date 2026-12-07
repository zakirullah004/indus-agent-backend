/**
 * LLM Provider Service
 *
 * Provides a clean abstraction over local LLM runtimes (Ollama) and cloud APIs (Google Gemini).
 * Handles connectivity probes, model discovery, strict timeouts, error translation,
 * and deterministic testing via mock injection.
 */

import https from 'node:https';
import { config } from '../config/index.js';

export class LLMUnavailableError extends Error {
  constructor(message = 'LLM runtime is unavailable', originalError = null, statusCode = 503) {
    super(message);
    this.name = 'LLMUnavailableError';
    this.code = 'LLM_UNAVAILABLE';
    this.statusCode = statusCode;
    this.originalError = originalError;
  }
}

export class LLMTimeoutError extends Error {
  constructor(timeoutMs = 12000) {
    super(`LLM generation timed out after ${timeoutMs}ms`);
    this.name = 'LLMTimeoutError';
    this.code = 'LLM_TIMEOUT';
    this.statusCode = 504;
    this.timeoutMs = timeoutMs;
  }
}

export class LLMGenerationError extends Error {
  constructor(message, details = null, statusCode = 500) {
    super(message);
    this.name = 'LLMGenerationError';
    this.code = details?.code || (statusCode === 429 ? 'LLM_QUOTA_EXCEEDED' : (statusCode === 404 ? 'LLM_MODEL_NOT_FOUND' : 'LLM_GENERATION_FAILED'));
    this.statusCode = statusCode;
    this.details = details;
  }
}

/**
 * Strips secret API keys from any error string before logging or returning.
 *
 * @param {string} msg
 * @param {string} [secret]
 * @returns {string}
 */
export function sanitizeError(msg, secret) {
  if (!msg || typeof msg !== 'string') return '';
  if (secret && typeof secret === 'string' && secret.trim().length > 5) {
    return msg.replaceAll(secret.trim(), '[REDACTED_API_KEY]');
  }
  return msg;
}

/**
 * Lightweight, robust HTTPS request wrapper for cloud LLM APIs,
 * avoiding Node 24 undici happy-eyeballs connection timeouts on Windows.
 *
 * @param {string} urlStr
 * @param {object} options
 * @returns {Promise<{ ok: boolean, status: number, statusText: string, text: () => Promise<string>, json: () => Promise<any> }>}
 */
export function makeHttpsRequest(urlStr, options = {}) {
  return new Promise((resolve, reject) => {
    const url = new URL(urlStr);
    const method = (options.method || 'GET').toUpperCase();
    const headers = { ...(options.headers || {}) };
    let bodyData = null;

    if (options.body) {
      bodyData = typeof options.body === 'string' ? options.body : JSON.stringify(options.body);
      headers['Content-Length'] = Buffer.byteLength(bodyData);
      if (!headers['Content-Type']) {
        headers['Content-Type'] = 'application/json';
      }
    }

    const req = https.request(
      {
        protocol: url.protocol,
        hostname: url.hostname,
        port: url.port || 443,
        path: url.pathname + url.search,
        method,
        headers,
        timeout: options.timeoutMs || config.llm?.timeoutMs || 12000,
      },
      (res) => {
        let raw = '';
        res.on('data', (chunk) => {
          raw += chunk;
        });
        res.on('end', () => {
          resolve({
            ok: res.statusCode >= 200 && res.statusCode < 300,
            status: res.statusCode,
            statusText: res.statusMessage || '',
            text: async () => raw,
            json: async () => JSON.parse(raw),
          });
        });
      }
    );

    req.on('timeout', () => {
      req.destroy();
      const err = new Error(`Request timed out after ${options.timeoutMs || config.llm?.timeoutMs || 12000}ms`);
      err.name = 'TimeoutError';
      reject(err);
    });

    req.on('error', (err) => {
      reject(err);
    });

    if (bodyData) {
      req.write(bodyData);
    }
    req.end();
  });
}

export class LlmProvider {
  /**
   * @param {object} [options]
   * @param {'local' | 'gemini'} [options.provider] - Provider identifier (default: config.llm.provider)
   * @param {string} [options.baseUrl] - Base URL for the local LLM runtime (default: config.llm.baseUrl)
   * @param {string} [options.model] - Model identifier (default: config.llm.model)
   * @param {string} [options.fallbackModel] - Fallback model identifier for cloud LLM failover
   * @param {string} [options.geminiApiKey] - Gemini API Key (default: config.llm.geminiApiKey)
   * @param {number} [options.timeoutMs] - Request timeout in ms (default: config.llm.timeoutMs || 12000)
   * @param {number} [options.temperature] - Generation temperature (default: 0.0)
   * @param {Function} [options.fetchFn] - Injected fetch implementation for unit testing
   */
  constructor(options = {}) {
    this.provider = (options.provider || config.llm.provider || 'local').toLowerCase();
    this.baseUrl = (options.baseUrl || config.llm.baseUrl || 'http://localhost:11434').replace(/\/+$/, '');
    this.geminiApiKey = options.geminiApiKey || config.llm.geminiApiKey || '';

    if (this.provider === 'gemini') {
      this.model = options.model || config.llm.geminiModel || 'gemini-3.5-flash-lite';
    } else {
      this.model = options.model || config.llm.model || 'qwen2.5:3b';
    }

    this.fallbackModel = options.fallbackModel || config.llm.geminiFallbackModel || 'gemini-3.1-flash-lite';
    this.timeoutMs = Number(options.timeoutMs) || config.llm.timeoutMs || 12000;
    this.temperature = options.temperature !== undefined ? Number(options.temperature) : (config.llm.temperature || 0.0);
    this.fetchFn = options.fetchFn || null; // When null, uses native makeHttpsRequest / globalThis.fetch
  }

  /**
   * Probes whether the LLM server / API is reachable and authenticates.
   * @returns {Promise<{ available: boolean, models: string[], error?: string }>}
   */
  async isAvailable() {
    if (this.provider === 'gemini') {
      return this._isGeminiAvailable();
    }
    return this._isOllamaAvailable();
  }

  /**
   * Generates a completion from system and user prompt.
   *
   * @param {object} params
   * @param {string} params.systemPrompt - High-priority system instructions
   * @param {string} params.userPrompt - User prompt containing evidence context
   * @param {object} [params.options] - Overrides for this generation call
   * @returns {Promise<{ text: string, model: string, durationMs: number }>}
   */
  async generate({ systemPrompt, userPrompt, options = {} }) {
    if (!userPrompt || typeof userPrompt !== 'string') {
      throw new TypeError('userPrompt must be a non-empty string');
    }

    const targetProvider = (options.provider || this.provider).toLowerCase();
    if (targetProvider === 'gemini') {
      return this._generateGemini({ systemPrompt, userPrompt, options });
    }
    return this._generateOllama({ systemPrompt, userPrompt, options });
  }

  // --- Ollama / Local Implementation ---

  async _isOllamaAvailable() {
    const fetchFunc = this.fetchFn || globalThis.fetch;
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 3000);

      const res = await fetchFunc(`${this.baseUrl}/api/tags`, {
        signal: controller.signal,
      });
      clearTimeout(timer);

      if (!res.ok) {
        return {
          available: false,
          models: [],
          error: `Ollama returned HTTP ${res.status}: ${res.statusText}`,
        };
      }

      const data = await res.json();
      const models = Array.isArray(data.models) ? data.models.map((m) => m.name || m.model || '') : [];
      return {
        available: true,
        models,
      };
    } catch (err) {
      return {
        available: false,
        models: [],
        error: err.message,
      };
    }
  }

  async _generateOllama({ systemPrompt, userPrompt, options = {} }) {
    const fetchFunc = this.fetchFn || globalThis.fetch;
    const model = options.model || this.model;
    const timeoutMs = options.timeoutMs || this.timeoutMs;
    const temperature = options.temperature !== undefined ? options.temperature : this.temperature;

    const controller = new AbortController();
    let isTimedOut = false;
    const timer = setTimeout(() => {
      isTimedOut = true;
      controller.abort();
    }, timeoutMs);

    const startTime = Date.now();
    try {
      const response = await fetchFunc(`${this.baseUrl}/api/generate`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model,
          prompt: userPrompt,
          system: systemPrompt || undefined,
          stream: false,
          options: {
            temperature,
            num_predict: options.maxTokens || 512,
          },
        }),
        signal: controller.signal,
      });

      clearTimeout(timer);

      if (!response.ok) {
        const errorBody = await response.text().catch(() => '');
        throw new LLMGenerationError(
          `Ollama responded with HTTP ${response.status}: ${errorBody}`,
          { status: response.status, body: errorBody }
        );
      }

      const data = await response.json();
      if (data.error) {
        throw new LLMGenerationError(`Ollama error: ${data.error}`, { error: data.error });
      }

      const text = typeof data.response === 'string' ? data.response.trim() : '';
      return {
        text,
        model: data.model || model,
        durationMs: Date.now() - startTime,
      };
    } catch (err) {
      clearTimeout(timer);
      if (isTimedOut || err.name === 'AbortError') {
        throw new LLMTimeoutError(timeoutMs);
      }
      if (err instanceof LLMGenerationError || err instanceof LLMTimeoutError) {
        throw err;
      }
      if (
        err.message &&
        (err.message.includes('fetch failed') ||
          err.message.includes('ECONNREFUSED') ||
          err.message.includes('ENOTFOUND'))
      ) {
        throw new LLMUnavailableError(
          `Local LLM runtime is not running or not reachable at ${this.baseUrl}. Please ensure Ollama is running.`,
          err
        );
      }
      throw new LLMGenerationError(`Ollama generation failed: ${err.message}`, { originalError: err });
    }
  }

  // --- Gemini API Implementation ---

  async _isGeminiAvailable() {
    const key = this.geminiApiKey;
    if (!key || typeof key !== 'string' || key.trim() === '') {
      return {
        available: false,
        models: [],
        error: 'GEMINI_API_KEY is not configured in .env',
      };
    }

    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${this.model}`;
      let res;

      if (this.fetchFn) {
        // Use injected mock fetch if provided
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 6000);
        res = await this.fetchFn(url, {
          headers: { 'x-goog-api-key': key.trim() },
          signal: controller.signal,
        });
        clearTimeout(timer);
      } else {
        // Use native HTTPS helper for speed and zero connection hang-ups
        res = await makeHttpsRequest(url, {
          method: 'GET',
          headers: { 'x-goog-api-key': key.trim() },
          timeoutMs: 8000,
        });
      }

      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        return {
          available: false,
          models: [],
          error: sanitizeError(`Gemini API returned HTTP ${res.status}: ${errText}`, key),
        };
      }

      return {
        available: true,
        models: [this.model],
      };
    } catch (err) {
      return {
        available: false,
        models: [],
        error: sanitizeError(`Gemini probe failed: ${err.message}`, key),
      };
    }
  }

  async _generateGemini({ systemPrompt, userPrompt, options = {} }) {
    const key = (options.geminiApiKey || this.geminiApiKey || '').trim();
    if (!key) {
      throw new LLMUnavailableError('GEMINI_API_KEY is not configured. Please add GEMINI_API_KEY to your .env file.', null, 401);
    }

    const primaryModel = options.model || this.model;
    const fallbackModel = options.fallbackModel !== undefined ? options.fallbackModel : this.fallbackModel;
    const timeoutMs = options.timeoutMs || this.timeoutMs;
    const temperature = options.temperature !== undefined ? options.temperature : this.temperature;
    const overallStartTime = Date.now();

    const hasConfiguredFallback = Boolean(
      fallbackModel &&
      fallbackModel !== primaryModel &&
      options.fallback !== false
    );

    const executeModel = async (targetModel, perModelTimeoutMs = timeoutMs) => {
      const startTime = Date.now();
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${targetModel}:generateContent`;

      const payload = {
        contents: [
          {
            role: 'user',
            parts: [{ text: userPrompt }],
          },
        ],
        generationConfig: {
          temperature,
          maxOutputTokens: options.maxTokens || 800,
        },
      };

      if (systemPrompt && typeof systemPrompt === 'string' && systemPrompt.trim()) {
        payload.systemInstruction = {
          parts: [{ text: systemPrompt.trim() }],
        };
      }

      // Fast failover: if primary model fails and an independent fallback model is ready,
      // fail fast on 503/429/timeout instead of stalling the client with redundant retry delays.
      const defaultRetries = (targetModel === primaryModel && hasConfiguredFallback) ? 0 : 1;
      const maxRetries = options.retries !== undefined ? options.retries : defaultRetries;
      const retryDelayMs = options.retryDelayMs !== undefined ? options.retryDelayMs : 1000;
      let lastError = null;

      for (let attempt = 0; attempt <= maxRetries; attempt++) {
        if (attempt > 0) {
          await new Promise((resolve) => setTimeout(resolve, retryDelayMs * attempt));
        }

        try {
          let response;
          if (this.fetchFn) {
            const controller = new AbortController();
            let isTimedOut = false;
            const timer = setTimeout(() => {
              isTimedOut = true;
              controller.abort();
            }, perModelTimeoutMs);

            try {
              response = await this.fetchFn(url, {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                  'x-goog-api-key': key,
                },
                body: JSON.stringify(payload),
                signal: controller.signal,
              });
            } finally {
              clearTimeout(timer);
            }
          } else {
            response = await makeHttpsRequest(url, {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'x-goog-api-key': key,
              },
              body: payload,
              timeoutMs: perModelTimeoutMs,
            });
          }

          if (!response.ok) {
            const errorText = await response.text().catch(() => '');
            let googleErrorCode = null;
            let googleErrorStatus = null;
            let googleErrorMessage = '';
            try {
              const parsed = JSON.parse(errorText);
              if (parsed.error) {
                googleErrorCode = parsed.error.code;
                googleErrorStatus = parsed.error.status;
                googleErrorMessage = parsed.error.message || '';
              }
            } catch {}

            const rawDetails = googleErrorMessage || errorText;
            const sanitizedDetails = sanitizeError(rawDetails, key);

            if (response.status === 401 || response.status === 403) {
              throw new LLMUnavailableError(
                `Gemini authentication failed (HTTP ${response.status}): ${sanitizedDetails || 'Invalid or unauthorized API key.'}`,
                { status: response.status, googleErrorStatus, googleErrorMessage: sanitizedDetails },
                response.status
              );
            }

            if (response.status === 429) {
              if (attempt < maxRetries && !googleErrorMessage.includes('limit: 20') && !googleErrorMessage.includes('retry in')) {
                lastError = new LLMGenerationError(
                  `Gemini API quota exceeded or rate limit reached (HTTP 429): ${sanitizedDetails}`,
                  { status: 429, googleErrorStatus, googleErrorMessage: sanitizedDetails, code: 'LLM_QUOTA_EXCEEDED' },
                  429
                );
                continue;
              }
              throw new LLMGenerationError(
                `Gemini API quota exceeded or rate limit reached (HTTP 429). Please try again later. ${sanitizedDetails ? `(${sanitizedDetails})` : ''}`.trim(),
                { status: 429, googleErrorStatus, googleErrorMessage: sanitizedDetails, code: 'LLM_QUOTA_EXCEEDED' },
                429
              );
            }

            if (response.status === 503) {
              if (attempt < maxRetries) {
                lastError = new LLMUnavailableError(
                  `Gemini API is temporarily experiencing high demand (HTTP 503): ${sanitizedDetails}`,
                  { status: 503, googleErrorStatus, googleErrorMessage: sanitizedDetails },
                  503
                );
                continue;
              }
              throw new LLMUnavailableError(
                `Gemini API is temporarily experiencing high demand (HTTP 503): ${sanitizedDetails || 'Spikes in demand are usually temporary. Please try again later.'}`,
                { status: 503, googleErrorStatus, googleErrorMessage: sanitizedDetails },
                503
              );
            }

            if (response.status === 404) {
              throw new LLMGenerationError(
                `Gemini model not found (HTTP 404): ${sanitizedDetails}`,
                { status: 404, googleErrorStatus, googleErrorMessage: sanitizedDetails, code: 'LLM_MODEL_NOT_FOUND' },
                404
              );
            }

            throw new LLMGenerationError(
              `Gemini API responded with HTTP ${response.status}: ${sanitizedDetails}`,
              { status: response.status, googleErrorStatus, googleErrorMessage: sanitizedDetails },
              response.status
            );
          }

          const data = await response.json();
          if (data.error) {
            const sanitizedMsg = sanitizeError(data.error.message || JSON.stringify(data.error), key);
            throw new LLMGenerationError(`Gemini API error: ${sanitizedMsg}`, { details: data.error });
          }

          const text = data.candidates?.[0]?.content?.parts?.[0]?.text?.trim() || '';
          return {
            text,
            model: `gemini (${targetModel})`,
            durationMs: Date.now() - startTime,
          };
        } catch (err) {
          // Permanent authentication errors must not be retried
          if (
            err instanceof LLMUnavailableError &&
            (err.statusCode === 401 || err.statusCode === 403 || err.message.includes('authentication failed'))
          ) {
            throw err;
          }
          if (err instanceof LLMGenerationError && err.statusCode === 429 && (!lastError || attempt >= maxRetries)) {
            throw err;
          }

          const isTransientNetwork =
            err.name === 'TimeoutError' ||
            err.name === 'AbortError' ||
            (err.message &&
              (err.message.includes('ECONNRESET') ||
                err.message.includes('ETIMEDOUT') ||
                err.message.includes('EAI_AGAIN') ||
                err.message.includes('fetch failed')));

          if (isTransientNetwork && attempt < maxRetries) {
            lastError = err;
            continue;
          }

          if (err.name === 'TimeoutError' || err.name === 'AbortError') {
            throw new LLMTimeoutError(perModelTimeoutMs);
          }
          if (
            err instanceof LLMGenerationError ||
            err instanceof LLMTimeoutError ||
            err instanceof LLMUnavailableError
          ) {
            throw err;
          }
          const sanitized = sanitizeError(err.message, key);
          throw new LLMGenerationError(`Gemini generation failed: ${sanitized}`, { originalError: sanitized });
        }
      }

      if (lastError) throw lastError;
    };

    try {
      return await executeModel(primaryModel);
    } catch (primaryErr) {
      if (primaryErr.statusCode === 401 || primaryErr.statusCode === 403 || primaryErr.statusCode === 400) {
        throw primaryErr;
      }

      const shouldFallback = Boolean(
        fallbackModel &&
        fallbackModel !== primaryModel &&
        options.fallback !== false &&
        (primaryErr.statusCode === 503 ||
          primaryErr.statusCode === 429 ||
          primaryErr.statusCode === 504 ||
          primaryErr instanceof LLMTimeoutError ||
          (primaryErr.message &&
            (primaryErr.message.includes('503') ||
              primaryErr.message.includes('high demand') ||
              primaryErr.message.includes('quota exceeded') ||
              primaryErr.message.includes('429') ||
              primaryErr.message.includes('timed out'))))
      );

      if (shouldFallback) {
        console.warn(
          `[Gemini Provider] Primary model "${primaryModel}" failed (${primaryErr.name}: ${primaryErr.message}). Failing over to fallback model "${fallbackModel}"...`
        );
        try {
          const elapsed = Date.now() - overallStartTime;
          // Allocate remaining budget (at least 5000ms, capped at timeoutMs)
          const fallbackTimeout = Math.max(5000, Math.min(timeoutMs, 22000 - elapsed));
          const fallbackRes = await executeModel(fallbackModel, fallbackTimeout);
          return {
            ...fallbackRes,
            model: `gemini (${primaryModel} -> fallback ${fallbackModel})`,
          };
        } catch (fallbackErr) {
          console.error(
            `[Gemini Provider] Fallback model "${fallbackModel}" also failed: ${fallbackErr.message}`
          );
          primaryErr.fallbackError = fallbackErr;
          throw primaryErr;
        }
      }

      throw primaryErr;
    }
  }
}

export const defaultLlmProvider = new LlmProvider();

export default {
  LlmProvider,
  defaultLlmProvider,
  LLMUnavailableError,
  LLMTimeoutError,
  LLMGenerationError,
  sanitizeError,
  makeHttpsRequest,
};
