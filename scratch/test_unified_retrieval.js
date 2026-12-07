import { VectorStore } from '../src/vectorstore/index.js';
import { generateEmbedding } from '../src/embeddings/index.js';
import { convertDistanceToSimilarity } from '../src/retrieval/index.js';

// Canonical program expansions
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

const STOPWORDS = new Set([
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

function stemToken(word) {
  if (!word || word.length <= 3) return word || '';
  let w = word.toLowerCase();
  if (w === 'programme' || w === 'programmes' || w === 'programs' || w === 'program') {
    return 'program';
  }
  if (w.endsWith('ation')) return w.slice(0, -5) + 'at';
  if (w.endsWith('tional')) return w.slice(0, -6) + 'tion';
  if (w.endsWith('ing')) return w.slice(0, -3);
  if (w.endsWith('ed')) return w.slice(0, -2);
  if (w.endsWith('es')) return w.slice(0, -2);
  if (w.endsWith('s') && !w.endsWith('ss')) return w.slice(0, -1);
  if (w.endsWith('ment')) return w.slice(0, -4);
  return w;
}

function normalizeQuery(query) {
  if (!query || typeof query !== 'string') return query || '';
  let normalized = query;

  // 1. Program canonical expansion
  for (const prog of ACADEMIC_PROGRAMS) {
    if (prog.pattern.test(normalized)) {
      normalized = normalized.replace(prog.pattern, prog.canonical);
      prog.pattern.lastIndex = 0;
    }
  }

  // 2. Roman Urdu interrogatives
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
  // Fee intent takes precedence over general academic catalog if fee keywords are present
  if (/\b(?:fees?|tuition|dues?|charges?|cost|costs|rate|rates|per\s+cr(?:edit)?\s+hr|payables?)\b/i.test(lower)) {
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

function formulateEmbeddingQuery(normalizedQuery, intent) {
  const hasBrand = /\bindus\b|\biu\b/i.test(normalizedQuery);
  const brand = hasBrand ? '' : 'Indus University';

  switch (intent) {
    case 'fees':
      return `Fee Structure & Scholarship Policy Fall 2026 ${normalizedQuery} ${brand}`.trim();
    case 'eligibility':
      return `General Admissions Criteria & Eligibility Requirements ${normalizedQuery} ${brand}`.trim();
    case 'catalog':
      return `Programmes Offered: Undergraduate, Post-Graduate, Transnational, and Professional degree programs ${normalizedQuery} ${brand}`.trim();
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

function computeLexicalScore(chunkText, chunkTitle, queryTokens, rawQuery = '', intent = 'general') {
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
      const weight = isAnchor ? 0.35 : 1.5;
      score += weight * (1 + Math.log(count));
    }
  }

  // Exact phrase match from raw query
  if (rawQuery && typeof rawQuery === 'string') {
    const cleanQ = rawQuery.toLowerCase().replace(/[^a-z0-9\s-]/g, ' ');
    const qWords = cleanQ.split(/\s+/).filter((w) => w.length > 2 && !STOPWORDS.has(w));
    for (let i = 0; i < qWords.length - 1; i++) {
      const bigram = qWords[i] + ' ' + qWords[i + 1];
      if (combined.includes(bigram)) {
        score += 3.5;
      }
      if (cleanTitle.includes(bigram)) {
        score += 3.5;
      }
    }
  }

  // Intent-based lexical disambiguation
  if (intent === 'fees') {
    if (combined.includes('pkr') || combined.includes('per cr. hrs') || combined.includes('cr hr')) {
      score += 5.0; // monetary table chunk bonus
    }
    if (combined.includes('degree fee') && rawQuery.toLowerCase().includes('degree')) {
      score += 8.0; // exact payable match
    }
    if (combined.includes('scholarship policy') && !combined.includes('pkr') && !combined.includes('per cr. hrs')) {
      score -= 3.0; // non-monetary policy penalty
    }
  } else if (intent === 'leadership') {
    if (rawQuery.toLowerCase().includes('vice') || rawQuery.toLowerCase().includes('vc')) {
      if (combined.includes('vice chancellor') || combined.includes('vice-chancellor') || combined.includes('vc@')) {
        score += 4.0;
      }
      if (!combined.includes('vice') && !combined.includes('vc')) {
        score -= 5.0;
      }
    } else if (rawQuery.toLowerCase().includes('chancellor') && !rawQuery.toLowerCase().includes('vice')) {
      if (combined.includes('khalid amin') || combined.includes('chancellor & chairman')) {
        score += 5.0;
      }
    }
  } else if (intent === 'location') {
    if (combined.includes('education city') && (rawQuery.toLowerCase().includes('campuses') || rawQuery.toLowerCase().includes('multiple'))) {
      score += 5.0;
    }
    if (combined.includes('st-2d') || combined.includes('gulshan-e-iqbal')) {
      score += 3.0;
    }
  }

  return Math.max(0, score);
}

// In-Memory Corpus Manager
class CorpusManager {
  constructor() {
    this.chunks = [];
    this.initialized = false;
  }

  async initialize(vectorStore) {
    if (this.initialized) return;
    const col = await vectorStore.getCollection();
    const all = await col.get({
      include: ['documents', 'metadatas', 'embeddings'],
    });
    this.chunks = all.ids.map((id, idx) => ({
      id,
      document: all.documents[idx] || '',
      metadata: all.metadatas[idx] || {},
      sourceUrl: all.metadatas[idx]?.sourceUrl || '',
      title: all.metadatas[idx]?.title || '',
      embedding: all.embeddings[idx] || null,
    }));
    this.initialized = true;
    console.log(`CorpusManager initialized with ${this.chunks.length} chunks.`);
  }

  getLexicalCandidates(queryTokens, rawQuery, intent, limit = 40) {
    const scored = this.chunks.map((c) => ({
      ...c,
      lexScore: computeLexicalScore(c.document, c.title, queryTokens, rawQuery, intent),
    }));
    scored.sort((a, b) => b.lexScore - a.lexScore);
    return scored.slice(0, limit);
  }
}

const corpusManager = new CorpusManager();

async function hybridRetrieve(query) {
  const vectorStore = new VectorStore();
  await corpusManager.initialize(vectorStore);

  const normalized = normalizeQuery(query);
  const intent = detectQueryIntent(query);
  const embeddingQuery = formulateEmbeddingQuery(normalized, intent);

  const queryVector = await generateEmbedding(embeddingQuery);

  // 1. Dense Candidates from Chroma (top 40)
  const col = await vectorStore.getCollection();
  const denseRes = await col.query({
    queryEmbeddings: [queryVector],
    nResults: 40,
    include: ['documents', 'metadatas', 'distances'],
  });

  const candidateMap = new Map();

  denseRes.ids[0].forEach((id, idx) => {
    const dist = denseRes.distances[0][idx];
    const sim = Number(convertDistanceToSimilarity(dist, 'l2').toFixed(4));
    candidateMap.set(id, {
      id,
      text: denseRes.documents[0][idx],
      metadata: denseRes.metadatas[0][idx],
      sourceUrl: denseRes.metadatas[0][idx]?.sourceUrl || '',
      title: denseRes.metadatas[0][idx]?.title || '',
      similarity: sim,
      denseRank: idx + 1,
    });
  });

  // 2. Lexical Candidates from In-Memory Corpus (top 40)
  const baseTokens = normalized
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/[\s-]+/)
    .filter((t) => t.length > 1 && !STOPWORDS.has(t))
    .map(stemToken);

  const lexCandidates = corpusManager.getLexicalCandidates(baseTokens, normalized, intent, 40);

  lexCandidates.forEach((lexChunk, lexIdx) => {
    if (!candidateMap.has(lexChunk.id)) {
      // Compute exact similarity with queryVector
      let dot = 0;
      if (lexChunk.embedding) {
        for (let j = 0; j < 384; j++) {
          dot += queryVector[j] * lexChunk.embedding[j];
        }
      }
      const dist = Math.max(0, 2 - 2 * dot);
      const sim = Number(convertDistanceToSimilarity(dist, 'l2').toFixed(4));
      candidateMap.set(lexChunk.id, {
        id: lexChunk.id,
        text: lexChunk.document,
        metadata: lexChunk.metadata,
        sourceUrl: lexChunk.sourceUrl,
        title: lexChunk.title,
        similarity: sim,
        denseRank: 40 + lexIdx + 1, // virtual dense rank beyond chroma top 40
      });
    }
  });

  const candidates = Array.from(candidateMap.values());

  // 3. Dense Gate (0.48)
  const topSimilarity = Math.max(...candidates.map((c) => c.similarity), 0);
  if (topSimilarity < 0.48) {
    return { status: 'insufficient_evidence', topSimilarity, results: [] };
  }

  // 4. Lexical Scoring & RRF Ranking across all candidates in pool
  const scoredCandidates = candidates.map((c) => ({
    ...c,
    lexScore: computeLexicalScore(c.text, c.title, baseTokens, normalized, intent),
  }));

  const sortedByLex = [...scoredCandidates].sort((a, b) => b.lexScore - a.lexScore);
  const lexRankMap = new Map();
  sortedByLex.forEach((c, idx) => {
    lexRankMap.set(c.id, idx + 1);
  });

  const kDense = 30;
  const kLex = 10;
  const wDense = 0.35;
  const wLex = 0.65;

  const fused = scoredCandidates.map((c) => {
    const lexRank = lexRankMap.get(c.id) || candidates.length;
    const rrfScore = Number(((wDense / (kDense + c.denseRank)) + (wLex / (kLex + lexRank))).toFixed(6));
    return {
      ...c,
      lexicalRank: lexRank,
      rrfScore,
    };
  });

  fused.sort((a, b) => b.rrfScore - a.rrfScore);

  // 5. Source Diversity (threshold-enforced)
  const threshold = 0.48;
  const qualified = fused.filter((c) => c.similarity >= threshold);
  const diversified = [];
  const urlCounts = new Map();

  for (const c of qualified) {
    const url = c.sourceUrl;
    const count = urlCounts.get(url) || 0;
    const maxPerUrl = url.includes('fee.php') || url.includes('course.php') || url.includes('criteria.php') ? 4 : 3;
    if (count < maxPerUrl) {
      urlCounts.set(url, count + 1);
      diversified.push(c);
    }
  }

  const results = diversified.slice(0, 5);

  return {
    status: 'supported',
    topSimilarity,
    results,
  };
}

async function runTest() {
  const queries = [
    'what is fees of dpt',
    'tuition fee of DPT',
    'How much does Software Engineering cost?',
    'what is the degree fee at Indus University',
    'Does Indus University have multiple campuses?',
    'Indus university kahan located hai?',
    'what is fees of bs cs',
    'what is fees of bs se',
    'What is the eligibility for BS Computer Science?',
    'Who is the Vice Chancellor of Indus University?',
    'what is the fee of MBBS in Indus University?' // negative query
  ];

  for (const q of queries) {
    console.log('\n======================================================');
    console.log('Query:', q);
    const res = await hybridRetrieve(q);
    console.log('Status:', res.status, '| TopSim:', res.topSimilarity);
    if (res.results.length > 0) {
      res.results.forEach((c, idx) => {
        console.log(`  [#${idx + 1}] ${c.id.padEnd(25)} | Sim: ${c.similarity.toFixed(4)} | Lex: ${c.lexScore.toFixed(1)} | RRF: ${c.rrfScore.toFixed(6)} | URL: ${c.sourceUrl}`);
      });
    } else {
      console.log('  [EMPTY RESULTS - Safely Abstained]');
    }
  }
}

runTest().catch(console.error);
