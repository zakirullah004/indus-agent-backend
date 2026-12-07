/**
 * University-Wide Academic Program Finder (Feature 3)
 *
 * Scope & Purpose:
 * - Deterministically parses student academic qualifications (group, marks, percentage, additional maths)
 *   and fields of interest in both English and Roman Urdu.
 * - Matches student profile against official Indus University criteria for all 36 academic programs.
 * - Categorizes results into:
 *   1. Eligible (published minimum percentage is met, qualification group officially accepted)
 *   2. Conditionally Eligible (e.g. Pre-Medical applying for Computing requires Additional Mathematics)
 *   3. Ineligible (explicitly fails mandatory percentage threshold or excluded qualification stream)
 *   4. Exploratory (interest exploration when marks/group are missing)
 * - Preserves student profile and recommendations across conversation turns.
 * - Zero hallucination: strictly grounded on official criteria.php data.
 */

import { PROGRAM_REGISTRY } from './programRegistry.js';

/**
 * Standard group identifiers used across the matching engine.
 */
export const QUALIFICATION_GROUPS = {
  PRE_ENGINEERING: 'pre_engineering',
  PRE_MEDICAL: 'pre_medical',
  ICS: 'ics',
  COMMERCE: 'commerce',
  ARTS: 'arts',
  DAE: 'dae',
  GENERAL_SCIENCE: 'general_science',
  A_LEVEL: 'a_level',
  MATRIC: 'matric',
  BACHELOR_14YR: 'bachelor_14yr',
  BACHELOR_16YR: 'bachelor_16yr',
};

/**
 * Normalizes text for keyword matching.
 *
 * @param {string} text
 * @returns {string}
 */
function cleanText(text) {
  if (!text || typeof text !== 'string') return '';
  return text.toLowerCase().trim();
}

/**
 * Deterministically extracts student academic profile from query and conversation history.
 *
 * @param {string} query
 * @param {Array<{ role: string, content: string }>} [history=[]]
 * @returns {{
 *   percentage: number | null,
 *   obtainedMarks: number | null,
 *   totalMarks: number | null,
 *   qualificationGroup: string | null,
 *   rawGroup: string | null,
 *   hasAdditionalMaths: boolean | null,
 *   interests: string[],
 *   qualificationLevel: string | null,
 *   hasFullProfile: boolean,
 * }}
 */
export function extractStudentProfile(query = '', history = []) {
  const combinedTexts = [];
  if (typeof query === 'string' && query.trim()) {
    combinedTexts.push(query.trim());
  }

  // Inspect last 4 turns of history in reverse
  if (Array.isArray(history)) {
    const recent = history.slice(-8).reverse();
    for (const msg of recent) {
      if (msg && typeof msg.content === 'string') {
        combinedTexts.push(msg.content.trim());
      }
    }
  }

  let percentage = null;
  let obtainedMarks = null;
  let totalMarks = null;
  let qualificationGroup = null;
  let rawGroup = null;
  let hasAdditionalMaths = null;
  const interests = new Set();
  let qualificationLevel = null;

  // Process current query first (highest priority), then history
  for (let idx = 0; idx < combinedTexts.length; idx++) {
    const t = combinedTexts[idx];
    const low = cleanText(t);

    // 1. Percentage / Marks Extraction
    if (percentage === null) {
      // Direct percentage: 52%, 52.5%, 52 percent, percentage is 52
      const pctMatch =
        low.match(/(?:(\b\d{1,2}(?:\.\d{1,2})?|\b100)\s*%|(\b\d{1,2}(?:\.\d{1,2})?|\b100)\s*percent(?:age)?\b)/i) ||
        low.match(/\b(?:percentage|percent|marks?)\s*(?:is|was|are|h[ae]in?|k[ei]|tha|the)\s*(\b\d{1,2}(?:\.\d{1,2})?|\b100)\b/i) ||
        low.match(/\b(?:with|got|scored|have)\s+(\b\d{1,2}(?:\.\d{1,2})?|\b100)\s*(?:%|percent)\b/i);

      if (pctMatch) {
        const rawNum = pctMatch[1] || pctMatch[2] || pctMatch[3];
        const val = parseFloat(rawNum);
        if (!isNaN(val) && val >= 0 && val <= 100) {
          percentage = val;
        }
      }

      // Fraction marks: 550/1100, 660 out of 1100, 550 mein se 1100
      if (percentage === null) {
        const fracMatch =
          low.match(/(\b\d{2,4})\s*(?:\/|out\s+of|mein\s+se)\s*(\b\d{2,4})\b/i) ||
          low.match(/\bmarks?\s*(\b\d{2,4})\s*(?:\/|out\s+of|mein\s+se)\s*(\b\d{2,4})\b/i);

        if (fracMatch) {
          const obt = parseFloat(fracMatch[1]);
          const tot = parseFloat(fracMatch[2]);
          if (!isNaN(obt) && !isNaN(tot) && tot > 0 && obt <= tot) {
            obtainedMarks = obt;
            totalMarks = tot;
            percentage = Number(((obt / tot) * 100).toFixed(2));
          }
        }
      }
    }

    // 2. Qualification Group Extraction
    if (qualificationGroup === null) {
      if (/\b(?:pre[\s_-]?eng(?:ineering)?|fsc[\s_-]?(?:part[\s_-]?[12]\s+)?pre[\s_-]?eng(?:ineering)?)\b/i.test(low)) {
        qualificationGroup = QUALIFICATION_GROUPS.PRE_ENGINEERING;
        rawGroup = 'Pre-Engineering';
      } else if (/\b(?:pre[\s_-]?med(?:ical)?|fsc[\s_-]?(?:part[\s_-]?[12]\s+)?pre[\s_-]?med(?:ical)?)\b/i.test(low)) {
        qualificationGroup = QUALIFICATION_GROUPS.PRE_MEDICAL;
        rawGroup = 'Pre-Medical';
      } else if (/\b(?:ics|i\.c\.s|intermediate\s+(?:in\s+)?computer\s+science)\b/i.test(low)) {
        qualificationGroup = QUALIFICATION_GROUPS.ICS;
        rawGroup = 'ICS';
      } else if (/\b(?:commerce|i\.?com|icom|intermediate\s+in\s+commerce)\b/i.test(low)) {
        qualificationGroup = QUALIFICATION_GROUPS.COMMERCE;
        rawGroup = 'Commerce';
      } else if (/\b(?:arts|humanities|f\.?a\.?|fa)\b/i.test(low) && !/\bfaculty|fashion\b/i.test(low)) {
        qualificationGroup = QUALIFICATION_GROUPS.ARTS;
        rawGroup = 'Arts / Humanities';
      } else if (/\b(?:dae|d\.a\.e|diploma\s+(?:of\s+associate\s+engineer)?)\b/i.test(low)) {
        qualificationGroup = QUALIFICATION_GROUPS.DAE;
        rawGroup = 'DAE';
      } else if (/\bgeneral\s+science\b/i.test(low)) {
        qualificationGroup = QUALIFICATION_GROUPS.GENERAL_SCIENCE;
        rawGroup = 'General Science';
      } else if (/\b(?:a[\s_-]?levels?|a\.level)\b/i.test(low)) {
        qualificationGroup = QUALIFICATION_GROUPS.A_LEVEL;
        rawGroup = 'A-Level';
      }
    }

    // 3. Additional Mathematics Check
    if (hasAdditionalMaths === null) {
      if (
        /\b(?:with\s+additional\s+math(?:ematics|s)?|additional\s+math(?:ematics|s)?(?:\s+(?:ke\s+sath|parha|liya|h[ae]i))?|maths?\s+bhi\s+parha|extra\s+math(?:ematics|s)?)\b/i.test(low)
      ) {
        hasAdditionalMaths = true;
      } else if (
        /\b(?:without\s+math(?:ematics|s)?|no\s+math(?:ematics|s)?|maths?\s+nahi\s+parha|maths?\s+nahi\s+hai)\b/i.test(low)
      ) {
        hasAdditionalMaths = false;
      }
    }

    // 4. Academic Interests Extraction (strip group names first to prevent false interest hits)
    const textWithoutGroups = low.replace(/\b(?:pre[\s_-]?eng(?:ineering)?|pre[\s_-]?med(?:ical)?)\b/gi, '');

    if (/\b(?:computing|computers?|software(?:\s+engineering)?|it|information\s+technology|programming|coding|web|cs|cyber)\b/i.test(textWithoutGroups)) {
      interests.add('computing');
    }
    if (/\b(?:design|designing|fashion|textiles?|interiors?|graphics?|fine\s+arts?)\b/i.test(textWithoutGroups)) {
      interests.add('design');
    }
    if (/\b(?:business|management|bba|marketing|finances?|banking|supply\s+chain|accounting|commerce)\b/i.test(textWithoutGroups)) {
      interests.add('business');
    }
    if (/\b(?:engineering|civil|mechanical|electrical|electronics?|technology)\b/i.test(textWithoutGroups) && !/software\s+engineering/i.test(textWithoutGroups)) {
      interests.add('engineering');
    }
    if (/\b(?:health|medical|physiotherapy|physical\s+therapy|dpt|med\s+tech|doctor|clinic|hospital)\b/i.test(textWithoutGroups)) {
      interests.add('health');
    }
    if (/\b(?:media|communication|journalism|film|tv|broadcasting)\b/i.test(textWithoutGroups)) {
      interests.add('media');
    }
    if (/\b(?:psychology|mental\s+health|behavioral)\b/i.test(textWithoutGroups)) {
      interests.add('psychology');
    }

    // 5. Qualification Level
    if (qualificationLevel === null) {
      if (/\b(?:inter(?:mediate)?|12th|hssc|fsc|ics|i\.?com|fa)\b/i.test(low)) {
        qualificationLevel = 'intermediate';
      } else if (/\b(?:b\.?com|ba|bsc|adp|14\s+years?|graduation)\b/i.test(low)) {
        qualificationLevel = 'bachelor_14yr';
      } else if (/\b(?:matric(?:ulation)?|10th|o[\s_-]?levels?)\b/i.test(low)) {
        qualificationLevel = 'matric';
      }
    }
  }

  const hasFullProfile = Boolean(percentage !== null && qualificationGroup !== null);

  return {
    percentage,
    obtainedMarks,
    totalMarks,
    qualificationGroup,
    rawGroup,
    hasAdditionalMaths,
    interests: Array.from(interests),
    qualificationLevel,
    hasFullProfile,
  };
}

/**
 * Checks whether a user query represents a Program Finder / Eligibility Discovery inquiry.
 *
 * @param {string} query - Raw user question
 * @param {Array<{ role: string, content: string }>} [history=[]] - Conversation history
 * @returns {boolean}
 */
export function isProgramFinderQuery(query, history = []) {
  if (!query || typeof query !== 'string') return false;
  const q = cleanText(query);

  // 1. Must NOT intercept greetings or small talk
  if (/^(?:hi|hello|hey|salam|assalam|aOA|kaise\s+ho|how\s+are\s+you)\b/i.test(q)) {
    return false;
  }

  // 2. Must NOT intercept program comparison queries (handled by Feature 2)
  if (/\b(?:vs\.?|versus|v\/s)\b/i.test(q)) return false;
  if (/\b(?:compare|comparing|comparison|farq|muwazna)\b/i.test(q) && /\b(?:and|aur|ya|vs|between)\b/i.test(q)) {
    return false;
  }

  // 3. Must NOT intercept single-program fee queries
  if (/\b(?:fees?|tuition|dues?|charges?)\b/i.test(q) && /\b(?:bsse|bscs|bba|dpt|btd|bid|bfd|mscs|mba)\b/i.test(q)) {
    return false;
  }

  // 4. Must NOT intercept single-program criteria queries (e.g. "What is BSSE criteria?")
  if (
    /\b(?:criteria|eligib(?:le|ility)|requirements?)\b/i.test(q) &&
    /\b(?:of|for|mein|ki|ka)\s+(?:bsse|bscs|bsit|bba|dpt|btd|bid|bfd|mscs|mba|bs\s+software|bs\s+computer|bachelor\s+of)\b/i.test(q)
  ) {
    return false;
  }

  // Positive Pattern 1: Student specifies percentage/marks + inquiry about available/applicable programs
  const hasMarksOrPct =
    /(?:\b\d{1,2}(?:\.\d{1,2})?%|\b100%|\b(?:\d{1,2}(?:\.\d{1,2})?|100)\s*percent\b|\b\d{2,4}\s*\/\s*\d{2,4}\b|\bpercentage\s*(?:is|h[ae]i)?\s*\d{1,2}\b)/i.test(q);

  const hasGroup =
    /\b(?:pre[\s_-]?eng(?:ineering)?|pre[\s_-]?med(?:ical)?|ics|commerce|i\.?com|arts|humanities|dae|fsc|intermediate|inter)\b/i.test(q);

  const hasDiscoveryIntent =
    /\b(?:which\s+(?:degree\s+|bachelor\s+)?programs?|what\s+(?:degree\s+|bachelor\s+)?programs?|konse\s+programs?|konsa\s+program|programs?\s+available|apply\s+for|can\s+i\s+(?:apply|join)|admission\s+mil\s+sakta|admission\s+ho\s+jaye\s*ga|kismein\s+admission|choose\s+karun|suggest|recommend|options?|eligible\s+for|available\s+for\s+me)\b/i.test(q) ||
    /\b(?:mein\s+admission\s+lena\s+chahta|suitable\s+programs?|eligible\s+hun|apply\s+kar\s+sakta|koi\s+program\s+milega)\b/i.test(q);

  if ((hasMarksOrPct || hasGroup) && hasDiscoveryIntent) {
    return true;
  }

  // Positive Pattern 2: Pure percentage/group statement asking what can be done
  if (hasMarksOrPct && hasGroup) {
    return true;
  }

  // Positive Pattern 3: Interest exploration without single program (e.g. "mujhe designing mein interest hai, Indus mein konsa program choose karun?")
  const hasInterest =
    /\b(?:interest(?:ed)?|shouq|pasand|choose|career)\b/i.test(q) &&
    /\b(?:computing|software|design|designing|fashion|textile|interior|business|management|engineering|medical|health)\b/i.test(q);

  if (hasInterest && hasDiscoveryIntent) {
    return true;
  }

  // Positive Pattern 3B: General interest / exploratory career questions without explicit discovery words
  // e.g. "I am interested in computer.", "I am interested in computer degree.", "I am interested in computer science.",
  // "I want to study computer science.", "I want to study business."
  const isGeneralInterestQuery =
    /\b(?:i\s+am\s+interested\s+in|interested\s+in|interest\s+hai|want\s+to\s+study|parhna\s+chahta|parhna\s+chahti|parhna\s+hai|admission\s+lena\s+hai|study)\s+(?:a\s+)?(?:computer|computing|software|it|business|management|engineering|design|designing|fashion|textile|interior|medical|health)\b/i.test(q) ||
    /\b(?:computer\s+(?:degree|field|program|courses?)|business\s+(?:degree|field|program)|engineering\s+(?:degree|field)|design\s+degree)\b/i.test(q) ||
    (hasInterest && (hasDiscoveryIntent || /\b(?:degree|study|field|career|admission|program)\b/i.test(q)));

  if (isGeneralInterestQuery) {
    return true;
  }

  if (/\b(?:i\s+have\s+done\s+ics|done\s+pre[\s_-]?(?:eng|med)|intermediate\s+in\s+commerce)\b/i.test(q)) {
    return true;
  }

  // Positive Pattern 4: Turn in an active Program Finder session where assistant previously asked for student details
  if (Array.isArray(history) && history.length > 0) {
    const lastMsg = history[history.length - 1];
    if (lastMsg && lastMsg.role === 'assistant') {
      const wasAskedForProfile =
        /\b(?:percentage|marks?|qualification\s+group|intermediate\s+mein\s+kitne|pre-engineering|pre-medical)\b/i.test(lastMsg.content || '');
      if (wasAskedForProfile && (hasMarksOrPct || hasGroup)) {
        return true;
      }
    }
  }

  return false;
}

/**
 * Matches student profile against registered programs and categorizes into
 * eligible, conditionallyEligible, ineligible, and exploratory.
 *
 * @param {object} profile - Parsed student profile
 * @returns {{
 *   eligible: Array<object>,
 *   conditionallyEligible: Array<object>,
 *   ineligible: Array<object>,
 *   exploratory: Array<object>,
 *   hasFullProfile: boolean,
 *   needsClarification: boolean,
 *   clarificationQuestion: string | null,
 *   clarificationQuestionUrdu: string | null,
 * }}
 */
export function matchProgramsForStudent(profile) {
  const eligible = [];
  const conditionallyEligible = [];
  const ineligible = [];
  const exploratory = [];

  const { percentage, qualificationGroup, rawGroup, hasAdditionalMaths, interests } = profile;
  const hasMarksOrGroup = percentage !== null || qualificationGroup !== null;

  // 1. Exploratory Mode: Only interests provided without marks or group
  if (!hasMarksOrGroup) {
    const targetDisciplines = interests.length > 0 ? interests : ['computing', 'design', 'business'];

    for (const prog of PROGRAM_REGISTRY) {
      if (prog.level === 'graduate') continue; // Focus on undergraduate & associate for direct entrants
      const elig = prog.eligibility || {};
      const disciplines = elig.disciplines || [];

      const matchesInterest = targetDisciplines.some((disc) =>
        disciplines.includes(disc) || prog.canonical.toLowerCase().includes(disc)
      );

      if (matchesInterest) {
        exploratory.push({
          id: prog.id,
          canonical: prog.canonical,
          degreeCode: prog.degreeCode,
          faculty: prog.faculty,
          level: prog.level,
          minPercentage: elig.minPercentage,
          minMarksNote: elig.minMarksNote || `${elig.minPercentage}% marks in Intermediate`,
          testDetails: elig.testDetails || 'Standard admission criteria',
          criteriaChunkId: prog.criteriaChunkId,
        });
      }
    }

    // Prioritize undergraduate bachelor programs over associate programs in exploratory mode
    exploratory.sort((a, b) => {
      if (a.level === 'undergraduate' && b.level !== 'undergraduate') return -1;
      if (a.level !== 'undergraduate' && b.level === 'undergraduate') return 1;
      return 0;
    });

    return {
      eligible: [],
      conditionallyEligible: [],
      ineligible: [],
      exploratory,
      hasFullProfile: false,
      needsClarification: true,
      clarificationQuestion:
        'To verify your direct admission eligibility for these programs, could you please share your Intermediate percentage (or marks) and your qualification group (e.g. Pre-Engineering, Pre-Medical, ICS, Commerce, Arts)?',
      clarificationQuestionUrdu:
        'In programs mein aap ki direct admission eligibility verify karne ke liye, barah-e-karam apna Intermediate percentage (ya marks) aur qualification group (jaise Pre-Engineering, Pre-Medical, ICS, Commerce, Arts) batayein?',
    };
  }

  // 2. Profile Evaluation Mode: We have percentage and/or group
  // Filter programs suitable for entry based on level (undergraduate, associate, transnational, professional)
  for (const prog of PROGRAM_REGISTRY) {
    if (prog.level === 'graduate' || prog.id === 'bba-2yr') {
      // Graduate programs require 14 or 16 years of education
      if (profile.qualificationLevel !== 'bachelor_14yr' && profile.qualificationLevel !== 'bachelor_16yr') {
        continue;
      }
    }

    const elig = prog.eligibility || {};
    const minPct = elig.minPercentage;
    const acceptedGroups = elig.acceptedGroups || [];
    const disallowedGroups = elig.disallowedGroups || [];
    const conditionalGroups = elig.conditionalRequirements || [];
    const disciplines = elig.disciplines || [];

    // If student expressed specific interest, keep focus on matching disciplines + general alternatives
    const isInterestMatch =
      interests.length === 0 ||
      interests.some((disc) => disciplines.includes(disc) || prog.canonical.toLowerCase().includes(disc));

    // A. Check percentage threshold
    const failsPercentage = percentage !== null && minPct !== null && percentage < minPct;

    if (failsPercentage) {
      if (isInterestMatch) {
        ineligible.push({
          id: prog.id,
          canonical: prog.canonical,
          degreeCode: prog.degreeCode,
          faculty: prog.faculty,
          minPercentage: minPct,
          reason: `Requires minimum ${minPct}% marks in Intermediate, while your score is ${percentage}%.`,
          reasonUrdu: `Is program ke liye Intermediate mein minimum ${minPct}% marks darkar hain, jabke aap ke ${percentage}% hain.`,
          criteriaChunkId: prog.criteriaChunkId,
        });
      }
      continue;
    }

    // B. Check qualification group
    if (qualificationGroup !== null) {
      // Check for conditional qualification requirements (e.g. Pre-Medical applying for Computing)
      const condReq = conditionalGroups.find((cg) => cg.group === qualificationGroup);

      if (condReq) {
        if (hasAdditionalMaths === true) {
          eligible.push({
            id: prog.id,
            canonical: prog.canonical,
            degreeCode: prog.degreeCode,
            faculty: prog.faculty,
            minPercentage: minPct,
            reason: `Eligible: Minimum ${minPct}% met with ${rawGroup || qualificationGroup} and Additional Mathematics requirement satisfied.`,
            reasonUrdu: `Aap eligible hain: Minimum ${minPct}% requirement poori hai aur Additional Mathematics ki shart poori hai.`,
            testDetails: elig.testDetails || null,
            criteriaChunkId: prog.criteriaChunkId,
          });
        } else if (hasAdditionalMaths === false) {
          ineligible.push({
            id: prog.id,
            canonical: prog.canonical,
            degreeCode: prog.degreeCode,
            faculty: prog.faculty,
            minPercentage: minPct,
            reason: `Ineligible: Pre-Medical applicants to computing programs require Additional Mathematics.`,
            reasonUrdu: `Pre-Medical ke applicants ke liye Additional Mathematics lazmi shart hai.`,
            criteriaChunkId: prog.criteriaChunkId,
          });
        } else {
          // Additional Maths status is unspecified -> Conditionally Eligible
          conditionallyEligible.push({
            id: prog.id,
            canonical: prog.canonical,
            degreeCode: prog.degreeCode,
            faculty: prog.faculty,
            minPercentage: minPct,
            condition: condReq.condition,
            conditionUrdu: condReq.conditionUrdu,
            testDetails: elig.testDetails || null,
            criteriaChunkId: prog.criteriaChunkId,
          });
        }
        continue;
      }

      // Check if group is explicitly accepted
      const isGroupAccepted = acceptedGroups.length === 0 || acceptedGroups.includes(qualificationGroup);
      const isGroupDisallowed = disallowedGroups.includes(qualificationGroup);

      if (isGroupAccepted && !isGroupDisallowed) {
        eligible.push({
          id: prog.id,
          canonical: prog.canonical,
          degreeCode: prog.degreeCode,
          faculty: prog.faculty,
          minPercentage: minPct,
          reason: `Eligible: Meets published minimum ${minPct || 'passing'}% threshold for ${rawGroup || qualificationGroup}.`,
          reasonUrdu: `Aap eligible hain: ${rawGroup || qualificationGroup} ke liye minimum ${minPct || 'passing'}% criteria poora hai.`,
          testDetails: elig.testDetails || null,
          requiresEntryTest: Boolean(elig.requiresEntryTest),
          criteriaChunkId: prog.criteriaChunkId,
        });
      } else {
        if (isInterestMatch) {
          ineligible.push({
            id: prog.id,
            canonical: prog.canonical,
            degreeCode: prog.degreeCode,
            faculty: prog.faculty,
            minPercentage: minPct,
            reason: `Qualification stream ${rawGroup || qualificationGroup} is not accepted for this program.`,
            reasonUrdu: `${rawGroup || qualificationGroup} is program ke eligibility criteria mein shamil nahi hai.`,
            criteriaChunkId: prog.criteriaChunkId,
          });
        }
      }
    } else {
      // Group is missing but percentage is known
      conditionallyEligible.push({
        id: prog.id,
        canonical: prog.canonical,
        degreeCode: prog.degreeCode,
        faculty: prog.faculty,
        minPercentage: minPct,
        condition: `Eligible if your Intermediate group is ${acceptedGroups.join(', ')}.`,
        conditionUrdu: `Agar aap ka Intermediate group ${acceptedGroups.join(', ')} hai to aap eligible hain.`,
        testDetails: elig.testDetails || null,
        criteriaChunkId: prog.criteriaChunkId,
      });
    }
  }

  // Sort: prioritize programs matching the student's stated interests, weighting undergraduate degrees first
  if (interests.length > 0) {
    const isPriority = (item) => {
      const prog = PROGRAM_REGISTRY.find((p) => p.id === item.id);
      const d = prog?.eligibility?.disciplines || [];
      const matches = interests.some((disc) => d.includes(disc) || item.canonical.toLowerCase().includes(disc));
      if (!matches) return 0;
      return prog?.level === 'undergraduate' ? 2 : 1;
    };

    eligible.sort((a, b) => isPriority(b) - isPriority(a));
    conditionallyEligible.sort((a, b) => isPriority(b) - isPriority(a));
  }

  return {
    eligible,
    conditionallyEligible,
    ineligible,
    exploratory,
    hasFullProfile: Boolean(percentage !== null && qualificationGroup !== null),
    needsClarification: percentage === null || qualificationGroup === null,
    clarificationQuestion:
      percentage === null
        ? 'What is your Intermediate percentage or obtained marks so I can confirm your direct admission eligibility?'
        : qualificationGroup === null
        ? 'What was your Intermediate qualification group (e.g. Pre-Engineering, Pre-Medical, ICS, Commerce, Arts)?'
        : null,
    clarificationQuestionUrdu:
      percentage === null
        ? 'Aap ke Intermediate mein kitne percentage ya marks hain taake eligibility confirm ki ja sake?'
        : qualificationGroup === null
        ? 'Aap ka Intermediate group konsa tha (jaise Pre-Engineering, Pre-Medical, ICS, Commerce, Arts)?'
        : null,
  };
}

/**
 * Collects ChromaDB chunk IDs relevant to matched programs for RAG context injection.
 *
 * @param {Array<object>} programs - Matched program objects
 * @returns {string[]} Array of unique chunk IDs
 */
export function getCriteriaChunkIdsForPrograms(programs = []) {
  const chunkIds = new Set(['criteria-php-chunk-0', 'course-php-chunk-1']);

  for (const item of programs) {
    const prog = PROGRAM_REGISTRY.find((p) => p.id === item.id || p.canonical === item.canonical);
    if (prog) {
      if (prog.criteriaChunkId) chunkIds.add(prog.criteriaChunkId);
      if (prog.feeChunkId) chunkIds.add(prog.feeChunkId);
    }
  }

  return Array.from(chunkIds);
}

export default {
  QUALIFICATION_GROUPS,
  extractStudentProfile,
  isProgramFinderQuery,
  matchProgramsForStudent,
  getCriteriaChunkIdsForPrograms,
};
