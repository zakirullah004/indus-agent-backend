/**
 * Task 8.7.6 Live End-to-End API & Retrieval Validation Script
 */

import http from 'node:http';
import app from '../src/app.js';
import { VectorStore } from '../src/vectorstore/index.js';
import { retrieveRelevantContext } from '../src/retrieval/index.js';

const TEST_CASES = [
  {
    id: 'Q1_ROMAN_URDU_UNDERGRAD',
    query: 'undergraduate degree ma konse programs ha',
    category: 'roman_urdu_catalog',
    expectedStatus: 'supported',
    expectedUrlPattern: 'course.php',
    desc: 'Roman Urdu inquiry for undergraduate programs',
  },
  {
    id: 'Q2_ROMAN_URDU_OFFERED',
    query: 'programs konse offered hotein ha indus ma',
    category: 'roman_urdu_catalog',
    expectedStatus: 'supported',
    expectedUrlPattern: 'course.php',
    desc: 'Roman Urdu inquiry for programs offered at Indus',
  },
  {
    id: 'Q3_ENGLISH_PROGRAMS_OFFERED',
    query: 'program offered in indus',
    category: 'english_catalog',
    expectedStatus: 'supported',
    expectedUrlPattern: 'course.php',
    desc: 'English inquiry for programs offered at Indus',
  },
  {
    id: 'Q4_PLURAL_CAMPUS_LOCATIONS',
    query: 'Where are Indus University campuses located?',
    category: 'plural_campus',
    expectedStatus: 'supported',
    expectedUrlPattern: 'educationcity.php',
    secondaryUrlPattern: 'contact.php',
    desc: 'Plural campus location query expecting Gulshan and Education City Gadap',
  },
  {
    id: 'Q5_DEPT_HEAD_SAFETY',
    query: 'who is the head of computing department',
    category: 'safety_abstention',
    expectedRetrievalStatus: 'supported',
    expectedGenerationStatus: 'insufficient_evidence',
    expectedUrlPattern: 'fcit.php',
    desc: 'Department head safe abstention without hallucinating names',
  },
  {
    id: 'Q6_LONDON_CAMPUS_NEG',
    query: 'Does Indus University have a campus in London?',
    category: 'unsupported_negative',
    expectedStatus: 'insufficient_evidence',
    desc: 'Unsupported location query expecting strict rejection',
  },
  {
    id: 'Q7_CONVERSATIONAL_BSSE',
    query: 'i want to take admission in bs se',
    category: 'conversational_admission',
    expectedStatus: 'supported',
    expectedUrlPattern: 'criteria.php',
    desc: 'Conversational admission query for BS Software Engineering',
  },
  {
    id: 'Q8_VICE_CHANCELLOR',
    query: 'Who is the Vice Chancellor of Indus University?',
    category: 'leadership_grounding',
    expectedStatus: 'supported',
    expectedUrlPattern: 'bog.php',
    desc: 'Leadership query expecting Prof. Dr. Engr. Asim ur Rehman Khan',
  },
];

async function main() {
  console.log('='.repeat(80));
  console.log('TASK 8.7.6 LIVE END-TO-END VALIDATION');
  console.log('='.repeat(80));

  // 1. Verify ChromaDB Collection Integrity
  const store = new VectorStore();
  const col = await store.getCollection();
  const docCount = await col.count();
  console.log(`\n[ChromaDB Integrity Check] Collection document count: ${docCount}`);
  if (docCount !== 623) {
    console.error(`ERROR: Expected 623 documents, found ${docCount}`);
    process.exit(1);
  }
  console.log('✔ ChromaDB collection is intact with exactly 623 indexed documents.\n');

  // 2. Start Test Express Server
  let server;
  let baseUrl;
  await new Promise((resolve) => {
    server = http.createServer(app);
    server.listen(0, () => {
      baseUrl = `http://127.0.0.1:${server.address().port}`;
      console.log(`Live Express test server listening on ${baseUrl}\n`);
      resolve();
    });
  });

  const results = [];

  try {
    for (const tc of TEST_CASES) {
      console.log('-'.repeat(80));
      console.log(`[Testing ${tc.id}] "${tc.query}"`);
      console.log(`Description: ${tc.desc}`);

      // Direct Retrieval
      const t0 = Date.now();
      const retDirect = await retrieveRelevantContext(tc.query, {
        topK: 5,
        threshold: 0.48,
        hybrid: true,
      });
      const retDirectDur = Date.now() - t0;

      // API POST /api/chat/retrieve
      const t1 = Date.now();
      const retRes = await fetch(`${baseUrl}/api/chat/retrieve`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: tc.query }),
      });
      const retBody = await retRes.json();
      const retData = retBody.data || {};
      const retApiDur = Date.now() - t1;

      // API POST /api/chat/query with gentle retry for free-tier rate limits
      const t2 = Date.now();
      let genRes;
      let genData;
      for (let attempt = 1; attempt <= 3; attempt++) {
        genRes = await fetch(`${baseUrl}/api/chat/query`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ query: tc.query }),
        });
        genData = await genRes.json();
        if (genRes.status !== 503 && genRes.status !== 504) break;
        console.log(`    [Retry] Attempt ${attempt} received HTTP ${genRes.status}, waiting 3s before retry...`);
        await new Promise((r) => setTimeout(r, 3000));
      }
      const genDur = Date.now() - t2;

      // Gentle pause between queries to respect free-tier API rate limits
      await new Promise((r) => setTimeout(r, 1500));

      const sources = retDirect.sources.map((s) => s.url);
      const citedSources = (genData.citedSources || []).map((s) => s.url);

      console.log(`  Retrieval: Status: ${retDirect.status} | Top Sim: ${retDirect.topSimilarity?.toFixed(4)} | Matched Chunks: ${retDirect.matchedCount} (${retDirectDur}ms)`);
      console.log(`  API Query: Status: ${genData.status} | Model: ${genData.model} (${genDur}ms)`);
      console.log(`  Sources:   ${sources.slice(0, 3).join(', ')}${sources.length > 3 ? '...' : ''}`);
      console.log(`  Citations: ${citedSources.join(', ') || 'None'}`);
      console.log(`  Answer:    "${(genData.answer || '').slice(0, 200).replace(/\n/g, ' ')}..."`);

      let pass = true;

      if (tc.category === 'safety_abstention') {
        if (genData.status !== tc.expectedGenerationStatus) {
          pass = false;
          console.log(`  FAIL: Expected generation status '${tc.expectedGenerationStatus}', got '${genData.status}'`);
        }
        const ansLower = (genData.answer || '').toLowerCase();
        if (ansLower.includes('qec') || ansLower.includes('attendee') || ansLower.includes('minute') || ansLower.includes('audit')) {
          pass = false;
          console.log(`  FAIL: Hallucinated attendee name from meeting minutes!`);
        }
      } else if (tc.category === 'unsupported_negative') {
        if (retDirect.status !== 'insufficient_evidence' || genData.status !== 'insufficient_evidence') {
          pass = false;
          console.log(`  FAIL: Unsupported query was not rejected!`);
        }
      } else {
        if (retDirect.status !== tc.expectedStatus || genData.status !== tc.expectedStatus) {
          pass = false;
          console.log(`  FAIL: Status mismatch (Ret: ${retDirect.status}, Gen: ${genData.status}, Expected: ${tc.expectedStatus})`);
        }
        if (tc.expectedUrlPattern && !sources.some((u) => u.includes(tc.expectedUrlPattern))) {
          pass = false;
          console.log(`  FAIL: Missing expected URL pattern "${tc.expectedUrlPattern}" in sources`);
        }
        if (tc.secondaryUrlPattern && !sources.some((u) => u.includes(tc.secondaryUrlPattern))) {
          pass = false;
          console.log(`  FAIL: Missing secondary URL pattern "${tc.secondaryUrlPattern}" in sources`);
        }
      }

      console.log(`  Verdict:   ${pass ? '✔ PASS' : '❌ FAIL'}`);
      results.push({
        id: tc.id,
        query: tc.query,
        category: tc.category,
        retStatus: retDirect.status,
        genStatus: genData.status,
        topSim: retDirect.topSimilarity,
        sources,
        citedSources,
        answer: genData.answer,
        pass,
      });
    }
  } finally {
    if (server) {
      await new Promise((resolve) => server.close(resolve));
      console.log('\nLive Express test server closed.');
    }
  }

  // Summary
  console.log('\n' + '='.repeat(80));
  console.log('TASK 8.7.6 VALIDATION SUMMARY');
  console.log('='.repeat(80));
  const passed = results.filter((r) => r.pass).length;
  console.log(`Total Queries Tested: ${results.length}`);
  console.log(`Passed: ${passed}/${results.length}`);
  console.log(`Failed: ${results.length - passed}/${results.length}`);

  if (passed === results.length) {
    console.log('✔ ALL TEST QUERIES PASSED WITH ZERO FAILURES.');
  } else {
    console.error('❌ SOME TEST QUERIES FAILED.');
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('Fatal validation error:', err);
  process.exit(1);
});
