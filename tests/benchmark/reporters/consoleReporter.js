/**
 * Console Reporter Module for Comprehensive Benchmark
 *
 * Formats and logs benchmark metrics cleanly to stdout:
 * - Executive summary
 * - Category-wise breakdown
 * - Latency percentiles
 * - Failed query log
 * - Manual review required log
 */

export function printBenchmarkSummary(reportData) {
  const { totalQueries, metrics, latency, reliability, categories, failedQueries = [], manualReviewQueries = [] } = reportData;

  console.log(`\n================================================================================`);
  console.log(`BENCHMARK EXECUTIVE SUMMARY`);
  console.log(`================================================================================`);
  console.log(`Total Queries Evaluated:       ${totalQueries}`);
  console.log(`Mode:                          ${reportData.mode?.toUpperCase()}`);
  console.log(`Retrieval Recall@5 (Hit Rate): ${metrics.retrievalRecallAt5}%`);
  console.log(`Retrieval Mean Precision@5:    ${metrics.retrievalPrecisionAt5}%`);
  console.log(`Retrieval MRR:                 ${metrics.retrievalMRR}`);
  if (metrics.answerQualityPassRate !== null && metrics.answerQualityPassRate !== undefined) {
    console.log(`Answer Quality Pass Rate:      ${metrics.answerQualityPassRate}%`);
  }
  console.log(`Safe Abstention Rate:          ${metrics.safeAbstentionRate !== null ? metrics.safeAbstentionRate + '%' : 'N/A'}`);
  console.log(`Reliability / Success Rate:    ${reliability.successRate}%`);
  console.log(`Error Rate:                    ${reliability.errorRate}% (Timeouts: ${reliability.timeouts}, Errors: ${reliability.errors})`);
  console.log(`--------------------------------------------------------------------------------`);
  console.log(`Latency Profile:`);
  console.log(`  Mean: ${latency.total.mean}ms | Median (P50): ${latency.total.median}ms | P90: ${latency.total.p90}ms | P95: ${latency.total.p95}ms | P99: ${latency.total.p99}ms`);
  console.log(`  Min:  ${latency.total.min}ms | Max: ${latency.total.max}ms`);
  console.log(`================================================================================\n`);

  console.log(`Category Breakdown:`);
  console.log(`--------------------------------------------------------------------------------`);
  console.log(`Category                          | Queries | Recall@5 | Prec@5 | MRR   | Mean Latency`);
  console.log(`----------------------------------+---------+----------+--------+-------+-------------`);
  for (const [catName, stats] of Object.entries(categories || {})) {
    const rec = stats.total > 0 ? ((stats.retrievalHits / stats.total) * 100).toFixed(0) : '0';
    const prec = stats.total > 0 ? ((stats.precisionSum / stats.total) * 100).toFixed(0) : '0';
    const mrr = stats.total > 0 ? (stats.reciprocalRankSum / stats.total).toFixed(2) : '0.00';
    const meanLat = stats.total > 0 ? Math.round(stats.durationSum / stats.total) : 0;
    console.log(
      `${catName.padEnd(33)} | ${String(stats.total).padStart(7)} | ${(rec + '%').padStart(8)} | ${(prec + '%').padStart(6)} | ${mrr.padStart(5)} | ${String(meanLat + 'ms').padStart(11)}`
    );
  }
  console.log(`--------------------------------------------------------------------------------\n`);

  if (manualReviewQueries.length > 0) {
    console.log(`[!] Manual Review Required Queries (${manualReviewQueries.length}):`);
    for (const q of manualReviewQueries) {
      console.log(`    - [${q.id}] (${q.category}): "${q.query}"`);
    }
    console.log('');
  }

  if (failedQueries.length > 0) {
    console.log(`[X] Failed Queries (${failedQueries.length}):`);
    for (const f of failedQueries.slice(0, 10)) {
      console.log(`    - [${f.id}] Reason: ${f.reason || 'Verification check failed'} | Query: "${f.query?.slice(0, 50)}"`);
    }
    if (failedQueries.length > 10) {
      console.log(`    ... and ${failedQueries.length - 10} more (see full report file)`);
    }
    console.log('');
  }
}
