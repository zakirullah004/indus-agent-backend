/**
 * Backend WebSocket Server for Realtime AI Voice Conversation
 *
 * Scope & Constraints:
 * - Mounts on the existing HTTP server at /api/chat/voice-live.
 * - Leaves Express HTTP routes and middleware completely untouched.
 * - Enforces Origin header validation against config.corsOrigin.
 * - Bridges the client WebSocket with a backend-isolated GeminiLiveBridge session.
 * - Safely handles disconnects, malformed messages, and upstream errors.
 * - Never leaks GEMINI_API_KEY to the browser client.
 * - Never logs raw audio payloads or sensitive credentials.
 */

import { WebSocketServer, WebSocket } from 'ws';
import { config, isAllowedOrigin } from '../config/index.js';
import { GeminiLiveBridge } from './geminiLiveBridge.js';
import { sanitizeError } from '../generation/llmProvider.js';

/**
 * Attaches the Realtime Voice WebSocket server to an existing Node.js HTTP server.
 *
 * @param {import('node:http').Server} httpServer
 * @param {object} [options]
 * @param {string} [options.path] - WebSocket endpoint path (default: /api/chat/voice-live)
 * @param {Function} [options.bridgeFactory] - Custom factory for testing/mocking
 * @returns {WebSocketServer}
 */
export function attachVoiceWebSocketServer(httpServer, options = {}) {
  const wsPath = options.path || config.voice?.wsPath || '/api/chat/voice-live';
  const bridgeFactory = options.bridgeFactory || ((opts) => new GeminiLiveBridge(opts));

  const wss = new WebSocketServer({ noServer: true });

  httpServer.on('upgrade', (request, socket, head) => {
    const pathname = new URL(request.url, 'http://localhost').pathname;

    if (pathname !== wsPath) {
      // Ignore requests for other paths (or let other WebSocket servers handle them)
      return;
    }

    // Origin validation
    const origin = request.headers.origin;
    if (!isAllowedOrigin(origin)) {
      socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }

    wss.handleUpgrade(request, socket, head, (clientWs) => {
      wss.emit('connection', clientWs, request);
    });
  });

  wss.on('connection', async (clientWs, request) => {
    let bridge = null;
    let isTerminated = false;

    // Helper to send JSON messages to client safely
    const sendToClient = (msg) => {
      if (!isTerminated && clientWs.readyState === WebSocket.OPEN) {
        clientWs.send(JSON.stringify(msg));
      }
    };

    // Helper to clean up resources
    const cleanup = () => {
      isTerminated = true;
      if (bridge) {
        bridge.close();
        bridge = null;
      }
    };

    clientWs.on('close', () => {
      cleanup();
    });

    clientWs.on('error', (err) => {
      cleanup();
    });

    try {
      // Instantiate Gemini Live Bridge
      bridge = bridgeFactory();

      bridge.on('ready', (info) => {
        sendToClient({
          type: 'session_ready',
          model: info.model,
          voice: config.voice?.voiceName || 'Puck',
          inputFormat: 'audio/pcm;rate=16000',
          outputFormat: 'audio/pcm;rate=24000',
        });
      });

      bridge.on('audio', (chunk) => {
        sendToClient({
          type: 'audio',
          mimeType: chunk.mimeType,
          data: chunk.data,
        });
      });

      bridge.on('transcript', (t) => {
        sendToClient({
          type: 'transcript',
          role: t.role,
          text: t.text,
        });
      });

      bridge.on('interrupted', () => {
        sendToClient({
          type: 'interrupted',
        });
      });

      bridge.on('turn_complete', () => {
        sendToClient({
          type: 'turn_complete',
        });
      });

      bridge.on('tool_executing', (data) => {
        sendToClient({
          type: 'tool_executing',
          query: data.query,
        });
      });

      bridge.on('grounding_sources', (data) => {
        sendToClient({
          type: 'grounding_sources',
          query: data.query,
          sources: data.sources,
        });
      });

      bridge.on('error', (err) => {
        const sanitizedMsg = sanitizeError(err.message, config.llm?.geminiApiKey);
        sendToClient({
          type: 'error',
          error: sanitizedMsg,
        });
      });

      bridge.on('close', ({ code, reason }) => {
        sendToClient({
          type: 'session_closed',
          code,
          reason,
        });
      });

      // Connect upstream to Gemini Live
      await bridge.connect();
    } catch (err) {
      const sanitized = sanitizeError(err.message, config.llm?.geminiApiKey);
      sendToClient({
        type: 'error',
        error: `Failed to initialize voice session: ${sanitized}`,
      });
      clientWs.close(1011, 'Voice session initialization failed');
      return;
    }

    // Handle messages received from browser client
    clientWs.on('message', (raw) => {
      if (isTerminated || !bridge) return;

      let msg;
      try {
        msg = JSON.parse(raw.toString());
      } catch (e) {
        sendToClient({
          type: 'error',
          error: 'Malformed message: payload must be valid JSON.',
        });
        return;
      }

      if (!msg || typeof msg !== 'object') {
        sendToClient({
          type: 'error',
          error: 'Invalid message structure: expected an object.',
        });
        return;
      }

      // 1. Audio stream chunk
      if (msg.type === 'audio' && typeof msg.data === 'string') {
        bridge.sendRealtimeAudio(msg.data);
        return;
      }

      // Gemini native schema compatibility
      if (msg.realtimeInput?.mediaChunks?.[0]?.data) {
        bridge.sendRealtimeAudio(msg.realtimeInput.mediaChunks[0].data);
        return;
      }

      // 2. Text message
      if (msg.type === 'text' && typeof msg.text === 'string') {
        bridge.sendTextMessage(msg.text.trim());
        return;
      }

      // 3. Ping / keep-alive
      if (msg.type === 'ping') {
        sendToClient({ type: 'pong', timestamp: Date.now() });
        return;
      }

      // Unknown message type
      sendToClient({
        type: 'warning',
        warning: `Unrecognized message type: "${msg.type}".`,
      });
    });
  });

  return wss;
}
