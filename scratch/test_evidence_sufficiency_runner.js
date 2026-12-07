import { retrieveRelevantContext, stemToken } from 'file:///d:/UNIVERSITY%20WORK/Fyp%20work/basic%20trail%20working/indusWEBAgent/src/retrieval/index.js';

const STOPWORDS = new Set([
  'a', 'about', 'an', 'are', 'as', 'at', 'be', 'by', 'for', 'from', 'how', 'in',
  'is', 'it', 'of', 'on', 'or', 'that', 'the', 'this', 'to', 'was', 'what',
  'when', 'where', 'which', 'who', 'will', 'with', 'can', 'you', 'provide', 'do', 'does',
  'did', 'have', 'has', 'had', 'i', 'me', 'my', 'we', 'our', 'your', 'please',
  'tell', 'give', 'any', 'some', 'there', 'their', 'much', 'many', 'get', 'show',
  'explain', 'and'
]);

const COMMON_TERMS = new Set([
  'indus', 'iu', 'university', 'institutes', 'institute', 'institution', 'institutions',
  'college', 'colleges', 'school', 'schools', 'campus', 'campuses', 'department', 'departments',
  'faculty', 'faculties', 'academic', 'academics', 'student', 'students', 'study', 'studies',
  'session', 'semester', 'batch', 'official', 'website', 'karachi', 'pakistan',
  'portal', 'online', 'apply', 'application', 'information', 'info', 'detail', 'details',
  'admissions', 'admission', 'enroll', 'enrollment', 'enrolling', 'international', 'branch',
  'address', 'location', 'locate', 'located', 'place', 'venue', 'street', 'road', 'block',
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
  'current', 'present', 'name', 'named', 'latest', 'new', 'fall', 'spring', 'summer'
].map(stemToken));

function extractSpecificEntityTokens(query) {
  const raw = query.toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/[\s-]+/)
    .filter(t => t.length > 1 && !STOPWORDS.has(t));
  return raw.filter(t => !COMMON_TERMS.has(stemToken(t)));
}

async function runTest() {
  const queries = [
    'Where is Indus University located?',
    'What is the university contact number?',
    'What is the admissions email address?',
    'Who is the current Vice Chancellor of Indus University?',
    'What are the eligibility criteria for BS Software Engineering at Indus University?',
    'What is the fee structure?',
    'What is the examination grading scale?',
    'How can I apply for the Elon Musk Mars Exploration Scholarship at Indus University?',
    'What are the office hours of the Indus University international branch campus in London, UK?',
    'Where is the Olympic-size indoor swimming pool and ice skating rink located on campus?',
    'Can you provide the syllabus and admission requirements for the PhD in Quantum Computing program?',
    'What is the address of Indus University?',
    'How can I contact admissions?'
  ];

  for (const q of queries) {
    const specific = extractSpecificEntityTokens(q);
    const res = await retrieveRelevantContext(q, { hybrid: true, filterByThreshold: false });
    
    // Check candidate chunks text
    const candidateTexts = res.candidates.map(c => ((c.title || '') + ' ' + (c.text || '')).toLowerCase()).join(' ');
    const candidateDocTokens = new Set(
      candidateTexts.replace(/[^a-z0-9\s-]/g, ' ').split(/[\s-]+/).map(stemToken)
    );

    const matched = specific.filter(t => candidateDocTokens.has(stemToken(t)));
    const missing = specific.filter(t => !candidateDocTokens.has(stemToken(t)));

    let isSufficient = res.topSimilarity >= 0.48;
    let reason = 'Supported by evidence';

    if (res.topSimilarity < 0.48) {
      isSufficient = false;
      reason = `Dense similarity below 0.48 threshold (${res.topSimilarity})`;
    } else if (specific.length > 0) {
      // If specific entities/locations/programs are specified in the query,
      // they must be reliably grounded in the retrieved chunks.
      const matchRatio = matched.length / specific.length;
      const isMissingCritical = missing.length > 0 && (specific.length <= 2 || matchRatio < 0.75);
      if (isMissingCritical) {
        isSufficient = false;
        reason = `Missing evidence for specific entity/claim: ${missing.join(', ')} (matched ${matched.length}/${specific.length})`;
      }
    }

    console.log('----------------------------------------------------');
    console.log(`Query: "${q}"`);
    console.log(`  TopSim: ${res.topSimilarity} | Specific Tokens: ${JSON.stringify(specific)}`);
    console.log(`  Matched: ${JSON.stringify(matched)} | Missing: ${JSON.stringify(missing)}`);
    console.log(`  Verdict: ${isSufficient ? 'SUPPORTED' : 'INSUFFICIENT_EVIDENCE'}`);
    console.log(`  Reason: ${reason}`);
  }
}

runTest().catch(console.error);
