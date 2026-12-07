import { retrieveRelevantContext } from '../src/retrieval/index.js';

async function testRRF() {
  const q = 'What is the total fee of BSSE?';
  const ret = await retrieveRelevantContext(q, { topK: 15, filterByThreshold: false });
  console.log('Final candidates count:', ret.candidates?.length);
  for (let i = 0; i < ret.candidates.length; i++) {
    const c = ret.candidates[i];
    if (c.sourceUrl.includes('fee.php')) {
      console.log(`Rank ${i+1}: [${c.id}] rrf: ${c.rrfScore} denseRank: ${c.denseRank} lexRank: ${c.lexicalRank} sim: ${c.similarity} lex: ${c.lexScore}`);
    }
  }
}

testRRF().catch(console.error);

