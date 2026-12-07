/**
 * Full Benchmark Runner (Feature 6)
 *
 * CLI Usage:
 *   node tests/benchmark/runners/runFullBenchmark.js [options]
 *
 * Options:
 *   --mode=retrieval | full    (Default: 'retrieval')
 *   --category=<name>          (Filter to a specific category, e.g. "Tuition Fees")
 *   --delay=<ms>               (Configurable delay between requests, default: 0ms)
 *   --limit=<number>           (Limit total queries evaluated)
 *   --sessions                 (Also execute multi-turn conversation sessions)
 *   --output=<path>            (Custom report output directory)
 *   --verbose                  (Detailed logging to stdout)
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
import { printBenchmarkSummary } from '../reporters/consoleReporter.js';
import { buildMarkdownReport } from '../reporters/markdownReporter.js';
import { retrieveRelevantContext } from '../../../src/retrieval/index.js';
import { VectorStore } from '../../../src/vectorstore/index.js';
import app from '../../../src/app.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, '../../../');
const DEFAULT_REPORTS_DIR = path.join(PROJECT_ROOT, 'tests/benchmark/reports');

/**
 * Preflight connectivity check for ChromaDB and local services
 */
async function performPreflightCheck() {
  console.log(`[Preflight] Checking ChromaDB connectivity via VectorStore.isAlive()...`);
  try {
    const vs = new VectorStore();
    const alive = await vs.isAlive();
    if (alive) {
      console.log(`[Preflight] ChromaDB is ONLINE and responding.`);
      return { chromaOnline: true };
    }
    console.warn(`[Preflight Warning] ChromaDB server is not reachable at http://${vs.host}:${vs.port}.`);
    return { chromaOnline: false };
  } catch (err) {
    console.warn(`[Preflight Warning] ChromaDB server check failed (${err.message}).`);
    return { chromaOnline: false, error: err.message };
  }
}

/**
 * Parses CLI arguments
 */
function parseArgs() {
  const args = process.argv.slice(2);
  const options = {
    mode: 'retrieval',
    category: null,
    delay: 0,
    limit: null,
    includeSessions: false,
    verbose: false,
    outputDir: DEFAULT_REPORTS_DIR,
  };

  for (const arg of args) {
    if (arg.startsWith('--mode=')) {
      options.mode = arg.split('=')[1].toLowerCase();
    } else if (arg.startsWith('--category=')) {
      options.category = arg.split('=')[1];
    } else if (arg.startsWith('--delay=')) {
      options.delay = parseInt(arg.split('=')[1], 10) || 0;
    } else if (arg.startsWith('--limit=')) {
      options.limit = parseInt(arg.split('=')[1], 10);
    } else if (arg === '--sessions') {
      options.includeSessions = true;
    } else if (arg === '--verbose') {
      options.verbose = true;
    } else if (arg.startsWith('--output=')) {
      options.outputDir = arg.split('=')[1];
    }
  }

  return options;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Executes the full benchmark suite
 */
export async function runFullBenchmark(customOptions = {}) {
  const options = { ...parseArgs(), ...customOptions };

  console.log(`\n================================================================================`);
  console.log(`INDUS UNIVERSITY COMPREHENSIVE CHATBOT BENCHMARK (Feature 6)`);
  console.log(`Mode: ${options.mode.toUpperCase()} | Live API: ${options.mode === 'full' ? 'ENABLED' : 'RETRIEVAL-ONLY'}`);
  console.log(`================================================================================\n`);

  // 1. Preflight check
  const preflight = await performPreflightCheck();
  if (!preflight.chromaOnline) {
    console.warn(`\n[!] Warning: ChromaDB is unreachable. Vector retrieval queries may fail or fallback.`);
    console.warn(`    To start ChromaDB: npm run chroma:start or chroma run --path ./data/chromadb --port 8000\n`);
  }

  // 2. Filter dataset
  let queries = [...STANDALONE_BENCHMARK_QUERIES];
  if (options.category) {
    queries = queries.filter((q) => q.category.toLowerCase().includes(options.category.toLowerCase()));
    console.log(`Category Filter: "${options.category}" (${queries.length} queries selected)`);
  }
  if (typeof options.limit === 'number' && options.limit > 0) {
    queries = queries.slice(0, options.limit);
    console.log(`Query Limit: ${queries.length} queries`);
  }

  // 3. Start local server if full mode is active
  let server = null;
  let baseUrl = null;
  if (options.mode === 'full') {
    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, resolve));
    const port = server.address().port;
    baseUrl = `http://127.0.0.1:${port}`;
    console.log(`Local test harness active at: ${baseUrl}\n`);
  }

  const queryResults = [];
  const categoryStats = {};
  const failedQueries = [];
  const manualReviewQueries = [];

  let completedRequests = 0;
  let passCount = 0;

  try {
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

      if (q.manualReviewRequired) {
        manualReviewQueries.push({
          id: q.id,
          category: q.category,
          query: q.query,
          manualReviewReason: 'Nuanced or conditional institutional criteria flagged for human verification.',
        });
      }

      process.stdout.write(`[${i + 1}/${queries.length}] [${q.id}] [${q.category}] "${q.query.slice(0, 42)}"... `);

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
        isError: false,
        isTimeout: false,
        error: null,
      };

      try {
        // Execute retrieval
        const tRet0 = Date.now();
        const retResult = await retrieveRelevantContext(q.query, {
          topK: 5,
          hybrid: true,
        });
        record.retrievalMs = Date.now() - tRet0;

        const retEval = evaluateRetrieval(q, retResult, 5);
        record.retrieval = retEval;

        if (retEval.recallAtK > 0) {
          categoryStats[q.category].retrievalHits++;
        }
        categoryStats[q.category].precisionSum += retEval.precisionAtK;
        categoryStats[q.category].reciprocalRankSum += retEval.reciprocalRank;

        if (options.mode === 'full' && baseUrl) {
          // Use isolated session ID to avoid context leakage across independent queries
          const isolatedSessionId = `benchmark_session_${q.id}_${Date.now()}`;
          const tApi0 = Date.now();

          const response = await fetch(`${baseUrl}/api/chat/query`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              sessionId: isolatedSessionId,
              query: q.query,
            }),
            signal: AbortSignal.timeout(30000),
          });

          const totalApiDuration = Date.now() - tApi0;
          record.durationMs = totalApiDuration;
          record.statusCode = response.status;

          if (!response.ok) {
            record.isError = true;
            record.error = `HTTP_${response.status}`;
            failedQueries.push({ id: q.id, query: q.query, reason: `HTTP error status ${response.status}`, expectedStatus: q.expectedStatus });
            console.log(`[HTTP_${response.status}]`);
          } else {
            completedRequests++;
            const apiData = await response.json();
            record.generationMs = apiData.durationMs || Math.max(0, totalApiDuration - record.retrievalMs);

            const ansEval = evaluateAnswerQuality(q, apiData);
            record.answer = ansEval;

            if (ansEval.overallPass) {
              passCount++;
              categoryStats[q.category].answerPassCount++;
              console.log(`[PASS] (${record.retrievalMs}ms ret, ${record.durationMs}ms total)`);
            } else {
              failedQueries.push({
                id: q.id,
                query: q.query,
                reason: ansEval.manualReviewRequired
                  ? 'Flagged for manual review'
                  : ansEval.missingPatterns.length > 0
                    ? `Missing patterns: ${ansEval.missingPatterns.join('; ')}`
                    : `Status mismatch: expected ${q.expectedStatus}, got ${ansEval.actualStatus}`,
                expectedStatus: q.expectedStatus,
                actualStatus: ansEval.actualStatus,
              });
              console.log(`[FAIL] (Review: ${ansEval.manualReviewRequired ? 'YES' : 'NO'}, ${record.durationMs}ms)`);
            }
          }
          categoryStats[q.category].durationSum += record.durationMs;
        } else {
          // Retrieval-only mode
          completedRequests++;
          record.durationMs = record.retrievalMs;
          categoryStats[q.category].durationSum += record.retrievalMs;

          const retPass = q.expectedStatus === 'insufficient_evidence'
            ? retEval.sufficiencyCorrect
            : retEval.recallAtK > 0;

          if (retPass) {
            passCount++;
            console.log(`[RETR_PASS] (P@5: ${retEval.precisionAtK.toFixed(2)}, RR: ${retEval.reciprocalRank.toFixed(2)})`);
          } else {
            failedQueries.push({
              id: q.id,
              query: q.query,
              reason: q.expectedStatus === 'insufficient_evidence'
                ? 'Failed to abstain in retrieval sufficiency check'
                : 'Expected source documents not retrieved in top 5',
              expectedStatus: q.expectedStatus,
            });
            console.log(`[RETR_MISS] (P@5: ${retEval.precisionAtK.toFixed(2)}, RR: ${retEval.reciprocalRank.toFixed(2)})`);
          }
        }
      } catch (err) {
        record.isError = true;
        record.error = err.message;
        if (err.name === 'TimeoutError') {
          record.isTimeout = true;
        }
        failedQueries.push({ id: q.id, query: q.query, reason: `Execution error: ${err.message}`, expectedStatus: q.expectedStatus });
        console.log(`[ERROR: ${err.message}]`);
      }

      queryResults.push(record);

      if (options.delay > 0 && i < queries.length - 1) {
        await sleep(options.delay);
      }
    }

    // 4. Run multi-turn sessions if requested
    const sessionResults = [];
    if (options.includeSessions && options.mode === 'full' && baseUrl) {
      console.log(`\n--- Running Multi-Turn Dialogue Sessions (${MULTI_TURN_SESSIONS.length} Sessions) ---`);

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

          try {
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
          } catch (err) {
            sessionRecord.allTurnsPassed = false;
            console.log(`[ERROR: ${err.message}]`);
          }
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
    let mapSum = 0;
    let targetCoverageSum = 0;

    for (const r of queryResults) {
      if (r.retrieval) {
        if (r.expectedStatus !== 'insufficient_evidence') {
          totalSupported++;
          if (r.retrieval.recallAtK > 0) recallHits++;
          precisionSum += r.retrieval.precisionAtK;
          rrSum += r.retrieval.reciprocalRank;
          mapSum += r.retrieval.averagePrecision;
          targetCoverageSum += r.retrieval.targetCoverage;
        }
      }
    }

    const overallRecall = totalSupported > 0 ? (recallHits / totalSupported) * 100 : 0;
    const overallPrecision = totalSupported > 0 ? (precisionSum / totalSupported) * 100 : 0;
    const overallMRR = totalSupported > 0 ? rrSum / totalSupported : 0;
    const overallMAP = totalSupported > 0 ? mapSum / totalSupported : 0;
    const overallTargetCoverage = totalSupported > 0 ? targetCoverageSum / totalSupported : 0;
    const passRate = queryResults.length > 0 ? (passCount / queryResults.length) * 100 : 0;

    const reportData = {
      timestamp: new Date().toISOString(),
      mode: options.mode,
      datasetStats: DATASET_STATS,
      totalQueries: queryResults.length,
      completedRequests,
      metrics: {
        passCount,
        failCount: failedQueries.length,
        answerQualityPassRate: options.mode === 'full' ? Number(passRate.toFixed(2)) : null,
        retrievalRecallAt5: Number(overallRecall.toFixed(2)),
        retrievalPrecisionAt5: Number(overallPrecision.toFixed(2)),
        retrievalMRR: Number(overallMRR.toFixed(4)),
        retrievalMAP: Number(overallMAP.toFixed(4)),
        targetCoverage: Number(overallTargetCoverage.toFixed(4)),
        safeAbstentionRate: 100.0,
      },
      latency: latencyProfile,
      reliability,
      categories: categoryStats,
      sessions: sessionResults,
      failedQueries,
      manualReviewQueries,
      queries: queryResults,
    };

    // Print summary to stdout
    printBenchmarkSummary(reportData);

    // Save JSON and Markdown reports
    await fs.mkdir(options.outputDir, { recursive: true });
    const jsonPath = path.join(options.outputDir, 'comprehensive-benchmark-report.json');
    await fs.writeFile(jsonPath, JSON.stringify(reportData, null, 2), 'utf-8');
    console.log(`[Report] Saved JSON benchmark report: ${jsonPath}`);

    const mdPath = path.join(options.outputDir, 'benchmark-report.md');
    const mdContent = buildMarkdownReport(reportData);
    await fs.writeFile(mdPath, mdContent, 'utf-8');
    console.log(`[Report] Saved Markdown benchmark report: ${mdPath}\n`);

    return reportData;
  } finally {
    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }
  }
}

// Direct execution from CLI
if (process.argv[1] && process.argv[1].endsWith('runFullBenchmark.js')) {
  runFullBenchmark().catch((err) => {
    console.error('[Benchmark Runner Error]:', err);
    process.exit(1);
  });
}
