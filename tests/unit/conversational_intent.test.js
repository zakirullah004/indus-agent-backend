import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import app from '../../src/app.js';
import {
  isGreetingOrSmallTalk,
  isUnclearMessage,
  extractMixedIntent,
  getMixedIntentLeadIn,
  generateGreetingAnswer,
  getNaturalFallbackGreeting,
} from '../../src/retrieval/greetingHandler.js';
import { isCapabilityQuery } from '../../src/retrieval/capabilityHandler.js';
import { defaultLlmProvider } from '../../src/generation/llmProvider.js';

test('Conversational Intent Unit Checks - Casual Roman Urdu, English, Reactions, Help & Unclear', () => {
  const casualPositiveCases = [
    { input: 'Ha bhai kaise ho?', expectedIntent: 'casual_conversation', expectedType: 'how_are_you_roman_urdu' },
    { input: 'Yar kya haal hai?', expectedIntent: 'casual_conversation', expectedType: 'how_are_you_roman_urdu' },
    { input: 'yar kya scene hai', expectedIntent: 'casual_conversation', expectedType: 'how_are_you_roman_urdu' },
    { input: 'How are you bro', expectedIntent: 'casual_conversation', expectedType: 'how_are_you_en' },
    { input: 'Are you there?', expectedIntent: 'greeting', expectedType: 'presence_check' },
    { input: 'Thanks a lot', expectedIntent: 'gratitude', expectedType: 'gratitude_thanks' },
    { input: 'Bye', expectedIntent: 'farewell', expectedType: 'farewell_goodbye' },
    { input: "You're welcome", expectedIntent: 'casual_conversation', expectedType: 'youre_welcome' },
    { input: 'Haha 😂', expectedIntent: 'casual_conversation', expectedType: 'laughter_reaction' },
    { input: '😂', expectedIntent: 'casual_conversation', expectedType: 'emoji_reaction' },
    { input: 'Okay', expectedIntent: 'casual_conversation', expectedType: 'acknowledgment_positive' },
    { input: 'Acha', expectedIntent: 'casual_conversation', expectedType: 'acknowledgment_positive' },
    { input: 'Theek hai', expectedIntent: 'casual_conversation', expectedType: 'acknowledgment_positive' },
    { input: 'Nice', expectedIntent: 'casual_conversation', expectedType: 'acknowledgment_positive' },
    { input: 'Sorry', expectedIntent: 'casual_conversation', expectedType: 'apology_sorry' },
    { input: 'Can you help me?', expectedIntent: 'help_request', expectedType: 'help_request' },
    { input: 'Bhai help chahiye', expectedIntent: 'help_request', expectedType: 'help_request' },
    { input: 'Bhai help karo', expectedIntent: 'help_request', expectedType: 'help_request' },
  ];

  for (const tc of casualPositiveCases) {
    const match = isGreetingOrSmallTalk(tc.input);
    assert.ok(match, `"${tc.input}" must be handled as conversational`);
    assert.strictEqual(match.isGreeting, true);
    assert.strictEqual(match.intent, tc.expectedIntent, `Intent mismatch for "${tc.input}"`);
    assert.strictEqual(match.type, tc.expectedType, `Type mismatch for "${tc.input}"`);
    const fallback = getNaturalFallbackGreeting(match.type, tc.input);
    assert.ok(!/no sufficient evidence|tasdeeq shuda maloomat/i.test(fallback), `Fallback must never be RAG fallback for "${tc.input}"`);
  }

  // Capability question must go to capabilityHandler, not pure greeting
  assert.strictEqual(isGreetingOrSmallTalk('What can you do?'), null);
  assert.ok(isCapabilityQuery('What can you do?'), 'What can you do? must route to capability handler');

  // Factual queries must NOT be intercepted as pure casual chat or unclear gibberish
  const factualInputs = [
    'Indus mein BSCS ki fees kya hai?',
    'yar mujhe BSCS ke bare mein batao',
    'Does Indus offer MBBS?',
    'Who is the CEO of Google?',
    'Bhai, BSCS ki fee kya hai?',
  ];
  for (const q of factualInputs) {
    assert.strictEqual(isGreetingOrSmallTalk(q), null, `Factual query "${q}" must not be pure greeting`);
    assert.strictEqual(isUnclearMessage(q), false, `Factual query "${q}" must not be marked unclear`);
  }

  // Unclear / gibberish inputs
  for (const unclear of ['???', '...', 'asdfgh', 'qwertyuiop']) {
    assert.strictEqual(isGreetingOrSmallTalk(unclear), null);
    assert.strictEqual(isUnclearMessage(unclear), true, `"${unclear}" must be classified as unclear`);
  }
});

test('Mixed-Intent Detection & Lead-In Generation', () => {
  const m1 = extractMixedIntent('Bhai kaise ho aur BSCS ki fee kya hai?');
  assert.ok(m1, 'Should split Roman Urdu greeting + aur + university inquiry');
  assert.strictEqual(m1.universityQuery, 'BSCS ki fee kya hai?');
  assert.ok(getMixedIntentLeadIn(m1.conversationalMatch, m1.conversationalText).includes('Main theek hoon'));

  const m2 = extractMixedIntent('Bhai kaise ho? Indus mein BSCS ki fees kya hai?');
  assert.ok(m2, 'Should split punctuation-separated greeting + university inquiry');
  assert.strictEqual(m2.universityQuery, 'Indus mein BSCS ki fees kya hai?');

  // Must NOT false-split compound university questions
  assert.strictEqual(extractMixedIntent('Where is the campus located and what facilities are available?'), null);
  assert.strictEqual(extractMixedIntent('Bhai, BSCS ki fee kya hai?'), null);
});

test('Conversational Fallback Language Matching & Resilience', async () => {
  const failingProvider = {
    generate: async () => {
      throw new Error('Offline test');
    },
  };

  const r1 = await generateGreetingAnswer({
    query: 'Ha bhai kaise ho?',
    greetingType: 'how_are_you_roman_urdu',
    options: { llmProvider: failingProvider },
  });
  assert.ok(/theek hoon|madad/i.test(r1.answer), `Expected Roman Urdu friendly reply, got: ${r1.answer}`);

  const r2 = await generateGreetingAnswer({
    query: 'Bhai help chahiye',
    greetingType: 'help_request',
    options: { llmProvider: failingProvider },
  });
  assert.ok(/madad|programs|fees|admissions/i.test(r2.answer), `Expected helpful reply, got: ${r2.answer}`);

  const emojiRes = await generateGreetingAnswer({
    query: '😂',
    greetingType: 'emoji_reaction',
  });
  assert.strictEqual(emojiRes.model, 'conversational_handler');
  assert.ok(emojiRes.answer.length > 0);
});

test('End-to-End HTTP /api/chat/query Conversational + Mixed-Intent + Factual Regression', async () => {
  let server;
  let baseUrl;
  const originalGenerate = defaultLlmProvider.generate.bind(defaultLlmProvider);

  try {
    defaultLlmProvider.generate = async (params) => {
      const sysLower = (params.systemPrompt || '').toLowerCase();
      const promptLower = (params.userPrompt || '').toLowerCase();
      const isGreetingPrompt = sysLower.includes('polite, helpful ai assistant');

      if (isGreetingPrompt) {
        if (promptLower.includes('ha bhai kaise ho') || promptLower.includes('kya haal hai')) {
          return {
            text: 'Main bilkul theek hoon, shukriya! Aap batayein, main aap ki kya madad kar sakta hoon?',
            model: 'mock-conversational-llm',
            durationMs: 10,
          };
        }
        if (promptLower.includes('thanks a lot')) {
          return {
            text: "You're very welcome! Feel free to ask anytime.",
            model: 'mock-conversational-llm',
            durationMs: 10,
          };
        }
        if (promptLower.includes('bye')) {
          return {
            text: 'Goodbye! Have a wonderful day ahead.',
            model: 'mock-conversational-llm',
            durationMs: 10,
          };
        }
        if (promptLower.includes('help chahiye')) {
          return {
            text: 'Ji bilkul! Batayein main Indus University ke programs, fees ya admissions mein kya madad kar sakta hoon?',
            model: 'mock-conversational-llm',
            durationMs: 10,
          };
        }
        return {
          text: 'Khushi hui! Batayein main aap ki kya madad kar sakta hoon?',
          model: 'mock-conversational-llm',
          durationMs: 10,
        };
      }

      if (promptLower.includes('fee')) {
        return {
          text: 'For BS Computer Science (BSCS), the tuition fee is PKR 8,500 per credit hour [Source 1].',
          model: 'mock-rag-llm',
          durationMs: 15,
        };
      }
      return {
        text: 'Official Indus University records state that details vary by program [Source 1].',
        model: 'mock-rag-llm',
        durationMs: 10,
      };
    };

    await new Promise((resolve) => {
      server = http.createServer(app);
      server.listen(0, () => {
        baseUrl = `http://127.0.0.1:${server.address().port}`;
        resolve();
      });
    });

    const postQuery = async (sessionId, query) => {
      const res = await fetch(`${baseUrl}/api/chat/query`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId, query }),
      });
      assert.strictEqual(res.status, 200);
      return res.json();
    };

    const sid = `test-conv-intent-${Date.now()}`;

    // 1. "Ha bhai kaise ho?" -> casual_conversation, NO RAG fallback
    const d1 = await postQuery(sid, 'Ha bhai kaise ho?');
    assert.strictEqual(d1.isGreeting, true);
    assert.strictEqual(d1.intent, 'casual_conversation');
    assert.strictEqual(d1.evidence.length, 0);
    assert.ok(!/no sufficient evidence/i.test(d1.answer));

    // 2. "Yar kya haal hai?" -> casual_conversation
    const d2 = await postQuery(sid, 'Yar kya haal hai?');
    assert.strictEqual(d2.isGreeting, true);
    assert.strictEqual(d2.intent, 'casual_conversation');

    // 3. "Thanks a lot" -> gratitude
    const d3 = await postQuery(sid, 'Thanks a lot');
    assert.strictEqual(d3.isGreeting, true);
    assert.strictEqual(d3.intent, 'gratitude');

    // 4. "Bye" -> farewell
    const d4 = await postQuery(sid, 'Bye');
    assert.strictEqual(d4.isGreeting, true);
    assert.strictEqual(d4.intent, 'farewell');

    // 5. "What can you do?" -> capability_question
    const d5 = await postQuery(sid, 'What can you do?');
    assert.strictEqual(d5.isCapability, true);

    // 6. "Bhai help chahiye" -> help_request
    const d6 = await postQuery(sid, 'Bhai help chahiye');
    assert.strictEqual(d6.isGreeting, true);
    assert.strictEqual(d6.intent, 'help_request');

    // 7. "Indus mein BSCS ki fees kya hai?" -> RAG university_information
    const d7 = await postQuery(sid, 'Indus mein BSCS ki fees kya hai?');
    assert.strictEqual(d7.isGreeting, undefined);
    assert.strictEqual(d7.status, 'supported', `d7 failed: ${JSON.stringify({ status: d7.status, reason: d7.evidenceReason, cq: d7.contextualizedQuery, ans: d7.answer })}`);
    assert.ok(d7.evidence.length > 0);
    assert.ok(d7.answer.includes('PKR 8,500'));

    // 8. "Bhai kaise ho aur BSCS ki fee kya hai?" -> mixed_intent
    const d8 = await postQuery(sid, 'Bhai kaise ho aur BSCS ki fee kya hai?');
    assert.strictEqual(d8.isGreeting, undefined);
    assert.strictEqual(d8.intent, 'mixed_intent');
    assert.strictEqual(d8.status, 'supported');
    assert.ok(d8.evidence.length > 0);
    assert.ok(d8.answer.includes('Main theek hoon'), `Expected conversational lead-in, got: ${d8.answer}`);
    assert.ok(d8.answer.includes('PKR 8,500'), `Expected grounded BSCS fee, got: ${d8.answer}`);

    // 9. "Bhai kaise ho? Indus mein BSCS ki fees kya hai?" -> mixed_intent
    const d9 = await postQuery(sid, 'Bhai kaise ho? Indus mein BSCS ki fees kya hai?');
    assert.strictEqual(d9.intent, 'mixed_intent');
    assert.strictEqual(d9.status, 'supported');
    assert.ok(d9.evidence.length > 0);
    assert.ok(d9.answer.includes('Main theek hoon'));
    assert.ok(d9.answer.includes('PKR 8,500'));

    // 10. "Does Indus offer MBBS?" -> unsupported negative factual query (university_information -> RAG)
    const d10 = await postQuery(sid, 'Does Indus offer MBBS?');
    assert.strictEqual(d10.isGreeting, undefined);
    assert.strictEqual(d10.isOutOfScope, undefined);
    assert.notStrictEqual(d10.intent, 'unclear');

    // 11. "Who is the CEO of Google?" -> out_of_scope (general world knowledge), no RAG fallback
    const d11 = await postQuery(sid, 'Who is the CEO of Google?');
    assert.strictEqual(d11.isGreeting, undefined);
    assert.strictEqual(d11.intent, 'out_of_scope');
    assert.strictEqual(d11.isOutOfScope, true);
    assert.strictEqual(d11.evidence.length, 0);
    assert.ok(!/no sufficient evidence/i.test(d11.answer));

    // 12. "Haha 😂" -> casual reaction
    const d12 = await postQuery(sid, 'Haha 😂');
    assert.strictEqual(d12.isGreeting, true);
    assert.strictEqual(d12.intent, 'casual_conversation');

    // 13. Unclear gibberish "???" -> polite unclear clarification, not insufficient_evidence
    const d13 = await postQuery(sid, '???');
    assert.strictEqual(d13.intent, 'unclear');
    assert.strictEqual(d13.needsClarification, true);
    assert.strictEqual(d13.status, 'supported');
  } finally {
    defaultLlmProvider.generate = originalGenerate;
    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }
  }
});
