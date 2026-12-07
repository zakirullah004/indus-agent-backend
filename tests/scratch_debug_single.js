import {
  retrieveRelevantContext,
  normalizeDegreeAliases,
  detectQueryIntent,
  formulateEmbeddingQuery,
  extractSpecificEntityTokens,
  evaluateEvidenceSufficiency,
} from '../src/retrieval/index.js';

async function debugSingle() {
  const q = 'What is the total fee of BSSE?';
  const norm = normalizeDegreeAliases(q);
  const intent = detectQueryIntent(norm);
  const embQuery = formulateEmbeddingQuery(norm);
  const tokens = extractSpecificEntityTokens(norm);

  console.log('Query:', q);
  console.log('Norm:', norm);
  console.log('Intent:', intent);
  console.log('Embedding query:', embQuery);
  console.log('Specific entity tokens:', tokens);

  const ret = await retrieveRelevantContext(q, { topK: 5, filterByThreshold: false });
  console.log('\nRetrieved status:', ret.status);
  console.log('topSimilarity:', ret.topSimilarity);
  console.log('evidenceReason:', ret.evidenceReason);
  console.log('Total candidates:', ret.candidates?.length);
  for (const c of ret.candidates?.slice(0, 5) || []) {
    console.log(`- [${c.id}] sim: ${c.similarity} lex: ${c.lexScore} title: "${c.title}" url: ${c.sourceUrl}`);
  }
}

debugSingle().catch(console.error);

