/**
 * RAG Retrieval Module
 *
 * Scope & Constraints:
 * - Accepts user query and generates 384-dimensional dense embedding via local model (all-MiniLM-L6-v2).
 * - Queries persistent ChromaDB collection (default: 'indus_university_docs') for top relevant chunks.
 * - Converts raw ChromaDB distance to cosine similarity based on the collection's distance metric (squared L2).
 * - Preserves deterministic chunk IDs, text, title, source URLs, and original metadata without hallucination.
 * - Enforces configurable similarity thresholds and determines confidence/evidence sufficiency status.
 * - Bundles unique official source URLs for citation.
 * - Never crawls the website or re-indexes documents during a query.
 * - Pure local execution without external paid APIs.
 */

import { config } from '../config/index.js';
import { generateEmbedding } from '../embeddings/index.js';
import { VectorStore } from '../vectorstore/index.js';
import {
  PROGRAM_REGISTRY,
  ACADEMIC_PROGRAMS,
  resolveProgram,
  extractMultiplePrograms,
  normalizeDegreeAliases,
  calculateTuition,
  getStructuredProgramContext,
  getFeeChunkIdsForProgram,
  verifyDegreeOffering,
} from './programRegistry.js';
import {
  handleGreeting,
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
  generateGreetingAnswer,
  normalizeGreetingText,
  GREETING_PATTERNS,
  UNIVERSITY_INTENT_PATTERN,
  UNIVERSITY_SCOPE_GUARD_PATTERN,
  URDU_UNIVERSITY_INTENT_PATTERN,
} from './greetingHandler.js';
import {
  isCapabilityQuery,
  generateCapabilityAnswer,
  getDeterministicCapabilityAnswer,
  normalizeCapabilityText,
  isPoliteFactualInquiry,
} from './capabilityHandler.js';
import {
  generateFollowUpSuggestions,
  detectLanguage,
} from './suggestionGenerator.js';
import {
  QUALIFICATION_GROUPS,
  extractStudentProfile,
  isProgramFinderQuery,
  matchProgramsForStudent,
  getCriteriaChunkIdsForPrograms,
} from './programFinder.js';
import {
  OFFICIAL_ADMISSION_CONTACTS,
  isAdmissionScheduleOrStatusQuery,
  isAdmissionRelatedQuery,
  extractUnknownTopic,
  generateIntelligentFallback,
} from './fallbackHandler.js';
import {
  classifyTopicCategory,
  decomposeCompoundQuery,
} from './compoundQuery.js';

export {
  PROGRAM_REGISTRY,
  ACADEMIC_PROGRAMS,
  resolveProgram,
  extractMultiplePrograms,
  normalizeDegreeAliases,
  calculateTuition,
  getStructuredProgramContext,
  getFeeChunkIdsForProgram,
  verifyDegreeOffering,
  handleGreeting,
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
  generateGreetingAnswer,
  normalizeGreetingText,
  GREETING_PATTERNS,
  UNIVERSITY_INTENT_PATTERN,
  UNIVERSITY_SCOPE_GUARD_PATTERN,
  URDU_UNIVERSITY_INTENT_PATTERN,
  isCapabilityQuery,
  generateCapabilityAnswer,
  getDeterministicCapabilityAnswer,
  normalizeCapabilityText,
  isPoliteFactualInquiry,
  generateFollowUpSuggestions,
  detectLanguage,
  QUALIFICATION_GROUPS,
  extractStudentProfile,
  isProgramFinderQuery,
  matchProgramsForStudent,
  getCriteriaChunkIdsForPrograms,
  OFFICIAL_ADMISSION_CONTACTS,
  isAdmissionScheduleOrStatusQuery,
  isAdmissionRelatedQuery,
  extractUnknownTopic,
  generateIntelligentFallback,
  classifyTopicCategory,
  decomposeCompoundQuery,
};

/**
 * Converts a raw vector distance returned by ChromaDB into a normalized cosine similarity score.
 *
 * Mathematical Justification:
 * The ChromaDB collection for Indus University embeddings uses the default 'l2' (squared Euclidean) space.
 * Because all chunk embeddings and query embeddings are L2-normalized unit vectors (||u||_2 = 1, ||v||_2 = 1):
 *   ||u - v||^2 = ||u||^2 + ||v||^2 - 2*(u . v) = 1 + 1 - 2*cos(u, v) = 2 - 2*cos(u, v)
 *
 * Therefore:
 *   cos(u, v) = 1 - (L2_squared / 2)
 *
 * Metric mappings:
 * - 'l2' (default): similarity = 1 - (distance / 2)
 *   Distance 0.0 -> Similarity 1.0 (exact match)
 *   Distance 1.0 -> Similarity 0.5 (moderate relevance)
 *   Distance 2.0 -> Similarity 0.0 (orthogonal)
 *   Distance 4.0 -> Similarity -1.0 (opposite)
 * - 'cosine': similarity = 1 - distance
 * - 'ip': similarity = -distance (Chroma returns negative dot product)
 *
 * @param {number} distance - Raw distance from vector store
 * @param {string} [metric='l2'] - Distance space metric ('l2'|'cosine'|'ip')
 * @returns {number} Cosine similarity clamped between -1.0 and 1.0
 */
export function convertDistanceToSimilarity(distance, metric = 'l2') {
  if (typeof distance !== 'number' || !Number.isFinite(distance)) {
    return 0;
  }

  const space = String(metric).toLowerCase().trim();
  let similarity;

  switch (space) {
    case 'l2':
      similarity = 1 - (distance / 2);
      break;
    case 'cosine':
      similarity = 1 - distance;
      break;
    case 'ip':
      similarity = -distance;
      break;
    default:
      similarity = 1 - (distance / 2);
      break;
  }

  return Math.max(-1, Math.min(1, similarity));
}

/**
 * Classifies retrieval confidence based on top result similarity and configured threshold.
 *
 * Confidence tiers (empirically calibrated for all-MiniLM-L6-v2 on university corpus):
 * - High (>= 0.65): Direct, explicit semantic match (e.g., dedicated program/office pages)
 * - Medium (0.50 - 0.64): Good topical relevance with solid contextual evidence
 * - Low (threshold - 0.49): Marginal relevance, requires manual verification
 * - Insufficient (< threshold): Weak or irrelevant results; out-of-scope query
 *
 * @param {number} topSimilarity
 * @param {number} [threshold=0.48]
 * @returns {'high'|'medium'|'low'|'insufficient'}
 */
export function classifyConfidence(topSimilarity, threshold = 0.48) {
  if (typeof topSimilarity !== 'number' || !Number.isFinite(topSimilarity) || topSimilarity < threshold) {
    return 'insufficient';
  }
  if (topSimilarity >= 0.65) {
    return 'high';
  }
  if (topSimilarity >= 0.50) {
    return 'medium';
  }
  return 'low';
}

/**
 * Groups retrieved results by source URL to compile unique citations.
 *
 * @param {Array<object>} results
 * @returns {Array<{ url: string, title: string, chunkCount: number, highestSimilarity: number, lowestDistance: number }>}
 */
export function extractSources(results = []) {
  if (!Array.isArray(results)) return [];

  const sourceMap = new Map();
  for (const item of results) {
    const url = item.sourceUrl || item.metadata?.sourceUrl;
    if (!url || typeof url !== 'string' || url.trim() === '') {
      continue;
    }

    const title = item.title || item.metadata?.title || 'Indus University Document';
    const similarity = typeof item.similarity === 'number' ? item.similarity : 0;
    const distance = typeof item.distance === 'number' ? item.distance : 0;

    if (!sourceMap.has(url)) {
      sourceMap.set(url, {
        url,
        title,
        chunkCount: 1,
        highestSimilarity: similarity,
        lowestDistance: distance,
      });
    } else {
      const entry = sourceMap.get(url);
      entry.chunkCount += 1;
      if (similarity > entry.highestSimilarity) {
        entry.highestSimilarity = similarity;
        entry.lowestDistance = distance;
      }
    }
  }

  return Array.from(sourceMap.values()).sort((a, b) => b.highestSimilarity - a.highestSimilarity);
}

// Domain-general synonym groups for institutional web queries (structural, not hardcoded answers)
export const QUERY_SYNONYMS = {
  address: ['location', 'place', 'venue', 'campus', 'street'],
  location: ['address', 'place', 'venue', 'campus', 'site'],
  phone: ['contact', 'telephone', 'number', 'tel', 'call', 'uan'],
  contact: ['phone', 'telephone', 'reach', 'email', 'call'],
  email: ['mail', 'contact'],
  fee: ['tuition', 'dues', 'charges', 'rates'],
  tuition: ['fee', 'dues', 'charges'],
  percent: ['percentage', 'rate', 'waiver', 'ratio'],
  percentage: ['percent', 'rate', 'waiver', 'ratio'],
  discount: ['concession', 'waiver', 'reduction', 'scholarship', 'rebate'],
  discounts: ['concession', 'waiver', 'reduction', 'scholarship', 'rebate'],
  waiver: ['concession', 'discount', 'exemption', 'maaf'],
  waivers: ['concession', 'discount', 'exemption', 'maaf'],
  concession: ['waiver', 'discount', 'exemption', 'maaf', 'reduction'],
  concessions: ['waiver', 'discount', 'exemption', 'maaf', 'reduction'],
  maaf: ['waiver', 'concession', 'exemption', 'discount', 'fee'],
  scholarship: ['scholarships', 'financial', 'assistance', 'concession', 'waiver', 'discount', 'policy', 'aid'],
  scholarships: ['scholarship', 'financial', 'assistance', 'concession', 'waiver', 'discount', 'policy', 'aid'],
  chancellor: ['rector', 'patron'],
  vc: ['vice', 'chancellor'],
  admissions: ['enrolling', 'enrollment', 'intake', 'entry'],
  eligibility: ['criteria', 'requirement', 'requirements', 'qualification'],
  duration: ['duration', 'durations', 'year', 'years', 'semester', 'semesters', 'period', 'length'],
  durations: ['duration', 'durations', 'year', 'years', 'semester', 'semesters', 'period', 'length'],
  semester: ['semester', 'semesters', 'duration', 'year', 'years'],
  semesters: ['semester', 'semesters', 'duration', 'year', 'years'],
  year: ['year', 'years', 'duration', 'semester', 'semesters'],
  years: ['year', 'years', 'duration', 'semester', 'semesters'],
  // Degree alias expansions (unambiguous academic acronyms)
  se: ['bsse', 'software', 'engineering'],
  bsse: ['software', 'engineering', 'bsse'],
  cs: ['bscs', 'computer', 'science'],
  bscs: ['computer', 'science', 'bscs'],
  it: ['bsit', 'information', 'technology'],
  bsit: ['information', 'technology', 'bsit'],
  computing: ['computer', 'science', 'software', 'engineering', 'bscs', 'bsse'],
  // University-wide degree aliases & faculty synonyms
  btd: ['textile', 'design', 'btd'],
  textile: ['btd', 'textile'],
  bfd: ['fashion', 'design', 'bfd'],
  fashion: ['bfd', 'fashion'],
  bid: ['interior', 'design', 'bid', 'bia'],
  bia: ['interior', 'design', 'bid', 'bia'],
  interior: ['bid', 'interior'],
  dpt: ['physical', 'therapy', 'physiotherapy', 'dpt'],
  physiotherapy: ['physical', 'therapy', 'dpt'],
  bba: ['business', 'administration', 'bba'],
  mba: ['business', 'administration', 'mba'],
  mscs: ['computer', 'science', 'mscs'],
  msms: ['management', 'science', 'msms'],
  civil: ['civil', 'b.e.tech', 'technology', 'bet'],
  mechanical: ['mechanical', 'b.e.tech', 'technology', 'bet'],
  electrical: ['electrical', 'b.e.tech', 'technology', 'bet'],
  electronics: ['electronics', 'b.e.tech', 'technology', 'bet'],
  psychology: ['psychology', 'bs'],
  // Program catalog synonyms
  program: ['programs', 'programme', 'programmes', 'degree', 'degrees', 'course', 'courses', 'qualification', 'qualifications'],
  programs: ['program', 'programme', 'programmes', 'degree', 'degrees', 'course', 'courses', 'qualification', 'qualifications'],
  programme: ['program', 'programs', 'programmes', 'degree', 'degrees', 'course', 'courses'],
  programmes: ['program', 'programs', 'programme', 'degree', 'degrees', 'course', 'courses'],
  degree: ['program', 'programs', 'programme', 'programmes', 'degrees', 'course', 'courses'],
  degrees: ['program', 'programs', 'programme', 'programmes', 'degree', 'course', 'courses'],
  offered: ['offer', 'offers', 'offering', 'available', 'provides', 'provided'],
  offer: ['offered', 'offers', 'offering', 'available'],
  inter: ['intermediate', 'hssc', 'fsc', 'fa', 'icom', 'ics'],
  intermediate: ['inter', 'hssc', 'fsc'],
  kinship: ['sibling', 'siblings', 'family', 'brother', 'sister'],
  accredited: ['accreditation', 'accreditations', 'recognized', 'chartered'],
  accreditation: ['accredited', 'recognized', 'chartered'],
  laboratories: ['lab', 'labs', 'laboratory'],
  laboratory: ['lab', 'labs', 'laboratories'],
  facility: ['facilities', 'infrastructure'],
  facilities: ['facility', 'infrastructure'],
  postal: ['75300', 'address', 'karachi', 'zip'],
  code: ['75300', 'postal', 'zip'],
  quota: ['scholarship', 'concession', 'waiver', 'category', 'discount'],
  chairperson: ['dean', 'head', 'professor'],
};

export function stemToken(word) {
  if (!word || word.length <= 3) return word || '';
  let w = word.toLowerCase();
  // Consistent normalization for British/Pakistani and American program spellings
  if (w === 'programme' || w === 'programmes' || w === 'programs' || w === 'program') {
    return 'program';
  }
  if (w.endsWith('ies') && w.length > 4) return w.slice(0, -3) + 'y';
  if (w.endsWith('ation')) return w.slice(0, -5) + 'at';
  if (w.endsWith('tional')) return w.slice(0, -6) + 'tion';
  if (w.endsWith('ing')) return w.slice(0, -3);
  if (w.endsWith('ed')) return w.slice(0, -2);
  if (w.endsWith('es')) return w.slice(0, -2);
  if (w.endsWith('s') && !w.endsWith('ss')) return w.slice(0, -1);
  if (w.endsWith('ment')) return w.slice(0, -4);
  return w;
}

/**
 * In-memory Corpus Manager for fast hybrid candidate retrieval.
 * Caches all 623 indexed documents and precomputed embeddings from ChromaDB.
 * Eliminates ad-hoc URL branch requests and enables true collection-wide hybrid ranking.
 */
export class CorpusManager {
  constructor() {
    this.cachedChunks = null;
    this.loadingPromise = null;
  }

  async getCorpus(vectorStore) {
    if (this.cachedChunks && this.cachedChunks.length > 0) {
      return this.cachedChunks;
    }
    if (this.loadingPromise) {
      return this.loadingPromise;
    }

    this.loadingPromise = (async () => {
      try {
        if (!vectorStore || typeof vectorStore.getCollection !== 'function') {
          return [];
        }
        const col = await vectorStore.getCollection();
        const data = await col.get({
          include: ['documents', 'metadatas', 'embeddings'],
        });

        if (!data || !Array.isArray(data.ids)) {
          this.cachedChunks = [];
          return [];
        }

        const chunks = data.ids.map((id, idx) => ({
          id,
          document: data.documents ? data.documents[idx] : '',
          metadata: data.metadatas ? data.metadatas[idx] : {},
          embedding: data.embeddings ? data.embeddings[idx] : null,
        }));

        this.cachedChunks = chunks;
        return chunks;
      } catch (err) {
        return [];
      } finally {
        this.loadingPromise = null;
      }
    })();

    return this.loadingPromise;
  }

  clear() {
    this.cachedChunks = null;
    this.loadingPromise = null;
  }
}

export const corpusManager = new CorpusManager();

const STOPWORDS = new Set([
  'a', 'about', 'an', 'are', 'as', 'at', 'be', 'by', 'for', 'from', 'how', 'in',
  'is', 'it', 'its', 'of', 'on', 'or', 'that', 'the', 'this', 'to', 'was', 'what',
  'when', 'where', 'which', 'who', 'will', 'with', 'can', 'you', 'provide', 'do', 'does',
  'did', 'have', 'has', 'had', 'i', 'me', 'my', 'we', 'our', 'your', 'please',
  'tell', 'give', 'any', 'some', 'there', 'their', 'much', 'many', 'get', 'show',
  'explain', 'and', 'not', 'current', 'under', 'exist', 'exists', 'existing', 'completed', 'complete',
  'compare', 'comparing', 'comparison', 'vs', 'versus', 'minimum', 'min', 'maximum', 'max', 'passing', 'pass',
  // Conversational greetings & pleasantries
  'hi', 'hello', 'hey', 'salam', 'salaam', 'aoa', 'assalam', 'good',
  'yar', 'yaar', 'bhai', 'bro', 'dost', 'janab',
  // Conversational intent words and query framing verbs
  'want', 'wants', 'take', 'taking', 'apply', 'applying', 'need', 'needs',
  'join', 'joining', 'like', 'know', 'find', 'check', 'list', 'lists', 'interested',
  'multiple', 'various', 'different', 'detail', 'details', 'info', 'information',
  // Roman Urdu conversational question and function words
  'ma', 'me', 'men', 'mein', 'mai',
  'konse', 'kaunse', 'konsa', 'kaunsa', 'kon', 'kaun',
  'hotein', 'hote', 'hota', 'hoti', 'ha', 'hai', 'hain', 'hein', 'hn',
  'ka', 'ke', 'ki', 'ko', 'par', 'pe', 'per', 'se',
  'kya', 'kia', 'kyun',
  'kahan', 'kaha', 'kidhar', 'idhar', 'udhar', 'kab', 'kaise', 'kaisay', 'kis', 'kisi',
  'batao', 'bataen', 'batayein', 'bata', 'batana',
  'dedo', 'de', 'do', 'den', 'dijiye', 'dijie', 'bhejo', 'bhej', 'bhejen',
  'kitne', 'kitna', 'kitni',
  'chahiye', 'chahye', 'chahiyen',
  'hoga', 'hogi', 'honge', 'hona',
  'wala', 'wali', 'wale',
  // Roman Urdu verbs and auxiliary actions
  'karwaya', 'karwayi', 'karwate', 'karwata', 'karwati', 'karwaye', 'karna', 'karta', 'karte', 'karti', 'kar', 'karo', 'karen', 'karein', 'karun', 'karoon', 'kare', 'kijiye', 'kijie',
  'jata', 'jati', 'jate', 'jae', 'jaye', 'jayen',
  'milta', 'milti', 'milte', 'milega', 'milegi', 'milenge', 'milna',
  'parhna', 'parhta', 'parhte', 'parhti',
  'lena', 'lene', 'leta', 'lete', 'leti',
  'sakta', 'sakte', 'sakti', 'sakenge',
  'mojood', 'maujood',
  'all', 'pure', 'overall',
  'unka', 'unki', 'unke', 'iska', 'iski', 'iske', 'sirf',
  // Additional Roman Urdu pronouns, postpositions, and auxiliaries
  'liye', 'lie', 'hoon', 'hun', 'hon', 'hum', 'ham', 'aap', 'ap', 'tum',
  'mujhe', 'mujy', 'mera', 'meri', 'mere', 'apna', 'apni', 'apne',
  'yahan', 'yaha', 'wahan', 'waha', 'sakein', 'sakun',
  // Conversational conjunctions and calculation particles
  'bhi', 'aur', 'phir', 'to', 'toh', 'ab', 'jab', 'tab', 'agar', 'magar', 'lekin',
  'ya', 'baad', 'koi', 'kiya', 'ho', 'ga', 'gi', 'ge', 'hone', 'karne', 'jama',
  'karwana', 'karwane', 'tareeqa', 'tarika', 'bare', 'baray', 'kuch',
  'add', 'include', 'plus', 'minus', 'shamil', 'dalen', 'dalo',
]);

export const INSTITUTIONAL_ANCHORS = new Set([
  'indus', 'iu', 'university', 'institutes', 'institute', 'institution', 'institutions',
  'college', 'colleges', 'school', 'schools', 'campus', 'campuses', 'department', 'departments',
  'faculty', 'faculties', 'academic', 'academics', 'student', 'students', 'study', 'studies',
  'session', 'semester', 'batch', 'official', 'website', 'karachi', 'pakistan',
  'portal', 'online', 'apply', 'application', 'information', 'info', 'detail', 'details',
  'admissions', 'admission', 'enroll', 'enrollment', 'enrolling', 'international', 'branch',
  'current', 'present', 'name', 'named', 'latest', 'new', 'fall', 'spring', 'summer', 'regular',
  'form', 'forms', 'inquiry', 'inquiries', 'inquire', 'procedure', 'process', 'step', 'steps',
].map(stemToken));

export const GENERIC_ATTRIBUTES = new Set([
  'address', 'location', 'locate', 'located', 'place', 'venue', 'street', 'road', 'block',
  'complete', 'full', 'main', 'exact', 'detailed', 'multiple', 'various', 'different',
  'phone', 'telephone', 'contact', 'contacts', 'number', 'numbers', 'tel', 'call',
  'uan', 'mobile', 'cell', 'helpline', 'email', 'emails', 'mail', 'mails', 'reach',
  'timing', 'timings', 'hour', 'hours', 'time', 'times', 'schedule', 'office', 'offices',
  'fee', 'fees', 'tuition', 'dues', 'charge', 'charges', 'rate', 'rates', 'cost', 'costs',
  'expense', 'expenses', 'structure', 'structures', 'scholarship', 'scholarships', 'financial',
  'aid', 'merit', 'discount', 'discounts', 'concession', 'concessions', 'waiver', 'waivers', 'exemption', 'exemptions',
  'percent', 'percentage', 'percentages', 'pct', 'rate', 'rates', 'maaf',
  'grading', 'grade', 'grades', 'scale', 'gpa', 'cgpa', 'marks',
  'examination', 'examinations', 'exam', 'exams', 'test', 'tests',
  'criteria', 'eligibility', 'eligible', 'requirement', 'requirements', 'required', 'require', 'qualify',
  'qualification', 'qualifications', 'condition', 'conditions', 'rule', 'rules',
  'procedure', 'procedures', 'process', 'processes', 'document', 'documents', 'form', 'forms',
  'certificate', 'certificates', 'paper', 'papers', 'attested', 'attestation',
  'policy', 'policies', 'syllabus', 'curriculum', 'course', 'courses', 'subject', 'subjects',
  'chancellor', 'vice', 'vc', 'rector', 'president', 'head', 'director', 'dean',
  'program', 'programs', 'programme', 'programmes', 'degree', 'degrees',
  'undergraduate', 'graduate', 'postgraduate', 'bachelor', 'bachelors', 'master', 'masters', 'graduation',
  'associate', 'ad', 'adp', 'diploma', 'bs', 'ms', 'phd', 'bba', 'mba',
  'offer', 'offers', 'offered', 'offering', 'available',
  'duration', 'durations', 'semester', 'semesters', 'year', 'years',
  // Quantity, credit, and fee inquiry attributes
  'total', 'overall', 'poori', 'puri', 'tamam', 'sab', 'sari', 'saray', 'saare',
  'credit', 'credits', 'cr', 'hrs', 'registration', 'payable', 'payables',
  'kharch', 'kharcha', 'kharchy', 'kharche',
].map(stemToken));

/**
 * Identifies scholarship, tuition fee waiver, concession, discount, and financial assistance inquiries.
 *
 * @param {string} query
 * @returns {boolean}
 */
export function isScholarshipQuery(query) {
  if (!query || typeof query !== 'string') return false;
  return (
    /\b(?:scholarships?|waivers?|concessions?|discounts?|financial\s+aid|financial\s+assistance|maaf|merit\s+scholarship|need\s+based|early\s+bird|siblings?|hafiz(?:-e-quran)?)\b/i.test(query) ||
    /وظیفہ|اسکالرشپ|رعایت|معاف|حافظ|قرآن|مستحق/.test(query)
  );
}

/**
 * Identifies fee, tuition, dues, charges, rate, and fee structure inquiries.
 *
 * @param {string} query
 * @returns {boolean}
 */
export function isFeeQuery(query) {
  if (!query || typeof query !== 'string') return false;
  return (
    /\b(?:fees?|tuition|dues?|charges?|rate|rates|cost|costs|expenses?|fee\s+structure|payable|payables|registration|kharch[aeiou]?)\b/i.test(query) ||
    /\b(?:kitni|kitna|kitne)\s+(?:hogi|hoga|banegi|banega|hain|ha|charges?|fees?|kharcha)\b/i.test(query) ||
    /\b(?:total|overall|poori|tamam|pure|full)\s+(?:fees?|charges?|kharcha|tuition|dues?|amount|cost)\b/i.test(query) ||
    /\b(?:credit\s+hours?|credits?)\s+(?:ki\s+)?(?:total\s+)?(?:fees?|charges?|kharcha)\b/i.test(query) ||
    /فیس|چارجز|اخراجات|خرچہ|رجسٹریشن|ٹیوشن|ڈگری\s*فیس/.test(query)
  );
}

/**
 * Identifies admission application, admission form, online inquiry, and how-to-apply inquiries.
 *
 * @param {string} query
 * @returns {boolean}
 */
export function isAdmissionApplicationQuery(query) {
  if (!query || typeof query !== 'string') return false;
  const q = query.toLowerCase();

  return (
    /\b(?:application\s+(?:form|procedure|process)|admission\s+(?:form|procedure|process)|online\s+form|online\s+inquiry|inquiry\s+form|dakhla\s+(?:form|procedure|process))\b/i.test(q) ||
    /\b(?:how\s+(?:can\s+i|to)\s+(?:apply|get\s+admission)|where\s+(?:can\s+i|to)\s+apply|apply\s+online|online\s+admission)\b/i.test(q) ||
    /\b(?:fill\s+(?:the\s+)?(?:admission\s+|online\s+)?form|submit\s+(?:the\s+)?(?:admission\s+)?form)\b/i.test(q) ||
    /\b(?:apply\s+for\s+admission|apply\s+kahan\s+se|kahan\s+se\s+apply|kaise\s+apply|apply\s+kaise|admission\s+(?:lene\s+ka\s+(?:tareeqa|tarika)|kaise\s+(?:hota|lein|milega)))\b/i.test(q) ||
    /\b(?:form\s+available|form\s+milega|form\s+kahan|online\s+available)\b/i.test(q) ||
    /آن\s*لائن\s*درخواست|داخلہ\s*فارم|اپلائی\s*کیسے|داخلے\s*کا\s*طریقہ/.test(query)
  );
}

/**
 * Identifies broad academic program catalog inquiries (e.g., "what programs are offered").
 * Excludes inquiries about fees, dues, eligibility, contact info, or single-major specific queries.
 * Supports English and Roman Urdu broad catalog inquiries.
 *
 * @param {string} query
 * @returns {boolean}
 */
export function isProgramCatalogQuery(query) {
  if (!query || typeof query !== 'string') return false;
  // Admission application inquiries must not be classified as catalog queries
  if (isAdmissionApplicationQuery(query)) {
    return false;
  }
  // Financial and fee queries must never be classified as catalog queries
  if (isFeeQuery(query)) {
    return false;
  }
  // Eligibility and contact inquiries must not be classified as catalog queries
  if (/\b(?:eligib(?:le|ility)|criteria|requirements?|percentage|marks?|phone|email|contact|address|location)\b/i.test(query)) {
    return false;
  }

  const specificTokens = extractSpecificEntityTokens(query);
  if (specificTokens.length > 0) {
    return false; // Specific major/entity inquiries are handled by standard dense retrieval
  }
  const q = query.toLowerCase();
  const hasProgramTerm =
    /\b(?:programs?|programmes?|degrees?|courses?|undergraduate|postgraduate|academics?|bachelors?|masters?)\b/i.test(q) ||
    /پروگرام|ڈگری|کورس|شعبہ/.test(query);
  const hasCatalogIntent =
    /\b(?:offered?|available|list|all|what|options?|catalog|catalogue|konse|kaunse|konsa|kaunsa|kya|kia|batao|bataen)\b/i.test(q) ||
    (/\b(?:programs?|programmes?)\b/i.test(q) && /\b(?:undergraduate|postgraduate|degree|degrees|bachelors?|masters?)\b/i.test(q)) ||
    /پیش|دستیاب|فہرست|کون\s*سے/.test(query);
  return hasProgramTerm && hasCatalogIntent;
}

/**
 * Identifies cross-program comparison queries (e.g. BSCS vs BSSE, BTD vs BID, BBA vs MBA).
 * Requires either an explicit comparison phrase or two recognized programs with comparative context.
 * Standalone "ya" or "aur" without comparison context is not treated as a comparison.
 *
 * @param {string} query
 * @returns {boolean}
 */
export function isComparisonQuery(query) {
  if (!query || typeof query !== 'string') return false;
  const q = query.toLowerCase().trim();

  // Explicit comparison tokens / phrases in English and Roman Urdu
  const hasExplicitComparisonTerm =
    /\b(?:vs\.?|versus|v\/s)\b/i.test(q) ||
    /\b(?:compare|comparing|comparison|comparative)\b/i.test(q) ||
    /\b(?:difference|differences|distinct(?:ion)?)\b/i.test(q) ||
    /\b(?:farq|muwazna|taqabul)\b/i.test(q) ||
    /\b(?:which\s+(?:one\s+)?is\s+better|konsa\s+behtar|konsi\s+behtar|behtar\s+hai|ziada\s+acha|achha\s+hai)\b/i.test(q) ||
    /\b(?:in\s+dono\s+mein\s+(?:kya\s+)?(?:farq|difference)|dono\s+programs?\s+mein\s+(?:kya\s+)?(?:farq|difference))\b/i.test(q) ||
    /موازنہ|فرق|کون\s*سا\s*بہتر/.test(query);

  const programs = extractMultiplePrograms(query);

  // If explicit comparison phrase is present
  if (hasExplicitComparisonTerm) {
    return true;
  }

  // If two or more recognized programs are connected by comparison delimiters or contrastive words
  if (programs.length >= 2) {
    if (/\b(?:vs|versus|v\/s)\b/i.test(q)) return true;
    if (/\b(?:or|ya)\b/i.test(q) && /\b(?:choose|select|prefer|better|behtar|chahiye|difference|criteria|fees?)\b/i.test(q)) return true;
    if (/[/\\|]/.test(q)) return true; // e.g. "BSSE / BSCS"
  }

  return false;
}

/**
 * Hierarchical query intent classifier.
 * Categorizes queries to select appropriate contextual expansion without cross-domain collisions.
 *
 * @param {string} query
 * @returns {{ intent: 'comparison' | 'fee' | 'eligibility' | 'catalog' | 'location' | 'leadership' | 'contact' | 'examination' | 'admission_application' | 'general' }}
 */
export function detectQueryIntent(query) {
  if (!query || typeof query !== 'string') return { intent: 'general' };
  const lower = query.toLowerCase();

  // 0. Program Comparison (Prioritized for cross-program comparisons)
  if (isComparisonQuery(query)) {
    return { intent: 'comparison' };
  }

  // 0B. University-Wide Program Finder (Student eligibility discovery across programs)
  if (isProgramFinderQuery(query)) {
    return { intent: 'program_finder' };
  }

  // 1. Scholarship / Concession / Discount / Fee Waiver Policy (Prioritized over tuition calculation for policy queries)
  if (isScholarshipQuery(query)) {
    return { intent: 'scholarship' };
  }

  // 2. Admission Application / Online Inquiry / Admission Form (Prioritized for form inquiries)
  if (isAdmissionApplicationQuery(query)) {
    return { intent: 'admission_application' };
  }

  // 3. Fee / Tuition / Dues / Charges / Calculations
  if (isFeeQuery(query)) {
    return { intent: 'fee' };
  }

  // 4. Admission Eligibility / Requirements
  if (
    /\b(?:eligib(?:le|ility)|criteria|requirements?|percentage|marks?|qualification)\b/i.test(lower) ||
    /\b(?:chahiye|chahye)\s+admission\b/i.test(lower) ||
    /\badmission\s+(?:ke\s+liye|requirements?)\b/i.test(lower) ||
    (/[\u0600-\u06FF]/.test(query) && /اہلیت|معیار|شرائط|ریکوائرمنٹ|داخلہ|داخلے/.test(query))
  ) {
    return { intent: 'eligibility' };
  }

  // 5. Broad Program Catalog
  if (isProgramCatalogQuery(query)) {
    return { intent: 'catalog' };
  }

  // 4. Campus Location / Multiple Campuses / Address
  if (
    /\bcampuses?\b/i.test(lower) ||
    /\b(?:address|locations?|located|where|kahan|kidhar|kaha)\b/i.test(lower) ||
    (/[\u0600-\u06FF]/.test(query) && /کہاں|مقام|پتہ|ایڈریس|کیمپس/.test(query))
  ) {
    return { intent: 'location' };
  }

  // 5. Leadership / Governance
  if (
    /\b(?:vice\s*chancellor|vc|chancellor|rector|patron|registrar|founder|academic\s+council)\b/i.test(lower) ||
    (/[\u0600-\u06FF]/.test(query) && /چانسلر|وائس\s*چانسلر|رجسٹرار|بانی/.test(query))
  ) {
    return { intent: 'leadership' };
  }

  // 6. Contact / Phone / Email
  if (
    /\b(?:contact|phone|telephone|email|uan|helpline|number)\b/i.test(lower) ||
    /\b(?:rabta|call|num)\b/i.test(lower) ||
    (/[\u0600-\u06FF]/.test(query) && /رابطہ|فون|نمبر|ای\s*میل|ٹیلی\s*فون/.test(query))
  ) {
    return { intent: 'contact' };
  }

  // 7. Examination / Grading
  if (/\b(?:exam|exams|examination|grading|gpa|cgpa|scale)\b/i.test(lower)) {
    return { intent: 'examination' };
  }

  return { intent: 'general' };
}

/**
 * Formulates the dense embedding query based on detected intent and institutional context.
 *
 * @param {string} normalizedQuery
 * @returns {string}
 */
export function formulateEmbeddingQuery(normalizedQuery) {
  const intentInfo = detectQueryIntent(normalizedQuery);
  const hasInstitutionalAnchor = /\bindus\b|\biu\b/i.test(normalizedQuery);
  const specificEntityTokens = extractSpecificEntityTokens(normalizedQuery);
  const isUrduScript = /[\u0600-\u06FF]/.test(normalizedQuery);

  if (intentInfo.intent === 'program_finder') {
    return `Admission Eligibility Criteria Requirements Programmes Offered Intermediate Pre-Engineering Pre-Medical ICS Commerce Indus University ${normalizedQuery}`;
  }

  if (intentInfo.intent === 'scholarship') {
    return `Fee Structure & Scholarship Policy Fall 2026 Scholarship Policy Fee Waiver Concession Discount Indus University ${normalizedQuery}`;
  }

  if (intentInfo.intent === 'admission_application') {
    return `Apply for Admission Online Inquiry Form Campus Visit Admission Form FAQ Indus University ${normalizedQuery}`;
  }

  if (intentInfo.intent === 'catalog') {
    return isUrduScript
      ? `Programmes Offered: Undergraduate, Post-Graduate, Transnational, and Professional degree programs at Indus University ${normalizedQuery}`
      : 'Programmes Offered: Undergraduate, Post-Graduate, Transnational, and Professional degree programs at Indus University';
  }

  if (intentInfo.intent === 'fee') {
    const program = resolveProgram(normalizedQuery);
    if (isUrduScript) {
      if (/رجسٹریشن|ادائیگی|چارجز/.test(normalizedQuery)) {
        return `Fee Structure Semester Registration Fee Other Payables Miscellaneous Rate Indus University`;
      }
      const progName = program ? program.canonical : normalizedQuery.replace(/[\u0600-\u06FF]+/g, ' ').replace(/\s+/g, ' ').trim();
      return `Fee Structure & Scholarship Policy Fall 2026 What is the fee of ${progName || normalizedQuery}? Indus University`;
    }
    // If asking about registration or other payables specifically
    if (/\b(?:registration|payable|other\s+charges?|degree\s+fee|verification)\b/i.test(normalizedQuery)) {
      return `Fee Structure Semester Registration Fee Other Payables Miscellaneous Rate Degree Fee Indus University ${normalizedQuery}`;
    }
    // If asking about 140 credit hours specifically and no degree was mentioned
    if (/\b140\s*(?:credits?|cr)/i.test(normalizedQuery) && !/bs\s*(?:se|cs|software|computer)/i.test(normalizedQuery)) {
      return `Fee Structure & Scholarship Policy Fall 2026 Bachelor of Science Computer Science BSCS Software Engineering BSSE 140 Required Cr Hr ${normalizedQuery} Indus University`;
    }
    // If asking about a specific program in the registry
    if (program) {
      return `Fee Structure & Scholarship Policy Fall 2026 Programmes Per Cr. Hrs Required Cr Hr ${program.canonical} ${normalizedQuery} Indus University`;
    }
    // If asking about credit hours or total fee calculation
    if (/\b(?:credit|credits|cr\s*hr|total|overall|poori|tamam)\b/i.test(normalizedQuery)) {
      return `Fee Structure & Scholarship Policy Fall 2026 Programmes Per Cr. Hrs Required Cr Hr ${normalizedQuery} Indus University`;
    }
    return `Fee Structure & Scholarship Policy Fall 2026 ${normalizedQuery} Indus University`;
  }

  if (intentInfo.intent === 'location') {
    if (isUrduScript) {
      return `Campuses Main Gulshan and Education City Karachi Campus Address Location ST-2D Block-17 Indus University ${normalizedQuery}`;
    }
    if (/\bcampuses\b/i.test(normalizedQuery) || /\bmultiple\b/i.test(normalizedQuery) || /kaha\s+kaha/i.test(normalizedQuery)) {
      return `Campuses Main Gulshan and Education City Karachi Indus University ${normalizedQuery}`;
    }
  }

  if (intentInfo.intent === 'eligibility' && isUrduScript) {
    return `Admission Eligibility Criteria Requirements Indus University ${normalizedQuery}`;
  }

  if (intentInfo.intent === 'contact' && (!hasInstitutionalAnchor && specificEntityTokens.length === 0 || isUrduScript)) {
    return `Contact us telephone phone number email address Indus University ${normalizedQuery}`;
  }

  if (intentInfo.intent === 'leadership' && isUrduScript) {
    return `Leadership Chancellor Vice Chancellor Indus University ${normalizedQuery}`;
  }

  if (isUrduScript) {
    if (/پروگرام|ڈگری|کورس|سافٹ\s*ویئر|کمپیوٹر|انجینئرنگ|بی\s*ایس/.test(normalizedQuery)) {
      return `Programmes Offered Undergraduate Postgraduate Degree Programs Indus University ${normalizedQuery}`;
    }
    return `${normalizedQuery} Indus University`;
  }

  const referencesUniversityCampus = /\b(?:campus|campuses|this\s+university|our\s+university)\b/i.test(normalizedQuery);
  const onlyKnownInstitutionalEntities =
    specificEntityTokens.length > 0 &&
    specificEntityTokens.every((tok) =>
      /^(?:facilit(?:y|ies)|infrastructur[e]?|laborator(?:y|ies)|labs?|librar(?:y|ies)|classrooms?|studios?|auditorium|gulshan|iqbal|education|city|gadap)$/i.test(tok)
    );
  if (!hasInstitutionalAnchor && (specificEntityTokens.length === 0 || (referencesUniversityCampus && onlyKnownInstitutionalEntities))) {
    return `${normalizedQuery} Indus University`;
  }

  return normalizedQuery;
}

export function extractSpecificEntityTokens(query) {
  if (!query || typeof query !== 'string') return [];
  const normalized = normalizeDegreeAliases(query);
  const raw = normalized
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/[\s-]+/)
    .filter((t) => t.length > 1 && !STOPWORDS.has(t));
  return raw.filter((t) => {
    const s = stemToken(t);
    return !INSTITUTIONAL_ANCHORS.has(s) && !GENERIC_ATTRIBUTES.has(s);
  });
}

export function evaluateEvidenceSufficiency(query, candidates) {
  if (!query || typeof query !== 'string') {
    return { isSufficient: false, reason: 'Invalid or empty query' };
  }
  if (!candidates || candidates.length === 0) {
    return { isSufficient: false, reason: 'No retrieved candidates' };
  }

  const normalized = normalizeDegreeAliases(query);
  const specificTokens = extractSpecificEntityTokens(normalized);
  if (specificTokens.length === 0) {
    return { isSufficient: true, reason: 'Supported by general institutional context' };
  }

  const candidateTexts = candidates
    .map((c) => ((c.title || '') + ' ' + (c.text || '')).toLowerCase())
    .join(' ');
  const docTokens = new Set(
    candidateTexts
      .replace(/(\d+)\s*%/g, '$1 percent')
      .replace(/%/g, ' percent ')
      .replace(/[^a-z0-9\s-]/g, ' ')
      .split(/[\s-]+/)
      .map(stemToken)
  );

  const matchedTokens = specificTokens.filter((t) => {
    const s = stemToken(t);
    if (docTokens.has(s)) return true;
    const syns = QUERY_SYNONYMS[t] || [];
    return syns.some((syn) => docTokens.has(stemToken(syn)));
  });
  const missingTokens = specificTokens.filter((t) => {
    const s = stemToken(t);
    if (docTokens.has(s)) return false;
    const syns = QUERY_SYNONYMS[t] || [];
    return !syns.some((syn) => docTokens.has(stemToken(syn)));
  });

  const matchRatio = matchedTokens.length / specificTokens.length;
  const isMissingCritical = missingTokens.length > 0 && (specificTokens.length <= 2 || matchRatio < 0.75);

  // Dedicated multi-program comparison check: ensure evidence covers all compared programs
  if (isComparisonQuery(query)) {
    const comparedPrograms = extractMultiplePrograms(query);
    if (comparedPrograms.length >= 2) {
      for (const prog of comparedPrograms) {
        const progCode = (prog.degreeCode || '').toLowerCase();
        const progTokens = prog.canonical.toLowerCase().split(/\s+/).map(stemToken);
        const hasEvidence = (progCode && docTokens.has(stemToken(progCode))) ||
          progTokens.some((t) => docTokens.has(t) && !INSTITUTIONAL_ANCHORS.has(t));
        if (!hasEvidence) {
          return {
            isSufficient: false,
            reason: `Official website index does not contain sufficient evidence for compared program: ${prog.canonical}`,
            details: {
              comparedPrograms: comparedPrograms.map((p) => p.canonical),
              missingProgram: prog.canonical,
            },
          };
        }
      }
    } else if (comparedPrograms.length === 1) {
      // Partial comparison: one registered Indus program vs an external/unregistered program or entity (e.g. BSCS vs MBBS)
      const prog = comparedPrograms[0];
      const progCode = (prog.degreeCode || '').toLowerCase();
      const progTokens = prog.canonical.toLowerCase().split(/\s+/).map(stemToken);
      const hasEvidence = (progCode && docTokens.has(stemToken(progCode))) ||
        progTokens.some((t) => docTokens.has(t) && !INSTITUTIONAL_ANCHORS.has(t));
      if (hasEvidence) {
        return {
          isSufficient: true,
          reason: `Partial comparison evidence confirmed: ${prog.canonical} verified; other comparison subject unverified in official index`,
          details: {
            isComparison: true,
            isPartialDegreeQuery: true,
            knownPrograms: [prog.canonical],
            specificTokens,
            matchedTokens,
            missingTokens,
            matchRatio,
          },
        };
      }
    }
  }

  // Dedicated Program Finder check: criteria or catalog evidence satisfies sufficiency
  if (isProgramFinderQuery(query)) {
    const hasCriteriaOrCatalogEvidence = candidates.some((c) =>
      (c.id && (c.id.includes('criteria') || c.id.includes('course') || c.id.includes('fee'))) ||
      (c.text && /eligib|criteria|intermediate|program|bachelor|pre-engineering|pre-medical/i.test(c.text))
    );
    if (hasCriteriaOrCatalogEvidence) {
      return {
        isSufficient: true,
        reason: 'Supported by official admission criteria and program catalog evidence',
      };
    }
  }

  // Dedicated Degree Offering check: verify queried degrees against canonical PROGRAM_REGISTRY
  const degreeCheck = verifyDegreeOffering(query);
  if (degreeCheck.isDegreeInquiry && degreeCheck.hasUnknownProgram && !degreeCheck.hasKnownProgram) {
    return {
      isSufficient: false,
      reason: `The degree program ${degreeCheck.unknownPrograms.join(', ')} is not listed in the official Indus University academic program registry.`,
      details: {
        isUnregisteredDegree: true,
        unregisteredPrograms: degreeCheck.unknownPrograms,
        specificTokens,
        matchedTokens,
        missingTokens,
        matchRatio,
      },
    };
  }

  if (degreeCheck.isDegreeInquiry && degreeCheck.hasUnknownProgram && degreeCheck.hasKnownProgram) {
    // Multi-degree query with both known and unknown degrees (e.g. BSCS + PhD in AI)
    for (const prog of degreeCheck.knownPrograms) {
      const progCode = (prog.degreeCode || '').toLowerCase();
      const progTokens = prog.canonical.toLowerCase().split(/\s+/).map(stemToken);
      const hasEvidence = (progCode && docTokens.has(stemToken(progCode))) ||
        progTokens.some((t) => docTokens.has(t) && !INSTITUTIONAL_ANCHORS.has(t));
      if (!hasEvidence) {
        return {
          isSufficient: false,
          reason: `Official website index does not contain sufficient evidence for: ${prog.canonical}`,
          details: {
            knownPrograms: degreeCheck.knownPrograms.map((p) => p.canonical),
            missingProgram: prog.canonical,
            unregisteredPrograms: degreeCheck.unknownPrograms,
          },
        };
      }
    }
    return {
      isSufficient: true,
      reason: `Partial degree evidence confirmed: ${degreeCheck.knownPrograms.map((p) => p.canonical).join(', ')} verified; ${degreeCheck.unknownPrograms.join(', ')} unverified in registry`,
      details: {
        isDegreeInquiry: true,
        isPartialDegreeQuery: true,
        knownPrograms: degreeCheck.knownPrograms.map((p) => p.canonical),
        unregisteredPrograms: degreeCheck.unknownPrograms,
        specificTokens,
        matchedTokens,
        missingTokens,
        matchRatio,
      },
    };
  }

  if (isMissingCritical) {
    return {
      isSufficient: false,
      reason: `Official website index does not contain evidence for specific entity/terms: ${missingTokens.join(', ')}`,
      details: {
        specificTokens,
        matchedTokens,
        missingTokens,
        matchRatio,
      },
    };
  }

  return {
    isSufficient: true,
    reason: `Specific entity evidence confirmed in retrieved context: ${matchedTokens.join(', ')}`,
    details: {
      specificTokens,
      matchedTokens,
      missingTokens,
      matchRatio,
    },
  };
}

export function tokenizeAndExpandQuery(text) {
  if (!text || typeof text !== 'string') return [];
  let cleanText = text;
  cleanText = cleanText
    .replace(/(\d+)\s*%/g, '$1 percent')
    .replace(/%/g, ' percent ')
    .replace(/\bkitn[iaey]\s+percent\b/gi, ' percentage rate ')
    .replace(/\bfee\s+maaf\b/gi, ' fee waiver concession ')
    .replace(/\bmaaf\b/gi, ' waiver concession ');

  if (/[\u0600-\u06FF]/.test(cleanText)) {
    cleanText = cleanText
      .replace(/ٹیوشن/g, ' tuition ')
      .replace(/فیس/g, ' fee ')
      .replace(/کریڈٹ/g, ' credit ')
      .replace(/گھنٹہ/g, ' hour ')
      .replace(/سمسٹر/g, ' semester ')
      .replace(/رجسٹریشن/g, ' registration ')
      .replace(/داخلہ|داخلے/g, ' admission ')
      .replace(/اہلیت|معیار/g, ' eligibility criteria ')
      .replace(/پروگرام|پروگرامز/g, ' program degree ')
      .replace(/کیمپس|کیمپسز/g, ' campus campuses ')
      .replace(/رابطہ/g, ' contact ')
      .replace(/فون|نمبر/g, ' phone number ')
      .replace(/ای\s*میل/g, ' email ');
  }

  const baseTokens = cleanText
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/[\s-]+/)
    .filter((t) => t.length > 1 && !STOPWORDS.has(t));

  const expanded = new Set();
  for (const t of baseTokens) {
    expanded.add(stemToken(t));
    const syns = QUERY_SYNONYMS[t];
    if (syns) {
      for (const s of syns) {
        expanded.add(stemToken(s));
      }
    }
  }
  return Array.from(expanded);
}

const FRAMING_MODIFIERS = new Set([
  'available', 'offer', 'offers', 'offered', 'offering', 'provide', 'provides', 'provided',
  'detail', 'details', 'info', 'information', 'complete', 'full', 'main', 'exact',
  'multiple', 'various', 'different',
].map(stemToken));

export function computeLexicalScore(chunkText, chunkTitle, queryTokens, rawQuery = '') {
  const cleanTitle = (chunkTitle || '').toLowerCase();
  const cleanBody = (chunkText || '').toLowerCase();
  const combined = cleanTitle + ' ' + cleanBody;

  const docTokens = combined
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/[\s-]+/)
    .filter((t) => t.length > 1 && !STOPWORDS.has(t))
    .map(stemToken);

  const tokenFreq = new Map();
  for (const t of docTokens) {
    tokenFreq.set(t, (tokenFreq.get(t) || 0) + 1);
  }

  let score = 0;
  for (const qt of queryTokens) {
    const count = tokenFreq.get(qt) || 0;
    if (count > 0) {
      const isAnchor = INSTITUTIONAL_ANCHORS.has(qt);
      const isFraming = FRAMING_MODIFIERS.has(qt);
      const isGenericAttr = GENERIC_ATTRIBUTES.has(qt);
      const weight = isAnchor ? 0.35 : (isFraming ? 0.45 : (isGenericAttr ? 1.5 : 2.25));
      score += weight * (1 + Math.log(count));
    }
  }

  // Dynamic multi-word phrase / n-gram match bonus from query
  if (rawQuery && typeof rawQuery === 'string') {
    let cleanQ = rawQuery;
    if (/[\u0600-\u06FF]/.test(cleanQ)) {
      cleanQ = cleanQ
        .replace(/ٹیوشن/g, ' tuition ')
        .replace(/فیس/g, ' fee ')
        .replace(/کریڈٹ/g, ' credit ')
        .replace(/گھنٹہ/g, ' hour ')
        .replace(/سمسٹر/g, ' semester ')
        .replace(/رجسٹریشن/g, ' registration ')
        .replace(/داخلہ|داخلے/g, ' admission ')
        .replace(/اہلیت|معیار/g, ' eligibility criteria ')
        .replace(/پروگرام|پروگرامز/g, ' program degree ')
        .replace(/کیمپس|کیمپسز/g, ' campus campuses ')
        .replace(/رابطہ/g, ' contact ')
        .replace(/فون|نمبر/g, ' phone number ')
        .replace(/ای\s*میل/g, ' email ');
    }
    const cleanWords = cleanQ.toLowerCase().replace(/[^a-z0-9\s-]/g, ' ');
    const qWords = cleanWords
      .split(/\s+/)
      .filter((w) => w.length > 2 && !STOPWORDS.has(w));
    for (let i = 0; i < qWords.length - 1; i++) {
      const w1 = stemToken(qWords[i]);
      const w2 = stemToken(qWords[i + 1]);
      if (INSTITUTIONAL_ANCHORS.has(w1) && INSTITUTIONAL_ANCHORS.has(w2)) {
        continue; // Skip ubiquitous phrases like "indus university"
      }
      const bigram = qWords[i] + ' ' + qWords[i + 1];
      if (combined.includes(bigram)) {
        score += 3.5;
      }
      if (cleanTitle.includes(bigram)) {
        score += 3.5;
      }
    }
  }

  // Exact number, email, or address pattern match bonuses
  if (/(\d{3}[-\s]?\d{3}[-\s]?\d{3,4})/.test(combined)) {
    if (
      queryTokens.includes(stemToken('phone')) ||
      queryTokens.includes(stemToken('number')) ||
      queryTokens.includes(stemToken('contact'))
    ) {
      score += 3.5;
    }
  }
  if (/@indus\.edu\.pk/.test(combined)) {
    if (
      queryTokens.includes(stemToken('email')) ||
      queryTokens.includes(stemToken('mail')) ||
      queryTokens.includes(stemToken('contact'))
    ) {
      score += 4.0;
    }
  }
  if (/st-2d|block[- ]?17|gulshan-e-iqbal/.test(combined)) {
    if (
      queryTokens.includes(stemToken('address')) ||
      queryTokens.includes(stemToken('location')) ||
      queryTokens.includes(stemToken('campus'))
    ) {
      score += 3.5;
    }
  }

  // Compound role disambiguation:
  // If query specifically asks about Vice Chancellor, reward chunks mentioning Vice Chancellor or VC email,
  // and penalize chunks that only discuss the Chancellor without any Vice Chancellor reference.
  const lowerQuery = (rawQuery || '').toLowerCase();
  if (lowerQuery.includes('vice')) {
    if (combined.includes('vice chancellor') || combined.includes('vice-chancellor') || combined.includes('vc@')) {
      score += 4.0;
    }
    if (!combined.includes('vice') && !combined.includes('vc')) {
      score -= 5.0;
    }
  }

  // Program catalog disambiguation:
  // If query asks for programs offered or academic programs, reward official catalog chunks
  if (lowerQuery.includes('program') || lowerQuery.includes('programme') || lowerQuery.includes('degree') || lowerQuery.includes('course')) {
    if (cleanTitle.includes('program programmes') || cleanTitle.includes('programmes offered') || combined.includes('programmes offered') || combined.includes('programs offered')) {
      score += 4.5;
    }
  }

  // Plural campus disambiguation:
  // If query asks for campuses (plural), reward chunks mentioning distinct campuses (e.g. Education City Gadap)
  if (/\bcampuses\b/i.test(lowerQuery) || (lowerQuery.includes('campus') && lowerQuery.includes('located'))) {
    if (cleanTitle.includes('education city') || combined.includes('education city')) {
      score += 4.5;
    }
  }

  // Scholarship and fee concession policy disambiguation:
  // If query asks for scholarships, waivers, discounts, or fee concessions, reward official scholarship policy chunks
  if (isScholarshipQuery(lowerQuery)) {
    if (
      combined.includes('scholarship') ||
      combined.includes('fee waiver') ||
      combined.includes('discount') ||
      combined.includes('concession') ||
      combined.includes('hafiz') ||
      combined.includes('sibling')
    ) {
      score += 6.0;
    }
  }

  // Fee schedule & tuition rate disambiguation:
  // If query asks for fee structure, tuition, dues, charges, or costs (and is not asking for scholarship policy),
  // reward official fee schedule table chunks containing monetary rates (PKR, Per Cr. Hrs, fee schedule),
  // and prioritize them over general scholarship policy text
  if (
    !isScholarshipQuery(lowerQuery) &&
    (isFeeQuery(lowerQuery) ||
      /\b(?:fees?|tuition|dues?|charges?|rate|rates|cost|costs|expenses?|kharch[aeiou]?)\b/i.test(lowerQuery) ||
      /\b(?:kitni|kitna|kitne)\s+(?:hogi|hoga|banegi|banega|hain|ha|charges?|fees?|kharcha)\b/i.test(lowerQuery))
  ) {
    if (
      combined.includes('pkr') ||
      combined.includes('per cr. hrs') ||
      combined.includes('cr hr') ||
      combined.includes('fee schedule') ||
      combined.includes('fee structure') ||
      combined.includes('registration fee per semester') ||
      combined.includes('other payables')
    ) {
      score += 6.0;
    }
    // Demote chunks that discuss credit hours or curriculum without containing any monetary fee/pkr/charges
    if (!combined.includes('pkr') && !combined.includes('fee') && !combined.includes('tuition') && !combined.includes('charges') && !combined.includes('payables')) {
      score -= 5.0;
    }
    if (combined.includes('scholarship policy') && !combined.includes('pkr') && !combined.includes('per cr. hrs')) {
      score -= 4.0;
    }
  }

  // Other university charges disambiguation:
  // If query asks for degree fee, registration fee, verification, or convocation
  if (/\b(?:degree\s+fee|registration\s+fee|verification|convocation|admission\s+fee)\b/i.test(lowerQuery)) {
    if (
      combined.includes('degree fee') ||
      combined.includes('semester registration') ||
      combined.includes('document verification') ||
      combined.includes('convocation')
    ) {
      score += 5.0;
    }
  }

  return Math.max(0, score);
}

/**
 * Main retrieval function.
 * Accepts a user query, generates local embedding, queries ChromaDB, and returns relevant chunks.
 *
 * @param {string} query - Non-empty question from user
 * @param {object} [options]
 * @param {number} [options.topK] - Max chunks to retrieve (default: 5)
 * @param {number} [options.threshold] - Minimum similarity threshold (default: config.vectorStore.similarityThreshold || 0.48)
 * @param {boolean} [options.filterByThreshold=true] - Whether to filter out chunks below threshold from results
 * @param {boolean} [options.hybrid=true] - Whether to enable hybrid lexical reranking within candidate pool
 * @param {VectorStore} [options.vectorStore] - Optional injected VectorStore instance
 * @param {Function} [options.embeddingFunction] - Optional injected embedding generator function
 * @param {string} [options.metric='l2'] - Distance metric space
 * @param {object} [options.where] - Optional Chroma filter metadata criteria
 * @returns {Promise<object>} Retrieval result with matched chunks, sources, and confidence
 */
export async function retrieveRelevantContext(query, options = {}) {
  // 1. Input Validation
  if (query === null || query === undefined || typeof query !== 'string') {
    throw new TypeError('Query must be a non-empty string');
  }

  const cleanedQuery = query.trim();
  if (cleanedQuery.length === 0) {
    throw new Error('Query cannot be empty or contain only whitespace');
  }

  // Compound Multi-Intent Query Decomposition & Balanced Per-Part Grounding:
  // When a visitor combines distinct questions (e.g. "Where is the campus located and what facilities are available?"),
  // retrieve and verify each sub-query independently so neither dense blending nor single-part gaps hide official facts.
  if (options.allowCompoundSplit !== false && !isComparisonQuery(cleanedQuery)) {
    const decomposition = decomposeCompoundQuery(cleanedQuery);
    if (decomposition.isCompound && decomposition.subQueries.length >= 2) {
      const topK = Math.max(1, Number(options.limit || options.topK || config.vectorStore.topK || 5));
      const subResults = await Promise.all(
        decomposition.subQueries.map((sub) =>
          retrieveRelevantContext(sub.query, {
            ...options,
            allowCompoundSplit: false,
            filterByThreshold: true,
          }).then((res) => ({ sub, res }))
        )
      );

      const supportedEntries = subResults.filter(
        ({ res }) => res && res.isSufficientEvidence && res.status === 'supported' && Array.isArray(res.results) && res.results.length > 0
      );
      const unsupportedEntries = subResults.filter(
        ({ res }) => !res || !res.isSufficientEvidence || res.status !== 'supported' || !Array.isArray(res.results) || res.results.length === 0
      );

      const maxSubSim = Math.max(0, ...subResults.map(({ res }) => Number(res?.topSimilarity) || 0));
      const threshold = typeof options.threshold === 'number' && Number.isFinite(options.threshold)
        ? options.threshold
        : typeof options.similarityThreshold === 'number' && Number.isFinite(options.similarityThreshold)
          ? options.similarityThreshold
          : Number(config.vectorStore.similarityThreshold) || 0.48;

      if (supportedEntries.length === 0) {
        return {
          query: cleanedQuery,
          status: 'insufficient_evidence',
          confidence: 'insufficient',
          isSufficientEvidence: false,
          topSimilarity: Number(maxSubSim.toFixed(4)),
          threshold,
          evidenceReason: unsupportedEntries.map(({ res }) => res?.evidenceReason).filter(Boolean).join(' | ') || 'No supporting evidence found for any part of the query.',
          evidenceDetails: {
            isCompoundQuery: true,
            subQueryCount: decomposition.subQueries.length,
            supportedSubQueries: [],
            unsupportedSubQueries: unsupportedEntries.map(({ sub, res }) => ({
              query: sub.query,
              category: sub.category,
              reason: res?.evidenceReason || 'Insufficient evidence',
            })),
          },
          totalRetrieved: subResults.reduce((sum, { res }) => sum + (res?.totalRetrieved || 0), 0),
          matchedCount: 0,
          results: [],
          candidates: [],
          sources: [],
        };
      }

      // Round-robin interleave chunks across all supported sub-queries so every supported part reaches the prompt
      const targetChunkLimit = Math.max(topK, supportedEntries.length * 3, 6);
      const mergedResults = [];
      const seenIds = new Set();
      const maxLen = Math.max(...supportedEntries.map(({ res }) => res.results.length));

      for (let round = 0; round < maxLen && mergedResults.length < targetChunkLimit; round += 1) {
        for (const { res } of supportedEntries) {
          if (mergedResults.length >= targetChunkLimit) break;
          const chunk = res.results[round];
          if (chunk && !seenIds.has(chunk.id)) {
            seenIds.add(chunk.id);
            mergedResults.push(chunk);
          }
        }
      }

      const isPartialCompound = unsupportedEntries.length > 0;
      const supportedSummary = supportedEntries.map(({ sub }) => sub.query).join('; ');
      const unsupportedSummary = unsupportedEntries.map(({ sub }) => sub.query).join('; ');

      return {
        query: cleanedQuery,
        status: 'supported',
        confidence: classifyConfidence(maxSubSim, threshold),
        isSufficientEvidence: true,
        topSimilarity: Number(maxSubSim.toFixed(4)),
        threshold,
        evidenceReason: isPartialCompound
          ? `Partial compound evidence confirmed for: ${supportedSummary}. Unverified: ${unsupportedSummary}`
          : `All parts of compound query confirmed in official website records (${supportedEntries.length}/${decomposition.subQueries.length} parts).`,
        evidenceDetails: {
          isCompoundQuery: true,
          isPartialCompoundQuery: isPartialCompound,
          subQueryCount: decomposition.subQueries.length,
          supportedSubQueries: supportedEntries.map(({ sub }) => ({ query: sub.query, category: sub.category })),
          unsupportedSubQueries: unsupportedEntries.map(({ sub, res }) => ({
            query: sub.query,
            category: sub.category,
            reason: res?.evidenceReason || 'No sufficient official evidence found',
          })),
        },
        totalRetrieved: subResults.reduce((sum, { res }) => sum + (res?.totalRetrieved || 0), 0),
        matchedCount: mergedResults.length,
        results: mergedResults,
        candidates: mergedResults,
        sources: extractSources(mergedResults),
      };
    }
  }

  // 2. Configuration & Parameter Resolution
  const topK = Math.max(1, Number(options.limit || options.topK || config.vectorStore.topK || 5));
  const threshold = typeof options.threshold === 'number' && Number.isFinite(options.threshold)
    ? options.threshold
    : typeof options.similarityThreshold === 'number' && Number.isFinite(options.similarityThreshold)
      ? options.similarityThreshold
      : Number(config.vectorStore.similarityThreshold) || 0.48;
  const filterByThreshold = options.filterByThreshold !== false;
  // 3. Normalization and Intent Detection
  const normalizedQuery = normalizeDegreeAliases(cleanedQuery);
  const intentInfo = detectQueryIntent(normalizedQuery);
  const matchedProgram = resolveProgram(normalizedQuery);
  const programContext = matchedProgram ? getStructuredProgramContext(matchedProgram.canonical) : null;
  const embeddingQuery = formulateEmbeddingQuery(normalizedQuery);

  const vectorStore = options.vectorStore || new VectorStore();
  const embedFn = options.embeddingFunction || generateEmbedding;
  const hasCorpusSupport = typeof vectorStore.getCollection === 'function';

  const isHybrid =
    options.hybrid === true ||
    intentInfo.intent === 'comparison' ||
    intentInfo.intent === 'program_finder' ||
    (options.hybrid !== false && hasCorpusSupport && (
      Boolean(matchedProgram) ||
      ['fee', 'eligibility', 'scholarship', 'admission_application'].includes(intentInfo.intent)
    ));
  const metric = options.metric || 'l2';

  let queryVector;
  try {
    queryVector = await embedFn(embeddingQuery);
  } catch (err) {
    throw new Error(`Failed to generate query embedding: ${err.message}`);
  }

  // 4. Assert ChromaDB connection and query candidate pool
  await vectorStore.assertConnection();
  const candidatePoolSize = isHybrid ? Math.max(topK * 16, 90) : topK;
  const denseMatches = await vectorStore.queryByVector(queryVector, candidatePoolSize, options.where);

  // 5. Unified Candidate Pooling (Dense Top-K + Collection-Wide Lexical Top-K)
  const queryTokens = tokenizeAndExpandQuery(normalizedQuery);
  const candidateMap = new Map();

  for (let idx = 0; idx < denseMatches.length; idx++) {
    const match = denseMatches[idx];
    const rawDistance = typeof match.distance === 'number' ? match.distance : 0;
    const similarity = Number(convertDistanceToSimilarity(rawDistance, metric).toFixed(4));
    const metadata = match.metadata || {};

    candidateMap.set(match.id, {
      id: match.id,
      text: match.document || '',
      sourceUrl: metadata.sourceUrl || '',
      title: metadata.title || '',
      chunkIndex: Number(metadata.chunkIndex ?? 0),
      docIndex: Number(metadata.docIndex ?? 0),
      crawledAt: metadata.crawledAt || '',
      contentHash: metadata.contentHash || '',
      distance: rawDistance,
      similarity,
      denseRank: idx + 1,
      lexScore: computeLexicalScore(match.document, metadata.title, queryTokens, normalizedQuery),
      metadata,
    });
  }

  // If hybrid is enabled and vectorStore provides getCollection, incorporate top lexical matches from corpus
  if (isHybrid && typeof vectorStore.getCollection === 'function') {
    try {
      const corpus = await corpusManager.getCorpus(vectorStore);
      if (Array.isArray(corpus) && corpus.length > 0) {
        const scoredCorpus = corpus.map((chunk) => ({
          ...chunk,
          lexScore: computeLexicalScore(chunk.document, chunk.metadata?.title, queryTokens, normalizedQuery),
        }));

        scoredCorpus.sort((a, b) => b.lexScore - a.lexScore);
        const topLexical = scoredCorpus.slice(0, 50);

        for (const chunk of topLexical) {
          if (chunk.lexScore <= 0) continue;
          if (!candidateMap.has(chunk.id)) {
            let dist = 1.0;
            let sim = 0.50;
            if (chunk.embedding && Array.isArray(chunk.embedding) && queryVector) {
              let dot = 0;
              for (let j = 0; j < 384; j++) {
                dot += queryVector[j] * chunk.embedding[j];
              }
              dist = Math.max(0, 2 - 2 * dot);
              sim = Number(convertDistanceToSimilarity(dist, metric).toFixed(4));
            }
            const metadata = chunk.metadata || {};
            candidateMap.set(chunk.id, {
              id: chunk.id,
              text: chunk.document || '',
              sourceUrl: metadata.sourceUrl || '',
              title: metadata.title || '',
              chunkIndex: Number(metadata.chunkIndex ?? 0),
              docIndex: Number(metadata.docIndex ?? 0),
              crawledAt: metadata.crawledAt || '',
              contentHash: metadata.contentHash || '',
              distance: dist,
              similarity: sim,
              denseRank: candidatePoolSize + 1,
              lexScore: chunk.lexScore,
              metadata,
            });
          }
        }

        const ensurePinnedChunks = (chunkIds, minLexForId = () => 6.0) => {
          for (const targetId of chunkIds) {
            const targetChunk = corpus.find((c) => c.id === targetId);
            if (!targetChunk) continue;
            const rawLex = computeLexicalScore(
              targetChunk.document,
              targetChunk.metadata?.title || '',
              queryTokens,
              normalizedQuery
            );
            const boostedLex = Math.max(rawLex, minLexForId(targetId));

            if (!candidateMap.has(targetId)) {
              let dist = 1.0;
              let sim = 0.50;
              if (targetChunk.embedding && Array.isArray(targetChunk.embedding) && queryVector) {
                let dot = 0;
                for (let j = 0; j < 384; j++) {
                  dot += queryVector[j] * targetChunk.embedding[j];
                }
                dist = Math.max(0, 2 - 2 * dot);
                sim = Number(convertDistanceToSimilarity(dist, metric).toFixed(4));
              }
              const metadata = targetChunk.metadata || {};
              candidateMap.set(targetChunk.id, {
                id: targetChunk.id,
                text: targetChunk.document || '',
                sourceUrl: metadata.sourceUrl || '',
                title: metadata.title || '',
                chunkIndex: Number(metadata.chunkIndex ?? 0),
                docIndex: Number(metadata.docIndex ?? 0),
                crawledAt: metadata.crawledAt || '',
                contentHash: metadata.contentHash || '',
                distance: dist,
                similarity: Math.max(sim, threshold),
                denseRank: candidatePoolSize + 1,
                lexScore: boostedLex,
                metadata,
                isGuaranteedEvidence: true,
              });
            } else {
              const existing = candidateMap.get(targetId);
              if (existing) {
                if (existing.similarity < threshold) {
                  existing.similarity = threshold;
                }
                existing.lexScore = Math.max(existing.lexScore || 0, boostedLex);
                existing.isGuaranteedEvidence = true;
              }
            }
          }
        };

        // Targeted University-Wide Program Fee Guarantee:
        if (intentInfo.intent === 'fee') {
          const resolvedProg = matchedProgram || resolveProgram(normalizedQuery);
          const specificFeeTokens = extractSpecificEntityTokens(normalizedQuery);
          if (resolvedProg || specificFeeTokens.length === 0) {
            const targetChunkIds = getFeeChunkIdsForProgram(resolvedProg);
            ensurePinnedChunks(targetChunkIds, (id) => (id === resolvedProg?.feeChunkId ? 35.0 : 18.0));
          }
        }

        // Targeted Admission Procedure & Criteria Evidence Guarantee:
        if (intentInfo.intent === 'admission_application') {
          const admissionChunkIds = ['faq-php-chunk-0', 'faq-php-chunk-1', 'admission-php-chunk-0'];
          if (matchedProgram?.criteriaChunkId) {
            admissionChunkIds.push(matchedProgram.criteriaChunkId);
          }
          ensurePinnedChunks(admissionChunkIds, (id) => {
            if (id === 'faq-php-chunk-0') return 26.0;
            if (id === matchedProgram?.criteriaChunkId) return 22.0;
            if (id === 'admission-php-chunk-0') return 20.0;
            if (id === 'faq-php-chunk-1') return 18.0;
            return 14.0;
          });
        }

        // Targeted Program Eligibility Criteria Guarantee:
        if (intentInfo.intent === 'eligibility' && matchedProgram?.criteriaChunkId) {
          ensurePinnedChunks([matchedProgram.criteriaChunkId], () => 24.0);
        }

        // Targeted Scholarship Policy Evidence Guarantee (only when no unverified foreign topic tokens)
        if (intentInfo.intent === 'scholarship') {
          const specificSchTokens = extractSpecificEntityTokens(normalizedQuery);
          const hasOnlyKnownOrProgramTokens = specificSchTokens.length === 0 || Boolean(matchedProgram);
          if (hasOnlyKnownOrProgramTokens) {
            ensurePinnedChunks(['fee-php-chunk-0', 'fee-php-chunk-3', 'fee-php-chunk-5'], (id) => (id === 'fee-php-chunk-0' ? 24.0 : 18.0));
          }
        }

        // Targeted Multi-Program Comparison Evidence Guarantee:
        // When comparison is queried, guarantee that mapped fee and criteria chunks
        // for all compared programs and fee-php-chunk-14 (Other Payables) enter candidateMap
        if (intentInfo.intent === 'comparison') {
          const comparedProgs = extractMultiplePrograms(normalizedQuery);
          const targetChunkIds = new Set(['fee-php-chunk-14']);
          for (const prog of comparedProgs) {
            if (prog.feeChunkId) targetChunkIds.add(prog.feeChunkId);
            if (prog.criteriaChunkId) targetChunkIds.add(prog.criteriaChunkId);
          }
          for (const targetId of targetChunkIds) {
            const rawLex = computeLexicalScore(
              corpus.find((c) => c.id === targetId)?.document || '',
              corpus.find((c) => c.id === targetId)?.metadata?.title || '',
              queryTokens,
              normalizedQuery
            );
            const boostedLex = Math.max(rawLex, 5.0);

            if (!candidateMap.has(targetId)) {
              const chunk = corpus.find((c) => c.id === targetId);
              if (chunk) {
                let dist = 1.0;
                let sim = 0.50;
                if (chunk.embedding && Array.isArray(chunk.embedding) && queryVector) {
                  let dot = 0;
                  for (let j = 0; j < 384; j++) {
                    dot += queryVector[j] * chunk.embedding[j];
                  }
                  dist = Math.max(0, 2 - 2 * dot);
                  sim = Number(convertDistanceToSimilarity(dist, metric).toFixed(4));
                }
                const metadata = chunk.metadata || {};
                candidateMap.set(chunk.id, {
                  id: chunk.id,
                  text: chunk.document || '',
                  sourceUrl: metadata.sourceUrl || '',
                  title: metadata.title || '',
                  chunkIndex: Number(metadata.chunkIndex ?? 0),
                  docIndex: Number(metadata.docIndex ?? 0),
                  crawledAt: metadata.crawledAt || '',
                  contentHash: metadata.contentHash || '',
                  distance: dist,
                  similarity: Math.max(sim, threshold),
                  denseRank: candidatePoolSize + 1,
                  lexScore: boostedLex,
                  metadata,
                  isGuaranteedEvidence: true,
                });
              }
            } else {
              const existing = candidateMap.get(targetId);
              if (existing) {
                if (existing.similarity < threshold) {
                  existing.similarity = threshold;
                }
                existing.lexScore = Math.max(existing.lexScore || 0, boostedLex);
                existing.isGuaranteedEvidence = true;
              }
            }
          }
        }

        // Targeted Program Finder Evidence Guarantee:
        // When program_finder is queried, guarantee that mapped criteria chunks
        // for matched programs enter candidateMap
        if (intentInfo.intent === 'program_finder') {
          const profile = extractStudentProfile(normalizedQuery);
          const matched = matchProgramsForStudent(profile);
          const candidateList = matched.eligible.concat(matched.conditionallyEligible, matched.exploratory);
          const targetChunkIds = getCriteriaChunkIdsForPrograms(candidateList);
          for (const targetId of targetChunkIds) {
            const rawLex = computeLexicalScore(
              corpus.find((c) => c.id === targetId)?.document || '',
              corpus.find((c) => c.id === targetId)?.metadata?.title || '',
              queryTokens,
              normalizedQuery
            );
            const boostedLex = Math.max(rawLex, 6.0);

            if (!candidateMap.has(targetId)) {
              const chunk = corpus.find((c) => c.id === targetId);
              if (chunk) {
                let dist = 1.0;
                let sim = 0.50;
                if (chunk.embedding && Array.isArray(chunk.embedding) && queryVector) {
                  let dot = 0;
                  for (let j = 0; j < 384; j++) {
                    dot += queryVector[j] * chunk.embedding[j];
                  }
                  dist = Math.max(0, 2 - 2 * dot);
                  sim = Number(convertDistanceToSimilarity(dist, metric).toFixed(4));
                }
                const metadata = chunk.metadata || {};
                candidateMap.set(chunk.id, {
                  id: chunk.id,
                  text: chunk.document || '',
                  sourceUrl: metadata.sourceUrl || '',
                  title: metadata.title || '',
                  chunkIndex: Number(metadata.chunkIndex ?? 0),
                  docIndex: Number(metadata.docIndex ?? 0),
                  crawledAt: metadata.crawledAt || '',
                  contentHash: metadata.contentHash || '',
                  distance: dist,
                  similarity: Math.max(sim, threshold),
                  denseRank: candidatePoolSize + 1,
                  lexScore: boostedLex,
                  metadata,
                  isGuaranteedEvidence: true,
                });
              }
            } else {
              const existing = candidateMap.get(targetId);
              if (existing) {
                if (existing.similarity < threshold) {
                  existing.similarity = threshold;
                }
                existing.lexScore = Math.max(existing.lexScore || 0, boostedLex);
                existing.isGuaranteedEvidence = true;
              }
            }
          }
        }

        // Targeted Program Duration Evidence Guarantee:
        // When duration, semesters, or years are queried, guarantee that course-php-chunk-1 and course-php-chunk-2 enter candidateMap
        if (/\b(?:duration|how\s+long|years|semesters?|kitne\s+saal|kitne\s+semester)\b/i.test(normalizedQuery)) {
          const durationChunkIds = ['course-php-chunk-1', 'course-php-chunk-2'];
          const degCodeLower = (matchedProgram?.degreeCode || '').toLowerCase();
          ensurePinnedChunks(durationChunkIds, (id) => {
            const c = corpus.find((item) => item.id === id);
            if (degCodeLower && c?.document?.toLowerCase().includes(degCodeLower)) {
              return 25.0;
            }
            return 8.0;
          });
        }
      }
    } catch (err) {
      console.error('[retrieveRelevantContext lexical/comparison error]:', err);
      // Fallback gracefully to dense matches
    }
  }

  const candidatePool = Array.from(candidateMap.values());

  // 6. Assess Relevance and Confidence via Dense Safety Gate
  const sortedBySim = [...candidatePool].sort((a, b) => b.similarity - a.similarity);
  const topSimilarity = sortedBySim.length > 0 ? sortedBySim[0].similarity : 0;
  const confidence = candidatePool.length === 0 ? 'insufficient' : classifyConfidence(topSimilarity, threshold);
  const passesDenseGate = confidence !== 'insufficient';

  if (!passesDenseGate) {
    const returnedResults = filterByThreshold ? [] : candidatePool.slice(0, topK);
    return {
      query: cleanedQuery,
      status: 'insufficient_evidence',
      confidence: 'insufficient',
      isSufficientEvidence: false,
      topSimilarity,
      threshold,
      evidenceReason: `Maximum dense similarity (${topSimilarity.toFixed(4)}) is below threshold (${threshold}).`,
      evidenceDetails: null,
      totalRetrieved: candidatePool.length,
      matchedCount: 0,
      results: returnedResults,
      candidates: candidatePool.slice(0, topK),
      sources: extractSources(returnedResults),
    };
  }

  // 7. General Evidence-Sufficiency Evaluation (Entity/Claim Grounding)
  // Must be grounded in qualified candidates that satisfy the minimum similarity threshold
  const qualifiedCandidates = candidatePool.filter((c) => c.similarity >= threshold);
  const evidenceCheck = evaluateEvidenceSufficiency(normalizedQuery, qualifiedCandidates);
  if (!evidenceCheck.isSufficient) {
    const returnedResults = filterByThreshold ? [] : candidatePool.slice(0, topK);
    return {
      query: cleanedQuery,
      status: 'insufficient_evidence',
      confidence: 'insufficient',
      isSufficientEvidence: false,
      topSimilarity,
      threshold,
      evidenceReason: evidenceCheck.reason,
      evidenceDetails: evidenceCheck.details || null,
      totalRetrieved: candidatePool.length,
      matchedCount: 0,
      results: returnedResults,
      candidates: candidatePool.slice(0, topK),
      sources: extractSources(candidatePool.slice(0, topK)),
    };
  }

  // 8. Hybrid RRF Reranking within Candidate Pool
  let finalCandidates = candidatePool;
  if (isHybrid && candidatePool.length > 1) {
    const sortedByDense = [...candidatePool].sort((a, b) => b.similarity - a.similarity);
    const denseRankMap = new Map();
    sortedByDense.forEach((c, idx) => denseRankMap.set(c.id, idx + 1));

    const sortedByLex = [...candidatePool].sort((a, b) => b.lexScore - a.lexScore);
    const lexRankMap = new Map();
    sortedByLex.forEach((c, idx) => lexRankMap.set(c.id, idx + 1));

    const kDense = 30;
    const kLex = 10;
    const wDense = 0.35;
    const wLex = 0.65;

    const fused = candidatePool.map((c) => {
      const denseRank = denseRankMap.get(c.id) || candidatePool.length;
      const lexRank = lexRankMap.get(c.id) || candidatePool.length;
      const rrfScore = Number(((wDense / (kDense + denseRank)) + (wLex / (kLex + lexRank))).toFixed(6));
      return {
        ...c,
        denseRank,
        lexicalRank: lexRank,
        rrfScore,
      };
    });

    fused.sort((a, b) => b.rrfScore - a.rrfScore);

    // Source diversity: prioritize qualified candidates (similarity >= threshold)
    // Multi-chunk documents (fee.php, course.php, criteria.php) allow up to 4 chunks; standard docs allow 2
    const qualified = fused.filter((c) => c.similarity >= threshold || c.isGuaranteedEvidence);
    const subThreshold = fused.filter((c) => c.similarity < threshold && !c.isGuaranteedEvidence);
    const orderedCandidates = [...qualified, ...subThreshold];

    const diversified = [];
    const urlCounts = new Map();
    const overflow = [];

    for (const c of orderedCandidates) {
      const url = c.sourceUrl;
      const count = urlCounts.get(url) || 0;
      const isMultiChunkDoc = /fee\.php|course\.php|criteria\.php|faq\.php/.test(url);
      const maxPerUrl = isMultiChunkDoc ? (intentInfo.intent === 'comparison' || intentInfo.intent === 'program_finder' ? 8 : 4) : 2;

      if (count < maxPerUrl) {
        urlCounts.set(url, count + 1);
        diversified.push(c);
      } else {
        overflow.push(c);
      }
    }
    finalCandidates = [...diversified, ...overflow];
  }

  const effectiveTopK = (intentInfo.intent === 'comparison' || intentInfo.intent === 'program_finder') ? Math.max(topK, 8) : topK;
  const filteredResults = finalCandidates.filter((c) => c.similarity >= threshold || c.isGuaranteedEvidence);
  const returnedResults = (filterByThreshold ? filteredResults : finalCandidates).slice(0, effectiveTopK);

  // Secondary verification: confirm that the top returned results actually contain the required entity evidence
  const returnedEvidenceCheck = evaluateEvidenceSufficiency(normalizedQuery, returnedResults);
  if (!returnedEvidenceCheck.isSufficient) {
    const emptyResults = filterByThreshold ? [] : returnedResults;
    return {
      query: cleanedQuery,
      status: 'insufficient_evidence',
      confidence: 'insufficient',
      isSufficientEvidence: false,
      topSimilarity,
      threshold,
      evidenceReason: returnedEvidenceCheck.reason,
      evidenceDetails: returnedEvidenceCheck.details || null,
      totalRetrieved: candidatePool.length,
      matchedCount: 0,
      results: emptyResults,
      candidates: finalCandidates.slice(0, effectiveTopK),
      sources: extractSources(emptyResults),
    };
  }

  const sources = extractSources(returnedResults);

  return {
    query: cleanedQuery,
    status: 'supported',
    confidence,
    isSufficientEvidence: true,
    topSimilarity,
    threshold,
    evidenceReason: returnedEvidenceCheck.reason || evidenceCheck.reason,
    evidenceDetails: returnedEvidenceCheck.details || evidenceCheck.details || null,
    programContext,
    totalRetrieved: candidatePool.length,
    matchedCount: filteredResults.length,
    results: returnedResults,
    candidates: finalCandidates.slice(0, topK),
    sources,
  };
}

// Default export alias
export default {
  retrieveRelevantContext,
  convertDistanceToSimilarity,
  classifyConfidence,
  extractSources,
  normalizeDegreeAliases,
  isProgramCatalogQuery,
  isFeeQuery,
  isScholarshipQuery,
  detectQueryIntent,
  formulateEmbeddingQuery,
  ACADEMIC_PROGRAMS,
  verifyDegreeOffering,
  CorpusManager,
  corpusManager,
  handleGreeting,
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
  generateGreetingAnswer,
  normalizeGreetingText,
  GREETING_PATTERNS,
  UNIVERSITY_INTENT_PATTERN,
  UNIVERSITY_SCOPE_GUARD_PATTERN,
  URDU_UNIVERSITY_INTENT_PATTERN,
  classifyTopicCategory,
  decomposeCompoundQuery,
};
