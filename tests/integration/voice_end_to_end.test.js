import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import WebSocket from 'ws';
import app from '../../src/app.js';
import { config } from '../../src/config/index.js';
import { attachVoiceWebSocketServer } from '../../src/voice/voiceServer.js';

test('Voice End-to-End - Browser-like Client Protocol & RAG Tool Verification', { timeout: 30000 }, async (t) => {
  if (!config.llm?.geminiApiKey) {
    t.skip('Skipping Live API test: GEMINI_API_KEY is not configured');
    return;
  }

  const server = http.createServer(app);
  attachVoiceWebSocketServer(server);

  await new Promise((resolve) => server.listen(0, resolve));
  const port = server.address().port;
  const wsUrl = `ws://127.0.0.1:${port}/api/chat/voice-live`;

  try {
    const ws = new WebSocket(wsUrl, {
      headers: { Origin: 'http://localhost:3000' },
    });

    // 1. Connection & Session Ready
    const readyMsg = await new Promise((resolve, reject) => {
      ws.on('message', (raw) => {
        const msg = JSON.parse(raw.toString());
        if (msg.type === 'session_ready') {
          resolve(msg);
        }
      });
      ws.on('error', reject);
    });

    assert.strictEqual(readyMsg.type, 'session_ready');
    assert.ok(readyMsg.model.includes('gemini-3.8-live'));
    assert.strictEqual(readyMsg.inputFormat, 'audio/pcm;rate=16000');
    assert.strictEqual(readyMsg.outputFormat, 'audio/pcm;rate=24000');

    // 2. Keep-alive Ping/Pong
    const pongMsg = await new Promise((resolve) => {
      ws.on('message', (raw) => {
        const msg = JSON.parse(raw.toString());
        if (msg.type === 'pong') resolve(msg);
      });
      ws.send(JSON.stringify({ type: 'ping' }));
    });
    assert.strictEqual(pongMsg.type, 'pong');

    // 3. Audio Streaming Acceptance (16kHz PCM simulation)
    // 100ms of 16kHz 16-bit mono PCM silence = 1600 samples * 2 bytes = 3200 bytes
    const pcmChunk16k = Buffer.alloc(3200).toString('base64');
    ws.send(JSON.stringify({ type: 'audio', data: pcmChunk16k }));

    // 4. Grounded University Question in Roman Urdu & RAG Tool Call
    let receivedToolExecuting = false;
    let receivedGroundingSources = false;
    let receivedAudioOutput = false;
    let receivedTurnComplete = false;

    const queryPromise = new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        reject(new Error('Timed out waiting for voice response after 20s'));
      }, 20000);

      ws.on('message', (raw) => {
        const msg = JSON.parse(raw.toString());
        if (msg.type === 'tool_executing') {
          receivedToolExecuting = true;
        }
        if (msg.type === 'grounding_sources') {
          receivedGroundingSources = true;
          assert.ok(msg.sources.length > 0);
          assert.ok(msg.sources.some((s) => s.url.includes('fee.php')));
        }
        if (msg.type === 'audio' && msg.data) {
          receivedAudioOutput = true;
          assert.strictEqual(msg.mimeType, 'audio/pcm;rate=24000');
        }
        if (msg.type === 'turn_complete') {
          if (receivedAudioOutput) {
            receivedTurnComplete = true;
            clearTimeout(timeout);
            resolve();
          }
        }
      });
    });

    // Send text inquiry simulating user speech transcribed / inputted
    ws.send(JSON.stringify({
      type: 'text',
      text: 'BS Software Engineering ki tuition fee kitni hai?',
    }));

    await queryPromise;

    assert.strictEqual(receivedToolExecuting, true, 'tool_executing event must be dispatched to client');
    assert.strictEqual(receivedGroundingSources, true, 'grounding_sources event with official citations must be dispatched');
    assert.strictEqual(receivedAudioOutput, true, 'audio output chunks at 24kHz must be received');
    assert.strictEqual(receivedTurnComplete, true, 'turn_complete must fire after post-tool audio generation');

    // 5. Clean teardown
    ws.close();
    await new Promise((r) => setTimeout(r, 100));
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

