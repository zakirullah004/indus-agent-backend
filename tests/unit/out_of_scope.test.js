import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import app from '../../src/app.js';
import {
  classifyChatIntent,
  detectOutOfScope,
  extractMixedIntent,
  generateOutOfScopeAnswer,
  getNaturalOutOfScopeFallback,
  isGreetingOrSmallTalk,
  isUnclearMessage,
} from '../../src/retrieval/greetingHandler.js';
import { defaultLlmProvider } from '../../src/generation/llmProvider.js';

test('Out-of-Scope Classification Unit Checks - All 9 Intents & Categories', () => {
  // Out-of-scope categories
  const oosInputs = [
    { q: 'Chor yar weather bata Karachi ka.', cat: 'weather' },
    { q: 'Chor yar yeh bata aj ka weather kya ha Karachi ka', cat: 'weather' },
    { q: "What's the weather today?", cat: 'weather' },
    { q: "Who won yesterday's cricket match?", cat: 'sports' },
    { q: 'Tell me the latest news.', cat: 'news' },
    { q: 'Who is the president?', cat: 'politics' },
    { q: 'Recommend a movie.', cat: 'entertainment' },
    { q: 'Who is the CEO of Google?', cat: 'general_knowledge' },
    { q: 'Tell me a funny joke', cat: 'general_tasks' },
  ];

  for (const tc of oosInputs) {
    const oos = detectOutOfScope(tc.q);
    assert.ok(oos, `"${tc.q}" must be detected as out_of_scope`);
    assert.strictEqual(oos.category, tc.cat, `Category mismatch for "${tc.q}"`);
    assert.strictEqual(classifyChatIntent(tc.q).intent, 'out_of_scope');

    const fallback = getNaturalOutOfScopeFallback(oos.category, tc.q);
    assert.ok(
      !/no sufficient evidence|tasdeeq shuda maloomat/i.test(fallback),
      `Out-of-scope fallback must never use RAG fallback for "${tc.q}"`
    );
  }

  // Casual & Greetings MUST NOT be marked out-of-scope
  assert.strictEqual(detectOutOfScope('Ha janab.'), null);
  assert.strictEqual(classifyChatIntent('Ha janab.').intent, 'casual_conversation');
  assert.strictEqual(isGreetingOrSmallTalk('Ha janab.')?.type, 'casual_address_ack');

  assert.strictEqual(detectOutOfScope('Bhai kaise ho?'), null);
  assert.strictEqual(classifyChatIntent('Bhai kaise ho?').intent, 'casual_conversation');

  assert.strictEqual(detectOutOfScope('Thank you.'), null);
  assert.strictEqual(classifyChatIntent('Thank you.').intent, 'gratitude');

  assert.strictEqual(classifyChatIntent('Bye').intent, 'farewell');
  assert.strictEqual(classifyChatIntent('Salam').intent, 'greeting');

  // Ambiguous & gibberish -> unclear (when no prior history)
  assert.strictEqual(isUnclearMessage('???', []), true);
  assert.strictEqual(classifyChatIntent('???', []).intent, 'unclear');
  assert.strictEqual(isUnclearMessage('what?', []), true);
  assert.strictEqual(classifyChatIntent('what?', []).intent, 'unclear');
  // With history, elliptical "what?" does not swallow follow-up blindly
  assert.strictEqual(isUnclearMessage('it?', [{ role: 'user', content: 'BSCS fee?' }]), false);

  // University queries MUST NEVER be marked out-of-scope (including negative university tests)
  const universityQueries = [
    'Indus University ki admission requirements kya hain?',
    'Indus University mein BSCS ki fees kitni hai?',
    'Does Indus offer MBBS?',
    'Does Indus University have a London campus?',
    'How can I apply for the Elon Musk Mars Exploration Scholarship at Indus University?',
    'Who is the Vice Chancellor of Indus University?',
  ];
  for (const uq of universityQueries) {
    assert.strictEqual(detectOutOfScope(uq), null, `University query must NOT be out_of_scope: "${uq}"`);
    assert.strictEqual(classifyChatIntent(uq).intent, 'university_information');
  }
});

test('Mixed-Intent Detection for Conversational + Out-of-Scope & Out-of-Scope + University', () => {
  const m1 = extractMixedIntent('Bhai kaise ho aur Indus ki fees kya hai?');
  assert.ok(m1);
  assert.strictEqual(m1.subtype, 'conversational_plus_university');
  assert.strictEqual(m1.universityQuery, 'Indus ki fees kya hai?');

  const m2 = extractMixedIntent('Bhai kaise ho, aur Karachi ka weather kaisa hai?');
  assert.ok(m2);
  assert.strictEqual(m2.subtype, 'conversational_plus_out_of_scope');
  assert.strictEqual(m2.outOfScopeMatch.category, 'weather');

  const m3 = extractMixedIntent('Karachi weather aur Indus campus location batao.');
  assert.ok(m3);
  assert.strictEqual(m3.subtype, 'out_of_scope_plus_university');
  assert.strictEqual(m3.outOfScopeMatch.category, 'weather');
  assert.strictEqual(m3.universityQuery, 'Indus campus location batao.');

  // Must NOT false-split compound university queries
  assert.strictEqual(extractMixedIntent('Does Indus University offer BS Computer Science and Aeronautical Engineering?'), null);
  assert.strictEqual(extractMixedIntent('Where is the campus located and what facilities are available?'), null);
});

test('Out-of-Scope Answer Language Matching & Offline Resilience', async () => {
  const failingProvider = {
    generate: async () => {
      throw new Error('Offline test');
    },
  };

  const ruRes = await generateOutOfScopeAnswer({
    query: 'Chor yar weather bata Karachi ka.',
    category: 'weather',
    options: { llmProvider: failingProvider },
  });
  assert.ok(/weather/i.test(ruRes.answer));
  assert.ok(/Indus University/i.test(ruRes.answer));
  assert.ok(!/no sufficient evidence/i.test(ruRes.answer));

  const enRes = await generateOutOfScopeAnswer({
    query: 'Recommend a movie.',
    category: 'entertainment',
    options: { llmProvider: failingProvider },
  });
  assert.ok(/Indus University/i.test(enRes.answer));
  assert.ok(!/no sufficient evidence/i.test(enRes.answer));
});

test('End-to-End HTTP /api/chat/query Required 12 Out-of-Scope, Casual, Mixed & RAG Regression Queries', async () => {
  let server;
  let baseUrl;
  const originalGenerate = defaultLlmProvider.generate.bind(defaultLlmProvider);

  try {
    defaultLlmProvider.generate = async (params) => {
      const sys = (params.systemPrompt || '').toLowerCase();
      const prompt = (params.userPrompt || '').toLowerCase();
      const qSectionMatch = prompt.match(/(?:final\s+user\s+question|user\s+question|current\s+question|question)\s*:\s*([^\n]+)/i);
      const ragTarget = qSectionMatch ? qSectionMatch[1].trim() : prompt;

      if (sys.includes('outside your scope')) {
        if (prompt.includes('weather')) {
          const isRu = /\b(?:yar|chor|karachi|kya|bata|kaisa|aj)\b/i.test(prompt);
          return {
            text: isRu
              ? 'Haha bhai, weather ki information mere paas available nahi hai 😅 Main Indus University ka Virtual Assistant hoon, is liye main university ke programs, admissions, fees aur campus facilities mein aapki help kar sakta hoon.'
              : "Sorry! I don't provide weather forecasts. I'm the Indus University Virtual Assistant, so I can help with admissions, programs, fees, or campus information.",
            model: 'mock-oos-llm',
            durationMs: 10,
          };
        }
        if (prompt.includes('cricket')) {
          return {
            text: 'Sorry! Main cricket scores ya match updates provide nahi karta. I can help you with Indus University related information.',
            model: 'mock-oos-llm',
            durationMs: 10,
          };
        }
        if (prompt.includes('news')) {
          return {
            text: "Sorry! I don't cover news or current affairs. Please ask me about Indus University programs, admissions, fees, or campus facilities.",
            model: 'mock-oos-llm',
            durationMs: 10,
          };
        }
        if (prompt.includes('president')) {
          return {
            text: "Sorry! I don't answer politics or government leader questions. I can assist with Indus University information.",
            model: 'mock-oos-llm',
            durationMs: 10,
          };
        }
        if (prompt.includes('movie')) {
          return {
            text: "Sorry! I can't recommend movies, as I specialize in Indus University admissions, programs, fees, and campus info.",
            model: 'mock-oos-llm',
            durationMs: 10,
          };
        }
      }

      if (sys.includes('polite, helpful ai assistant')) {
        if (prompt.includes('janab')) {
          return {
            text: 'Boliye janab 😄 Kya maloomat chahiye? Indus University ke admissions, programs, fees ya campus ke baare mein pooch sakte hain.',
            model: 'mock-greeting-llm',
            durationMs: 8,
          };
        }
        if (prompt.includes('kaise ho')) {
          return {
            text: 'Main theek hoon, shukriya! Batayein main Indus University ke baare mein aap ki kya madad kar sakta hoon?',
            model: 'mock-greeting-llm',
            durationMs: 8,
          };
        }
        if (prompt.includes('thank you')) {
          return {
            text: "You're welcome! Let me know if you need any more help.",
            model: 'mock-greeting-llm',
            durationMs: 8,
          };
        }
      }

      if (ragTarget.includes('fee')) {
        return {
          text: 'Indus University tuition fees start from PKR 4,500 to PKR 8,500 per credit hour depending on the degree program [Source 1].',
          model: 'mock-rag-llm',
          durationMs: 15,
        };
      }

      if (ragTarget.includes('campus') || ragTarget.includes('location')) {
        return {
          text: 'The Main Campus of Indus University is located at ST-2D, Block-17, Gulshan-e-Iqbal, adjacent to National Stadium, Karachi [Source 1].',
          model: 'mock-rag-llm',
          durationMs: 15,
        };
      }

      return {
        text: 'Official Indus University information is provided in the cited records [Source 1].',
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

    const sid = `test-oos-http-${Date.now()}`;

    // 1. "Chor yar weather bata Karachi ka."
    const q1 = await postQuery(sid, 'Chor yar weather bata Karachi ka.');
    assert.strictEqual(q1.intent, 'out_of_scope');
    assert.strictEqual(q1.isOutOfScope, true);
    assert.strictEqual(q1.evidence.length, 0);
    assert.ok(!/no sufficient evidence|tasdeeq shuda maloomat/i.test(q1.answer));

    // 2. "What's the weather today?"
    const q2 = await postQuery(sid, "What's the weather today?");
    assert.strictEqual(q2.intent, 'out_of_scope');
    assert.strictEqual(q2.evidence.length, 0);
    assert.ok(!/no sufficient evidence/i.test(q2.answer));

    // 3. "Who won yesterday's cricket match?"
    const q3 = await postQuery(sid, "Who won yesterday's cricket match?");
    assert.strictEqual(q3.intent, 'out_of_scope');
    assert.strictEqual(q3.outOfScopeCategory, 'sports');
    assert.strictEqual(q3.evidence.length, 0);

    // 4. "Tell me the latest news."
    const q4 = await postQuery(sid, 'Tell me the latest news.');
    assert.strictEqual(q4.intent, 'out_of_scope');
    assert.strictEqual(q4.outOfScopeCategory, 'news');
    assert.strictEqual(q4.evidence.length, 0);

    // 5. "Who is the president?"
    const q5 = await postQuery(sid, 'Who is the president?');
    assert.strictEqual(q5.intent, 'out_of_scope');
    assert.strictEqual(q5.outOfScopeCategory, 'politics');
    assert.strictEqual(q5.evidence.length, 0);

    // 6. "Recommend a movie."
    const q6 = await postQuery(sid, 'Recommend a movie.');
    assert.strictEqual(q6.intent, 'out_of_scope');
    assert.strictEqual(q6.outOfScopeCategory, 'entertainment');
    assert.strictEqual(q6.evidence.length, 0);

    // 7. "Ha janab."
    const q7 = await postQuery(sid, 'Ha janab.');
    assert.strictEqual(q7.intent, 'casual_conversation');
    assert.strictEqual(q7.isGreeting, true);
    assert.strictEqual(q7.isOutOfScope, undefined);
    assert.strictEqual(q7.evidence.length, 0);

    // 8. "Bhai kaise ho?"
    const q8 = await postQuery(sid, 'Bhai kaise ho?');
    assert.strictEqual(q8.intent, 'casual_conversation');
    assert.strictEqual(q8.isGreeting, true);

    // 9. "Thank you."
    const q9 = await postQuery(sid, 'Thank you.');
    assert.strictEqual(q9.intent, 'gratitude');
    assert.strictEqual(q9.isGreeting, true);

    // 10. "Indus University ki admission requirements kya hain?" -> University guided/RAG flow, NOT out-of-scope
    const q10 = await postQuery(sid, 'Indus University ki admission requirements kya hain?');
    assert.strictEqual(q10.isOutOfScope, undefined);
    assert.strictEqual(q10.intent, 'university_information');
    assert.strictEqual(q10.status, 'supported');

    // 11. "Bhai kaise ho aur Indus ki fees kya hai?" -> mixed_intent (casual + RAG fee)
    const q11 = await postQuery(sid, 'Bhai kaise ho aur Indus ki fees kya hai?');
    assert.strictEqual(q11.intent, 'mixed_intent');
    assert.strictEqual(q11.status, 'supported');
    assert.ok(q11.evidence.length > 0, 'University fee part must still retrieve ChromaDB evidence');
    assert.ok(q11.answer.includes('Main theek hoon'), `Expected greeting lead-in, got: ${q11.answer}`);

    // 12. "Karachi weather aur Indus campus location batao." -> mixed_intent (weather scope note + RAG location)
    const q12 = await postQuery(sid, 'Karachi weather aur Indus campus location batao.');
    assert.strictEqual(q12.intent, 'mixed_intent');
    assert.strictEqual(q12.status, 'supported');
    assert.ok(q12.evidence.length > 0, 'Indus campus location part must retrieve official campus evidence');
    assert.ok(/weather/i.test(q12.answer), `Expected weather out-of-scope note, got: ${q12.answer}`);
    assert.ok(/gulshan/i.test(q12.answer), `Expected grounded Gulshan campus location, got: ${q12.answer}`);

    // Bonus Case 5: "Bhai kaise ho, aur Karachi ka weather kaisa hai?" -> mixed_intent without RAG
    const qCase5 = await postQuery(sid, 'Bhai kaise ho, aur Karachi ka weather kaisa hai?');
    assert.strictEqual(qCase5.intent, 'mixed_intent');
    assert.strictEqual(qCase5.isOutOfScope, true);
    assert.strictEqual(qCase5.evidence.length, 0, 'Must NOT send weather to RAG');
    assert.ok(qCase5.answer.includes('Main theek hoon'), `Expected greeting response, got: ${qCase5.answer}`);
    assert.ok(/weather/i.test(qCase5.answer));
  } finally {
    defaultLlmProvider.generate = originalGenerate;
    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }
  }
});
