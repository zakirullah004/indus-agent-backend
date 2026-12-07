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

const moreQueries = [
  'fee for bsse',
  'fees for bsse',
  'fee for bs se',
  'fees for bs se',
  'fee for software engineering',
  'fees for software engineering',
  'fee of software engineering',
  'fees of software engineering',
  'what is fee of software engineering',
  'what is fees of software engineering',
  'what is tuition fee of software engineering',
  'tuition fee of software engineering',
  'software engineering tuition fee',
  'software engineering fee structure',
  'what is fees for bs se',
  'what is fees for bsse',
  'what is fee for bsse',
  'what is fee for bs se'
];

async function testMore() {
  const vectorStore = new VectorStore();
  const col = await vectorStore.getCollection();

  for (const q of moreQueries) {
    const isFee = isFeeQuery(q);
    const normalizedQuery = normalizeDegreeAliases(q);
    let embeddingQuery = normalizedQuery;
    if (isFee) {
      embeddingQuery = `Fee Structure & Scholarship Policy Fall 2026 ${normalizedQuery} Indus University`;
    }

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
    const selectedResults = finalCandidates.slice(0, 5);
    const has12 = selectedResults.some((c) => c.id === 'fee-php-chunk-12');
    const c12 = candidates.find((c) => c.id === 'fee-php-chunk-12');

    console.log(
      `${has12 ? 'PASS' : 'FAIL'} | Q: "${q.padEnd(44)}" | norm: "${normalizedQuery.padEnd(44)}" | c12 sim: ${c12 ? c12.similarity.toFixed(4) : 'N/A'}`
    );
  }
}

testMore().catch(console.error);
