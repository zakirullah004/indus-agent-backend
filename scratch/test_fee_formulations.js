import { generateEmbedding } from '../src/embeddings/index.js';
import { VectorStore } from '../src/vectorstore/index.js';
import { convertDistanceToSimilarity } from '../src/retrieval/index.js';

async function testFeeQueries() {
  const vs = new VectorStore();
  const testCases = [
    { raw: 'what is fees of bs se', norm: 'what is fees of BS Software Engineering BSSE' },
    { raw: 'what is fee structure of bs', norm: 'what is fee structure of bs' },
    { raw: 'what is fee of bs(se)', norm: 'what is fee of BS Software Engineering BSSE' },
    { raw: 'fee of computing', norm: 'fee of computing' },
    { raw: 'tuition fee of BSCS', norm: 'tuition fee of BS Computer Science BSCS' },
    { raw: 'what is fee structure of bs software engineering', norm: 'what is fee structure of BS Software Engineering BSSE' },
  ];

  for (const tc of testCases) {
    const eqA = tc.norm + ' Indus University';
    const eqB = 'Fee Structure ' + tc.norm + ' Indus University';
    const eqC = 'Fee Structure & Scholarship Policy Fall 2026 ' + tc.norm + ' Indus University';

    console.log('Query: ' + tc.raw);
    for (const [label, eq] of [['A (norm + Indus)', eqA], ['B (Fee Structure + norm + Indus)', eqB], ['C (Title + norm + Indus)', eqC]]) {
      const emb = await generateEmbedding(eq);
      const matches = await vs.queryByVector(emb, 60);
      const c11 = matches.find(m => m.id === 'fee-php-chunk-11');
      const c12 = matches.find(m => m.id === 'fee-php-chunk-12');
      const c13 = matches.find(m => m.id === 'fee-php-chunk-13');
      const c14 = matches.find(m => m.id === 'fee-php-chunk-14');
      const top = matches[0];
      const sim = (m) => m ? convertDistanceToSimilarity(m.distance).toFixed(4) : 'N/A';
      console.log('  [' + label + ']: top: ' + sim(top) + ' (' + top.id + ') | c11: ' + sim(c11) + ' | c12: ' + sim(c12) + ' | c13: ' + sim(c13) + ' | c14: ' + sim(c14));
    }
    console.log('');
  }
}
testFeeQueries().catch(console.error);
