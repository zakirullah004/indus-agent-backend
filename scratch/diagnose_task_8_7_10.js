import {
  retrieveRelevantContext,
  normalizeDegreeAliases,
  isFeeQuery,
  extractSpecificEntityTokens,
  computeLexicalScore,
  evaluateEvidenceSufficiency,
} from '../src/retrieval/index.js';
import { generateEmbedding } from '../src/embeddings/index.js';
import { VectorStore } from '../src/vectorstore/index.js';
import { generateAnswer } from '../src/generation/index.js';

const queries = [
  'what is fees of bs cs',
  'what is fees of bs se',
  'what is fees of bs software engineering',
  'what is fees of dpt',
  'what is fee of doctor of physical therapy',
  'tuition fee of BSSE',
  'tuition fee of DPT'
];

async function main() {
  const vectorStore = new VectorStore();
  const collection = await vectorStore.getCollection();

  for (const q of queries) {
    console.log('\n' + '='.repeat(70));
    console.log('QUERY:', q);
    const feeIntent = isFeeQuery(q);
    const degreeAlias = normalizeDegreeAliases(q);
    const specificTokens = extractSpecificEntityTokens(q);

    console.log('Fee Intent:', feeIntent);
    console.log('normalizeDegreeAliases:', degreeAlias);
    console.log('extractSpecificEntityTokens:', specificTokens);

    // Formulate embeddingQuery as src/retrieval/index.js does
    let embeddingQuery = degreeAlias;
    if (feeIntent) {
      embeddingQuery = `Fee Structure & Scholarship Policy Fall 2026 ${degreeAlias} Indus University`;
    }
    console.log('Formulated embeddingQuery:', embeddingQuery);

    // Dense retrieval raw
    const qEmbed = await generateEmbedding(embeddingQuery);
    const rawDense = await collection.query({
      queryEmbeddings: [qEmbed],
      nResults: 25,
      include: ['documents', 'metadatas', 'distances'],
    });

    console.log('\nDense Top 15 Candidates:');
    const ids = rawDense.ids[0];
    const distances = rawDense.distances[0];
    let chunk12DenseRank = -1;
    let chunk12DenseSim = -1;

    for (let i = 0; i < Math.min(ids.length, 15); i++) {
      const sim = 1 - distances[i] / 2;
      const marker = ids[i] === 'fee-php-chunk-12' ? '  <=== CHUNK 12' : '';
      console.log(`  [Dense ${i+1}] ${ids[i]} | dist: ${distances[i].toFixed(4)} | sim: ${sim.toFixed(4)}${marker}`);
      if (ids[i] === 'fee-php-chunk-12') {
        chunk12DenseRank = i + 1;
        chunk12DenseSim = sim;
      }
    }
    for (let i = 15; i < ids.length; i++) {
      if (ids[i] === 'fee-php-chunk-12') {
        chunk12DenseRank = i + 1;
        chunk12DenseSim = 1 - distances[i] / 2;
      }
    }
    console.log(`--> fee-php-chunk-12 dense status: Rank ${chunk12DenseRank}, Sim ${chunk12DenseSim.toFixed(4)}`);

    // Full retrieval pipeline
    const result = await retrieveRelevantContext(q);
    console.log('\n--- Full retrieveRelevantContext Result ---');
    console.log('Status:', result.status);
    console.log('Confidence:', result.confidence);
    console.log('isSufficientEvidence:', result.isSufficientEvidence);
    console.log('Top similarity:', result.topSimilarity);
    console.log('Evidence reason:', result.evidenceReason);
    console.log('Retrieved Chunks:');
    let chunk12InFinal = false;
    (result.results || result.chunks || []).forEach((c, idx) => {
      const marker = c.id === 'fee-php-chunk-12' ? '  <=== CHUNK 12' : '';
      console.log(`  [Final ${idx+1}] ${c.id} | Sim: ${c.similarity.toFixed(4)} | Score: ${c.score} | URL: ${c.sourceUrl}${marker}`);
      if (c.id === 'fee-php-chunk-12') {
        chunk12InFinal = true;
      }
    });
    console.log('fee-php-chunk-12 in final chunks?', chunk12InFinal);

    // Evidence sufficiency check details
    const evalResult = evaluateEvidenceSufficiency(q, result.results || result.chunks || []);
    console.log('evaluateEvidenceSufficiency check: isSufficient =', evalResult.isSufficient, '| reason =', evalResult.reason);
    if (evalResult.details) {
      console.log('  details:', evalResult.details);
    }
  }
}

main().catch(console.error);
