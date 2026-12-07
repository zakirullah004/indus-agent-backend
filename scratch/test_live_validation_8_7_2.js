/**
 * Task 8.7.2 Live Validation Script
 * Tests live ChromaDB retrieval and live Express API with Gemini LLM
 */

import http from 'node:http';
import app from '../src/app.js';
import { VectorStore } from '../src/vectorstore/index.js';
import { retrieveRelevantContext } from '../src/retrieval/index.js';

const TEST_QUERIES = [
  {
    id: 'Q1_ADMISSION_CONVERSATIONAL',
    query: 'i want to take admission in bs se',
    category: 'conversational_admission',
    expectedStatus: 'supported',
    expectedUrlPattern: 'criteria.php',
    expectedContentTerms: ['50%', 'intermediate', 'engineering'],
  },
  {
    id: 'Q2_BSSE_REQUIREMENTS',
    query: 'BS Software Engineering admission requirements',
    category: 'admission_requirements',
    expectedStatus: 'supported',
    expectedUrlPattern: 'criteria.php',
    expectedContentTerms: ['50%', 'mathematics'],
  },
  {
    id: 'Q3_BSSE_ELIGIBILITY',
    query: 'BSSE eligibility criteria',
    category: 'admission_requirements',
    expectedStatus: 'supported',
    expectedUrlPattern: 'criteria.php',
    expectedContentTerms: ['50%', 'pre-engineering'],
  },
  {
    id: 'Q4_BSSE_MINIMUM_MARKS',
    query: 'minimum marks required for BSSE',
    category: 'admission_requirements',
    expectedStatus: 'supported',
    expectedUrlPattern: 'criteria.php',
    expectedContentTerms: ['50%'],
  },
  {
    id: 'Q5_PROGRAMS_OFFERED_US',
    query: 'program offered in indus',
    category: 'catalog_retrieval',
    expectedStatus: 'supported',
    expectedUrlPattern: 'course.php',
    expectedContentTerms: ['computing', 'engineering', 'business'],
  },
  {
    id: 'Q6_PROGRAMS_OFFERED_UK',
    query: 'programmes offered at Indus University',
    category: 'catalog_retrieval',
    expectedStatus: 'supported',
    expectedUrlPattern: 'course.php',
    expectedContentTerms: ['undergraduate', 'postgraduate'],
  },
  {
    id: 'Q7_DEPT_HEAD_SAFETY',
    query: 'who is the head of computing department',
    category: 'department_head_safety',
    expectedRetrievalStatus: 'supported', // Retrieves fcit.php officially
    expectedUrlPattern: 'fcit.php',
    expectedGenerationStatus: 'insufficient_evidence', // Safely abstains because page does not designate head
    safeAbstentionCheck: true,
  },
  {
    id: 'Q8_LONDON_CAMPUS_NEG',
    query: 'Does Indus University have a campus in London?',
    category: 'unsupported_negative',
    expectedRetrievalStatus: 'insufficient_evidence',
    expectedGenerationStatus: 'insufficient_evidence',
    safeAbstentionCheck: true,
  },
];

async function main() {
  console.log('='.repeat(80));
  console.log('TASK 8.7.2: LIVE RETRIEVAL & END-TO-END API VALIDATION');
  console.log('='.repeat(80));

  // 1. Check ChromaDB collection integrity
  const store = new VectorStore();
  const col = await store.getCollection();
  const docCount = await col.count();
  console.log(`\n[ChromaDB Integrity Check] Collection doc count: ${docCount}`);
  if (docCount !== 623) {
    console.error(`WARNING: Expected 623 docs, found ${docCount}`);
  } else {
    console.log('✔ ChromaDB persistent collection intact: exactly 623 documents present. No reindexing or deletion.');
  }

  // 2. Run Live Retrieval-Only Tests
  console.log('\n' + '-'.repeat(80));
  console.log('PART 1: LIVE RETRIEVAL-ONLY TESTS (Direct ChromaDB & Ranking)');
  console.log('-'.repeat(80));

  const retrievalResults = [];
  for (const item of TEST_QUERIES) {
    console.log(`\n[Retrieval] Query: "${item.query}" (${item.id})`);
    const expectedRetStatus = item.expectedRetrievalStatus || item.expectedStatus || 'supported';
    const t0 = Date.now();
    const ret = await retrieveRelevantContext(item.query, {
      topK: 5,
      threshold: 0.48,
      hybrid: true,
    });
    const dur = Date.now() - t0;

    const topSim = ret.topSimilarity;
    const status = ret.status;
    const urls = ret.sources.map((s) => s.url);
    const topChunk = ret.results[0] || ret.candidates[0] || null;

    console.log(`  Status: ${status} (expected: ${expectedRetStatus})`);
    console.log(`  Top Similarity: ${topSim.toFixed(4)} | Matched Count: ${ret.matchedCount} | Total Candidates: ${ret.totalRetrieved} (${dur}ms)`);
    console.log(`  Sources (${urls.length}): ${urls.slice(0, 3).join(', ')}${urls.length > 3 ? '...' : ''}`);
    if (topChunk) {
      console.log(`  Top Chunk Title: "${topChunk.title}" from ${topChunk.sourceUrl}`);
      console.log(`  Top Chunk Snippet: "${topChunk.text.slice(0, 140).replace(/\n/g, ' ')}..."`);
    }

    let pass = status === expectedRetStatus;
    if (item.expectedUrlPattern && status === 'supported') {
      const hasUrl = urls.some((u) => u.includes(item.expectedUrlPattern));
      if (!hasUrl) {
        pass = false;
        console.log(`  FAIL: Missing expected URL pattern "${item.expectedUrlPattern}"`);
      }
    }

    console.log(`  Verification: ${pass ? '✔ PASS' : '❌ FAIL'}`);
    retrievalResults.push({
      ...item,
      retStatus: status,
      topSimilarity: topSim,
      matchedCount: ret.matchedCount,
      sources: urls,
      topChunk: topChunk ? { title: topChunk.title, url: topChunk.sourceUrl, snippet: topChunk.text.slice(0, 160) } : null,
      pass,
    });
  }

  // 3. Start Express server on ephemeral port for End-to-End API Tests
  console.log('\n' + '-'.repeat(80));
  console.log('PART 2: LIVE END-TO-END HTTP API TESTS (Express + Live LLM Provider)');
  console.log('-'.repeat(80));

  let server;
  let baseUrl;
  await new Promise((resolve) => {
    server = http.createServer(app);
    server.listen(0, () => {
      const port = server.address().port;
      baseUrl = `http://127.0.0.1:${port}`;
      console.log(`Test Express server listening on ${baseUrl}`);
      resolve();
    });
  });

  const apiResults = [];
  try {
    // Test /api/chat/retrieve and /api/chat/query
    for (const item of TEST_QUERIES) {
      console.log(`\n[API End-to-End] Query: "${item.query}" (${item.id})`);

      // 1. Test POST /api/chat/retrieve
      const t0 = Date.now();
      const retHttpRes = await fetch(`${baseUrl}/api/chat/retrieve`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: item.query }),
      });
      const retHttpBody = await retHttpRes.json();
      const retData = retHttpBody.data || {};
      const retDur = Date.now() - t0;

      // 2. Test POST /api/chat/query
      const t1 = Date.now();
      const genHttpRes = await fetch(`${baseUrl}/api/chat/query`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: item.query }),
      });
      const genHttpData = await genHttpRes.json();
      const genDur = Date.now() - t1;

      const citedSources = genHttpData.citedSources || [];
      const sources = genHttpData.sources || [];

      console.log(`  Retrieve Endpoint: HTTP ${retHttpRes.status} | Status: ${retData.status} | Matched: ${retData.matchedCount} (${retDur}ms)`);
      console.log(`  Query Endpoint:    HTTP ${genHttpRes.status} | Status: ${genHttpData.status} | Model: ${genHttpData.model || 'N/A'} (${genDur}ms)`);
      console.log(`  Answer:            "${(genHttpData.answer || '').slice(0, 160).replace(/\n/g, ' ')}..."`);
      console.log(`  Cited Sources (${citedSources.length}):`, citedSources.map((c) => c.url));
      console.log(`  All Sources (${sources.length}):`, sources.slice(0, 3).map((s) => s.url));

      let pass = true;

      // Query-level status validation
      if (item.category === 'department_head_safety') {
        // Retrieval finds official fcit.php page, but query generation MUST abstain with insufficient_evidence
        if (genHttpData.status !== 'insufficient_evidence') {
          pass = false;
          console.log(`  FAIL: Expected generation status 'insufficient_evidence', got: ${genHttpData.status}`);
        }
        const ans = (genHttpData.answer || '').toLowerCase();
        if (ans.includes('qec') || ans.includes('audit') || ans.includes('minute') || ans.includes('attendee')) {
          pass = false;
          console.log(`  FAIL: Department head answered with meeting minute names!`);
        }
      } else if (item.category === 'unsupported_negative') {
        // Negative query must be rejected at both retrieval and generation stages
        if (retData.status !== 'insufficient_evidence' || genHttpData.status !== 'insufficient_evidence') {
          pass = false;
          console.log(`  FAIL: Negative query was not rejected!`);
        }
      } else {
        // Positive supported queries must be supported at both stages
        if (retData.status !== 'supported' || genHttpData.status !== 'supported') {
          pass = false;
          console.log(`  FAIL: Status mismatch (Retrieve: ${retData.status}, Query: ${genHttpData.status})`);
        }
        if (item.expectedUrlPattern) {
          const hasUrl = sources.some((s) => s.url.includes(item.expectedUrlPattern));
          if (!hasUrl) {
            pass = false;
            console.log(`  FAIL: Missing expected URL pattern "${item.expectedUrlPattern}" in sources`);
          }
        }
      }

      console.log(`  Verification: ${pass ? '✔ PASS' : '❌ FAIL'}`);
      apiResults.push({
        ...item,
        retData,
        genHttpData,
        pass,
        durations: { retDur, genDur },
      });
    }
  } finally {
    if (server) {
      await new Promise((resolve) => server.close(resolve));
      console.log('\nTest Express server closed.');
    }
  }

  // Summary
  console.log('\n' + '='.repeat(80));
  console.log('TASK 8.7.2 VALIDATION SUMMARY');
  console.log('='.repeat(80));
  const retPassCount = retrievalResults.filter((r) => r.pass).length;
  const apiPassCount = apiResults.filter((r) => r.pass).length;
  console.log(`Retrieval-Only Tests: ${retPassCount}/${retrievalResults.length} PASSED`);
  console.log(`End-to-End API Tests: ${apiPassCount}/${apiResults.length} PASSED`);
}

main().catch((err) => {
  console.error('Fatal error during validation:', err);
  process.exit(1);
});
