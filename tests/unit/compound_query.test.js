/**
 * Compound Query Decomposition, Multi-Intent Retrieval & Partial Grounding Tests
 * Verifies general-purpose handling of multi-part queries across campus location, facilities,
 * fees, eligibility, scholarships, leadership, contact, and unsupported partial clauses.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import app from '../../src/app.js';
import { decomposeCompoundQuery, classifyTopicCategory, retrieveRelevantContext } from '../../src/retrieval/index.js';
import { generateAnswer } from '../../src/generation/index.js';
import { closeDb } from '../../src/db/mongoClient.js';

test.after(async () => {
  await closeDb();
});

test('Compound Query Decomposer - Splits true multi-intent queries and preserves comparison / program finder / single-topic boundaries', () => {
  // 1. Default suggested question (campus location + facilities)
  const q1 = decomposeCompoundQuery('Where is the campus located and what facilities are available?');
  assert.equal(q1.isCompound, true);
  assert.equal(q1.subQueries.length, 2);
  assert.equal(q1.subQueries[0].category, 'location');
  assert.equal(q1.subQueries[1].category, 'facilities');
  assert.ok(/indus university/i.test(q1.subQueries[1].query));

  // 2. Noun-phrase multi-attribute with shared program context
  const q2 = decomposeCompoundQuery('What are the admission criteria and fee structure for BS Computer Science?');
  assert.equal(q2.isCompound, true);
  assert.equal(q2.subQueries.length, 2);
  assert.equal(q2.subQueries[0].category, 'eligibility');
  assert.equal(q2.subQueries[1].category, 'fee');
  assert.ok(q2.subQueries[0].query.includes('BS Computer Science'));
  assert.ok(q2.subQueries[1].query.includes('BS Computer Science'));

  // 3. Preserves synonymous phrase without unnecessary splitting
  const qSameTopic = decomposeCompoundQuery('What are the admission requirements and eligibility criteria for BSSE?');
  assert.equal(qSameTopic.isCompound, false);

  // 4. Bypass guards: comparisons, program finder, and Feature 5 multi-degree offering checks
  assert.equal(decomposeCompoundQuery('Compare BSCS and BSSE fee structure').isCompound, false);
  assert.equal(decomposeCompoundQuery('I have 68% in Pre-Engineering, which programs can I apply for?').isCompound, false);
  assert.equal(decomposeCompoundQuery('Does Indus offer BSCS and PhD in Artificial Intelligence?').isCompound, false);

  // 5. Pronoun entity inheritance for foreign unverified entities
  const qForeign = decomposeCompoundQuery('Does Indus University have a campus in London and what is its hostel fee?');
  assert.equal(qForeign.isCompound, true);
  assert.ok(/london/i.test(qForeign.subQueries[1].query), 'Follow-up pronoun clause must inherit London entity');

  assert.equal(classifyTopicCategory('Where is the campus located?'), 'location');
  assert.equal(classifyTopicCategory('What facilities are available?'), 'facilities');
});

test('Retrieval - Standalone campus location & facilities queries both succeed with grounded sources', async () => {
  for (const q of [
    'Where is the Main Campus located?',
    'Where is the campus located?',
    'What facilities are available at Indus University?',
    'What facilities are available on campus?',
  ]) {
    const ret = await retrieveRelevantContext(q, { hybrid: true });
    assert.equal(ret.status, 'supported', `Expected supported for "${q}", got ${ret.status}: ${ret.evidenceReason}`);
    assert.equal(ret.isSufficientEvidence, true);
    assert.ok(ret.results.length > 0);
  }
});

test('Retrieval - Multi-part compound queries (10+ regression cases) retrieve balanced evidence for all supported clauses', async () => {
  const fullySupportedCases = [
    {
      query: 'Where is the campus located and what facilities are available?',
      expectedUrlFragments: ['contact.php', 'dee.php'],
    },
    {
      query: 'What are the admission criteria and fee structure for BS Computer Science?',
      expectedUrlFragments: ['criteria.php', 'fee.php'],
    },
    {
      query: 'Who is the Vice Chancellor and what is the official contact number?',
      expectedUrlFragments: ['contact.php'],
    },
    {
      query: 'How can I apply for admission and what documents are required?',
      expectedUrlFragments: ['faq.php'],
    },
    {
      query: 'What scholarships are available and what is the fee structure for BS Software Engineering?',
      expectedUrlFragments: ['fee.php'],
    },
    {
      query: 'Where is Education City campus located and what is the Gulshan campus address?',
      expectedUrlFragments: ['educationcity.php', 'contact.php'],
    },
    {
      query: 'What is the fee per credit hour of BBA and what is its eligibility criteria?',
      expectedUrlFragments: ['fee.php', 'criteria.php'],
    },
    {
      query: 'What laboratories and facilities are offered in Electrical Engineering and where is the campus located?',
      expectedUrlFragments: ['dee.php', 'contact.php'],
    },
  ];

  for (const tc of fullySupportedCases) {
    const ret = await retrieveRelevantContext(tc.query, { hybrid: true });
    assert.equal(
      ret.status,
      'supported',
      `Expected supported for "${tc.query}", got ${ret.status} (${ret.evidenceReason})`
    );
    assert.equal(ret.isSufficientEvidence, true);
    assert.ok(!ret.evidenceDetails?.isPartialCompoundQuery, `Expected full support for "${tc.query}"`);
    const retrievedUrls = ret.results.map((r) => r.sourceUrl || '').join(' ');
    for (const frag of tc.expectedUrlFragments) {
      assert.ok(retrievedUrls.includes(frag), `Expected URL fragment "${frag}" for "${tc.query}", got: ${retrievedUrls}`);
    }
  }
});

test('Retrieval & Generation - Partial compound queries answer supported parts and disclose unconfirmed parts', async () => {
  const partialQueries = [
    'Where is the campus located and are hostel facilities available?',
    'Where is the campus located and what is the cafeteria menu?',
    'Where is the campus located and when is the admission deadline for Fall 2026?',
  ];

  for (const q of partialQueries) {
    const ret = await retrieveRelevantContext(q, { hybrid: true });
    assert.equal(ret.status, 'supported');
    assert.equal(ret.isSufficientEvidence, true);
    assert.equal(ret.evidenceDetails?.isPartialCompoundQuery, true, `Expected partial compound flag for "${q}"`);
    assert.ok(ret.evidenceDetails.supportedSubQueries.length >= 1);
    assert.ok(ret.evidenceDetails.unsupportedSubQueries.length >= 1);

    // Deterministic mock verifying partial generation metadata & citation preservation
    const mockGen = await generateAnswer({
      query: q,
      retrievalResult: ret,
      options: {
        llmProvider: {
          generate: async ({ userPrompt }) => {
            assert.ok(userPrompt.includes('COMPOUND PARTIAL EVIDENCE GUIDANCE'));
            return {
              text: 'The Main Campus is located at ST-2D, Block-17, Gulshan-e-Iqbal, Karachi. However, confirmed details for the remaining part were not found in official records.',
              model: 'mock-partial-verifier',
              durationMs: 5,
            };
          },
        },
      },
    });
    assert.equal(mockGen.status, 'partially_supported');
    assert.equal(mockGen.isSufficientEvidence, false);
    assert.ok(mockGen.citedSources.length > 0);
  }

  // Also test partial generation when retrieval returns context chunks for both halves (e.g. fee + unverified HoD)
  const hodCompound = 'What is the fee of BS Computer Science and who is the Head of Computing Department?';
  const hodRet = await retrieveRelevantContext(hodCompound, { hybrid: true });
  assert.equal(hodRet.status, 'supported');
  const hodGen = await generateAnswer({
    query: hodCompound,
    retrievalResult: hodRet,
    options: {
      llmProvider: {
        generate: async () => ({
          text: 'The tuition fee for BS Computer Science is PKR 8,500 per credit hour. However, confirmed information regarding the Head of Computing Department was not found in official records.',
          model: 'mock-partial-hod',
          durationMs: 5,
        }),
      },
    },
  });
  assert.equal(hodGen.status, 'partially_supported');
  assert.equal(hodGen.isSufficientEvidence, false);
  assert.ok(hodGen.citedSources.some((s) => s.url.includes('fee.php')));
});

test('Retrieval & Generation - Fully unsupported compound queries reject cleanly without hallucination', async () => {
  const unsupportedCompound = 'Does Indus University have a campus in London and what is its hostel fee?';
  const ret = await retrieveRelevantContext(unsupportedCompound, { hybrid: true });
  assert.equal(ret.status, 'insufficient_evidence');
  assert.equal(ret.isSufficientEvidence, false);
  assert.equal(ret.results.length, 0);

  const gen = await generateAnswer({
    query: unsupportedCompound,
    retrievalResult: ret,
    options: { useNaturalFallback: true },
  });
  assert.equal(gen.status, 'insufficient_evidence');
  assert.equal(gen.isSufficientEvidence, false);
});

test('Chat API Integration - Default suggested campus + facilities query returns supported answer with verified sources', async () => {
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  try {
    const res = await fetch(`${baseUrl}/api/chat/query`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        query: 'Where is the campus located and what facilities are available?',
      }),
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.success, true);
    assert.equal(body.status, 'supported');
    assert.equal(body.isSufficientEvidence, true);
    assert.ok(/gulshan|karachi/i.test(body.answer), 'Answer must address campus location');
    assert.ok(/lab|facilit|simulation|research/i.test(body.answer), 'Answer must address facilities');
    assert.ok(Array.isArray(body.citedSources) && body.citedSources.length >= 2);
    assert.ok(
      body.citedSources.every((s) => typeof s.url === 'string' && s.url.startsWith('https://www.indus.edu.pk/')),
      'All citations must point to real official retrieved Indus University URLs'
    );
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
