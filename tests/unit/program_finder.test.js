/**
 * University-Wide Program Finder Comprehensive Test Suite (Feature 3)
 *
 * Validates:
 * 1. Deterministic Student Profile Extraction (Marks, percentage, groups, additional maths, interests).
 * 2. Intermediate Marks Fraction Math (e.g. 550/1100 = 50%).
 * 3. Program Finder Intent Detection & Exclusion Boundaries (greetings, comparisons, single-program fee/criteria).
 * 4. Multi-Category Eligibility Matching Engine:
 *    - Eligible (52% Pre-Engineering -> BSCS/BSSE/BSIT/BBA eligible; BE/DPT ineligible)
 *    - Conditional (Pre-Medical applying for Computing requires Additional Mathematics)
 *    - Ineligible (Percentage below threshold or disallowed qualification group)
 *    - Exploratory (Academic interests provided without marks/group -> clarification requested)
 * 5. Retrieval Integration & Criteria Chunk Injection.
 * 6. Query Contextualization & Multi-Turn Profile Accumulation.
 * 7. Grounded Prompt Instructions (Section 15).
 * 8. Smart Follow-Up Suggestions for Program Finder.
 * 9. End-to-End API Integration (POST /api/chat/query).
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import app from '../../src/app.js';
import {
  PROGRAM_REGISTRY,
  PROGRAM_ELIGIBILITY,
  resolveProgram,
} from '../../src/retrieval/programRegistry.js';
import {
  QUALIFICATION_GROUPS,
  extractStudentProfile,
  isProgramFinderQuery,
  matchProgramsForStudent,
  getCriteriaChunkIdsForPrograms,
} from '../../src/retrieval/programFinder.js';
import {
  detectQueryIntent,
  retrieveRelevantContext,
  formulateEmbeddingQuery,
  evaluateEvidenceSufficiency,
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

test('1. Structured Eligibility Metadata in PROGRAM_REGISTRY', () => {
  assert.ok(PROGRAM_REGISTRY.length >= 36, 'Should have at least 36 programs');

  // Verify all 36 programs have eligibility metadata attached
  for (const prog of PROGRAM_REGISTRY) {
    assert.ok(prog.eligibility, `Program ${prog.id} must have eligibility metadata`);
    assert.ok(Array.isArray(prog.eligibility.disciplines), `${prog.id} must have disciplines array`);
    assert.ok(Array.isArray(prog.eligibility.acceptedGroups), `${prog.id} must have acceptedGroups array`);
  }

  // Spot-check key programs
  const bscs = PROGRAM_REGISTRY.find((p) => p.id === 'bscs');
  assert.equal(bscs.eligibility.minPercentage, 50);
  assert.ok(bscs.eligibility.acceptedGroups.includes('pre_engineering'));
  assert.ok(bscs.eligibility.acceptedGroups.includes('ics'));
  const bscsPreMedCond = bscs.eligibility.conditionalRequirements.find((c) => c.group === 'pre_medical');
  assert.ok(bscsPreMedCond, 'BSCS must require Additional Mathematics for Pre-Medical');

  const beElec = PROGRAM_REGISTRY.find((p) => p.id === 'be-electrical');
  assert.equal(beElec.eligibility.minPercentage, 50);
  assert.ok(beElec.eligibility.acceptedGroups.includes('pre_engineering'));

  const dpt = PROGRAM_REGISTRY.find((p) => p.id === 'dpt');
  assert.equal(dpt.eligibility.minPercentage, 60);
  assert.ok(dpt.eligibility.acceptedGroups.includes('pre_medical'));
});

test('2. Deterministic Student Profile Extraction', () => {
  // Direct percentage and group in English
  const p1 = extractStudentProfile('My Intermediate percentage is 52% and I studied Pre-Engineering.');
  assert.equal(p1.percentage, 52);
  assert.equal(p1.qualificationGroup, 'pre_engineering');

  // Marks fraction calculation (550 / 1100 = 50%)
  const p2 = extractStudentProfile('I got 550/1100 marks in FSC Pre-Medical with additional maths.');
  assert.equal(p2.obtainedMarks, 550);
  assert.equal(p2.totalMarks, 1100);
  assert.equal(p2.percentage, 50);
  assert.equal(p2.qualificationGroup, 'pre_medical');
  assert.equal(p2.hasAdditionalMaths, true);

  // ICS and computing interest in English
  const p3 = extractStudentProfile('I have done ICS. I am interested in computing. Suggest suitable programs.');
  assert.equal(p3.qualificationGroup, 'ics');
  assert.ok(p3.interests.includes('computing'));

  // Roman Urdu interest extraction
  const p4 = extractStudentProfile('mujhe designing mein interest hai, Indus mein konsa program choose karun?');
  assert.ok(p4.interests.includes('design'));

  // 45% marks in Intermediate
  const p5 = extractStudentProfile('I got 45% in Intermediate. Which Indus programs are available for me?');
  assert.equal(p5.percentage, 45);

  // Multi-turn context accumulation
  const history = [
    { role: 'user', content: 'I completed my FSC Pre-Medical with 65%.' },
    { role: 'assistant', content: 'Did you study Additional Mathematics?' },
  ];
  const p6 = extractStudentProfile('Yes, I did additional maths', history);
  assert.equal(p6.percentage, 65);
  assert.equal(p6.qualificationGroup, 'pre_medical');
  assert.equal(p6.hasAdditionalMaths, true);
});

test('3. Program Finder Intent Detection & Safety Boundaries', () => {
  // Positive Program Finder queries
  assert.equal(isProgramFinderQuery('My Intermediate percentage is 52% and I studied Pre-Engineering. Which programs can I apply for?'), true);
  assert.equal(isProgramFinderQuery('I have done ICS. I am interested in computing. Suggest suitable programs.'), true);
  assert.equal(isProgramFinderQuery('I got 45% in Intermediate. Which Indus programs are available for me?'), true);
  assert.equal(isProgramFinderQuery('mujhe designing mein interest hai, Indus mein konsa program choose karun?'), true);
  assert.equal(isProgramFinderQuery('Intermediate mein 52% hain, Pre-Engineering ki hai, konsa program mil sakta hai?'), true);

  // Negative boundaries: Must NOT intercept greetings
  assert.equal(isProgramFinderQuery('hello, how are you?'), false);
  assert.equal(isProgramFinderQuery('Assalam o alaikum'), false);

  // Negative boundaries: Must NOT intercept program comparisons (Feature 2)
  assert.equal(isProgramFinderQuery('BSCS vs BSSE compare fees'), false);
  assert.equal(isProgramFinderQuery('BTD vs BID mein kya farq hai?'), false);

  // Negative boundaries: Must NOT intercept single-program fee queries
  assert.equal(isProgramFinderQuery('BSSE ki fees kitni hai?'), false);
  assert.equal(isProgramFinderQuery('What is the tuition fee for BSCS?'), false);

  // Negative boundaries: Must NOT intercept single-program criteria queries
  assert.equal(isProgramFinderQuery('What is the criteria of BSSE?'), false);
  assert.equal(isProgramFinderQuery('BS Software Engineering ki eligibility kya hai?'), false);
});

test('4. Eligibility Matching Engine - 52% Pre-Engineering', () => {
  const profile = {
    percentage: 52,
    obtainedMarks: null,
    totalMarks: null,
    qualificationGroup: 'pre_engineering',
    rawGroup: 'Pre-Engineering',
    hasAdditionalMaths: null,
    interests: [],
    qualificationLevel: 'intermediate',
  };

  const results = matchProgramsForStudent(profile);

  // Computing (BSCS, BSSE, BSIT) require 50% -> Must be ELIGIBLE
  const eligibleIds = results.eligible.map((p) => p.id);
  assert.ok(eligibleIds.includes('bscs'), 'BSCS must be eligible for 52% Pre-Engineering');
  assert.ok(eligibleIds.includes('bsse'), 'BSSE must be eligible for 52% Pre-Engineering');
  assert.ok(eligibleIds.includes('bsit'), 'BSIT must be eligible for 52% Pre-Engineering');

  // Business & Design require 45-50% -> Must be ELIGIBLE
  assert.ok(eligibleIds.includes('bba-4yr'), 'BBA must be eligible for 52% Pre-Engineering');
  assert.ok(eligibleIds.includes('btd'), 'BTD must be eligible for 52% Pre-Engineering');

  // BE Electrical requires 50% in Pre-Engineering -> Must be ELIGIBLE
  assert.ok(eligibleIds.includes('be-electrical'), 'BE Electrical requires 50%, must be eligible at 52%');

  // DPT requires 60% in Pre-Medical -> Must be INELIGIBLE
  const ineligibleIds = results.ineligible.map((p) => p.id);
  assert.ok(ineligibleIds.includes('dpt'), 'DPT requires 60% in Pre-Medical, must be ineligible at 52% Pre-Engineering');
  assert.ok(ineligibleIds.includes('bs-med-tech'), 'BS Medical Technology requires Pre-Medical');
});

test('5. Eligibility Matching Engine - ICS with Computing Interest', () => {
  const profile = {
    percentage: 55,
    obtainedMarks: null,
    totalMarks: null,
    qualificationGroup: 'ics',
    rawGroup: 'ICS',
    hasAdditionalMaths: null,
    interests: ['computing'],
    qualificationLevel: 'intermediate',
  };

  const results = matchProgramsForStudent(profile);

  // Computing programs must be eligible and prioritized
  const eligibleIds = results.eligible.map((p) => p.id);
  assert.ok(eligibleIds.includes('bscs'), 'BSCS must be eligible for ICS');
  assert.ok(eligibleIds.includes('bsse'), 'BSSE must be eligible for ICS');
  assert.ok(eligibleIds.includes('bsit'), 'BSIT must be eligible for ICS');

  // Top eligible programs should be computing
  assert.equal(results.eligible[0].id === 'bscs' || results.eligible[0].id === 'bsse', true);
});

test('6. Eligibility Matching Engine - Pre-Medical Conditional Rules', () => {
  // Case A: Pre-Medical without stating Additional Maths
  const profileNoMaths = {
    percentage: 65,
    obtainedMarks: null,
    totalMarks: null,
    qualificationGroup: 'pre_medical',
    rawGroup: 'Pre-Medical',
    hasAdditionalMaths: null,
    interests: ['computing'],
    qualificationLevel: 'intermediate',
  };

  const resultsNoMaths = matchProgramsForStudent(profileNoMaths);
  const condIds = resultsNoMaths.conditionallyEligible.map((p) => p.id);
  assert.ok(condIds.includes('bscs'), 'BSCS must be conditionally eligible for Pre-Medical without maths specified');
  assert.ok(condIds.includes('bsse'), 'BSSE must be conditionally eligible for Pre-Medical without maths specified');
  assert.ok(resultsNoMaths.conditionallyEligible[0].condition.includes('Additional Mathematics'));

  // Case B: Pre-Medical WITH Additional Maths
  const profileWithMaths = {
    percentage: 65,
    obtainedMarks: null,
    totalMarks: null,
    qualificationGroup: 'pre_medical',
    rawGroup: 'Pre-Medical',
    hasAdditionalMaths: true,
    interests: ['computing'],
    qualificationLevel: 'intermediate',
  };

  const resultsWithMaths = matchProgramsForStudent(profileWithMaths);
  const eligibleWithMaths = resultsWithMaths.eligible.map((p) => p.id);
  assert.ok(eligibleWithMaths.includes('bscs'), 'BSCS must be directly eligible when Additional Maths is satisfied');
  assert.ok(eligibleWithMaths.includes('bsse'), 'BSSE must be directly eligible when Additional Maths is satisfied');
});

test('7. Eligibility Matching Engine - 45% Threshold Programs', () => {
  const profile45 = {
    percentage: 45,
    obtainedMarks: null,
    totalMarks: null,
    qualificationGroup: 'arts',
    rawGroup: 'Arts / Humanities',
    hasAdditionalMaths: null,
    interests: [],
    qualificationLevel: 'intermediate',
  };

  const results = matchProgramsForStudent(profile45);
  const eligibleIds = results.eligible.map((p) => p.id);

  // Computing requires 50% -> Ineligible
  const ineligibleIds = results.ineligible.map((p) => p.id);
  assert.ok(ineligibleIds.includes('bscs') || ineligibleIds.includes('bsse'));

  // 45% threshold programs (e.g. Design, Associate Degrees) should be eligible
  assert.ok(eligibleIds.includes('btd') || eligibleIds.includes('bid') || eligibleIds.includes('bfd') || eligibleIds.includes('ada'));
});

test('8. Eligibility Matching Engine - Exploratory Mode (Interests Only)', () => {
  const profileExploratory = {
    percentage: null,
    obtainedMarks: null,
    totalMarks: null,
    qualificationGroup: null,
    rawGroup: null,
    hasAdditionalMaths: null,
    interests: ['design'],
    qualificationLevel: null,
  };

  const results = matchProgramsForStudent(profileExploratory);
  assert.equal(results.needsClarification, true);
  assert.ok(results.exploratory.length > 0, 'Must return exploratory design programs');
  const exploratoryIds = results.exploratory.map((p) => p.id);
  assert.ok(exploratoryIds.includes('btd') || exploratoryIds.includes('bid') || exploratoryIds.includes('bfd'));
  assert.ok(results.clarificationQuestion.includes('Intermediate percentage'));
});

test('9. Query Intent Detection & Contextualization', () => {
  const q1 = 'My Intermediate percentage is 52% and I studied Pre-Engineering. Which programs can I apply for?';
  const intent1 = detectQueryIntent(q1);
  assert.equal(intent1.intent, 'program_finder');

  const ctx1 = contextualizeQuery(q1);
  assert.equal(ctx1.isProgramFinder, true);
  assert.equal(ctx1.activeProgram, 'Program Finder');
  assert.equal(ctx1.studentProfile.percentage, 52);
  assert.equal(ctx1.studentProfile.qualificationGroup, 'pre_engineering');

  const embQuery = formulateEmbeddingQuery(q1);
  assert.ok(embQuery.includes('Admission Eligibility Criteria'));
});

test('10. Criteria Chunk Injection for Retrieval', () => {
  const matched = [
    { id: 'bscs', criteriaChunkId: 'criteria-php-chunk-7' },
    { id: 'be-electrical', criteriaChunkId: 'criteria-php-chunk-9' },
  ];
  const chunkIds = getCriteriaChunkIdsForPrograms(matched);
  assert.ok(chunkIds.includes('criteria-php-chunk-0'));
  assert.ok(chunkIds.includes('criteria-php-chunk-7'));
  assert.ok(chunkIds.includes('criteria-php-chunk-9'));
});

test('11. Grounded System Prompt - Section 15 Verification', () => {
  assert.ok(GROUNDED_SYSTEM_PROMPT.includes('15. UNIVERSITY-WIDE PROGRAM FINDER & ELIGIBILITY MATCHING:'));
  assert.ok(GROUNDED_SYSTEM_PROMPT.includes('Eligible Programs'));
  assert.ok(GROUNDED_SYSTEM_PROMPT.includes('Conditionally Eligible Programs'));
  assert.ok(GROUNDED_SYSTEM_PROMPT.includes('Additional Mathematics'));
  assert.ok(GROUNDED_SYSTEM_PROMPT.includes('Ineligible Programs'));

  const groundedPrompt = buildGroundedPrompt(
    'My Intermediate percentage is 52% and I studied Pre-Engineering. Which programs can I apply for?',
    [
      {
        id: 'criteria-php-chunk-7',
        title: 'General Admissions Criteria | Indus University',
        sourceUrl: 'https://www.indus.edu.pk/criteria.php',
        text: 'BSCS & BS Software Engineering: Minimum 50% in Pre-Engineering, ICS, or Pre-Medical with Additional Maths.',
      },
    ]
  );
  assert.ok(groundedPrompt.userPrompt.includes('Program Finder'));
});

test('12. Smart Follow-Up Suggestions for Program Finder', () => {
  // English suggestions
  const suggEng = generateFollowUpSuggestions({
    query: 'My Intermediate percentage is 52% and I studied Pre-Engineering. Which programs can I apply for?',
    isProgramFinder: true,
  });
  assert.ok(suggEng.length >= 2 && suggEng.length <= 4);
  assert.ok(suggEng.some((s) => s.includes('BS Software Engineering') || s.includes('apply')));

  // Roman Urdu suggestions
  const suggUrdu = generateFollowUpSuggestions({
    query: 'mujhe designing mein interest hai, Indus mein konsa program choose karun?',
    isProgramFinder: true,
  });
  assert.ok(suggUrdu.length >= 2 && suggUrdu.length <= 4);
  assert.ok(suggUrdu.some((s) => s.includes('BS') || s.includes('Admission') || s.includes('scholarship') || s.includes('Maths')));
});

test('13. End-to-End API Integration - POST /api/chat/query', async () => {
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, resolve));
  const port = server.address().port;

  try {
    const postData = JSON.stringify({
      query: 'My Intermediate percentage is 52% and I studied Pre-Engineering. Which programs can I apply for?',
    });

    const resData = await new Promise((resolve, reject) => {
      const req = http.request(
        {
          hostname: '127.0.0.1',
          port,
          path: '/api/chat/query',
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Content-Length': Buffer.byteLength(postData),
          },
        },
        (res) => {
          let body = '';
          res.on('data', (chunk) => (body += chunk));
          res.on('end', () => resolve({ statusCode: res.statusCode, body: JSON.parse(body) }));
        }
      );
      req.on('error', reject);
      req.write(postData);
      req.end();
    });

    assert.equal(resData.statusCode, 200);
    assert.equal(resData.body.success, true);
    assert.equal(resData.body.isProgramFinder, true);
    assert.ok(resData.body.studentProfile);
    assert.equal(resData.body.studentProfile.percentage, 52);
    assert.equal(resData.body.studentProfile.qualificationGroup, 'pre_engineering');
    assert.ok(resData.body.answer.length > 50);
    assert.ok(Array.isArray(resData.body.suggestions));
    assert.ok(resData.body.suggestions.length >= 2);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
