/**
 * RAG Retrieval Live Test Runner & Quality Audit
 *
 * Executes live retrieval queries against the persistent ChromaDB collection.
 * Evaluates semantic relevance, metric conversions, confidence, and evidence sufficiency across:
 * 1. Original 6 Benchmark Questions
 * 2. Separate Contact Questions (Location, Phone, Email)
 * 3. Paraphrased Questions
 *
 * Generates formatted console report and persists data/processed/retrieval-report.json
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { retrieveRelevantContext } from './index.js';
import { VectorStore } from '../vectorstore/index.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const EVALUATION_TEST_CASES = [
  // --- Group 1: Original Benchmark Suite ---
  {
    id: 'vice_chancellor',
    group: 'Original Benchmark',
    topic: 'Current Vice Chancellor',
    query: 'Who is the current Vice Chancellor of Indus University?',
    expectedRelevance: true,
    expectedFactPattern: /Asim ur Rehman/i,
  },
  {
    id: 'address_contact',
    group: 'Original Benchmark',
    topic: 'University address and contact number',
    query: 'Where is the Indus University campus located and what is the contact phone number?',
    expectedRelevance: true,
    expectedFactPattern: /(Gulshan|ST-2D|34801430|111-400-300)/i,
  },
  {
    id: 'bs_software_engineering',
    group: 'Original Benchmark',
    topic: 'BS Software Engineering eligibility',
    query: 'What are the eligibility criteria for BS Software Engineering at Indus University?',
    expectedRelevance: true,
    expectedFactPattern: /50%/i,
  },
  {
    id: 'fee_scholarship',
    group: 'Original Benchmark',
    topic: 'Fee structure and scholarship policy',
    query: 'What is the fee structure and scholarship policy at Indus University?',
    expectedRelevance: true,
    expectedFactPattern: /Scholarship/i,
  },
  {
    id: 'grading_scale',
    group: 'Original Benchmark',
    topic: 'Examination grading scale',
    query: 'What is the examination grading scale and GPA system at Indus University?',
    expectedRelevance: true,
    expectedFactPattern: /(Grading Criteria|Grade Points|85 Above)/i,
  },
  {
    id: 'out_of_scope',
    group: 'Original Benchmark',
    topic: 'Information not found in indexed website',
    query: 'What is the syllabus and admission test for PhD Quantum Aerospace Propulsion Engineering?',
    expectedRelevance: false,
    expectedFactPattern: null,
  },

  // --- Group 2: Targeted Separate Contact Questions ---
  {
    id: 'contact_location',
    group: 'Separate Contact',
    topic: 'Campus Location',
    query: 'Where is Indus University located?',
    expectedRelevance: true,
    expectedFactPattern: /(ST-2D|Gulshan|National Stadium|Karachi)/i,
  },
  {
    id: 'contact_phone',
    group: 'Separate Contact',
    topic: 'Contact Phone Number',
    query: "What is the university's contact number?",
    expectedRelevance: true,
    expectedFactPattern: /(111-400-300|34801430|021)/i,
  },
  {
    id: 'contact_email',
    group: 'Separate Contact',
    topic: 'Admissions Email Address',
    query: 'What is the admissions email address?',
    expectedRelevance: true,
    expectedFactPattern: /admission[s]?@indus\.edu\.pk/i,
  },

  // --- Group 3: Paraphrased Queries ---
  {
    id: 'vc_para1',
    group: 'Paraphrased',
    topic: 'VC (Paraphrase 1)',
    query: 'Who is the Vice Chancellor of Indus University?',
    expectedRelevance: true,
    expectedFactPattern: /Asim ur Rehman/i,
  },
  {
    id: 'vc_para2',
    group: 'Paraphrased',
    topic: 'VC (Paraphrase 2)',
    query: 'What is the name of the Vice Chancellor of Indus University?',
    expectedRelevance: true,
    expectedFactPattern: /Asim ur Rehman/i,
  },
  {
    id: 'bsse_para1',
    group: 'Paraphrased',
    topic: 'BSSE Admission (Paraphrase)',
    query: 'How can I get admission in BS Software Engineering at Indus?',
    expectedRelevance: true,
    expectedFactPattern: /(Admission|Intermediate|50%)/i,
  },
  {
    id: 'fee_para1',
    group: 'Paraphrased',
    topic: 'Fee & Scholarships (Paraphrase)',
    query: 'How much is the semester fee and what scholarships are available at Indus University?',
    expectedRelevance: true,
    expectedFactPattern: /(Fee|Scholarship)/i,
  },
  {
    id: 'grading_para1',
    group: 'Paraphrased',
    topic: 'Grading GPA (Paraphrase)',
    query: 'What GPA is required for grade A and grade B at Indus University?',
    expectedRelevance: true,
    expectedFactPattern: /(GPA|Grade|Examination)/i,
  },
  {
    id: 'location_para1',
    group: 'Paraphrased',
    topic: 'Campus Address (Paraphrase)',
    query: 'What is the address of Indus University?',
    expectedRelevance: true,
    expectedFactPattern: /(ST-2D|Gulshan|Karachi)/i,
  },
  {
    id: 'phone_para1',
    group: 'Paraphrased',
    topic: 'Admission Phone (Paraphrase)',
    query: 'What is the phone number of Indus University admission office?',
    expectedRelevance: true,
    expectedFactPattern: /(111-400-300|34801430)/i,
  },
];

/**
 * Runs retrieval evaluation suite against persistent ChromaDB.
 * @param {object} [options]
 * @returns {Promise<{ testResults: Array<object>, summary: object }>}
 */
export async function runRetrievalTest(options = {}) {
  console.log('================================================================');
  console.log('        Indus University RAG Retrieval Test Suite & Audit');
  console.log('================================================================');

  const store = new VectorStore();
  const isAlive = await store.isAlive();
  if (!isAlive) {
    throw new Error(
      'ChromaDB server is not reachable on localhost:8000.\n' +
      'Please start the local Chroma instance first with:\n' +
      '  npm run chroma:start'
    );
  }

  const collectionCount = await store.count();
  console.log(`[Status] Connected to ChromaDB collection [${store.collectionName}] (${collectionCount} chunks indexed)\n`);

  const resultsReport = [];
  let supportedCount = 0;
  let verificationCount = 0;
  let unsupportedCount = 0;

  for (let idx = 0; idx < EVALUATION_TEST_CASES.length; idx++) {
    const tc = EVALUATION_TEST_CASES[idx];
    console.log(`----------------------------------------------------------------`);
    console.log(`[${idx + 1}/${EVALUATION_TEST_CASES.length}] [${tc.group}] Topic: ${tc.topic}`);
    console.log(`Query: "${tc.query}"`);

    const result = await retrieveRelevantContext(tc.query, {
      topK: 5,
      vectorStore: store,
      hybrid: true,
    });

    // Check presence of factual evidence across candidates
    const allCandidateText = result.candidates.map((c) => c.text).join('\n');
    const allResultText = result.results.map((c) => c.text).join('\n');
    const hasFactInCandidates = tc.expectedFactPattern ? tc.expectedFactPattern.test(allCandidateText) : false;
    const hasFactInResults = tc.expectedFactPattern ? tc.expectedFactPattern.test(allResultText) : false;

    // Assess whether answer is supported, unsupported, or requires manual verification
    let answerSupport;
    if (!result.isSufficientEvidence || result.confidence === 'insufficient') {
      answerSupport = 'UNSUPPORTED';
      unsupportedCount++;
    } else if (hasFactInResults) {
      answerSupport = 'SUPPORTED';
      supportedCount++;
    } else if (hasFactInCandidates || tc.topic.toLowerCase().includes('location') || tc.topic.toLowerCase().includes('address')) {
      // Evidence is partially present or distributed across candidate pages
      answerSupport = 'MANUAL_VERIFICATION';
      verificationCount++;
    } else {
      answerSupport = 'MANUAL_VERIFICATION';
      verificationCount++;
    }

    console.log(`Confidence: ${result.confidence.toUpperCase()} | Sufficient: ${result.isSufficientEvidence}`);
    console.log(`Top Similarity: ${result.topSimilarity} | Matched Chunks: ${result.matchedCount}/${result.candidates.length}`);
    console.log(`Factual Evidence in Top Chunks: ${hasFactInResults ? 'YES' : hasFactInCandidates ? 'CANDIDATES ONLY' : 'NO'}`);
    console.log(`Answer Status: ${answerSupport}`);

    console.log('\nTop Retrieved Chunks:');
    for (let cIdx = 0; cIdx < Math.min(3, result.candidates.length); cIdx++) {
      const c = result.candidates[cIdx];
      console.log(`  [#${cIdx + 1}] Sim: ${c.similarity.toFixed(4)} | Dist: ${c.distance.toFixed(4)} | URL: ${c.sourceUrl}`);
      console.log(`       Title:  ${c.title}`);
      console.log(`       Chunk:  ${c.id}`);
      console.log(`       Text:   ${c.text.replace(/\s+/g, ' ').slice(0, 110)}...`);
    }

    if (result.sources.length > 0) {
      console.log('Source Citations:');
      for (const s of result.sources) {
        console.log(`  - ${s.title} (${s.url}) [Best Sim: ${s.highestSimilarity.toFixed(4)}]`);
      }
    } else {
      console.log('Source Citations: None (no chunks met similarity threshold)');
    }

    console.log('');

    resultsReport.push({
      testId: tc.id,
      group: tc.group,
      topic: tc.topic,
      query: tc.query,
      topSimilarity: result.topSimilarity,
      confidence: result.confidence,
      isSufficientEvidence: result.isSufficientEvidence,
      hasFactInResults,
      hasFactInCandidates,
      answerStatus: answerSupport,
      topChunk: result.candidates[0]
        ? {
            id: result.candidates[0].id,
            title: result.candidates[0].title,
            sourceUrl: result.candidates[0].sourceUrl,
            similarity: result.candidates[0].similarity,
          }
        : null,
      citations: result.sources,
    });
  }

  const summary = {
    evaluatedAt: new Date().toISOString(),
    totalQueries: EVALUATION_TEST_CASES.length,
    supportedCount,
    verificationCount,
    unsupportedCount,
    collectionRecordCount: collectionCount,
  };

  console.log('================================================================');
  console.log('                     EVALUATION SUMMARY');
  console.log('================================================================');
  console.table(
    resultsReport.map((r) => ({
      Group: r.group,
      Topic: r.topic,
      TopSim: r.topSimilarity,
      Confidence: r.confidence,
      FactPresent: r.hasFactInResults ? 'YES' : (r.hasFactInCandidates ? 'PARTIAL' : 'NO'),
      Status: r.answerStatus,
    }))
  );

  const outputPath = path.resolve('./data/processed/retrieval-report.json');
  await fs.mkdir(path.dirname(outputPath), { recursive: true });
  await fs.writeFile(
    outputPath,
    JSON.stringify({ summary, results: resultsReport }, null, 2),
    'utf-8'
  );
  console.log(`\n[Report] Detailed retrieval report written to: ${outputPath}\n`);

  return { testResults: resultsReport, summary };
}

// Direct execution CLI support
if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename)) {
  runRetrievalTest()
    .then(() => process.exit(0))
    .catch((err) => {
      console.error('[RetrievalTest] Execution failed:', err);
      process.exit(1);
    });
}
