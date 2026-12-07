/**
 * Conversational Capability & Direct Yes/No Intent Handler
 *
 * Scope & Purpose:
 * - Detects capability-related inquiries asking what the Indus University AI Virtual Assistant can or cannot do.
 * - Enforces direct "Yes" or "No" answers as the opening sentence.
 * - Never falsely claims external agency (e.g. directly submitting application forms, booking appointments,
 *   or calling university administration on the user's behalf).
 * - Offers the closest supported assistance (e.g. admission guidance, document checklists, fee breakdowns,
 *   eligibility assessment given qualifications/marks).
 * - Preserves conversational context across multi-turn sessions (e.g. recognizing active academic programs from history).
 * - Supports English and Roman Urdu inquiries.
 * - STRICT SAFETY BOUNDARY: Factual university queries (e.g. "What is the BSSE fee?", "What is the admission eligibility?",
 *   "Where is the campus?", "What documents are required?") MUST NOT be intercepted and must proceed to RAG.
 */

import { LlmProvider, defaultLlmProvider } from '../generation/llmProvider.js';
import { extractProgramFromText } from './context.js';
import { pruneTurns } from './sessionManager.js';

/**
 * Normalizes text for capability intent classification.
 *
 * @param {string} text
 * @returns {string}
 */
export function normalizeCapabilityText(text) {
  if (!text || typeof text !== 'string') return '';
  return text
    .toLowerCase()
    .replace(/[?!.,;:;'"’`~@#$%^&*()_+=\-[\]{}|\\/<>]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Identifies whether text is in Roman Urdu or Urdu script.
 *
 * @param {string} text
 * @returns {boolean}
 */
export function isRomanUrduOrUrdu(text) {
  if (!text) return false;
  if (/[\u0600-\u06FF]/.test(text)) return true;
  return /\b(?:kya|kia|aap|ap|tum|meri|mera|mere|liye|kar\s+sakte|sakti|sakta|hain|ho|hoon|batao|bataen|batayein|madad|chahiye|mein|yahan|zariye)\b/i.test(
    text
  );
}

/**
 * Capability Intent Pattern Definitions
 */
const CAPABILITY_DEFINITIONS = [
  // 1. Submit or process application directly (UNSUPPORTED -> "No")
  {
    type: 'submit_process_application',
    supported: false,
    patterns: [
      /\b(?:can\s+(?:you|u)|could\s+you|are\s+you\s+able\s+to|will\s+you|do\s+you)\s+(?:directly\s+)?(?:process|submit|file|lodge|register|fill|send)\s+(?:my\s+)?(?:admission\s+)?(?:application(?:\s+form)?|form|documents?|dakhla)\b/i,
      /\b(?:can\s+(?:you|u)|could\s+you|are\s+you\s+able\s+to|will\s+you)\s+(?:process|submit)\s+(?:my\s+)?application(?:\s+form)?\s+directly\b/i,
      /\b(?:can\s+(?:you|u)|could\s+you)\s+(?:directly\s+)?apply\s+(?:for\s+me|on\s+my\s+behalf)\b/i,
      /\bcan\s+(?:i|we)\s+apply(?:\s+directly)?\s+(?:through|via|with|on)\s+you\b/i,
      /\bcan\s+(?:i|we)\s+(?:directly\s+)?submit\s+(?:my\s+)?(?:application|form)\s+(?:here|through\s+you|via\s+you)\b/i,
      // Roman Urdu patterns
      /\bkya\s+(?:aap|ap|tum)\s+(?:meri\s+)?(?:application(?:\s+form)?|form|dakhla)\s+(?:direct\s+|directly\s+)?(?:submit|process|jama|bheij|send)\s+kar\s+sakte\b/i,
      /\bkya\s+(?:aap|ap|tum)\s+(?:direct\s+|directly\s+)?(?:submit|process|jama)\s+kar\s+sakte\s+(?:hain|ho)\s+(?:meri\s+)?(?:application|form|dakhla)\b/i,
      /\bkya\s+(?:aap|ap|tum)\s+(?:mere\s+liye\s+|meri\s+taraf\s+se\s+)?(?:apply|form\s+fill)\s+kar\s+sakte\b/i,
      /\bkya\s+(?:main|mein)\s+(?:aap\s+ke\s+(?:through|zariye)|yahan)\s+(?:directly\s+)?apply\s+kar\s+sakta\b/i,
      /\bkya\s+(?:main|mein)\s+(?:yahan|aap\s+ko)\s+(?:application|form)\s+(?:submit|jama)\s+kar\s+sakta\b/i,
      // Urdu script
      /کیا\s*آپ\s*(?:میری\s*)?(?:درخواست|فارم|داخلہ)\s*(?:جمع|پروسیس)\s*کر\s*سکتے\s*ہیں/,
    ],
  },

  // 2. Book appointment, visit, test, or schedule in-person meetings (UNSUPPORTED -> "No")
  {
    type: 'book_appointment_test',
    supported: false,
    patterns: [
      /\b(?:can\s+(?:you|u)|could\s+you|are\s+you\s+able\s+to|will\s+you)\s+(?:directly\s+)?(?:book|schedule|reserve|set\s+up)\s+(?:an?\s+)?(?:admission\s+test|entry\s+test|entrance\s+test|test|appointment|in[- ]person\s+appointment|interview|visit|seat|slot)\b/i,
      /\b(?:can\s+(?:you|u)|could\s+you)\s+(?:book|schedule)\s+(?:a\s+)?meeting\s+(?:with|at)\s+(?:admission|university)\b/i,
      // Roman Urdu patterns
      /\bkya\s+(?:aap|ap|tum)\s+(?:admission\s+)?(?:test|entry\s+test|appointment|in[- ]person\s+appointment|interview|seat|slot|visit)\s+(?:book|schedule|reserve)\s+kar\s+sakte\b/i,
      /\bkya\s+(?:aap|ap|tum)\s+(?:book|schedule|reserve)\s+kar\s+sakte\s+(?:hain|ho)\s+(?:admission\s+)?(?:test|entry\s+test|appointment|interview|seat|slot)\b/i,
      // Urdu script
      /کیا\s*آپ\s*(?:ٹیسٹ|ملاقات|اپوائنٹمنٹ)\s*بک\s*کر\s*سکتے\s*ہیں/,
    ],
  },

  // 3. Contact or call university administration for user (UNSUPPORTED -> "No")
  {
    type: 'contact_university',
    supported: false,
    patterns: [
      /\b(?:can\s+(?:you|u)|could\s+you|are\s+you\s+able\s+to|will\s+you)\s+(?:call|phone|ring|contact|reach\s+out\s+to|email)\s+(?:the\s+)?(?:university|admission\s+office|admin|administration|campus)\s*(?:for\s+me|on\s+my\s+behalf)?\b/i,
      /\b(?:can\s+(?:you|u)|could\s+you)\s+(?:call|phone|contact)\s+them\s+(?:for\s+me|on\s+my\s+behalf)\b/i,
      /\bcan\s+you\s+call\s+or\s+contact\s+the\s+university\b/i,
      // Roman Urdu patterns
      /\bkya\s+(?:aap|ap|tum)\s+(?:mere\s+liye\s+)?(?:university|admission\s+office|admin)\s*(?:ko\s+)?(?:call|rabta|contact|phone)\s+kar\s+sakte\b/i,
      /\bkya\s+(?:aap|ap|tum)\s+(?:call|phone|rabta|contact)\s+kar\s+sakte\s+(?:hain|ho)\s+(?:university|admission\s+office)\b/i,
      /\bkya\s+(?:aap|ap|tum)\s+mere\s+liye\s+(?:call|rabta|phone)\s+kar\s+sakte\b/i,
      // Urdu script
      /کیا\s*آپ\s*(?:یونیورسٹی|ایڈمیشن\s*آفس)\s*(?:کو\s*)?کال\s*کر\s*سکتے\s*ہیں/,
    ],
  },

  // 4. Check eligibility / evaluate requirements (SUPPORTED -> "Yes")
  {
    type: 'check_eligibility',
    supported: true,
    patterns: [
      /\b(?:can\s+(?:you|u)|could\s+you|are\s+you\s+able\s+to|will\s+you)\s+(?:help\s+(?:me\s+)?)?(?:check|verify|assess|evaluate)\s+(?:my\s+eligibility|if\s+i(?:\s+am|'m)?\s+eligible|whether\s+i(?:\s+am|'m)?\s+eligible|eligibility\s+criteria)\b/i,
      /\b(?:can\s+(?:you|u)|could\s+you|are\s+you\s+able\s+to|will\s+you)\s+(?:check|tell)\s+(?:me\s+)?(?:if|whether)\s+i(?:\s+am|'m)?\s+eligible\b/i,
      /\b(?:can\s+(?:you|u)|could\s+you)\s+check\s+admission\s+requirements\b/i,
      /\bcan\s+you\s+check\s+my\s+eligibility\b/i,
      /\bcan\s+you\s+check\s+if\s+i\s+am\s+eligible\b/i,
      // Roman Urdu patterns
      /\bkya\s+(?:aap|ap|tum)\s+(?:meri\s+)?eligibility\s+(?:check|verify)\s+kar\s+sakte\b/i,
      /\bkya\s+(?:aap|ap|tum)\s+(?:check|verify)\s+kar\s+sakte\s+(?:hain|ho)\s+(?:ke\s+)?(?:meri\s+eligibility|main\s+eligible\s+hoon)\b/i,
      /\bkya\s+(?:aap|ap|tum)\s+(?:check|bata)\s+kar\s+sakte\s+(?:hain|ho)\s+ke\s+(?:kya\s+)?main\s+eligible\s+hoon\b/i,
      /\bkya\s+(?:aap|ap|tum)\s+admission\s+requirements?\s+check\s+kar\s+sakte\b/i,
      // Urdu script
      /کیا\s*آپ\s*(?:میری\s*)?اہلیت\s*چیک\s*کر\s*سکتے\s*ہیں/,
    ],
  },

  // 5. Calculate or break down fee (SUPPORTED -> "Yes")
  {
    type: 'calculate_fee',
    supported: true,
    patterns: [
      /\b(?:can\s+(?:you|u)|could\s+you|are\s+you\s+able\s+to|will\s+you)\s+(?:help\s+(?:me\s+)?)?(?:calculate|estimate|break\s+down|count)\s+(?:my\s+|the\s+)?(?:total\s+)?(?:tuition\s+)?(?:fee|fees|cost|expenses?)\b/i,
      /\b(?:can\s+(?:you|u)|could\s+you)\s+calculate\s+(?:my\s+)?(?:total\s+)?fee\b/i,
      // Roman Urdu patterns
      /\bkya\s+(?:aap|ap|tum)\s+(?:meri\s+)?(?:total\s+)?(?:tuition\s+)?fee\s+(?:calculate|estimate|break\s*down)\s+kar\s+sakte\b/i,
      /\bkya\s+(?:aap|ap|tum)\s+(?:calculate|estimate)\s+kar\s+sakte\s+(?:hain|ho)\s+(?:meri\s+)?(?:total\s+)?fee\b/i,
      // Urdu script
      /کیا\s*آپ\s*(?:میری\s*)?فیس\s*کیلکولیٹ\s*کر\s*سکتے\s*ہیں/,
    ],
  },

  // 6. Guide through admissions / help apply (SUPPORTED -> "Yes")
  {
    type: 'guide_admission',
    supported: true,
    patterns: [
      /\b(?:can\s+(?:you|u)|could\s+you|are\s+you\s+able\s+to|will\s+you)\s+(?:help\s+me\s+apply|guide\s+me\s+through\s+admissions?|guide\s+me\s+through\s+the\s+admission\s+process|help\s+me\s+with\s+(?:admissions?|applying)|guide\s+me\s+about\s+admissions?|guide\s+me\s+for\s+admission)\b/i,
      /\bcan\s+you\s+help\s+me\s+apply\b/i,
      /\bcan\s+you\s+guide\s+me\s+through\s+admissions?\b/i,
      // Roman Urdu patterns
      /\bkya\s+(?:aap|ap|tum)\s+(?:admission\s+mein\s+|admissions?\s+ke\s+liye\s+)?(?:meri\s+)?(?:madad|guide|help)\s+kar\s+sakte\b/i,
      /\bkya\s+(?:aap|ap|tum)\s+mujhe\s+admissions?\s+(?:mein\s+|ke\s+liye\s+)?(?:guide|help)\s+kar\s+sakte\b/i,
      /\bkya\s+(?:aap|ap|tum)\s+(?:apply\s+karne\s+mein\s+)?(?:meri\s+)?madad\s+kar\s+sakte\b/i,
      // Urdu script
      /کیا\s*آپ\s*داخلہ\s*(?:کے\s*لیے\s*)?رہنمائی\s*کر\s*سکتے\s*ہیں/,
    ],
  },

  // 7. General Assistant Capabilities (SUPPORTED -> "Yes")
  {
    type: 'general_capabilities',
    supported: true,
    patterns: [
      /\b(?:what\s+can\s+(?:you|u)\s+do|what\s+are\s+your\s+capabilities|how\s+can\s+(?:you|u)\s+help(?:\s+me)?|what\s+can\s+(?:you|u)\s+help(?:\s+me)?(?:\s+with)?|what\s+do\s+(?:you|u)\s+do|who\s+are\s+(?:you|u))\b/i,
      /\bkya\s+kya\s+kar\s+sakte\s+hain\s+(?:aap|ap)\b/i,
      /\b(?:aap|ap|tum)\s+kya\s+(?:kya\s+)?(?:kar|help|madad)\s+sakte\s+(?:hain|ho)\b/i,
      /\b(?:aap|ap|tum)\s+(?:meri\s+)?kya\s+(?:kya\s+)?(?:madad|help)\s+kar\s+sakte\s+(?:hain|ho)\b/i,
      /\bkya\s+(?:aap|ap|tum)\s+(?:meri\s+)?(?:help|madad)\s+kar\s+sakte\s+(?:hain|ho)\b/i,
      /\b(?:aap|ap|tum)\s+kis\s+(?:cheez|baat|baare)\s+mein\s+(?:help|madad)\s+kar\s+sakte\s+(?:hain|ho)\b/i,
      /آپ\s*کیا\s*(?:کیا\s*)?مدد\s*کر\s*سکتے\s*ہیں/,
    ],
  },
];

/**
 * Strict check: Does the query ask for purely factual information?
 * (e.g. "Can you tell me what the BSSE fee is?" or "Where is the campus?")
 *
 * If a query is merely using a polite preamble like "can you tell me" to ask for
 * general university facts (fee, location, vc, campus, criteria), we DO NOT
 * intercept it as a capability question. It must proceed to RAG.
 *
 * @param {string} text
 * @returns {boolean}
 */
export function isPoliteFactualInquiry(text) {
  if (!text) return false;
  const norm = normalizeCapabilityText(text);

  // If query is an explicit action capability, it's not merely polite factual
  if (
    /\b(?:process|submit|file|lodge|register|fill)\s+(?:my\s+)?(?:application|form)\b/i.test(norm) ||
    /\b(?:book|schedule|reserve)\s+(?:an?\s+)?(?:test|appointment|seat|slot)\b/i.test(norm) ||
    /\b(?:call|phone|ring)\s+(?:the\s+)?university\b/i.test(norm) ||
    /\bcalculate\s+(?:my\s+)?(?:total\s+)?fee\b/i.test(norm) ||
    /\bcheck\s+(?:my\s+eligibility|if\s+i(?:\s+am|'m)?\s+eligible)\b/i.test(norm) ||
    /\bhelp\s+me\s+apply\b/i.test(norm)
  ) {
    return false;
  }

  // Polite English factual inquiries: "Can you tell me the fee for BSSE?", "Can you tell me where campus is?"
  if (
    /\b(?:can\s+you\s+tell\s+me|could\s+you\s+tell\s+me|can\s+you\s+share|could\s+you\s+share|can\s+you\s+provide|could\s+you\s+provide|can\s+you\s+explain)\b/i.test(
      norm
    ) &&
    /\b(?:fee|fees|tuition|campus|location|address|vice\s+chancellor|vc|chancellor|accreditation|hec)\b/i.test(
      norm
    )
  ) {
    return true;
  }

  // Polite Roman Urdu factual inquiries: "Kya aap bata sakte hain ke fee kitni hai?"
  if (
    /\bkya\s+(?:aap|ap|tum)\s+bata\s+sakte\s+(?:hain|ho)\b/i.test(norm) &&
    /\b(?:fee|fees|campus|kahan|kidhar|vc|chancellor|accreditation)\b/i.test(norm)
  ) {
    return true;
  }

  return false;
}

/**
 * Checks whether a user query is asking about the assistant's capabilities or requesting actions.
 *
 * @param {string} rawQuery - Current user query
 * @param {Array<{ role: string, content: string }>} [history=[]] - Previous conversation turns
 * @returns {{
 *   isCapability: boolean,
 *   type: string,
 *   supported: boolean,
 *   activeProgram: string | null,
 *   isRomanUrdu: boolean,
 *   normalized: string
 * } | null}
 */
export function isCapabilityQuery(rawQuery, history = []) {
  if (!rawQuery || typeof rawQuery !== 'string') return null;
  const trimmed = rawQuery.trim();
  if (!trimmed) return null;

  // 1. If it's a polite factual question asking for university facts (e.g. "Can you tell me the fee of BSSE?"), do NOT intercept
  if (isPoliteFactualInquiry(trimmed)) {
    return null;
  }

  const norm = normalizeCapabilityText(trimmed);

  // 2. Must exhibit capability / agent agency framing
  const hasCapabilityFraming =
    /\b(?:can\s+(?:you|u)|could\s+you|are\s+you\s+able\s+to|will\s+you|do\s+you|can\s+i\s+apply|what\s+can\s+(?:you|u)\s+(?:do|help)|what\s+are\s+your\s+capabilities|how\s+can\s+(?:you|u)\s+help)\b/i.test(
      norm
    ) ||
    /\b(?:kya\s+(?:aap|ap|tum)|aap\s+kya|ap\s+kya|tum\s+kya|kya\s+main\s+(?:yahan|aap)|kya\s+kya\s+kar\s+sakte)\b/i.test(norm) ||
    /[\u0600-\u06FF]*(?:کیا\s*آپ|کیا\s*تم|آپ\s*کیا)[\u0600-\u06FF]*/.test(trimmed);

  if (!hasCapabilityFraming) {
    return null;
  }

  // 3. Match against capability definitions
  for (const def of CAPABILITY_DEFINITIONS) {
    for (const pattern of def.patterns) {
      if (pattern.test(norm) || pattern.test(trimmed)) {
        // Resolve active academic program from current query or recent history
        let activeProgram = extractProgramFromText(trimmed);
        if (!activeProgram && Array.isArray(history) && history.length > 0) {
          const pruned = pruneTurns(history, 4);
          for (let i = pruned.length - 1; i >= 0; i--) {
            const prog = extractProgramFromText(pruned[i]?.content || '');
            if (prog) {
              activeProgram = prog;
              break;
            }
          }
        }

        return {
          isCapability: true,
          type: def.type,
          supported: def.supported,
          activeProgram,
          isRomanUrdu: isRomanUrduOrUrdu(trimmed),
          normalized: norm,
        };
      }
    }
  }

  return null;
}

/**
 * Deterministic Fallback Capability Answers
 * Guarantees strict starting word "Yes!" or "No," and non-hallucination of external actions.
 *
 * @param {object} params
 * @param {string} params.type - Capability type
 * @param {boolean} params.supported - Whether the capability is supported
 * @param {string | null} [params.activeProgram] - Active academic program
 * @param {boolean} [params.isRomanUrdu=false] - Whether query is in Roman Urdu
 * @returns {string}
 */
export function getDeterministicCapabilityAnswer({ type, supported, activeProgram, isRomanUrdu = false }) {
  const progText = activeProgram ? ` for ${activeProgram}` : '';
  const progUrdu = activeProgram ? ` ${activeProgram} ke liye` : '';

  if (isRomanUrdu) {
    switch (type) {
      case 'submit_process_application':
        return activeProgram
          ? `No, main direct aap ki application submit ya process nahi kar sakta. Lekin main ${activeProgram} ke official online admission portal ke zariye apply karne ka tareeqa aur zaroori documents ki maloomat de sakta hoon.`
          : 'No, main direct aap ki application submit ya process nahi kar sakta. Lekin main official online admission portal ke zariye apply karne ka tareeqa aur zaroori documents ki maloomat de sakta hoon.';

      case 'book_appointment_test':
        return 'No, main aap ke liye admission test ya appointment book nahi kar sakta. Lekin main aap ko Indus University ke admission office ke official phone numbers, email addresses aur campus location provide kar sakta hoon taake aap direct rabta kar sakein.';

      case 'contact_university':
        return 'No, main aap ki taraf se university ko call ya email nahi kar sakta. Lekin main aap ko Indus University ke admission office ka phone number, email aur campus address de sakta hoon taake aap direct rabta kar sakein.';

      case 'check_eligibility':
        return activeProgram
          ? `Yes! Main Indus University ke official criteria ke mutabiq${progUrdu} aap ki eligibility check karne mein madad kar sakta hoon. Baraye meherbani apni qualification (jaise FSc Pre-Engineering, ICS, A-Levels) aur percentage ya marks share karein.`
          : 'Yes! Main Indus University ke official criteria ke mutabiq aap ki eligibility check karne mein madad kar sakta hoon. Baraye meherbani apni qualification (jaise FSc Pre-Engineering, ICS, A-Levels) aur percentage ya marks share karein.';

      case 'calculate_fee':
        return activeProgram
          ? `Yes! Main${progUrdu} estimated tuition fee calculate ya break down kar sakta hoon. Baraye meherbani batayein ke aap morning shift mein interested hain ya evening shift mein.`
          : 'Yes! Main aap ki estimated tuition fee calculate ya break down kar sakta hoon. Baraye meherbani batayein ke aap kis program aur shift (morning/evening) mein interested hain.';

      case 'guide_admission':
        return activeProgram
          ? `Yes! Main${progUrdu} admission process, eligibility criteria, required documents aur fee structure ke baray mein guide kar sakta hoon. Batayein aap kis cheez ki maloomat chahte hain?`
          : 'Yes! Main aap ko admission process, eligibility criteria, required documents aur fee structure ke baray mein guide kar sakta hoon. Batayein ke aap kis program ke baray mein janna chahte hain.';

      case 'general_capabilities':
      default:
        return `Yes! Main Indus University ka AI Virtual Assistant hoon aur official records ki buniyad par aap ki in cheezon mein madad kar sakta hoon:
- **Programs & Degrees**: Offered undergraduate, graduate (MS/MBA), aur associate degrees, duration aur credit hours ki maloomat.
- **Eligibility & Admission Requirements**: Har program ke admission criteria, required percentage/marks aur entry test details.
- **Tuition Fees**: Per-credit-hour fee, semester breakdown aur official fee calculation (jahan total credit hours publish hon), sath hi registration aur degree charges.
- **Admission Procedure & Documents**: Online inquiry form link, formal admission form steps aur required documents.
- **Scholarships & Campuses**: Merit, Hafiz-e-Quran, sibling aur sports scholarships, aur Main Campus / Education City Campus details.

**Aap yeh pooch sakte hain:**
- *"BSCS ki fee aur duration kya hai?"*
- *"52% marks in Pre-Engineering ke sath main konse programs mein apply kar sakta hoon?"*
- *"Indus University mein admission lene ka procedure kya hai?"*`;
    }
  }

  // English responses
  switch (type) {
    case 'submit_process_application':
      return activeProgram
        ? `No, I cannot directly submit or process your application. However, I can guide you through the official online admission portal, tell you the required documents for ${activeProgram}, and help you prepare your details.`
        : 'No, I cannot directly submit or process your application. However, I can guide you through the official online admission portal, tell you the required documents, and help you prepare your details.';

    case 'book_appointment_test':
      return 'No, I cannot book appointments, schedule tests, or contact university administration on your behalf. However, I can provide the official Indus University admission office phone numbers, email addresses, and campus location so you can contact them directly.';

    case 'contact_university':
      return 'No, I cannot book appointments, schedule tests, or contact university administration on your behalf. However, I can provide the official Indus University admission office phone numbers, email addresses, and campus location so you can contact them directly.';

    case 'check_eligibility':
      return activeProgram
        ? `Yes! I can help check your eligibility for ${activeProgram} based on official Indus University requirements. Please share your completed qualification (e.g., Intermediate Pre-Engineering, ICS, A-Levels) and your percentage or marks.`
        : 'Yes! I can help check your eligibility based on official Indus University requirements. Please share your completed qualification (e.g., Intermediate Pre-Engineering, ICS, A-Levels) and your percentage or marks.';

    case 'calculate_fee':
      return activeProgram
        ? `Yes! I can calculate or break down your estimated tuition fee for ${activeProgram}. Please tell me which shift (morning or evening) you are interested in.`
        : 'Yes! I can calculate or break down your estimated tuition fee. Please tell me which program and shift (morning/evening) you are interested in.';

    case 'guide_admission':
      return activeProgram
        ? `Yes! I can guide you through the admission process, explain the eligibility criteria, required documents, and fee structure for ${activeProgram}. How would you like to proceed?`
        : 'Yes! I can guide you through the admission process, explain the eligibility criteria, required documents, and fee structure. Please let me know which degree program you are interested in!';

    case 'general_capabilities':
    default:
      return `Yes! I am the Indus University AI Virtual Assistant and can help you with verified official university information across:
- **Programs & Degrees**: Undergraduate, postgraduate (MS/MBA), and associate degree offerings, durations, and credit hours.
- **Eligibility & Admissions**: Minimum marks/percentage criteria, accepted Intermediate/A-Level/DAE streams, and program recommendations.
- **Tuition Fees**: Per-credit-hour rates, semester breakdowns, total tuition calculations (where official credit hours are published), and registration/other charges.
- **Admission Procedure & Scholarships**: Application steps, online inquiry portal, required documents, and merit/need/sports scholarships.
- **Campuses & Official Info**: Main Campus and Education City Campus locations, contact numbers, and university governance.

**Example questions you can ask:**
- *"What is the fee for BS Computer Science?"*
- *"What are the eligibility criteria for BS Software Engineering?"*
- *"How can I apply for admission at Indus University?"*`;
  }
}

/**
 * Generates a conversational capability response using the configured LLM with strict Yes/No enforcement.
 * Falls back to deterministic compliant response if LLM is unavailable or fails to meet the criteria.
 *
 * @param {object} params
 * @param {string} params.query - Current user query
 * @param {string} params.capabilityType - Detected capability type
 * @param {boolean} params.supported - Whether capability is supported
 * @param {string | null} [params.activeProgram] - Active academic program
 * @param {Array<{ role: string, content: string }>} [params.history] - Prior conversation turns
 * @param {object} [params.options] - LLM provider / model options
 * @returns {Promise<{ answer: string, model: string, durationMs: number }>}
 */
export async function generateCapabilityAnswer({
  query,
  capabilityType,
  supported,
  activeProgram = null,
  history = [],
  options = {},
}) {
  const startTime = Date.now();
  const isRomanUrdu = isRomanUrduOrUrdu(query);
  const fallbackAnswer = getDeterministicCapabilityAnswer({
    type: capabilityType,
    supported,
    activeProgram,
    isRomanUrdu,
  });

  const provider =
    options.llmProvider ||
    (options.provider ? new LlmProvider({ provider: options.provider, model: options.model }) : defaultLlmProvider);

  const activeProgramPrompt = activeProgram
    ? `Active academic program from context: "${activeProgram}". Refer to this program specifically.`
    : 'No specific degree program was mentioned yet.';

  const languagePrompt = isRomanUrdu
    ? 'Language: The user is writing in Roman Urdu. Reply in natural, conversational Roman Urdu.'
    : 'Language: The user is writing in English. Reply in clear, professional English.';

  const isGeneralOverview = capabilityType === 'general_capabilities';
  const actionRule = supported
    ? 'CRITICAL RULE 1: Your response MUST begin with the exact word "Yes!" followed by what you can do.'
    : 'CRITICAL RULE 1: Your response MUST begin with the exact word "No," followed by clearly explaining you cannot perform this external action, and then offering the closest supported assistance (e.g. portal guide, documents, contact info).';

  const systemPrompt = `You are the official Indus University AI Virtual Assistant.
The user is asking whether you can perform an action or asking about your capabilities.

${actionRule}

CRITICAL RULE 2 (NEVER HALLUCINATE EXTERNAL ACTIONS):
- You CANNOT directly submit, process, or fill official admission applications or forms.
- You CANNOT book in-person appointments, schedule admission tests, or reserve seats.
- You CANNOT make phone calls or send emails to university administration on the user's behalf.
If asked to do any of these, start with "No," and explain you cannot, but offer relevant portal links, documents, or official phone/email details.

CRITICAL RULE 3 (OFFER CLOSEST SUPPORTED ASSISTANCE):
- If asked to process/submit: Explain you can guide them through the official admission portal and document checklist.
- If asked to check eligibility: State that you can help check eligibility, and ask for their qualification and marks/percentage.
- If asked to calculate fee: State that you can calculate or break down the estimated tuition fee, and ask for their program/shift.
- If asked to book appointment or call: State that you cannot book or call, but offer to provide the official contact numbers and campus address.
${isGeneralOverview ? `- Because the user is asking for an overview of what you can do, clearly list your real supported categories:
  1) Programs & degree information (durations, credit hours)
  2) Eligibility criteria & admission requirements
  3) Fee details (where officially published)
  4) Admission procedure & required documents
  5) Scholarships & fee concessions
  6) Campus locations, facilities & official contacts
  And include 2-3 short example questions they can ask right away.` : ''}

${activeProgramPrompt}
${languagePrompt}
${isGeneralOverview ? 'Keep the response clear, helpful, and cleanly formatted (short bullets + 2-3 example questions).' : 'Keep the response concise (2 short sentences max).'}`;

  let conversationContext = '';
  if (Array.isArray(history) && history.length > 0) {
    const recent = pruneTurns(history, 4);
    conversationContext = recent
      .map((m) => `${m.role === 'user' ? 'User' : 'Assistant'}: ${m.content}`)
      .join('\n');
  }

  const userPrompt = conversationContext
    ? `Recent conversation context:\n${conversationContext}\n\nUser: ${query}\nAssistant:`
    : query;

  try {
    const res = await provider.generate({
      systemPrompt,
      userPrompt,
      options: {
        model: options.model,
        temperature: 0.3,
        maxTokens: isGeneralOverview ? 380 : 100,
        timeoutMs: options.timeoutMs || 8000,
      },
    });

    let rawText = (res.text || '').trim();

    // Strict validation: Must begin with Yes or No matching supported status
    const expectedPrefix = supported ? 'Yes' : 'No';
    const startsWithExpected = rawText.toLowerCase().startsWith(expectedPrefix.toLowerCase());

    if (!rawText || !startsWithExpected) {
      return {
        answer: fallbackAnswer,
        model: res.model || 'deterministic_capability_fallback',
        durationMs: Date.now() - startTime,
      };
    }

    // Normalize opening punctuation to guarantee standard "Yes! " or "No, "
    if (supported) {
      rawText = rawText.replace(/^yes[!.,\s]+/i, 'Yes! ');
    } else {
      rawText = rawText.replace(/^no[!.,\s]+/i, 'No, ');
    }

    return {
      answer: rawText,
      model: res.model || 'llm_capability',
      durationMs: Date.now() - startTime,
    };
  } catch {
    return {
      answer: fallbackAnswer,
      model: 'deterministic_capability_fallback',
      durationMs: Date.now() - startTime,
    };
  }
}
