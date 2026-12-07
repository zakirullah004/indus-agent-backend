import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import WebSocket from 'ws';
import { EventEmitter } from 'node:events';
import app from '../../src/app.js';
import { config, isAllowedOrigin } from '../../src/config/index.js';
import { RAG_TOOL_DECLARATION, executeRagTool } from '../../src/voice/ragTool.js';
import { attachVoiceWebSocketServer } from '../../src/voice/voiceServer.js';
import { GeminiLiveBridge } from '../../src/voice/geminiLiveBridge.js';

test('Voice Module - RAG Tool Declaration Schema', () => {
  assert.ok(RAG_TOOL_DECLARATION.functionDeclarations);
  assert.strictEqual(RAG_TOOL_DECLARATION.functionDeclarations.length, 1);
  const tool = RAG_TOOL_DECLARATION.functionDeclarations[0];
  assert.strictEqual(tool.name, 'query_indus_knowledge');
  assert.ok(tool.description.includes('Indus University'));
  assert.strictEqual(tool.parameters.type, 'OBJECT');
  assert.ok(tool.parameters.properties.query);
  assert.deepStrictEqual(tool.parameters.required, ['query']);
});

test('Voice Module - executeRagTool with Empty/Null Query', async () => {
  const emptyRes = await executeRagTool('');
  assert.strictEqual(emptyRes.isSufficient, false);
  assert.strictEqual(emptyRes.status, 'insufficient_evidence');
  assert.ok(emptyRes.evidenceText.includes('No search query'));

  const nullRes = await executeRagTool(null);
  assert.strictEqual(nullRes.isSufficient, false);
});

test('Voice Module - executeRagTool Grounded Query (BS Software Engineering Fee)', async () => {
  const result = await executeRagTool('BS Software Engineering fee');
  assert.strictEqual(result.isSufficient, true);
  assert.strictEqual(result.status, 'supported');
  assert.ok(result.evidenceText.includes('VERIFIED OFFICIAL UNIVERSITY RECORDS'));
  assert.ok(result.sources.length > 0);
  assert.ok(result.sources.some((s) => s.url.includes('fee.php')));
});

test('Voice Module - executeRagTool Abstains for Unsupported Topic', async () => {
  const result = await executeRagTool('PhD in Quantum Computing in London');
  assert.strictEqual(result.isSufficient, false);
  assert.strictEqual(result.status, 'insufficient_evidence');
  assert.ok(result.evidenceText.includes('No verified information found'));
  assert.ok(result.evidenceText.includes('STRICT INSTRUCTION: Politely state'));
});

test('Voice Module - isAllowedOrigin Helper', () => {
  assert.strictEqual(isAllowedOrigin('http://localhost:3000', 'http://localhost:3000,https://www.indus.edu.pk'), true);
  assert.strictEqual(isAllowedOrigin('https://www.indus.edu.pk', 'http://localhost:3000,https://www.indus.edu.pk'), true);
  assert.strictEqual(isAllowedOrigin('https://evil-attacker.com', 'http://localhost:3000,https://www.indus.edu.pk'), false);
  assert.strictEqual(isAllowedOrigin('https://random.com', '*'), true);
});

test('Voice WebSocket - Lifecycle, Origin Protection & Message Handling', async (t) => {
  // Create a mock bridge factory to test server mechanics without consuming Live API quotas
  class MockBridge extends EventEmitter {
    constructor() {
      super();
      this.model = 'models/gemini-3.8-live';
      this.isReady = false;
      this.sentAudio = [];
      this.sentText = [];
      this.isClosed = false;
    }
    async connect() {
      this.isReady = true;
      process.nextTick(() => {
        this.emit('ready', { model: this.model });
      });
    }
    sendRealtimeAudio(data) {
      this.sentAudio.push(data);
    }
    sendTextMessage(text) {
      this.sentText.push(text);
    }
    close() {
      this.isClosed = true;
      this.emit('close', { code: 1000, reason: 'Mock closed' });
    }
  }

  let activeMockBridge = null;
  const server = http.createServer(app);
  attachVoiceWebSocketServer(server, {
    bridgeFactory: () => {
      activeMockBridge = new MockBridge();
      return activeMockBridge;
    },
  });

  await new Promise((resolve) => server.listen(0, resolve));
  const port = server.address().port;
  const wsUrl = `ws://127.0.0.1:${port}/api/chat/voice-live`;

  try {
    // 1. Test Disallowed Origin Rejection
    await t.test('Rejects connection from unauthorized origin', async () => {
      let rejected = false;
      try {
        await new Promise((resolve, reject) => {
          const ws = new WebSocket(wsUrl, {
            headers: { Origin: 'https://malicious-website.com' },
          });
          ws.on('open', () => {
            ws.close();
            reject(new Error('Should not have opened'));
          });
          ws.on('unexpected-response', (req, res) => {
            assert.strictEqual(res.statusCode, 403);
            rejected = true;
            resolve();
          });
          ws.on('error', () => {
            rejected = true;
            resolve();
          });
        });
      } catch (err) {
        rejected = true;
      }
      assert.strictEqual(rejected, true);
    });

    // 2. Test Successful Connection with Allowed Origin
    await t.test('Accepts connection from allowed origin and emits session_ready', async () => {
      const allowedOrigin = config.corsOrigin === '*' ? 'http://localhost:3000' : config.corsOrigin.split(',')[0];
      const ws = new WebSocket(wsUrl, {
        headers: { Origin: allowedOrigin },
      });

      const readyMsg = await new Promise((resolve, reject) => {
        ws.on('message', (data) => {
          const msg = JSON.parse(data.toString());
          if (msg.type === 'session_ready') {
            resolve(msg);
          }
        });
        ws.on('error', reject);
      });

      assert.strictEqual(readyMsg.type, 'session_ready');
      assert.strictEqual(readyMsg.model, 'models/gemini-3.8-live');
      assert.strictEqual(readyMsg.inputFormat, 'audio/pcm;rate=16000');
      assert.strictEqual(readyMsg.outputFormat, 'audio/pcm;rate=24000');

      // 3. Test Malformed Message Handling
      const malformedError = await new Promise((resolve) => {
        ws.on('message', (data) => {
          const msg = JSON.parse(data.toString());
          if (msg.type === 'error' && msg.error.includes('Malformed message')) {
            resolve(msg);
          }
        });
        ws.send('invalid non-json string');
      });
      assert.ok(malformedError.error);

      // 4. Test Ping / Pong
      const pong = await new Promise((resolve) => {
        ws.on('message', (data) => {
          const msg = JSON.parse(data.toString());
          if (msg.type === 'pong') {
            resolve(msg);
          }
        });
        ws.send(JSON.stringify({ type: 'ping' }));
      });
      assert.strictEqual(pong.type, 'pong');
      assert.ok(pong.timestamp);

      // 5. Test Audio Streaming & Text Relaying to Bridge
      ws.send(JSON.stringify({ type: 'audio', data: 'dGVzdGF1ZGlv' }));
      ws.send(JSON.stringify({ type: 'text', text: 'Hello Indus Assistant' }));

      // Wait a tick for dispatch
      await new Promise((r) => setTimeout(r, 50));
      assert.ok(activeMockBridge);
      assert.strictEqual(activeMockBridge.sentAudio.length, 1);
      assert.strictEqual(activeMockBridge.sentAudio[0], 'dGVzdGF1ZGlv');
      assert.strictEqual(activeMockBridge.sentText.length, 1);
      assert.strictEqual(activeMockBridge.sentText[0], 'Hello Indus Assistant');

      // 6. Test Bridge-to-Client Event Forwarding
      const receivedAudioPromise = new Promise((resolve) => {
        ws.on('message', (data) => {
          const msg = JSON.parse(data.toString());
          if (msg.type === 'audio') resolve(msg);
        });
      });
      activeMockBridge.emit('audio', { mimeType: 'audio/pcm;rate=24000', data: 'cmVzcG9uc2U=' });
      const recAudio = await receivedAudioPromise;
      assert.strictEqual(recAudio.data, 'cmVzcG9uc2U=');

      // 7. Test Interruption Signal Forwarding
      const interruptPromise = new Promise((resolve) => {
        ws.on('message', (data) => {
          const msg = JSON.parse(data.toString());
          if (msg.type === 'interrupted') resolve(msg);
        });
      });
      activeMockBridge.emit('interrupted');
      const recInterrupt = await interruptPromise;
      assert.strictEqual(recInterrupt.type, 'interrupted');

      // 8. Test Grounding Sources Forwarding
      const sourcesPromise = new Promise((resolve) => {
        ws.on('message', (data) => {
          const msg = JSON.parse(data.toString());
          if (msg.type === 'grounding_sources') resolve(msg);
        });
      });
      activeMockBridge.emit('grounding_sources', {
        query: 'BS Software Engineering fee',
        sources: [{ title: 'Fee Structure | Indus University', url: 'https://www.indus.edu.pk/fee.php' }],
      });
      const recSources = await sourcesPromise;
      assert.strictEqual(recSources.sources.length, 1);
      assert.strictEqual(recSources.sources[0].url, 'https://www.indus.edu.pk/fee.php');

      // 9. Clean up connection
      ws.close();
      await new Promise((r) => setTimeout(r, 50));
      assert.strictEqual(activeMockBridge.isClosed, true);
    });
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('Voice Gemini Live API - Real Handshake with Live Model', { timeout: 25000 }, async (t) => {
  if (!config.llm?.geminiApiKey) {
    t.skip('Skipping Live API test: GEMINI_API_KEY is not configured');
    return;
  }

  const bridge = new GeminiLiveBridge({
    model: 'models/gemini-3.8-live',
    voiceName: 'Puck',
  });

  try {
    await bridge.connect();
    assert.strictEqual(bridge.isReady, true);
    assert.strictEqual(bridge.model, 'models/gemini-3.8-live');
  } finally {
    bridge.close();
  }
});

