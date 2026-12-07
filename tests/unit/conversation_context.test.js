/**
 * Task 8.7.17 — Conversational Context & Guided Admission Assistance Tests
 *
 * Verifies:
 * 1. Session context retains last 4 turns (user message + assistant response).
 * 2. Turns beyond the last 4 are excluded.
 * 3. Follow-up question correctly references previous program ("Iska criteria kya hai?" after "BS Software Engineering").
 * 4. Two independent sessions maintain isolated contexts without cross-contamination.
 * 5. Guided admission flow correctly asks clarification when program is missing.
 * 6. Admission-related queries retrieve grounded official information.
 * 7. Unavailable admission information triggers polite abstention.
 * 8. Existing tests pass without regressions.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  pruneTurns,
  SessionManager,
  defaultSessionManager,
  MAX_TURNS,
  MAX_MESSAGES,
} from '../../src/retrieval/sessionManager.js';
import {
  contextualizeQuery,
  extractProgramFromText,
  isGeneralAdmissionInquiryWithoutProgram,
  generateAdmissionClarificationMessage,
  isFollowUpQuery,
  isTopicSwitch,
} from '../../src/retrieval/context.js';
import { retrieveRelevantContext } from '../../src/retrieval/index.js';
import { generateAnswer, SAFE_ABSTENTION_MESSAGE } from '../../src/generation/index.js';
import app from '../../src/app.js';

test('Task 8.7.17 - Test 1: Session context retains last 4 turns', () => {
  const manager = new SessionManager({ maxTurns: 4 });
  const sessionId = 'test_session_turn_retention';

  // Add 4 consecutive turns (4 user + 4 assistant = 8 messages)
  manager.addTurn(sessionId, 'Turn 1 User: BS Software Engineering fee?', 'Turn 1 Assistant: PKR 8,500 per credit hour.');
  manager.addTurn(sessionId, 'Turn 2 User: Total credit hours?', 'Turn 2 Assistant: 140 credit hours.');
  manager.addTurn(sessionId, 'Turn 3 User: Semester registration fee?', 'Turn 3 Assistant: PKR 9,500 per semester.');
  manager.addTurn(sessionId, 'Turn 4 User: Degree fee?', 'Turn 4 Assistant: PKR 25,000.');

  const history = manager.getHistory(sessionId);
  assert.strictEqual(history.length, 8, 'Session must retain exactly 8 messages for 4 turns');

  // Verify first turn is preserved
  assert.strictEqual(history[0].role, 'user');
  assert.ok(history[0].content.includes('Turn 1 User'));
  assert.strictEqual(history[1].role, 'assistant');
  assert.ok(history[1].content.includes('Turn 1 Assistant'));

  // Verify fourth turn is preserved
  assert.strictEqual(history[6].role, 'user');
  assert.ok(history[6].content.includes('Turn 4 User'));
  assert.strictEqual(history[7].role, 'assistant');
  assert.ok(history[7].content.includes('Turn 4 Assistant'));
});

test('Task 8.7.17 - Test 2: Turns beyond the last 4 are excluded', () => {
  const manager = new SessionManager({ maxTurns: 4 });
  const sessionId = 'test_session_windowing';

  // Add 6 turns (12 messages total)
  for (let i = 1; i <= 6; i++) {
    manager.addTurn(sessionId, `Turn ${i} Question`, `Turn ${i} Answer`);
  }

  const history = manager.getHistory(sessionId);

  // Must retain exactly the last 4 turns (8 messages)
  assert.strictEqual(history.length, 8, 'Session history must strictly cap at 8 messages');

  // Turns 1 and 2 must be excluded
  const fullContent = history.map((m) => m.content).join(' ');
  assert.ok(!fullContent.includes('Turn 1 Question'), 'Turn 1 must be excluded from context');
  assert.ok(!fullContent.includes('Turn 2 Question'), 'Turn 2 must be excluded from context');

  // Turns 3, 4, 5, and 6 must be retained
  assert.ok(fullContent.includes('Turn 3 Question'), 'Turn 3 must be retained in context');
  assert.ok(fullContent.includes('Turn 4 Question'), 'Turn 4 must be retained in context');
  assert.ok(fullContent.includes('Turn 5 Question'), 'Turn 5 must be retained in context');
  assert.ok(fullContent.includes('Turn 6 Question'), 'Turn 6 must be retained in context');

  // Pure function pruneTurns test
  const rawList = [
    { role: 'user', content: 'M1' },
    { role: 'assistant', content: 'M2' },
    { role: 'user', content: 'M3' },
    { role: 'assistant', content: 'M4' },
    { role: 'user', content: 'M5' },
    { role: 'assistant', content: 'M6' },
    { role: 'user', content: 'M7' },
    { role: 'assistant', content: 'M8' },
    { role: 'user', content: 'M9' },
    { role: 'assistant', content: 'M10' },
  ];
  const pruned = pruneTurns(rawList, 4);
  assert.strictEqual(pruned.length, 8);
  assert.strictEqual(pruned[0].content, 'M3');
  assert.strictEqual(pruned[7].content, 'M10');
});

test('Task 8.7.17 - Test 3: Follow-up question correctly references previous program ("Iska criteria kya hai?" after "BS Software Engineering")', async () => {
  const history = [
    { role: 'user', content: 'BS Software Engineering ki fee kitni hai?' },
    { role: 'assistant', content: 'BS Software Engineering ki tuition fee PKR 8,500 per credit hour hai.' },
  ];

  // 1. Follow-up: "Iska criteria kya hai?"
  const criteriaResult = contextualizeQuery('Iska criteria kya hai?', history);
  assert.strictEqual(criteriaResult.isFollowUp, true);
  assert.strictEqual(criteriaResult.activeProgram, 'BS Software Engineering BSSE');
  assert.ok(
    criteriaResult.contextualizedQuery.includes('General Admissions Criteria') ||
    criteriaResult.contextualizedQuery.includes('criteria')
  );
  assert.ok(criteriaResult.contextualizedQuery.includes('BS Software Engineering BSSE'));

  // 2. Follow-up: "Iski fee kitni hai?"
  const feeResult = contextualizeQuery('Iski fee kitni hai?', history);
  assert.strictEqual(feeResult.isFollowUp, true);
  assert.strictEqual(feeResult.activeProgram, 'BS Software Engineering BSSE');
  assert.ok(feeResult.contextualizedQuery.includes('Fee structure'));

  // 3. Follow-up: "Aur scholarship?"
  const scholarshipResult = contextualizeQuery('Aur scholarship?', history);
  assert.strictEqual(scholarshipResult.isFollowUp, true);
  assert.strictEqual(scholarshipResult.activeProgram, 'BS Software Engineering BSSE');
  assert.ok(scholarshipResult.contextualizedQuery.includes('Fee Structure & Scholarship Policy'));

  // 4. Follow-up: "Apply kaise karun?"
  const applyResult = contextualizeQuery('Apply kaise karun?', history);
  assert.strictEqual(applyResult.isFollowUp, true);
  assert.strictEqual(applyResult.activeProgram, 'BS Software Engineering BSSE');
  assert.ok(applyResult.contextualizedQuery.includes('Admission procedure'));

  // 5. Follow-up: "Iske liye minimum marks kitne hain?"
  const marksResult = contextualizeQuery('Iske liye minimum marks kitne hain?', history);
  assert.strictEqual(marksResult.isFollowUp, true);
  assert.strictEqual(marksResult.activeProgram, 'BS Software Engineering BSSE');
  assert.ok(marksResult.contextualizedQuery.includes('minimum marks'));

  // Live retrieval check with contextualized query
  const ragResult = await retrieveRelevantContext(criteriaResult.contextualizedQuery, { topK: 3 });
  assert.strictEqual(ragResult.isSufficientEvidence, true);
  assert.strictEqual(ragResult.status, 'supported');
  const hasCriteriaChunk = ragResult.results.some(
    (c) => c.id.startsWith('criteria-php') || (c.text && c.text.includes('50%'))
  );
  assert.ok(hasCriteriaChunk, 'Retrieval must include official admission criteria chunk with 50% requirement');
});

test('Task 8.7.17 - Test 4: Two independent sessions maintain isolated contexts without cross-contamination', () => {
  const manager = new SessionManager();
  const sessionUserA = 'session_student_A';
  const sessionUserB = 'session_student_B';

  // Session A discusses BS Software Engineering
  manager.addTurn(
    sessionUserA,
    'BS Software Engineering ki fee kitni hai?',
    'BS Software Engineering ki fee PKR 8,500 per credit hour hai.'
  );

  // Session B discusses BBA
  manager.addTurn(
    sessionUserB,
    'BBA ki fee kitni hai?',
    'Bachelor of Business Administration (BBA) ki fee PKR 7,408 per credit hour hai.'
  );

  // Query Session A with elliptical follow-up
  const historyA = manager.getHistory(sessionUserA);
  const contextA = contextualizeQuery('Iska criteria kya hai?', historyA);

  assert.strictEqual(contextA.activeProgram, 'BS Software Engineering BSSE');
  assert.ok(!contextA.contextualizedQuery.includes('BBA'), 'Session A must NOT leak BBA context');
  assert.ok(contextA.contextualizedQuery.includes('BS Software Engineering BSSE'));

  // Query Session B with elliptical follow-up
  const historyB = manager.getHistory(sessionUserB);
  const contextB = contextualizeQuery('Iska criteria kya hai?', historyB);

  assert.strictEqual(contextB.activeProgram, 'Bachelor of Business Administration BBA');
  assert.ok(!contextB.contextualizedQuery.includes('BSSE'), 'Session B must NOT leak BSSE context');
  assert.ok(!contextB.contextualizedQuery.includes('Software Engineering'), 'Session B must NOT leak Software Engineering');
  assert.ok(contextB.contextualizedQuery.includes('Bachelor of Business Administration BBA'));
});

test('Task 8.7.17 - Test 5: Guided admission flow correctly asks clarification when program is missing', () => {
  // Queries missing a program with no active history
  const query1 = 'Mujhe admission lena hai.';
  const query2 = 'I want to take admission.';
  const query3 = 'Admission lena chahta hoon.';

  assert.strictEqual(isGeneralAdmissionInquiryWithoutProgram(query1, []), true);
  assert.strictEqual(isGeneralAdmissionInquiryWithoutProgram(query2, []), true);
  assert.strictEqual(isGeneralAdmissionInquiryWithoutProgram(query3, []), true);

  // Query specifying a program must NOT ask for program clarification
  assert.strictEqual(isGeneralAdmissionInquiryWithoutProgram('BS Software Engineering mein admission lena hai', []), false);

  // Query asking about campus location or contacts must NOT trigger admission clarification
  assert.strictEqual(isGeneralAdmissionInquiryWithoutProgram('Where is the campus located?', []), false);
  assert.strictEqual(isGeneralAdmissionInquiryWithoutProgram('What is the phone number for admissions?', []), false);

  // Clarification message verification
  const romanUrduClarification = generateAdmissionClarificationMessage('Mujhe admission lena hai.');
  assert.ok(romanUrduClarification.includes('kis program mein admission lena chahte hain'));

  const englishClarification = generateAdmissionClarificationMessage('I want to take admission.');
  assert.ok(englishClarification.includes('Which program at Indus University are you interested in applying for?'));

  // Multi-step follow-up resolution:
  // Turn 1 Assistant asks for program clarification
  const historyAfterTurn1 = [
    { role: 'user', content: 'Mujhe admission lena hai.' },
    { role: 'assistant', content: romanUrduClarification },
  ];

  // Turn 2 User specifies: "BS Software Engineering"
  const turn2Context = contextualizeQuery('BS Software Engineering', historyAfterTurn1);
  assert.strictEqual(turn2Context.activeProgram, 'BS Software Engineering BSSE');
  assert.strictEqual(turn2Context.isFollowUp, true);
  assert.ok(turn2Context.contextualizedQuery.includes('admission criteria'));
  assert.ok(turn2Context.contextualizedQuery.includes('BS Software Engineering BSSE'));
});

test('Task 8.7.17 - Test 6: Admission-related queries retrieve grounded official information', async () => {
  const query = 'BS Software Engineering admission criteria eligibility minimum marks';
  const ragResult = await retrieveRelevantContext(query, { topK: 3 });

  assert.strictEqual(ragResult.isSufficientEvidence, true);
  assert.strictEqual(ragResult.status, 'supported');
  assert.ok(ragResult.results.length > 0);

  // Verify official criteria content from criteria.php
  const criteriaChunk = ragResult.results.find((c) => c.id.startsWith('criteria-php'));
  assert.ok(criteriaChunk, 'Must retrieve official criteria.php chunk');
  assert.ok(criteriaChunk.text.includes('50%'), 'Must state official 50% eligibility requirement');
  assert.ok(
    criteriaChunk.text.includes('HSSC') || criteriaChunk.text.includes('Pre-Engineering'),
    'Must state official academic qualification'
  );
});

test('Task 8.7.17 - Test 7: Unavailable admission information triggers polite abstention', async () => {
  const nonexistentProgramQuery = 'What is the admission criteria for PhD in Quantum Computing?';
  const ragResult = await retrieveRelevantContext(nonexistentProgramQuery, { topK: 3 });

  // Retrieval safety boundary check
  assert.strictEqual(ragResult.isSufficientEvidence, false);
  assert.strictEqual(ragResult.status, 'insufficient_evidence');

  // Generation safety check
  const answerResult = await generateAnswer({
    query: nonexistentProgramQuery,
    retrievalResult: ragResult,
  });

  assert.strictEqual(answerResult.status, 'insufficient_evidence');
  assert.strictEqual(answerResult.isSufficientEvidence, false);
  assert.strictEqual(answerResult.answer, SAFE_ABSTENTION_MESSAGE);
});

test('Task 8.7.17 - Test 8: End-to-end API integration with multi-turn session context and guided flow', async () => {
  // Spin up local server for API testing
  const server = app.listen(0);
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const sessionId = `live_e2e_${Date.now()}`;

    // Step 1: User asks broad admission query
    const res1 = await fetch(`${baseUrl}/api/chat/query`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionId,
        query: 'Mujhe admission lena hai.',
      }),
    });
    const data1 = await res1.json();

    assert.strictEqual(res1.status, 200);
    assert.strictEqual(data1.success, true);
    assert.strictEqual(data1.needsClarification, true);
    assert.ok(data1.answer.includes('kis program'));
    assert.strictEqual(data1.sessionId, sessionId);

    // Step 2: User responds with specific program
    const res2 = await fetch(`${baseUrl}/api/chat/query`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionId,
        query: 'BS Software Engineering',
      }),
    });
    const data2 = await res2.json();

    assert.strictEqual(res2.status, 200);
    assert.strictEqual(data2.success, true);
    assert.strictEqual(data2.activeProgram, 'BS Software Engineering BSSE');
    assert.ok(data2.contextualizedQuery.includes('admission criteria'));

    // Step 3: Session reset test
    const resetRes = await fetch(`${baseUrl}/api/chat/session/reset`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId }),
    });
    const resetData = await resetRes.json();
    assert.strictEqual(resetRes.status, 200);
    assert.strictEqual(resetData.success, true);
  } finally {
    server.close();
  }
});
