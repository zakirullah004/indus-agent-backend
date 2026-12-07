/**
 * Conversation Context & Query Contextualization Module
 *
 * Scope & Capabilities:
 * - Maintains conversation context across multi-turn user dialogs.
 * - Strictly maintains a sliding window of the last 4 conversation turns (4 user + 4 assistant = 8 messages).
 * - Disambiguates elliptical follow-up queries (e.g. "Iski fee kitni hai?", "Iska criteria kya hai?", "Aur scholarship?").
 * - Detects active academic program entities (BSSE, BSCS, BBA, DPT, etc.) from message history.
 * - Resolves pronouns ("iska", "iski", "iske", "is mein", "ismein", "unka", "ye", "yeh", "it", "this") to the active program.
 * - Identifies incomplete admission queries lacking a program and generates guided clarifying prompts.
 * - Detects topic switching to prevent stale context bleeding into general university queries (e.g. campus location, VC).
 * - General-purpose implementation without hardcoding fee values or program-specific branches.
 */

import {
  PROGRAM_REGISTRY,
  ACADEMIC_PROGRAMS,
  resolveProgram,
  extractMultiplePrograms,
  normalizeDegreeAliases,
} from './programRegistry.js';
import {
  isProgramFinderQuery,
  extractStudentProfile,
  matchProgramsForStudent,
} from './programFinder.js';
import { isAdmissionScheduleOrStatusQuery } from './fallbackHandler.js';
import { pruneTurns, SessionManager, defaultSessionManager, MAX_TURNS, MAX_MESSAGES } from './sessionManager.js';

export {
  PROGRAM_REGISTRY,
  ACADEMIC_PROGRAMS,
  resolveProgram,
  extractMultiplePrograms,
  normalizeDegreeAliases,
  isProgramFinderQuery,
  extractStudentProfile,
  matchProgramsForStudent,
  pruneTurns,
  SessionManager,
  defaultSessionManager,
  MAX_TURNS,
  MAX_MESSAGES,
};

// General university topic patterns that represent an independent topic switch
export const GENERAL_TOPIC_PATTERNS = [
  // Campus location and addresses
  /\b(?:campuses?|address(?:es)?|located?|where|kahan|kidhar|location|venue|block[- ]?17|gulshan(?:-e-iqbal)?|education\s+city|gadap)\b/i,
  // Leadership & Governance
  /\b(?:vice\s*chancellor|vc|chancellor|rector|patron|registrar|founder|academic\s+council|board\s+of\s+governors|bog)\b/i,
  // Contact details
  /\b(?:contacts?|phone|telephone|email|emails?|uan|helpline|call|rabta|mobile|cell)\b/i,
  // General facilities
  /\b(?:hostels?|transport(?:ation)?|buses?|points?|library|cafeteria|sports|gym)\b/i,
  // General examination policies
  /\b(?:grading\s*scale|gpa|cgpa|grading\s*system|transcript\s*fee|provisional\s*certificate)\b/i,
  // Urdu script equivalents
  /[\u0600-\u06FF]*(?:کہاں|مقام|پتہ|ایڈریس|کیمپس|چانسلر|وائس\s*چانسلر|رابطہ|فون|ہاسٹل|ٹرانسپورٹ)[\u0600-\u06FF]*/,
];

// Pronouns or demonstratives indicating continuation of previous entity
export const CONTINUITY_PRONOUNS = [
  /\b(?:it|its|this|that|these|the\s+program|the\s+degree|for\s+this|in\s+this)\b/i,
  /\b(?:is\s*mein|ismein|iski|iska|iske|ye|yeh|unka|unki|unke|uske|uska|uski|is\s+program|is\s+degree)\b/i,
  /[\u0600-\u06FF]*(?:اس\s*کی|اس\s*کا|اس\s*میں|یہ|اس\s*پروگرام)[\u0600-\u06FF]*/,
];

// Financial, calculation, and fee follow-up indicators
export const FEE_FOLLOW_UP_PATTERNS = [
  /\b(?:total|overall|poori|tamam|pure|full|all|calculate|calculation|expenses?|cost)\b/i,
  /\b(?:kitni|kitna|kitne)\s+(?:hogi|hoga|banegi|banega|hain|ha|charges?|fees?)\b/i,
  /\b(?:fees?|charges?|tuition|rate)\s+(?:kitni|kitna|kitne|kya)\b/i,
  /\b(?:fee|fees|tuition)\b/i,
  /\b(?:registration|admission\s+fee|degree\s+fee|additional\s+charges?|other\s+charges?|other\s+payables?)\b/i,
  /\b(?:add\s+karo|include\s+karo|bhi\s+add|bhi\s+shamil|aur\s+bhi|shamil\s+karo)\b/i,
  /\b(?:credit\s+hours?|credits?|cr\s*hrs?|per\s+credit)\b/i,
  /[\u0600-\u06FF]*(?:کل\s*فیس|کتنی\s*ہوگی|رجسٹریشن|بھی\s*شامل|اخراجات)[\u0600-\u06FF]*/,
];

// Criteria, eligibility, and academic marks follow-up indicators
export const CRITERIA_FOLLOW_UP_PATTERNS = [
  /\b(?:eligib(?:le|ility)|criteria|requirements?|minimum\s+marks?|percentage|marks?|qualification)\b/i,
  /\b(?:criteria\s+kya|marks\s+kitne|percentage\s+kitni|minimum\s+percentage|dakhla\s+criteria)\b/i,
  /[\u0600-\u06FF]*(?:اہلیت|معیار|مارکس|فیصد)[\u0600-\u06FF]*/,
];

// Scholarship, fee concession, and waiver follow-up indicators
export const SCHOLARSHIP_FOLLOW_UP_PATTERNS = [
  /\b(?:scholarships?|concessions?|waivers?|discount|discounts?|maaf|financial\s+assistance|aid)\b/i,
  /\b(?:aur\s+scholarship|koi\s+concession|koi\s+discount|fee\s+maaf|kitni\s+concession)\b/i,
  /[\u0600-\u06FF]*(?:اسکالرشپ|سکالرشپ|رعایت|معاف)[\u0600-\u06FF]*/,
];

// Application procedure and how-to-apply follow-up indicators
export const APPLICATION_FOLLOW_UP_PATTERNS = [
  /\b(?:apply\s+kaise|admission\s+kaise|kaise\s+apply|procedure|kaise\s+lein|online\s+apply|how\s+to\s+apply|application\s+process|admission\s+process)\b/i,
  /[\u0600-\u06FF]*(?:اپلائی\s+کیسے|طریقہ\s*کار|داخلہ\s*کیسے)[\u0600-\u06FF]*/,
];

// Required documents follow-up indicators
export const DOCUMENTS_FOLLOW_UP_PATTERNS = [
  /\b(?:documents?|documents?\s+kya|kaunse\s+documents?|konse\s+documents?|certificates?|required\s+documents?|attested)\b/i,
  /[\u0600-\u06FF]*(?:دستاویزات|اسناد|کاغذات)[\u0600-\u06FF]*/,
];

// Generic follow-up indicators (duration, eligibility, criteria, admissions)
export const GENERIC_FOLLOW_UP_PATTERNS = [
  /\b(?:duration|how\s+long|years|semesters?|kitne\s+saal|kitne\s+semester)\b/i,
  /\b(?:eligib(?:le|ility)|criteria|requirements?|percentage|marks?|qualification)\b/i,
  /\b(?:admission\s+kaise|how\s+to\s+apply|apply\s+kaise|process)\b/i,
  /\b(?:timing|timings|shift|morning|evening)\b/i,
  /[\u0600-\u06FF]*(?:اہلیت|معیار|دورانیہ|کتنے\s*سال|داخلہ)[\u0600-\u06FF]*/,
];

/**
 * Extracts academic program mentioned in text.
 * Returns canonical representation or null.
 *
 * @param {string} text
 * @returns {string | null}
 */
export function extractProgramFromText(text) {
  if (!text || typeof text !== 'string') return null;

  const resolved = resolveProgram(text);
  if (resolved) {
    return resolved.canonical;
  }

  for (const prog of ACADEMIC_PROGRAMS) {
    if (text.includes(prog.canonical)) {
      return prog.canonical;
    }
    for (const pattern of prog.patterns) {
      pattern.lastIndex = 0;
      if (pattern.test(text)) {
        pattern.lastIndex = 0;
        return prog.canonical;
      }
    }
  }

  // Common additional degree matches in official prospectus
  const match = text.match(/\b(BSCS|BSSE|BSIT|BBA|MBA|DPT|BFD|BTD|BID|MSCS)\b/i);
  if (match) {
    const acronym = match[1].toUpperCase();
    for (const prog of ACADEMIC_PROGRAMS) {
      if (prog.canonical.toUpperCase().includes(acronym)) {
        return prog.canonical;
      }
    }
    return acronym;
  }

  // Associate degree / Master degree patterns
  const adMatch = text.match(/\b(Associate\s+Degree\s+in\s+[A-Za-z\s]+)\b/i);
  if (adMatch) return adMatch[1].trim();

  const msMatch = text.match(/\b(MS\s+[A-Za-z\s]+)\b/i);
  if (msMatch) return msMatch[1].trim();

  return null;
}

/**
 * Checks whether the current user query represents a topic switch away from any program.
 *
 * @param {string} query
 * @returns {boolean}
 */
export function isTopicSwitch(query) {
  if (!query || typeof query !== 'string') return false;

  // If query contains continuity pronouns referring to a preceding entity, it is NOT a topic switch
  const hasContinuity = CONTINUITY_PRONOUNS.some((p) => p.test(query));
  if (hasContinuity) {
    return false;
  }

  return GENERAL_TOPIC_PATTERNS.some((p) => p.test(query));
}

/**
 * Checks whether the query is an elliptical follow-up that relies on prior context.
 *
 * @param {string} query
 * @returns {boolean}
 */
export function isFollowUpQuery(query) {
  if (!query || typeof query !== 'string') return false;

  const hasExplicitProgram = Boolean(extractProgramFromText(query));
  if (hasExplicitProgram) {
    return false; // Has its own program, not elliptical
  }

  const hasContinuity = CONTINUITY_PRONOUNS.some((p) => p.test(query));
  const hasFeeFollowUp = FEE_FOLLOW_UP_PATTERNS.some((p) => p.test(query));
  const hasCriteriaFollowUp = CRITERIA_FOLLOW_UP_PATTERNS.some((p) => p.test(query));
  const hasScholarshipFollowUp = SCHOLARSHIP_FOLLOW_UP_PATTERNS.some((p) => p.test(query));
  const hasAppFollowUp = APPLICATION_FOLLOW_UP_PATTERNS.some((p) => p.test(query));
  const hasDocFollowUp = DOCUMENTS_FOLLOW_UP_PATTERNS.some((p) => p.test(query));
  const hasGenericFollowUp = GENERIC_FOLLOW_UP_PATTERNS.some((p) => p.test(query));

  // Very short questions (under 6 words) without a subject are commonly follow-ups
  const wordCount = query.trim().split(/\s+/).length;
  const isShortQuestion = wordCount <= 6 && /\?|kitni|kitna|total|kya|hai|hogi|fees|rate|criteria|marks|apply|documents/i.test(query);

  return (
    hasContinuity ||
    hasFeeFollowUp ||
    hasCriteriaFollowUp ||
    hasScholarshipFollowUp ||
    hasAppFollowUp ||
    hasDocFollowUp ||
    hasGenericFollowUp ||
    isShortQuestion
  );
}

/**
 * Detects whether the query expresses an intent to seek admission without specifying a program,
 * and no active program is currently present in conversation history.
 *
 * @param {string} query
 * @param {Array<{ role: string, content: string }>} [history=[]]
 * @returns {boolean}
 */
export function isGeneralAdmissionInquiryWithoutProgram(query, history = []) {
  if (!query || typeof query !== 'string') return false;
  const cleanQ = query.trim().toLowerCase();

  // If query specifies its own program, it does not lack program details
  if (extractProgramFromText(cleanQ)) {
    return false;
  }

  // If query is an admission schedule, deadline, or status query, bypass clarifying question
  // so that official contacts and fallback guidance can be returned instead
  if (isAdmissionScheduleOrStatusQuery(cleanQ)) {
    return false;
  }

  // If history already has an active program within the last 4 turns, it's not missing
  const pruned = pruneTurns(history, 4);
  for (let i = pruned.length - 1; i >= 0; i--) {
    if (extractProgramFromText(pruned[i]?.content || '')) {
      return false;
    }
  }

  // If asking about location, leadership, campus, contact info, do not trigger admission clarification
  if (isTopicSwitch(cleanQ)) return false;
  if (/\b(?:phone|call|contact|number|email|address|campuses?|location|kahan|kidhar|timing|timings)\b/i.test(cleanQ)) {
    return false;
  }

  // Check general admission intent keywords
  const hasAdmissionWord = /\b(?:admission|admissions|dakhla|dakhle|apply|enrol(?:l)?|enrol(?:l)ment)\b/i.test(cleanQ);
  const hasInquiryIntent =
    /\b(?:lena\s+hai|chahiye|chahta|chahti|hona|kaise|karun|karna|process|criteria|requirements?|open|start|information|maloomat|procedure)\b/i.test(cleanQ) ||
    /\b(?:want|get|take|how\s+to|interested|need)\b/i.test(cleanQ);

  // Short direct admission queries
  const isDirectAdmissionIntent =
    /^(?:mujhe\s+)?admission\s+(?:lena\s+hai|chahiye|kaise\s+milega|open\s+hain\??)$/i.test(cleanQ) ||
    /^(?:i\s+want\s+(?:to\s+take\s+)?admission|how\s+to\s+take\s+admission\??)$/i.test(cleanQ) ||
    /^(?:admission\s+criteria\s+kya\s+hai\??|what\s+is\s+the\s+admission\s+criteria\??)$/i.test(cleanQ);

  return (hasAdmissionWord && hasInquiryIntent) || isDirectAdmissionIntent;
}

/**
 * Generates polite, natural conversational clarification asking which program the user is interested in.
 * Matches user language (Roman Urdu, English, Urdu script).
 *
 * @param {string} query
 * @returns {string}
 */
export function generateAdmissionClarificationMessage(query) {
  const isUrduScript = /[\u0600-\u06FF]/.test(query);
  const isRomanUrdu =
    /\b(?:hai|hain|kya|mujhe|lena|chahta|chahti|kaise|chahiye|mein|karein|batao|dakhla)\b/i.test(query);

  if (isUrduScript) {
    return 'آپ انڈس یونیورسٹی کے کس پروگرام میں داخلہ لینا چاہتے ہیں؟ (مثلاً بی ایس سافٹ ویئر انجینئرنگ، بی ایس کمپیوٹر سائنس، بی بی اے، ڈی پی ٹی وغیرہ) تاکہ میں آپ کو اس کی اہلیت کے معیار، فیس اور داخلہ کے طریقہ کار کی مکمل معلومات فراہم کر سکوں۔';
  }

  if (isRomanUrdu) {
    return 'Aap Indus University ke kis program mein admission lena chahte hain? (Jaise ke BS Software Engineering, BS Computer Science, BBA, DPT, vaghaira) Taake main aap ko us program ke admission criteria, fee structure aur application process ki mukammal official maloomat faraham kar sakun.';
  }

  return 'Which program at Indus University are you interested in applying for? (e.g., BS Software Engineering, BS Computer Science, BBA, DPT, etc.) Please specify the program so I can provide the official admission eligibility criteria, fee structure, and application details.';
}

/**
 * Contextualizes a user query using conversation message history.
 *
 * Rules:
 * 1. Strictly prunes conversation history to the last 4 turns (max 8 messages).
 * 2. If query explicitly specifies a program:
 *    - If previous turn was a program clarification question, contextualize as full admission inquiry for that program.
 *    - Otherwise, sets program active and does not inject stale program.
 * 3. If query is a general topic switch (campuses, VC, contacts), do not carry over program context.
 * 4. If query is an elliptical follow-up and history contains an active program:
 *    - Resolves pronouns ("iska", "iski", "iske", "unka", "ye", "it") to the active program.
 *    - Formulates an accurate standalone retrieval query preserving the specific intent.
 * 5. Preserves language and user intent.
 *
 * @param {string} currentQuery - Raw current user query
 * @param {Array<{ role: string, content: string }>} history - Conversation history
 * @returns {{
 *   contextualizedQuery: string,
 *   activeProgram: string | null,
 *   isFollowUp: boolean,
 *   isTopicSwitch: boolean,
 *   needsClarification?: boolean
 * }}
 */
export function contextualizeQuery(currentQuery, history = []) {
  if (!currentQuery || typeof currentQuery !== 'string') {
    return {
      contextualizedQuery: '',
      activeProgram: null,
      isFollowUp: false,
      isTopicSwitch: false,
    };
  }

  const cleanedQuery = currentQuery.trim();
  const prunedHistory = pruneTurns(history, 4);

  // 1. Check if the current query compares multiple programs
  const multiPrograms = extractMultiplePrograms(cleanedQuery);
  if (multiPrograms.length >= 2) {
    const compLabel = multiPrograms.map((p) => p.canonical).join(' vs ');
    return {
      contextualizedQuery: cleanedQuery,
      activeProgram: compLabel,
      isFollowUp: false,
      isTopicSwitch: false,
      isComparison: true,
      comparedPrograms: multiPrograms.map((p) => p.canonical),
    };
  }

  // 1B. Check if this is a Program Finder / Eligibility Discovery query
  if (isProgramFinderQuery(cleanedQuery, prunedHistory)) {
    const profile = extractStudentProfile(cleanedQuery, prunedHistory);
    return {
      contextualizedQuery: cleanedQuery,
      activeProgram: 'Program Finder',
      isFollowUp: false,
      isTopicSwitch: false,
      isProgramFinder: true,
      studentProfile: profile,
    };
  }

  // 2. Check if the current query introduces its own single program
  const explicitProgram = extractProgramFromText(cleanedQuery);

  // Check if previous assistant message was asking for program clarification
  const lastMessage = prunedHistory.length > 0 ? prunedHistory[prunedHistory.length - 1] : null;
  const wasClarificationTurn =
    lastMessage &&
    lastMessage.role === 'assistant' &&
    /\b(?:kis\s+program|which\s+program|پروگرام\s+میں)\b/i.test(lastMessage.content || '');

  if (explicitProgram) {
    if (wasClarificationTurn) {
      return {
        contextualizedQuery: `${explicitProgram} admission criteria eligibility and requirements`,
        activeProgram: explicitProgram,
        isFollowUp: true,
        isTopicSwitch: false,
      };
    }
    return {
      contextualizedQuery: cleanedQuery,
      activeProgram: explicitProgram,
      isFollowUp: false,
      isTopicSwitch: false,
    };
  }

  // 2. Check for general topic switch (campuses, VC, leadership, contacts)
  if (isTopicSwitch(cleanedQuery)) {
    return {
      contextualizedQuery: cleanedQuery,
      activeProgram: null,
      isFollowUp: false,
      isTopicSwitch: true,
    };
  }

  // 3. Inspect pruned history for active program if query is an elliptical follow-up
  if (!Array.isArray(prunedHistory) || prunedHistory.length === 0) {
    return {
      contextualizedQuery: cleanedQuery,
      activeProgram: null,
      isFollowUp: false,
      isTopicSwitch: false,
    };
  }

  // Disambiguation Check: If the prior turn discussed multiple programs (e.g. from a comparison)
  // and the user asks a singular follow-up ("What is its fee?", "What is the duration of this program?", "Iski fee?")
  // without specifying which program, ask a clarifying question to disambiguate.
  const isSingularFollowUp =
    /\b(?:it|its|this|the\s+program|the\s+degree|is\s+program|is\s+degree|iska|iski|iske|uske|uska|uski)\b/i.test(cleanedQuery) ||
    /^(?:fee|fees|duration|criteria|eligibility)\s*(?:kitni|kitna|kya|hai|\?)?$/i.test(cleanedQuery);
  const isPluralFollowUp = /\b(?:both|dono|in\s+dono|un\s+dono|their|theirs|all)\b/i.test(cleanedQuery);

  if (isSingularFollowUp && !isPluralFollowUp) {
    const lastUserTurn = [...prunedHistory].reverse().find((m) => m.role === 'user');
    const multiProgs = extractMultiplePrograms(lastUserTurn?.content || '');

    if (multiProgs.length >= 2) {
      const p1 = multiProgs[0].canonical;
      const p2 = multiProgs[1].canonical;
      const isRomanUrdu = /\b(?:hai|hain|kya|mein|iski|iska|kitni|kitna)\b/i.test(cleanedQuery);
      const isUrduScript = /[\u0600-\u06FF]/.test(cleanedQuery);

      let clarificationMessage = `Are you asking about ${p1} or ${p2}? Please specify which program you would like information for.`;
      if (isUrduScript) {
        clarificationMessage = `کیا آپ ${p1} کے بارے میں پوچھ رہے ہیں یا ${p2} کے بارے میں؟ برائے مہربانی پروگرام واضح کریں۔`;
      } else if (isRomanUrdu) {
        clarificationMessage = `Aap ${p1} ke baare mein pooch rahe hain ya ${p2} ke baare mein? Barah-e-karam program wazeh karein.`;
      }

      return {
        contextualizedQuery: cleanedQuery,
        activeProgram: null,
        isFollowUp: true,
        isTopicSwitch: false,
        needsClarification: true,
        clarificationMessage,
        comparedPrograms: [p1, p2],
      };
    }
  }

  // Search pruned history in reverse (most recent message first)
  // Skip assistant clarification prompts listing sample programs as examples
  let activeProgram = null;
  for (let i = prunedHistory.length - 1; i >= 0; i--) {
    const msg = prunedHistory[i];
    if (msg && typeof msg.content === 'string') {
      if (
        msg.role === 'assistant' &&
        /\b(?:kis\s+program\s+mein\s+admission|which\s+program\s+at\s+indus\s+university\s+are\s+you\s+interested|پروگرام\s+میں\s+داخلہ\s+لینا\s+چاہتے\s+ہیں)\b/i.test(msg.content)
      ) {
        continue;
      }
      const prog = extractProgramFromText(msg.content);
      if (prog) {
        activeProgram = prog;
        break;
      }
    }
  }

  if (!activeProgram) {
    return {
      contextualizedQuery: cleanedQuery,
      activeProgram: null,
      isFollowUp: false,
      isTopicSwitch: false,
    };
  }

  // 4. Construct contextualized query for retrieval based on follow-up intent
  const isRegistrationFollowUp = /\b(?:registration|add\s+karo|shamil\s+karo|degree\s+fee|bhi\s+add)\b/i.test(cleanedQuery);
  const isDurationFollowUp =
    !isRegistrationFollowUp &&
    (/\b(?:duration|how\s+long|kitne\s+saal|kitne\s+semester)\b/i.test(cleanedQuery) ||
      (/\b(?:years?|semesters?)\b/i.test(cleanedQuery) && !/\b(?:fee|fees|registration|tuition|charges?)\b/i.test(cleanedQuery)));
  const isFeeFollowUp = FEE_FOLLOW_UP_PATTERNS.some((p) => p.test(cleanedQuery));
  const isTotalFollowUp = /\b(?:total|overall|poori|tamam|pure|full|kitni\s+hogi|all\s+credit)\b/i.test(cleanedQuery);
  const isScholarshipFollowUp = SCHOLARSHIP_FOLLOW_UP_PATTERNS.some((p) => p.test(cleanedQuery));
  const isAppProcedureFollowUp = APPLICATION_FOLLOW_UP_PATTERNS.some((p) => p.test(cleanedQuery));
  const isDocumentsFollowUp = DOCUMENTS_FOLLOW_UP_PATTERNS.some((p) => p.test(cleanedQuery));
  const isCriteriaFollowUp = CRITERIA_FOLLOW_UP_PATTERNS.some((p) => p.test(cleanedQuery));

  let contextualizedQuery = cleanedQuery;

  if (isRegistrationFollowUp) {
    contextualizedQuery = `Registration fee per semester, degree fee and additional charges for ${activeProgram}. ${cleanedQuery}`;
  } else if (isDurationFollowUp) {
    contextualizedQuery = `Program duration, semesters, and details for ${activeProgram}. ${cleanedQuery}`;
  } else if (isTotalFollowUp) {
    contextualizedQuery = `Total tuition fee and required credit hours calculation for ${activeProgram}. ${cleanedQuery}`;
  } else if (isFeeFollowUp) {
    contextualizedQuery = `Fee structure, tuition fee per credit hour and required credit hours for ${activeProgram}. ${cleanedQuery}`;
  } else if (isScholarshipFollowUp) {
    contextualizedQuery = `Fee Structure & Scholarship Policy, financial assistance and fee concessions for ${activeProgram} at Indus University. ${cleanedQuery}`;
  } else if (isAppProcedureFollowUp) {
    contextualizedQuery = `Admission procedure, online admission form, how to apply and required documents for ${activeProgram}. ${cleanedQuery}`;
  } else if (isDocumentsFollowUp) {
    contextualizedQuery = `Required documents and certificates for admission in ${activeProgram}. ${cleanedQuery}`;
  } else if (isCriteriaFollowUp) {
    contextualizedQuery = `General Admissions Criteria, eligibility requirements and minimum marks for ${activeProgram}. ${cleanedQuery}`;
  } else if (GENERIC_FOLLOW_UP_PATTERNS.some((p) => p.test(cleanedQuery))) {
    contextualizedQuery = `Eligibility criteria and duration for ${activeProgram}. ${cleanedQuery}`;
  } else {
    contextualizedQuery = `${activeProgram} ${cleanedQuery}`;
  }

  return {
    contextualizedQuery,
    activeProgram,
    isFollowUp: true,
    isTopicSwitch: false,
  };
}

export default {
  extractProgramFromText,
  isTopicSwitch,
  isFollowUpQuery,
  isGeneralAdmissionInquiryWithoutProgram,
  generateAdmissionClarificationMessage,
  contextualizeQuery,
  isProgramFinderQuery,
  extractStudentProfile,
  matchProgramsForStudent,
  pruneTurns,
  SessionManager,
  defaultSessionManager,
};
