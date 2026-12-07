import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import app from '../../src/app.js';
import {
  isGreetingOrSmallTalk,
  handleGreeting,
  generateGreetingAnswer,
  getNaturalFallbackGreeting,
  normalizeGreetingText,
} from '../../src/retrieval/greetingHandler.js';
import { defaultLlmProvider } from '../../src/generation/llmProvider.js';
import { defaultSessionManager } from '../../src/retrieval/context.js';

test('Greeting Intent Detection - Required User Inputs', () => {
  // 1. hi
  const hi = isGreetingOrSmallTalk('hi');
  assert.ok(hi, 'hi must be detected as greeting');
  assert.strictEqual(hi.isGreeting, true);

  // 2. hello
  const hello = isGreetingOrSmallTalk('hello');
  assert.ok(hello, 'hello must be detected as greeting');
  assert.strictEqual(hello.isGreeting, true);

  // 3. hey
  const hey = isGreetingOrSmallTalk('hey');
  assert.ok(hey, 'hey must be detected as greeting');
  assert.strictEqual(hey.isGreeting, true);

  // 4. salam
  const salam = isGreetingOrSmallTalk('salam');
  assert.ok(salam, 'salam must be detected as greeting');
  assert.strictEqual(salam.isGreeting, true);

  // 5. assalam o alaikum
  const assalam = isGreetingOrSmallTalk('assalam o alaikum');
  assert.ok(assalam, 'assalam o alaikum must be detected as greeting');
  assert.strictEqual(assalam.isGreeting, true);

  // 6. hi kaise ho (mixed English + Roman Urdu)
  const hiKaiseHo = isGreetingOrSmallTalk('hi kaise ho');
  assert.ok(hiKaiseHo, '"hi kaise ho" must be detected as small-talk');
  assert.strictEqual(hiKaiseHo.isGreeting, true);

  // 7. hello how are you
  const helloHowAreYou = isGreetingOrSmallTalk('hello how are you');
  assert.ok(helloHowAreYou, '"hello how are you" must be detected as greeting + small-talk');
  assert.strictEqual(helloHowAreYou.isGreeting, true);

  // 8. kya haal hai
  const kyaHaalHai = isGreetingOrSmallTalk('kya haal hai');
  assert.ok(kyaHaalHai, '"kya haal hai" must be detected as small-talk');
  assert.strictEqual(kyaHaalHai.isGreeting, true);

  // 9. kaise ho
  const kaiseHo = isGreetingOrSmallTalk('kaise ho');
  assert.ok(kaiseHo, '"kaise ho" must be detected as small-talk');
  assert.strictEqual(kaiseHo.isGreeting, true);

  // 10. how are you
  const howAreYou = isGreetingOrSmallTalk('how are you');
  assert.ok(howAreYou, '"how are you" must be detected as small-talk');
  assert.strictEqual(howAreYou.isGreeting, true);

  // 11. good morning
  const goodMorning = isGreetingOrSmallTalk('good morning');
  assert.ok(goodMorning, '"good morning" must be detected as greeting');
  assert.strictEqual(goodMorning.isGreeting, true);
});

test('Greeting Intent Detection - Spelling Variations & Roman Urdu Mixtures', () => {
  // Elongations
  assert.ok(isGreetingOrSmallTalk('heyyy!'));
  assert.ok(isGreetingOrSmallTalk('hellooo?'));
  assert.ok(isGreetingOrSmallTalk('hiii'));
  assert.ok(isGreetingOrSmallTalk('byeee'));

  // Roman Urdu spelling variations
  assert.ok(isGreetingOrSmallTalk('kaisay ho aap'));
  assert.ok(isGreetingOrSmallTalk('kia hal he'));
  assert.ok(isGreetingOrSmallTalk('aoa kaise hain'));
  assert.ok(isGreetingOrSmallTalk('salam bhai'));
  assert.ok(isGreetingOrSmallTalk('aslam o alaikum'));
  assert.ok(isGreetingOrSmallTalk('assalamu alaikum'));
  assert.ok(isGreetingOrSmallTalk('hey kya hal hai'));
  assert.ok(isGreetingOrSmallTalk('hello kaise ho'));
  assert.ok(isGreetingOrSmallTalk('how r u'));

  // Gratitude and farewell
  assert.ok(isGreetingOrSmallTalk('thank you'));
  assert.ok(isGreetingOrSmallTalk('shukriya'));
  assert.ok(isGreetingOrSmallTalk('jazakallah'));
  assert.ok(isGreetingOrSmallTalk('bye'));
  assert.ok(isGreetingOrSmallTalk('allah hafiz'));
});

test('Greeting Intent Detection - University Questions MUST NOT Be Intercepted (Route to RAG)', () => {
  // Explicit test cases required by user
  assert.strictEqual(isGreetingOrSmallTalk('hi, what is BSSE fee?'), null, '"hi, what is BSSE fee?" must route to RAG');
  assert.strictEqual(isGreetingOrSmallTalk('hello, tell me admission criteria'), null, '"hello, tell me admission criteria" must route to RAG');
  assert.strictEqual(isGreetingOrSmallTalk('salam, where is campus?'), null, '"salam, where is campus?" must route to RAG');

  // Additional university inquiry boundaries
  assert.strictEqual(isGreetingOrSmallTalk('What is the fee for BS Software Engineering?'), null);
  assert.strictEqual(isGreetingOrSmallTalk('salam what is the admission criteria for BSCS?'), null);
  assert.strictEqual(isGreetingOrSmallTalk('hello where is gulshan campus?'), null);
  assert.strictEqual(isGreetingOrSmallTalk('how are you? What is the eligibility criteria for BBA?'), null);
  assert.strictEqual(isGreetingOrSmallTalk('Elon Musk Mars Exploration Scholarship'), null);
  assert.strictEqual(isGreetingOrSmallTalk('Does Indus University have an international branch in London?'), null);
  assert.strictEqual(isGreetingOrSmallTalk('I want admission'), null);
});

test('Greeting Generation - LLM-Generated Responses & Fallback Mechanism', async () => {
  // Test 1: LLM Provider is called and returns natural response without ChromaDB
  let providerCalls = [];
  const mockProvider = {
    generate: async (params) => {
      providerCalls.push(params);
      return {
        text: 'Hello there! How can I help you today?',
        model: 'mock-llm',
        durationMs: 12,
      };
    },
  };

  const res = await generateGreetingAnswer({
    query: 'hi',
    greetingType: 'short_hi',
    options: { llmProvider: mockProvider },
  });

  assert.strictEqual(providerCalls.length, 1);
  assert.strictEqual(res.answer, 'Hello there! How can I help you today?');
  assert.strictEqual(res.model, 'mock-llm');
  assert.ok(providerCalls[0].systemPrompt.includes('polite, helpful AI assistant'));
  assert.ok(!res.answer.includes('Indus University'), 'Does not unnecessarily force Indus University into generic hello');

  // Test 2: Resilient fallback when LLM fails or times out
  const failingProvider = {
    generate: async () => {
      throw new Error('Simulated network timeout');
    },
  };

  const fallbackRes = await generateGreetingAnswer({
    query: 'salam',
    greetingType: 'islamic_salam',
    options: { llmProvider: failingProvider },
  });

  assert.ok(fallbackRes.answer.includes('Wa alaikum assalam'));
  assert.strictEqual(fallbackRes.model, 'greeting_fallback');
});

test('Greeting API Integration - Full HTTP Flow for Pure Greetings vs RAG University Questions', async () => {
  let server;
  let baseUrl;
  const originalGenerate = defaultLlmProvider.generate.bind(defaultLlmProvider);

  try {
    const executedQueries = [];
    defaultLlmProvider.generate = async (params) => {
      executedQueries.push(params);
      if (params.userPrompt.toLowerCase().includes('where is campus') || params.userPrompt.toLowerCase().includes('location')) {
        return {
          text: 'The campus is located at ST-2D, Block 17, Gulshan-e-Iqbal, adjacent to National Stadium, Karachi [Source 1].',
          model: 'mock-rag-llm',
          durationMs: 15,
        };
      }
      if (params.userPrompt.toLowerCase().includes('fee')) {
        return {
          text: 'The tuition fee for BS Software Engineering is PKR 8,500 per credit hour [Source 1].',
          model: 'mock-rag-llm',
          durationMs: 15,
        };
      }
      // Greeting small-talk response
      if (params.userPrompt.includes('kaise ho')) {
        return {
          text: 'Main theek hoon! Aap batayein, kaise madad kar sakta hoon?',
          model: 'mock-greeting-llm',
          durationMs: 10,
        };
      }
      return {
        text: 'Hello! How can I help you today?',
        model: 'mock-greeting-llm',
        durationMs: 10,
      };
    };

    await new Promise((resolve) => {
      server = http.createServer(app);
      server.listen(0, () => {
        const port = server.address().port;
        baseUrl = `http://127.0.0.1:${port}`;
        resolve();
      });
    });

    const sessionId = `test-greet-flow-${Date.now()}`;

    // 1. "hi" -> Pure Greeting, uses LLM without ChromaDB
    const resHi = await fetch(`${baseUrl}/api/chat/query`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId, query: 'hi' }),
    });
    assert.strictEqual(resHi.status, 200);
    const dataHi = await resHi.json();
    assert.strictEqual(dataHi.isGreeting, true);
    assert.strictEqual(dataHi.evidence.length, 0, 'Pure greeting must not query ChromaDB chunks');
    assert.strictEqual(dataHi.sources.length, 0);

    // 2. "hello" -> Pure Greeting
    const resHello = await fetch(`${baseUrl}/api/chat/query`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId, query: 'hello' }),
    });
    assert.strictEqual(resHello.status, 200);
    const dataHello = await resHello.json();
    assert.strictEqual(dataHello.isGreeting, true);

    // 3. "salam" -> Pure Greeting
    const resSalam = await fetch(`${baseUrl}/api/chat/query`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId, query: 'salam' }),
    });
    assert.strictEqual(resSalam.status, 200);
    const dataSalam = await resSalam.json();
    assert.strictEqual(dataSalam.isGreeting, true);

    // 4. "hi kaise ho" -> Pure Small Talk
    const resHiKaiseHo = await fetch(`${baseUrl}/api/chat/query`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId, query: 'hi kaise ho' }),
    });
    assert.strictEqual(resHiKaiseHo.status, 200);
    const dataHiKaiseHo = await resHiKaiseHo.json();
    assert.strictEqual(dataHiKaiseHo.isGreeting, true);
    assert.ok(dataHiKaiseHo.answer.includes('Main theek hoon'));

    // 5. "hello how are you" -> Pure Small Talk
    const resHowAreYou = await fetch(`${baseUrl}/api/chat/query`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId, query: 'hello how are you' }),
    });
    assert.strictEqual(resHowAreYou.status, 200);
    const dataHowAreYou = await resHowAreYou.json();
    assert.strictEqual(dataHowAreYou.isGreeting, true);

    // 6. "hi, what is BSSE fee?" -> MUST ROUTE TO RAG (NOT greeting)
    const resBsseFee = await fetch(`${baseUrl}/api/chat/query`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId, query: 'hi, what is BSSE fee?' }),
    });
    assert.strictEqual(resBsseFee.status, 200);
    const dataBsseFee = await resBsseFee.json();
    assert.strictEqual(dataBsseFee.isGreeting, undefined, 'Must not be classified as greeting');
    assert.strictEqual(dataBsseFee.status, 'supported');
    assert.ok(dataBsseFee.evidence.length > 0, 'Must query and return ChromaDB evidence');
    assert.ok(dataBsseFee.answer.includes('PKR 8,500'));

    // 7. "salam, where is campus?" -> MUST ROUTE TO RAG (NOT greeting)
    const resCampus = await fetch(`${baseUrl}/api/chat/query`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId, query: 'salam, where is campus?' }),
    });
    assert.strictEqual(resCampus.status, 200);
    const dataCampus = await resCampus.json();
    assert.strictEqual(dataCampus.isGreeting, undefined, 'Must not be classified as greeting');
    assert.strictEqual(dataCampus.status, 'supported');
    assert.ok(dataCampus.evidence.length > 0, 'Must query and return ChromaDB evidence');

    // Verify session conversation history was preserved
    const history = defaultSessionManager.getHistory(sessionId);
    assert.ok(history.length >= 6, 'Conversation history should retain turns across greetings and RAG questions');
  } finally {
    defaultLlmProvider.generate = originalGenerate;
    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }
  }
});
