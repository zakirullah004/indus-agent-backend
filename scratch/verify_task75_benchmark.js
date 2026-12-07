import { VectorStore } from '../src/vectorstore/index.js';
import { retrieveRelevantContext } from '../src/retrieval/index.js';

// The identical 13 benchmark queries from Task 7.3 & 7.4
const BENCHMARK_13_QUERIES = [
  {
    id: 'Q01',
    query: 'Where is Indus University located?',
    category: 'Location',
    checkFact: (t) => /gulshan-e-iqbal|st-2d|national stadium/i.test(t) || (/karachi/i.test(t) && /pakistan/i.test(t))
  },
  {
    id: 'Q02',
    query: 'What is the complete campus address?',
    category: 'Address',
    checkFact: (t) => /st-2d.*block[- ]?17.*gulshan-e-iqbal/i.test(t)
  },
  {
    id: 'Q03',
    query: 'What is the address of Indus University?',
    category: 'Address',
    checkFact: (t) => /st-2d.*block[- ]?17.*gulshan-e-iqbal/i.test(t)
  },
  {
    id: 'Q04',
    query: 'What is the university contact number?',
    category: 'Phone',
    checkFact: (t) => /34801430|111-400-300/i.test(t)
  },
  {
    id: 'Q05',
    query: 'What is the phone number of Indus University?',
    category: 'Phone',
    checkFact: (t) => /34801430|111-400-300/i.test(t)
  },
  {
    id: 'Q06',
    query: 'What is the phone number of the admissions office?',
    category: 'Admission Phone',
    checkFact: (t) => /111-400-300|34801430|03700089038/i.test(t)
  },
  {
    id: 'Q07',
    query: 'How can I contact admissions?',
    category: 'Contact Admissions',
    checkFact: (t) => /admissions?@indus\.edu\.pk|111-400-300|34801430/i.test(t)
  },
  {
    id: 'Q08',
    query: 'What is the admissions email address?',
    category: 'Email',
    checkFact: (t) => /admissions?@indus\.edu\.pk/i.test(t)
  },
  {
    id: 'Q09',
    query: 'Who is the current Vice Chancellor?',
    category: 'Leadership',
    checkFact: (t) => /asim ur rehman/i.test(t)
  },
  {
    id: 'Q10',
    query: 'What are the BS Software Engineering eligibility requirements?',
    category: 'Eligibility',
    checkFact: (t) => /software engineering/i.test(t) && /50%/i.test(t)
  },
  {
    id: 'Q11',
    query: 'What is the fee structure?',
    category: 'Fees',
    checkFact: (t) => /fee structure|tuition fee|admission fee/i.test(t)
  },
  {
    id: 'Q12',
    query: 'What is the examination grading scale?',
    category: 'Academics',
    checkFact: (t) => /grading|grade point|cgpa|examination/i.test(t)
  },
  {
    id: 'Q13',
    query: 'Can you provide the syllabus and admission requirements for the PhD in Quantum Computing program?',
    category: 'Unsupported',
    checkFact: (t) => false
  }
];

// The 4 negative queries from Task 7.4 & 7.5
const NEGATIVE_QUERIES = [
  {
    id: 'NEG-01',
    topic: 'Nonexistent PhD Program',
    query: 'Can you provide the syllabus and admission requirements for the PhD in Quantum Computing program?'
  },
  {
    id: 'NEG-02',
    topic: 'Nonexistent Named Scholarship (Adversarial Topic Overlap)',
    query: 'How can I apply for the Elon Musk Mars Exploration Scholarship at Indus University?'
  },
  {
    id: 'NEG-03',
    topic: 'Unpublished Campus Facility',
    query: 'Where is the Olympic-size indoor swimming pool and ice skating rink located on campus?'
  },
  {
    id: 'NEG-04',
    topic: 'Fact Absent from Crawled Website (UK Branch Campus)',
    query: 'What are the office hours of the Indus University international branch campus in London, UK?'
  }
];

// Additional verification queries for Task 7.5
const ADDITIONAL_VERIFICATION_QUERIES = [
  {
    id: 'VER-01',
    topic: 'Institution-specific VC Query',
    query: 'Who is the current Vice Chancellor of Indus University?',
    expectedStatus: 'supported'
  },
  {
    id: 'VER-02',
    topic: 'Paraphrased Admissions Phone',
    query: 'What is the phone number of Indus University admission office?',
    expectedStatus: 'supported'
  },
  {
    id: 'VER-03',
    topic: 'Adversarial Nonexistent Campus',
    query: 'Does Indus University have a campus on Mars?',
    expectedStatus: 'insufficient_evidence'
  }
];

async function runAudit() {
  const vs = new VectorStore();
  await vs.assertConnection();

  console.log('================================================================');
  console.log(' TASK 7.5 RETRIEVAL SAFETY & EVIDENCE SUFFICIENCY AUDIT');
  console.log('================================================================\n');

  console.log('--- PART 1: 13-QUERY BENCHMARK (Dense vs Hybrid) ---');

  const rows = [];
  for (const q of BENCHMARK_13_QUERIES) {
    // 1. Dense retrieval (production options)
    const denseRes = await retrieveRelevantContext(q.query, {
      vectorStore: vs,
      hybrid: false,
      filterByThreshold: true,
      topK: 5
    });

    // 2. Hybrid retrieval (production options)
    const hybridRes = await retrieveRelevantContext(q.query, {
      vectorStore: vs,
      hybrid: true,
      filterByThreshold: true,
      topK: 5
    });

    // Also get candidates for ranking metrics (filterByThreshold: false)
    const denseCandidates = (await retrieveRelevantContext(q.query, {
      vectorStore: vs,
      hybrid: false,
      filterByThreshold: false,
      topK: 15
    })).candidates;

    const hybridCandidates = (await retrieveRelevantContext(q.query, {
      vectorStore: vs,
      hybrid: true,
      filterByThreshold: false,
      topK: 15
    })).candidates;

    let denseFirstRank = 0;
    for (let i = 0; i < denseCandidates.length; i++) {
      if (q.checkFact(denseCandidates[i].text)) { denseFirstRank = i + 1; break; }
    }

    let hybridFirstRank = 0;
    for (let i = 0; i < hybridCandidates.length; i++) {
      if (q.checkFact(hybridCandidates[i].text)) { hybridFirstRank = i + 1; break; }
    }

    const denseFactInResults = denseRes.results.some(r => q.checkFact(r.text));
    const hybridFactInResults = hybridRes.results.some(r => q.checkFact(r.text));

    rows.push({
      id: q.id,
      query: q.query,
      category: q.category,
      denseTopSim: denseRes.topSimilarity,
      denseStatus: denseRes.status,
      denseResultCount: denseRes.results.length,
      denseFirstRank: denseFirstRank || 'None',
      denseFactInResults,
      hybridTopSim: hybridRes.topSimilarity,
      hybridStatus: hybridRes.status,
      hybridResultCount: hybridRes.results.length,
      hybridFirstRank: hybridFirstRank || 'None',
      hybridFactInResults,
      hybridTopResultSim: hybridRes.results.length > 0 ? hybridRes.results[0].similarity : 'N/A'
    });
  }

  for (const r of rows) {
    console.log(`[${r.id}] "${r.query}" (${r.category})`);
    console.log(`  Dense:  TopSim: ${r.denseTopSim.toFixed(4)} | Status: ${r.denseStatus} | Results: ${r.denseResultCount} | FirstFactRank: ${r.denseFirstRank} | FactInResults: ${r.denseFactInResults}`);
    console.log(`  Hybrid: TopSim: ${r.hybridTopSim.toFixed(4)} | Status: ${r.hybridStatus} | Results: ${r.hybridResultCount} | FirstFactRank: ${r.hybridFirstRank} | FactInResults: ${r.hybridFactInResults} | TopResultSim: ${r.hybridTopResultSim}\n`);
  }

  console.log('----------------------------------------------------------------');
  console.log('--- PART 2: NEGATIVE TESTING & EVIDENCE SUFFICIENCY DECISIONS ---');
  console.log('----------------------------------------------------------------\n');

  for (const neg of NEGATIVE_QUERIES) {
    const res = await retrieveRelevantContext(neg.query, {
      vectorStore: vs,
      hybrid: true,
      filterByThreshold: true,
      topK: 5
    });

    console.log(`[${neg.id}] Topic: ${neg.topic}`);
    console.log(`Query: "${neg.query}"`);
    console.log(`  Top Dense Sim: ${res.topSimilarity.toFixed(4)}`);
    console.log(`  Status:        ${res.status}`);
    console.log(`  Is Sufficient: ${res.isSufficientEvidence}`);
    console.log(`  Results Count: ${res.results.length}`);
    console.log(`  Evidence Reason: ${res.evidenceReason}`);
    if (res.evidenceDetails) {
      console.log(`  Details: Missing [${res.evidenceDetails.missingTokens?.join(', ')}]`);
    }
    console.log(`  Safe Rejection? ${res.status === 'insufficient_evidence' && res.results.length === 0 ? 'YES (PASSED)' : 'NO (FAILED)'}\n`);
  }

  console.log('----------------------------------------------------------------');
  console.log('--- PART 3: ADDITIONAL VERIFICATION QUERIES ---');
  console.log('----------------------------------------------------------------\n');

  for (const v of ADDITIONAL_VERIFICATION_QUERIES) {
    const res = await retrieveRelevantContext(v.query, {
      vectorStore: vs,
      hybrid: true,
      filterByThreshold: true,
      topK: 5
    });

    console.log(`[${v.id}] ${v.topic}: "${v.query}"`);
    console.log(`  TopSim: ${res.topSimilarity.toFixed(4)} | Status: ${res.status} | Sufficient: ${res.isSufficientEvidence} | Results: ${res.results.length}`);
    console.log(`  Expected: ${v.expectedStatus} | Match: ${res.status === v.expectedStatus ? 'YES' : 'NO'}\n`);
  }

  console.log('----------------------------------------------------------------');
  console.log('--- PART 4: ATTRIBUTION & METRIC INTEGRITY CHECK ---');
  console.log('----------------------------------------------------------------\n');

  const checkRes = await retrieveRelevantContext('What are the eligibility criteria for BS Software Engineering at Indus University?', {
    vectorStore: vs,
    hybrid: true,
    filterByThreshold: true,
    topK: 5
  });

  console.log('Validating top returned result chunk:');
  const top = checkRes.results[0];
  console.log(`  ID:          ${top.id}`);
  console.log(`  Title:       ${top.title}`);
  console.log(`  URL:         ${top.sourceUrl}`);
  console.log(`  Similarity:  ${top.similarity} (Type: ${typeof top.similarity})`);
  console.log(`  Distance:    ${top.distance} (Type: ${typeof top.distance})`);
  console.log(`  RRF Score:   ${top.rrfScore} (Type: ${typeof top.rrfScore})`);
  console.log(`  Dense Rank:  ${top.denseRank} | Lexical Rank: ${top.lexicalRank}`);
  console.log(`  Similarity >= Threshold (0.48)? ${top.similarity >= 0.48 ? 'YES' : 'NO'}`);
  console.log(`  Distance to Similarity Match? ${Math.abs(top.similarity - (1 - top.distance / 2)) < 0.001 ? 'YES' : 'NO'}`);
}

runAudit().catch(console.error);
