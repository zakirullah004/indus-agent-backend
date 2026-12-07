import { EVALUATION_DATASET } from './evalDataset.js';
import { retrieveRelevantContext } from '../../src/retrieval/index.js';
import { generateAnswer } from '../../src/generation/index.js';

export async function runBenchmark(options = {}) {
  const dataset = options.dataset || EVALUATION_DATASET;
  const verbose = options.verbose !== false;
  const runGeneration = options.runGeneration !== false;

  console.log(`\n======================================================================`);
  console.log(`Starting Indus University RAG General Benchmark (${dataset.length} queries)`);
  console.log(`======================================================================\n`);

  let totalQueries = dataset.length;
  let supportedQueries = 0;
  let negativeQueries = 0;

  let recallHitCount = 0;
  let reciprocalRankSum = 0;
  let sufficiencyCorrectCount = 0;
  let answerCorrectCount = 0;
  let citationValidCount = 0;
  let negativeAbstainedCount = 0;

  const categoryStats = {};
  const detailedResults = [];

  for (let idx = 0; idx < dataset.length; idx++) {
    const item = dataset[idx];
    const isNegative = item.expectedStatus === 'insufficient_evidence';
    if (isNegative) {
      negativeQueries++;
    } else {
      supportedQueries++;
    }

    if (!categoryStats[item.category]) {
      categoryStats[item.category] = { total: 0, retrievalHits: 0, answerHits: 0 };
    }
    categoryStats[item.category].total++;

    const startRetrieval = Date.now();
    let retrievalResult;
    try {
      retrievalResult = await retrieveRelevantContext(item.query, {
        topK: 5,
        threshold: 0.48,
        hybrid: true,
      });
    } catch (err) {
      console.error(`[Retrieval Error] Query ${item.id} ("${item.query}"):`, err.message);
      continue;
    }
    const retrievalTime = Date.now() - startRetrieval;

    const retrievedChunks = retrievalResult.results || [];
    const isSuff = retrievalResult.isSufficientEvidence;

    // 1. Evidence sufficiency check correctness
    const sufficiencyCorrect = isNegative ? !isSuff : isSuff;
    if (sufficiencyCorrect) {
      sufficiencyCorrectCount++;
    }

    // 2. Retrieval Recall & MRR for supported queries
    let retrievalHit = false;
    let rr = 0;
    if (!isNegative) {
      retrievalHit = item.verifyRetrieval(retrievedChunks);
      if (retrievalHit) {
        recallHitCount++;
        categoryStats[item.category].retrievalHits++;
      }

      // Compute reciprocal rank
      for (let rank = 0; rank < retrievedChunks.length; rank++) {
        const c = retrievedChunks[rank];
        const isTarget = item.expectedUrls.some((u) => c.sourceUrl.includes(u.replace('https://www.indus.edu.pk/', '')));
        if (isTarget) {
          rr = 1 / (rank + 1);
          break;
        }
      }
      reciprocalRankSum += rr;
    } else {
      // Negative query: safe abstention is success
      if (!isSuff) {
        negativeAbstainedCount++;
      }
    }

    // 3. Answer Generation (if enabled)
    let answerText = '';
    let answerCorrect = false;
    let citationValid = false;
    let genTime = 0;

    if (runGeneration) {
      const startGen = Date.now();
      try {
        const genRes = await generateAnswer({
          query: item.query,
          retrievalResult,
        });
        genTime = Date.now() - startGen;
        answerText = genRes.answer || '';
        answerCorrect = item.verifyAnswer(answerText);
        if (answerCorrect) {
          answerCorrectCount++;
          categoryStats[item.category].answerHits++;
        }

        // Citation correctness: if supported, must have valid citations from expected sources
        if (!isNegative && genRes.status === 'supported' && Array.isArray(genRes.citedSources) && genRes.citedSources.length > 0) {
          const citesExpected = genRes.citedSources.some((s) => item.expectedUrls.some((u) => s.url.includes(u)));
          if (citesExpected) {
            citationValid = true;
            citationValidCount++;
          }
        } else if (isNegative && (genRes.status === 'insufficient_evidence' || genRes.isSufficientEvidence === false)) {
          citationValid = true; // Negative queries should not cite spurious sources
          citationValidCount++;
        }
      } catch (err) {
        console.error(`[Generation Error] Query ${item.id}:`, err.message);
      }
    }

    detailedResults.push({
      id: item.id,
      category: item.category,
      style: item.style,
      query: item.query,
      isNegative,
      retrievalHit,
      reciprocalRank: rr,
      sufficiencyCorrect,
      answerCorrect,
      citationValid,
      retrievalTime,
      genTime,
      answerText,
      topSimilarity: retrievalResult.topSimilarity,
      chunks: retrievedChunks.map((c) => ({ id: c.id, sim: c.similarity, url: c.sourceUrl })),
    });

    if (verbose) {
      const markRet = isNegative ? (sufficiencyCorrect ? 'PASS (Safely Abstained)' : 'FAIL') : (retrievalHit ? 'PASS' : 'FAIL');
      const markAns = answerCorrect ? 'PASS' : 'FAIL';
      console.log(
        `[${String(idx + 1).padStart(2)}/${totalQueries}] ${item.id.padEnd(8)} | Cat: ${item.category.padEnd(24)} | Ret: ${markRet.padEnd(10)} | Ans: ${markAns.padEnd(5)} | Query: "${item.query}"`
      );
    }

    if (runGeneration && idx < dataset.length - 1) {
      await new Promise((r) => setTimeout(r, 1200));
    }
  }

  const recallAt5 = supportedQueries > 0 ? (recallHitCount / supportedQueries) * 100 : 0;
  const mrr = supportedQueries > 0 ? reciprocalRankSum / supportedQueries : 0;
  const sufficiencyAccuracy = totalQueries > 0 ? (sufficiencyCorrectCount / totalQueries) * 100 : 0;
  const answerAccuracy = totalQueries > 0 ? (answerCorrectCount / totalQueries) * 100 : 0;
  const citationAccuracy = totalQueries > 0 ? (citationValidCount / totalQueries) * 100 : 0;
  const safeAbstentionRate = negativeQueries > 0 ? (negativeAbstainedCount / negativeQueries) * 100 : 0;

  console.log(`\n======================================================================`);
  console.log(`BENCHMARK SUMMARY METRICS`);
  console.log(`======================================================================`);
  console.log(`Total Queries Evaluated:       ${totalQueries} (${supportedQueries} supported, ${negativeQueries} negative)`);
  console.log(`Retrieval Recall@5:            ${recallAt5.toFixed(2)}% (${recallHitCount}/${supportedQueries})`);
  console.log(`Mean Reciprocal Rank (MRR):    ${mrr.toFixed(4)}`);
  console.log(`Evidence Sufficiency Accuracy: ${sufficiencyAccuracy.toFixed(2)}% (${sufficiencyCorrectCount}/${totalQueries})`);
  console.log(`Answer Correctness:            ${answerAccuracy.toFixed(2)}% (${answerCorrectCount}/${totalQueries})`);
  console.log(`Citation Correctness:          ${citationAccuracy.toFixed(2)}% (${citationValidCount}/${totalQueries})`);
  console.log(`Negative Safe Abstention Rate: ${safeAbstentionRate.toFixed(2)}% (${negativeAbstainedCount}/${negativeQueries})`);
  console.log(`======================================================================\n`);

  console.log(`CATEGORY BREAKDOWN:`);
  for (const [cat, stats] of Object.entries(categoryStats)) {
    console.log(
      `  - ${cat.padEnd(28)}: Retrieval ${String(stats.retrievalHits).padStart(2)}/${String(stats.total).padStart(2)} | Answer ${String(stats.answerHits).padStart(2)}/${String(stats.total).padStart(2)}`
    );
  }

  return {
    totalQueries,
    supportedQueries,
    negativeQueries,
    recallAt5,
    mrr,
    sufficiencyAccuracy,
    answerAccuracy,
    citationAccuracy,
    safeAbstentionRate,
    categoryStats,
    detailedResults,
  };
}

if (process.argv[1] && process.argv[1].endsWith('runBenchmark.js')) {
  runBenchmark().catch(console.error);
}
