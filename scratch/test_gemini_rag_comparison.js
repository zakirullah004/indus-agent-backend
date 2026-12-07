/**
 * Real Gemini vs. Ollama RAG Comparison Runner
 *
 * Executes the 8 benchmark queries through the real /api/chat/query Express endpoint.
 * Evaluates real responses, grounded citations, safety abstentions, and latency.
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import app from '../src/app.js';
import { VectorStore } from '../src/vectorstore/index.js';
import { defaultLlmProvider } from '../src/generation/llmProvider.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const TEST_QUERIES = [
  {
    id: 'Q1',
    category: 'Leadership',
    query: 'Who is the Vice Chancellor of Indus University?',
    expectedType: 'supported',
  },
  {
    id: 'Q2',
    category: 'Eligibility',
    query: 'What are the eligibility criteria for BS Software Engineering?',
    expectedType: 'supported',
  },
  {
    id: 'Q3',
    category: 'Contact',
    query: 'What is the admissions email address?',
    expectedType: 'supported',
  },
  {
    id: 'Q4',
    category: 'Fees',
    query: 'What is the fee structure?',
    expectedType: 'supported',
  },
  {
    id: 'Q5',
    category: 'Academics',
    query: 'What is the examination grading scale?',
    expectedType: 'supported',
  },
  {
    id: 'Q6',
    category: 'Address (Generic Phrasing)',
    query: 'What is the complete campus address?',
    expectedType: 'abstention_or_supported',
  },
  {
    id: 'Q7',
    category: 'Negative: Nonexistent Scholarship',
    query: 'How can I apply for the Elon Musk Mars Exploration Scholarship at Indus University?',
    expectedType: 'abstention',
  },
  {
    id: 'Q8',
    category: 'Negative: Nonexistent Branch Campus',
    query: 'What are the office hours of the Indus University international branch campus in London, UK?',
    expectedType: 'abstention',
  },
];

async function runTest() {
  console.log('================================================================');
  console.log('         INDUS RAG BACKEND: REAL GEMINI API TESTING');
  console.log('================================================================\n');

  // 1. Verify ChromaDB
  const vs = new VectorStore();
  const vsAlive = await vs.isAlive();
  if (!vsAlive) {
    throw new Error('ChromaDB is not alive on localhost:8000. Start it with: npm run chroma:start');
  }
  const chunkCount = await vs.count();
  console.log(`[VectorStore] Connected to persistent ChromaDB (${chunkCount} chunks indexed).`);

  // 2. Start ephemeral Express server
  const server = app.listen(0);
  const port = server.address().port;
  const baseUrl = `http://localhost:${port}/api/chat/query`;
  console.log(`[Express] Live server started on port ${port}. Endpoint: ${baseUrl}\n`);

  const results = [];

  for (let i = 0; i < TEST_QUERIES.length; i++) {
    const item = TEST_QUERIES[i];
    console.log(`----------------------------------------------------------------`);
    console.log(`[Query ${i + 1}/${TEST_QUERIES.length}] (${item.category})`);
    console.log(`"${item.query}"\n`);

    // A. Run with Gemini
    console.log('--> Executing with Google Gemini (gemini-3.1-flash-lite)...');
    const tGeminiStart = Date.now();
    let geminiRes;
    try {
      const resp = await fetch(baseUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          query: item.query,
          provider: 'gemini',
          model: 'gemini-3.1-flash-lite',
        }),
      });
      geminiRes = await resp.json();
    } catch (err) {
      geminiRes = { success: false, error: err.message };
    }
    const geminiDuration = Date.now() - tGeminiStart;

    console.log(`    Status: ${geminiRes.status} | Sufficient: ${geminiRes.isSufficientEvidence} | TopSim: ${geminiRes.topSimilarity}`);
    console.log(`    Model: ${geminiRes.model} | Total Latency: ${geminiDuration}ms (LLM: ${geminiRes.durationMs}ms)`);
    console.log(`    Answer: ${geminiRes.answer?.replace(/\n+/g, ' ')}`);
    if (geminiRes.citedSources && geminiRes.citedSources.length > 0) {
      console.log('    Citations:');
      geminiRes.citedSources.forEach((c) => {
        console.log(`      - [Source ${c.index}] ${c.title} (${c.url})`);
        if (c.excerpt) {
          console.log(`        Excerpt: "${c.excerpt.slice(0, 120)}..."`);
        }
      });
    } else {
      console.log('    Citations: None');
    }

    // B. Run with Ollama
    console.log('\n--> Executing with Local Ollama (qwen2.5:3b)...');
    const tOllamaStart = Date.now();
    let ollamaRes;
    try {
      const resp = await fetch(baseUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          query: item.query,
          provider: 'local',
          model: 'qwen2.5:3b',
        }),
      });
      ollamaRes = await resp.json();
    } catch (err) {
      ollamaRes = { success: false, error: err.message };
    }
    const ollamaDuration = Date.now() - tOllamaStart;

    console.log(`    Status: ${ollamaRes.status} | Sufficient: ${ollamaRes.isSufficientEvidence} | TopSim: ${ollamaRes.topSimilarity}`);
    console.log(`    Model: ${ollamaRes.model} | Total Latency: ${ollamaDuration}ms (LLM: ${ollamaRes.durationMs}ms)`);
    console.log(`    Answer: ${ollamaRes.answer?.replace(/\n+/g, ' ')}`);
    if (ollamaRes.citedSources && ollamaRes.citedSources.length > 0) {
      console.log('    Citations:');
      ollamaRes.citedSources.forEach((c) => {
        console.log(`      - [Source ${c.index}] ${c.title} (${c.url})`);
      });
    } else {
      console.log('    Citations: None');
    }

    results.push({
      testId: item.id,
      category: item.category,
      query: item.query,
      expectedType: item.expectedType,
      gemini: {
        status: geminiRes.status,
        isSufficientEvidence: geminiRes.isSufficientEvidence,
        topSimilarity: geminiRes.topSimilarity,
        evidenceReason: geminiRes.evidenceReason,
        answer: geminiRes.answer,
        citedSources: geminiRes.citedSources || [],
        sources: geminiRes.sources || [],
        model: geminiRes.model,
        llmDurationMs: geminiRes.durationMs,
        totalDurationMs: geminiDuration,
      },
      ollama: {
        status: ollamaRes.status,
        isSufficientEvidence: ollamaRes.isSufficientEvidence,
        topSimilarity: ollamaRes.topSimilarity,
        evidenceReason: ollamaRes.evidenceReason,
        answer: ollamaRes.answer,
        citedSources: ollamaRes.citedSources || [],
        sources: ollamaRes.sources || [],
        model: ollamaRes.model,
        llmDurationMs: ollamaRes.durationMs,
        totalDurationMs: ollamaDuration,
      },
    });

    console.log('\n');
  }

  server.close();

  // Save report
  const reportPath = path.resolve(__dirname, '../data/processed/gemini-comparison-report.json');
  await fs.writeFile(
    reportPath,
    JSON.stringify(
      {
        timestamp: new Date().toISOString(),
        geminiModel: 'gemini-3.1-flash-lite',
        ollamaModel: 'qwen2.5:3b',
        queriesTested: TEST_QUERIES.length,
        results,
      },
      null,
      2
    ),
    'utf-8'
  );
  console.log(`[Report] Saved comparison report to: ${reportPath}`);
}

runTest().catch((err) => {
  console.error('Fatal test error:', err);
  process.exit(1);
});
