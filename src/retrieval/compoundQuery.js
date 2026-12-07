/**
 * General-Purpose Compound Query Decomposition Module
 *
 * Splits multi-part student queries (e.g. "Where is the campus located and what facilities are available?"
 * or "What are the admission criteria and fee structure for BS Computer Science?") into independent
 * sub-queries so retrieval and grounding verify each requested information part without diluting
 * dense similarity scores or discarding partially supported queries.
 */
import { resolveProgram, extractMultiplePrograms, verifyDegreeOffering } from './programRegistry.js';
import { isProgramFinderQuery } from './programFinder.js';

const COMPARISON_PHRASE_PATTERN =
  /\b(?:vs\.?|versus|v\/s|compare|comparing|comparison|comparative|difference|differences|farq|muwazna|taqabul|which\s+(?:one\s+)?is\s+better)\b|موازنہ|فرق/i;

const MAX_COMPOUND_SUBQUERIES = 3;

const TOPIC_CATEGORY_RULES = [
  {
    category: 'location',
    pattern: /\b(?:campuses?|campus\s+location|located?|location|locations|address(?:es)?|where|kahan|kidhar|gulshan|education\s+city|gadap)\b/i,
  },
  {
    category: 'facilities',
    pattern: /\b(?:facilit(?:y|ies)|laborator(?:y|ies)|labs?|librar(?:y|ies)|classrooms?|studios?|recreational|infrastructure|equipment|auditorium|hostels?|cafeteria|canteen|transport|shuttle|gym|sports)\b/i,
  },
  {
    category: 'fee',
    pattern: /\b(?:fees?|tuition|dues?|charges?|rate|rates|cost|expenses?|fee\s+structure|payable|registration|kharch[aeiou]?)\b/i,
  },
  {
    category: 'eligibility',
    pattern: /\b(?:eligib(?:le|ility)|criteria|requirements?|minimum\s+marks?|percentage|marks?|qualification|passing)\b/i,
  },
  {
    category: 'scholarship',
    pattern: /\b(?:scholarships?|waivers?|concessions?|discounts?|financial\s+(?:aid|assistance)|maaf)\b/i,
  },
  {
    category: 'admission_application',
    pattern: /\b(?:how\s+(?:can\s+i|to)\s+apply|apply\s+(?:online|for\s+admission)|admission\s+form|application\s+(?:form|process)|online\s+inquiry|deadline|last\s+date|schedule|admissions?\s+open)\b/i,
  },
  {
    category: 'documents',
    pattern: /\b(?:documents?|certificates?|transcripts?|marksheets?|cnic|attested)\b/i,
  },
  {
    category: 'duration',
    pattern: /\b(?:duration|how\s+long|credit\s+hours?|credits?|semesters?|years?)\b/i,
  },
  {
    category: 'contact',
    pattern: /\b(?:contacts?|phone|telephone|email|uan|helpline|number|call|rabta)\b/i,
  },
  {
    category: 'leadership',
    pattern: /\b(?:vice\s*chancellor|vc|chancellor|rector|patron|registrar|dean|head\s+of|hod|founder|academic\s+council|board\s+of\s+governors)\b/i,
  },
  {
    category: 'catalog',
    pattern: /\b(?:programs?|programmes?|degrees?|courses?)\s+(?:offered|available|list)\b/i,
  },
  {
    category: 'examination',
    pattern: /\b(?:exam|exams|examination|grading|gpa|cgpa|transcript\s+fee)\b/i,
  },
];

const PROGRAM_SCOPED_CATEGORIES = new Set([
  'fee',
  'eligibility',
  'scholarship',
  'admission_application',
  'documents',
  'duration',
  'facilities',
  'general',
]);

/**
 * Classifies a clause or query into a primary topical domain.
 *
 * @param {string} text
 * @returns {string}
 */
export function classifyTopicCategory(text) {
  if (!text || typeof text !== 'string') return 'general';
  for (const rule of TOPIC_CATEGORY_RULES) {
    if (rule.pattern.test(text)) {
      return rule.category;
    }
  }
  return 'general';
}

/**
 * Normalizes a standalone sub-query fragment and inherits shared institutional or program context.
 *
 * @param {string} rawClause
 * @param {object} context
 * @returns {string}
 */
function finalizeSubQuery(rawClause, context) {
  let text = (rawClause || '')
    .replace(/^[,;&\s]+|[,;&\s]+$/g, '')
    .replace(/^(?:and|aur|also|or)\s+/i, '')
    .trim();

  if (!text) return '';

  // Remove dangling trailing conjunctions left over from clause splitting
  text = text.replace(/\s+(?:and|or|aur)\s*$/i, '').trim();

  const category = classifyTopicCategory(text);
  const hasIndus = /\b(?:indus|iu)\b/i.test(text);
  const hasCampus = /\b(?:campus|campuses)\b/i.test(text);
  const clauseProg = resolveProgram(text);

  // Propagate parent program only onto program-relevant clauses lacking a program mention
  if (!clauseProg && context.sharedProgram && PROGRAM_SCOPED_CATEGORIES.has(category)) {
    const cleanTarget = text.replace(/\?+$/, '').replace(/\bits\b/gi, 'the').replace(/\s+/g, ' ').trim();
    text = `${cleanTarget} for ${context.sharedProgram}`;
  }

  // Inherit unknown external location/entity tokens when a follow-up clause relies on pronouns ("its", "there")
  if (
    context.clause1UnknownTokens.length > 0 &&
    /\b(?:its|their|there|that\s+campus|this\s+campus|uski|uska)\b/i.test(text) &&
    !context.clause1UnknownTokens.some((tok) => text.toLowerCase().includes(tok))
  ) {
    const cleanTarget = text.replace(/\?+$/, '').trim();
    text = `${cleanTarget} (${context.clause1UnknownTokens.join(' ')})`;
  }

  // Inherit institutional anchor if parent referenced Indus University or campus
  if (!hasIndus && !hasCampus && !clauseProg) {
    if (context.parentHasCampus && category === 'facilities') {
      const cleanTarget = text.replace(/\?+$/, '').trim();
      text = `${cleanTarget} on campus at Indus University`;
    } else if (context.parentHasIndus || context.parentHasCampus) {
      const cleanTarget = text.replace(/\?+$/, '').trim();
      text = `${cleanTarget} at Indus University`;
    }
  } else if (hasCampus && !hasIndus && context.parentHasIndus) {
    const cleanTarget = text.replace(/\?+$/, '').trim();
    text = `${cleanTarget} at Indus University`;
  }

  if (!/[?؟]$/.test(text)) {
    text = `${text}?`;
  }

  return text.charAt(0).toUpperCase() + text.slice(1);
}

/**
 * Attempts to split single-verb noun-phrase compound attribute queries such as:
 * "What are the admission criteria and fee structure for BS Computer Science?"
 * Only splits when the two halves represent distinct topical categories.
 *
 * @param {string} cleanedQuery
 * @returns {string[] | null}
 */
function splitNounPhraseCompound(cleanedQuery) {
  const match = cleanedQuery.match(
    /^((?:what|tell\s+me|share|give\s+me|list|explain|provide)?(?:\s+(?:is|are|about))?(?:\s+the)?\s+)(.+?)\s+(?:and|&|aur)\s+(.+?)(\s+(?:for|of|in|at|regarding|about)\s+[^?]+)?\??$/i
  );

  if (!match) return null;

  const prefix = (match[1] || '').trim();
  const partA = (match[2] || '').trim();
  const partB = (match[3] || '').trim();
  const sharedSuffix = (match[4] || '').trim();

  if (!partA || !partB || partA.length < 3 || partB.length < 3) return null;

  // Never split degree names (e.g. "Business Administration and Finance")
  if (resolveProgram(`${partA} and ${partB}`) && !resolveProgram(partA)) {
    return null;
  }

  const catA = classifyTopicCategory(partA);
  const catB = classifyTopicCategory(partB);

  // Require at least one recognized domain category and two distinct categories
  if ((catA === 'general' && catB === 'general') || catA === catB) {
    return null;
  }

  const qPrefixA = prefix || 'What is';
  const qPrefixB = /^(?:what\s+(?:is|are)|tell\s+me)/i.test(prefix) ? 'What is' : qPrefixA;
  const suffix = sharedSuffix ? ` ${sharedSuffix}` : '';

  return [
    `${qPrefixA} ${partA}${suffix}`.replace(/\s+/g, ' ').trim(),
    `${qPrefixB} ${partB}${suffix}`.replace(/\s+/g, ' ').trim(),
  ];
}

/**
 * Decomposes a multi-part user query into independent sub-queries when compound intents exist.
 * Preserves comparison queries, program-finder queries, and multi-degree offering checks untouched.
 *
 * @param {string} query
 * @returns {{ isCompound: boolean, subQueries: Array<{ query: string, category: string }> }}
 */
export function decomposeCompoundQuery(query, options = {}) {
  if (!query || typeof query !== 'string') {
    return { isCompound: false, subQueries: [] };
  }

  const cleaned = query.replace(/\s+/g, ' ').trim();
  if (cleaned.length < 8) {
    return { isCompound: false, subQueries: [{ query: cleaned, category: classifyTopicCategory(cleaned) }] };
  }

  // Bypass dedicated single-pass handlers (Program Comparison & Program Finder)
  if (
    options.isComparison ||
    COMPARISON_PHRASE_PATTERN.test(cleaned) ||
    isProgramFinderQuery(cleaned)
  ) {
    return { isCompound: false, subQueries: [{ query: cleaned, category: classifyTopicCategory(cleaned) }] };
  }

  // Preserve Feature 5 multi-degree offering check ("Does Indus offer BSCS and PhD in AI?")
  const hasInterrogativeJoin = /\?\s+\S+|,\s*(?:and|also)\s+|\s+(?:and|aur)\s+(?:also\s+)?(?:what|where|which|who|when|how|are|is|do|does|can|will|kya|kahan|kidhar|kitn[aei]|kaise|kon|kaun)\b/i.test(
    cleaned
  );
  const degreeCheck = verifyDegreeOffering(cleaned);
  if (degreeCheck.isDegreeInquiry && !hasInterrogativeJoin && extractMultiplePrograms(cleaned).length <= 1) {
    return { isCompound: false, subQueries: [{ query: cleaned, category: classifyTopicCategory(cleaned) }] };
  }

  let rawClauses = null;

  // 1. Multiple questions separated by question mark
  const questionSegments = cleaned
    .split(/\?\s+(?=[a-zA-Z0-9\u0600-\u06FF])/)
    .map((s) => s.trim())
    .filter(Boolean);

  if (questionSegments.length >= 2) {
    rawClauses = questionSegments;
  } else {
    // 2. Explicit conjunction + question/verb starter (e.g. "... located and what facilities ...")
    const interrogativeSplitRegex =
      /(?:,\s*(?:and|also)\s+|\s+(?:and|aur|&)\s+(?:also\s+)?)(?=(?:what|where|which|who|when|how|are|is|do|does|can|will|tell|explain|share|give|kya|kahan|kidhar|kitn[aei]|kaise|kon|kaun)\b)/i;

    const parts = cleaned.split(interrogativeSplitRegex).map((s) => s.trim()).filter(Boolean);
    if (parts.length >= 2) {
      rawClauses = parts;
    } else {
      // 3. Noun-phrase multi-attribute conjunction ("admission criteria and fee structure for BSCS")
      rawClauses = splitNounPhraseCompound(cleaned);
    }
  }

  if (!rawClauses || rawClauses.length < 2) {
    return { isCompound: false, subQueries: [{ query: cleaned, category: classifyTopicCategory(cleaned) }] };
  }

  // Extract shared context from parent query and first clause
  const resolvedProg = resolveProgram(cleaned);
  const firstClause = rawClauses[0] || '';
  const foreignPlaceMatch = firstClause.match(
    /\b(?:in|at)\s+([a-z]{3,}(?:\s+[a-z]{3,})?)\b/i
  );
  const candidatePlace = foreignPlaceMatch ? foreignPlaceMatch[1].toLowerCase() : '';
  const clause1UnknownTokens =
    candidatePlace &&
    !/\b(?:indus|karachi|gulshan|pakistan|education\s+city|gadap|campus|main\s+campus|university|block)\b/i.test(candidatePlace)
      ? candidatePlace.split(/\s+/).filter((t) => t.length > 2)
      : [];

  const context = {
    sharedProgram: resolvedProg ? resolvedProg.canonical : null,
    parentHasIndus: /\b(?:indus|iu)\b/i.test(cleaned),
    parentHasCampus: /\b(?:campus|campuses)\b/i.test(cleaned),
    clause1UnknownTokens,
  };

  const finalized = [];
  const seenNormalized = new Set();

  for (const clause of rawClauses.slice(0, MAX_COMPOUND_SUBQUERIES)) {
    const sub = finalizeSubQuery(clause, context);
    if (!sub || sub.length < 5) continue;
    const key = sub.toLowerCase();
    if (!seenNormalized.has(key)) {
      seenNormalized.add(key);
      finalized.push({
        query: sub,
        category: classifyTopicCategory(sub),
      });
    }
  }

  if (finalized.length < 2) {
    return { isCompound: false, subQueries: [{ query: cleaned, category: classifyTopicCategory(cleaned) }] };
  }

  return {
    isCompound: true,
    subQueries: finalized,
  };
}

export default {
  classifyTopicCategory,
  decomposeCompoundQuery,
};
