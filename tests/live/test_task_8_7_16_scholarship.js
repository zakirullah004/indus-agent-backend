import fs from 'fs';
import path from 'path';
import { retrieveRelevantContext } from '../../src/retrieval/index.js';
import { contextualizeQuery } from '../../src/retrieval/context.js';
import { generateAnswer } from '../../src/generation/index.js';
import { VectorStore } from '../../src/vectorstore/index.js';

const TEST_QUERIES = [
  { id: 1, query: 'Hafiz-e-Quran ko kitni percent scholarship milti hain?' },
  { id: 2, query: 'Hafiz-e-Quran ko kitni percent fee maaf hoti ha?' },
  { id: 3, query: 'Sibling discount kitna milta hain?' },
  { id: 4, query: 'What percentage fee waiver is available?' },
  { id: 5, query: 'What is the sibling fee concession policy?' },
  { id: 6, query: 'What is the tuition fee of BSSE?' },
  { id: 7, query: 'Calculate BSSE tuition for 140 credit hours.' },
  { id: 8, query: 'What is the registration fee per semester?' },
];

async function runTask8716Evaluation() {
  console.log('========================================================================');
  console.log('TASK 8.7.16 — GENERAL SCHOLARSHIP RETRIEVAL & EVIDENCE SUFFICIENCY TEST');
  console.log('========================================================================\n');

  const vs = new VectorStore();
  await vs.assertConnection();

  const results = [];

  for (const item of TEST_QUERIES) {
    const { id, query } = item;
    console.log(`------------------------------------------------------------------------`);
    console.log(`[TEST ${id}/8] Query: "${query}"`);
    console.log(`------------------------------------------------------------------------`);

    const startTime = Date.now();
    const { contextualizedQuery } = contextualizeQuery(query, []);
    
    const retrievalResult = await retrieveRelevantContext(contextualizedQuery, {
      vectorStore: vs,
      hybrid: true,
      topK: 5,
    });

    const generationResult = await generateAnswer({
      query,
      contextualizedQuery,
      retrievalResult,
      options: {
        provider: 'gemini',
        timeoutMs: 45000,
      },
    });
    const durationMs = Date.now() - startTime;

    console.log(`\n>> RETRIEVAL DIAGNOSTICS:`);
    console.log(`   Status: ${retrievalResult.status} | Confidence: ${retrievalResult.confidence}`);
    console.log(`   Top Similarity: ${retrievalResult.topSimilarity}`);
    console.log(`   Sufficient Evidence: ${retrievalResult.isSufficientEvidence}`);
    console.log(`   Sufficiency Reason: ${retrievalResult.evidenceReason}`);
    console.log(`   Retrieved Chunks Count: ${retrievalResult.results.length}`);
    
    retrievalResult.results.forEach((r, idx) => {
      console.log(`   [Chunk ${idx + 1}]: ID: ${r.id} | Sim: ${r.similarity} | Title: ${r.title} | URL: ${r.sourceUrl}`);
      console.log(`     Excerpt: ${r.text.slice(0, 160).replace(/\n/g, ' ')}...`);
    });

    console.log(`\n>> GENERATION DIAGNOSTICS:`);
    console.log(`   Status: ${generationResult.status}`);
    console.log(`   Model: ${generationResult.model}`);
    console.log(`   Cited Sources: ${(generationResult.citedSources || []).map(s => s.url).join(', ') || 'None'}`);
    console.log(`\n>> FINAL ANSWER:\n${generationResult.answer}\n`);

    results.push({
      id,
      query,
      retrieval: {
        status: retrievalResult.status,
        confidence: retrievalResult.confidence,
        topSimilarity: retrievalResult.topSimilarity,
        isSufficientEvidence: retrievalResult.isSufficientEvidence,
        evidenceReason: retrievalResult.evidenceReason,
        results: retrievalResult.results.map(r => ({
          id: r.id,
          similarity: r.similarity,
          title: r.title,
          sourceUrl: r.sourceUrl,
          excerpt: r.text.slice(0, 200),
        })),
      },
      generation: {
        status: generationResult.status,
        answer: generationResult.answer,
        model: generationResult.model,
        citedSources: generationResult.citedSources,
      },
      durationMs,
    });
  }

  // Save report
  const reportPath = path.resolve('data/processed/task_8_7_16_scholarship_report.json');
  fs.writeFileSync(reportPath, JSON.stringify(results, null, 2), 'utf8');
  console.log(`\nFull evaluation report saved to: ${reportPath}`);

  return results;
}

runTask8716Evaluation().catch(console.error);

