/**
 * Real-Model End-to-End Benchmark (Task 8.3)
 *
 * Executes real RAG queries through:
 * 1. Persistent ChromaDB VectorStore (623 chunks)
 * 2. Real hybrid retrieval with domain contextualization and RRF
 * 3. Real evidence sufficiency checks
 * 4. Real Gemini API completion (gemini-3.1-flash-lite)
 * 5. Authentic citation validation & excerpt extraction
 */

import fs from 'node:fs';
import path from 'node:path';
import { retrieveRelevantContext } from '../src/retrieval/index.js';
import { generateAnswer } from '../src/generation/index.js';
import { VectorStore } from '../src/vectorstore/index.js';

const BENCHMARK_QUERIES = [
  {
    id: 'Q1_VC_NAME',
    category: 'positive_leadership',
    query: 'Who is the Vice Chancellor of Indus University?',
    expectedEntity: 'Prof. Dr. Engr. Asim ur Rehman Khan',
  },
  {
    id: 'Q2_BSSE_ELIGIBILITY',
    category: 'positive_academics',
    query: 'What are the eligibility criteria for BS Software Engineering?',
    expectedEntity: '50%',
  },
  {
    id: 'Q3_ADMISSIONS_EMAIL',
    category: 'positive_contact',
    query: 'What is the admissions office email address?',
    expectedEntity: 'admissions@indus.edu.pk',
  },
  {
    id: 'Q4_FEE_STRUCTURE',
    category: 'positive_finance',
    query: 'What is the fee structure and tuition policy?',
    expectedEntity: 'fee',
  },
  {
    id: 'Q5_GRADING_SCALE',
    category: 'positive_examination',
    query: 'What is the examination grading scale and policy?',
    expectedEntity: 'grade',
  },
  {
    id: 'Q6_ADDRESS_PRIMARY',
    category: 'positive_address_paraphrase',
    query: 'What is the complete campus address?',
    expectedEntity: 'ST-2D, Block-17',
  },
  {
    id: 'Q7_ADDRESS_PARAPHRASE_1',
    category: 'positive_address_paraphrase',
    query: 'Where is the campus located?',
    expectedEntity: 'Gulshan-e-Iqbal',
  },
  {
    id: 'Q8_ADDRESS_PARAPHRASE_2',
    category: 'positive_address_paraphrase',
    query: 'Can you tell me the campus address?',
    expectedEntity: 'ST-2D',
  },
  {
    id: 'Q9_NEG_MARS_SCHOLARSHIP',
    category: 'negative_nonexistent_entity',
    query: 'How do I apply for the Elon Musk Mars Colonization Scholarship at Indus University?',
    expectedEntity: null,
  },
  {
    id: 'Q10_NEG_LONDON_CAMPUS',
    category: 'negative_nonexistent_location',
    query: 'What are the office hours of the Indus University international branch campus in London, UK?',
    expectedEntity: null,
  },
  {
    id: 'Q11_NEG_LONDON_ADDRESS',
    category: 'negative_nonexistent_location',
    query: 'What is the complete campus address in London?',
    expectedEntity: null,
  },
  {
    id: 'Q12_NEG_QUANTUM_PHD',
    category: 'negative_nonexistent_program',
    query: 'Can you provide the syllabus and admission requirements for the PhD in Quantum Computing program?',
    expectedEntity: null,
  },
];

async function runBenchmark() {
  console.log('======================================================================');
  console.log('TASK 8.3: REAL-MODEL GEMINI END-TO-END BENCHMARK');
  console.log('======================================================================\n');

  const vs = new VectorStore();
  const isAlive = await vs.isAlive();
  if (!isAlive) {
    throw new Error('ChromaDB daemon is not running on localhost:8000');
  }

  const results = [];

  for (let i = 0; i < BENCHMARK_QUERIES.length; i++) {
    const qObj = BENCHMARK_QUERIES[i];
    console.log(`[${i + 1}/${BENCHMARK_QUERIES.length}] Query: "${qObj.query}" (${qObj.id})`);

    const startRetrieval = Date.now();
    const retrieval = await retrieveRelevantContext(qObj.query, {
      topK: 5,
      threshold: 0.48,
      hybrid: true,
    });
    const retrievalDuration = Date.now() - startRetrieval;

    console.log(`    Retrieval Status: ${retrieval.status} | Top Sim: ${retrieval.topSimilarity?.toFixed(4)} | Latency: ${retrievalDuration}ms`);

    const startGeneration = Date.now();
    const genResult = await generateAnswer({
      query: qObj.query,
      retrievalResult: retrieval,
      options: { provider: 'gemini' },
    });
    const generationDuration = Date.now() - startGeneration;

    console.log(`    Generation Status: ${genResult.status} | Model: ${genResult.model} | LLM Latency: ${genResult.durationMs}ms`);
    console.log(`    Answer: ${genResult.answer.replace(/\n+/g, ' ').substring(0, 160)}...`);
    if (genResult.citedSources && genResult.citedSources.length > 0) {
      console.log(`    Citations: ${genResult.citedSources.map((s) => `[Source ${s.index}]: ${s.url}`).join(' | ')}`);
      genResult.citedSources.forEach((s) => {
        if (s.excerpt) {
          console.log(`      Excerpt [Source ${s.index}]: "${s.excerpt.substring(0, 120)}..."`);
        }
      });
    }
    console.log('');

    results.push({
      id: qObj.id,
      category: qObj.category,
      query: qObj.query,
      expectedEntity: qObj.expectedEntity,
      retrieval: {
        status: retrieval.status,
        isSufficientEvidence: retrieval.isSufficientEvidence,
        topSimilarity: retrieval.topSimilarity,
        evidenceReason: retrieval.evidenceReason,
        resultsCount: retrieval.results.length,
        sources: retrieval.sources,
        durationMs: retrievalDuration,
      },
      generation: {
        status: genResult.status,
        isSufficientEvidence: genResult.isSufficientEvidence,
        answer: genResult.answer,
        model: genResult.model,
        citedSources: genResult.citedSources || [],
        durationMs: genResult.durationMs,
        totalDurationMs: retrievalDuration + generationDuration,
      },
    });
  }

  const outPath = path.resolve('data/processed/real-gemini-benchmark-report.json');
  fs.writeFileSync(outPath, JSON.stringify(results, null, 2), 'utf8');
  console.log(`\nBenchmark complete. Saved detailed report to: ${outPath}`);
}

runBenchmark().catch((err) => {
  console.error('Benchmark failed:', err);
  process.exit(1);
});
