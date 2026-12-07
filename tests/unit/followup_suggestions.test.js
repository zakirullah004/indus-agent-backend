import test from 'node:test';
import assert from 'node:assert/strict';
import {
  generateFollowUpSuggestions,
  detectLanguage,
} from '../../src/retrieval/suggestionGenerator.js';
import app from '../../src/app.js';

test('1. Roman Urdu Fee Query Suggestions', () => {
  const suggestions = generateFollowUpSuggestions({
    query: 'BS Textile ki fees kitni hain?',
    activeProgram: 'Bachelor of Textile Design BTD',
    intent: 'fee',
    status: 'supported',
  });

  assert.ok(Array.isArray(suggestions), 'Suggestions must be an array');
  assert.ok(suggestions.length >= 2 && suggestions.length <= 4, `Expected 2-4 suggestions, got ${suggestions.length}`);

  // Must reference BTD and be in Roman Urdu
  assert.ok(
    suggestions.some((s) => s.includes('BTD') || s.includes('program')),
    'Suggestions should reference BTD or program'
  );
  assert.ok(
    suggestions.some((s) => s.includes('eligibility') || s.includes('duration') || s.includes('admission') || s.includes('scholarship')),
    'Suggestions should explore eligibility, duration, admission, or scholarship'
  );

  // Check language consistency
  for (const s of suggestions) {
    assert.equal(detectLanguage(s), 'roman_urdu', `Suggestion "${s}" should be Roman Urdu`);
  }
});

test('2. English Eligibility Query Suggestions', () => {
  const suggestions = generateFollowUpSuggestions({
    query: 'What are the eligibility criteria for BS Software Engineering?',
    activeProgram: 'BS Software Engineering BSSE',
    intent: 'eligibility',
    status: 'supported',
  });

  assert.ok(Array.isArray(suggestions));
  assert.ok(suggestions.length >= 2 && suggestions.length <= 4);

  // Must be in English and explore fee, duration, application, or documents
  assert.ok(
    suggestions.some((s) => s.includes('fee') || s.includes('duration') || s.includes('apply') || s.includes('documents')),
    'English eligibility suggestions should explore fee structure, duration, or application'
  );

  for (const s of suggestions) {
    assert.equal(detectLanguage(s), 'english', `Suggestion "${s}" should be English`);
  }
});

test('3. Admission Process Query Suggestions', () => {
  const suggestions = generateFollowUpSuggestions({
    query: 'How to apply for admission in BBA?',
    activeProgram: 'Bachelor of Business Administration BBA',
    intent: 'admission_application',
    status: 'supported',
  });

  assert.ok(Array.isArray(suggestions));
  assert.ok(suggestions.length >= 2 && suggestions.length <= 4);

  assert.ok(
    suggestions.some((s) => s.toLowerCase().includes('documents') || s.toLowerCase().includes('eligibility') || s.toLowerCase().includes('fee') || s.toLowerCase().includes('form')),
    'Suggestions should guide on required documents, eligibility, fees, or form'
  );
});

test('4. Program Overview / Catalog Query Suggestions', () => {
  const suggestions = generateFollowUpSuggestions({
    query: 'What programs are offered at Indus University?',
    intent: 'catalog',
    status: 'supported',
  });

  assert.ok(Array.isArray(suggestions));
  assert.ok(suggestions.length >= 2 && suggestions.length <= 4);

  assert.ok(
    suggestions.some((s) => s.includes('BS Software Engineering') || s.includes('BBA') || s.includes('undergraduate')),
    'Suggestions should point to representative degree programs'
  );
});

test('5. Greeting Response Suggestions (English & Roman Urdu)', () => {
  // English greeting
  const englishSuggestions = generateFollowUpSuggestions({
    query: 'hello how are you',
    isGreeting: true,
    greetingType: 'standard_greeting',
    status: 'supported',
  });

  assert.ok(englishSuggestions.length >= 2 && englishSuggestions.length <= 4);
  for (const s of englishSuggestions) {
    assert.equal(detectLanguage(s), 'english');
  }
  assert.ok(englishSuggestions.some((s) => s.toLowerCase().includes('programs') || s.toLowerCase().includes('admission')));

  // Roman Urdu greeting
  const urduSuggestions = generateFollowUpSuggestions({
    query: 'salam kaise ho aap',
    isGreeting: true,
    greetingType: 'standard_greeting',
    status: 'supported',
  });

  assert.ok(urduSuggestions.length >= 2 && urduSuggestions.length <= 4);
  for (const s of urduSuggestions) {
    assert.equal(detectLanguage(s), 'roman_urdu');
  }
  assert.ok(urduSuggestions.some((s) => s.includes('programs') || s.includes('Admission')));
});

test('6. Unsupported Answer Does NOT Assume Unsupported Facts', () => {
  const suggestions = generateFollowUpSuggestions({
    query: 'Does Indus University have a campus in London?',
    status: 'insufficient_evidence',
  });

  assert.ok(Array.isArray(suggestions));
  assert.ok(suggestions.length >= 2 && suggestions.length <= 4);

  // Must NOT mention London or fabricate a London campus inquiry
  for (const s of suggestions) {
    assert.ok(!s.toLowerCase().includes('london'), `Suggestion must not mention unsupported entity: "${s}"`);
  }

  // Must provide authentic alternatives (contact admissions, campus location, program catalog)
  assert.ok(
    suggestions.some((s) => s.toLowerCase().includes('contact') || s.toLowerCase().includes('programs') || s.toLowerCase().includes('campus')),
    'Suggestions should provide authentic institutional alternatives'
  );
});

test('7. Active Program Context Grounding', () => {
  const suggestions = generateFollowUpSuggestions({
    query: 'Iski eligibility criteria kya hai?',
    activeProgram: 'BS Computer Science BSCS',
    intent: 'eligibility',
    status: 'supported',
  });

  assert.ok(Array.isArray(suggestions));
  assert.ok(suggestions.length >= 2 && suggestions.length <= 4);

  // Must refer to BSCS or program context
  assert.ok(
    suggestions.some((s) => s.includes('BSCS') || s.includes('program')),
    'Suggestions must be grounded in active program BSCS'
  );
});

test('8. Program Switching Context Updating', () => {
  // First turn: BTD
  const suggestionsTurn1 = generateFollowUpSuggestions({
    query: 'BTD ki fee kitni hai?',
    activeProgram: 'Bachelor of Textile Design BTD',
    intent: 'fee',
    status: 'supported',
  });

  assert.ok(suggestionsTurn1.some((s) => s.includes('BTD')));

  // Second turn: User switches to BBA
  const suggestionsTurn2 = generateFollowUpSuggestions({
    query: 'What about BBA fees?',
    activeProgram: 'Bachelor of Business Administration BBA',
    intent: 'fee',
    status: 'supported',
  });

  assert.ok(suggestionsTurn2.some((s) => s.includes('BBA')));
  assert.ok(!suggestionsTurn2.some((s) => s.includes('BTD')), 'Turn 2 must NOT retain previous program BTD');
});

test('9. Topic Switching Clears Old Program Context', () => {
  const suggestions = generateFollowUpSuggestions({
    query: 'Where is the Main Campus located?',
    activeProgram: null, // Cleared by topic switch
    intent: 'location',
    status: 'supported',
  });

  assert.ok(Array.isArray(suggestions));
  assert.ok(suggestions.length >= 2 && suggestions.length <= 4);

  // Must NOT mention previous program like BSSE or BTD
  for (const s of suggestions) {
    assert.ok(!s.includes('BSSE') && !s.includes('BTD'));
  }
  assert.ok(suggestions.some((s) => s.toLowerCase().includes('campus') || s.toLowerCase().includes('contact') || s.toLowerCase().includes('programs')));
});

test('10. Duplicate Prevention and Query Repetition Discarded', () => {
  const userQuery = 'BTD ki eligibility kya hai?';
  const suggestions = generateFollowUpSuggestions({
    query: userQuery,
    activeProgram: 'Bachelor of Textile Design BTD',
    intent: 'eligibility',
    status: 'supported',
  });

  // Ensure user query itself is NOT returned as a suggestion
  for (const s of suggestions) {
    assert.notEqual(s.toLowerCase().trim(), userQuery.toLowerCase().trim(), 'User query must not be suggested back');
  }

  // Ensure all suggestions are unique
  const uniqueSet = new Set(suggestions.map((s) => s.toLowerCase().trim()));
  assert.equal(uniqueSet.size, suggestions.length, 'All returned suggestions must be unique');
});

test('11. Language Consistency Across Queries', () => {
  // Pure English query
  const english = generateFollowUpSuggestions({
    query: 'What is the tuition fee for BS Computer Science?',
    activeProgram: 'BS Computer Science BSCS',
    intent: 'fee',
    status: 'supported',
  });
  for (const s of english) {
    assert.equal(detectLanguage(s), 'english', `Expected English, got: ${s}`);
  }

  // Pure Roman Urdu query
  const romanUrdu = generateFollowUpSuggestions({
    query: 'BSCS ki fee kitni hai?',
    activeProgram: 'BS Computer Science BSCS',
    intent: 'fee',
    status: 'supported',
  });
  for (const s of romanUrdu) {
    assert.equal(detectLanguage(s), 'roman_urdu', `Expected Roman Urdu, got: ${s}`);
  }

  // Pure Urdu Script query
  const urduScript = generateFollowUpSuggestions({
    query: 'بی ایس کمپیوٹر سائنس کی فیس کیا ہے؟',
    activeProgram: 'BS Computer Science BSCS',
    intent: 'fee',
    status: 'supported',
  });
  for (const s of urduScript) {
    assert.equal(detectLanguage(s), 'urdu_script', `Expected Urdu Script, got: ${s}`);
  }
});

test('12. API Response Backward Compatibility with Suggestions Field', async () => {
  const server = app.listen(0);
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const sessionId = `test_suggestions_${Date.now()}`;

    // Test 1: Standard Grounded RAG Query
    const res1 = await fetch(`${baseUrl}/api/chat/query`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionId,
        query: 'What is the fee for BS Software Engineering?',
      }),
    });
    const data1 = await res1.json();

    assert.equal(res1.status, 200);
    assert.equal(data1.success, true);
    assert.ok(typeof data1.answer === 'string');
    assert.ok(Array.isArray(data1.suggestions), 'Response must contain suggestions array');
    assert.ok(data1.suggestions.length >= 2 && data1.suggestions.length <= 4);

    // Verify all legacy fields remain backward compatible
    assert.ok('status' in data1);
    assert.ok('confidence' in data1);
    assert.ok('isSufficientEvidence' in data1);
    assert.ok('sources' in data1);
    assert.ok('citedSources' in data1);

    // Test 2: Greeting Response Path
    const res2 = await fetch(`${baseUrl}/api/chat/query`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionId,
        query: 'hello',
      }),
    });
    const data2 = await res2.json();

    assert.equal(res2.status, 200);
    assert.equal(data2.isGreeting, true);
    assert.ok(Array.isArray(data2.suggestions));
    assert.ok(data2.suggestions.length >= 2);

    // Test 3: Guided Clarification Response Path
    const res3 = await fetch(`${baseUrl}/api/chat/query`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionId: `clarify_${Date.now()}`,
        query: 'Mujhe admission lena hai',
      }),
    });
    const data3 = await res3.json();

    assert.equal(res3.status, 200);
    assert.equal(data3.needsClarification, true);
    assert.ok(Array.isArray(data3.suggestions));
    assert.ok(data3.suggestions.includes('BS Software Engineering'));
    assert.ok(data3.suggestions.includes('BBA'));
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

