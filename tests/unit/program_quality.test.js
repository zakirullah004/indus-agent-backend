import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import app from '../../src/app.js';
import {
  retrieveRelevantContext,
  getStructuredProgramContext,
  isCapabilityQuery,
  getDeterministicCapabilityAnswer,
  generateFollowUpSuggestions,
} from '../../src/retrieval/index.js';
import { detectAbstentionOrNegativeClaim } from '../../src/generation/citations.js';
import { buildGroundedPrompt } from '../../src/generation/prompts.js';
import { defaultLlmProvider } from '../../src/generation/llmProvider.js';

test('Feature 8 Unit: Structured Program Registry Grounding & Prompt Language Lock', () => {
  const bscs = getStructuredProgramContext('What is the fee of BSCS?');
  assert.ok(bscs);
  assert.strictEqual(bscs.degreeCode, 'BSCS');
  assert.strictEqual(bscs.tuitionPerCredit, 8500);
  assert.strictEqual(bscs.firstSemCreditHours, 15);
  assert.strictEqual(bscs.requiredCreditHours, 140);
  assert.strictEqual(bscs.totalTuitionFee, 1190000);
  assert.strictEqual(bscs.firstSemTuitionFee, 127500);
  assert.strictEqual(bscs.durationYears, 4);

  const bsit = getStructuredProgramContext('What is the fee of BSIT?');
  assert.ok(bsit);
  assert.strictEqual(bsit.tuitionPerCredit, null);
  assert.ok(bsit.tuitionNote.includes('not published'));

  // Build prompt confirms verified program facts + strict English directive
  const { userPrompt } = buildGroundedPrompt('What is the fee of BBA?', [{ title: 'Fee', sourceUrl: 'https://www.indus.edu.pk/fee.php', text: 'BBA | PKR. 7,779/- | 12 | 136' }], {
    programContext: getStructuredProgramContext('What is the fee of BBA?'),
  });
  assert.ok(userPrompt.includes('VERIFIED PROGRAM REGISTRY SUMMARY'));
  assert.ok(userPrompt.includes('DETECTED USER LANGUAGE: ENGLISH'));

  // Abstention detector catches unpublished fee statements
  const absCheck = detectAbstentionOrNegativeClaim("I couldn't find confirmed fee information for BSIT in the official records.");
  assert.strictEqual(absCheck.isAbstaining, true);
});

test('Feature 8 Unit: Capability Overview (English & Roman Urdu) & Contextual Follow-ups', () => {
  const capEn = isCapabilityQuery('What can you do?');
  assert.ok(capEn);
  assert.strictEqual(capEn.type, 'general_capabilities');

  const capRu = isCapabilityQuery('Aap kya help kar sakte hain?');
  assert.ok(capRu, '"Aap kya help kar sakte hain?" must match capability handler');
  assert.strictEqual(capRu.type, 'general_capabilities');
  assert.strictEqual(capRu.isRomanUrdu, true);

  const capAnswerEn = getDeterministicCapabilityAnswer({ type: 'general_capabilities', supported: true, isRomanUrdu: false });
  assert.ok(capAnswerEn.startsWith('Yes!'));
  assert.ok(capAnswerEn.includes('Programs & Degrees'));
  assert.ok(capAnswerEn.includes('Tuition Fees'));
  assert.ok(capAnswerEn.includes('Scholarships'));

  const capAnswerRu = getDeterministicCapabilityAnswer({ type: 'general_capabilities', supported: true, isRomanUrdu: true });
  assert.ok(capAnswerRu.startsWith('Yes!'));
  assert.ok(capAnswerRu.includes('Tuition Fees'));

  // BSCS fee -> contextual BSCS follow-ups
  const bscsFeeSugs = generateFollowUpSuggestions({
    query: 'BSCS ki fee kya hai?',
    activeProgram: 'BS Computer Science BSCS',
    intent: 'fee',
    status: 'supported',
  });
  assert.ok(bscsFeeSugs.some((s) => /BSCS.*eligibility/i.test(s)));
  assert.ok(bscsFeeSugs.some((s) => /BSCS.*duration/i.test(s)));
  assert.ok(bscsFeeSugs.some((s) => /BSCS.*admission/i.test(s)));
  assert.ok(bscsFeeSugs.some((s) => /BSCS.*scholarship/i.test(s)));

  // BSCS duration -> does NOT repeat duration question
  const durationSugs = generateFollowUpSuggestions({
    query: 'BSCS kitne saal ka hai?',
    activeProgram: 'BS Computer Science BSCS',
    status: 'supported',
  });
  assert.ok(!durationSugs.some((s) => /duration/i.test(s)), 'Must not repeat duration question after duration query');
  assert.ok(durationSugs.some((s) => /fee/i.test(s)));

  // Campus location -> contact, timings, facilities
  const locSugs = generateFollowUpSuggestions({
    query: 'Campus kahan located hai?',
    intent: 'location',
    status: 'supported',
  });
  assert.ok(locSugs.some((s) => /contact/i.test(s)));
  assert.ok(locSugs.some((s) => /timing/i.test(s)));
  assert.ok(locSugs.some((s) => /facilities/i.test(s)));
});

test('Feature 8 Retrieval Integration: Default Options & Guaranteed Fee/Admission Chunks', async () => {
  // 1 & 2. Default options (without passing { hybrid: true }) must still retrieve BSSE & BSCS fee tables
  const bsseRet = await retrieveRelevantContext('What is the fee for BS Software Engineering?');
  assert.strictEqual(bsseRet.status, 'supported');
  assert.ok(bsseRet.results.some((c) => c.id === 'fee-php-chunk-12'));
  assert.ok(bsseRet.results.some((c) => c.id === 'fee-php-chunk-14'));
  assert.strictEqual(bsseRet.programContext?.degreeCode, 'BSSE');

  const bscsRet = await retrieveRelevantContext('What is the fee of BSCS?');
  assert.strictEqual(bscsRet.status, 'supported');
  assert.ok(bscsRet.results.some((c) => c.id === 'fee-php-chunk-12'));
  assert.strictEqual(bscsRet.programContext?.totalTuitionFee, 1190000);

  // 3. Semester fee query guarantees BOTH fee-php-chunk-12 and fee-php-chunk-14 (registration PKR 9,500/semester)
  const semRet = await retrieveRelevantContext('BSCS ki semester fee kitni hai?', { hybrid: true });
  assert.strictEqual(semRet.status, 'supported');
  assert.ok(semRet.results.some((c) => c.id === 'fee-php-chunk-12'));
  assert.ok(semRet.results.some((c) => c.id === 'fee-php-chunk-14'));

  // 4. Admission procedure retrieves FAQ / admission procedure chunks alongside BSCS criteria
  const procRet = await retrieveRelevantContext('BSCS admission procedure kya hai?', { hybrid: true });
  assert.strictEqual(procRet.status, 'supported');
  assert.ok(procRet.results.some((c) => c.id === 'faq-php-chunk-0' || c.id === 'admission-php-chunk-0'));

  // 5. Genuine unavailable query safely abstains
  const unavailableRet = await retrieveRelevantContext('What is the fee for PhD in Quantum Computing?');
  assert.strictEqual(unavailableRet.status, 'insufficient_evidence');
});

test('Feature 8 End-to-End HTTP /api/chat/query Coverage (All 15 Required Cases)', async () => {
  let server;
  let baseUrl;
  const originalGenerate = defaultLlmProvider.generate.bind(defaultLlmProvider);

  try {
    defaultLlmProvider.generate = async (params) => {
      const sys = (params.systemPrompt || '').toLowerCase();
      const prompt = (params.userPrompt || '').toLowerCase();
      const qMatch = prompt.match(/(?:user\s+question(?:\s*\(current\s+turn\))?)\s*:\s*([^\n]+)/i);
      const q = qMatch ? qMatch[1].trim() : prompt;

      if (sys.includes('never hallucinate external actions')) {
        return {
          text: prompt.includes('roman urdu')
            ? 'Yes! Main Indus University ka Virtual Assistant hoon aur programs, eligibility, tuition fees, admission procedure, scholarships aur campus info mein aapki madad kar sakta hoon.'
            : 'Yes! I can help with Indus University programs, eligibility criteria, tuition fees, admission procedure, scholarships, and campus details.',
          model: 'mock-cap-llm',
          durationMs: 10,
        };
      }

      if (q.includes('mbbs')) {
        return {
          text: 'Yes, Indus University offers BS Computer Science (BSCS) with a fee of PKR 8,500 per credit hour [Source 1]. However, MBBS is not offered in official Indus University records.',
          model: 'mock-partial-llm',
          durationMs: 12,
        };
      }

      if (q.includes('semester fee')) {
        return {
          text: 'BS Computer Science (BSCS) ka 1st semester tuition 15 credit hours × PKR 8,500 = PKR 127,500 hai, aur semester registration fee PKR 9,500 per semester alag se hoti hai [Source 1].',
          model: 'mock-rag-llm',
          durationMs: 12,
        };
      }

      if (q.includes('total') && q.includes('fee')) {
        return {
          text: 'BSCS ki total tuition fee PKR 1,190,000 (PKR 8,500 × 140 credit hours) banti hai, jabke PKR 9,500 per semester registration aur PKR 25,000 degree fee alag hain [Source 1].',
          model: 'mock-rag-llm',
          durationMs: 12,
        };
      }

      if (q.includes('credit hour')) {
        return {
          text: 'BSCS requires 140 credit hours at PKR 8,500 per credit hour [Source 1].',
          model: 'mock-rag-llm',
          durationMs: 12,
        };
      }

      if (q.includes('kitne saal') || q.includes('duration')) {
        return {
          text: 'Bachelor of Science Computer Science (BSCS) 4 years (8 semesters) ka program hai [Source 1].',
          model: 'mock-rag-llm',
          durationMs: 12,
        };
      }

      if (q.includes('eligibility')) {
        return {
          text: 'Bachelor of Science Computer Science (BSCS) ke liye minimum 50% marks in Intermediate / A-Level (Pre-Engineering / ICS / DAE / Pre-Medical with Additional Mathematics) required hain [Source 1].',
          model: 'mock-rag-llm',
          durationMs: 12,
        };
      }

      if (q.includes('procedure')) {
        return {
          text: 'Yes! Indus University provides an Online Inquiry Form via Apply for Admission for BSCS, and the formal admission form is obtained from campus for PKR 2,000 with attested documents [Source 1].',
          model: 'mock-rag-llm',
          durationMs: 12,
        };
      }

      if (q.includes('scholarship')) {
        return {
          text: 'Haan, Indus University merit scholarships, financial assistance, Hafiz-e-Quran (20%), aur sports fee waivers offer karti hai [Source 1].',
          model: 'mock-rag-llm',
          durationMs: 12,
        };
      }

      if (q.includes('software engineering') || q.includes('bsse')) {
        return {
          text: 'BS Software Engineering (BSSE) tuition fee is PKR 8,500 per credit hour for 140 credit hours (Total Tuition Fee: PKR 1,190,000), plus PKR 9,500 per semester registration [Source 1].',
          model: 'mock-rag-llm',
          durationMs: 12,
        };
      }

      return {
        text: 'BS Computer Science (BSCS) ki tuition fee PKR 8,500 per credit hour aur total 140 credit hours (PKR 1,190,000) hai, plus PKR 9,500 per semester registration [Source 1].',
        model: 'mock-rag-llm',
        durationMs: 12,
      };
    };

    await new Promise((resolve) => {
      server = http.createServer(app);
      server.listen(0, () => {
        baseUrl = `http://127.0.0.1:${server.address().port}`;
        resolve();
      });
    });

    const ask = async (query) => {
      const res = await fetch(`${baseUrl}/api/chat/query`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId: `f8-${Date.now()}-${Math.random()}`, query }),
      });
      assert.strictEqual(res.status, 200);
      return res.json();
    };

    // 1. BSCS fee
    const r1 = await ask('What is the fee of BSCS?');
    assert.strictEqual(r1.status, 'supported');
    assert.ok(r1.answer.includes('8,500'));
    assert.ok(r1.evidence.length > 0);

    // 2. BSSE fee
    const r2 = await ask('What is the fee for BS Software Engineering?');
    assert.strictEqual(r2.status, 'supported');
    assert.ok(r2.answer.includes('8,500'));
    assert.ok(r2.answer.includes('1,190,000'));

    // 3. Semester fee
    const r3 = await ask('BSCS ki semester fee kitni hai?');
    assert.strictEqual(r3.status, 'supported');
    assert.ok(r3.answer.includes('127,500'));
    assert.ok(r3.answer.includes('9,500'));

    // 4. Total fee
    const r4 = await ask('Total BSCS fee kitni banti hai?');
    assert.strictEqual(r4.status, 'supported');
    assert.ok(r4.answer.includes('1,190,000'));

    // 5. Credit-hour fee
    const r5 = await ask('BSCS ke credit hours kitne hain?');
    assert.strictEqual(r5.status, 'supported');
    assert.ok(r5.answer.includes('140'));

    // 6. Duration + contextual suggestions do not repeat duration
    const r6 = await ask('BSCS kitne saal ka hai?');
    assert.strictEqual(r6.status, 'supported');
    assert.ok(r6.answer.includes('4 years'));
    assert.ok(!r6.suggestions.some((s) => /duration/i.test(s)));

    // 7. Eligibility
    const r7 = await ask('BSCS ki eligibility kya hai?');
    assert.strictEqual(r7.status, 'supported');
    assert.ok(r7.answer.includes('50%'));

    // 8. Admission procedure
    const r8 = await ask('BSCS admission procedure kya hai?');
    assert.strictEqual(r8.status, 'supported');
    assert.ok(r8.answer.includes('Online Inquiry Form'));

    // 9. Scholarship
    const r9 = await ask('BSCS mein scholarship milti hai?');
    assert.strictEqual(r9.status, 'supported');
    assert.ok(r9.answer.includes('scholarship'));

    // 10 & 11. Greeting + Roman Urdu BSCS fee mixed query
    const r10 = await ask('Ha bhai kaise ho aur Indus mein BSCS ki fee kya hai?');
    assert.strictEqual(r10.intent, 'mixed_intent');
    assert.strictEqual(r10.status, 'supported');
    assert.ok(r10.answer.includes('Main theek hoon'));
    assert.ok(r10.answer.includes('8,500'));
    assert.ok(r10.evidence.some((e) => e.id === 'fee-php-chunk-12'));

    // 12. Contextual follow-ups after BSCS fee
    assert.ok(r1.suggestions.some((s) => /BSCS/i.test(s)));

    // 13. Capability queries (English & Roman Urdu)
    const r13a = await ask('What can you do?');
    assert.strictEqual(r13a.isCapability, true);
    assert.strictEqual(r13a.status, 'supported');

    const r13b = await ask('Aap kya help kar sakte hain?');
    assert.strictEqual(r13b.isCapability, true);
    assert.strictEqual(r13b.status, 'supported');

    // 14. Genuine unavailable info
    const r14 = await ask('What is the fee for PhD in Quantum Computing?');
    assert.strictEqual(r14.status, 'insufficient_evidence');

    // 15. Partial evidence response
    const r15 = await ask('Does Indus University offer BS Computer Science and MBBS?');
    assert.strictEqual(r15.status, 'partially_supported');
    assert.ok(r15.answer.includes('BSCS'));
    assert.ok(r15.answer.includes('MBBS'));
  } finally {
    defaultLlmProvider.generate = originalGenerate;
    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }
  }
});
