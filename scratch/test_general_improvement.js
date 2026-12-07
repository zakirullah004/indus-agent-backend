import { VectorStore } from '../src/vectorstore/index.js';
import { generateEmbedding } from '../src/embeddings/index.js';
import { convertDistanceToSimilarity } from '../src/retrieval/index.js';

// General academic entity definitions for Indus University
const ACADEMIC_PROGRAMS = [
  {
    canonical: 'Bachelor of Science Software Engineering (BSSE)',
    acronym: 'BSSE',
    pattern: /\b(?:(?:bs|b\.s\.?|bachelor(?:\s+of\s+science)?[\s_-]*)?(?:software\s+engineering|se)|bsse)\b/gi,
  },
  {
    canonical: 'Bachelor of Science Computer Science (BSCS)',
    acronym: 'BSCS',
    pattern: /\b(?:(?:bs|b\.s\.?|bachelor(?:\s+of\s+science)?[\s_-]*)?(?:computer\s+science|cs)|bscs)\b/gi,
  },
  {
    canonical: 'Bachelor of Science Information Technology (BSIT)',
    acronym: 'BSIT',
    pattern: /\b(?:(?:bs|b\.s\.?|bachelor(?:\s+of\s+science)?[\s_-]*)?(?:information\s+technology|it)|bsit)\b/gi,
  },
  {
    canonical: 'Doctor of Physical Therapy (DPT)',
    acronym: 'DPT',
    pattern: /\b(?:dpt|doctor\s+of\s+physical\s+therapy|physical\s+therapy)\b/gi,
  },
  {
    canonical: 'Bachelor of Business Administration (BBA)',
    acronym: 'BBA',
    pattern: /\b(?:bba|bachelor\s+of\s+business\s+administration|business\s+administration)\b/gi,
  },
  {
    canonical: 'Master of Business Administration (MBA)',
    acronym: 'MBA',
    pattern: /\b(?:mba|master\s+of\s+business\s+administration)\b/gi,
  },
  {
    canonical: 'MS Computer Science (MSCS)',
    acronym: 'MSCS',
    pattern: /\b(?:mscs|ms\s+computer\s+science|master\s+of\s+science\s+in\s+computer\s+science)\b/gi,
  },
  {
    canonical: 'Bachelor of Fashion Design (BFD)',
    acronym: 'BFD',
    pattern: /\b(?:bfd|fashion\s+design|bachelor\s+of\s+fashion\s+design)\b/gi,
  },
  {
    canonical: 'Bachelor of Textile Design (BTD)',
    acronym: 'BTD',
    pattern: /\b(?:btd|textile\s+design|bachelor\s+of\s+textile\s+design)\b/gi,
  },
  {
    canonical: 'Bachelor of Interior Design (BID)',
    acronym: 'BID',
    pattern: /\b(?:bid|interior\s+design|bachelor\s+of\s+interior\s+design)\b/gi,
  },
  {
    canonical: 'B.E.Tech Civil',
    acronym: 'B.E.Tech Civil',
    pattern: /\b(?:b\.?e\.?tech\s+civil|civil\s+engineering\s+technology|civil\s+technology)\b/gi,
  },
  {
    canonical: 'B.E.Tech Mechanical',
    acronym: 'B.E.Tech Mechanical',
    pattern: /\b(?:b\.?e\.?tech\s+mechanical|mechanical\s+engineering\s+technology|mechanical\s+technology)\b/gi,
  },
  {
    canonical: 'B.E.Tech Electrical',
    acronym: 'B.E.Tech Electrical',
    pattern: /\b(?:b\.?e\.?tech\s+electrical|electrical\s+engineering\s+technology|electrical\s+technology)\b/gi,
  },
  {
    canonical: 'B.E.Tech Electronics',
    acronym: 'B.E.Tech Electronics',
    pattern: /\b(?:b\.?e\.?tech\s+electronics|electronics\s+engineering\s+technology|electronics\s+technology)\b/gi,
  },
  {
    canonical: 'BS Psychology',
    acronym: 'BS Psychology',
    pattern: /\b(?:bs\s+psychology|psychology)\b/gi,
  },
  {
    canonical: 'BS Medical Technology',
    acronym: 'BS Medical Technology',
    pattern: /\b(?:bs\s+medical\s+technology|medical\s+technology)\b/gi,
  },
];

// Conversational and Roman Urdu stop words
const EXPANDED_STOPWORDS = new Set([
  'a', 'about', 'an', 'are', 'as', 'at', 'be', 'by', 'for', 'from', 'how', 'in',
  'is', 'it', 'of', 'on', 'or', 'that', 'the', 'this', 'to', 'was', 'what',
  'when', 'where', 'which', 'who', 'will', 'with', 'can', 'you', 'provide', 'do', 'does',
  'did', 'have', 'has', 'had', 'i', 'me', 'my', 'we', 'our', 'your', 'please',
  'tell', 'give', 'any', 'some', 'there', 'their', 'much', 'many', 'get', 'show',
  'explain', 'and', 'not', 'current',
  // Conversational verbs and modifiers
  'want', 'wants', 'take', 'taking', 'apply', 'applying', 'need', 'needs',
  'join', 'joining', 'like', 'know', 'find', 'check', 'list', 'lists', 'interested',
  'cost', 'costs', 'multiple', 'various', 'different', 'all',
  // Roman Urdu question & grammatical words
  'ma', 'me', 'mein', 'kahan', 'kahanpe', 'kidhar', 'kab', 'kaise', 'kitna', 'kitne', 'kitni',
  'konse', 'kaunse', 'konsa', 'kaunsa', 'kon', 'kaun', 'kyun',
  'hotein', 'hote', 'hota', 'hoti', 'ha', 'hai', 'hain',
  'ka', 'ke', 'ki', 'ko', 'se', 'par', 'pe',
  'kya', 'kia',
  'batao', 'bataen', 'batayein', 'bata',
  'chahiye', 'chahye',
  'hoga', 'hogi', 'honge', 'karo', 'karein', 'karna',
]);

const INSTITUTIONAL_ANCHORS = new Set([
  'indus', 'iu', 'university', 'institutes', 'institute', 'institution', 'institutions',
  'college', 'colleges', 'school', 'schools', 'campus', 'campuses', 'department', 'departments',
  'faculty', 'faculties', 'academic', 'academics', 'student', 'students', 'study', 'studies',
  'session', 'semester', 'batch', 'official', 'website', 'karachi', 'pakistan',
  'portal', 'online', 'apply', 'application', 'information', 'info', 'detail', 'details',
  'admissions', 'admission', 'enroll', 'enrollment', 'enrolling', 'international', 'branch',
  'current', 'present', 'name', 'named', 'latest', 'new', 'fall', 'spring', 'summer', 'regular',
]);

const GENERIC_ATTRIBUTES = new Set([
  'address', 'location', 'locate', 'located', 'place', 'venue', 'street', 'road', 'block',
  'complete', 'full', 'main', 'exact', 'detailed',
  'phone', 'telephone', 'contact', 'contacts', 'number', 'numbers', 'tel', 'call',
  'uan', 'mobile', 'cell', 'helpline', 'email', 'emails', 'mail', 'mails', 'reach',
  'timing', 'timings', 'hour', 'hours', 'time', 'times', 'schedule', 'office', 'offices',
  'fee', 'fees', 'tuition', 'dues', 'charge', 'charges', 'rate', 'rates', 'cost', 'costs',
  'structure', 'structures', 'scholarship', 'scholarships', 'financial', 'aid', 'merit',
  'grading', 'grade', 'grades', 'scale', 'gpa', 'cgpa', 'marks', 'percentage',
  'examination', 'examinations', 'exam', 'exams', 'test', 'tests',
  'criteria', 'eligibility', 'eligible', 'requirement', 'requirements', 'qualify',
  'qualification', 'qualifications', 'condition', 'conditions', 'rule', 'rules',
  'policy', 'policies', 'syllabus', 'curriculum', 'course', 'courses', 'subject', 'subjects',
  'chancellor', 'vice', 'vc', 'rector', 'president', 'head', 'director', 'dean',
  'program', 'programs', 'programme', 'programmes', 'degree', 'degrees',
  'undergraduate', 'graduate', 'postgraduate', 'bs', 'ms', 'phd', 'bba', 'mba',
  'offer', 'offers', 'offered', 'offering', 'available', 'multiple', 'campuses',
]);

function normalizeQueryGeneral(query) {
  if (!query || typeof query !== 'string') return query || '';
  let normalized = query;

  // 1. Program canonical expansion
  for (const prog of ACADEMIC_PROGRAMS) {
    if (prog.pattern.test(normalized)) {
      normalized = normalized.replace(prog.pattern, prog.canonical);
      // reset regex lastIndex
      prog.pattern.lastIndex = 0;
    }
  }

  // 2. Common Roman Urdu intent normalizations
  normalized = normalized
    .replace(/\b(?:ki\s+fees?\s+kitni\s+hai|fees?\s+kitni\s+hogi|kitna\s+kharcha\s+hai)\b/gi, 'tuition fee structure')
    .replace(/\b(?:ka\s+criteria\s+kya\s+hai|eligibility\s+kya\s+hai|criteria\s+kya\s+hai)\b/gi, 'admission eligibility criteria')
    .replace(/\b(?:programs?\s+konse\s+offered\s+hotein\s+ha|konse\s+programs?\s+ha(?:in)?)\b/gi, 'programmes offered undergraduate postgraduate')
    .replace(/\b(?:kahan\s+located\s+hai|kahan\s+hai|location\s+kya\s+hai)\b/gi, 'campus location address')
    .replace(/\b(?:kaise\s+contact\s+karein|phone\s+number\s+kya\s+hai)\b/gi, 'contact telephone number email')
    .replace(/\b(?:vc\s+kaun\s+hai|vice\s+chancellor\s+ka\s+naam\s+kya\s+hai)\b/gi, 'vice chancellor name');

  return normalized.trim();
}

function detectQueryIntent(q) {
  const lower = q.toLowerCase();
  if (/\b(?:fees?|tuition|dues?|charges?|cost|rate|per\s+cr(?:edit)?\s+hr|payables?)\b/i.test(lower)) {
    return 'fees';
  }
  if (/\b(?:eligibility|criteria|requirements?|minimum\s+marks|percentage|intermediate|pre-engineering)\b/i.test(lower)) {
    return 'eligibility';
  }
  if (/\b(?:programs?|programmes?|degrees?|courses?|undergraduate|postgraduate)\b/i.test(lower) && /\b(?:offered?|available|list|what|all)\b/i.test(lower)) {
    return 'catalog';
  }
  if (/\b(?:campuses?|locations?|address|where\s+is|situated)\b/i.test(lower)) {
    return 'location';
  }
  if (/\b(?:vice\s+chancellor|vc|chancellor)\b/i.test(lower)) {
    return 'leadership';
  }
  if (/\b(?:contact|phone|telephone|email|helpline|call)\b/i.test(lower)) {
    return 'contact';
  }
  return 'general';
}

function formulateEmbeddingQueryGeneral(normalizedQuery, intent) {
  const hasBrand = /\bindus\b|\biu\b/i.test(normalizedQuery);
  const brand = hasBrand ? '' : 'Indus University';

  switch (intent) {
    case 'fees':
      return `Fee Structure & Tuition Fees ${normalizedQuery} ${brand}`.trim();
    case 'eligibility':
      return `General Admissions Criteria & Eligibility Requirements ${normalizedQuery} ${brand}`.trim();
    case 'catalog':
      return `Programmes Offered: Undergraduate, Post-Graduate, and Professional degrees ${normalizedQuery} ${brand}`.trim();
    case 'location':
      return `Campus Location Address & Campuses ${normalizedQuery} ${brand}`.trim();
    case 'leadership':
      return `University Administration & Leadership ${normalizedQuery} ${brand}`.trim();
    case 'contact':
      return `Contact Information, Phone & Email ${normalizedQuery} ${brand}`.trim();
    default:
      return `${normalizedQuery} ${brand}`.trim();
  }
}

async function testQueries() {
  const testList = [
    'what is fees of dpt',
    'tuition fee of DPT',
    'How much does Software Engineering cost?',
    'what is the degree fee at Indus University',
    'Does Indus University have multiple campuses?',
    'Indus university kahan located hai?'
  ];

  const store = new VectorStore();
  const col = await store.getCollection();
  const allDocs = await col.get({
    include: ['documents', 'metadatas', 'embeddings']
  });

  console.log(`Corpus loaded with ${allDocs.ids.length} chunks.\n`);

  for (const q of testList) {
    console.log('='.repeat(70));
    console.log('TEST QUERY:', q);
    const norm = normalizeQueryGeneral(q);
    const intent = detectQueryIntent(q);
    const embQuery = formulateEmbeddingQueryGeneral(norm, intent);
    console.log('Normalized:', norm);
    console.log('Intent:', intent);
    console.log('Embedding Query:', embQuery);

    const qVector = await generateEmbedding(embQuery);

    // Compute dense similarity for all 623 chunks
    const candidates = [];
    for (let i = 0; i < allDocs.ids.length; i++) {
      const emb = allDocs.embeddings[i];
      let dot = 0;
      for (let j = 0; j < 384; j++) {
        dot += qVector[j] * emb[j];
      }
      const dist = Math.max(0, 2 - 2 * dot);
      const sim = Number(convertDistanceToSimilarity(dist, 'l2').toFixed(4));
      candidates.push({
        id: allDocs.ids[i],
        text: allDocs.documents[i],
        metadata: allDocs.metadatas[i],
        sourceUrl: allDocs.metadatas[i].sourceUrl,
        similarity: sim,
      });
    }

    candidates.sort((a, b) => b.similarity - a.similarity);

    console.log('Top 5 Dense Matches:');
    candidates.slice(0, 5).forEach((c, idx) => {
      console.log(`  [#${idx + 1}] ${c.id.padEnd(25)} | Sim: ${c.similarity.toFixed(4)} | URL: ${c.sourceUrl}`);
    });

    const c12 = candidates.find(c => c.id === 'fee-php-chunk-12');
    const c14 = candidates.find(c => c.id === 'fee-php-chunk-14');
    const ec = candidates.find(c => c.id === 'educationcity-php-chunk-0');
    const contact = candidates.find(c => c.id === 'contact-php-chunk-0');

    if (c12) console.log(`  --> fee-php-chunk-12: Sim ${c12.similarity.toFixed(4)} (Rank ${candidates.indexOf(c12) + 1})`);
    if (c14) console.log(`  --> fee-php-chunk-14: Sim ${c14.similarity.toFixed(4)} (Rank ${candidates.indexOf(c14) + 1})`);
    if (ec) console.log(`  --> educationcity-php-chunk-0: Sim ${ec.similarity.toFixed(4)} (Rank ${candidates.indexOf(ec) + 1})`);
    if (contact) console.log(`  --> contact-php-chunk-0: Sim ${contact.similarity.toFixed(4)} (Rank ${candidates.indexOf(contact) + 1})`);
  }
}

testQueries().catch(console.error);
