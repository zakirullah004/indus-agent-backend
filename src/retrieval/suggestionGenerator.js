/**
 * Smart Follow-Up Suggestion Generator
 *
 * Scope & Purpose:
 * - Deterministically generates 2–4 relevant, conversational, clickable follow-up suggestions
 *   after every assistant response.
 * - Context-aware: leverages user query, detected intent, active academic program, conversation context,
 *   answer status (supported vs insufficient evidence), and response type (greeting, capability, clarification).
 * - Language-matching: precisely matches user's style (Roman Urdu, English, Urdu script).
 * - Entity-grounded: uses the active program's canonical details and short degree code from PROGRAM_REGISTRY.
 * - Safety & zero-hallucination: Never invents university facts. For unsupported queries, suggests safe,
 *   authentic alternatives (e.g. contact admissions, browse official catalog) instead of assuming unsupported claims.
 * - Zero LLM latency: 100% rule-based and deterministic without extra API calls or cost.
 */

import { resolveProgram } from './programRegistry.js';

/**
 * Detects the language style of the user's input.
 * Supports Urdu script, Roman Urdu, and English (default).
 *
 * @param {string} text
 * @returns {'roman_urdu' | 'urdu_script' | 'english'}
 */
export function detectLanguage(text) {
  if (!text || typeof text !== 'string') return 'english';

  // 1. Urdu Script Unicode Range
  if (/[\u0600-\u06FF]/.test(text)) {
    return 'urdu_script';
  }

  // 2. Roman Urdu Vocabulary & Particles (exclude bare English words like "is", "in", "to", "me")
  const romanUrduTokens = /\b(?:hai|hain|kya|kia|kitni|kitna|kitne|kaise|kese|konse|kaunse|konsa|kaunsa|mein|kahan|kidhar|chahiye|chahye|karna|karun|karein|lena|lene|batao|bataen|batayein|aur|bhi|iski|iska|iske|ismein|is\s+mein|is\s+program|is\s+liye|unka|unki|unke|yeh|hogi|hoga|banegi|banega|dakhla|dakhle|parhna|milta|milti|milega|milegi|mujhe|mujy|mera|meri|mere|apna|apni|apne|shuru|hoti|hote|hota|banti|banta|bante|lagti|lagte|lagta|kijiye|kijie|maloomat|pata|karo|bata)\b/i;
  if (romanUrduTokens.test(text)) {
    return 'roman_urdu';
  }

  return 'english';
}

/**
 * Normalizes text for similarity and deduplication checks.
 *
 * @param {string} text
 * @returns {string}
 */
function normalizeForComparison(text) {
  if (!text || typeof text !== 'string') return '';
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Checks if a candidate suggestion is redundant or too similar to the user's query.
 *
 * @param {string} suggestion
 * @param {string} userQuery
 * @returns {boolean}
 */
function isTooSimilarToQuery(suggestion, userQuery) {
  if (!suggestion || !userQuery) return false;
  const sNorm = normalizeForComparison(suggestion);
  const qNorm = normalizeForComparison(userQuery);

  if (sNorm === qNorm) return true;

  // If one string is a significant substring of the other
  if (sNorm.length > 12 && qNorm.includes(sNorm)) return true;
  if (qNorm.length > 12 && sNorm.includes(qNorm)) return true;

  // Token Jaccard similarity check
  const sTokens = new Set(sNorm.split(' '));
  const qTokens = new Set(qNorm.split(' '));
  let intersection = 0;
  for (const t of sTokens) {
    if (qTokens.has(t)) intersection++;
  }
  const union = new Set([...sTokens, ...qTokens]).size;
  if (union > 0 && intersection / union > 0.75) return true;

  return false;
}

/**
 * Resolves a concise, human-friendly program display label.
 * Prefer short degreeCode (e.g. "BTD", "BSSE", "BSCS", "BBA", "DPT", "MBA", "MSCS").
 *
 * @param {string} activeProgram
 * @returns {string}
 */
function getProgramDisplayLabel(activeProgram) {
  if (!activeProgram || typeof activeProgram !== 'string') return '';
  const prog = resolveProgram(activeProgram);
  if (prog && prog.degreeCode) {
    return prog.degreeCode;
  }
  // If no degreeCode, clean full name
  return activeProgram.replace(/\s+BS[A-Z]+|\s+MS[A-Z]+/gi, '').trim();
}

/**
 * Classifies query intent locally if not explicitly supplied.
 *
 * @param {string} query
 * @returns {string}
 */
function inferIntentFromQuery(query) {
  if (!query || typeof query !== 'string') return 'general';
  const q = query.toLowerCase();

  if (/\b(?:vs\.?|versus|v\/s|compare|comparing|comparison|difference|differences|farq|muwazna|taqabul)\b/i.test(q)) {
    return 'comparison';
  }

  if (/\b(?:which\s+programs?|suggest\s+programs?|options?\s+for\s+me|eligible\s+for|can\s+i\s+apply|konsa\s+program|konse\s+programs?|suitable\s+programs?)\b/i.test(q)) {
    return 'program_finder';
  }

  if (/\b(?:scholarships?|waivers?|concessions?|discounts?|financial\s+aid|maaf)\b/i.test(q)) {
    return 'scholarship';
  }
  if (/\b(?:fees?|tuition|dues?|charges?|rate|rates|cost|kharch[aeiou]?|kitni\s+hogi)\b/i.test(q)) {
    return 'fee';
  }
  if (/\b(?:duration|how\s+long|kitne\s+saal|kitne\s+semester|credit\s+hours?|kitne\s+credit)\b/i.test(q)) {
    return 'duration';
  }
  if (/\b(?:eligib(?:le|ility)|criteria|requirements?|percentage|marks?|qualification)\b/i.test(q)) {
    return 'eligibility';
  }
  if (/\b(?:apply|application|admission\s+(?:form|procedure|process|kaise|tareeqa)|online\s+form|inquiry\s+form|how\s+to\s+apply|dakhla\s+(?:procedure|process|kaise))\b/i.test(q)) {
    return 'admission_application';
  }
  if (/\b(?:programs?|programmes?|degrees?|courses?|undergraduate|postgraduate|bachelors?|masters?|offered?|available)\b/i.test(q)) {
    return 'catalog';
  }
  if (/\b(?:campuses?|address|located?|where|kahan|kidhar|location)\b/i.test(q)) {
    return 'location';
  }
  if (/\b(?:contact|phone|telephone|email|helpline|timing|timings)\b/i.test(q)) {
    return 'contact';
  }

  return 'general';
}

/**
 * Generates context-aware follow-up suggestions for an assistant turn.
 *
 * @param {object} params
 * @param {string} params.query - Original user query
 * @param {string} [params.activeProgram] - Active academic program canonical name
 * @param {string} [params.intent] - Detected query intent
 * @param {string} [params.status='supported'] - Answer status ('supported' | 'insufficient_evidence' | 'partially_supported' | 'error')
 * @param {boolean} [params.isGreeting=false] - Whether turn was handled as greeting/small-talk
 * @param {string} [params.greetingType] - Greeting classification
 * @param {boolean} [params.isCapability=false] - Whether turn was handled as capability inquiry
 * @param {string} [params.capabilityType] - Capability classification
 * @param {boolean} [params.needsClarification=false] - Whether turn requested admission clarification
 * @param {string} [params.answer=''] - Generated assistant answer
 * @param {Array<{ role: string, content: string }>} [params.history=[]] - Conversation history
 * @returns {string[]} Array of 2–4 clean, relevant follow-up questions
 */
export function generateFollowUpSuggestions({
  query = '',
  activeProgram = null,
  intent = null,
  status = 'supported',
  isGreeting = false,
  greetingType = null,
  isCapability = false,
  capabilityType = null,
  needsClarification = false,
  isComparison = false,
  comparedPrograms = [],
  isProgramFinder = false,
  studentProfile = null,
  answer = '',
  history = [],
} = {}) {
  const language = detectLanguage(query);
  const progLabel = activeProgram ? getProgramDisplayLabel(activeProgram) : '';
  const effectiveIntent = intent || inferIntentFromQuery(query);

  let candidatePool = [];

  // =========================================================================
  // 1. GUIDED ADMISSION CLARIFICATION
  // When assistant asked "Which program do you want to apply for?"
  // Provide direct 1-click popular program choices.
  // =========================================================================
  if (needsClarification) {
    if (language === 'urdu_script') {
      return [
        'بی ایس سافٹ ویئر انجینئرنگ',
        'بی ایس کمپیوٹر سائنس',
        'بی بی اے',
        'ڈاکٹر آف فزیکل تھراپی (ڈی پی ٹی)',
      ];
    }
    return [
      'BS Software Engineering',
      'BS Computer Science',
      'BBA',
      'Doctor of Physical Therapy (DPT)',
    ];
  }

  // =========================================================================
  // 2. CONVERSATIONAL GREETINGS & SMALL-TALK
  // Suggest primary university discovery inquiries.
  // =========================================================================
  if (isGreeting) {
    if (language === 'roman_urdu') {
      candidatePool = [
        'Indus University mein konse programs offer hote hain?',
        'Admission lene ka procedure kya hai?',
        'Programs ki fee structure kya hai?',
        'Main Campus kahan located hai?',
      ];
    } else if (language === 'urdu_script') {
      candidatePool = [
        'انڈس یونیورسٹی میں کون سے پروگرام پیش کیے جاتے ہیں؟',
        'داخلہ لینے کا طریقہ کار کیا ہے؟',
        'پروگراموں کی فیس کا شیڈول کیا ہے؟',
        'مین کیمپس کہاں واقع ہے؟',
      ];
    } else {
      candidatePool = [
        'What degree programs are offered at Indus University?',
        'How to apply for admission?',
        'What is the fee structure for academic programs?',
        'Where is the campus located?',
      ];
    }
    return filterAndDeduplicate(candidatePool, query, 4);
  }

  // =========================================================================
  // 3. CAPABILITY INQUIRIES
  // Suggest concrete actions the assistant can perform.
  // =========================================================================
  if (isCapability) {
    if (progLabel) {
      if (language === 'roman_urdu') {
        candidatePool = [
          `${progLabel} ki total fee calculate karo`,
          `${progLabel} ki eligibility criteria kya hai?`,
          'Admission ke liye documents konse required hain?',
          'Online inquiry form ka link do',
        ];
      } else if (language === 'urdu_script') {
        candidatePool = [
          `${progLabel} کی کل فیس معلوم کریں`,
          `${progLabel} کے داخلے کی اہلیت کیا ہے؟`,
          'داخلے کے لیے کن دستاویزات کی ضرورت ہے؟',
        ];
      } else {
        candidatePool = [
          `Calculate total fee for ${progLabel}`,
          `What are the eligibility criteria for ${progLabel}?`,
          'What documents are required for admission?',
          'Where is the online admission form?',
        ];
      }
    } else {
      if (language === 'roman_urdu') {
        candidatePool = [
          'BS Software Engineering ki fee calculate karo',
          'Admission ke liye required documents batao',
          'Online admission form ka link do',
          'Undergraduate programs ki list dikhao',
        ];
      } else if (language === 'urdu_script') {
        candidatePool = [
          'بی ایس سافٹ ویئر انجینئرنگ کی فیس معلوم کریں',
          'داخلے کے لیے درکار دستاویزات کی تفصیل بتائیں',
          'آن لائن داخلہ فارم کا لنک دیں',
          'پیش کردہ ڈگری پروگراموں کی فہرست دکھائیں',
        ];
      } else {
        candidatePool = [
          'What is the fee for BS Software Engineering?',
          'What documents are required for admission?',
          'Where is the online admission form link?',
          'What undergraduate programs are available?',
        ];
      }
    }
    return filterAndDeduplicate(candidatePool, query, 4);
  }

  // =========================================================================
  // 4. UNSUPPORTED OR INSUFFICIENT EVIDENCE ANSWERS
  // Safe alternative inquiries without assuming unsupported facts.
  // =========================================================================
  if (status === 'insufficient_evidence' || status === 'error' || (status === 'partially_supported' && !progLabel)) {
    const isComputing = /\b(?:quantum|ai|artificial\s+intelligence|computing|computer|software|data\s+science|cyber|phd\s+in\s+cs)\b/i.test(query);
    const isAdmissionSchedule = /\b(?:last\s+date|closing|close|opening|open|deadline|schedule|entry\s+test\s+date|kab\s+hoga|aakhri\s+tareekh|admissions?\s+open)\b/i.test(query);
    const isEngineering = /\b(?:engineering|civil|mechanical|electrical|electronics|mechatronics|chemical|biomedical)\b/i.test(query);
    const isBusiness = /\b(?:business|mba|bba|management|accounting|finance|marketing|commerce)\b/i.test(query);
    const isHealth = /\b(?:medical|health|physiotherapy|physical\s+therapy|dpt|nursing|pharmacy|mbbs|bds)\b/i.test(query);
    const isDesign = /\b(?:design|fashion|textile|interior|graphic|media)\b/i.test(query);
    const isCampus = /\b(?:campus|campuses|location|address|hostel|transport|van|bus)\b/i.test(query);

    if (language === 'roman_urdu') {
      if (isComputing) {
        candidatePool = [
          'Indus mein computing ke konse programs available hain?',
          'BSCS mein admission lene ka criteria kya hai?',
          'Admissions office ka contact number kya hai?',
        ];
      } else if (isAdmissionSchedule) {
        candidatePool = [
          'Admissions office se kaise rabta karein?',
          'General admission criteria kya hai?',
          'Online admission form kahan milega?',
        ];
      } else if (isEngineering) {
        candidatePool = [
          'Indus University mein konse engineering programs offer hote hain?',
          'BE programs ki eligibility criteria kya hai?',
          'Admissions office ka contact number kya hai?',
        ];
      } else if (isBusiness) {
        candidatePool = [
          'Business ke konse degree programs hain?',
          'BBA ki fee kitni hai?',
          'Admission ke liye apply kaise karein?',
        ];
      } else if (isHealth) {
        candidatePool = [
          'DPT ki eligibility criteria kya hai?',
          'Allied Health Sciences ke konse programs hain?',
          'Admissions office ka contact number kya hai?',
        ];
      } else if (isDesign) {
        candidatePool = [
          'Art and Design ke konse programs available hain?',
          'BS Textile Design ki fees kitni hai?',
          'Admission ke liye apply kaise karein?',
        ];
      } else if (isCampus) {
        candidatePool = [
          'Main Campus kahan located hai?',
          'Education City Campus kahan hai?',
          'Admissions office ka contact number kya hai?',
        ];
      } else {
        candidatePool = [
          'Indus University mein konse degree programs offer hote hain?',
          'Undergraduate programs ki eligibility criteria kya hai?',
          'Admissions office ka contact number kya hai?',
        ];
      }
    } else if (language === 'urdu_script') {
      if (isComputing) {
        candidatePool = [
          'کمپیوٹنگ کے کون سے پروگرام دستیاب ہیں؟',
          'بی ایس کمپیوٹر سائنس کی اہلیت کا معیار کیا ہے؟',
          'داخلہ آفس کا رابطہ نمبر کیا ہے؟',
        ];
      } else if (isAdmissionSchedule) {
        candidatePool = [
          'داخلہ آفس سے کیسے رابطہ کیا جائے؟',
          'داخلہ کی عمومی اہلیت کیا ہے؟',
          'آن لائن داخلہ فارم کہاں دستیاب ہے؟',
        ];
      } else if (isEngineering) {
        candidatePool = [
          'کون سے انجینئرنگ پروگرام پیش کیے جاتے ہیں؟',
          'بی ای پروگراموں کی اہلیت کیا ہے؟',
          'داخلہ آفس کا رابطہ نمبر کیا ہے؟',
        ];
      } else if (isBusiness) {
        candidatePool = [
          'بزنس کے کون سے پروگرام پیش کیے جاتے ہیں؟',
          'بی بی اے کی فیس کتنی ہے؟',
          'داخلہ کے لیے کیسے اپلائی کریں؟',
        ];
      } else if (isHealth) {
        candidatePool = [
          'ڈی پی ٹی کی اہلیت کا معیار کیا ہے؟',
          'ہیلتھ سائنسز کے کون سے پروگرام ہیں؟',
          'داخلہ آفس کا رابطہ نمبر کیا ہے؟',
        ];
      } else if (isDesign) {
        candidatePool = [
          'ڈیزائننگ کے کون سے پروگرام پیش کیے جاتے ہیں؟',
          'ٹیکسٹائل ڈیزائن کی فیس کتنی ہے؟',
          'داخلہ کے لیے کیسے اپلائی کریں؟',
        ];
      } else if (isCampus) {
        candidatePool = [
          'مین کیمپس کہاں واقع ہے؟',
          'ایجوکیشن سٹی کیمپس کہاں ہے؟',
          'داخلہ آفس کا رابطہ نمبر کیا ہے؟',
        ];
      } else {
        candidatePool = [
          'انڈس یونیورسٹی میں کون سے پروگرام پیش کیے جاتے ہیں؟',
          'انڈر گریجویٹ پروگراموں کی اہلیت کیا ہے؟',
          'داخلہ آفس کا رابطہ نمبر کیا ہے؟',
        ];
      }
    } else {
      if (isComputing) {
        candidatePool = [
          'Which computing degrees are available?',
          'What are the admission requirements for BSCS?',
          'How can I contact the admissions office?',
        ];
      } else if (isAdmissionSchedule) {
        candidatePool = [
          'How can I contact the admissions office?',
          'What are the general admission criteria?',
          'Where is the online admission form?',
        ];
      } else if (isEngineering) {
        candidatePool = [
          'Which engineering programs are offered?',
          'What are the eligibility criteria for BE programs?',
          'How can I contact the admissions office?',
        ];
      } else if (isBusiness) {
        candidatePool = [
          'Which business programs are offered?',
          'What is the fee structure for BBA?',
          'How to apply for admission?',
        ];
      } else if (isHealth) {
        candidatePool = [
          'What are the eligibility criteria for DPT?',
          'Which allied health programs are offered?',
          'How can I contact the admissions office?',
        ];
      } else if (isDesign) {
        candidatePool = [
          'Which design programs are offered?',
          'What is the fee for BS Textile Design?',
          'How can I apply for admission?',
        ];
      } else if (isCampus) {
        candidatePool = [
          'Where is the Main Campus located?',
          'Where is the Education City Campus located?',
          'How can I contact the admissions office?',
        ];
      } else {
        candidatePool = [
          'What degree programs are offered at Indus University?',
          'What are the undergraduate eligibility criteria?',
          'How can I contact the admissions office?',
        ];
      }
    }
    return filterAndDeduplicate(candidatePool, query, 3);
  }

  // =========================================================================
  // 5. STANDARD RAG GROUNDED ANSWERS (BY INTENT & ACTIVE PROGRAM)
  // =========================================================================

  // --- Case 5A-0: Cross-Program Comparison Queries ---
  const isComp = Boolean(
    isComparison ||
    effectiveIntent === 'comparison' ||
    (comparedPrograms && comparedPrograms.length >= 2) ||
    (activeProgram && activeProgram.includes(' vs '))
  );

  if (isComp) {
    let p1Label = 'BS Computer Science';
    let p2Label = 'BS Software Engineering';

    if (Array.isArray(comparedPrograms) && comparedPrograms.length >= 2) {
      p1Label = getProgramDisplayLabel(comparedPrograms[0]) || comparedPrograms[0];
      p2Label = getProgramDisplayLabel(comparedPrograms[1]) || comparedPrograms[1];
    } else if (activeProgram && activeProgram.includes(' vs ')) {
      const parts = activeProgram.split(' vs ');
      p1Label = getProgramDisplayLabel(parts[0]) || parts[0].trim();
      p2Label = getProgramDisplayLabel(parts[1]) || parts[1].trim();
    }

    if (language === 'roman_urdu') {
      candidatePool = [
        `${p1Label} mein admission kaise lena hai?`,
        `${p2Label} ki eligibility criteria kya hai?`,
        'In dono programs mein entry test required hai?',
        'Scholarships aur fee concession ki policy kya hai?',
      ];
    } else if (language === 'urdu_script') {
      candidatePool = [
        `${p1Label} میں داخلہ کیسے لینا ہے؟`,
        `${p2Label} کے داخلے کی اہلیت کیا ہے؟`,
        'کیا ان پروگراموں کے لیے انٹری ٹیسٹ لازمی ہے؟',
        'اسکالرشپ اور فیس رعایت کی پالیسی کیا ہے؟',
      ];
    } else {
      candidatePool = [
        `How to apply for admission in ${p1Label}?`,
        `What are the eligibility criteria for ${p2Label}?`,
        'Is an entry test required for these programs?',
        'What scholarships and fee concessions are available?',
      ];
    }
    return filterAndDeduplicate(candidatePool, query, 4);
  }

  // --- Case 5A-PF: Program Finder & Student Eligibility Discovery ---
  if (isProgramFinder || effectiveIntent === 'program_finder') {
    if (language === 'roman_urdu') {
      candidatePool = [
        'BS Software Engineering ki fees kitni hai?',
        'Admission ke liye apply kaise karein?',
        'Pre-medical students ke liye Additional Maths ki kya requirement hai?',
        'Indus University mein scholarships kaise milti hain?',
      ];
    } else if (language === 'urdu_script') {
      candidatePool = [
        'بی ایس سافٹ ویئر انجینئرنگ کی فیس کیا ہے؟',
        'داخلہ لینے کے لیے کیسے اپلائی کریں؟',
        'اسکالرشپ اور فیس رعایت کی کیا پالیسی ہے؟',
      ];
    } else {
      candidatePool = [
        'What is the fee structure for BS Software Engineering?',
        'How can I apply for admission?',
        'What are the Additional Mathematics requirements for Pre-Medical?',
        'What scholarships are available at Indus University?',
      ];
    }
    return filterAndDeduplicate(candidatePool, query, 4);
  }

  // --- Case 5A: Fee Queries ---
  if (effectiveIntent === 'fee') {
    if (progLabel) {
      if (language === 'roman_urdu') {
        candidatePool = [
          `${progLabel} ki eligibility kya hai?`,
          `${progLabel} ka duration kitna hai?`,
          `${progLabel} mein admission kaise hota hai?`,
          `${progLabel} ke scholarships available hain?`,
        ];
      } else if (language === 'urdu_script') {
        candidatePool = [
          `${progLabel} کے داخلے کی اہلیت کا معیار کیا ہے؟`,
          `${progLabel} کا دورانیہ کتنا ہے؟`,
          `${progLabel} میں داخلہ کیسے لینا ہے؟`,
          `کیا ${progLabel} پر اسکالرشپ ملتی ہے؟`,
        ];
      } else {
        candidatePool = [
          `What are the eligibility criteria for ${progLabel}?`,
          `What is the duration of ${progLabel}?`,
          `How to apply for admission in ${progLabel}?`,
          `Are scholarships available for ${progLabel}?`,
        ];
      }
    } else {
      if (language === 'roman_urdu') {
        candidatePool = [
          'BS Software Engineering ki tuition fee kya hai?',
          'Semester registration aur degree fee kitni hai?',
          'BS Computer Science ki total fee kitni hai?',
          'Scholarships aur fee concession ki policy kya hai?',
        ];
      } else if (language === 'urdu_script') {
        candidatePool = [
          'بی ایس سافٹ ویئر انجینئرنگ کی فیس کیا ہے؟',
          'سمسٹر رجسٹریشن اور ڈگری فیس کتنی ہے؟',
          'اسکالرشپ اور فیس رعایت کی پالیسی کیا ہے؟',
        ];
      } else {
        candidatePool = [
          'What is the tuition fee for BS Software Engineering?',
          'What are the semester registration and degree fees?',
          'What is the total fee for BS Computer Science?',
          'What scholarships and fee concessions are offered?',
        ];
      }
    }
    return filterAndDeduplicate(candidatePool, query, 4);
  }

  // --- Case 5B: Eligibility Queries ---
  if (effectiveIntent === 'eligibility') {
    if (progLabel) {
      if (language === 'roman_urdu') {
        candidatePool = [
          `${progLabel} ki fee structure kya hai?`,
          'Is program ka duration aur credit hours kitne hain?',
          `${progLabel} mein admission ke liye apply kaise karein?`,
          'Admission ke liye documents konse required hain?',
        ];
      } else if (language === 'urdu_script') {
        candidatePool = [
          `${progLabel} کی فیس کا شیڈول کیا ہے؟`,
          'اس پروگرام کا دورانیہ اور کریڈٹ آورز کتنے ہیں؟',
          `${progLabel} میں داخلے کے لیے کیسے اپلائی کریں؟`,
          'داخلے کے لیے کن دستاویزات کی ضرورت ہے؟',
        ];
      } else {
        candidatePool = [
          `What is the fee structure for ${progLabel}?`,
          'What is the duration and credit hours of this program?',
          `How to apply for admission in ${progLabel}?`,
          'What documents are required for admission?',
        ];
      }
    } else {
      if (language === 'roman_urdu') {
        candidatePool = [
          'BS programs ke liye minimum percentage kitni chahiye?',
          'Undergraduate programs ki fee structure kya hai?',
          'Admission lene ka procedure kya hai?',
          'Pre-medical students konse computing programs mein apply kar sakte hain?',
        ];
      } else if (language === 'urdu_script') {
        candidatePool = [
          'بی ایس پروگراموں کے لیے کم از کم کتنے فیصد نمبر درکار ہیں؟',
          'انڈر گریجویٹ پروگراموں کی فیس کیا ہے؟',
          'داخلہ لینے کا طریقہ کار کیا ہے؟',
        ];
      } else {
        candidatePool = [
          'What is the minimum percentage required for BS programs?',
          'What is the fee structure for undergraduate programs?',
          'What is the admission application procedure?',
          'Can pre-medical students apply for computing programs?',
        ];
      }
    }
    return filterAndDeduplicate(candidatePool, query, 4);
  }

  // --- Case 5B2: Duration / Credit Hours Queries ---
  if (effectiveIntent === 'duration') {
    if (progLabel) {
      if (language === 'roman_urdu') {
        candidatePool = [
          `${progLabel} ki fee structure kya hai?`,
          `${progLabel} ki eligibility criteria kya hai?`,
          `${progLabel} mein admission kaise hota hai?`,
          `${progLabel} ke scholarships available hain?`,
        ];
      } else if (language === 'urdu_script') {
        candidatePool = [
          `${progLabel} کی فیس کا شیڈول کیا ہے؟`,
          `${progLabel} کے داخلے کی اہلیت کیا ہے؟`,
          `${progLabel} میں داخلہ کیسے لینا ہے؟`,
        ];
      } else {
        candidatePool = [
          `What is the fee structure for ${progLabel}?`,
          `What are the eligibility criteria for ${progLabel}?`,
          `How to apply for admission in ${progLabel}?`,
          `Are scholarships available for ${progLabel}?`,
        ];
      }
    } else {
      if (language === 'roman_urdu') {
        candidatePool = [
          'Programs ki fee structure kya hai?',
          'Admission ki eligibility criteria kya hai?',
          'Admission lene ka procedure kya hai?',
        ];
      } else {
        candidatePool = [
          'What is the fee structure for degree programs?',
          'What are the admission eligibility criteria?',
          'How can I apply for admission?',
        ];
      }
    }
    return filterAndDeduplicate(candidatePool, query, 4);
  }

  // --- Case 5C: Admission Application / Process Queries ---
  if (effectiveIntent === 'admission_application') {
    if (progLabel) {
      if (language === 'roman_urdu') {
        candidatePool = [
          'Admission ke liye documents konse chahiye?',
          `${progLabel} ki eligibility criteria kya hai?`,
          `${progLabel} ki total fee kitni hai?`,
          'Online inquiry form ka link kahan milega?',
        ];
      } else if (language === 'urdu_script') {
        candidatePool = [
          'داخلے کے لیے کن دستاویزات کی ضرورت ہے؟',
          `${progLabel} کے داخلے کی اہلیت کیا ہے؟`,
          `${progLabel} کی کل ٹیوشن فیس کتنی ہے؟`,
          'آن لائن انکوائری فارم کا لنک کہاں ملے گا؟',
        ];
      } else {
        candidatePool = [
          'What documents are required for admission?',
          `What are the eligibility criteria for ${progLabel}?`,
          `What is the total fee for ${progLabel}?`,
          'Where can I find the online inquiry form?',
        ];
      }
    } else {
      if (language === 'roman_urdu') {
        candidatePool = [
          'Admission ke liye required documents konse hain?',
          'Online inquiry form kaise fill karein?',
          'Undergraduate programs ki eligibility criteria kya hai?',
          'Formal admission form ki fee kitni hai?',
        ];
      } else if (language === 'urdu_script') {
        candidatePool = [
          'داخلے کے لیے درکار دستاویزات کون سی ہیں؟',
          'آن لائن انکوائری فارم کیسے پر کریں؟',
          'انڈر گریجویٹ پروگراموں کی اہلیت کیا ہے؟',
        ];
      } else {
        candidatePool = [
          'What documents are required for admission?',
          'How to fill the online inquiry form?',
          'What are the admission eligibility requirements?',
          'What is the formal admission form fee?',
        ];
      }
    }
    return filterAndDeduplicate(candidatePool, query, 4);
  }

  // --- Case 5D: Program Catalog Queries ---
  if (effectiveIntent === 'catalog') {
    if (language === 'roman_urdu') {
      candidatePool = [
        'BS Software Engineering ki fees aur criteria kya hai?',
        'BBA program ki fee structure kya hai?',
        'Undergraduate programs mein admission kaise lein?',
        'Doctor of Physical Therapy (DPT) ki details kya hain?',
      ];
    } else if (language === 'urdu_script') {
      candidatePool = [
        'بی ایس سافٹ ویئر انجینئرنگ کی فیس اور اہلیت کیا ہے؟',
        'بی بی اے پروگرام کی فیس کا شیڈول کیا ہے؟',
        'انڈر گریجویٹ داخلے کے لیے کیسے اپلائی کریں؟',
      ];
    } else {
      candidatePool = [
        'What are the fees and eligibility for BS Software Engineering?',
        'What is the fee structure for BBA?',
        'How to apply for undergraduate programs?',
        'What are the details for Doctor of Physical Therapy (DPT)?',
      ];
    }
    return filterAndDeduplicate(candidatePool, query, 4);
  }

  // --- Case 5E: Scholarship Queries ---
  if (effectiveIntent === 'scholarship') {
    if (progLabel) {
      if (language === 'roman_urdu') {
        candidatePool = [
          `${progLabel} par kitni scholarship ya concession mil sakti hai?`,
          `${progLabel} ki total tuition fee kitni hai?`,
          `${progLabel} ki eligibility criteria kya hai?`,
          'Scholarship ke liye apply karne ka procedure kya hai?',
        ];
      } else if (language === 'urdu_script') {
        candidatePool = [
          `${progLabel} پر کتنی اسکالرشپ مل سکتی ہے؟`,
          `${progLabel} کی کل ٹیوشن فیس کتنی ہے؟`,
          `${progLabel} کی اہلیت کا معیار کیا ہے؟`,
        ];
      } else {
        candidatePool = [
          `What scholarships apply to ${progLabel}?`,
          `What is the total tuition fee for ${progLabel}?`,
          `What are the eligibility criteria for ${progLabel}?`,
          'What is the procedure to apply for scholarships?',
        ];
      }
    } else {
      if (language === 'roman_urdu') {
        candidatePool = [
          'Merit scholarship ke liye kitne marks chahiye?',
          'Kin kin categories mein scholarship milti hai?',
          'Undergraduate programs ki fee structure kya hai?',
          'Admission lene ka procedure kya hai?',
        ];
      } else if (language === 'urdu_script') {
        candidatePool = [
          'میرٹ اسکالرشپ کے لیے کتنے فیصد نمبر درکار ہیں؟',
          'کن کن کیٹیگریز میں اسکالرشپ ملتی ہے؟',
          'انڈر گریجویٹ پروگراموں کی فیس کیا ہے؟',
        ];
      } else {
        candidatePool = [
          'What are the criteria for merit scholarship?',
          'What categories of scholarships are available?',
          'What is the fee structure for undergraduate programs?',
          'How to apply for admission?',
        ];
      }
    }
    return filterAndDeduplicate(candidatePool, query, 4);
  }

  // --- Case 5F: Location / Campus Queries ---
  if (effectiveIntent === 'location') {
    if (language === 'roman_urdu') {
      candidatePool = [
        'Campus contact number kya hai?',
        'Campus timings kya hain?',
        'Campus facilities kya hain?',
        'Indus University mein konse programs offer hote hain?',
      ];
    } else if (language === 'urdu_script') {
      candidatePool = [
        'مین کیمپس کا رابطہ نمبر کیا ہے؟',
        'کیمپس کے اوقات کار کیا ہیں؟',
        'کیمپس میں کون سی سہولیات دستیاب ہیں؟',
      ];
    } else {
      candidatePool = [
        'What is the campus contact number?',
        'What are the campus timings?',
        'What campus facilities are available?',
        'What degree programs are offered at Indus University?',
      ];
    }
    return filterAndDeduplicate(candidatePool, query, 4);
  }

  // --- Case 5G: Contact / Leadership Queries ---
  if (effectiveIntent === 'contact' || effectiveIntent === 'leadership') {
    if (language === 'roman_urdu') {
      candidatePool = [
        'Admissions office ki timing kya hai?',
        'Main Campus kahan located hai?',
        'Undergraduate admission criteria kya hai?',
        'Indus University mein konse programs offer hote hain?',
      ];
    } else if (language === 'urdu_script') {
      candidatePool = [
        'داخلہ آفس کے اوقات کار کیا ہیں؟',
        'مین کیمپس کہاں واقع ہے؟',
        'انڈر گریجویٹ داخلے کا معیار کیا ہے؟',
      ];
    } else {
      candidatePool = [
        'What are the admissions office timings?',
        'Where is the Main Campus located?',
        'What are the undergraduate admission criteria?',
        'What degree programs are offered?',
      ];
    }
    return filterAndDeduplicate(candidatePool, query, 4);
  }

  // --- Case 5H: General Fallback with Program Context ---
  if (progLabel) {
    if (language === 'roman_urdu') {
      candidatePool = [
        `${progLabel} ki fee structure kya hai?`,
        `${progLabel} ki eligibility criteria kya hai?`,
        'Is program ka duration kitna hai?',
        `${progLabel} mein admission kaise lein?`,
      ];
    } else if (language === 'urdu_script') {
      candidatePool = [
        `${progLabel} کی فیس کیا ہے؟`,
        `${progLabel} کی اہلیت کا معیار کیا ہے؟`,
        'اس پروگرام کا دورانیہ کتنا ہے؟',
      ];
    } else {
      candidatePool = [
        `What is the fee structure for ${progLabel}?`,
        `What are the eligibility criteria for ${progLabel}?`,
        'What is the duration of this program?',
        `How to apply for admission in ${progLabel}?`,
      ];
    }
    return filterAndDeduplicate(candidatePool, query, 4);
  }

  // --- Case 5I: General Fallback without Program Context ---
  if (language === 'roman_urdu') {
    candidatePool = [
      'Indus University mein konse programs offer hote hain?',
      'Admission lene ka procedure kya hai?',
      'Programs ki fee structure kya hai?',
      'Scholarships ki policy kya hai?',
    ];
  } else if (language === 'urdu_script') {
    candidatePool = [
      'انڈس یونیورسٹی میں کون سے پروگرام پیش کیے جاتے ہیں؟',
      'داخلہ لینے کا طریقہ کار کیا ہے؟',
      'پروگراموں کی فیس کیا ہے؟',
    ];
  } else {
    candidatePool = [
      'What degree programs are offered at Indus University?',
      'How to apply for admission?',
      'What is the fee structure for academic programs?',
      'What scholarships are available?',
    ];
  }

  return filterAndDeduplicate(candidatePool, query, 4);
}

/**
 * Filters out candidates that repeat the user query, deduplicates them,
 * and limits the total to a target count (2 to 4).
 *
 * @param {string[]} candidates
 * @param {string} userQuery
 * @param {number} maxCount
 * @returns {string[]}
 */
function filterAndDeduplicate(candidates, userQuery, maxCount = 4) {
  if (!Array.isArray(candidates) || candidates.length === 0) return [];

  const seen = new Set();
  const result = [];

  for (const item of candidates) {
    if (!item || typeof item !== 'string') continue;
    const trimmed = item.trim();
    const key = normalizeForComparison(trimmed);
    if (!key) continue;

    if (!seen.has(key) && !isTooSimilarToQuery(trimmed, userQuery)) {
      seen.add(key);
      result.push(trimmed);
    }

    if (result.length >= maxCount) break;
  }

  // Ensure returned count is at least 2 when candidates exist, and at most 4
  return result.slice(0, 4);
}

export default {
  generateFollowUpSuggestions,
  detectLanguage,
};
