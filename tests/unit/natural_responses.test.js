import test from 'node:test';
import assert from 'node:assert/strict';
import {
  stripRepetitivePreamble,
  validateAndEnforceCitations,
  buildGroundedPrompt,
  generateAnswer,
  GROUNDED_SYSTEM_PROMPT,
} from '../../src/generation/index.js';

class MockLlmProvider {
  constructor(responseText) {
    this.responseText = responseText;
  }

  async generate() {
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

test('Natural Responses - Strip English Repetitive Preambles', () => {
  const cases = [
    {
      input: 'According to the official website of Indus University, the tuition fee for BS Textile Design is PKR 7,000 per credit hour.',
      expected: 'The tuition fee for BS Textile Design is PKR 7,000 per credit hour.',
    },
    {
      input: 'According to official records, the admission eligibility for BS Software Engineering is minimum 50% marks.',
      expected: 'The admission eligibility for BS Software Engineering is minimum 50% marks.',
    },
    {
      input: 'Based on the available official university records, undergraduate programs include BSCS, BSSE, and BTD.',
      expected: 'Undergraduate programs include BSCS, BSSE, and BTD.',
    },
    {
      input: 'Based on official Indus University records: Contact number is 021 34801430-35.',
      expected: 'Contact number is 021 34801430-35.',
    },
    {
      input: 'As per the official website of Indus University, the Main Campus is located in Gulshan-e-Iqbal, Karachi.',
      expected: 'The Main Campus is located in Gulshan-e-Iqbal, Karachi.',
    },
  ];

  for (const { input, expected } of cases) {
    const result = stripRepetitivePreamble(input);
    assert.equal(result, expected);
  }
});

test('Natural Responses - Strip Roman Urdu Repetitive Preambles', () => {
  const cases = [
    {
      input: 'Official Indus University website records ke mutabiq BS Textile Design (BTD) ki tuition fee PKR 7,000 per credit hour hai.',
      expected: 'BS Textile Design (BTD) ki tuition fee PKR 7,000 per credit hour hai.',
    },
    {
      input: 'Indus University mein official website records ke mutabiq bachelor programs yeh hain:\n- BS Software Engineering\n- BS Computer Science',
      expected: 'Bachelor programs yeh hain:\n- BS Software Engineering\n- BS Computer Science',
    },
    {
      input: 'Official website ke mutabiq iski eligibility minimum 50% marks hai.',
      expected: 'Iski eligibility minimum 50% marks hai.',
    },
    {
      input: 'Website records ke mutabiq, admission fee PKR 15,000 hai.',
      expected: 'Admission fee PKR 15,000 hai.',
    },
    {
      input: 'Indus University ke official records ke mutabiq classes September mein shuru hoti hain.',
      expected: 'Classes September mein shuru hoti hain.',
    },
  ];

  for (const { input, expected } of cases) {
    const result = stripRepetitivePreamble(input);
    assert.equal(result, expected);
  }
});

test('Natural Responses - Strip Urdu Script Repetitive Preambles', () => {
  const input = 'انڈس یونیورسٹی کی آفیشل ویب سائٹ کے ریکارڈ کے مطابق داخلے کے لیے 50 فیصد نمبر درکار ہیں۔';
  const expected = 'داخلے کے لیے 50 فیصد نمبر درکار ہیں۔';
  const result = stripRepetitivePreamble(input);
  assert.equal(result, expected);
});

test('Natural Responses - Preserve Legitimate Direct Answers Without Preambles', () => {
  const cases = [
    'Indus University mein yeh bachelor programs available hain:\n- BS Software Engineering\n- BS Computer Science',
    'The tuition fee for BS Textile Design (BTD) is PKR 7,000 per credit hour.',
    'BS Textile Design (BTD) ke liye minimum 50% marks in Intermediate ya equivalent qualification required hain.',
    'Contact number 021 34801430-35 hai.',
    'MS Management Science ki fee PKR 8,500 per credit hour hai. Lekin total credit hours publish nahi kiye gaye, is liye complete tuition fee calculate nahi ho sakti.',
  ];

  for (const text of cases) {
    const result = stripRepetitivePreamble(text);
    assert.equal(result, text);
  }
});

test('Natural Responses - Preserve Legitimate Abstention Statements', () => {
  const abstentions = [
    'The requested information could not be verified from official Indus University website records.',
    'Based on official Indus University website records, no sufficient evidence was found to answer this question.',
    'Official Indus University website records ke mutabiq is barey mein maloomat dastiyab nahi hain.',
    'انڈس یونیورسٹی کی آفیشل ویب سائٹ کے ریکارڈ کے مطابق اس بارے میں معلومات دستیاب نہیں ہیں۔',
  ];

  for (const text of abstentions) {
    const result = stripRepetitivePreamble(text);
    assert.equal(result, text, `Abstention statement should be preserved: "${text}"`);
  }
});

test('Natural Responses - validateAndEnforceCitations Strips Preambles and Appends Sources', () => {
  const rawModelAnswer =
    'According to the official website of Indus University, the tuition fee for BS Textile Design is PKR 7,000 per credit hour, with 134 total credit hours making the total tuition PKR 938,000.';

  const evidenceChunks = [
    {
      id: 'fee-btd-chunk',
      title: 'Fee Structure | Indus University',
      sourceUrl: 'https://www.indus.edu.pk/fee.php',
      text: 'BS Textile Design (BTD) tuition fee is PKR 7,000 per credit hour. Total credit hours: 134.',
      similarity: 0.85,
    },
  ];

  const result = validateAndEnforceCitations(rawModelAnswer, evidenceChunks, [], 'What is the fee for BTD?');

  // Verify repetitive preamble was stripped from the answer text
  assert.ok(
    !result.answer.toLowerCase().startsWith('according to'),
    `Answer should not start with "According to": "${result.answer}"`
  );
  assert.ok(
    result.answer.startsWith('The tuition fee for BS Textile Design is PKR 7,000 per credit hour'),
    `Answer should start directly with the fact: "${result.answer}"`
  );

  // Verify Sources block is cleanly appended at the end
  assert.ok(result.answer.includes('**Sources**'), 'Clean Sources section must be present at the end');
  assert.ok(
    result.answer.includes('1. Fee Structure | Indus University — [https://www.indus.edu.pk/fee.php](https://www.indus.edu.pk/fee.php)'),
    'Cited source must be formatted cleanly'
  );
  assert.equal(result.isClaimSupported, true);
});

test('Natural Responses - validateAndEnforceCitations with Roman Urdu Repetitive Preamble', () => {
  const rawModelAnswer =
    'Official Indus University website records ke mutabiq BS Textile Design (BTD) ki tuition fee PKR 7,000 per credit hour hai. Program ke 134 credit hours hain.';

  const evidenceChunks = [
    {
      id: 'fee-btd-chunk',
      title: 'Fee Structure | Indus University',
      sourceUrl: 'https://www.indus.edu.pk/fee.php',
      text: 'BS Textile Design (BTD) tuition fee is PKR 7,000 per credit hour. Total credit hours: 134.',
      similarity: 0.85,
    },
  ];

  const result = validateAndEnforceCitations(rawModelAnswer, evidenceChunks, [], 'BTD ki fee kitni hai?');

  assert.ok(
    !result.answer.toLowerCase().startsWith('official indus university'),
    `Answer should not start with "Official Indus University": "${result.answer}"`
  );
  assert.ok(
    result.answer.startsWith('BS Textile Design (BTD) ki tuition fee PKR 7,000 per credit hour hai'),
    `Answer should start directly with the program fee: "${result.answer}"`
  );
  assert.ok(result.answer.includes('**Sources**'));
});

test('Natural Responses - buildGroundedPrompt and System Prompt Contain Anti-Robotic Rules', () => {
  const prompt = buildGroundedPrompt('Indus mein bachelor programs konse hain?', [
    {
      id: 'course-chunk-1',
      title: 'Academic Programs | Indus University',
      sourceUrl: 'https://www.indus.edu.pk/course.php',
      text: 'Indus University offers BS Software Engineering, BS Computer Science, and BBA.',
    },
  ]);

  // Check system prompt instructions
  assert.ok(GROUNDED_SYSTEM_PROMPT.includes('DIRECT, NATURAL ANSWERS & NO REPETITIVE SOURCE PREAMBLES'));
  assert.ok(GROUNDED_SYSTEM_PROMPT.includes('Start immediately with the direct answer in the very first sentence'));
  assert.ok(GROUNDED_SYSTEM_PROMPT.includes('NEVER start responses with robotic source-attribution preambles'));
  assert.ok(GROUNDED_SYSTEM_PROMPT.includes('AVOID EXCESSIVE REPETITION OF UNIVERSITY NAME'));

  // Check user prompt instructions
  assert.ok(prompt.userPrompt.includes('Start directly with the answer in the first sentence'));
  assert.ok(prompt.userPrompt.includes('NEVER start with robotic source-attribution preambles'));
  assert.ok(prompt.userPrompt.includes('Avoid repetitive institutional naming'));
});

test('Natural Responses - End-to-End generateAnswer Strips Model Preamble and Returns Direct Response', async () => {
  const mockLlm = new MockLlmProvider(
    'Official Indus University website records ke mutabiq Indus University mein yeh bachelor programs available hain:\n- BS Software Engineering\n- BS Computer Science\n- BTD'
  );

  const mockRetrieval = {
    query: 'Indus mein bachelor programs konse hain?',
    status: 'supported',
    isSufficientEvidence: true,
    topSimilarity: 0.88,
    results: [
      {
        id: 'course-chunk-1',
        title: 'Academic Programs | Indus University',
        sourceUrl: 'https://www.indus.edu.pk/course.php',
        text: 'Indus University offers BS Software Engineering, BS Computer Science, and BTD.',
        similarity: 0.88,
      },
    ],
  };

  const response = await generateAnswer({
    query: 'Indus mein bachelor programs konse hain?',
    retrievalResult: mockRetrieval,
    options: { llmProvider: mockLlm },
  });

  assert.ok(
    !response.answer.toLowerCase().startsWith('official indus university'),
    `Response answer should have robotic preamble stripped: "${response.answer}"`
  );
  assert.ok(
    response.answer.startsWith('Indus University mein yeh bachelor programs available hain:') ||
      response.answer.startsWith('Yeh bachelor programs available hain:'),
    `Response answer should start directly: "${response.answer}"`
  );
  assert.ok(response.answer.includes('**Sources**'));
  assert.equal(response.status, 'supported');
  assert.equal(response.isSufficientEvidence, true);
});
