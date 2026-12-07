import { VectorStore } from '../src/vectorstore/index.js';
import { generateEmbedding } from '../src/embeddings/index.js';
import { config } from '../src/config/index.js';
import { convertDistanceToSimilarity, classifyConfidence, extractSources } from '../src/retrieval/index.js';

// --- PROPOSED ENHANCEMENTS ---

export function stemToken(word) {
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

const STOPWORDS = new Set([
  'a', 'about', 'an', 'are', 'as', 'at', 'be', 'by', 'for', 'from', 'how', 'in',
  'is', 'it', 'of', 'on', 'or', 'that', 'the', 'this', 'to', 'was', 'what',
  'when', 'where', 'which', 'who', 'will', 'with', 'can', 'you', 'provide', 'do', 'does',
  'did', 'have', 'has', 'had', 'i', 'me', 'my', 'we', 'our', 'your', 'please',
  'tell', 'give', 'any', 'some', 'there', 'their', 'much', 'many', 'get', 'show',
  'explain', 'and', 'not', 'current',
  // Fix A: Conversational intent words and query framing verbs
  'want', 'wants', 'take', 'taking', 'apply', 'applying', 'need', 'needs',
  'join', 'joining', 'like', 'know', 'find', 'check', 'list', 'lists', 'interested'
]);

export const INSTITUTIONAL_ANCHORS = new Set([
  'indus', 'iu', 'university', 'institutes', 'institute', 'institution', 'institutions',
  'college', 'colleges', 'school', 'schools', 'campus', 'campuses', 'department', 'departments',
  'faculty', 'faculties', 'academic', 'academics', 'student', 'students', 'study', 'studies',
  'session', 'semester', 'batch', 'official', 'website', 'karachi', 'pakistan',
  'portal', 'online', 'apply', 'application', 'information', 'info', 'detail', 'details',
  'admissions', 'admission', 'enroll', 'enrollment', 'enrolling', 'international', 'branch',
  'current', 'present', 'name', 'named', 'latest', 'new', 'fall', 'spring', 'summer', 'regular',
].map(stemToken));

export const GENERIC_ATTRIBUTES = new Set([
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
  // Fix C: Include offer / available in generic attributes
  'offer', 'offers', 'offered', 'offering', 'available'
].map(stemToken));

export const QUERY_SYNONYMS = {
  address: ['location', 'place', 'venue', 'campus', 'street'],
  location: ['address', 'place', 'venue', 'campus', 'site'],
  phone: ['contact', 'telephone', 'number', 'tel', 'call', 'uan'],
  contact: ['phone', 'telephone', 'reach', 'email', 'call'],
  email: ['mail', 'contact'],
  fee: ['tuition', 'dues', 'charges', 'rates'],
  tuition: ['fee', 'dues', 'charges'],
  chancellor: ['rector', 'patron'],
  vc: ['vice', 'chancellor'],
  admissions: ['enrolling', 'enrollment', 'intake', 'entry'],
  eligibility: ['criteria', 'requirement', 'requirements', 'qualification'],
  // Fix A: Degree aliases
  se: ['bsse', 'software', 'engineering'],
  bsse: ['software', 'engineering', 'bsse'],
  cs: ['bscs', 'computer', 'science'],
  bscs: ['computer', 'science', 'bscs'],
  it: ['bsit', 'information', 'technology'],
  bsit: ['information', 'technology', 'bsit'],
  // Fix C: Program catalog synonyms
  program: ['programs', 'programme', 'programmes', 'degree', 'degrees', 'course', 'courses', 'qualification', 'qualifications'],
  programs: ['program', 'programme', 'programmes', 'degree', 'degrees', 'course', 'courses', 'qualification', 'qualifications'],
  programme: ['program', 'programs', 'programmes', 'degree', 'degrees', 'course', 'courses'],
  programmes: ['program', 'programs', 'programme', 'degree', 'degrees', 'course', 'courses'],
  degree: ['program', 'programs', 'programme', 'programmes', 'degrees', 'course', 'courses'],
  degrees: ['program', 'programs', 'programme', 'programmes', 'degree', 'course', 'courses'],
  offered: ['offer', 'offers', 'offering', 'available', 'provides', 'provided'],
  offer: ['offered', 'offers', 'offering', 'available'],
};

export function normalizeDegreeAliases(query) {
  if (!query || typeof query !== 'string') return query || '';
  return query
    .replace(/\b(?:bs[\s_-]?se|b\.s\.?[\s_-]?s\.?e\.?)\b/gi, 'BS Software Engineering BSSE')
    .replace(/\b(?:bs[\s_-]?cs|b\.s\.?[\s_-]?c\.?s\.?)\b/gi, 'BS Computer Science BSCS')
    .replace(/\b(?:bs[\s_-]?it|b\.s\.?[\s_-]?i\.?t\.?)\b/gi, 'BS Information Technology BSIT');
}

export function isProgramCatalogQuery(query) {
  if (!query || typeof query !== 'string') return false;
  const q = query.toLowerCase();
  const hasProgramTerm = /\b(?:programs?|programmes?|degrees?|courses?|undergraduate|postgraduate|academics?)\b/i.test(q);
  const hasCatalogIntent = /\b(?:offered?|available|list|all|what|provide|options?|catalog|catalogue)\b/i.test(q);
  const hasSpecificMajor = /\b(?:software engineering|bsse|computer science|bscs|electrical|mechanical|civil|dpt|psychology|bba|mba|accounting|fashion)\b/i.test(q);
  return hasProgramTerm && hasCatalogIntent && !hasSpecificMajor;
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

  const specificTokens = extractSpecificEntityTokens(query);
  if (specificTokens.length === 0) {
    return { isSufficient: true, reason: 'Supported by general institutional context' };
  }

  const candidateTexts = candidates
    .map((c) => ((c.title || '') + ' ' + (c.text || '')).toLowerCase())
    .join(' ');
  const docTokens = new Set(
    candidateTexts.replace(/[^a-z0-9\s-]/g, ' ').split(/[\s-]+/).map(stemToken)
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
  const baseTokens = text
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
      const weight = isAnchor ? 0.35 : 1.5;
      score += weight * (1 + Math.log(count));
    }
  }

  if (rawQuery && typeof rawQuery === 'string') {
    const cleanQ = rawQuery.toLowerCase().replace(/[^a-z0-9\s-]/g, ' ');
    const qWords = cleanQ
      .split(/\s+/)
      .filter((w) => w.length > 2 && !STOPWORDS.has(w));
    for (let i = 0; i < qWords.length - 1; i++) {
      const w1 = stemToken(qWords[i]);
      const w2 = stemToken(qWords[i + 1]);
      if (INSTITUTIONAL_ANCHORS.has(w1) && INSTITUTIONAL_ANCHORS.has(w2)) {
        continue;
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

  // Program catalog disambiguation:
  // If query asks for programs offered or academic programs, reward official catalog chunks
  const lowerQuery = (rawQuery || '').toLowerCase();
  if (lowerQuery.includes('program') || lowerQuery.includes('programme') || lowerQuery.includes('degree') || lowerQuery.includes('course')) {
    if (cleanTitle.includes('program programmes') || cleanTitle.includes('programmes offered') || combined.includes('programmes offered') || combined.includes('programs offered')) {
      score += 4.5;
    }
  }

  return Math.max(0, score);
}

export async function testRetrieve(query, options = {}) {
  const cleanedQuery = query.trim();
  const normalizedQuery = normalizeDegreeAliases(cleanedQuery);
  const isCatalog = isProgramCatalogQuery(cleanedQuery);

  const topK = Math.max(1, Number(options.limit || options.topK || 5));
  const threshold = 0.48;
  const isHybrid = options.hybrid !== false;
  const metric = 'l2';

  const vectorStore = new VectorStore();
  await vectorStore.assertConnection();

  let embeddingQuery = normalizedQuery;
  const hasInstitutionalAnchor = /\bindus\b|\biu\b/i.test(normalizedQuery);
  const specificEntityTokens = extractSpecificEntityTokens(normalizedQuery);

  if (isCatalog) {
    embeddingQuery = 'Programmes Offered: Undergraduate, Post-Graduate, Transnational, and Professional degree programs at Indus University';
  } else if (!hasInstitutionalAnchor && specificEntityTokens.length === 0) {
    embeddingQuery = `${normalizedQuery} Indus University`;
  }

  const queryVector = await generateEmbedding(embeddingQuery);
  const candidatePoolSize = isHybrid ? Math.max(topK * 12, 60) : topK;

  let rawMatches = await vectorStore.queryByVector(queryVector, candidatePoolSize, options.where);

  // If broad catalog query, ensure course.php chunks are included in candidates
  if (isCatalog) {
    const col = await vectorStore.getCollection();
    const courseRes = await col.get({
      where: { sourceUrl: 'https://www.indus.edu.pk/course.php' },
      include: ['documents', 'metadatas', 'embeddings']
    });
    const existingIds = new Set(rawMatches.map(m => m.id));
    courseRes.ids.forEach((id, idx) => {
      if (!existingIds.has(id)) {
        const cEmb = courseRes.embeddings[idx];
        let dot = 0;
        for (let j = 0; j < 384; j++) dot += queryVector[j] * cEmb[j];
        // Squared L2 distance for unit vectors: dist = 2 - 2*dot
        const dist = Math.max(0, 2 - 2 * dot);
        rawMatches.push({
          id,
          document: courseRes.documents[idx],
          metadata: courseRes.metadatas[idx],
          distance: dist
        });
      }
    });
  }

  const candidates = rawMatches.map((match, idx) => {
    const rawDistance = typeof match.distance === 'number' ? match.distance : 0;
    const similarity = Number(convertDistanceToSimilarity(rawDistance, metric).toFixed(4));
    const metadata = match.metadata || {};

    return {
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
      metadata,
    };
  });

  const topSimilarity = candidates.length > 0 ? candidates[0].similarity : 0;
  const confidence = candidates.length === 0 ? 'insufficient' : classifyConfidence(topSimilarity, threshold);
  const passesDenseGate = confidence !== 'insufficient';

  if (!passesDenseGate) {
    return {
      query: cleanedQuery,
      status: 'insufficient_evidence',
      confidence: 'insufficient',
      isSufficientEvidence: false,
      topSimilarity,
      threshold,
      evidenceReason: `Maximum dense similarity (${topSimilarity.toFixed(4)}) is below threshold (${threshold}).`,
      results: [],
      candidates: candidates.slice(0, topK),
      sources: [],
    };
  }

  const evidenceCheck = evaluateEvidenceSufficiency(normalizedQuery, candidates);
  if (!evidenceCheck.isSufficient) {
    return {
      query: cleanedQuery,
      status: 'insufficient_evidence',
      confidence: 'insufficient',
      isSufficientEvidence: false,
      topSimilarity,
      threshold,
      evidenceReason: evidenceCheck.reason,
      evidenceDetails: evidenceCheck.details || null,
      results: [],
      candidates: candidates.slice(0, topK),
      sources: extractSources(candidates.slice(0, topK)),
    };
  }

  let finalCandidates = candidates;
  if (isHybrid && candidates.length > 1) {
    const queryTokens = tokenizeAndExpandQuery(normalizedQuery);
    const scored = candidates.map((c) => ({
      ...c,
      lexScore: computeLexicalScore(c.text, c.title, queryTokens, normalizedQuery),
    }));

    const sortedByLex = [...scored].sort((a, b) => b.lexScore - a.lexScore);
    const lexRankMap = new Map();
    sortedByLex.forEach((c, idx) => {
      lexRankMap.set(c.id, idx + 1);
    });

    const kDense = 30;
    const kLex = 10;
    const wDense = 0.35;
    const wLex = 0.65;
    const fused = scored.map((c) => {
      const lexRank = lexRankMap.get(c.id) || candidatePoolSize;
      const rrfScore = Number(((wDense / (kDense + c.denseRank)) + (wLex / (kLex + lexRank))).toFixed(6));
      return {
        ...c,
        lexicalRank: lexRank,
        rrfScore,
      };
    });

    fused.sort((a, b) => b.rrfScore - a.rrfScore);

    const qualified = fused.filter((c) => c.similarity >= threshold);
    const subThreshold = fused.filter((c) => c.similarity < threshold);
    const orderedCandidates = [...qualified, ...subThreshold];

    const diversified = [];
    const urlCounts = new Map();
    const overflow = [];

    for (const c of orderedCandidates) {
      const url = c.sourceUrl;
      const count = urlCounts.get(url) || 0;
      const maxPerUrl = isCatalog && url.includes('course.php') ? 4 : 2;
      if (count < maxPerUrl) {
        urlCounts.set(url, count + 1);
        diversified.push(c);
      } else {
        overflow.push(c);
      }
    }
    finalCandidates = [...diversified, ...overflow];
  }

  const filteredResults = finalCandidates.filter((c) => c.similarity >= threshold);
  const returnedResults = filteredResults.slice(0, topK);
  const sources = extractSources(returnedResults);

  return {
    query: cleanedQuery,
    status: 'supported',
    confidence,
    isSufficientEvidence: true,
    topSimilarity,
    threshold,
    evidenceReason: evidenceCheck.reason,
    results: returnedResults,
    candidates: finalCandidates.slice(0, topK),
    sources,
  };
}

async function runSimulation() {
  const testQueries = [
    'i want to take admission in bs se',
    'BS Software Engineering admission requirements',
    'BSSE eligibility criteria',
    'minimum marks required for BSSE',
    'program offered in indus',
    'programmes offered at Indus University',
    'who is the head of computing department',
    'Does Indus University have a campus in London?',
    'Who is the current Vice Chancellor of Indus University?',
    'Where is Indus University located?'
  ];

  console.log('=== SIMULATING PROPOSED RETRIEVAL FIXES ===\n');
  for (const q of testQueries) {
    const res = await testRetrieve(q, { topK: 5 });
    console.log(`QUERY: "${q}"`);
    console.log(`  Status: ${res.status} | Confidence: ${res.confidence} | IsSufficient: ${res.isSufficientEvidence}`);
    console.log(`  TopSim: ${res.topSimilarity} | Results: ${res.results.length} | Sources: ${res.sources.length}`);
    if (res.results.length > 0) {
      console.log('  Top results:');
      res.results.slice(0, 3).forEach((r, i) => {
        console.log(`    #${i+1} [Sim: ${r.similarity}] ${r.title} (${r.sourceUrl})`);
      });
    } else {
      console.log(`  Reason: ${res.evidenceReason}`);
    }
    console.log('');
  }
}

runSimulation().catch(console.error);
