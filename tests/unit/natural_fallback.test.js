import test from 'node:test';
import assert from 'node:assert/strict';

import {
  generateIntelligentFallback,
  OFFICIAL_ADMISSION_CONTACTS,
  isAdmissionScheduleOrStatusQuery,
  isAdmissionRelatedQuery,
  extractUnknownTopic,
} from '../../src/retrieval/fallbackHandler.js';
import {
  isProgramFinderQuery,
  extractStudentProfile,
  matchProgramsForStudent,
} from '../../src/retrieval/programFinder.js';
import {
  contextualizeQuery,
  isGeneralAdmissionInquiryWithoutProgram,
} from '../../src/retrieval/context.js';
import { generateFollowUpSuggestions } from '../../src/retrieval/suggestionGenerator.js';
import { stripRepetitivePreamble, validateAndEnforceCitations } from '../../src/generation/citations.js';

test('Feature 4: Natural Responses & Intelligent Fallback Unit Tests', async (t) => {
  await t.test('Scenario 1: "I am interested in computer." detected as Program Finder query', () => {
    const q = 'I am interested in computer.';
    assert.strictEqual(isProgramFinderQuery(q), true, 'Should detect general computing interest');
    const profile = extractStudentProfile(q);
    assert.ok(profile.interests.includes('computing'), 'Should extract computing interest');
    const match = matchProgramsForStudent(profile);
    assert.strictEqual(match.hasFullProfile, false);
    assert.ok(match.exploratory.length > 0, 'Should return exploratory programs');
    const firstProg = match.exploratory[0];
    assert.strictEqual(firstProg.level, 'undergraduate', 'Should prioritize undergraduate BS programs');
    assert.ok(match.exploratory.some((p) => p.canonical.includes('Computer Science') || p.canonical.includes('BSCS')));
  });

  await t.test('Scenario 2: "I am interested in computer degree." detected as Program Finder query', () => {
    const q = 'I am interested in computer degree.';
    assert.strictEqual(isProgramFinderQuery(q), true);
    const profile = extractStudentProfile(q);
    assert.ok(profile.interests.includes('computing'));
    const match = matchProgramsForStudent(profile);
    assert.ok(match.exploratory.length > 0);
  });

  await t.test('Scenario 3: "I am interested in computer science." detected as Program Finder query', () => {
    const q = 'I am interested in computer science.';
    assert.strictEqual(isProgramFinderQuery(q), true);
    const profile = extractStudentProfile(q);
    assert.ok(profile.interests.includes('computing'));
  });

  await t.test('Scenario 4: "Does Indus offer PhD in Quantum Computing?" generates natural fallback and relevant suggestions', () => {
    const q = 'Does Indus offer PhD in Quantum Computing?';
    const { answer } = generateIntelligentFallback(q);
    assert.ok(answer.includes("I couldn't find confirmed information about"));
    assert.ok(answer.includes('Quantum Computing') || answer.includes('quantum computing'));
    assert.ok(!answer.startsWith('Based on official Indus University website records, no sufficient evidence was found in the indexed official website records to answer this query safely.'));

    const suggestions = generateFollowUpSuggestions({
      query: q,
      status: 'insufficient_evidence',
      isSufficientEvidence: false,
    });
    assert.ok(suggestions.length >= 2 && suggestions.length <= 4);
    assert.ok(suggestions.some((s) => s.toLowerCase().includes('computing') || s.toLowerCase().includes('bscs')));
    assert.ok(!suggestions.some((s) => s.toLowerCase().includes('quantum')), 'Must never hallucinate or suggest unverified quantum degree');
  });

  await t.test('Scenario 5: "What is the last date for admission?" generates verified admission contact details', () => {
    const q = 'What is the last date for admission?';
    assert.strictEqual(isAdmissionScheduleOrStatusQuery(q), true);
    const { answer } = generateIntelligentFallback(q);
    assert.ok(answer.includes('111-400-300'));
    assert.ok(answer.includes('admission@indus.edu.pk'));
    assert.ok(answer.includes('contact.php') || answer.includes('faq.php'));

    const suggestions = generateFollowUpSuggestions({
      query: q,
      status: 'insufficient_evidence',
      isSufficientEvidence: false,
    });
    assert.ok(suggestions.length >= 2);
    assert.ok(suggestions.some((s) => s.toLowerCase().includes('admissions office') || s.toLowerCase().includes('criteria') || s.toLowerCase().includes('admission form')));
  });

  await t.test('Scenario 6: "When will admissions open?" bypasses program clarification question', () => {
    const q = 'When will admissions open?';
    assert.strictEqual(isAdmissionScheduleOrStatusQuery(q), true);
    assert.strictEqual(isGeneralAdmissionInquiryWithoutProgram(q), false, 'Should NOT trigger program selection clarification for schedule queries');
  });

  await t.test('Scenario 7: Verified official admission contacts are defined and accurate', () => {
    assert.strictEqual(OFFICIAL_ADMISSION_CONTACTS.uan, '111-400-300');
    assert.strictEqual(OFFICIAL_ADMISSION_CONTACTS.phone, '021 34801430-35');
    assert.strictEqual(OFFICIAL_ADMISSION_CONTACTS.email, 'admission@indus.edu.pk');
    assert.strictEqual(OFFICIAL_ADMISSION_CONTACTS.contactUrl, 'https://www.indus.edu.pk/contact.php');
  });

  await t.test('Scenario 8: stripRepetitivePreamble removes robotic formulas', () => {
    const textWithPreamble = 'Based on official Indus University website records, BS Computer Science is a 4-year degree.';
    const stripped = stripRepetitivePreamble(textWithPreamble);
    assert.ok(!stripped.startsWith('Based on official Indus University website records'));
    assert.ok(stripped.includes('BS Computer Science is a 4-year degree'));
  });

  await t.test('Scenario 9: Follow-up "What is the duration of this program?" resolves active BSCS context', () => {
    const history = [
      { role: 'user', content: 'Tell me about BSCS.' },
      { role: 'assistant', content: 'BS Computer Science is offered by Faculty of Computing.' },
    ];
    const { contextualizedQuery, activeProgram, isFollowUp } = contextualizeQuery('What is the duration of this program?', history);
    assert.strictEqual(isFollowUp, true);
    assert.strictEqual(activeProgram, 'BS Computer Science BSCS');
    assert.ok(contextualizedQuery.includes('duration'));
    assert.ok(contextualizedQuery.includes('BS Computer Science'));
  });

  await t.test('Scenario 10: Follow-up "What is its fee?" resolves active BSCS context', () => {
    const history = [
      { role: 'user', content: 'Tell me about BSCS.' },
      { role: 'assistant', content: 'BS Computer Science is offered by Faculty of Computing.' },
    ];
    const { contextualizedQuery, activeProgram, isFollowUp } = contextualizeQuery('What is its fee?', history);
    assert.strictEqual(isFollowUp, true);
    assert.strictEqual(activeProgram, 'BS Computer Science BSCS');
    assert.ok(contextualizedQuery.includes('Fee structure'));
  });

  await t.test('Scenario 11: Multi-program follow-up disambiguation asks clarifying question', () => {
    const history = [
      { role: 'user', content: 'BSCS vs BSSE' },
      { role: 'assistant', content: 'Here is the comparison between BS Computer Science and BS Software Engineering.' },
    ];
    const ctx = contextualizeQuery('What is the duration of this program?', history);
    assert.strictEqual(ctx.needsClarification, true);
    assert.ok(ctx.clarificationMessage.includes('BS Computer Science'));
    assert.ok(ctx.clarificationMessage.includes('BS Software Engineering'));
  });

  await t.test('Scenario 12: Unknown non-admission question returns natural fallback and domain suggestions', () => {
    const q = 'Do you offer courses in astrophysics?';
    const { answer } = generateIntelligentFallback(q);
    assert.ok(answer.includes("I couldn't find confirmed information about"));
    assert.ok(answer.includes('astrophysics') || answer.includes('courses in astrophysics'));

    const suggestions = generateFollowUpSuggestions({
      query: q,
      status: 'insufficient_evidence',
      isSufficientEvidence: false,
    });
    assert.ok(suggestions.length >= 2);
    assert.ok(suggestions.some((s) => s.includes('programs') || s.includes('admissions office')));
    assert.ok(!suggestions.some((s) => s.toLowerCase().includes('astrophysics')), 'Must not hallucinate unverified topic');
  });

  await t.test('Regression: Admission fallback for "What is the last date for admission in 2026?" contains no unverified disclaimer', () => {
    const q = 'What is the last date for admission in 2026?';
    const { answer, sources } = generateIntelligentFallback(q);
    assert.ok(!answer.includes('Unverified from indexed web content'), 'Should not contain generic unverified disclaimer');
    assert.ok(!answer.includes('This response could not be conclusively verified'), 'Should not contain conclusively verified disclaimer');
    assert.ok(answer.includes('I couldn\'t find the confirmed last date for admissions in 2026'));
    assert.ok(answer.includes('111-400-300'));
    assert.ok(answer.includes('admission@indus.edu.pk'));
    assert.ok(answer.includes('contact.php'));
    assert.ok(sources.length > 0, 'Should preserve authentic sources');
  });

  await t.test('Regression: Non-admission fallback contains no unverified disclaimer', () => {
    const queries = [
      'Does Indus offer PhD in Quantum Computing?',
      'Do you have a campus in Antarctica?',
      'Who teaches advanced astrophysics?',
    ];
    for (const q of queries) {
      const { answer } = generateIntelligentFallback(q);
      assert.ok(!answer.includes('Unverified from indexed web content'), `Should not contain disclaimer for "${q}"`);
      assert.ok(!answer.includes('This response could not be conclusively verified'), `Should not contain conclusively verified for "${q}"`);
      assert.ok(!answer.includes('Please confirm with the relevant department or admissions office'), `Should not contain boilerplate for "${q}"`);
      assert.ok(answer.includes("I couldn't find confirmed information about"));
    }
  });

  await t.test('Regression: validateAndEnforceCitations post-processing strips unverified disclaimers if generated by model', () => {
    const rawAnswerWithDisclaimer = [
      "I couldn't find confirmed information about PhD in Quantum Computing at Indus University.",
      "",
      "Unverified from indexed web content: This response could not be conclusively verified from indexed university web documents. Please confirm with the relevant department or admissions office."
    ].join('\n');

    const result = validateAndEnforceCitations(rawAnswerWithDisclaimer, [], [], 'Does Indus offer PhD in Quantum Computing?');
    assert.ok(!result.answer.includes('Unverified from indexed web content'), 'Post-processing must strip generic disclaimer');
    assert.ok(!result.answer.includes('conclusively verified'), 'Post-processing must strip conclusively verified clause');
    assert.strictEqual(
      result.answer,
      "I couldn't find confirmed information about PhD in Quantum Computing at Indus University."
    );
  });
});
