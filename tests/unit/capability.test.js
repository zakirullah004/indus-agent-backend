import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import app from '../../src/app.js';
import {
  isCapabilityQuery,
  generateCapabilityAnswer,
  getDeterministicCapabilityAnswer,
  isPoliteFactualInquiry,
} from '../../src/retrieval/capabilityHandler.js';
import { defaultSessionManager } from '../../src/retrieval/context.js';

test('Capability Intent Detection - Core English Questions', () => {
  // 1. Process application directly (unsupported -> false)
  const q1 = isCapabilityQuery('Can you process my application form directly?');
  assert.ok(q1, 'Should detect "Can you process my application form directly?"');
  assert.strictEqual(q1.type, 'submit_process_application');
  assert.strictEqual(q1.supported, false);

  // 2. Submit application (unsupported -> false)
  const q2 = isCapabilityQuery('Can you submit my application?');
  assert.ok(q2, 'Should detect "Can you submit my application?"');
  assert.strictEqual(q2.type, 'submit_process_application');
  assert.strictEqual(q2.supported, false);

  // 3. Help me apply (supported -> true)
  const q3 = isCapabilityQuery('Can you help me apply?');
  assert.ok(q3, 'Should detect "Can you help me apply?"');
  assert.strictEqual(q3.type, 'guide_admission');
  assert.strictEqual(q3.supported, true);

  // 4. Check eligibility (supported -> true)
  const q4 = isCapabilityQuery('Can you check my eligibility?');
  assert.ok(q4, 'Should detect "Can you check my eligibility?"');
  assert.strictEqual(q4.type, 'check_eligibility');
  assert.strictEqual(q4.supported, true);

  // 5. Calculate total fee (supported -> true)
  const q5 = isCapabilityQuery('Can you calculate my total fee?');
  assert.ok(q5, 'Should detect "Can you calculate my total fee?"');
  assert.strictEqual(q5.type, 'calculate_fee');
  assert.strictEqual(q5.supported, true);

  // 6. Check admission requirements (supported -> true)
  const q6 = isCapabilityQuery('Can you check admission requirements?');
  assert.ok(q6, 'Should detect "Can you check admission requirements?"');
  assert.strictEqual(q6.type, 'check_eligibility');
  assert.strictEqual(q6.supported, true);

  // 7. Book admission test or appointment (unsupported -> false)
  const q7 = isCapabilityQuery('Can you book an admission test or in-person appointment?');
  assert.ok(q7, 'Should detect "Can you book an admission test or in-person appointment?"');
  assert.strictEqual(q7.type, 'book_appointment_test');
  assert.strictEqual(q7.supported, false);

  // 8. Call or contact the university (unsupported -> false)
  const q8 = isCapabilityQuery('Can you call or contact the university for me?');
  assert.ok(q8, 'Should detect "Can you call or contact the university for me?"');
  assert.strictEqual(q8.type, 'contact_university');
  assert.strictEqual(q8.supported, false);

  // 9. Guide me through admissions (supported -> true)
  const q9 = isCapabilityQuery('Can you guide me through admissions?');
  assert.ok(q9, 'Should detect "Can you guide me through admissions?"');
  assert.strictEqual(q9.type, 'guide_admission');
  assert.strictEqual(q9.supported, true);
});

test('Capability Intent Detection - Roman Urdu Inquiries', () => {
  // 1. Submit application (Roman Urdu)
  const u1 = isCapabilityQuery('Kya aap meri application submit kar sakte hain?');
  assert.ok(u1, 'Should detect "Kya aap meri application submit kar sakte hain?"');
  assert.strictEqual(u1.type, 'submit_process_application');
  assert.strictEqual(u1.supported, false);
  assert.strictEqual(u1.isRomanUrdu, true);

  // 2. Calculate fee (Roman Urdu)
  const u2 = isCapabilityQuery('Kya aap meri fee calculate kar sakte hain?');
  assert.ok(u2, 'Should detect "Kya aap meri fee calculate kar sakte hain?"');
  assert.strictEqual(u2.type, 'calculate_fee');
  assert.strictEqual(u2.supported, true);
  assert.strictEqual(u2.isRomanUrdu, true);

  // 3. Check eligibility (Roman Urdu)
  const u3 = isCapabilityQuery('Kya aap meri eligibility check kar sakte hain?');
  assert.ok(u3, 'Should detect "Kya aap meri eligibility check kar sakte hain?"');
  assert.strictEqual(u3.type, 'check_eligibility');
  assert.strictEqual(u3.supported, true);
  assert.strictEqual(u3.isRomanUrdu, true);

  // 4. Book admission test (Roman Urdu)
  const u4 = isCapabilityQuery('Kya aap admission test book kar sakte hain?');
  assert.ok(u4, 'Should detect "Kya aap admission test book kar sakte hain?"');
  assert.strictEqual(u4.type, 'book_appointment_test');
  assert.strictEqual(u4.supported, false);
  assert.strictEqual(u4.isRomanUrdu, true);

  // 5. Call university (Roman Urdu)
  const u5 = isCapabilityQuery('Kya aap mere liye university call kar sakte hain?');
  assert.ok(u5, 'Should detect "Kya aap mere liye university call kar sakte hain?"');
  assert.strictEqual(u5.type, 'contact_university');
  assert.strictEqual(u5.supported, false);
  assert.strictEqual(u5.isRomanUrdu, true);
});

test('Direct Yes/No Response Behavior & Non-Hallucination', () => {
  // Unsupported capabilities must open with "No"
  const noSubmit = getDeterministicCapabilityAnswer({
    type: 'submit_process_application',
    supported: false,
    activeProgram: null,
    isRomanUrdu: false,
  });
  assert.match(noSubmit, /^No,\s/i, 'Process application response must begin with "No,"');
  assert.match(noSubmit, /portal/i, 'Must guide user to official portal');

  const noBook = getDeterministicCapabilityAnswer({
    type: 'book_appointment_test',
    supported: false,
    activeProgram: null,
    isRomanUrdu: false,
  });
  assert.match(noBook, /^No,\s/i, 'Book appointment response must begin with "No,"');
  assert.match(noBook, /phone|email|contact/i, 'Must offer official contact information');

  const noCall = getDeterministicCapabilityAnswer({
    type: 'contact_university',
    supported: false,
    activeProgram: null,
    isRomanUrdu: false,
  });
  assert.match(noCall, /^No,\s/i, 'Call university response must begin with "No,"');

  // Supported capabilities must open with "Yes"
  const yesEligibility = getDeterministicCapabilityAnswer({
    type: 'check_eligibility',
    supported: true,
    activeProgram: null,
    isRomanUrdu: false,
  });
  assert.match(yesEligibility, /^Yes!\s/i, 'Check eligibility response must begin with "Yes!"');
  assert.match(yesEligibility, /percentage|marks|qualification/i, 'Must prompt for qualification and marks');

  const yesFee = getDeterministicCapabilityAnswer({
    type: 'calculate_fee',
    supported: true,
    activeProgram: null,
    isRomanUrdu: false,
  });
  assert.match(yesFee, /^Yes!\s/i, 'Calculate fee response must begin with "Yes!"');
  assert.match(yesFee, /shift|program/i, 'Must prompt for program or shift');

  // Roman Urdu opening assertions
  const urduSubmit = getDeterministicCapabilityAnswer({
    type: 'submit_process_application',
    supported: false,
    activeProgram: null,
    isRomanUrdu: true,
  });
  assert.match(urduSubmit, /^No,\s/i, 'Roman Urdu unsupported response must begin with "No,"');

  const urduFee = getDeterministicCapabilityAnswer({
    type: 'calculate_fee',
    supported: true,
    activeProgram: null,
    isRomanUrdu: true,
  });
  assert.match(urduFee, /^Yes!\s/i, 'Roman Urdu supported response must begin with "Yes!"');
});

test('Preserve Conversational Context Across Multi-Turn Dialogue', () => {
  const historyWithProgram = [
    { role: 'user', content: 'Tell me about BS Software Engineering' },
    { role: 'assistant', content: 'BS Software Engineering is a 4-year degree program at Indus University.' },
  ];

  // 1. Follow-up: "Can you check if I am eligible?"
  const checkMatch = isCapabilityQuery('Can you check if I am eligible?', historyWithProgram);
  assert.ok(checkMatch);
  assert.strictEqual(checkMatch.type, 'check_eligibility');
  assert.ok(
    checkMatch.activeProgram.includes('BS Software Engineering'),
    'Active program should contain BS Software Engineering'
  );

  const answerEligibility = getDeterministicCapabilityAnswer({
    type: checkMatch.type,
    supported: checkMatch.supported,
    activeProgram: checkMatch.activeProgram,
    isRomanUrdu: false,
  });
  assert.match(answerEligibility, /^Yes!\s/i);
  assert.ok(
    answerEligibility.includes('BS Software Engineering'),
    'Response should mention active program BS Software Engineering'
  );

  // 2. Follow-up: "Can you calculate my fee?"
  const feeMatch = isCapabilityQuery('Can you calculate my fee?', historyWithProgram);
  assert.ok(feeMatch);
  assert.strictEqual(feeMatch.type, 'calculate_fee');
  assert.ok(
    feeMatch.activeProgram.includes('BS Software Engineering'),
    'Active program should contain BS Software Engineering'
  );

  const answerFee = getDeterministicCapabilityAnswer({
    type: feeMatch.type,
    supported: feeMatch.supported,
    activeProgram: feeMatch.activeProgram,
    isRomanUrdu: false,
  });
  assert.match(answerFee, /^Yes!\s/i);
  assert.ok(
    answerFee.includes('BS Software Engineering'),
    'Response should mention active program BS Software Engineering'
  );
  assert.match(answerFee, /morning\s+or\s+evening/i);
});

test('Strict Intent Boundaries - Factual Queries Must NOT be Intercepted', () => {
  // Factual university questions must return null and proceed to RAG
  assert.strictEqual(isCapabilityQuery('What is the BSSE fee?'), null);
  assert.strictEqual(isCapabilityQuery('What is the admission eligibility?'), null);
  assert.strictEqual(isCapabilityQuery('Where is the campus?'), null);
  assert.strictEqual(isCapabilityQuery('What documents are required?'), null);
  assert.strictEqual(isCapabilityQuery('How to apply for admission?'), null);
  assert.strictEqual(isCapabilityQuery('Tell me about BS Software Engineering'), null);
  assert.strictEqual(isCapabilityQuery('Who is the Vice Chancellor?'), null);

  // Polite factual inquiries using "Can you tell me..." must proceed to RAG
  assert.strictEqual(isCapabilityQuery('Can you tell me what the BSSE fee is?'), null);
  assert.strictEqual(isCapabilityQuery('Can you tell me where the campus is?'), null);
  assert.strictEqual(isCapabilityQuery('Could you tell me who the VC is?'), null);
  assert.strictEqual(isCapabilityQuery('Kya aap bata sakte hain ke fee kitni hai?'), null);
});

test('Integration: POST /api/chat/query handles capability inquiry with Yes/No answer', async () => {
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, resolve));
  const port = server.address().port;

  const testSessionId = `test_cap_${Date.now()}`;

  try {
    // 1. Test unsupported action: "Can you process my application form directly?"
    const res1 = await fetch(`http://127.0.0.1:${port}/api/chat/query`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionId: testSessionId,
        query: 'Can you process my application form directly?',
      }),
    });

    assert.strictEqual(res1.status, 200);
    const body1 = await res1.json();

    assert.strictEqual(body1.success, true);
    assert.strictEqual(body1.isCapability, true);
    assert.strictEqual(body1.capabilityType, 'submit_process_application');
    assert.strictEqual(body1.capabilitySupported, false);
    assert.match(body1.answer, /^No,\s/i, 'Answer must start with "No,"');

    // 2. Test multi-turn program context retention
    // User discusses BS Software Engineering
    defaultSessionManager.addTurn(
      testSessionId,
      'Tell me about BS Software Engineering',
      'BS Software Engineering is an 8-semester degree program.'
    );

    // User asks capability follow-up
    const res2 = await fetch(`http://127.0.0.1:${port}/api/chat/query`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionId: testSessionId,
        query: 'Can you check if I am eligible?',
      }),
    });

    assert.strictEqual(res2.status, 200);
    const body2 = await res2.json();

    assert.strictEqual(body2.success, true);
    assert.strictEqual(body2.isCapability, true);
    assert.strictEqual(body2.capabilityType, 'check_eligibility');
    assert.strictEqual(body2.capabilitySupported, true);
    assert.match(body2.answer, /^Yes!\s/i, 'Answer must start with "Yes!"');
    assert.ok(
      body2.answer.includes('BS Software Engineering'),
      'Multi-turn capability response should carry forward BS Software Engineering'
    );
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
