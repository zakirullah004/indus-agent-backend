import {
  retrieveRelevantContext,
  normalizeDegreeAliases,
  isFeeQuery,
  extractSpecificEntityTokens,
  computeLexicalScore,
  evaluateEvidenceSufficiency,
  tokenizeAndExpandQuery,
  convertDistanceToSimilarity,
} from '../src/retrieval/index.js';
import { generateEmbedding } from '../src/embeddings/index.js';
import { VectorStore } from '../src/vectorstore/index.js';

const queries = [
  'what is fees of bs cs',
  'what is fees of bs se',
  'what is fees of bs software engineering',
  'what is fees of dpt',
  'what is fee of doctor of physical therapy',
  'tuition fee of BSSE',
  'tuition fee of DPT',
  'fee of bsse',
  'fees of bsse',
  'bs se fee',
  'bsse fee',
];

async function traceQuery(q) {
  console.log('\n' + '='.repeat(80));
  console.log('TRACE QUERY:', q);
  const vectorStore = new VectorStore();
  const col = await vectorStore.getCollection();

  const isFee = isFeeQuery(q);
  const normalizedQuery = normalizeDegreeAliases(q);
  let embeddingQuery = normalizedQuery;
  if (isFee) {
    embeddingQuery = `Fee Structure & Scholarship Policy Fall 2026 ${normalizedQuery} Indus University`;
  }
  console.log('Normalized query:', normalizedQuery);
  console.log('Embedding query:', embeddingQuery);

  const queryVector = await generateEmbedding(embeddingQuery);
  const denseRes = await col.query({
    queryEmbeddings: [queryVector],
    nResults: 25,
    include: ['documents', 'metadatas', 'distances'],
  });

  const rawMatches = [];
  denseRes.ids[0].forEach((id, idx) => {
    rawMatches.push({
      id,
      document: denseRes.documents[0][idx],
      metadata: denseRes.metadatas[0][idx],
      distance: denseRes.distances[0][idx],
    });
  });

  // Targeted fee candidate selection
  if (isFee) {
    const feeRes = await col.get({
      where: { sourceUrl: 'https://www.indus.edu.pk/fee.php' },
      include: ['documents', 'metadatas', 'embeddings'],
    });
    const existingIds = new Set(rawMatches.map((m) => m.id));
    if (feeRes && Array.isArray(feeRes.ids)) {
      feeRes.ids.forEach((id, idx) => {
        if (!existingIds.has(id)) {
          const cEmb = feeRes.embeddings ? feeRes.embeddings[idx] : null;
          let dist = 1.0;
          if (cEmb && Array.isArray(cEmb) && queryVector) {
            let dot = 0;
            for (let j = 0; j < 384; j++) dot += queryVector[j] * cEmb[j];
            dist = Math.max(0, 2 - 2 * dot);
          }
          rawMatches.push({
            id,
            document: feeRes.documents ? feeRes.documents[idx] : '',
            metadata: feeRes.metadatas ? feeRes.metadatas[idx] : {},
            distance: dist,
          });
        }
      });
    }
  }

  const candidates = rawMatches.map((match, idx) => {
    const rawDistance = typeof match.distance === 'number' ? match.distance : 0;
    const similarity = Number(convertDistanceToSimilarity(rawDistance, 'l2').toFixed(4));
    const metadata = match.metadata || {};
    return {
      id: match.id,
      text: match.document || '',
      sourceUrl: metadata.sourceUrl || '',
      title: metadata.title || '',
      distance: rawDistance,
      similarity,
      denseRank: idx + 1,
      metadata,
    };
  });

  const queryTokens = tokenizeAndExpandQuery(normalizedQuery);
  console.log('queryTokens count:', queryTokens.length, 'sample:', queryTokens.slice(0, 10));

  const scored = candidates.map((c) => ({
    ...c,
    lexScore: computeLexicalScore(c.text, c.title, queryTokens, normalizedQuery),
  }));

  const sortedByLex = [...scored].sort((a, b) => b.lexScore - a.lexScore);
  const lexRankMap = new Map();
  sortedByLex.forEach((c, idx) => {
    lexRankMap.set(c.id, idx + 1);
  });

  const kDense = 30;
  const kLex = 10;
  const wDense = 0.35;
  const wLex = 0.65;
  const fused = scored.map((c) => {
    const lexRank = lexRankMap.get(c.id) || candidates.length;
    const rrfScore = Number(((wDense / (kDense + c.denseRank)) + (wLex / (kLex + lexRank))).toFixed(6));
    return {
      ...c,
      lexicalRank: lexRank,
      rrfScore,
    };
  });

  fused.sort((a, b) => b.rrfScore - a.rrfScore);

  console.log('\nTop 15 Fused Candidates (Before Source Diversity):');
  fused.slice(0, 15).forEach((c, idx) => {
    const is12 = c.id === 'fee-php-chunk-12' ? ' <=== CHUNK 12' : '';
    console.log(
      `  [#${idx + 1}] ${c.id.padEnd(20)} | RRF: ${c.rrfScore.toFixed(6)} | DenseRank: ${String(c.denseRank).padStart(2)} (sim: ${c.similarity.toFixed(4)}) | LexRank: ${String(c.lexicalRank).padStart(2)} (lex: ${c.lexScore.toFixed(1)})${is12}`
    );
  });

  // Source diversity
  const threshold = 0.48;
  const qualified = fused.filter((c) => c.similarity >= threshold);
  const subThreshold = fused.filter((c) => c.similarity < threshold);
  const orderedCandidates = [...qualified, ...subThreshold];

  const diversified = [];
  const urlCounts = new Map();
  const overflow = [];

  for (const c of orderedCandidates) {
    const url = c.sourceUrl;
    const count = urlCounts.get(url) || 0;
    const maxPerUrl = isFee && url.includes('fee.php') ? 4 : 2;
    if (count < maxPerUrl) {
      urlCounts.set(url, count + 1);
      diversified.push(c);
    } else {
      overflow.push(c);
    }
  }
  const finalCandidates = [...diversified, ...overflow];
  const topK = 5;
  const selectedResults = finalCandidates.slice(0, topK);

  console.log('\nTop 5 Final Selected Results (After Source Diversity maxPerUrl=4):');
  selectedResults.forEach((c, idx) => {
    const is12 = c.id === 'fee-php-chunk-12' ? ' <=== CHUNK 12' : '';
    console.log(
      `  [Selected #${idx + 1}] ${c.id.padEnd(20)} | Sim: ${c.similarity.toFixed(4)} | LexScore: ${c.lexScore.toFixed(1)} | RRF: ${c.rrfScore.toFixed(6)}${is12}`
    );
  });

  const has12 = selectedResults.some((c) => c.id === 'fee-php-chunk-12');
  console.log('--> fee-php-chunk-12 in Top 5?', has12 ? 'YES' : 'NO');

  // Check what evaluateEvidenceSufficiency says on the selected chunks vs candidates
  const suffOnSelected = evaluateEvidenceSufficiency(normalizedQuery, selectedResults);
  const suffOnAll = evaluateEvidenceSufficiency(normalizedQuery, candidates);
  console.log('Sufficiency on ALL candidates:', suffOnAll.isSufficient, suffOnAll.reason);
  console.log('Sufficiency on SELECTED top 5:', suffOnSelected.isSufficient, suffOnSelected.reason);
  if (!suffOnSelected.isSufficient) {
    console.log('  Selected missing tokens:', suffOnSelected.details?.missingTokens);
  }
}

async function main() {
  for (const q of queries) {
    await traceQuery(q);
  }
}

main().catch(console.error);
