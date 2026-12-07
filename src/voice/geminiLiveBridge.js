/**
 * Gemini Multimodal Live API WebSocket Bridge
 *
 * Scope & Capabilities:
 * - Manages persistent, bidirectional WebSocket connection to Google's BidiGenerateContent endpoint.
 * - Enforces zero browser API key exposure by isolating credentials within backend server.
 * - Streams 16kHz PCM audio and text from client to Gemini Live.
 * - Streams 24kHz PCM audio, transcription, and interruption events from Gemini Live to client.
 * - Intercepts tool calls (query_indus_knowledge) and fulfills them via local Indus RAG pipeline.
 * - Sanitizes all error messages to guarantee API key isolation.
 */

import WebSocket from 'ws';
import { EventEmitter } from 'node:events';
import { config } from '../config/index.js';
import { RAG_TOOL_DECLARATION, executeRagTool } from './ragTool.js';
import { sanitizeError } from '../generation/llmProvider.js';

export class GeminiLiveBridge extends EventEmitter {
  /**
   * @param {object} [options]
   * @param {string} [options.apiKey]
   * @param {string} [options.model]
   * @param {string} [options.voiceName]
   * @param {string} [options.systemInstruction]
   * @param {Array<{ role: string, content: string }>} [options.initialHistory]
   */
  constructor(options = {}) {
    super();
    this.apiKey = options.apiKey || config.llm?.geminiApiKey || '';
    this.model = options.model || config.voice?.model || 'models/gemini-3.8-live';
    if (!this.model.startsWith('models/')) {
      this.model = `models/${this.model}`;
    }
    this.voiceName = options.voiceName || config.voice?.voiceName || 'Puck';
    this.systemInstruction = options.systemInstruction ||
      'You are the official voice assistant for Indus University (Karachi, Pakistan). ' +
      'Communicate naturally and concisely in English, Urdu, or Roman Urdu depending on the language spoken by the student. ' +
      'Always keep answers grounded in official university knowledge and never invent fees, deadlines, or requirements.';

    this.history = options.initialHistory ? [...options.initialHistory] : [];
    this.ws = null;
    this.isReady = false;
    this.isClosed = false;
  }

  /**
   * Connects to Google's Gemini Live BidiGenerateContent WebSocket.
   * @returns {Promise<void>}
   */
  connect() {
    return new Promise((resolve, reject) => {
      if (!this.apiKey) {
        return reject(new Error('GEMINI_API_KEY is not configured in backend environment.'));
      }

      const endpoint = `wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent?key=${this.apiKey}`;

      try {
        this.ws = new WebSocket(endpoint);
      } catch (err) {
        return reject(new Error(`Failed to create Gemini Live WebSocket: ${sanitizeError(err.message, this.apiKey)}`));
      }

      let hasResolved = false;

      const setupTimeout = setTimeout(() => {
        if (!hasResolved) {
          hasResolved = true;
          this.close();
          reject(new Error('Gemini Live session setup timed out (15s).'));
        }
      }, 15000);

      this.ws.on('open', () => {
        this._sendSetupMessage();
      });

      this.ws.on('message', async (data) => {
        try {
          const parsed = JSON.parse(data.toString());
          await this._handleServerMessage(parsed);

          if (parsed.setupComplete && !hasResolved) {
            hasResolved = true;
            clearTimeout(setupTimeout);
            this.isReady = true;
            this.emit('ready', { model: this.model });
            resolve();
          }
        } catch (err) {
          this.emit('error', new Error(`Error handling Gemini server message: ${sanitizeError(err.message, this.apiKey)}`));
        }
      });

      this.ws.on('error', (err) => {
        const sanitizedMsg = sanitizeError(err.message, this.apiKey);
        this.emit('error', new Error(`Gemini Live WebSocket error: ${sanitizedMsg}`));
        if (!hasResolved) {
          hasResolved = true;
          clearTimeout(setupTimeout);
          reject(new Error(sanitizedMsg));
        }
      });

      this.ws.on('close', (code, reason) => {
        this.isReady = false;
        const cleanReason = sanitizeError(reason ? reason.toString() : '', this.apiKey);
        this.emit('close', { code, reason: cleanReason });
        if (!hasResolved) {
          hasResolved = true;
          clearTimeout(setupTimeout);
          reject(new Error(`Gemini Live connection closed before setup completed (${code}: ${cleanReason})`));
        }
      });
    });
  }

  /**
   * Sends the mandatory initial setup payload to Gemini Live.
   * @private
   */
  _sendSetupMessage() {
    const setupPayload = {
      setup: {
        model: this.model,
        generationConfig: {
          responseModalities: ['AUDIO'],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: {
                voiceName: this.voiceName,
              },
            },
          },
        },
        systemInstruction: {
          parts: [
            {
              text: this.systemInstruction,
            },
          ],
        },
        tools: [RAG_TOOL_DECLARATION],
      },
    };

    this._sendRaw(setupPayload);
  }

  /**
   * Processes incoming server messages from Gemini Live.
   * @private
   */
  async _handleServerMessage(msg) {
    // 1. Tool Call handling (Grounding via Indus RAG)
    if (msg.toolCall && Array.isArray(msg.toolCall.functionCalls)) {
      for (const call of msg.toolCall.functionCalls) {
        if (call.name === 'query_indus_knowledge') {
          const queryArg = call.args?.query || '';
          this.emit('tool_executing', { name: call.name, query: queryArg, id: call.id });

          const ragResult = await executeRagTool(queryArg, this.history);

          // Emit source citations to client
          if (ragResult.sources && ragResult.sources.length > 0) {
            this.emit('grounding_sources', {
              query: queryArg,
              sources: ragResult.sources,
            });
          }

          // Return tool response to Gemini
          this._sendToolResponse(call.id, ragResult.evidenceText);
        }
      }
      return;
    }

    // 2. Server Content handling (Audio chunks, transcription, flags)
    if (msg.serverContent) {
      const content = msg.serverContent;

      if (content.interrupted) {
        this.emit('interrupted');
      }

      if (content.modelTurn && Array.isArray(content.modelTurn.parts)) {
        for (const part of content.modelTurn.parts) {
          if (part.inlineData && part.inlineData.data) {
            this.emit('audio', {
              mimeType: part.inlineData.mimeType || 'audio/pcm;rate=24000',
              data: part.inlineData.data,
            });
          }
        }
      }

      // Check transcription if provided
      if (content.outputTranscription?.text) {
        this.emit('transcript', {
          role: 'model',
          text: content.outputTranscription.text,
        });
      }

      if (content.turnComplete) {
        this.emit('turn_complete');
      }
    }
  }

  /**
   * Responds to a Gemini tool call with the grounded evidence.
   * @private
   */
  _sendToolResponse(callId, evidenceText) {
    const payload = {
      toolResponse: {
        functionResponses: [
          {
            response: {
              output: evidenceText,
            },
            id: callId,
          },
        ],
      },
    };
    this._sendRaw(payload);
  }

  /**
   * Streams a chunk of 16kHz PCM audio to Gemini Live.
   * @param {string} base64AudioChunk
   */
  sendRealtimeAudio(base64AudioChunk) {
    if (!this.isReady || !this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return false;
    }

    const payload = {
      realtimeInput: {
        mediaChunks: [
          {
            mimeType: 'audio/pcm;rate=16000',
            data: base64AudioChunk,
          },
        ],
      },
    };

    this._sendRaw(payload);
    return true;
  }

  /**
   * Sends a text prompt into the live conversation.
   * @param {string} text
   */
  sendTextMessage(text) {
    if (!this.isReady || !this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return false;
    }

    const payload = {
      clientContent: {
        turns: [
          {
            role: 'user',
            parts: [{ text }],
          },
        ],
        turnComplete: true,
      },
    };

    this.history.push({ role: 'user', content: text });
    this._sendRaw(payload);
    return true;
  }

  /**
   * Serializes and writes JSON payload over the WebSocket.
   * @private
   */
  _sendRaw(obj) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(obj));
    }
  }

  /**
   * Safely closes the Gemini Live session.
   */
  close() {
    this.isClosed = true;
    this.isReady = false;
    if (this.ws) {
      try {
        if (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING) {
          this.ws.close(1000, 'Session ended by client');
        }
        this.ws.terminate();
      } catch (err) {
        // Safe cleanup
      }
      this.ws = null;
    }
  }
}

