/**
 * Intelligent Fallback & Natural Unknown-Answer Handler
 *
 * Scope & Purpose:
 * - Deterministically handles unverified, unknown, or insufficient-evidence queries.
 * - Replaces robotic "Based on official Indus University website records..." with concise, natural responses.
 * - For admission-related unknown questions (e.g. last date to apply, admissions open/close dates, session start dates):
 *   * Explains that confirmed dates are not published in official records.
 *   * Supplies verified official admissions contact details (Phone: 111-400-300 / 021 34801430-35, Email: admission@indus.edu.pk, website).
 * - For specific academic or institutional unknown questions (e.g. PhD in Quantum Computing, overseas campuses):
 *   * Returns short, natural answer stating information could not be confirmed and suggesting contact with university.
 * - Matches user language (English vs Roman Urdu vs Urdu script).
 * - Preserves zero-hallucination and evidence sufficiency safeguards.
 */

import { detectLanguage } from './suggestionGenerator.js';

/**
 * Official verified university contact information from indexed records (contact.php, faq.php).
 */
export const OFFICIAL_ADMISSION_CONTACTS = {
  uan: '111-400-300',
  telephone: '021 34801430-35',
  phone: '021 34801430-35',
  mobiles: ['03700089038', '03702927117', '03702927119'],
  emailPrimary: 'admission@indus.edu.pk',
  emailSecondary: 'admissions@indus.edu.pk',
  email: 'admission@indus.edu.pk',
  address: 'ST-2D, Block-17, Gulshan-e-Iqbal, Adjacent to National Stadium, Karachi',
  contactUrl: 'https://www.indus.edu.pk/contact.php',
  faqUrl: 'https://www.indus.edu.pk/faq.php',
};

/**
 * Identifies if a query is asking about admission schedule, calendar dates, deadlines, or open status.
 *
 * @param {string} query
 * @returns {boolean}
 */
export function isAdmissionScheduleOrStatusQuery(query) {
  if (!query || typeof query !== 'string') return false;
  const q = query.toLowerCase().trim();

  // Last date / deadline inquiries
  const isDeadline =
    /\b(?:last\s+date|deadline|closing\s+date|end\s+date|due\s+date|aakhri\s+tareekh|closing|close)\b/i.test(q);

  // Admission session opening / start date inquiries
  const isOpenDate =
    /\b(?:when\s+will|kab\s+(?:khulenge|open|start|shuru)|next\s+session|session\s+start|schedule|timing|date)\b/i.test(q) &&
    /\b(?:admissions?|dakhla|dakhle|apply|entry\s+test|test\s+date|aptitude\s+test)\b/i.test(q);

  // Current open status inquiries
  const isOpenStatus =
    /\b(?:is\s+admission\s+open|are\s+admissions?\s+open|admissions?\s+(?:is|are)\s+open|kya\s+admission\s+open\s+h[ae]in|admission\s+khule\s+hain)\b/i.test(q);

  return isDeadline || isOpenDate || isOpenStatus;
}

/**
 * Identifies if an unverified query is related to admissions in general.
 *
 * @param {string} query
 * @returns {boolean}
 */
export function isAdmissionRelatedQuery(query) {
  if (!query || typeof query !== 'string') return false;
  const q = query.toLowerCase().trim();

  if (isAdmissionScheduleOrStatusQuery(q)) return true;

  // Do not confuse personal eligibility/marks questions (e.g., "52% marks hain, kya admission ho jaye ga?") with schedule/deadline queries
  if (/\b(?:marks|percentage|%|pre-?medical|pre-?engineering|ics|inter(?:mediate)?)\b/i.test(q) && !/\b(?:last\s+date|deadline|schedule|open|closing)\b/i.test(q)) {
    return false;
  }

  return /\b(?:admission|admissions|dakhla|dakhle|apply|application|entry\s+test|aptitude\s+test|enrol(?:l)?ment)\b/i.test(q);
}

/**
 * Extracts the subject matter from a query to produce a natural, topic-specific unknown response.
 *
 * @param {string} query
 * @returns {string} Clean topic phrase
 */
export function extractUnknownTopic(query) {
  if (!query || typeof query !== 'string') return 'this topic';

  let cleaned = query.trim();
  // Strip question framing in English and Roman Urdu
  cleaned = cleaned.replace(/^(?:does\s+indus(?:\s+university)?\s+offer\s+|do\s+you\s+(?:offer|have|provide)\s+|do\s+they\s+(?:offer|have)\s+|are\s+there\s+(?:any\s+)?|is\s+there\s+(?:a|an)\s+|can\s+i\s+|what\s+is\s+(?:the\s+)?|when\s+is\s+(?:the\s+)?|when\s+will\s+|kya\s+indus(?:\s+university)?\s+mein\s+|kya\s+)/i, '');
  cleaned = cleaned.replace(/\s+(?:offered|available|hota\s+hai|hoti\s+hai|hain|hai)\??$/i, '');
  cleaned = cleaned.replace(/\?+$/, '').trim();

  return cleaned || query.trim();
}

/**
 * Generates an intelligent, natural response for unverified questions.
 *
 * @param {string} query - Cleaned user query
 * @param {object} [options] - History or context options
 * @returns {{ answer: string, sources: Array<{ title: string, url: string }> }}
 */
export function generateIntelligentFallback(query, options = {}) {
  const language = detectLanguage(query);
  const q = query.toLowerCase().trim();
  const isAdmission = isAdmissionRelatedQuery(query);

  const officialSources = [
    {
      title: 'Keep In Touch | Indus University',
      url: OFFICIAL_ADMISSION_CONTACTS.contactUrl,
    },
    {
      title: 'Do You Have Questions? Enrolling For New Session! | Indus University',
      url: OFFICIAL_ADMISSION_CONTACTS.faqUrl,
    },
  ];

  // 1. Admission-Related Unknown Questions (Deadlines, session dates, open status)
  if (isAdmission) {
    const isDeadline = /\b(?:last\s+date|deadline|closing|aakhri\s+tareekh)\b/i.test(q);
    const isOpen = /\b(?:open|start|shuru|khulenge)\b/i.test(q);

    // Check for explicit session or year in query (e.g. 2026, 2025, Fall 2026)
    const yearMatch = q.match(/\b(20\d\d)\b/);
    const timePhrase = yearMatch ? ` in ${yearMatch[1]}` : '';
    const timePhraseUrdu = yearMatch ? ` (${yearMatch[1]})` : '';

    let topicPhrase = `the confirmed schedule${timePhrase || ' for admissions in official university records'}`;
    let topicPhraseUrdu = `confirmed schedule${timePhraseUrdu}`;
    if (isDeadline) {
      topicPhrase = `the confirmed last date for admissions${timePhrase || ' in official university records'}`;
      topicPhraseUrdu = `admissions ki confirmed aakhri tareekh (last date)${timePhraseUrdu}`;
    } else if (isOpen) {
      topicPhrase = `confirmed admission opening dates${timePhrase || ' in official university records'}`;
      topicPhraseUrdu = `admissions khulne ki confirmed tareekh${timePhraseUrdu}`;
    }

    if (language === 'roman_urdu') {
      const answer = `Indus University ke official records mein ${topicPhraseUrdu} dastiyab nahi hai. Barah-e-karam taza tareen admission schedule ke liye admissions team se rabta karein:

- **Phone**: ${OFFICIAL_ADMISSION_CONTACTS.uan} | ${OFFICIAL_ADMISSION_CONTACTS.telephone}
- **Email**: ${OFFICIAL_ADMISSION_CONTACTS.emailPrimary} / ${OFFICIAL_ADMISSION_CONTACTS.emailSecondary}
- **Website**: ${OFFICIAL_ADMISSION_CONTACTS.contactUrl}`;

      return { answer, sources: officialSources };
    }

    if (language === 'urdu_script') {
      const answer = `انڈس یونیورسٹی کے آفیشل ریکارڈ میں داخلوں کی حتمی تاریخ یا شیڈول کے بارے میں مصدقہ معلومات دستیاب نہیں ہیں۔ تازہ ترین معلومات کے لیے بارہِ کرم یونیورسٹی کے ایڈمیشن آفس سے رابطہ کریں:

- **فون**: ${OFFICIAL_ADMISSION_CONTACTS.uan} | ${OFFICIAL_ADMISSION_CONTACTS.telephone}
- **ای میل**: ${OFFICIAL_ADMISSION_CONTACTS.emailPrimary}
- **ویب سائٹ**: ${OFFICIAL_ADMISSION_CONTACTS.contactUrl}`;

      return { answer, sources: officialSources };
    }

    // Default: English
    const answer = `I couldn't find ${topicPhrase}. Please contact the Indus University admissions team for the latest official information:

- **Phone**: ${OFFICIAL_ADMISSION_CONTACTS.uan} | ${OFFICIAL_ADMISSION_CONTACTS.telephone}
- **Email**: ${OFFICIAL_ADMISSION_CONTACTS.emailPrimary} / ${OFFICIAL_ADMISSION_CONTACTS.emailSecondary}
- **Website**: ${OFFICIAL_ADMISSION_CONTACTS.contactUrl}`;

    return { answer, sources: officialSources };
  }

  // 2. Specific Non-Admission Unknown Questions (e.g. PhD in Quantum Computing, London Campus, etc.)
  const topic = extractUnknownTopic(query);

  if (language === 'roman_urdu') {
    const answer = `Indus University ke official records mein ${topic} ke barey mein tasdeeq shuda maloomat nahi mil sakeen (no sufficient evidence was found in official records). Barah-e-karam tasdeeq ke liye university se rabta karein.`;
    return { answer, sources: [] };
  }

  if (language === 'urdu_script') {
    const answer = `انڈس یونیورسٹی کے ریکارڈ میں ${topic} کے بارے میں مصدقہ معلومات نہیں مل سکیں۔ برائے مہربانی تصدیق کے لیے یونیورسٹی سے براہِ راست رابطہ کریں۔`;
    return { answer, sources: [] };
  }

  // Default: English
  const answer = `I couldn't find confirmed information about ${topic} at Indus University; no sufficient evidence was found in official records. You can contact the university for confirmation.`;
  return { answer, sources: [] };
}

export default {
  OFFICIAL_ADMISSION_CONTACTS,
  isAdmissionScheduleOrStatusQuery,
  isAdmissionRelatedQuery,
  extractUnknownTopic,
  generateIntelligentFallback,
};
