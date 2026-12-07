import test from 'node:test';
import assert from 'node:assert/strict';
import {
  verifyDegreeOffering,
  retrieveRelevantContext,
} from '../../src/retrieval/index.js';
import {
  detectAbstentionOrNegativeClaim,
  validateAndEnforceCitations,
  generateAnswer,
} from '../../src/generation/index.js';

class MockLlmProvider {
  constructor(responseText) {
    this.responseText = responseText;
    this.callCount = 0;
  }

  async generate() {
    this.callCount++;
    return {
      text: this.responseText,
      model: 'mock-llm',
      durationMs: 15,
    };
  }

  async isAvailable() {
    return { available: true, models: ['mock-llm'] };
  }
}

// =========================================================================
// 1. verifyDegreeOffering Unit Tests
// =========================================================================

test('Degree Validator - Recognizes Single Known Degree Offering Inquiry', () => {
  const res = verifyDegreeOffering('Does Indus offer BSCS?');
  assert.strictEqual(res.isDegreeInquiry, true);
  assert.strictEqual(res.hasKnownProgram, true);
  assert.strictEqual(res.hasUnknownProgram, false);
  assert.strictEqual(res.knownPrograms[0].degreeCode, 'BSCS');
  assert.strictEqual(res.unknownPrograms.length, 0);
});

test('Degree Validator - Detects Unregistered Degree (PhD in Quantum Computing)', () => {
  const res = verifyDegreeOffering('Does Indus University offer a PhD in Quantum Computing?');
  assert.strictEqual(res.isDegreeInquiry, true);
  assert.strictEqual(res.hasKnownProgram, false);
  assert.strictEqual(res.hasUnknownProgram, true);
  assert.ok(res.unknownPrograms.some((p) => /quantum\s+computing/i.test(p)));
});

test('Degree Validator - Detects Unregistered Degree (BS Aerospace Engineering)', () => {
  const res = verifyDegreeOffering('Does Indus offer BS Aerospace Engineering?');
  assert.strictEqual(res.isDegreeInquiry, true);
  assert.strictEqual(res.hasKnownProgram, false);
  assert.strictEqual(res.hasUnknownProgram, true);
  assert.ok(res.unknownPrograms.some((p) => /aerospace/i.test(p)));
});

test('Degree Validator - Detects Unregistered Medical Degree (MBBS) in English & Roman Urdu', () => {
  const eng = verifyDegreeOffering('Does Indus offer MBBS?');
  assert.strictEqual(eng.isDegreeInquiry, true);
  assert.strictEqual(eng.hasKnownProgram, false);
  assert.strictEqual(eng.hasUnknownProgram, true);
  assert.ok(eng.unknownPrograms.includes('MBBS'));

  const urdu = verifyDegreeOffering('Kya Indus University MBBS karwata hai?');
  assert.strictEqual(urdu.isDegreeInquiry, true);
  assert.strictEqual(urdu.hasKnownProgram, false);
  assert.strictEqual(urdu.hasUnknownProgram, true);
  assert.ok(urdu.unknownPrograms.includes('MBBS'));
});

test('Degree Validator - Detects Compound Inquiry (Known BSCS + Unknown PhD in AI)', () => {
  const res = verifyDegreeOffering('Does Indus offer BSCS and PhD in Artificial Intelligence?');
  assert.strictEqual(res.isDegreeInquiry, true);
  assert.strictEqual(res.hasKnownProgram, true);
  assert.strictEqual(res.hasUnknownProgram, true);
  assert.strictEqual(res.knownPrograms[0].degreeCode, 'BSCS');
  assert.ok(res.unknownPrograms.some((p) => /artificial\s+intelligence/i.test(p)));
});

test('Degree Validator - Ignores Factual Non-Offering Queries', () => {
  assert.strictEqual(verifyDegreeOffering('What is the BSCS total tuition fee?').isDegreeInquiry, false);
  assert.strictEqual(verifyDegreeOffering('What is the duration of BSCS?').isDegreeInquiry, false);
  assert.strictEqual(verifyDegreeOffering('What is the exact last date for admissions in 2026?').isDegreeInquiry, false);
  assert.strictEqual(verifyDegreeOffering('What are the total credit hours for MS Management Science?').isDegreeInquiry, false);
});

// =========================================================================
// 2. detectAbstentionOrNegativeClaim Unit Tests
// =========================================================================

test('Abstention Detector - Pure Natural English Abstention', () => {
  const text = "I couldn't find confirmed information about a PhD in Quantum Computing at Indus University. A specific PhD in Quantum Computing degree program is not listed in the available records.";
  const res = detectAbstentionOrNegativeClaim(text);
  assert.strictEqual(res.isAbstaining, true);
  assert.strictEqual(res.isPartial, false);
});

test('Abstention Detector - Direct Program Negative Assertion', () => {
  const text = "Indus University does not offer a BS in Aerospace Engineering. While the Department of Science and Technology mentions aerospace applications, this degree is not part of the university's academic offerings.";
  const res = detectAbstentionOrNegativeClaim(text);
  assert.strictEqual(res.isAbstaining, true);
  assert.strictEqual(res.isPartial, false);
});

test('Abstention Detector - Compound Multi-Claim Partial Response', () => {
  const text = "Yes, Indus University offers BS Computer Science (BSCS). However, I could not find confirmed evidence that Indus University offers a PhD in Artificial Intelligence.";
  const res = detectAbstentionOrNegativeClaim(text);
  assert.strictEqual(res.isAbstaining, false);
  assert.strictEqual(res.isPartial, true);
  assert.strictEqual(res.hasPositiveClaim, true);
  assert.strictEqual(res.hasNegativeClaim, true);
});

test('Abstention Detector - Pure Positive Supported Answer', () => {
  const text = "Indus University offers BS Computer Science (BSCS) under the Faculty of Computing & Information Technology. The program requires 140 credit hours.";
  const res = detectAbstentionOrNegativeClaim(text);
  assert.strictEqual(res.isAbstaining, false);
  assert.strictEqual(res.isPartial, false);
});

test('Abstention Detector - Roman Urdu Abstention', () => {
  const text = "Indus University ke official records mein MBBS ke barey mein tasdeeq shuda maloomat nahi mil sakeen (no sufficient evidence was found in official records).";
  const res = detectAbstentionOrNegativeClaim(text);
  assert.strictEqual(res.isAbstaining, true);
  assert.strictEqual(res.isPartial, false);
});

// =========================================================================
// 3. Citation Validation & Source Suppression Tests
// =========================================================================

test('Citations - Suppresses Sources Section When Answering Abstention', () => {
  const text = "I couldn't find confirmed information about a PhD in Quantum Computing at Indus University. [Source 1]";
  const chunks = [{ sourceUrl: 'https://www.indus.edu.pk/fcit.php', title: 'FCIT', text: 'quantum computing research spaces' }];
  const res = validateAndEnforceCitations(text, chunks, [{ url: 'https://www.indus.edu.pk/fcit.php', title: 'FCIT' }], 'Does Indus offer a PhD in Quantum Computing?');

  assert.strictEqual(res.isAbstention, true);
  assert.strictEqual(res.citedSources.length, 0);
  assert.ok(!res.answer.includes('**Sources**'));
  assert.ok(!res.answer.includes('[https://www.indus.edu.pk/fcit.php]'));
});

test('Citations - Retains Sources for Verified Program in Partial Multi-Claim Answer', () => {
  const text = "Yes, Indus University offers BS Computer Science (BSCS) [Source 1]. However, I could not find confirmed evidence that Indus University offers a PhD in Artificial Intelligence [Source 2].";
  const chunks = [
    { sourceUrl: 'https://www.indus.edu.pk/course.php', title: 'Programmes Offered', text: 'Bachelor of Science Computer Science (BSCS) 4 Years' },
    { sourceUrl: 'https://www.indus.edu.pk/fcit.php', title: 'FCIT', text: 'Artificial Intelligence research spaces' },
  ];
  const retrievalSources = [
    { url: 'https://www.indus.edu.pk/course.php', title: 'Programmes Offered' },
    { url: 'https://www.indus.edu.pk/fcit.php', title: 'FCIT' },
  ];
  const res = validateAndEnforceCitations(text, chunks, retrievalSources, 'Does Indus offer BSCS and PhD in Artificial Intelligence?');

  assert.strictEqual(res.isPartial, true);
  assert.ok(res.citedSources.some((s) => s.url.includes('course.php')));
  assert.ok(res.answer.includes('**Sources**'));
  assert.ok(res.answer.includes('course.php'));
});

// =========================================================================
// 4. End-to-End Scenarios Verification (All 8 Test Scenarios)
// =========================================================================

test('Scenario 1: PhD in Quantum Computing returns insufficient_evidence and false sufficiency', async () => {
  const q = 'Does Indus University offer a PhD in Quantum Computing?';
  const retrievalResult = await retrieveRelevantContext(q, { hybrid: true });

  assert.strictEqual(retrievalResult.status, 'insufficient_evidence');
  assert.strictEqual(retrievalResult.isSufficientEvidence, false);

  const genResult = await generateAnswer({
    query: q,
    retrievalResult,
    options: { useNaturalFallback: true },
  });

  assert.strictEqual(genResult.status, 'insufficient_evidence');
  assert.strictEqual(genResult.isSufficientEvidence, false);
  assert.ok(genResult.answer.includes('PhD in Quantum Computing'));
  assert.strictEqual(genResult.citedSources.length, 0);
});

test('Scenario 2: BSCS Offering returns supported and true sufficiency', async () => {
  const q = 'Does Indus offer BSCS?';
  const retrievalResult = await retrieveRelevantContext(q, { hybrid: true });

  assert.strictEqual(retrievalResult.status, 'supported');
  assert.strictEqual(retrievalResult.isSufficientEvidence, true);

  const mockProvider = new MockLlmProvider(
    'Indus University offers BS Computer Science (BSCS) under the Faculty of Computing & Information Technology [Source 1].'
  );
  const genResult = await generateAnswer({
    query: q,
    retrievalResult,
    options: { llmProvider: mockProvider },
  });

  assert.strictEqual(genResult.status, 'supported');
  assert.strictEqual(genResult.isSufficientEvidence, true);
  assert.ok(genResult.answer.includes('BS Computer Science'));
  assert.ok(genResult.citedSources.length > 0);
});

test('Scenario 3: Duration of BSCS returns supported with course.php', async () => {
  const q = 'What is the duration of BSCS?';
  const retrievalResult = await retrieveRelevantContext(q, { hybrid: true });

  assert.strictEqual(retrievalResult.status, 'supported');
  assert.strictEqual(retrievalResult.isSufficientEvidence, true);
  assert.ok(retrievalResult.results.some((r) => r.sourceUrl.includes('course.php')));

  const mockProvider = new MockLlmProvider(
    'The duration of BS Computer Science (BSCS) at Indus University is 4 years, consisting of 8 semesters [Source 1].'
  );
  const genResult = await generateAnswer({
    query: q,
    retrievalResult,
    options: { llmProvider: mockProvider },
  });

  assert.strictEqual(genResult.status, 'supported');
  assert.strictEqual(genResult.isSufficientEvidence, true);
  assert.ok(genResult.answer.includes('4 years'));
});

test('Scenario 4: Exact admission deadline in 2026 returns insufficient_evidence', async () => {
  const q = 'What is the exact last date for admissions in 2026?';
  const retrievalResult = await retrieveRelevantContext(q, { hybrid: true });

  assert.strictEqual(retrievalResult.status, 'insufficient_evidence');
  assert.strictEqual(retrievalResult.isSufficientEvidence, false);

  const genResult = await generateAnswer({
    query: q,
    retrievalResult,
    options: { useNaturalFallback: true },
  });

  assert.strictEqual(genResult.status, 'insufficient_evidence');
  assert.strictEqual(genResult.isSufficientEvidence, false);
  assert.ok(genResult.answer.includes('confirmed last date for admissions'));
});

test('Scenario 5: BSCS Total Tuition Fee calculation returns supported with fee.php', async () => {
  const q = 'What is the BSCS total tuition fee?';
  const retrievalResult = await retrieveRelevantContext(q, { hybrid: true });

  assert.strictEqual(retrievalResult.status, 'supported');
  assert.strictEqual(retrievalResult.isSufficientEvidence, true);
  assert.ok(retrievalResult.results.some((r) => r.sourceUrl.includes('fee.php')));

  const mockProvider = new MockLlmProvider(
    'The tuition fee for BS Computer Science (BSCS) is PKR 8,500 per credit hour [Source 1]. For the required 140 credit hours, the total tuition fee is PKR 1,190,000.'
  );
  const genResult = await generateAnswer({
    query: q,
    retrievalResult,
    options: { llmProvider: mockProvider },
  });

  assert.strictEqual(genResult.status, 'supported');
  assert.strictEqual(genResult.isSufficientEvidence, true);
  assert.ok(genResult.answer.includes('1,190,000'));
});

test('Scenario 6: Non-existent programs (MBBS, BS Aerospace Engineering) return insufficient_evidence', async () => {
  for (const q of ['Does Indus offer MBBS?', 'Does Indus offer BS Aerospace Engineering?']) {
    const retrievalResult = await retrieveRelevantContext(q, { hybrid: true });
    assert.strictEqual(retrievalResult.status, 'insufficient_evidence');
    assert.strictEqual(retrievalResult.isSufficientEvidence, false);

    const genResult = await generateAnswer({
      query: q,
      retrievalResult,
      options: { useNaturalFallback: true },
    });
    assert.strictEqual(genResult.status, 'insufficient_evidence');
    assert.strictEqual(genResult.isSufficientEvidence, false);
    assert.strictEqual(genResult.citedSources.length, 0);
  }
});

test('Scenario 7: Unpublished fact (Total credit hours for MS Management Science) returns insufficient_evidence', async () => {
  const q = 'What are the total credit hours for MS Management Science?';
  const retrievalResult = await retrieveRelevantContext(q, { hybrid: true });

  assert.strictEqual(retrievalResult.status, 'insufficient_evidence');
  assert.strictEqual(retrievalResult.isSufficientEvidence, false);

  const genResult = await generateAnswer({
    query: q,
    retrievalResult,
    options: { useNaturalFallback: true },
  });

  assert.strictEqual(genResult.status, 'insufficient_evidence');
  assert.strictEqual(genResult.isSufficientEvidence, false);
});

test('Scenario 8: Compound query (BSCS and PhD in AI) returns partially_supported status', async () => {
  const q = 'Does Indus offer BSCS and PhD in Artificial Intelligence?';
  const retrievalResult = await retrieveRelevantContext(q, { hybrid: true });

  assert.strictEqual(retrievalResult.status, 'supported');
  assert.strictEqual(retrievalResult.isSufficientEvidence, true);
  assert.strictEqual(retrievalResult.evidenceDetails.isPartialDegreeQuery, true);

  const mockProvider = new MockLlmProvider(
    'Yes, Indus University offers BS Computer Science (BSCS) [Source 1]. However, I could not find confirmed evidence that Indus University offers a PhD in Artificial Intelligence [Source 2].'
  );
  const genResult = await generateAnswer({
    query: q,
    retrievalResult,
    options: { llmProvider: mockProvider },
  });

  assert.strictEqual(genResult.status, 'partially_supported');
  assert.strictEqual(genResult.isSufficientEvidence, false);
  assert.ok(genResult.answer.includes('BS Computer Science'));
  assert.ok(genResult.citedSources.length > 0);
  assert.ok(genResult.citedSources.some((s) => s.url.includes('fcit.php') || s.url.includes('course.php')));
});

