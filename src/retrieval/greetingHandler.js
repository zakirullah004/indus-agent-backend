/**
 * Greeting & Small-Talk Intent Handler
 *
 * Scope & Purpose:
 * - Detects conversational greetings, small-talk, polite gratitude, and farewells before RAG retrieval.
 * - Generates natural, varied, and concise responses via the configured LLM provider without querying ChromaDB.
 * - Supports English, Roman Urdu (e.g. "hi kaise ho", "salam", "assalam o alaikum", "kya haal hai", "kaise ho"),
 *   and Urdu script (e.g. "السلام علیکم", "کیسے ہیں").
 * - Handles spelling variations, repeated letters, and mixed English/Roman Urdu inputs.
 * - CRITICAL SAFETY BOUNDARY: If a message contains ANY substantive university inquiry, fee, criteria,
 *   admission, degree, campus, or academic intent, it is NOT intercepted as a greeting and must proceed to RAG.
 */

import { LlmProvider, defaultLlmProvider } from '../generation/llmProvider.js';

/**
 * Normalizes text for greeting/small-talk classification.
 * Converts to lowercase, strips surrounding/internal punctuation,
 * collapses excessive whitespace.
 *
 * @param {string} text
 * @returns {string}
 */
export function normalizeGreetingText(text) {
  if (!text || typeof text !== 'string') return '';
  return text
    .toLowerCase()
    .replace(/[?!.,;:;'"’`~@#$%^&*()_+=\-[\]{}|\\/<>]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Regex matching core university concepts, degrees, and academic queries.
 * If ANY of these occur in the query, it MUST NOT be intercepted as pure greeting/small-talk.
 */
export const UNIVERSITY_INTENT_PATTERN = new RegExp(
  '\\b(?:' +
  [
    // Core admission & fee concepts
    'fee', 'fees', 'tuition', 'credit(?:s)?', 'charges?', 'cost', 'expensive', 'rate',
    'admission(?:s)?', 'apply', 'applying', 'application(?:s)?', 'dakhla', 'admit',
    'criteria', 'eligib(?:le|ility)', 'requirements?', 'percentage', 'percent', '%', 'marks?', 'qualification', 'merit',
    'scholarships?', 'concessions?', 'waivers?', 'discounts?', 'financial', 'aid', 'maaf',
    'programs?', 'courses?', 'degree(?:s)?', 'department(?:s)?', 'faculty', 'faculties', 'academics?',
    // Locations, leadership, facilities
    'campuses?', 'campus', 'location', 'address(?:es)?', 'located', 'where', 'kahan', 'kidhar', 'venue', 'block[- ]?17', 'gulshan', 'gadap',
    'vice[- ]?chancellor', 'vc', 'chancellor', 'rector', 'patron', 'registrar', 'founder', 'board\\s+of\\s+governors', 'bog',
    'hostels?', 'transport(?:ation)?', 'buses?', 'points?', 'library', 'cafeteria', 'canteen', 'sports', 'gym',
    'timings?', 'timing', 'shifts?', '(?:morning|evening)\\s+(?:shift|classes|timings?|batch|schedule)',
    'documents?', 'certificates?', 'attested', 'matric', 'inter(?:mediate)?', 'fsc', 'ics', 'alevel', 'o-level', 'transcript',
    'contacts?', 'phone', 'telephone', 'email(?:s)?', 'uan', 'helpline', 'call', 'rabta', 'cell', 'mobile',
    // Degree acronyms & disciplines
    'bs', 'ms', 'bba', 'mba', 'bscs', 'bsse', 'bsit', 'dpt', 'bfd', 'btd', 'bid', 'mscs', 'be', 'phd',
    'software', 'computer', 'science', 'engineering', 'business', 'administration', 'pharmacy', 'technology',
    // Question / command indicators indicating specific knowledge inquiry
    'tell\\s+me', 'batao', 'bataen', 'batayein', 'maloomat', 'info', 'information', 'detail(?:s)?'
  ].join('|') +
  ')\\b',
  'i'
);

/**
 * Urdu script university query indicators.
 */
export const URDU_UNIVERSITY_INTENT_PATTERN = /[\u0600-\u06FF]*(?:فیس|داخلہ|پروگرام|اہلیت|معیار|اسکالرشپ|کیمپس|کہاں|وائس\s*چانسلر|ڈگری|کورس)[\u0600-\u06FF]*/;

const STANDALONE_ACKNOWLEDGMENT_TOKENS = new Set([
  'acha', 'achha', 'accha', 'ji', 'jee', 'haan', 'han', 'hanji',
]);

// Conversational addressees / filler tokens that may accompany a greeting or casual message
const CONVERSATIONAL_FILLER_TOKENS = new Set([
  'ha', 'haan', 'han', 'hanji', 'ji', 'jee', 'o', 'oy', 'oye', 'oyee',
  'bhai', 'bhaijaan', 'bro', 'yar', 'yaar', 'yr', 'dost', 'boss', 'buddy',
  'friend', 'janab', 'sir', 'madam', 'maam', 'everyone', 'all', 'there',
  'bot', 'assistant', 'ai', 'acha', 'achha', 'accha', 'well', 'toh',
  'please', 'pls', 'plz', 'zara', 'kindly',
]);

const ADDRESS_FILLER_PATTERN = '(?:\\s+(?:there|bot|assistant|ai|friend|bro|bhai|janab|sir|everyone|all|yaar|yar|dost|boss|buddy))?';
const EMOJI_CHAR_REGEX = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\uFE0F]/gu;
const GREETING_EMOJI_SET = new Set(['👋', '🙋', '🙋‍♂️', '🙋‍♀️']);
const POSITIVE_EMOJI_SET = new Set(['😂', '🤣', '😄', '😅', '😆', '😊', '🙂', '😁', '👍', '👌', '❤️', '♥️', '🙏', '🔥', '👏', '🙌', '💯', '🤝', '✨']);

/**
 * Strips outer conversational filler words (e.g., "ha", "bhai", "yar", "bro")
 * while keeping core phrase tokens intact for flexible intent matching.
 *
 * @param {string} normalized
 * @returns {string}
 */
function stripConversationalFillers(normalized) {
  if (!normalized) return '';
  const tokens = normalized.split(' ').filter(Boolean);
  let start = 0;
  let end = tokens.length;

  while (start < end && CONVERSATIONAL_FILLER_TOKENS.has(tokens[start])) {
    start += 1;
  }
  while (end > start && CONVERSATIONAL_FILLER_TOKENS.has(tokens[end - 1])) {
    end -= 1;
  }

  return tokens.slice(start, end).join(' ');
}

/**
 * Exact greeting, casual small-talk, gratitude, farewell, and general help patterns.
 */
export const GREETING_PATTERNS = [
  // 1. Casual English Greetings ("hey", "heyyy", "heya", "yo")
  {
    type: 'casual_hey',
    intent: 'greeting',
    pattern: new RegExp(`^(?:he+y+[a]*|yo+)${ADDRESS_FILLER_PATTERN}$`, 'i'),
  },
  // 2. Standard English Greetings ("hello", "helloo", "hellooo", "helo")
  {
    type: 'standard_hello',
    intent: 'greeting',
    pattern: new RegExp(`^he+l+o+[w]*${ADDRESS_FILLER_PATTERN}$`, 'i'),
  },
  // 3. Short English Greetings ("hi", "hiii", "hiya")
  {
    type: 'short_hi',
    intent: 'greeting',
    pattern: new RegExp(`^(?:hi+|hiya)${ADDRESS_FILLER_PATTERN}$`, 'i'),
  },
  // 4. Islamic Greetings (Roman Urdu & English transliterations)
  {
    type: 'islamic_salam',
    intent: 'greeting',
    pattern: new RegExp(
      `^(?:a?s+a?la+m\\s*(?:o|u|-)?\\s*a+la+i+k+u*m|as*a?la+m\\s*a+la+i+k+u*m|salam|salaam|slm|slaam|slam|aoa|a\\s*o\\s*a|wsalam|wa\\s*alaikum\\s*assalam|walaikum\\s*assalam|wa\\s*alaikum\\s*salam)${ADDRESS_FILLER_PATTERN}$`,
      'i'
    ),
  },
  // 5. Presence / Check-in ("are you there?", "online ho?")
  {
    type: 'presence_check',
    intent: 'greeting',
    pattern: /^(?:are\s+you\s+there|are\s+u\s+there|you\s+there|u\s+there|anyone\s+there|online\s+ho|kya\s+aap\s+online\s+hain|zinda\s+ho)$/i,
  },
  // 6. Status / How Are You (English)
  {
    type: 'how_are_you_en',
    intent: 'casual_conversation',
    pattern: new RegExp(
      `^(?:how\\s+are\\s+you|how\\s+are\\s+u|how\\s+r\\s+u|how\\s+r\\s+you|how\\s+are\\s+you\\s+doing|how\\s+are\\s+u\\s+doing|how\\s+do\\s+you\\s+do|how\\s+is\\s+it\\s+going|hows\\s+it\\s+going|how\\s+are\\s+things|how\\s+have\\s+you\\s+been|whats\\s+up|what\\s+is\\s+up|sup)(?:\\s+(?:today|doing|there|bot|assistant))?$`,
      'i'
    ),
  },
  // 7. Status / How Are You / Casual Check-in (Roman Urdu)
  {
    type: 'how_are_you_roman_urdu',
    intent: 'casual_conversation',
    pattern: new RegExp(
      `^(?:k(?:ai|e)s(?:e|ay|a)\\s+ho|k(?:ai|e)s(?:e|ay|a)\\s+h(?:o+)?|k(?:ai|e)s(?:e|ay|a)\\s+hain|ap\\s+k(?:ai|e)s(?:e|ay|a)\\s+hain|aap\\s+k(?:ai|e)s(?:e|ay|a)\\s+hain|ap\\s+k(?:ai|e)s(?:e|ay|a)\\s+ho|aap\\s+k(?:ai|e)s(?:e|ay|a)\\s+ho|kya\\s+ha+l\\s+hai|kya\\s+hal\\s+hai|kya\\s+ha+l|kia\\s+ha+l\\s+hai|kia\\s+hal\\s+he|kia\\s+ha+l|kya\\s+scene\\s+hai|kia\\s+scene\\s+hai|kya\\s+scene\\s+h|kya\\s+chal\\s+raha\\s+hai|ha+l\\s+cha+l|sab\\s+theek|sab\\s+thik|theek\\s+ho|thik\\s+ho|aur\\s+sunao|or\\s+sunao)(?:\\s+(?:hai|hain|he|h|bhai|janab|aap|ap|ji|jee|yar|yaar|bro))?$`,
      'i'
    ),
  },
  // 8. Combined Mixed Greetings + Small Talk (English, Roman Urdu, Islamic)
  {
    type: 'combined_greeting_small_talk',
    intent: 'casual_conversation',
    pattern: new RegExp(
      `^(?:he+y+[a]*|he+l+o+[w]*|hi+|hiya|yo+|a?s+a?la+m\\s*(?:o|u|-)?\\s*a+la+i+k+u*m|salam|salaam|aoa|wsalam|good\\s*morning|gud\\s*morning|morning|good\\s*afternoon|good\\s*evening)(?:\\s+(?:there|bot|assistant|ai|friend|bro|bhai|yar|yaar|janab|sir|ha|haan))?\\s+(?:how\\s+are\\s+you|how\\s+r\\s+u|how\\s+are\\s+u|how\\s+are\\s+you\\s+doing|hows\\s+it\\s+going|whats\\s+up|sup|k(?:ai|e)s(?:e|ay|a)\\s+ho|k(?:ai|e)s(?:e|ay|a)\\s+hain|ap\\s+k(?:ai|e)s(?:e|ay|a)\\s+hain|aap\\s+k(?:ai|e)s(?:e|ay|a)\\s+hain|kya\\s+ha+l\\s+hai|kya\\s+hal\\s+hai|kia\\s+ha+l\\s+hai|kia\\s+hal\\s+he|kya\\s+scene\\s+hai|ha+l\\s+cha+l|sab\\s+theek|sab\\s+thik)(?:\\s+(?:hai|hain|he|h|bhai|janab|aap|ap|ji|jee|today|there|yar|yaar|bro))?$`,
      'i'
    ),
  },
  // 9. Time of Day Greetings
  {
    type: 'good_morning',
    intent: 'greeting',
    pattern: new RegExp(`^(?:good\\s*morning|gud\\s*morning|morning)${ADDRESS_FILLER_PATTERN}$`, 'i'),
  },
  {
    type: 'good_afternoon',
    intent: 'greeting',
    pattern: new RegExp(`^(?:good\\s*afternoon|gud\\s*afternoon|afternoon)${ADDRESS_FILLER_PATTERN}$`, 'i'),
  },
  {
    type: 'good_evening',
    intent: 'greeting',
    pattern: new RegExp(`^(?:good\\s*evening|gud\\s*evening|evening)${ADDRESS_FILLER_PATTERN}$`, 'i'),
  },
  // 10. Laughter / Playful Reactions ("haha", "lol", "hehe")
  {
    type: 'laughter_reaction',
    intent: 'casual_conversation',
    pattern: /^(?:(?:ha){2,}|(?:he){2,}|(?:hi){2,}|lol+|lmao+|rofl+)(?:\s+(?:haha|lol|bhai|yar|yaar|bro))?$/i,
  },
  // 11. Casual Positive Acknowledgments ("okay", "acha", "theek hai", "nice", "cool")
  {
    type: 'acknowledgment_positive',
    intent: 'casual_conversation',
    pattern: /^(?:ok|okay|k|kk|alright|aight|got\s+it|understood|makes\s+sense|sounds\s+good|nice|cool|great|awesome|perfect|fine|good|theek|theek\s+hai|theek\s+h|thik|thik\s+hai|thik\s+h|sahi|sahi\s+hai|zabardast|wah|bohot\s+khoob|bht\s+khoob|samajh\s+gaya|samajh\s+gayi|samajh\s+aaya|acha\s+theek\s+hai|ji\s+theek|hmm+|hm+|oh\s+okay|oh\s+ok|ok\s+theek\s+hai)$/i,
  },
  // 12. Polite Reply to Gratitude ("you're welcome", "no problem", "koi baat nahi")
  {
    type: 'youre_welcome',
    intent: 'casual_conversation',
    pattern: /^(?:you\s+re\s+welcome|youre\s+welcome|your\s+welcome|welcome|no\s+problem|np|no\s+worries|anytime|my\s+pleasure|mention\s+not|koi\s+baat\s+nahi|koi\s+masla\s+nahi|koi\s+baat\s+ni)$/i,
  },
  // 13. Casual Apologies ("sorry", "my bad", "maazrat")
  {
    type: 'apology_sorry',
    intent: 'casual_conversation',
    pattern: /^(?:sorry|im\s+sorry|i\s+am\s+sorry|my\s+bad|oops|apologies|pardon|maaf\s+karna|maazrat)(?:\s+(?:bhai|bro|yar|yaar|bot))?$/i,
  },
  // 13B. Polite Casual Address Acknowledgments ("Ha janab", "Haan janab", "Ji bhai", "Boliye")
  {
    type: 'casual_address_ack',
    intent: 'casual_conversation',
    pattern: /^(?:(?:ha|haan|han|hanji|ji|jee)\s+(?:janab|bhai|bro|sir|boss|yar|yaar|dost)|janab|boliye|bolen|farmayein|ji\s+boliye)$/i,
  },
  // 14. Gratitude / Thanks
  {
    type: 'gratitude_thanks',
    intent: 'gratitude',
    pattern: new RegExp(
      `^(?:thank\\s*you|thanks|thx|ty|tysm|thank\\s*u|thank\\s*you\\s*so\\s*much|thanks\\s*a\\s*lot|shukriya|shukria|bohot\\s*shukriya|bht\\s*shukriya|mehrbani|meharbani|jazak\\s*allah|jazakallah)(?:\\s+(?:so\\s+much|a\\s+lot|bhai|janab|bot|yar|yaar|bro))?$`,
      'i'
    ),
  },
  // 15. Farewells / Goodbye
  {
    type: 'farewell_goodbye',
    intent: 'farewell',
    pattern: new RegExp(
      `^(?:bye|goodbye|good\\s*bye|byee+|see\\s*you|see\\s*ya|cya|take\\s*care|good\\s*night|goodnight|allah\\s*hafiz|allahhafiz|khuda\\s*hafiz|phir\\s+milte\\s+hain)(?:\\s+(?:take\\s+care|all|bot|bhai|bro|yar|yaar))?$`,
      'i'
    ),
  },
  // 16. General Help Requests without university topic ("Can you help me?", "Bhai help chahiye")
  {
    type: 'help_request',
    intent: 'help_request',
    pattern: /^(?:help|help\s+me|can\s+you\s+help\s+me|can\s+u\s+help\s+me|could\s+you\s+help\s+me|will\s+you\s+help\s+me|can\s+you\s+help|need\s+help|i\s+need\s+help|i\s+need\s+some\s+help|help\s+chahiye|help\s+chahye|help\s+karo|help\s+kar\s+do|help\s+krdo|madad\s+chahiye|madad\s+karo|madad\s+kar\s+dein|meri\s+madad\s+karo|kya\s+aap\s+meri\s+madad\s+kar\s+sakte\s+hain)$/i,
  },
  // 17. Urdu Script Greetings, Small Talk, Gratitude, Farewell & Help
  {
    type: 'urdu_islamic_salam',
    intent: 'greeting',
    pattern: /^(?:السلام\s*علیکم|سلام|وعلیکم\s*السلام)$/,
  },
  {
    type: 'urdu_how_are_you',
    intent: 'casual_conversation',
    pattern: /^(?:کیسے\s*ہیں|کیسے\s*ہو|آپ\s*کیسے\s*ہیں|کیا\s*حال\s*ہے|سب\s*ٹھیک|اور\s*سنائیں)$/,
  },
  {
    type: 'urdu_acknowledgment',
    intent: 'casual_conversation',
    pattern: /^(?:ٹھیک\s*ہے|اچھا|جی|بہت\s*خوب|زبردست|کوئی\s*بات\s*نہیں|معذرت)$/,
  },
  {
    type: 'urdu_gratitude',
    intent: 'gratitude',
    pattern: /^(?:شکریہ|بہت\s*شکریہ|جزاک\s*اللہ|مہربانی)$/,
  },
  {
    type: 'urdu_farewell',
    intent: 'farewell',
    pattern: /^(?:اللہ\s*حافظ|خدا\s*حافظ|الوداع|شب\s*بخیر)$/,
  },
  {
    type: 'urdu_help_request',
    intent: 'help_request',
    pattern: /^(?:مدد\s*چاہیے|میری\s*مدد\s*کریں|کیا\s*آپ\s*میری\s*مدد\s*کر\s*سکتے\s*ہیں)$/,
  },
];

/**
 * Checks whether a raw query is a pure greeting, casual small-talk, gratitude,
 * farewell, or general conversational help request.
 *
 * Safety Guarantees:
 * 1. Immediately returns null if query matches university concepts, degree acronyms, fee, or admission words.
 * 2. Matches normalized query (and filler-stripped variant) against anchored conversational patterns.
 *
 * @param {string} rawQuery - Raw user query string
 * @returns {{ isGreeting: boolean, type: string, intent: string, normalized: string } | null}
 */
export function isGreetingOrSmallTalk(rawQuery) {
  if (!rawQuery || typeof rawQuery !== 'string') return null;

  const trimmed = rawQuery.trim();
  if (!trimmed) return null;

  // 1. If query contains substantive university or academic inquiry terms, NEVER treat as greeting
  if (UNIVERSITY_INTENT_PATTERN.test(trimmed) || URDU_UNIVERSITY_INTENT_PATTERN.test(trimmed)) {
    return null;
  }

  // 2. Extract emojis first so text normalization ignores emojis cleanly while emoji-only inputs work
  const emojiMatches = trimmed.match(EMOJI_CHAR_REGEX) || [];
  const textWithoutEmojis = trimmed.replace(EMOJI_CHAR_REGEX, ' ').trim();
  const normalized = normalizeGreetingText(textWithoutEmojis);

  if (!normalized && emojiMatches.length > 0) {
    const hasGreetingEmoji = emojiMatches.some((ch) => GREETING_EMOJI_SET.has(ch));
    const hasReactionEmoji = emojiMatches.some((ch) => POSITIVE_EMOJI_SET.has(ch));
    if (hasGreetingEmoji) {
      return {
        isGreeting: true,
        type: 'emoji_greeting',
        intent: 'greeting',
        normalized: trimmed,
      };
    }
    if (hasReactionEmoji) {
      return {
        isGreeting: true,
        type: 'emoji_reaction',
        intent: 'casual_conversation',
        normalized: trimmed,
      };
    }
    return null;
  }

  if (!normalized) return null;

  // 3. Test normalized text first, then outer-filler-stripped form (e.g. "ha bhai kaise ho" -> "kaise ho")
  const stripped = stripConversationalFillers(normalized);
  const candidates = stripped && stripped !== normalized ? [normalized, stripped] : [normalized];

  for (const candidate of candidates) {
    for (const entry of GREETING_PATTERNS) {
      if (entry.pattern.test(candidate)) {
        return {
          isGreeting: true,
          type: entry.type,
          intent: entry.intent || 'greeting',
          normalized,
        };
      }
    }
  }

  // 4. Bare conversational acknowledgment ("acha", "ji", "haan")
  if (!stripped && STANDALONE_ACKNOWLEDGMENT_TOKENS.has(normalized)) {
    return {
      isGreeting: true,
      type: 'acknowledgment_positive',
      intent: 'casual_conversation',
      normalized,
    };
  }

  return null;
}

export const UNIVERSITY_SCOPE_GUARD_PATTERN = new RegExp(
  '\\b(?:' +
  [
    'indus', 'iu', 'university', 'uni', 'college', 'campuses?', 'campus',
    'admission(?:s)?', 'dakhla', 'dakhle', 'apply', 'applying', 'application(?:s)?', 'enrol(?:l)?(?:ment)?',
    'fee', 'fees', 'tuition', 'dues', 'charges?', 'cost', 'costs', 'payable(?:s)?', 'kharcha',
    'scholarships?', 'concessions?', 'waivers?', 'discounts?', 'financial\\s+aid', 'maaf',
    'criteria', 'eligib(?:le|ility)', 'requirements?', 'merit', 'percentage', 'percent', 'marks?', 'qualification',
    'programs?', 'programmes?', 'courses?', 'degree(?:s)?', 'departments?', 'facult(?:y|ies)', 'academics?',
    'semester(?:s)?', 'credit(?:s)?', 'cr\\s*hr(?:s)?', 'duration', 'syllabus', 'prospectus', 'curriculum',
    'hostels?', 'transport(?:ation)?', 'bus(?:es)?', 'librar(?:y|ies)', 'cafeteria', 'canteen', 'labs?', 'laborator(?:y|ies)', 'facilit(?:y|ies)',
    'exam(?:s|ination)?', 'grading', 'gpa', 'cgpa',
    'vice[- ]?chancellor', 'vc', 'chancellor', 'rector', 'registrar', 'patron', 'founder', 'academic\\s+council',
    'timings?', 'timing', 'shifts?', 'schedule',
    'contacts?', 'phone', 'telephone', 'email(?:s)?', 'uan', 'helpline', 'rabta', 'address(?:es)?', 'location(?:s)?', 'located',
    'documents?', 'certificates?', 'attested', 'transcript', 'matric', 'inter(?:mediate)?', 'fsc', 'ics', 'icom', 'dae', 'a-?level', 'o-?level',
    'hec', 'pec', 'ncbc', 'sindh', 'education\\s+city', 'gulshan', 'gadap', 'block[- ]?17',
    'bs', 'ms', 'bba', 'mba', 'bscs', 'bsse', 'bsit', 'dpt', 'bfd', 'btd', 'bid', 'mscs', 'mphil', 'phd', 'adp', 'mbbs', 'llb', 'bds', 'be',
    'software\\s+engineering', 'computer\\s+science', 'physical\\s+therapy', 'business\\s+administration',
    'medical\\s+technology', 'psychology', 'fashion', 'interior\\s+design', 'textile', 'digital\\s+marketing',
    'aeronautical', 'space\\s+architecture', 'quantum\\s+computing'
  ].join('|') +
  ')\\b',
  'i'
);

const AMBIGUOUS_BARE_FRAGMENTS_PATTERN = /^(?:what|huh|kya|kia|matlab|kya\s+matlab|samajh\s+nahi\s+aaya|samjhao|tell\s+me|batao|bataen|batayein|bata|explain|something|anything|kuch\s+batao|kuch\s+btao|woh\s+wala|wo\s+wala|konsa|kaunsa|which\s+one|hmm+|ok\s+then|so\s+what)$/i;

const OUT_OF_SCOPE_RULES = [
  {
    category: 'weather',
    pattern: /\b(?:weather|forecast|temperature|temp|mausam|mosam|barish|rain|raining|sunny|humid(?:ity)?|climate|heatwave|storm|wind|garmi|sardi|thandi)\b|موسم|بارش|درجہ\s*حرارت|گرمی|سردی/i,
  },
  {
    category: 'sports',
    pattern: /\b(?:cricket|football|soccer|tennis|hockey|badminton|match(?:es)?|score(?:s|card)?|tournament|world\s*cup|psl|ipl|fifa|babar\s+azam|kohli|messi|ronaldo|odi|t20|wicket|innings|nba|olympics|who\s+won)\b|کرکٹ|میچ|اسکور|فٹبال|ٹورنامنٹ/i,
  },
  {
    category: 'news',
    pattern: /\b(?:news|headlines?|breaking\s+news|current\s+affairs|akhbar|khabar|khabrain|latest\s+updates?)\b|خبریں|اخبار|تازہ\s*ترین\s*خبر/i,
  },
  {
    category: 'politics',
    pattern: /\b(?:president|prime\s*minister|pm|imran\s*khan|nawaz\s*sharif|shehbaz|zardari|bhutto|trump|biden|modi|parliament|assembly|election(?:s)?|vote|voting|politics|political|siyasat|hukumat|minister|governor)\b|صدر|وزیر\s*اعظم|سیاست|الیکشن|حکومت/i,
  },
  {
    category: 'entertainment',
    pattern: /\b(?:movie(?:s)?|film(?:s)?|cinema|netflix|drama(?:s)?|song(?:s)?|music|gaana|gana|singer|actor|actress|celebrity|celebrities|bollywood|hollywood|lollywood|anime|cartoon|web\s*series|episode|trailer|spotify|concert|video\s*game(?:s)?|gaming|pubg|gta)\b|فلم|مووی|گانا|ڈرامہ|موسیقی/i,
  },
  {
    category: 'general_tasks',
    pattern: /\b(?:joke(?:s)?|latifa|poem|poetry|shayari|ghazal|story|kahani|riddle|recipe|cook(?:ing)?|biryani|horoscope|zodiac|astrology|translate|translation|python\s+code|javascript\s+code)\b|\b(?:what\s+is|calculate|solve)\s+\d+\s*[+\-*/x×]\s*\d+\b|لطیفہ|شاعری|کہانی|ریسیپی|ترجمہ/i,
  },
  {
    category: 'personal_advice',
    pattern: /\b(?:relationship|girlfriend|boyfriend|crush|breakup|marriage|shaadi|shadi|love\s+advice|medical\s+advice|medicine|symptom(?:s)?|fever|headache|bukhar|dawai|weight\s+loss|stock\s+market|crypto|bitcoin|trading|forex|investment\s+advice)\b|شادی|بیماری|دوائی|بخار/i,
  },
  {
    category: 'general_knowledge',
    pattern: /\b(?:ceo|founder|capital\s+of|population\s+of|currency\s+of|invented|discovered|world\s+war|planet|solar\s+system|mount\s+everest|google|apple|microsoft|amazon|tesla|openai|elon\s+musk|einstein|newton|paris|tokyo|france|america|usa)\b/i,
  },
];

/**
 * Checks if a text snippet contains clear Indus University / higher-education scope terms.
 *
 * @param {string} rawText
 * @returns {boolean}
 */
export function hasUniversityScopeSignal(rawText) {
  if (!rawText || typeof rawText !== 'string') return false;
  return UNIVERSITY_SCOPE_GUARD_PATTERN.test(rawText) || URDU_UNIVERSITY_INTENT_PATTERN.test(rawText);
}

/**
 * Detects whether a standalone query (or clause) falls clearly outside
 * the Indus University Virtual Assistant's domain.
 *
 * Guarantees:
 * - Returns null for greetings, casual small-talk, gratitude, farewells, and general help requests.
 * - Returns null for any query referencing Indus University, degrees, fees, admissions, campuses, or academics.
 * - Returns null for contextual multi-turn follow-ups when conversation history exists.
 *
 * @param {string} rawQuery
 * @param {Array<{ role: string, content: string }>} [history=[]]
 * @returns {{ isOutOfScope: boolean, category: string, matchedText: string } | null}
 */
export function detectOutOfScope(rawQuery, history = []) {
  if (!rawQuery || typeof rawQuery !== 'string') return null;
  const trimmed = rawQuery.trim();
  if (!trimmed) return null;

  if (isGreetingOrSmallTalk(trimmed)) return null;
  if (hasUniversityScopeSignal(trimmed)) return null;

  // Preserve elliptical follow-ups when conversation history already exists
  if (Array.isArray(history) && history.length > 0) {
    if (/\b(?:it|its|this|that|they|their|them|iska|iski|iske|unka|unki|unke|yahan|wahan)\b/i.test(trimmed)) {
      return null;
    }
  }

  for (const rule of OUT_OF_SCOPE_RULES) {
    const m = trimmed.match(rule.pattern);
    if (m) {
      return {
        isOutOfScope: true,
        category: rule.category,
        matchedText: m[0],
      };
    }
  }

  return null;
}

/**
 * Detects pure punctuation/symbols, meaningless keyboard-mash gibberish,
 * or ambiguous context-free fragments ("what?", "kya?", "tell me", "batao").
 * Never classifies valid university queries or genuine contextual follow-ups as unclear.
 *
 * @param {string} rawQuery
 * @param {Array<{ role: string, content: string }>} [history=[]]
 * @returns {boolean}
 */
export function isUnclearMessage(rawQuery, history = []) {
  if (!rawQuery || typeof rawQuery !== 'string') return false;
  const trimmed = rawQuery.trim();
  if (!trimmed) return false;

  if (isGreetingOrSmallTalk(trimmed)) return false;

  const hasHistory = Array.isArray(history) && history.length > 0;
  const norm = normalizeGreetingText(trimmed.replace(EMOJI_CHAR_REGEX, ' '));
  if (!hasHistory && norm && AMBIGUOUS_BARE_FRAGMENTS_PATTERN.test(norm)) {
    return true;
  }

  if (hasUniversityScopeSignal(trimmed) || UNIVERSITY_INTENT_PATTERN.test(trimmed)) {
    return false;
  }
  if (/[\u0600-\u06FF]/.test(trimmed)) return false;

  const withoutEmojis = trimmed.replace(EMOJI_CHAR_REGEX, ' ').trim();
  const alphaNum = withoutEmojis.replace(/[^a-z0-9]/gi, '');
  if (!alphaNum) {
    // Only symbols/punctuation such as "???", "...", "@#$"
    return true;
  }

  const words = normalizeGreetingText(withoutEmojis).split(' ').filter(Boolean);
  if (words.length === 0) return true;

  const isGibberishToken = (token) => {
    if (/^(?:asdf|qwer|zxcv|hjkl|yuio|tyui|dfgh|fghj|ghjk|vbnm|qazw|wasd){1,}[a-z]*$/i.test(token)) {
      return true;
    }
    if (/^([a-z])\1{3,}$/i.test(token)) {
      return true;
    }
    if (/^[a-z]{6,}$/i.test(token) && !/[aeiouy]/i.test(token)) {
      return true;
    }
    if (/^[a-z]{7,}$/i.test(token) && /[bcdfghjklmnpqrstvwxz]{5,}/i.test(token)) {
      return true;
    }
    return false;
  };

  return words.every(isGibberishToken);
}

/**
 * Splits a mixed-intent query into distinct conversational, out-of-scope, and university segments.
 * Supports:
 * 1. Conversational + University (e.g. "Bhai kaise ho aur Indus ki fees kya hai?")
 * 2. Conversational + Out-of-Scope (e.g. "Bhai kaise ho, aur Karachi ka weather kaisa hai?")
 * 3. Out-of-Scope + University in either order (e.g. "Karachi weather aur Indus campus location batao.")
 *
 * @param {string} rawQuery
 * @param {Array<{ role: string, content: string }>} [history=[]]
 * @returns {object | null}
 */
export function extractMixedIntent(rawQuery, history = []) {
  if (!rawQuery || typeof rawQuery !== 'string') return null;
  const trimmed = rawQuery.trim();
  if (!trimmed) return null;

  // Purely conversational -> not mixed intent
  if (isGreetingOrSmallTalk(trimmed)) return null;

  const isValidUniversitySegment = (seg) => {
    if (!seg || isGreetingOrSmallTalk(seg) || isUnclearMessage(seg, history)) return false;
    if (detectOutOfScope(seg, history)) return false;
    const words = normalizeGreetingText(seg).split(' ').filter(Boolean);
    return (
      hasUniversityScopeSignal(seg) ||
      UNIVERSITY_INTENT_PATTERN.test(seg) ||
      /\?|^(?:what|which|who|where|when|how|why|does|do|is|are|can|tell|explain|indus|kya|kon|kab|kahan|kidhar|kitni|kitna|batao|bataen|batayein)\b/i.test(seg) ||
      words.length >= 2
    );
  };

  const evaluateSplit = (prefix, suffix) => {
    const cleanPrefix = (prefix || '').trim();
    const cleanSuffix = (suffix || '').trim().replace(/^[,;:\s]+/, '').trim();
    if (!cleanPrefix || !cleanSuffix) return null;

    const convPrefix = isGreetingOrSmallTalk(cleanPrefix);
    const oosPrefix = detectOutOfScope(cleanPrefix, history);
    const oosSuffix = detectOutOfScope(cleanSuffix, history);

    // 1. Conversational + Out-of-Scope (e.g., "Bhai kaise ho, aur Karachi ka weather kaisa hai?")
    if (convPrefix && oosSuffix) {
      return {
        subtype: 'conversational_plus_out_of_scope',
        conversationalText: cleanPrefix,
        conversationalMatch: convPrefix,
        outOfScopeQuery: cleanSuffix,
        outOfScopeMatch: oosSuffix,
      };
    }

    // 2. Conversational + University (e.g., "Bhai kaise ho aur BSCS ki fee kya hai?")
    if (convPrefix && isValidUniversitySegment(cleanSuffix)) {
      return {
        subtype: 'conversational_plus_university',
        conversationalText: cleanPrefix,
        conversationalMatch: convPrefix,
        universityQuery: cleanSuffix,
      };
    }

    // 3. Out-of-Scope + University (e.g., "Karachi weather aur Indus campus location batao.")
    if (oosPrefix && hasUniversityScopeSignal(cleanSuffix) && !oosSuffix && !isGreetingOrSmallTalk(cleanSuffix)) {
      return {
        subtype: 'out_of_scope_plus_university',
        outOfScopeText: cleanPrefix,
        outOfScopeMatch: oosPrefix,
        universityQuery: cleanSuffix,
      };
    }

    // 4. University + Out-of-Scope (e.g., "Indus campus kahan hai aur weather kaisa hai?")
    if (oosSuffix && hasUniversityScopeSignal(cleanPrefix) && !oosPrefix && !isGreetingOrSmallTalk(cleanPrefix)) {
      return {
        subtype: 'out_of_scope_plus_university',
        outOfScopeText: cleanSuffix,
        outOfScopeMatch: oosSuffix,
        universityQuery: cleanPrefix,
      };
    }

    return null;
  };

  // 1. Try punctuation separators first (?, !, ., ,, ;, ،)
  const punctRegex = /[?!.,;،]+\s*/g;
  let match;
  while ((match = punctRegex.exec(trimmed)) !== null) {
    const result = evaluateSplit(
      trimmed.slice(0, match.index),
      trimmed.slice(match.index + match[0].length)
    );
    if (result) return result;
  }

  // 2. Try coordinating / transition connectors ("aur", "and", "btw", "waise", "ab", "now", "lekin", "but")
  const connectorRegex = /\s+(?:aur|and|btw|waise|vese|ab|now|phir|then|also|lekin|but|تو|اور)\s+/gi;
  while ((match = connectorRegex.exec(trimmed)) !== null) {
    const result = evaluateSplit(
      trimmed.slice(0, match.index),
      trimmed.slice(match.index + match[0].length)
    );
    if (result) return result;
  }

  return null;
}

/**
 * Builds a concise conversational lead-in for mixed-intent responses so both
 * the social pleasantry and grounded university answer read as one natural message.
 *
 * @param {{ type: string, intent: string }} conversationalMatch
 * @param {string} [conversationalText='']
 * @param {string} [fullQuery='']
 * @returns {string}
 */
export function getMixedIntentLeadIn(conversationalMatch, conversationalText = '', fullQuery = '') {
  const text = `${conversationalText} ${fullQuery}`.trim();
  const norm = normalizeGreetingText(conversationalText || text);
  const type = conversationalMatch?.type || '';
  const isUrduScript = /[\u0600-\u06FF]/.test(conversationalText || fullQuery);

  if (isUrduScript) {
    if (type === 'urdu_islamic_salam' || /سلام|وعلیکم/.test(conversationalText)) {
      return /کیسے|حال/.test(conversationalText)
        ? 'وعلیکم السلام! میں بالکل ٹھیک ہوں۔ '
        : 'وعلیکم السلام! ';
    }
    if (type === 'urdu_how_are_you' || /کیسے|حال/.test(conversationalText)) {
      return 'میں بالکل ٹھیک ہوں! ';
    }
    if (type === 'urdu_gratitude' || /شکریہ/.test(conversationalText)) {
      return 'خوش آمدید! ';
    }
    return 'جی ضرور! ';
  }

  if (type === 'islamic_salam' || /\b(?:salam|salaam|aoa|assalam|asalam|aslam|alaikum)\b/i.test(norm)) {
    if (/\b(?:k(?:ai|e)s(?:e|ay|a)|ha+l|scene)\b/i.test(norm)) {
      return 'Wa alaikum assalam! Main theek hoon. ';
    }
    if (/\b(?:how\s+are|how\s+r)\b/i.test(norm)) {
      return "Wa alaikum assalam! I'm doing well, thank you. ";
    }
    return 'Wa alaikum assalam! ';
  }

  if (type === 'how_are_you_roman_urdu' || /\b(?:k(?:ai|e)s(?:e|ay|a)|ha+l|scene|theek|thik)\b/i.test(norm)) {
    return 'Main theek hoon, shukriya! ';
  }

  if (type === 'how_are_you_en' || /\b(?:how\s+are|how\s+r\s+u|hows\s+it\s+going|whats\s+up|sup)\b/i.test(norm)) {
    return "I'm doing well, thank you! ";
  }

  if (type === 'gratitude_thanks') {
    return /\b(?:shukriya|shukria|jazak)/i.test(norm) ? 'Koi baat nahi! ' : "You're welcome! ";
  }

  if (type === 'good_morning') return 'Good morning! ';
  if (type === 'good_afternoon') return 'Good afternoon! ';
  if (type === 'good_evening') return 'Good evening! ';
  if (type === 'casual_address_ack') {
    return /\bjanab\b/i.test(norm) ? 'Boliye janab! ' : 'Ji boliye! ';
  }
  if (type === 'acknowledgment_positive') {
    return /\b(?:acha|achha|accha|theek|thik|ji|jee|sahi)\b/i.test(norm) ? 'Ji zaroor! ' : 'Sure! ';
  }
  if (type === 'casual_hey' || /\bhey\b/i.test(norm)) return 'Hey! ';

  return 'Hello! ';
}

const OOS_TOPIC_LABELS = {
  weather: { en: 'weather or forecast updates', ru: 'weather ki updates ya forecast', ur: 'موسم کی معلومات' },
  sports: { en: 'cricket scores or sports updates', ru: 'cricket scores ya match updates', ur: 'کھیل یا میچ کے اسکور' },
  news: { en: 'news or current affairs', ru: 'news ya current affairs', ur: 'خبریں یا حالاتِ حاضرہ' },
  politics: { en: 'politics or government officials', ru: 'politics ya political updates', ur: 'سیاست یا حکومتی معلومات' },
  entertainment: { en: 'movies, music, or entertainment recommendations', ru: 'movies, songs ya entertainment updates', ur: 'فلموں یا تفریحی معلومات' },
  general_tasks: { en: 'general tasks, jokes, recipes, or unrelated calculations', ru: 'general tasks ya unrelated calculations', ur: 'عمومی کام یا غیر متعلقہ حساب کتاب' },
  personal_advice: { en: 'personal, medical, or financial advice', ru: 'personal, medical ya financial advice', ur: 'ذاتی یا طبی مشورے' },
  general_knowledge: { en: 'general world knowledge outside the university', ru: 'general world knowledge', ur: 'عمومی دنیاوی معلومات' },
};

function isRomanUrduQueryText(query = '') {
  return /\b(?:yar|yaar|bhai|janab|kya|kia|kaisa|kaisi|kaise|ha|haan|han|mein|main|bata|batao|bataen|batayein|kar|karo|mere|meri|aap|ap|ka|ki|ke|hain|hai|ho|hoon|aaj|aj|chor|yeh|ye|chahiye|nahi|ni|kitni|kitna|kahan|kidhar)\b/i.test(query);
}

/**
 * Generates a natural, polite out-of-scope response matched to the user's language.
 * Never uses the university insufficient-evidence template.
 *
 * @param {string} category
 * @param {string} [query='']
 * @returns {string}
 */
export function getNaturalOutOfScopeFallback(category = 'general_knowledge', query = '') {
  const labels = OOS_TOPIC_LABELS[category] || OOS_TOPIC_LABELS.general_knowledge;

  if (/[\u0600-\u06FF]/.test(query)) {
    return `معذرت! میرے پاس ${labels.ur} دستیاب نہیں ہیں۔ میں انڈس یونیورسٹی کا ورچوئل اسسٹنٹ ہوں، اس لیے میں یونیورسٹی کے پروگرامز، داخلوں، فیس، اہلیت اور کیمپس کی سہولیات کے بارے میں آپ کی مدد کر سکتا ہوں۔`;
  }

  if (isRomanUrduQueryText(query)) {
    if (category === 'weather') {
      return 'Haha bhai, weather ki information mere paas available nahi hai! Main Indus University ka Virtual Assistant hoon, is liye main university ke programs, admissions, fees, eligibility, campus facilities aur related information mein aapki help kar sakta hoon.';
    }
    return `Maaf kijiyega! Main ${labels.ru} provide nahi karta. Main Indus University ka Virtual Assistant hoon, is liye main university ke programs, admissions, fees, eligibility aur campus facilities ke baare mein aapki help kar sakta hoon.`;
  }

  return `Sorry! I don't provide ${labels.en}. I'm the Indus University Virtual Assistant, so I'd be happy to help you with Indus University programs, admissions, fees, eligibility criteria, scholarships, or campus information.`;
}

/**
 * Generates a concise polite out-of-scope lead-in when a user asks BOTH an unrelated
 * topic and a real Indus University question in the same message.
 *
 * @param {{ category?: string }} outOfScopeMatch
 * @param {string} [query='']
 * @returns {string}
 */
export function getOutOfScopeMixedLeadIn(outOfScopeMatch, query = '') {
  const category = outOfScopeMatch?.category || 'general_knowledge';
  const labels = OOS_TOPIC_LABELS[category] || OOS_TOPIC_LABELS.general_knowledge;

  if (/[\u0600-\u06FF]/.test(query)) {
    return `معذرت، میرے پاس ${labels.ur} دستیاب نہیں ہیں کیونکہ میں انڈس یونیورسٹی کا ورچوئل اسسٹنٹ ہوں — تاہم آپ کے یونیورسٹی سے متعلق سوال کا جواب یہ ہے:\n\n`;
  }

  if (isRomanUrduQueryText(query)) {
    return `${labels.ru.charAt(0).toUpperCase() + labels.ru.slice(1)} mere paas available nahi hain kyunke main Indus University ka Virtual Assistant hoon — lekin aap ke university sawal ka jawab yeh hai:\n\n`;
  }

  return `I don't provide ${labels.en}, as I'm focused on Indus University — however, here is the information for your university question:\n\n`;
}

/**
 * Generates a natural out-of-scope response via LLM with deterministic scope fallback.
 * Bypasses ChromaDB RAG completely.
 *
 * @param {object} params
 * @param {string} params.query
 * @param {string} [params.category='general_knowledge']
 * @param {string} [params.conversationalLeadIn='']
 * @param {Array<{ role: string, content: string }>} [params.history=[]]
 * @param {object} [params.options={}]
 * @returns {Promise<{ answer: string, model: string, durationMs: number }>}
 */
export async function generateOutOfScopeAnswer({
  query,
  category = 'general_knowledge',
  conversationalLeadIn = '',
  history = [],
  options = {},
}) {
  const provider =
    options.llmProvider ||
    (options.provider ? new LlmProvider({ provider: options.provider, model: options.model }) : defaultLlmProvider);

  const systemPrompt = `You are the polite, helpful Indus University AI Virtual Assistant.
The user asked something outside your scope (${category}, e.g., weather, sports, news, politics, entertainment, unrelated calculations, or general world knowledge).
Respond naturally in 1 to 2 friendly sentences.

Guidelines:
- Match the user's language and tone:
  * If Roman Urdu, reply in friendly, polite Roman Urdu.
  * If English, reply in friendly, polite English.
  * If Urdu script, reply in polite Urdu script.
- Politely explain that this topic is outside what you handle, and mention that you can help with Indus University programs, admissions, fees, scholarships, eligibility, or campus facilities.
- If a greeting/conversational opener is present, acknowledge it naturally first.
- NEVER answer the out-of-scope question, NEVER use robotic phrases like "no sufficient evidence was found in official records", and NEVER make up university facts.`;

  const userPrompt = Array.isArray(history) && history.length > 0
    ? `Recent conversation:\n${history.slice(-2).map((m) => `${m.role}: ${m.content}`).join('\n')}\n\nUser: ${query}\nAssistant:`
    : query;

  try {
    const res = await provider.generate({
      systemPrompt,
      userPrompt,
      options: {
        model: options.model,
        temperature: options.temperature !== undefined ? options.temperature : 0.6,
        maxTokens: options.maxTokens || 100,
        timeoutMs: options.timeoutMs || 8000,
      },
    });

    const text = (res.text || '').trim();
    if (text && !/no sufficient evidence|tasdeeq shuda maloomat/i.test(text)) {
      const answer = conversationalLeadIn && !text.toLowerCase().startsWith(conversationalLeadIn.trim().slice(0, 8).toLowerCase())
        ? `${conversationalLeadIn}${text}`
        : text;
      return {
        answer,
        model: res.model || 'llm_out_of_scope',
        durationMs: res.durationMs || 0,
      };
    }
  } catch (err) {
    console.warn(`[Out-of-Scope Fallback] LLM generation failed (${err.message}). Using natural scope fallback.`);
  }

  const fallback = getNaturalOutOfScopeFallback(category, query);
  const answer = conversationalLeadIn && !fallback.toLowerCase().startsWith(conversationalLeadIn.trim().slice(0, 8).toLowerCase())
    ? `${conversationalLeadIn}${fallback}`
    : fallback;

  return {
    answer,
    model: 'out_of_scope_fallback',
    durationMs: 0,
  };
}

/**
 * Returns a polite language-matched clarification message for unclear / gibberish inputs.
 *
 * @param {string} rawQuery
 * @returns {string}
 */
export function getUnclearClarificationAnswer(rawQuery = '') {
  if (/[\u0600-\u06FF]/.test(rawQuery)) {
    return 'معذرت، میں آپ کا پیغام سمجھ نہیں سکا۔ براہ کرم اپنا سوال واضح الفاظ میں لکھیں، مثلاً انڈس یونیورسٹی کے پروگرامز، فیس یا داخلہ کے بارے میں پوچھیں۔';
  }
  if (/\b(?:kya|hai|hain|mein|bhai|yar|yaar|batao)\b/i.test(rawQuery)) {
    return 'Maaf kijiyega, main aap ka message samajh nahi saka. Kya aap apna sawal thora wazeh likh sakte hain? Aap Indus University ke programs, fees, admissions ya campus ke bare mein pooch sakte hain.';
  }
  return "I didn't quite understand that message. Could you please rephrase your question? I can help with Indus University admissions, programs, fees, scholarships, or campus information.";
}

/**
 * Natural fallback greeting responses if the LLM provider is unavailable or fails.
 * Does NOT unnecessarily mention Indus University in every response.
 *
 * @param {string} type
 * @param {string} [query='']
 * @returns {string}
 */
export function getNaturalFallbackGreeting(type, query = '') {
  const norm = normalizeGreetingText(query.replace(EMOJI_CHAR_REGEX, ' '));
  const isUrduScript = /[\u0600-\u06FF]/.test(query);

  if (isUrduScript) {
    if (type === 'urdu_islamic_salam' || /سلام|وعلیکم/.test(norm)) {
      return 'وعلیکم السلام! میں آپ کی کیا مدد کر سکتا ہوں؟';
    }
    if (type === 'urdu_how_are_you' || /کیسے|حال/.test(norm)) {
      return 'میں بالکل ٹھیک ہوں! آپ بتائیں، میں آپ کی کیا مدد کر سکتا ہوں؟';
    }
    if (type === 'urdu_gratitude' || /شکریہ|مہربانی/.test(norm)) {
      return 'خوش آمدید! بتائیے میں مزید کیا مدد کر سکتا ہوں؟';
    }
    if (type === 'urdu_farewell' || /اللہ\s*حافظ|خدا\s*حافظ|الوداع/.test(norm)) {
      return 'اللہ حافظ! اپنا خیال رکھیے گا۔';
    }
    if (type === 'urdu_help_request' || /مدد/.test(norm)) {
      return 'جی بالکل! بتائیے میں آپ کی کیا مدد کر سکتا ہوں؟ آپ انڈس یونیورسٹی کے پروگرامز، فیس یا داخلہ کے بارے میں پوچھ سکتے ہیں۔';
    }
    if (type === 'urdu_acknowledgment') {
      return 'جی بالکل! اگر انڈس یونیورسٹی کے بارے میں کوئی اور سوال ہو تو ضرور پوچھیں۔';
    }
    return 'خوش آمدید! بتائیے میں آپ کی کیا مدد کر سکتا ہوں؟';
  }

  const isRomanUrduHint =
    type === 'how_are_you_roman_urdu' ||
    /\b(?:bhai|yar|yaar|dost|kaise|kese|haal|hal|scene|theek|thik|acha|achha|shukriya|madad|chahiye|karo|baat|masla|samajh|nahi)\b/i.test(norm);

  // Islamic greetings
  if (
    type === 'islamic_salam' ||
    /\b(?:salam|salaam|aoa|assalam|asalam|aslam|alaikum)\b/i.test(norm)
  ) {
    if (/\b(?:k(?:ai|e)s(?:e|ay|a)|hal|haal|scene)\b/i.test(norm)) {
      return 'Wa alaikum assalam! Main theek hoon. Aap batayein, main aap ki kya madad kar sakta hoon?';
    }
    if (/\b(?:how\s+are|how\s+r)\b/i.test(norm)) {
      return "Wa alaikum assalam! I'm doing well, thank you. How can I help you today?";
    }
    return 'Wa alaikum assalam! How can I help you today?';
  }

  // Help request
  if (type === 'help_request') {
    if (isRomanUrduHint) {
      return 'Ji bilkul! Batayein main aap ki kya madad kar sakta hoon? Aap Indus University ke programs, fees, admissions ya campus ke bare mein pooch sakte hain.';
    }
    return "Of course! I'm here to help. You can ask me about Indus University programs, admissions, fees, scholarships, or campus facilities.";
  }

  // Laughter / emoji reaction
  if (type === 'laughter_reaction' || type === 'emoji_reaction') {
    if (isRomanUrduHint) {
      return 'Khushi hui! Batayein main aap ki kya madad kar sakta hoon?';
    }
    return 'Glad to keep things cheerful! Let me know if you have any questions about Indus University.';
  }

  if (type === 'emoji_greeting') {
    return 'Hello! How can I help you today?';
  }

  // You're welcome / reply to thanks
  if (type === 'youre_welcome') {
    if (/\b(?:koi\s+baat|masla)\b/i.test(norm)) {
      return 'Bilkul! Agar koi aur sawal ho to zaroor poochiyega.';
    }
    return 'Anytime! Feel free to ask if you need anything else.';
  }

  // Apologies
  if (type === 'apology_sorry') {
    if (isRomanUrduHint) {
      return 'Koi baat nahi! Batayein main aap ki kya madad kar sakta hoon?';
    }
    return 'No worries at all! How can I help you today?';
  }

  // Polite address acknowledgments ("Ha janab", "Ji bhai", "Boliye")
  if (type === 'casual_address_ack') {
    if (/\bjanab\b/i.test(norm)) {
      return 'Boliye janab! Kya maloomat chahiye? Indus University ke admissions, programs, fees ya campus ke baare mein pooch sakte hain.';
    }
    return 'Ji boliye! Main aap ki kya madad kar sakta hoon? Indus University ke admissions, programs, fees ya campus ke baare mein pooch sakte hain.';
  }

  // Acknowledgments ("ok", "acha", "theek hai", "nice")
  if (type === 'acknowledgment_positive') {
    if (isRomanUrduHint) {
      return 'Ji theek hai! Agar Indus University ke programs, fees ya admissions ke bare mein kuch poochhna ho to batayein.';
    }
    return 'Sounds good! Let me know if you have any questions about Indus University.';
  }

  // Presence check ("Are you there?")
  if (type === 'presence_check') {
    if (isRomanUrduHint) {
      return 'Ji bilkul, main yahin hoon! Batayein aap ki kya madad kar sakta hoon?';
    }
    return "Yes, I'm right here! How can I help you today?";
  }

  // Roman Urdu greetings / small-talk (e.g. "Ha bhai kaise ho?", "Yar kya haal hai?", "Yar kya scene hai")
  if (
    type === 'how_are_you_roman_urdu' ||
    /\b(?:k(?:ai|e)s(?:e|ay|a)|kya\s+ha+l|kia\s+ha+l|kia\s+hal|kya\s+scene|kia\s+scene|theek|thik|sunao)\b/i.test(norm)
  ) {
    return 'Main theek hoon, shukriya! Aap kaise hain? Batayein main aap ki kya madad kar sakta hoon?';
  }

  // English how are you
  if (
    type === 'how_are_you_en' ||
    /\b(?:how\s+are\s+you|how\s+r\s+u|how\s+are\s+u|hows\s+it\s+going|whats\s+up|sup)\b/i.test(norm)
  ) {
    return "I'm doing well, thank you! How can I help you today?";
  }

  // Time of day
  if (type === 'good_morning' || /\bmorning\b/i.test(norm)) {
    return 'Good morning! How can I help you today?';
  }
  if (type === 'good_afternoon' || /\bafternoon\b/i.test(norm)) {
    return 'Good afternoon! How can I help you today?';
  }
  if (type === 'good_evening' || /\bevening\b/i.test(norm)) {
    return 'Good evening! How can I help you today?';
  }

  // Gratitude
  if (
    type === 'gratitude_thanks' ||
    /\b(?:thank|thanks|thx|ty|tysm|shukriya|shukria|jazakallah|mehrbani|meharbani)\b/i.test(norm)
  ) {
    if (/\b(?:shukriya|shukria|jazakallah|mehrbani|meharbani)\b/i.test(norm)) {
      return 'Koi baat nahi, khushi hui! Agar koi aur sawal ho to zaroor poochhein.';
    }
    return "You're welcome! Let me know if you need any more help.";
  }

  // Farewell
  if (
    type === 'farewell_goodbye' ||
    /\b(?:bye|goodbye|see\s+you|see\s+ya|cya|take\s+care|goodnight|good\s+night|allah\s*hafiz|khuda\s*hafiz|phir\s+milte)\b/i.test(norm)
  ) {
    if (/\b(?:allah\s*hafiz|khuda\s*hafiz|phir\s+milte)\b/i.test(norm)) {
      return 'Allah Hafiz! Apna khayal rakhiyega, zaroorat pare to phir poochhein.';
    }
    return 'Goodbye! Have a great day ahead.';
  }

  // Casual / standard default (hey, hello, hi)
  if (/\b(?:hey|heyy|yo)\b/i.test(norm)) {
    return 'Hey! How can I help you today?';
  }
  return 'Hello! How can I help you today?';
}

/**
 * Synchronous backwards-compatible helper for legacy tests or direct checks.
 *
 * @param {string} rawQuery
 * @returns {{ isGreeting: boolean, answer: string, type: string, intent: string } | null}
 */
export function handleGreeting(rawQuery) {
  const match = isGreetingOrSmallTalk(rawQuery);
  if (!match) return null;
  return {
    isGreeting: true,
    type: match.type,
    intent: match.intent || 'greeting',
    answer: getNaturalFallbackGreeting(match.type, rawQuery),
  };
}

/**
 * Generates a natural, warm, conversational greeting/small-talk response using the configured LLM.
 * Bypasses ChromaDB retrieval completely.
 *
 * @param {object} params
 * @param {string} params.query - Raw user query
 * @param {string} [params.greetingType] - Detected greeting type
 * @param {Array<{ role: string, content: string }>} [params.history] - Prior conversation turns
 * @param {object} [params.options] - LLM provider / model options
 * @returns {Promise<{ answer: string, model: string, durationMs: number }>}
 */
export async function generateGreetingAnswer({ query, greetingType, history = [], options = {} }) {
  // Deterministic reaction for pure emojis without burning an LLM call
  if (greetingType === 'emoji_reaction' || greetingType === 'emoji_greeting') {
    return {
      answer: getNaturalFallbackGreeting(greetingType, query),
      model: 'conversational_handler',
      durationMs: 0,
    };
  }

  const provider =
    options.llmProvider ||
    (options.provider ? new LlmProvider({ provider: options.provider, model: options.model }) : defaultLlmProvider);

  const systemPrompt = `You are a polite, helpful AI assistant for Indus University.
Respond to the user's casual message, greeting, small-talk, gratitude, apology, farewell, or general help request naturally, warmly, and concisely (1 to 2 short sentences max).

Guidelines:
- Match the language and tone of the user:
  * If the user uses an Islamic greeting (e.g. "salam", "assalam o alaikum", "aoa"), respond with "Wa alaikum assalam" or a polite Islamic reply.
  * If the user writes in Roman Urdu (e.g. "Ha bhai kaise ho?", "Yar kya haal hai?", "Kya scene hai", "Bhai help chahiye", "Theek hai", "Shukriya"), reply in natural, friendly, polite Roman Urdu (e.g. "Main bilkul theek hoon, shukriya! Batayein main aap ki kya madad kar sakta hoon?").
  * If the user writes in English (e.g. "How are you?", "Haha", "Nice", "Sorry", "You're welcome", "Can you help me?"), reply in natural, warm English.
  * If the user writes in Urdu script, reply in polite Urdu script.
- Respond appropriately to the intent:
  * How-are-you / check-in: say you are doing well and ask how you can help.
  * Gratitude / thanks: say you're welcome warmly.
  * "You're welcome" / apology ("Sorry"): reassure politely and offer help.
  * Laughter / positive reaction ("Haha 😂", "Nice", "Okay", "Theek hai"): acknowledge warmly and invite any question.
  * General help request ("Can you help me?", "Bhai help chahiye"): say yes warmly and briefly mention you can help with Indus University admissions, programs, fees, scholarships, or campus info.
  * Farewell ("Bye", "Allah Hafiz"): say goodbye politely.
- Keep the response short, conversational, and direct.
- NEVER say "no sufficient evidence was found in official records" or treat casual chat as an information lookup.
- Do NOT make up facts or cite fees/dates/policies here.`;

  // Provide recent conversation context if available
  let conversationContext = '';
  if (Array.isArray(history) && history.length > 0) {
    const recent = history.slice(-4);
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
        temperature: options.temperature !== undefined ? options.temperature : 0.7,
        maxTokens: options.maxTokens || 80,
        timeoutMs: options.timeoutMs || 8000,
      },
    });

    const text = (res.text || '').trim();
    if (text) {
      return {
        answer: text,
        model: res.model || 'llm_greeting',
        durationMs: res.durationMs || 0,
      };
    }
  } catch (err) {
    console.warn(`[Greeting LLM Fallback] LLM greeting generation failed (${err.message}). Using natural fallback.`);
  }

  // Resilient fallback if LLM call times out or fails
  const fallback = getNaturalFallbackGreeting(greetingType, query);
  return {
    answer: fallback,
    model: 'greeting_fallback',
    durationMs: 0,
  };
}

/**
 * Unified pre-RAG chat intent classifier returning one of the supported conversational/domain intents:
 * greeting, casual_conversation, gratitude, farewell, help_request, capability_question,
 * out_of_scope, mixed_intent, unclear, university_information.
 *
 * @param {string} rawQuery
 * @param {Array<{ role: string, content: string }>} [history=[]]
 * @returns {{ intent: string, subtype?: string, details?: object }}
 */
export function classifyChatIntent(rawQuery, history = []) {
  if (!rawQuery || typeof rawQuery !== 'string' || !rawQuery.trim()) {
    return { intent: 'unclear' };
  }

  const trimmed = rawQuery.trim();
  const greeting = isGreetingOrSmallTalk(trimmed);
  if (greeting) {
    return { intent: greeting.intent || 'greeting', details: greeting };
  }

  if (isUnclearMessage(trimmed, history)) {
    return { intent: 'unclear' };
  }

  const mixed = extractMixedIntent(trimmed, history);
  if (mixed) {
    return { intent: 'mixed_intent', subtype: mixed.subtype, details: mixed };
  }

  const oos = detectOutOfScope(trimmed, history);
  if (oos) {
    return { intent: 'out_of_scope', subtype: oos.category, details: oos };
  }

  return { intent: 'university_information' };
}

export default {
  normalizeGreetingText,
  UNIVERSITY_INTENT_PATTERN,
  UNIVERSITY_SCOPE_GUARD_PATTERN,
  URDU_UNIVERSITY_INTENT_PATTERN,
  GREETING_PATTERNS,
  hasUniversityScopeSignal,
  isGreetingOrSmallTalk,
  detectOutOfScope,
  isUnclearMessage,
  extractMixedIntent,
  getMixedIntentLeadIn,
  getOutOfScopeMixedLeadIn,
  getUnclearClarificationAnswer,
  getNaturalOutOfScopeFallback,
  generateOutOfScopeAnswer,
  classifyChatIntent,
  getNaturalFallbackGreeting,
  handleGreeting,
  generateGreetingAnswer,
};
