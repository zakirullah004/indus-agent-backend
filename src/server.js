/**
 * Server Entrypoint
 */
import http from 'node:http';
import app from './app.js';
import { config } from './config/index.js';
import { attachVoiceWebSocketServer } from './voice/voiceServer.js';

const server = http.createServer(app);

// Attach Realtime Voice WebSocket server at /api/chat/voice-live
attachVoiceWebSocketServer(server);

server.listen(config.port, () => {
  console.log(`Indus RAG backend running on port ${config.port} (${config.nodeEnv})`);
  console.log(`Voice WebSocket active on path ${config.voice?.wsPath || '/api/chat/voice-live'}`);
});
