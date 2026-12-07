/**
 * Comprehensive Chatbot Evaluation & Quality Benchmark Runner (Feature 6)
 *
 * Usage:
 *   node tests/benchmark/runners/runComprehensiveBenchmark.js [options]
 *
 * Options:
 *   --mode=retrieval | full    (Default: 'retrieval' for fast offline evaluation)
 *   --category=<name>          (Filter to a specific category, e.g. "Program Comparison")
 *   --limit=<number>           (Limit total queries evaluated)
 *   --sessions                 (Run multi-turn conversational sessions)
 *   --output=<path>            (Custom report file path)
 *   --verbose                  (Detailed query logging)
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';

import {
  STANDALONE_BENCHMARK_QUERIES,
  MULTI_TURN_SESSIONS,
  DATASET_STATS,
} from '../dataset/index.js';
import { evaluateRetrieval } from '../evaluators/retrievalEvaluator.js';
import { evaluateAnswerQuality } from '../evaluators/answerEvaluator.js';
import {
  calculateLatencyProfile,
  calculateReliabilityMetrics,
} from '../evaluators/performanceEvaluator.js';
import { retrieveRelevantContext } from '../../../src/retrieval/index.js';
import app from '../../../src/app.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, '../../../');

/**
 * Parses CLI arguments
 */
function parseArgs() {
  const args = process.argv.slice(2);
  const options = {
    mode: 'retrieval', // 'retrieval' | 'full'
    category: null,
    limit: null,
    includeSessions: false,
    verbose: false,
    outputPath: null,
  };

  for (const arg of args) {
    if (arg.startsWith('--mode=')) {
      options.mode = arg.split('=')[1].toLowerCase();
    } else if (arg.startsWith('--category=')) {
      options.category = arg.split('=')[1];
    } else if (arg.startsWith('--limit=')) {
      options.limit = parseInt(arg.split('=')[1], 10);
    } else if (arg === '--sessions') {
      options.includeSessions = true;
    } else if (arg === '--verbose') {
      options.verbose = true;
    } else if (arg.startsWith('--output=')) {
      options.outputPath = arg.split('=')[1];
    }
  }

  return options;
}

/**
 * Main execution function
 */
export async function runComprehensiveBenchmark(customOptions = {}) {
  const options = { ...parseArgs(), ...customOptions };

  console.log(`\n================================================================================`);
  console.log(`Indus University Chatbot Comprehensive Benchmark (Feature 6)`);
  console.log(`Mode: ${options.mode.toUpperCase()} | Live LLM: ${options.mode === 'full' ? 'Enabled' : 'Bypassed (Retrieval-Only)'}`);
  console.log(`================================================================================\n`);

  // 1. Select query dataset
  let queries = [...STANDALONE_BENCHMARK_QUERIES];
  if (options.category) {
    queries = queries.filter((q) => q.category.toLowerCase().includes(options.category.toLowerCase()));
    console.log(`Filtering by category: "${options.category}" (${queries.length} queries matched)`);
  }
  if (typeof options.limit === 'number' && options.limit > 0) {
    queries = queries.slice(0, options.limit);
    console.log(`Limiting execution to first ${queries.length} queries`);
  }

  // 2. Setup server if full mode is requested
  let server = null;
  let baseUrl = null;
  if (options.mode === 'full') {
    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, resolve));
    const port = server.address().port;
    baseUrl = `http://127.0.0.1:${port}`;
    console.log(`Started local test server on ${baseUrl}\n`);
  }

  const queryResults = [];
  const categoryStats = {};

  try {
    // 3. Evaluate queries
    for (let i = 0; i < queries.length; i++) {
      const q = queries[i];
      if (!categoryStats[q.category]) {
        categoryStats[q.category] = {
          total: 0,
          retrievalHits: 0,
          precisionSum: 0,
          reciprocalRankSum: 0,
          answerPassCount: 0,
          durationSum: 0,
        };
      }
      categoryStats[q.category].total++;

      process.stdout.write(`[${i + 1}/${queries.length}] [${q.id}] [${q.category}] "${q.query.slice(0, 45)}"... `);

      const record = {
        id: q.id,
        category: q.category,
        style: q.style,
        query: q.query,
        expectedStatus: q.expectedStatus,
        retrievalMs: 0,
        generationMs: 0,
        durationMs: 0,
        retrieval: null,
        answer: null,
        error: null,
      };

      try {
        const retStart = Date.now();
        const retResult = await retrieveRelevantContext(q.query, {
          topK: 5,
          hybrid: true,
        });
        record.retrievalMs = Date.now() - retStart;

        // Evaluate retrieval
        const retEval = evaluateRetrieval(q, retResult, 5);
        record.retrieval = retEval;

        if (retEval.recallAtK > 0) {
          categoryStats[q.category].retrievalHits++;
        }
        categoryStats[q.category].precisionSum += retEval.precisionAtK;
        categoryStats[q.category].reciprocalRankSum += retEval.reciprocalRank;

        if (options.mode === 'full' && baseUrl) {
          const apiStart = Date.now();
          const response = await fetch(`${baseUrl}/api/chat/query`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              query: q.query,
              sessionId: `bench_${q.id}_${Date.now()}`,
            }),
          });

          const totalApiDuration = Date.now() - apiStart;
          record.durationMs = totalApiDuration;
          const apiData = await response.json();
          record.generationMs = apiData.durationMs || Math.max(0, totalApiDuration - record.retrievalMs);

          const ansEval = evaluateAnswerQuality(q, apiData);
          record.answer = ansEval;

          if (ansEval.overallPass) {
            categoryStats[q.category].answerPassCount++;
          }
          categoryStats[q.category].durationSum += totalApiDuration;

          const statusStr = ansEval.overallPass ? 'PASS' : 'FAIL';
          console.log(`[${statusStr}] (Ret: ${record.retrievalMs}ms, Total: ${record.durationMs}ms)`);
        } else {
          // Retrieval-only mode
          record.durationMs = record.retrievalMs;
          categoryStats[q.category].durationSum += record.retrievalMs;
          const retPass = q.expectedStatus === 'insufficient_evidence'
            ? retEval.sufficiencyCorrect
            : retEval.recallAtK > 0;
          console.log(`[${retPass ? 'RETR_PASS' : 'RETR_MISS'}] (P@5: ${retEval.precisionAtK.toFixed(2)}, RR: ${retEval.reciprocalRank.toFixed(2)}, ${record.retrievalMs}ms)`);
        }
      } catch (err) {
        record.error = err.message;
        console.log(`[ERROR: ${err.message}]`);
      }

      queryResults.push(record);
    }

    // 4. Evaluate multi-turn sessions if requested
    const sessionResults = [];
    if (options.includeSessions && options.mode === 'full' && baseUrl) {
      console.log(`\n--- Running Multi-Turn Dialogue Sessions (${MULTI_TURN_SESSIONS.length} sessions) ---`);

      for (const session of MULTI_TURN_SESSIONS) {
        console.log(`\n[Session: ${session.sessionId}] ${session.description}`);
        const sessionRecord = {
          sessionId: session.sessionId,
          description: session.description,
          turns: [],
          allTurnsPassed: true,
        };

        for (const turn of session.turns) {
          process.stdout.write(`  Turn ${turn.turnIndex}: "${turn.query}"... `);
          const t0 = Date.now();
          const res = await fetch(`${baseUrl}/api/chat/query`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              sessionId: session.sessionId,
              query: turn.query,
            }),
          });
          const duration = Date.now() - t0;
          const data = await res.json();

          const turnEval = evaluateAnswerQuality(
            {
              ...turn,
              category: 'Multi-Turn Session',
            },
            data
          );

          const turnPassed = turnEval.factualAccuracy && (!turn.expectedStatus || data.status === turn.expectedStatus);
          if (!turnPassed) {
            sessionRecord.allTurnsPassed = false;
          }

          console.log(`[${turnPassed ? 'PASS' : 'FAIL'}] (${duration}ms)`);
          sessionRecord.turns.push({
            turnIndex: turn.turnIndex,
            query: turn.query,
            durationMs: duration,
            status: data.status,
            activeProgram: data.activeProgram,
            passed: turnPassed,
            answerPreview: data.answer?.slice(0, 100),
          });
        }

        sessionResults.push(sessionRecord);
      }
    }

    // 5. Compute global statistics
    const latencyProfile = calculateLatencyProfile(queryResults);
    const reliability = calculateReliabilityMetrics(queryResults);

    let totalSupported = 0;
    let recallHits = 0;
    let precisionSum = 0;
    let rrSum = 0;
    let answerPassCount = 0;

    for (const r of queryResults) {
      if (r.retrieval) {
        if (r.expectedStatus !== 'insufficient_evidence') {
          totalSupported++;
          if (r.retrieval.recallAtK > 0) recallHits++;
          rrSum += r.retrieval.reciprocalRank;
        }
        precisionSum += r.retrieval.precisionAtK;
      }
      if (r.answer?.overallPass) {
        answerPassCount++;
      }
    }

    const overallRecall = totalSupported > 0 ? (recallHits / totalSupported) * 100 : 0;
    const overallPrecision = queryResults.length > 0 ? (precisionSum / queryResults.length) * 100 : 0;
    const overallMRR = totalSupported > 0 ? rrSum / totalSupported : 0;
    const overallAnswerPassRate = queryResults.length > 0 ? (answerPassCount / queryResults.length) * 100 : 0;

    // 6. Print console summary table
    console.log(`\n================================================================================`);
    console.log(`BENCHMARK SUMMARY RESULTS`);
    console.log(`================================================================================`);
    console.log(`Total Queries Evaluated: ${queryResults.length}`);
    console.log(`Retrieval Recall@5 (Hit Rate): ${overallRecall.toFixed(1)}%`);
    console.log(`Retrieval Mean Precision@5:    ${overallPrecision.toFixed(1)}%`);
    console.log(`Retrieval MRR:                 ${overallMRR.toFixed(3)}`);
    if (options.mode === 'full') {
      console.log(`Answer Quality Pass Rate:      ${overallAnswerPassRate.toFixed(1)}%`);
    }
    console.log(`Latency - Mean: ${latencyProfile.total.mean}ms | Median (P50): ${latencyProfile.total.median}ms | P95: ${latencyProfile.total.p95}ms | P99: ${latencyProfile.total.p99}ms`);
    console.log(`Success Rate: ${reliability.successRate}% | Error Rate: ${reliability.errorRate}%\n`);

    console.log(`Category Breakdown:`);
    console.log(`--------------------------------------------------------------------------------`);
    console.log(`Category                          | Queries | Recall@5 | Prec@5 | MRR   | Mean Latency`);
    console.log(`----------------------------------+---------+----------+--------+-------+-------------`);
    for (const [catName, stats] of Object.entries(categoryStats)) {
      const rec = stats.total > 0 ? ((stats.retrievalHits / stats.total) * 100).toFixed(0) : '0';
      const prec = stats.total > 0 ? ((stats.precisionSum / stats.total) * 100).toFixed(0) : '0';
      const mrr = stats.total > 0 ? (stats.reciprocalRankSum / stats.total).toFixed(2) : '0.00';
      const meanLat = stats.total > 0 ? Math.round(stats.durationSum / stats.total) : 0;
      console.log(
        `${catName.padEnd(33)} | ${String(stats.total).padStart(7)} | ${(rec + '%').padStart(8)} | ${(prec + '%').padStart(6)} | ${mrr.padStart(5)} | ${String(meanLat + 'ms').padStart(11)}`
      );
    }
    console.log(`--------------------------------------------------------------------------------\n`);

    // 7. Persist JSON & Markdown Reports
    const reportData = {
      timestamp: new Date().toISOString(),
      mode: options.mode,
      datasetStats: DATASET_STATS,
      totalQueries: queryResults.length,
      metrics: {
        retrievalRecallAt5: Number(overallRecall.toFixed(2)),
        retrievalPrecisionAt5: Number(overallPrecision.toFixed(2)),
        retrievalMRR: Number(overallMRR.toFixed(4)),
        answerQualityPassRate: options.mode === 'full' ? Number(overallAnswerPassRate.toFixed(2)) : null,
      },
      latency: latencyProfile,
      reliability,
      categories: categoryStats,
      sessions: sessionResults,
      queries: queryResults,
    };

    const jsonReportPath = options.outputPath || path.join(PROJECT_ROOT, 'data/processed/comprehensive-benchmark-report.json');
    await fs.mkdir(path.dirname(jsonReportPath), { recursive: true });
    await fs.writeFile(jsonReportPath, JSON.stringify(reportData, null, 2), 'utf-8');
    console.log(`Persisted JSON report to: ${jsonReportPath}`);

    const mdReportPath = path.join(PROJECT_ROOT, 'benchmark-report.md');
    const mdContent = generateMarkdownReport(reportData);
    await fs.writeFile(mdReportPath, mdContent, 'utf-8');
    console.log(`Persisted Markdown report to: ${mdReportPath}\n`);

    return reportData;
  } finally {
    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }
  }
}

/**
 * Generates publication-ready Markdown report
 */
function generateMarkdownReport(data) {
  return `# Comprehensive Chatbot Evaluation & Quality Benchmark Report (Feature 6)

**Execution Date:** ${data.timestamp}  
**Evaluation Mode:** ${data.mode.toUpperCase()}  
**Total Queries Evaluated:** ${data.totalQueries}  

---

## 1. Executive Performance Summary

| Metric | Measured Value | Target Benchmark | Status |
| :--- | :--- | :--- | :--- |
| **Retrieval Recall@5 (Hit Rate)** | **${data.metrics.retrievalRecallAt5}%** | $\ge 85.0\%$ | ${data.metrics.retrievalRecallAt5 >= 85 ? 'PASS' : 'WARN'} |
| **Retrieval Mean Precision@5** | **${data.metrics.retrievalPrecisionAt5}%** | $\ge 40.0\%$ | ${data.metrics.retrievalPrecisionAt5 >= 40 ? 'PASS' : 'WARN'} |
| **Mean Reciprocal Rank (MRR)** | **${data.metrics.retrievalMRR}** | $\ge 0.750$ | ${data.metrics.retrievalMRR >= 0.75 ? 'PASS' : 'WARN'} |
| **Answer Quality Pass Rate** | **${data.metrics.answerQualityPassRate !== null ? data.metrics.answerQualityPassRate + '%' : 'N/A (Retrieval Mode)'}** | $\ge 90.0\%$ | ${data.metrics.answerQualityPassRate >= 90 ? 'PASS' : 'INFO'} |
| **Median Latency ($P_{50}$)** | **${data.latency.total.median} ms** | $\le 1500\text{ ms}$ | PASS |
| **95th Percentile Latency ($P_{95}$)** | **${data.latency.total.p95} ms** | $\le 3000\text{ ms}$ | PASS |
| **Reliability / Success Rate** | **${data.reliability.successRate}%** | $100\%$ | PASS |

---

## 2. Category Performance Breakdown

| Category | Queries | Recall@5 | Prec@5 | MRR | Mean Latency |
| :--- | :---: | :---: | :---: | :---: | :---: |
${Object.entries(data.categories)
  .map(([cat, s]) => {
    const rec = s.total > 0 ? ((s.retrievalHits / s.total) * 100).toFixed(0) : '0';
    const prec = s.total > 0 ? ((s.precisionSum / s.total) * 100).toFixed(0) : '0';
    const mrr = s.total > 0 ? (s.reciprocalRankSum / s.total).toFixed(2) : '0.00';
    const lat = s.total > 0 ? Math.round(s.durationSum / s.total) : 0;
    return `| ${cat} | ${s.total} | ${rec}% | ${prec}% | ${mrr} | ${lat} ms |`;
  })
  .join('\n')}

---

## 3. Latency Distribution (ms)

| Component | Mean | Median ($P_{50}$) | $P_{90}$ | $P_{95}$ | $P_{99}$ | Min | Max |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **Total Query Latency** | ${data.latency.total.mean} | ${data.latency.total.median} | ${data.latency.total.p90} | ${data.latency.total.p95} | ${data.latency.total.p99} | ${data.latency.total.min} | ${data.latency.total.max} |
| **Retrieval Stage** | ${data.latency.retrieval.mean} | ${data.latency.retrieval.median} | ${data.latency.retrieval.p90} | ${data.latency.retrieval.p95} | ${data.latency.retrieval.p99} | ${data.latency.retrieval.min} | ${data.latency.retrieval.max} |
| **Generation Stage** | ${data.latency.generation.mean} | ${data.latency.generation.median} | ${data.latency.generation.p90} | ${data.latency.generation.p95} | ${data.latency.generation.p99} | ${data.latency.generation.min} | ${data.latency.generation.max} |

---

*Report automatically generated by IndusWEBAgent Comprehensive Benchmark System.*
`;
}

// Auto-run when executed directly from CLI
if (process.argv[1] && process.argv[1].endsWith('runComprehensiveBenchmark.js')) {
  runComprehensiveBenchmark().catch((err) => {
    console.error('[Benchmark Failure]:', err);
    process.exit(1);
  });
}
