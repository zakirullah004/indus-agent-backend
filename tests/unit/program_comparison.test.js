/**
 * University-Wide Program Comparison Comprehensive Test Suite (Feature 2)
 *
 * Validates:
 * 1. Multi-Program Detection & Occurrence Order Preservation (English & Roman Urdu).
 * 2. Independent Alias Normalization without Mutual Corruption.
 * 3. Comparison Intent Detection (Strict safeguards against standalone 'aur' / 'ya').
 * 4. Dual-Program Retrieval & Chunk Retention (Fee, Criteria, Other Payables).
 * 5. Evidence Sufficiency Evaluation for Compared Programs.
 * 6. Grounded Prompt Construction (Section 14 Markdown Table & Missing Field Fallback).
 * 7. Fee Calculation Safeguards (Calculated only when both rate & credit hours are published).
 * 8. Separation of Shared Additional Charges (Registration & Degree Fee).
 * 9. Handling of Unknown / Unindexed Programs.
 * 10. Comparison-Specific Smart Follow-Up Suggestions (English & Roman Urdu).
 * 11. Multi-Turn Session Context Continuity.
 * 12. End-to-End API Integration (POST /api/chat/query).
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import app from '../../src/app.js';
import {
  PROGRAM_REGISTRY,
  extractMultiplePrograms,
  normalizeDegreeAliases,
  calculateTuition,
  resolveProgram,
  getFeeChunkIdsForProgram,
} from '../../src/retrieval/programRegistry.js';
import {
  isComparisonQuery,
  retrieveRelevantContext,
  detectQueryIntent,
} from '../../src/retrieval/index.js';
import { contextualizeQuery } from '../../src/retrieval/context.js';
import {
  GROUNDED_SYSTEM_PROMPT,
  buildGroundedPrompt,
} from '../../src/generation/prompts.js';
import {
  generateFollowUpSuggestions,
  detectLanguage,
} from '../../src/retrieval/suggestionGenerator.js';

test('1. Multi-Program Detection - Order Preservation & Multi-Faculty Recognition', () => {
  // Case A: Computing programs - BSCS vs BSSE
  const c1 = extractMultiplePrograms('BSCS vs BSSE');
  assert.equal(c1.length, 2, 'Should detect exactly 2 programs');
  assert.equal(c1[0].degreeCode, 'BSCS');
  assert.equal(c1[1].degreeCode, 'BSSE');

  // Case B: Reversed order - BSSE vs BSCS (Must preserve original occurrence order)
  const c2 = extractMultiplePrograms('BSSE vs BSCS');
  assert.equal(c2.length, 2);
  assert.equal(c2[0].degreeCode, 'BSSE', 'Must preserve BSSE as first');
  assert.equal(c2[1].degreeCode, 'BSCS', 'Must preserve BSCS as second');

  // Case C: Art & Design programs - BTD vs BID
  const c3 = extractMultiplePrograms('compare BTD and BID');
  assert.equal(c3.length, 2);
  assert.equal(c3[0].degreeCode, 'BTD');
  assert.equal(c3[1].degreeCode, 'BID');

  // Case D: Allied Health Sciences - DPT vs BS Medical Technology
  const c4 = extractMultiplePrograms('DPT vs BS Medical Technology');
  assert.equal(c4.length, 2);
  assert.equal(c4[0].degreeCode, 'DPT');
  assert.equal(c4[1].degreeCode, 'BSMT');

  // Case E: Business Administration - BBA vs MBA
  const c5 = extractMultiplePrograms('BBA aur MBA mein farq');
  assert.equal(c5.length, 2);
  assert.equal(c5[0].degreeCode, 'BBA');
  assert.equal(c5[1].degreeCode, 'MBA');
});

test('2. Independent Alias Normalization - No Mutual Corruption or Premature Truncation', () => {
  // Query with two short degree codes
  const norm1 = normalizeDegreeAliases('BSCS vs BSSE fee comparison');
  assert.ok(norm1.includes('BS Computer Science BSCS'), 'Should normalize BSCS');
  assert.ok(norm1.includes('BS Software Engineering BSSE'), 'Should normalize BSSE');
  assert.ok(norm1.includes('vs'), 'Should preserve connector');

  // Roman Urdu query with BTD and BID
  const norm2 = normalizeDegreeAliases('BTD aur BID mein farq batao');
  assert.ok(norm2.includes('Bachelor of Textile Design BTD'));
  assert.ok(norm2.includes('Bachelor of Interior Design BID'));
});

test('3. Comparison Intent Detection - Safeguards & Boundaries', () => {
  // Positive English comparison queries
  assert.equal(isComparisonQuery('BSCS vs BSSE'), true);
  assert.equal(isComparisonQuery('compare BSCS and BSSE'), true);
  assert.equal(isComparisonQuery('difference between BTD and BID'), true);
  assert.equal(isComparisonQuery('Which is better BSCS or BSSE?'), true);
  assert.equal(isComparisonQuery('compare fees of BSSE and BSCS'), true);

  // Positive Roman Urdu comparison queries
  assert.equal(isComparisonQuery('BSCS aur BSSE mein kya farq hai?'), true);
  assert.equal(isComparisonQuery('BTD ya BID mein kya difference hai?'), true);
  assert.equal(isComparisonQuery('konsa behtar hai BSCS ya BSSE?'), true);
  assert.equal(isComparisonQuery('BSCS vs BSSE ki fees batao'), true);

  // Positive Urdu Script comparison query
  assert.equal(isComparisonQuery('بی ایس سی ایس اور بی ایس ایس ای میں کیا فرق ہے'), true);

  // Negative: Standalone 'aur' / 'ya' without comparison context
  assert.equal(isComparisonQuery('BSCS aur fees'), false, 'Standalone aur should not be comparison');
  assert.equal(isComparisonQuery('admission in BSCS ya BBA'), false, 'Admission list without comparison context is false');
  assert.equal(isComparisonQuery('what is the fee of BSSE?'), false);
  assert.equal(isComparisonQuery('where is Indus University?'), false);

  // Intent classification via detectQueryIntent
  const intentComp = detectQueryIntent('BSCS vs BSSE');
  assert.equal(intentComp.intent, 'comparison');
});

test('4. Dual-Program Contextualization - Sets Comparison State and Labels', () => {
  const ctx = contextualizeQuery('BSCS vs BSSE');
  assert.equal(ctx.isComparison, true);
  assert.ok(Array.isArray(ctx.comparedPrograms));
  assert.equal(ctx.comparedPrograms.length, 2);
  assert.equal(ctx.comparedPrograms[0], 'BS Computer Science BSCS');
  assert.equal(ctx.comparedPrograms[1], 'BS Software Engineering BSSE');
  assert.equal(ctx.activeProgram, 'BS Computer Science BSCS vs BS Software Engineering BSSE');
});

test('5. Dual-Program Evidence Retrieval - Chunks From Both Programs Retained', async () => {
  const result = await retrieveRelevantContext('BSCS vs BSSE', { topK: 10 });

  assert.equal(result.status, 'supported');
  assert.equal(result.isSufficientEvidence, true);
  assert.ok(result.results.length >= 4, 'Should retrieve comprehensive chunks');

  const chunkIds = result.results.map((r) => r.id);

  const hasBSCSChunk = chunkIds.some((id) => id === 'fee-php-chunk-12' || id === 'criteria-php-chunk-7');
  const hasBSSEChunk = chunkIds.some((id) => id === 'fee-php-chunk-12' || id === 'criteria-php-chunk-8');
  const hasOtherPayables = chunkIds.some((id) => id === 'fee-php-chunk-14');

  assert.ok(hasBSCSChunk, 'Should retrieve BSCS chunk');
  assert.ok(hasBSSEChunk, 'Should retrieve BSSE chunk');
  assert.ok(hasOtherPayables, 'Should retrieve Other Payables chunk (fee-php-chunk-14)');
});

test('6. Grounded Prompt Template - Section 14 Comparison Instructions', () => {
  assert.ok(GROUNDED_SYSTEM_PROMPT.includes('14. PROGRAM COMPARISON'));
  assert.ok(GROUNDED_SYSTEM_PROMPT.includes('| Detail | [Program 1 Canonical/Short] | [Program 2 Canonical/Short] |'));
  assert.ok(GROUNDED_SYSTEM_PROMPT.includes('Not published on the official website.'));
  assert.ok(GROUNDED_SYSTEM_PROMPT.includes('PKR 9,500'));
  assert.ok(GROUNDED_SYSTEM_PROMPT.includes('PKR 25,000'));

  const dummyChunks = [
    { title: 'Fee Structure', sourceUrl: 'https://www.indus.edu.pk/fee.php', text: 'BSCS fee PKR 8,500' },
  ];
  const { systemPrompt, userPrompt } = buildGroundedPrompt('BSCS vs BSSE', dummyChunks);

  assert.ok(systemPrompt.includes('PROGRAM COMPARISON'));
  assert.ok(userPrompt.includes('Program Comparison Queries'));
  assert.ok(userPrompt.includes('Not published on the official website.'));
});

test('7. Fee Calculation Safeguards - Published vs Unpublished Credits', () => {
  // Case A: Published credit hours & per-credit rate (BTD: 134 credits, PKR 7,000)
  const btd = resolveProgram('BTD');
  assert.ok(btd);
  assert.equal(btd.requiredCreditHours, 134);
  assert.equal(btd.tuitionPerCredit, 7000);
  const btdTuition = calculateTuition(btd);
  assert.equal(btdTuition.calculable, true);
  assert.equal(btdTuition.totalTuitionFee, 938000, 'PKR 7,000 * 134 = PKR 938,000');

  // Case B: BSSE (140 credits, PKR 8,500)
  const bsse = resolveProgram('BSSE');
  assert.ok(bsse);
  assert.equal(bsse.requiredCreditHours, 140);
  assert.equal(bsse.tuitionPerCredit, 8500);
  const bsseTuition = calculateTuition(bsse);
  assert.equal(bsseTuition.calculable, true);
  assert.equal(bsseTuition.totalTuitionFee, 1190000, 'PKR 8,500 * 140 = PKR 1,190,000');

  // Case C: Unpublished credit hours (MS Management Science has null credit hours)
  const msms = resolveProgram('MS Management Science');
  assert.ok(msms);
  assert.equal(msms.requiredCreditHours, null, 'MS Management Science credit hours must be null in official records');
  const msmsTuition = calculateTuition(msms);
  assert.equal(msmsTuition.calculable, false);
  assert.equal(msmsTuition.totalTuitionFee, null, 'Tuition must safely return null when credits are unpublished');
});

test('8. Separation of Shared Additional Charges in Prompt Rules & getFeeChunkIdsForProgram', () => {
  const feeChunks = getFeeChunkIdsForProgram('BSCS');
  assert.ok(feeChunks.includes('fee-php-chunk-14'), 'Fee chunk IDs must always include fee-php-chunk-14');

  assert.ok(GROUNDED_SYSTEM_PROMPT.includes('Semester Registration Fee: PKR 9,500'));
  assert.ok(GROUNDED_SYSTEM_PROMPT.includes('Degree Fee: PKR 25,000'));
});

test('9. Handling Unknown / Unregistered Programs in Comparison', () => {
  // One known program + one unknown
  const progs = extractMultiplePrograms('BS Quantum Computing vs BSCS');
  assert.equal(progs.length, 1, 'Only known BSCS should be extracted');
  assert.equal(progs[0].degreeCode, 'BSCS');

  // Both unknown
  const unknownProgs = extractMultiplePrograms('Astronomy vs Astrology');
  assert.equal(unknownProgs.length, 0);
});

test('10. Comparison Follow-Up Suggestions - English & Roman Urdu', () => {
  // English suggestions
  const engSuggestions = generateFollowUpSuggestions({
    query: 'BSCS vs BSSE',
    isComparison: true,
    comparedPrograms: ['BS Computer Science BSCS', 'BS Software Engineering BSSE'],
    status: 'supported',
  });

  assert.ok(Array.isArray(engSuggestions));
  assert.ok(engSuggestions.length >= 2 && engSuggestions.length <= 4);
  assert.ok(engSuggestions.some((s) => s.includes('BSCS') || s.includes('BSSE')));
  for (const s of engSuggestions) {
    assert.equal(detectLanguage(s), 'english');
  }

  // Roman Urdu suggestions
  const urduSuggestions = generateFollowUpSuggestions({
    query: 'BSCS aur BSSE mein kya difference hai?',
    isComparison: true,
    comparedPrograms: ['BS Computer Science BSCS', 'BS Software Engineering BSSE'],
    status: 'supported',
  });

  assert.ok(Array.isArray(urduSuggestions));
  assert.ok(urduSuggestions.length >= 2 && urduSuggestions.length <= 4);
  assert.ok(urduSuggestions.some((s) => s.includes('BSCS') || s.includes('BSSE')));
  for (const s of urduSuggestions) {
    assert.equal(detectLanguage(s), 'roman_urdu');
  }
});

test('11. Multi-Turn Session Context Continuity with Comparison', () => {
  const history = [
    { role: 'user', content: 'BSCS vs BSSE' },
    { role: 'assistant', content: '| Detail | BSCS | BSSE |\n| Credit Hours | 134 | 140 |' },
  ];

  // Follow-up asking specifically about one of the programs
  const turn2 = contextualizeQuery('What is BSCS fee?', history);
  assert.equal(turn2.activeProgram, 'BS Computer Science BSCS');
  assert.equal(turn2.isFollowUp, false);
});

test('12. End-to-End API Integration - POST /api/chat/query Comparison Response', async () => {
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, resolve));
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const res = await fetch(`${baseUrl}/api/chat/query`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionId: `test_comp_${Date.now()}`,
        query: 'BSCS vs BSSE',
      }),
    });

    const data = await res.json();

    assert.equal(res.status, 200);
    assert.equal(data.success, true);
    assert.equal(data.isComparison, true);
    assert.ok(Array.isArray(data.comparedPrograms));
    assert.equal(data.comparedPrograms.length, 2);
    assert.equal(data.comparedPrograms[0], 'BS Computer Science BSCS');
    assert.equal(data.comparedPrograms[1], 'BS Software Engineering BSSE');

    // Verify response structure
    assert.ok(typeof data.answer === 'string' && data.answer.length > 0);
    assert.ok(Array.isArray(data.suggestions));
    assert.ok(data.suggestions.length >= 2 && data.suggestions.length <= 4);
    assert.ok(Array.isArray(data.sources));
    assert.ok(Array.isArray(data.citedSources));
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
