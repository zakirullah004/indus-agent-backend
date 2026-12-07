import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import app from '../../src/app.js';
import { VectorStore } from '../../src/vectorstore/index.js';

import { defaultLlmProvider } from '../../src/generation/llmProvider.js';

let server;
let baseUrl;
let originalGenerate;

test.before(async () => {
  originalGenerate = defaultLlmProvider.generate.bind(defaultLlmProvider);
  defaultLlmProvider.generate = async () => ({
    text: '[Source 1] states that the Vice Chancellor of Indus University is Prof. Dr. Engr. Asim ur Rehman.',
    model: 'mock-llm',
    durationMs: 5,
  });

  await new Promise((resolve) => {
    server = http.createServer(app);
    server.listen(0, () => {
      const port = server.address().port;
      baseUrl = `http://127.0.0.1:${port}`;
      resolve();
    });
  });
});

test.after(async () => {
  if (originalGenerate) {
    defaultLlmProvider.generate = originalGenerate;
  }
  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('API Integration - GET /api/health', async () => {
  const res = await fetch(`${baseUrl}/api/health`);
  assert.strictEqual(res.status, 200);

  const data = await res.json();
  assert.strictEqual(data.status, 'ok');
  assert.strictEqual(data.service, 'indus-rag-backend');
  assert.ok(data.timestamp);
});

test('API Integration - POST /api/chat/retrieve Validation (Empty/Malformed Queries)', async () => {
  // Empty body
  const res1 = await fetch(`${baseUrl}/api/chat/retrieve`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({}),
  });
  assert.strictEqual(res1.status, 400);
  const data1 = await res1.json();
  assert.strictEqual(data1.error, 'BadRequest');

  // Whitespace query
  const res2 = await fetch(`${baseUrl}/api/chat/retrieve`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: '   ' }),
  });
  assert.strictEqual(res2.status, 400);

  // Non-string query
  const res3 = await fetch(`${baseUrl}/api/chat/retrieve`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: 12345 }),
  });
  assert.strictEqual(res3.status, 400);
});

test('API Integration - POST /api/chat/retrieve Successful RAG Retrieval', async () => {
  const store = new VectorStore();
  const isAlive = await store.isAlive();
  if (!isAlive) {
    return; // Skip if local ChromaDB is offline
  }

  const res = await fetch(`${baseUrl}/api/chat/retrieve`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      query: 'Fee structure and scholarship policy',
      topK: 3,
    }),
  });

  assert.strictEqual(res.status, 200);
  const json = await res.json();
  assert.strictEqual(json.success, true);
  assert.ok(json.data);
  assert.strictEqual(json.data.query, 'Fee structure and scholarship policy');
  assert.ok(Array.isArray(json.data.results));
  assert.ok(json.data.results.length > 0);
  assert.ok(Array.isArray(json.data.sources));

  // Verify metadata fields
  const first = json.data.results[0];
  assert.ok(first.id);
  assert.ok(first.text);
  assert.ok(first.sourceUrl);
  assert.ok(first.title);
  assert.ok(typeof first.distance === 'number');
  assert.ok(typeof first.similarity === 'number');
});

test('API Integration - POST /api/chat/query Grounded Answer Generation Endpoint', async () => {
  const store = new VectorStore();
  const isAlive = await store.isAlive();
  if (!isAlive) {
    return; // Skip if local ChromaDB is offline
  }

  const res = await fetch(`${baseUrl}/api/chat/query`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      query: 'Who is the Vice Chancellor of Indus University?',
    }),
  });

  assert.strictEqual(res.status, 200);
  const data = await res.json();
  assert.strictEqual(data.success, true);
  assert.ok(typeof data.answer === 'string' && data.answer.length > 0, 'Expected non-empty answer');
  assert.strictEqual(data.status, 'supported');
  assert.strictEqual(data.isSufficientEvidence, true);
  assert.ok(Array.isArray(data.evidence));
  assert.ok(data.evidence.length > 0);
  assert.ok(Array.isArray(data.sources));
  assert.ok(data.sources.some((s) => s.url.includes('vicechancellor.php')));
});

test('API Integration - POST /api/chat/query Supports "question" and "message" Aliases', async () => {
  const store = new VectorStore();
  const isAlive = await store.isAlive();
  if (!isAlive) return;

  // Test "question" field alias
  const res1 = await fetch(`${baseUrl}/api/chat/query`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      question: 'Who is the Vice Chancellor of Indus University?',
    }),
  });
  assert.strictEqual(res1.status, 200);
  const data1 = await res1.json();
  assert.strictEqual(data1.success, true);
  assert.strictEqual(data1.status, 'supported');
  assert.strictEqual(data1.query, 'Who is the Vice Chancellor of Indus University?');

  // Test "message" field alias
  const res2 = await fetch(`${baseUrl}/api/chat/query`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      message: 'Who is the current Vice Chancellor of Indus University?',
    }),
  });
  assert.strictEqual(res2.status, 200);
  const data2 = await res2.json();
  assert.strictEqual(data2.success, true);
  assert.strictEqual(data2.status, 'supported');
  assert.strictEqual(data2.query, 'Who is the current Vice Chancellor of Indus University?');
});

test('API Integration - POST /api/chat/query Unsupported Query Returns 200 with Safe Abstention', async () => {
  const store = new VectorStore();
  const isAlive = await store.isAlive();
  if (!isAlive) return;

  const res = await fetch(`${baseUrl}/api/chat/query`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      query: 'Does Indus University have an international branch in London, UK?',
    }),
  });

  assert.strictEqual(res.status, 200);
  const data = await res.json();
  assert.strictEqual(data.success, true);
  assert.strictEqual(data.status, 'insufficient_evidence');
  assert.strictEqual(data.isSufficientEvidence, false);
  assert.ok(data.answer.includes('no sufficient evidence was found'));
  assert.strictEqual(data.citedSources.length, 0);
});

test('API Integration - POST /api/chat/query Malformed JSON Returns 400 Bad Request', async () => {
  const res = await fetch(`${baseUrl}/api/chat/query`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{"query": incomplete_json',
  });

  assert.strictEqual(res.status, 400);
  const data = await res.json();
  assert.strictEqual(data.error, 'SyntaxError');
});

test('API Integration - POST /api/chat/query Simulated Provider Failure Returns Sanitized Response', async () => {
  const store = new VectorStore();
  const isAlive = await store.isAlive();
  if (!isAlive) return;

  const savedGenerate = defaultLlmProvider.generate;
  try {
    const { LLMUnavailableError } = await import('../../src/generation/llmProvider.js');
    defaultLlmProvider.generate = async () => {
      throw new LLMUnavailableError('Simulated internal socket connection failure to http://127.0.0.1:11434 with stack trace');
    };

    const res = await fetch(`${baseUrl}/api/chat/query`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        query: 'Who is the Vice Chancellor of Indus University?',
      }),
    });

    assert.strictEqual(res.status, 503);
    const data = await res.json();

    // 1. Safe, user-friendly message and stable error code
    assert.strictEqual(data.success, false);
    assert.strictEqual(data.status, 'error');
    assert.strictEqual(data.error, 'LLM_UNAVAILABLE');
    assert.strictEqual(data.message, 'The answer generation service is currently unavailable. Please try again later.');

    // 2. Raw error strings, internal endpoints, and stack traces MUST NOT be exposed
    assert.strictEqual(data.evidenceReason, 'The answer generation service is temporarily unavailable.');
    assert.strictEqual(data.model, 'unavailable');
    assert.ok(!JSON.stringify(data).includes('11434'), 'Must not expose internal port or IP');
    assert.ok(!JSON.stringify(data).includes('socket connection failure'), 'Must not expose raw exception text');

    // 3. Must NOT claim high confidence or grounded answer
    assert.strictEqual(data.confidence, 'error');
    assert.strictEqual(data.isSufficientEvidence, false);
    assert.strictEqual(data.topSimilarity, null);
    assert.deepStrictEqual(data.evidence, []);
    assert.deepStrictEqual(data.sources, []);
    assert.deepStrictEqual(data.citedSources, []);
  } finally {
    defaultLlmProvider.generate = savedGenerate;
  }
});

test('API Integration - CORS: Localhost Origin (http://localhost:3000) Is Allowed', async () => {
  const res = await fetch(`${baseUrl}/api/health`, {
    headers: { Origin: 'http://localhost:3000' },
  });

  assert.strictEqual(res.status, 200);
  assert.strictEqual(res.headers.get('access-control-allow-origin'), 'http://localhost:3000');
});

test('API Integration - CORS: Configured Production Origin (https://www.indus.edu.pk) Is Allowed', async () => {
  const res = await fetch(`${baseUrl}/api/health`, {
    headers: { Origin: 'https://www.indus.edu.pk' },
  });

  assert.strictEqual(res.status, 200);
  assert.strictEqual(res.headers.get('access-control-allow-origin'), 'https://www.indus.edu.pk');
});

test('API Integration - CORS: Unapproved Origin Receives NO CORS Access Permission', async () => {
  const res = await fetch(`${baseUrl}/api/health`, {
    headers: { Origin: 'https://unauthorized-attacker.com' },
  });

  assert.strictEqual(res.status, 200);
  assert.strictEqual(
    res.headers.get('access-control-allow-origin'),
    null,
    'Unapproved origin must not receive Access-Control-Allow-Origin header'
  );
});

test('API Integration - CORS: OPTIONS Preflight for Allowed Origin Works Correctly', async () => {
  const res = await fetch(`${baseUrl}/api/chat/query`, {
    method: 'OPTIONS',
    headers: {
      Origin: 'http://localhost:3000',
      'Access-Control-Request-Method': 'POST',
      'Access-Control-Request-Headers': 'Content-Type, Authorization',
    },
  });

  assert.strictEqual(res.status, 204);
  assert.strictEqual(res.headers.get('access-control-allow-origin'), 'http://localhost:3000');
  const allowedMethods = res.headers.get('access-control-allow-methods') || '';
  assert.ok(allowedMethods.includes('POST'), 'Expected POST in allowed methods');
  assert.ok(allowedMethods.includes('GET'), 'Expected GET in allowed methods');
  const allowedHeaders = res.headers.get('access-control-allow-headers') || '';
  assert.ok(allowedHeaders.toLowerCase().includes('content-type'), 'Expected Content-Type in allowed headers');
});

test('API Integration - CORS: OPTIONS Preflight for Disallowed Origin Receives NO Access', async () => {
  const res = await fetch(`${baseUrl}/api/chat/query`, {
    method: 'OPTIONS',
    headers: {
      Origin: 'https://unauthorized-attacker.com',
      'Access-Control-Request-Method': 'POST',
      'Access-Control-Request-Headers': 'Content-Type',
    },
  });

  assert.strictEqual(
    res.headers.get('access-control-allow-origin'),
    null,
    'OPTIONS preflight for unapproved origin must not receive Access-Control-Allow-Origin header'
  );
});

test('API Integration - CORS: Explicit Wildcard Mode Grants Universal Origin Access', async () => {
  const { createCorsMiddleware } = await import('../../src/app.js');
  const express = (await import('express')).default;
  const wildcardApp = express();
  wildcardApp.use(createCorsMiddleware('*'));
  wildcardApp.get('/test', (req, res) => res.json({ ok: true }));

  const wildcardServer = http.createServer(wildcardApp);
  await new Promise((resolve) => wildcardServer.listen(0, resolve));
  const testPort = wildcardServer.address().port;

  try {
    const res = await fetch(`http://127.0.0.1:${testPort}/test`, {
      headers: { Origin: 'https://any-arbitrary-domain.org' },
    });
    assert.strictEqual(res.headers.get('access-control-allow-origin'), '*');
  } finally {
    await new Promise((resolve) => wildcardServer.close(resolve));
  }
});


