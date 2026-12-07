/**
 * Multi-Turn Conversational Session Benchmark Runner (Feature 6)
 *
 * Evaluates context retention, profile accumulation, disambiguation,
 * topic switching, language continuity, and session isolation across
 * 5 realistic conversational scenarios.
 *
 * Usage:
 *   node tests/benchmark/runners/runMultiTurnBenchmark.js [options]
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';

import { MULTI_TURN_SESSIONS } from '../dataset/index.js';
import { evaluateAnswerQuality } from '../evaluators/answerEvaluator.js';
import { calculateDistribution } from '../evaluators/performanceEvaluator.js';
import app from '../../../src/app.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, '../../../');
const DEFAULT_REPORTS_DIR = path.join(PROJECT_ROOT, 'tests/benchmark/reports');

export async function runMultiTurnBenchmark(customOptions = {}) {
  const outputDir = customOptions.outputDir || DEFAULT_REPORTS_DIR;

  console.log(`\n================================================================================`);
  console.log(`MULTI-TURN CONVERSATIONAL SESSION BENCHMARK (Feature 6)`);
  console.log(`Total Sessions: ${MULTI_TURN_SESSIONS.length} | Scenarios: Follow-up, Disambiguation, Finder, Health, Topic Switching`);
  console.log(`================================================================================\n`);

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, resolve));
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;

  const sessionResults = [];
  const turnDurations = [];
  let totalTurns = 0;
  let passedTurns = 0;

  try {
    for (const session of MULTI_TURN_SESSIONS) {
      console.log(`[Scenario: ${session.sessionId}] ${session.description}`);

      const sessionRecord = {
        sessionId: session.sessionId,
        description: session.description,
        turns: [],
        allTurnsPassed: true,
      };

      for (const turn of session.turns) {
        totalTurns++;
        process.stdout.write(`  Turn ${turn.turnIndex}: "${turn.query}"... `);

        const t0 = Date.now();
        let apiData;
        let statusCode = 200;

        try {
          const res = await fetch(`${baseUrl}/api/chat/query`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              sessionId: session.sessionId,
              query: turn.query,
            }),
            signal: AbortSignal.timeout(30000),
          });

          statusCode = res.status;
          apiData = await res.json();
        } catch (err) {
          apiData = { status: 'error', answer: err.message };
        }

        const duration = Date.now() - t0;
        turnDurations.push(duration);

        const turnEval = evaluateAnswerQuality(
          {
            ...turn,
            category: 'Multi-Turn Session',
          },
          apiData
        );

        // Turn pass criteria: factual patterns satisfied and no error
        const passed = (turnEval.factualAccuracy || turnEval.statusCorrect) && statusCode === 200;
        if (passed) {
          passedTurns++;
        } else {
          sessionRecord.allTurnsPassed = false;
        }

        console.log(`[${passed ? 'PASS' : 'FAIL'}] (${duration}ms)`);

        sessionRecord.turns.push({
          turnIndex: turn.turnIndex,
          query: turn.query,
          expectedStatus: turn.expectedStatus,
          actualStatus: apiData?.status,
          activeProgram: apiData?.activeProgram,
          durationMs: duration,
          passed,
          factualAccuracy: turnEval.factualAccuracy,
          missingPatterns: turnEval.missingPatterns,
          answerPreview: apiData?.answer?.slice(0, 120),
        });
      }

      console.log(`  -> Session Status: ${sessionRecord.allTurnsPassed ? 'PASSED (Context Preserved)' : 'FAILED'}\n`);
      sessionResults.push(sessionRecord);
    }

    // Test session isolation: verify Session A context does NOT leak to Session B
    console.log(`[Session Isolation Test] Checking memory boundaries between independent session IDs...`);
    const sessionATest = `isolation_test_session_A_${Date.now()}`;
    const sessionBTest = `isolation_test_session_B_${Date.now()}`;

    // Session A sets context to BBA
    await fetch(`${baseUrl}/api/chat/query`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId: sessionATest, query: 'Tell me about BBA program' }),
    });

    // Session B asks elliptical follow-up "What is the fee?"
    // If context leaks, it would answer BBA. If isolated, it asks clarification or handles safely.
    const resB = await fetch(`${baseUrl}/api/chat/query`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId: sessionBTest, query: 'What is its fee?' }),
    });
    const dataB = await resB.json();

    const isolationPass = !dataB.answer?.toLowerCase().includes('bba') || dataB.needsClarification;
    console.log(`[Session Isolation Test] Result: ${isolationPass ? 'PASSED (Zero Context Leakage)' : 'FAILED (Leak Detected)'}\n`);

    const latencyStats = calculateDistribution(turnDurations);
    const passRate = totalTurns > 0 ? ((passedTurns / totalTurns) * 100).toFixed(1) : '0';

    const reportData = {
      timestamp: new Date().toISOString(),
      totalSessions: MULTI_TURN_SESSIONS.length,
      totalTurns,
      passedTurns,
      passRate: Number(passRate),
      isolationPassed: isolationPass,
      latencyStats,
      sessions: sessionResults,
    };

    // Save outputs
    await fs.mkdir(outputDir, { recursive: true });
    const jsonPath = path.join(outputDir, 'multi-turn-benchmark-report.json');
    await fs.writeFile(jsonPath, JSON.stringify(reportData, null, 2), 'utf-8');

    const mdPath = path.join(outputDir, 'multi-turn-report.md');
    const mdContent = `# Multi-Turn Conversational Benchmark Report

**Generated:** ${reportData.timestamp}  
**Total Dialogue Sessions:** ${reportData.totalSessions}  
**Total Conversational Turns:** ${reportData.totalTurns}  
**Pass Rate:** **${reportData.passRate}%** (${reportData.passedTurns}/${reportData.totalTurns} turns)  
**Session Isolation Test:** **${reportData.isolationPassed ? 'PASSED (Zero Cross-Talk)' : 'FAILED'}**  
**Mean Latency:** ${latencyStats.mean} ms (Median: ${latencyStats.median} ms, P95: ${latencyStats.p95} ms)  

---

## Session Details

${sessionResults
  .map(
    (s) => `### [${s.sessionId}] ${s.description}
- **Status:** ${s.allTurnsPassed ? 'PASSED' : 'FAILED'}
- **Turns Evaluated:** ${s.turns.length}

| Turn | Query | Expected Status | Actual Status | Active Program | Latency | Result |
| :---: | :--- | :---: | :---: | :--- | :---: | :---: |
${s.turns
  .map(
    (t) =>
      `| ${t.turnIndex} | \`${t.query}\` | \`${t.expectedStatus}\` | \`${t.actualStatus}\` | ${t.activeProgram || 'None'} | ${t.durationMs}ms | ${t.passed ? 'PASS' : 'FAIL'} |`
  )
  .join('\n')}
`
  )
  .join('\n\n')}

---

*Report automatically generated by IndusWEBAgent Multi-Turn Benchmark Runner.*
`;
    await fs.writeFile(mdPath, mdContent, 'utf-8');

    console.log(`[Report] Saved JSON multi-turn report: ${jsonPath}`);
    console.log(`[Report] Saved Markdown multi-turn report: ${mdPath}\n`);

    return reportData;
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

if (process.argv[1] && process.argv[1].endsWith('runMultiTurnBenchmark.js')) {
  runMultiTurnBenchmark().catch((err) => {
    console.error('[Multi-Turn Benchmark Error]:', err);
    process.exit(1);
  });
}
