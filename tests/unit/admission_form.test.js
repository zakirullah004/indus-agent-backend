import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import app from '../../src/app.js';
import {
  retrieveRelevantContext,
  isAdmissionApplicationQuery,
  isCapabilityQuery,
} from '../../src/retrieval/index.js';
import { extractTextFromHtml } from '../../src/extractor/index.js';
import { validateAndEnforceCitations } from '../../src/generation/citations.js';
import { generateAnswer } from '../../src/generation/index.js';
import { defaultSessionManager } from '../../src/retrieval/context.js';

test('Admission Form & Online Inquiry - Intent Detection', () => {
  const applicationQueries = [
    'Is there any application form for admission?',
    'How can I apply for BS Software Engineering?',
    'Where can I apply online?',
    'Can I fill the admission form online?',
    'Is the admission form available on your website?',
    'Kya admission ka online form available hai?',
    'Admission ke liye apply kahan se karna hai?',
    'Kya main online admission apply kar sakta hoon?',
    'Is there any application form for BS Software Engineering admission?',
    'How can I apply for BBA admission?',
    'What is the admission form fee?',
  ];

  for (const q of applicationQueries) {
    assert.strictEqual(
      isAdmissionApplicationQuery(q),
      true,
      `"${q}" must be detected as an admission application query`
    );
  }

  // Factual degree/fee queries must not be hijacked
  assert.strictEqual(isAdmissionApplicationQuery('What is the BSSE fee?'), false);
  assert.strictEqual(isAdmissionApplicationQuery('What is the admission eligibility for BSCS?'), false);
  assert.strictEqual(isAdmissionApplicationQuery('Where is the campus located?'), false);
});

test('Admission Form & Online Inquiry - Link Extraction & Citation Preservation', () => {
  const sampleHtml = `
  <main>
    <h2>Frequently Asked Questions (FAQ)</h2>
    <p>The online link is open, kindly visit at <a href="http://inquiry.induscms.com:81/ords/r/erasoft/a200/login">Online Inquiry Form</a></p>
    <p>Fill the online inquiry form via “<a href="http://inquiry.induscms.com:81/ords/r/erasoft/a200/login">APPLY FOR ADMISSION</a>” tab available at the website but for admission form you must visit the campus.</p>
  </main>
  `;

  const extracted = extractTextFromHtml(sampleHtml, 'https://www.indus.edu.pk/faq.php');
  assert.ok(
    extracted.text.includes('[Online Inquiry Form](http://inquiry.induscms.com:81/ords/r/erasoft/a200/login)'),
    'Link to Online Inquiry Form must be extracted and preserved in Markdown format'
  );
  assert.ok(
    extracted.text.includes('[APPLY FOR ADMISSION](http://inquiry.induscms.com:81/ords/r/erasoft/a200/login)'),
    'Link to Apply For Admission must be extracted and preserved in Markdown format'
  );

  // Citation validator must preserve the verified inquiry portal URL
  const mockChunks = [
    {
      sourceUrl: 'https://www.indus.edu.pk/faq.php',
      title: 'Do You Have Questions? Enrolling For New Session! | Indus University',
      text: 'Fill the online inquiry form via Apply for Admission tab. For admission form visit the campus at cost Rs. 2000.',
    },
  ];

  const answerWithLink =
    'You can start here: [Online Inquiry Form](http://inquiry.induscms.com:81/ords/r/erasoft/a200/login). Official source: [Admission FAQs](https://www.indus.edu.pk/faq.php)';

  const validated = validateAndEnforceCitations(answerWithLink, mockChunks, [
    { title: 'Admission FAQs', url: 'https://www.indus.edu.pk/faq.php' },
  ]);

  assert.ok(
    validated.answer.includes('http://inquiry.induscms.com:81/ords/r/erasoft/a200/login'),
    'Verified inquiry portal URL must not be stripped by citation validator'
  );
  assert.strictEqual(validated.hasHallucinatedUrls, false);
});

test('Admission Form & Online Inquiry - Retrieval Returns Supported Evidence', async () => {
  const testQueries = [
    'Is there any application form for admission?',
    'Where can I apply online?',
    'Can I fill the admission form online?',
    'Is the admission form available on your website?',
  ];

  for (const q of testQueries) {
    const ret = await retrieveRelevantContext(q, { topK: 5 });
    assert.strictEqual(ret.status, 'supported', `Query "${q}" must have status supported`);
    assert.strictEqual(ret.isSufficientEvidence, true, `Query "${q}" must have sufficient evidence`);
    assert.ok(ret.results.length > 0);

    const hasFaqEvidence = ret.results.some(
      (c) => c.sourceUrl.includes('faq.php') || c.sourceUrl.includes('admission.php')
    );
    assert.ok(hasFaqEvidence, `Query "${q}" must retrieve faq.php or admission.php`);
  }
});

test('Admission Form & Online Inquiry - Roman Urdu Queries Retrieve Evidence Without Failure', async () => {
  const romanUrduQueries = [
    'Kya admission ka online form available hai?',
    'Admission ke liye apply kahan se karna hai?',
    'Kya main online admission apply kar sakta hoon?',
  ];

  for (const q of romanUrduQueries) {
    const ret = await retrieveRelevantContext(q, { topK: 5 });
    assert.strictEqual(ret.status, 'supported', `Roman Urdu query "${q}" must be supported`);
    assert.strictEqual(ret.isSufficientEvidence, true, `Roman Urdu query "${q}" must have sufficient evidence`);
    assert.ok(
      ret.results.some((c) => c.sourceUrl.includes('faq.php')),
      `Roman Urdu query "${q}" must include faq.php`
    );
  }
});

test('Admission Form - BS Software Engineering & BBA Program Context Retrieval', async () => {
  // 1. BS Software Engineering
  const bsseRet = await retrieveRelevantContext('Is there any application form for BS Software Engineering admission?', {
    topK: 5,
  });
  assert.strictEqual(bsseRet.status, 'supported');
  assert.strictEqual(bsseRet.isSufficientEvidence, true);
  assert.ok(bsseRet.results.some((c) => c.sourceUrl.includes('faq.php')));
  assert.ok(bsseRet.results.some((c) => c.sourceUrl.includes('criteria.php')));

  // 2. BBA
  const bbaRet = await retrieveRelevantContext('How can I apply for BBA admission?', {
    topK: 5,
  });
  assert.strictEqual(bbaRet.status, 'supported');
  assert.strictEqual(bbaRet.isSufficientEvidence, true);
  assert.ok(bbaRet.results.some((c) => c.sourceUrl.includes('faq.php')));
  assert.ok(bbaRet.results.some((c) => c.sourceUrl.includes('criteria.php') || c.sourceUrl.includes('fms.php')));
});

test('Admission Form - Distinction Between Online Inquiry and Formal Admission Form', async () => {
  const query = 'Is there any application form for BS Software Engineering admission?';
  const ret = await retrieveRelevantContext(query, { topK: 5 });

  class MockLlmProvider {
    async generate() {
      return {
        text: `Yes! Indus University provides an Online Inquiry Form for BS Software Engineering admission through its Apply for Admission section.

1. Open the official Admission page.
2. Select Apply Now / Online Inquiry Form.
3. Submit your basic information.
4. An Admission Officer will contact you after submission.

Please note that the formal admission form is separate. According to the university FAQ, you must visit the campus to obtain it. Its listed fee is PKR 2,000.

You can start here: [Online Inquiry Form](http://inquiry.induscms.com:81/ords/r/erasoft/a200/login)

**Sources**
1. Do You Have Questions? Enrolling For New Session! | Indus University — [https://www.indus.edu.pk/faq.php](https://www.indus.edu.pk/faq.php)`,
        model: 'mock-gemini',
        durationMs: 15,
      };
    }
  }

  const genResult = await generateAnswer({
    query,
    contextualizedQuery: query,
    history: [],
    retrievalResult: ret,
    options: {
      llmProvider: new MockLlmProvider(),
    },
  });

  assert.strictEqual(genResult.status, 'supported');
  assert.strictEqual(genResult.isSufficientEvidence, true);

  const ans = genResult.answer.toLowerCase();

  // 1. Mentions Online Inquiry Form
  assert.ok(
    ans.includes('online inquiry') || ans.includes('inquiry form'),
    'Answer must mention the Online Inquiry Form'
  );

  // 2. Mentions Campus Visit for formal admission form
  assert.ok(
    ans.includes('campus') || ans.includes('visit'),
    'Answer must explain that the formal admission form requires visiting the campus'
  );

  // 3. Mentions PKR 2,000 / Rs. 2000 cost
  assert.ok(
    ans.includes('2,000') || ans.includes('2000'),
    'Answer must mention the PKR 2,000 formal form cost'
  );

  // 4. Mentions BS Software Engineering context
  assert.ok(
    ans.includes('software') || ans.includes('bsse'),
    'Answer must preserve the BS Software Engineering program context'
  );

  // 5. Preserves verified online inquiry portal link
  assert.ok(
    genResult.answer.includes('http://inquiry.induscms.com:81/ords/r/erasoft/a200/login'),
    'Must include the verified inquiry portal link'
  );

  // 6. Must NOT claim that AI directly processes or submits the form
  assert.strictEqual(
    ans.includes('i have submitted') || ans.includes('i will submit your application'),
    false,
    'Must not falsely claim external action execution'
  );
});

test('Safety: Capability Queries vs Factual Inquiries Boundary', () => {
  // Capability request to directly submit form must be caught by capability handler with "No,"
  const capQuery = isCapabilityQuery('Can you process my application form directly?');
  assert.ok(capQuery);
  assert.strictEqual(capQuery.type, 'submit_process_application');
  assert.strictEqual(capQuery.supported, false);

  // Factual admission application inquiries must proceed to RAG (null capability match)
  assert.strictEqual(isCapabilityQuery('Is there any application form for admission?'), null);
  assert.strictEqual(isCapabilityQuery('How can I apply for BS Software Engineering?'), null);
  assert.strictEqual(isCapabilityQuery('Where can I apply online?'), null);
  assert.strictEqual(isCapabilityQuery('Kya admission ka online form available hai?'), null);
});

test('Integration: POST /api/chat/query returns grounded admission application answer', async () => {
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, resolve));
  const port = server.address().port;

  const testSessionId = `test_adm_${Date.now()}`;

  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/chat/query`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionId: testSessionId,
        query: 'Is there any application form for BS Software Engineering admission?',
      }),
    });

    assert.strictEqual(res.status, 200);
    const body = await res.json();

    assert.strictEqual(body.success, true);
    assert.strictEqual(body.status, 'supported');
    assert.strictEqual(body.isSufficientEvidence, true);
    assert.ok(body.answer.length > 50);

    const lowerAns = body.answer.toLowerCase();
    assert.ok(
      lowerAns.includes('inquiry') || lowerAns.includes('online'),
      'Must explain online inquiry form'
    );
    assert.ok(
      lowerAns.includes('campus') || lowerAns.includes('visit'),
      'Must explain campus visit requirement for formal form'
    );
    assert.ok(
      lowerAns.includes('2,000') || lowerAns.includes('2000'),
      'Must mention PKR 2,000 form fee'
    );

    // Citations must include official website sources
    assert.ok(
      body.sources.some((s) => s.url.includes('faq.php') || s.url.includes('admission.php') || s.url.includes('criteria.php')),
      'Response must cite official website sources'
    );
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
