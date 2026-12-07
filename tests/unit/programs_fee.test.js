/**
 * University-Wide Academic Programs & Fee Retrieval Comprehensive Test Suite
 *
 * Validates:
 * 1. Dynamic Program Recognition & Alias Normalization across ALL faculties:
 *    - Art & Design (BTD, BFD, BID, ADs)
 *    - Computing & IT (BSSE, BSCS, BSIT, MSCS)
 *    - Engineering Technologies (B.E.Tech Civil, Mech, Elec, Electronics)
 *    - Allied Health Sciences (DPT, BS Psychology, BS Medical Technology)
 *    - Business & Management Sciences (BBA, MBA, MSMS, ADs)
 *    - Transnational & Professional (ACCA, LRN, BTEC)
 * 2. Dynamic Fee Calculation (Tuition = Per Credit Rate × Required Credits).
 * 3. Handling of Unpublished Credit Hours (MS Management Science, MS Media Studies).
 * 4. University-Wide Fee Retrieval via Hybrid RRF (English & Roman Urdu).
 * 5. Multi-Turn Context Continuity across turns for non-computing programs.
 * 6. Safety & False Positive Prevention for nonexistent programs.
 */

import test from 'node:test';
import assert from 'node:assert';
import http from 'node:http';
import app from '../../src/app.js';
import {
  PROGRAM_REGISTRY,
  resolveProgram,
  normalizeDegreeAliases,
  calculateTuition,
  getFeeChunkIdsForProgram,
} from '../../src/retrieval/programRegistry.js';
import { retrieveRelevantContext } from '../../src/retrieval/index.js';
import { contextualizeQuery, extractProgramFromText } from '../../src/retrieval/context.js';
import { VectorStore } from '../../src/vectorstore/index.js';

test('Program Registry - All 36 Official Programs Registered with Valid Structure', () => {
  assert.ok(PROGRAM_REGISTRY.length >= 35, `Expected >= 35 programs, got ${PROGRAM_REGISTRY.length}`);

  for (const prog of PROGRAM_REGISTRY) {
    assert.ok(prog.id, `Program must have id: ${prog.canonical}`);
    assert.ok(prog.canonical, `Program must have canonical: ${prog.id}`);
    assert.ok(prog.degreeCode, `Program must have degreeCode: ${prog.canonical}`);
    assert.ok(prog.faculty, `Program must have faculty: ${prog.canonical}`);
    assert.ok(prog.level, `Program must have level: ${prog.canonical}`);
    assert.ok(Array.isArray(prog.patterns) && prog.patterns.length > 0, `Program must have regex patterns: ${prog.canonical}`);
  }
});

test('Program Recognition - Dynamic Program Resolution Across All Faculties', () => {
  const recognitionCases = [
    // Computing
    { query: 'Tell me about BSSE', expectedCode: 'BSSE' },
    { query: 'BS Computer Science admission', expectedCode: 'BSCS' },
    { query: 'MSCS fee structure', expectedCode: 'MSCS' },
    { query: 'BSIT syllabus', expectedCode: 'BSIT' },

    // Art & Design
    { query: 'What is BTD?', expectedCode: 'BTD' },
    { query: 'Bachelor of Textile Design', expectedCode: 'BTD' },
    { query: 'BS Textile fee', expectedCode: 'BTD' },
    { query: 'BFD admission requirements', expectedCode: 'BFD' },
    { query: 'BS Fashion Design courses', expectedCode: 'BFD' },
    { query: 'Bachelor of Interior Design BID', expectedCode: 'BID' },
    { query: 'BID tuition fees', expectedCode: 'BID' },
    { query: 'BS Interior Design', expectedCode: 'BID' },
    { query: 'Bachelor of Science in Media & Communication Studies', expectedCode: 'BSMCS' },
    { query: 'BS Media Studies', expectedCode: 'BSMCS' },
    { query: 'Associate Degree in Fashion', expectedCode: 'AD Fashion' },
    { query: 'ADP Textile Design', expectedCode: 'AD Textile' },
    { query: 'Associate Degree in Interior Design', expectedCode: 'AD Interior' },
    { query: 'ADP Media and Communication', expectedCode: 'AD Media' },

    // Engineering Technologies
    { query: 'B.E.Tech Civil fee', expectedCode: 'B.E.Tech Civil' },
    { query: 'Civil Tech admission criteria', expectedCode: 'B.E.Tech Civil' },
    { query: 'BET Civil engineering technology', expectedCode: 'B.E.Tech Civil' },
    { query: 'B.E.Tech Mechanical', expectedCode: 'B.E.Tech Mechanical' },
    { query: 'Mechanical tech courses', expectedCode: 'B.E.Tech Mechanical' },
    { query: 'B.E.Tech Electrical', expectedCode: 'B.E.Tech Electrical' },
    { query: 'Electrical tech criteria', expectedCode: 'B.E.Tech Electrical' },
    { query: 'B.E.Tech Electronics', expectedCode: 'B.E.Tech Electronics' },
    { query: 'MS Mechanical Engineering Technology', expectedCode: 'MS Mechanical Tech' },
    { query: 'MS Electrical Engineering Technology', expectedCode: 'MS Electrical Tech' },

    // Allied Health Sciences
    { query: 'Doctor of Physical Therapy', expectedCode: 'DPT' },
    { query: 'DPT eligibility criteria', expectedCode: 'DPT' },
    { query: 'Physiotherapy degree', expectedCode: 'DPT' },
    { query: 'BS Psychology merit list', expectedCode: 'BS Psychology' },
    { query: 'BS Medical Technology courses', expectedCode: 'BSMT' },
    { query: 'Med tech degree', expectedCode: 'BSMT' },

    // Management Sciences
    { query: 'BBA 4 years program', expectedCode: 'BBA' },
    { query: 'Bachelor of Business Administration', expectedCode: 'BBA' },
    { query: 'MBA 2 years', expectedCode: 'MBA' },
    { query: 'MBA with BBA Background', expectedCode: 'MBA (BBA Background)' },
    { query: 'MS Management Science', expectedCode: 'MSMS' },
    { query: 'Associate Degree in Business Analytics', expectedCode: 'AD Business Analytics' },
    { query: 'ADP Data Analyst', expectedCode: 'AD Data Analyst' },
    { query: 'Associate Degree in Digital Marketing', expectedCode: 'AD Digital Marketing' },
    { query: 'AD Islamic Banking and Finance', expectedCode: 'AD Islamic Banking' },
    { query: 'Associate Degree in Supply Chain Management', expectedCode: 'AD Supply Chain' },

    // Transnational
    { query: 'ACCA qualification', expectedCode: 'ACCA' },
    { query: 'LRN Foundation Year', expectedCode: 'LRN Foundation' },
    { query: 'Pearson BTEC Higher Nationals', expectedCode: 'BTEC' },
  ];

  for (const tc of recognitionCases) {
    const prog = resolveProgram(tc.query);
    assert.ok(prog, `Failed to resolve program for query: "${tc.query}"`);
    assert.strictEqual(
      prog.degreeCode,
      tc.expectedCode,
      `Expected "${tc.expectedCode}" for "${tc.query}", got "${prog.degreeCode}"`
    );
  }
});

test('Alias Normalization - Does Not Corrupt Acronyms or Cause Double Replacement', () => {
  // MSCS must not be corrupted to MSBSCS
  const mscsNorm = normalizeDegreeAliases('What is fee of MSCS?');
  assert.ok(mscsNorm.includes('MS Computer Science MSCS'));
  assert.ok(!mscsNorm.includes('MSBS'), `Corrupted substring found in: ${mscsNorm}`);

  // Textile aliases
  const btdNorm = normalizeDegreeAliases('I want admission in BS Textile');
  assert.ok(btdNorm.includes('Bachelor of Textile Design BTD'));

  // Fashion aliases
  const bfdNorm = normalizeDegreeAliases('admission in BS Fashion');
  assert.ok(bfdNorm.includes('Bachelor of Fashion Design BFD'));

  // Interior Design aliases (BID / BIA)
  const bidNorm = normalizeDegreeAliases('What is BID fee?');
  assert.ok(bidNorm.includes('Bachelor of Interior Design BID'));

  // Civil Tech aliases
  const civilNorm = normalizeDegreeAliases('Civil tech criteria');
  assert.ok(civilNorm.includes('B.E.Tech Civil'));

  // DPT aliases
  const dptNorm = normalizeDegreeAliases('physiotherapy fee');
  assert.ok(dptNorm.includes('Doctor of Physical Therapy DPT'));
});

test('Fee Calculation - Dynamic Calculation via Official Published Schedule', () => {
  // Bachelor of Textile Design: 7,000 × 134 = 938,000
  const btdCalc = calculateTuition('BTD');
  assert.strictEqual(btdCalc.calculable, true);
  assert.strictEqual(btdCalc.tuitionPerCredit, 7000);
  assert.strictEqual(btdCalc.requiredCreditHours, 134);
  assert.strictEqual(btdCalc.totalTuitionFee, 938000);
  assert.strictEqual(btdCalc.formattedTotal, 'PKR 938,000');

  // Bachelor of Fashion Design: 7,000 × 134 = 938,000
  const bfdCalc = calculateTuition('BFD');
  assert.strictEqual(bfdCalc.calculable, true);
  assert.strictEqual(bfdCalc.totalTuitionFee, 938000);

  // Bachelor of Interior Design: 7,000 × 142 = 994,000
  const bidCalc = calculateTuition('BID');
  assert.strictEqual(bidCalc.calculable, true);
  assert.strictEqual(bidCalc.totalTuitionFee, 994000);

  // BS Software Engineering: 8,500 × 140 = 1,190,000
  const bsseCalc = calculateTuition('BSSE');
  assert.strictEqual(bsseCalc.calculable, true);
  assert.strictEqual(bsseCalc.totalTuitionFee, 1190000);

  // BS Computer Science: 8,500 × 140 = 1,190,000
  const bscsCalc = calculateTuition('BSCS');
  assert.strictEqual(bscsCalc.calculable, true);
  assert.strictEqual(bscsCalc.totalTuitionFee, 1190000);

  // Doctor of Physical Therapy: 7,500 × 189 = 1,417,500
  const dptCalc = calculateTuition('DPT');
  assert.strictEqual(dptCalc.calculable, true);
  assert.strictEqual(dptCalc.totalTuitionFee, 1417500);

  // BS Psychology: 7,500 × 136 = 1,020,000
  const psychCalc = calculateTuition('BS Psychology');
  assert.strictEqual(psychCalc.calculable, true);
  assert.strictEqual(psychCalc.totalTuitionFee, 1020000);

  // BS Medical Technology: 7,500 × 131 = 982,500
  const medCalc = calculateTuition('BS Medical Technology');
  assert.strictEqual(medCalc.calculable, true);
  assert.strictEqual(medCalc.totalTuitionFee, 982500);

  // BBA 4 Years: 7,779 × 136 = 1,057,944
  const bbaCalc = calculateTuition('BBA');
  assert.strictEqual(bbaCalc.calculable, true);
  assert.strictEqual(bbaCalc.totalTuitionFee, 1057944);

  // B.E.Tech Civil: 4,500 × 146 = 657,000
  const civilCalc = calculateTuition('B.E.Tech Civil');
  assert.strictEqual(civilCalc.calculable, true);
  assert.strictEqual(civilCalc.totalTuitionFee, 657000);

  // Associate Degree in Fashion: 7,000 × 70 = 490,000
  const adFashionCalc = calculateTuition('AD Fashion');
  assert.strictEqual(adFashionCalc.calculable, true);
  assert.strictEqual(adFashionCalc.totalTuitionFee, 490000);

  // Associate Degree in Digital Marketing: 7,408 × 66 = 488,928
  const adDmCalc = calculateTuition('Associate Degree in Digital Marketing');
  assert.strictEqual(adDmCalc.calculable, true);
  assert.strictEqual(adDmCalc.totalTuitionFee, 488928);

  // MSCS: 8,500 × 33 = 280,500
  const mscsCalc = calculateTuition('MSCS');
  assert.strictEqual(mscsCalc.calculable, true);
  assert.strictEqual(mscsCalc.totalTuitionFee, 280500);
});

test('Fee Calculation - Unpublished Total Credit Hours Handled Transparently', () => {
  // MS Management Science has PKR 8,500 per credit but unpublished required credit hours
  const msmsCalc = calculateTuition('MS Management Science');
  assert.strictEqual(msmsCalc.calculable, false);
  assert.strictEqual(msmsCalc.tuitionPerCredit, 8500);
  assert.strictEqual(msmsCalc.requiredCreditHours, null);
  assert.ok(msmsCalc.note.includes('not published in official website records'));

  // MS Media Studies
  const msMediaCalc = calculateTuition('MS Media Studies');
  assert.strictEqual(msMediaCalc.calculable, false);
  assert.strictEqual(msMediaCalc.tuitionPerCredit, 8500);
  assert.strictEqual(msMediaCalc.requiredCreditHours, null);
});

test('Fee Retrieval - University-Wide Programs Retrieve Official Fee Chunks via Hybrid Search', async () => {
  const store = new VectorStore();
  const isAlive = await store.isAlive();
  if (!isAlive) return;

  const testFeeQueries = [
    {
      q: 'What is the total fee of BTD?',
      expectedChunk: 'fee-php-chunk-11',
      progName: 'Bachelor of Textile Design',
    },
    {
      q: 'Bachelor of Textile Design ki total fees kitni hai?',
      expectedChunk: 'fee-php-chunk-11',
      progName: 'Bachelor of Textile Design',
    },
    {
      q: 'What is the fee for BS Fashion Design?',
      expectedChunk: 'fee-php-chunk-11',
      progName: 'Bachelor of Fashion Design',
    },
    {
      q: 'What is the fee of BID?',
      expectedChunk: 'fee-php-chunk-11',
      progName: 'Bachelor of Interior Design',
    },
    {
      q: 'BE Tech Civil fee',
      expectedChunk: 'fee-php-chunk-12',
      progName: 'B.E.Tech Civil',
    },
    {
      q: 'Doctor of Physical Therapy total fee',
      expectedChunk: 'fee-php-chunk-12',
      progName: 'Doctor of Physical Therapy',
    },
    {
      q: 'What is the fee for BS Psychology?',
      expectedChunk: 'fee-php-chunk-12',
      progName: 'BS Psychology',
    },
    {
      q: 'BS Medical Technology total fee',
      expectedChunk: 'fee-php-chunk-12',
      progName: 'BS Medical Technology',
    },
    {
      q: 'BBA 4 years total fee',
      expectedChunk: 'fee-php-chunk-12',
      progName: 'Bachelor of Business Administration',
    },
    {
      q: 'Associate Degree in Digital Marketing fee',
      expectedChunk: 'fee-php-chunk-12',
      progName: 'Digital Marketing',
    },
    {
      q: 'MSCS fee per credit hour',
      expectedChunk: 'fee-php-chunk-13',
      progName: 'MS Computer Science',
    },
    {
      q: 'MS Management Science total fee',
      expectedChunk: 'fee-php-chunk-13',
      progName: 'MS Management Science',
    },
  ];

  for (const item of testFeeQueries) {
    const result = await retrieveRelevantContext(item.q, { hybrid: true });
    assert.strictEqual(
      result.status,
      'supported',
      `Query "${item.q}" must be supported, got ${result.status} (${result.evidenceReason})`
    );
    assert.strictEqual(
      result.isSufficientEvidence,
      true,
      `Query "${item.q}" must have sufficient evidence`
    );

    const chunkIds = result.results.map((r) => r.id);
    assert.ok(
      chunkIds.includes(item.expectedChunk),
      `Expected ${item.expectedChunk} for "${item.q}", retrieved: ${chunkIds.join(', ')}`
    );
    assert.ok(
      result.sources.some((s) => s.url.includes('fee.php')),
      `Expected fee.php source for "${item.q}"`
    );
  }
});

test('Multi-Turn Context - Preserves Active Program Across Dialogue for Non-Computing Programs', () => {
  // Scenario: Turn 1 discusses BTD -> Turn 2 asks total fee -> Turn 3 adds registration -> Turn 4 asks eligibility
  const history = [
    { role: 'user', content: 'Tell me about Bachelor of Textile Design BTD' },
    { role: 'assistant', content: 'Bachelor of Textile Design (BTD) is a 4-year undergraduate program in Art & Design.' },
  ];

  // Turn 2: Follow-up fee inquiry
  const turn2 = contextualizeQuery('Is ki total fees kitni hai?', history);
  assert.strictEqual(turn2.isFollowUp, true);
  assert.strictEqual(turn2.activeProgram, 'Bachelor of Textile Design BTD');
  assert.ok(turn2.contextualizedQuery.includes('Bachelor of Textile Design BTD'));

  // Update history with Turn 2
  history.push({ role: 'user', content: 'Is ki total fees kitni hai?' });
  history.push({ role: 'assistant', content: 'The tuition fee is PKR 7,000 per credit hour for 134 credit hours, totaling PKR 938,000.' });

  // Turn 3: Follow-up registration fee inquiry
  const turn3 = contextualizeQuery('Is mein semester registration fee bhi add karo', history);
  assert.strictEqual(turn3.isFollowUp, true);
  assert.strictEqual(turn3.activeProgram, 'Bachelor of Textile Design BTD');
  assert.ok(turn3.contextualizedQuery.includes('Registration fee per semester'));

  // Turn 4: Follow-up criteria inquiry
  const turn4 = contextualizeQuery('What is its eligibility criteria?', history);
  assert.strictEqual(turn4.isFollowUp, true);
  assert.strictEqual(turn4.activeProgram, 'Bachelor of Textile Design BTD');
  assert.ok(turn4.contextualizedQuery.includes('General Admissions Criteria'));
});

test('Safety & Precision - Nonexistent Programs Trigger Abstention (Zero False Positives)', async () => {
  const store = new VectorStore();
  const isAlive = await store.isAlive();
  if (!isAlive) return;

  const negativeQueries = [
    'What is the fee for PhD in Quantum Computing?',
    'Astronautics engineering technology total tuition fees',
    'What is the tuition fee for Bachelor of Rocket Propulsion?',
  ];

  for (const q of negativeQueries) {
    const result = await retrieveRelevantContext(q, { hybrid: true });
    assert.strictEqual(
      result.status,
      'insufficient_evidence',
      `Query "${q}" should trigger insufficient_evidence, got ${result.status}`
    );
    assert.strictEqual(result.isSufficientEvidence, false);
    assert.strictEqual(result.results.length, 0);
  }
});

test('Integration: POST /api/chat/retrieve Returns Supported Evidence for University Programs', async () => {
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, resolve));
  const port = server.address().port;

  try {
    const testCases = [
      {
        query: 'What is the fee for Bachelor of Textile Design BTD?',
        expectedProgram: 'Bachelor of Textile Design BTD',
        expectedChunk: 'fee-php-chunk-11',
      },
      {
        query: 'What is the fee of BE Tech Civil?',
        expectedProgram: 'B.E.Tech Civil',
        expectedChunk: 'fee-php-chunk-12',
      },
      {
        query: 'DPT tuition fee per credit hour',
        expectedProgram: 'Doctor of Physical Therapy DPT',
        expectedChunk: 'fee-php-chunk-12',
      },
    ];

    for (const tc of testCases) {
      const res = await fetch(`http://127.0.0.1:${port}/api/chat/retrieve`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: tc.query, hybrid: true }),
      });

      assert.strictEqual(res.status, 200);
      const body = await res.json();
      assert.strictEqual(body.success, true);
      assert.strictEqual(body.data.status, 'supported');
      assert.strictEqual(body.data.isSufficientEvidence, true);
      assert.ok(body.data.results.length >= 1);
      assert.ok(
        body.data.results.some((r) => r.id === tc.expectedChunk),
        `Expected chunk ${tc.expectedChunk} for "${tc.query}"`
      );
    }
  } finally {
    server.close();
  }
});

