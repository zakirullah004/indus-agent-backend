import { retrieveRelevantContext, normalizeDegreeAliases, detectQueryIntent } from '../src/retrieval/index.js';

const testQueries = [
  'What is the total fee of BSSE?',
  'Tell me the fee structure of BBA.',
  'How much does BS Computer Science cost?',
  'BS textile ki fees batao.',
  'What is the fee of BTD?',
  'What is the fee of BFD?',
  'What is the fee of BID?',
  'What is the fee of DPT?',
  'What is the fee of B.E.Tech Civil?',
  'What is the fee of BE Tech Mechanical?',
  'What is the fee of BS Psychology?',
  'What is the fee of BS Medical Technology?',
  'What is the fee of Media Studies?',
  'What is the fee of Associate Degree in Digital Marketing?',
  'What is the fee of MBA?'
];

async function checkQueries() {
  for (const q of testQueries) {
    const norm = normalizeDegreeAliases(q);
    const intent = detectQueryIntent(norm);
    const ret = await retrieveRelevantContext(q, { topK: 3 });
    const topChunk = ret.results?.[0];
    const hasFeeChunk = ret.results?.some(c => c.id.startsWith('fee-php-chunk'));
    console.log(`\nQUERY: "${q}"`);
    console.log(`  Norm: "${norm}" | Intent: ${intent.intent} | Status: ${ret.status} | Sufficient: ${ret.isSufficientEvidence}`);
    console.log(`  Has fee chunk: ${hasFeeChunk} | Top: [${topChunk?.id}] (sim: ${topChunk?.similarity?.toFixed(3)}) ${topChunk?.sourceUrl}`);
    if (!hasFeeChunk) {
      console.log(`  WARNING: Did not retrieve fee chunk! Results:`, ret.results?.map(c => c.id));
    }
  }
}

checkQueries().catch(console.error);

