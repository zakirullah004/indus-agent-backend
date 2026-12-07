import test from 'node:test';
import assert from 'node:assert/strict';
import { contextualizeQuery, extractProgramFromText, isTopicSwitch, isFollowUpQuery } from '../../src/retrieval/context.js';
import { retrieveRelevantContext } from '../../src/retrieval/index.js';
import { generateAnswer, validateAndEnforceCitations, buildGroundedPrompt } from '../../src/generation/index.js';

test('Task 8.7.13 - Unit: extractProgramFromText correctly identifies diverse program variations', () => {
  assert.strictEqual(extractProgramFromText('What is the fee of BSSE?'), 'BS Software Engineering BSSE');
  assert.strictEqual(extractProgramFromText('bs se ki overall fees?'), 'BS Software Engineering BSSE');
  assert.strictEqual(extractProgramFromText('BSCS ke total credits ki fees?'), 'BS Computer Science BSCS');
  assert.strictEqual(extractProgramFromText('tell me about bba fee'), 'Bachelor of Business Administration BBA');
  assert.strictEqual(extractProgramFromText('dpt total cost'), 'Doctor of Physical Therapy DPT');
  assert.strictEqual(extractProgramFromText('MS Computer Science fee structure'), 'MS Computer Science MSCS');
  assert.strictEqual(extractProgramFromText('MS Management Science'), 'MS Management Science');
  assert.strictEqual(extractProgramFromText('Where is the campus located?'), null);
});

test('Task 8.7.13 - Unit: isTopicSwitch distinguishes general institutional queries from program queries', () => {
  assert.strictEqual(isTopicSwitch('Where is the campus located?'), true);
  assert.strictEqual(isTopicSwitch('Who is the Vice Chancellor?'), true);
  assert.strictEqual(isTopicSwitch('What is the admissions phone number?'), true);
  assert.strictEqual(isTopicSwitch('hostel facility available hai?'), true);

  // Continuity pronouns must not trigger topic switch
  assert.strictEqual(isTopicSwitch('is degree ke liye campus kahan hai?'), false);
  assert.strictEqual(isTopicSwitch('Total kitni hogi?'), false);
  assert.strictEqual(isTopicSwitch('Registration bhi add karo'), false);
});

test('Task 8.7.13 - Unit: isFollowUpQuery detects elliptical follow-ups', () => {
  assert.strictEqual(isFollowUpQuery('Total kitni hogi?'), true);
  assert.strictEqual(isFollowUpQuery('Registration bhi add karo'), true);
  assert.strictEqual(isFollowUpQuery('140 credits ki total fees'), true);
  assert.strictEqual(isFollowUpQuery('poori degree ki fees'), true);
  assert.strictEqual(isFollowUpQuery('duration kitni hai?'), true);
  assert.strictEqual(isFollowUpQuery('What is the fee of BSSE?'), false); // Has explicit program
});

test('Task 8.7.13 - Unit: contextualizeQuery correctly resolves multi-turn conversation context', () => {
  const history = [
    { role: 'user', content: 'What is the fee of BSSE?' },
    { role: 'assistant', content: 'The tuition fee for BS Software Engineering (BSSE) is PKR 8,500 per credit hour.' },
  ];

  // Turn 2: Total kitni hogi?
  const turn2 = contextualizeQuery('Total kitni hogi?', history);
  assert.strictEqual(turn2.isFollowUp, true);
  assert.strictEqual(turn2.activeProgram, 'BS Software Engineering BSSE');
  assert.ok(turn2.contextualizedQuery.includes('BS Software Engineering BSSE'));
  assert.ok(turn2.contextualizedQuery.includes('Total kitni hogi?'));

  // Turn 3: Registration bhi add karo
  const historyTurn2 = [
    ...history,
    { role: 'user', content: 'Total kitni hogi?' },
    { role: 'assistant', content: 'Total Tuition Fee for 140 credit hours is PKR 1,190,000.' },
  ];
  const turn3 = contextualizeQuery('Registration bhi add karo', historyTurn2);
  assert.strictEqual(turn3.isFollowUp, true);
  assert.strictEqual(turn3.activeProgram, 'BS Software Engineering BSSE');
  assert.ok(turn3.contextualizedQuery.includes('Registration fee per semester'));
  assert.ok(turn3.contextualizedQuery.includes('BS Software Engineering BSSE'));

  // Turn 4: Context switch to BBA
  const turn4 = contextualizeQuery('What about BBA?', historyTurn2);
  assert.strictEqual(turn4.activeProgram, 'Bachelor of Business Administration BBA');
  assert.strictEqual(turn4.isTopicSwitch, false);
  assert.ok(!turn4.contextualizedQuery.includes('BSSE'));

  // Turn 5: Topic switch to campus location
  const turn5 = contextualizeQuery('Where is the campus located?', historyTurn2);
  assert.strictEqual(turn5.isTopicSwitch, true);
  assert.strictEqual(turn5.activeProgram, null);
  assert.strictEqual(turn5.contextualizedQuery, 'Where is the campus located?');
});

test('Task 8.7.13 - Unit: validateAndEnforceCitations strips inline [Source N] and builds clean Sources section', () => {
  const mockChunks = [
    {
      sourceUrl: 'https://www.indus.edu.pk/fee.php',
      title: 'Fee Structure & Scholarship Policy Fall 2026 | Indus University',
      text: 'Bachelor of Science Software Engineering (BSSE) | PKR. 8,500/- | 15 | 140',
    },
    {
      sourceUrl: 'https://www.indus.edu.pk/fee.php',
      title: 'Fee Structure & Scholarship Policy Fall 2026 | Indus University',
      text: 'Registration Fee Per Semester | PKR. 9,500/-\nDegree Fee | PKR. 25,000/-',
    },
  ];

  const rawModelAnswer = `**Total BSSE Tuition Fee**

- Fee per credit hour: PKR 8,500 [Source 1]
- Total credit hours: 140 [Source 1]
- Calculation: 8,500 × 140

**Total Tuition Fee: PKR 11,90,000**

**Additional Charges**
- Registration: PKR 9,500 per semester [Source 2]
- Degree fee: PKR 25,000 [Source 2]`;

  const validated = validateAndEnforceCitations(rawModelAnswer, mockChunks, [
    { url: 'https://www.indus.edu.pk/fee.php', title: 'Fee Structure & Scholarship Policy Fall 2026 | Indus University' },
  ]);

  // Must not have any inline [Source N] tags in the body
  assert.ok(!validated.answer.includes('[Source 1]'), 'Must strip inline [Source 1]');
  assert.ok(!validated.answer.includes('[Source 2]'), 'Must strip inline [Source 2]');

  // Must contain one clean unified Sources section
  assert.ok(validated.answer.includes('**Sources**'), 'Must contain clean **Sources** heading');
  assert.ok(
    validated.answer.includes('1. Fee Structure & Scholarship Policy Fall 2026 | Indus University — [https://www.indus.edu.pk/fee.php](https://www.indus.edu.pk/fee.php)'),
    'Must include unique title and clickable markdown URL'
  );

  // Must deduplicate duplicate URL entries (both chunks are from fee.php)
  const matches = validated.answer.match(/https:\/\/www\.indus\.edu\.pk\/fee\.php/g) || [];
  // In markdown link [url](url), the url appears twice per single source line
  assert.strictEqual(matches.length, 2, 'Must contain exactly 1 unique source line for fee.php');
});

test('Task 8.7.13 - Integration: Retrieval for 140 credit hours retrieves fee-php-chunk-12', async () => {
  const res = await retrieveRelevantContext('140 credit hours ki total fees kitni hain?', { hybrid: true });
  assert.strictEqual(res.status, 'supported');
  assert.strictEqual(res.isSufficientEvidence, true);
  assert.ok(res.topSimilarity >= 0.48);
  const chunkIds = res.results.map((r) => r.id);
  assert.ok(chunkIds.includes('fee-php-chunk-12'), 'Must retrieve official fee structure table chunk');
});

test('Task 8.7.13 - Integration: Retrieval for registration fee retrieves fee-php-chunk-14', async () => {
  const res = await retrieveRelevantContext('registration fees kitni ha', { hybrid: true });
  assert.strictEqual(res.status, 'supported');
  assert.strictEqual(res.isSufficientEvidence, true);
  assert.ok(res.results.some((r) => r.id === 'fee-php-chunk-14'));
});

test('Task 8.7.13 - Integration: Contextualized query for Turn 3 (Registration bhi add karo) preserves support', async () => {
  const history = [
    { role: 'user', content: 'What is the fee of BSSE?' },
    { role: 'assistant', content: 'The tuition fee for BS Software Engineering (BSSE) is PKR 8,500 per credit hour.' },
    { role: 'user', content: 'Total kitni hogi?' },
    { role: 'assistant', content: 'Total Tuition Fee: PKR 11,90,000 for 140 credit hours.' },
  ];

  const contextualized = contextualizeQuery('Registration bhi add karo', history);
  const res = await retrieveRelevantContext(contextualized.contextualizedQuery, { hybrid: true });

  assert.strictEqual(res.status, 'supported', 'Turn 3 must be supported without insufficient_evidence rejection');
  assert.strictEqual(res.isSufficientEvidence, true);
  assert.ok(res.results.some((r) => r.id === 'fee-php-chunk-14'));
});
