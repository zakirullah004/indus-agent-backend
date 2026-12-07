/**
 * Task 8.7.17 — Multi-Turn Live Conversation & Guided Admission Assistance Verification
 */

import app from '../../src/app.js';
import fs from 'node:fs';
import path from 'node:path';

async function runLiveMultiTurnTest() {
  console.log('========================================================================');
  console.log('TASK 8.7.17 — MULTI-TURN CONVERSATION & GUIDED ADMISSION ASSISTANCE TEST');
  console.log('========================================================================\n');

  const server = app.listen(0);
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;
  const sessionId = `live_session_eval_${Date.now()}`;

  const turns = [
    {
      turn: 1,
      query: 'Mujhe admission lena hai.',
      description: 'Incomplete admission intent (missing program)',
      expectedClarification: true,
    },
    {
      turn: 2,
      query: 'BS Software Engineering',
      description: 'Program specification answering prior clarification',
      expectedClarification: false,
    },
    {
      turn: 3,
      query: 'Iska criteria kya hai?',
      description: 'Elliptical criteria follow-up with pronoun "iska"',
      expectedClarification: false,
    },
    {
      turn: 4,
      query: 'Iski fee kitni hai?',
      description: 'Elliptical fee follow-up with pronoun "iski"',
      expectedClarification: false,
    },
    {
      turn: 5,
      query: 'Aur scholarship?',
      description: 'Elliptical scholarship follow-up',
      expectedClarification: false,
    },
    {
      turn: 6,
      query: 'Apply kaise karun?',
      description: 'Elliptical application process follow-up',
      expectedClarification: false,
    },
  ];

  const results = [];

  try {
    for (const t of turns) {
      console.log('------------------------------------------------------------------------');
      console.log(`[TURN ${t.turn}/6] User Query: "${t.query}"`);
      console.log(`Intent/Role: ${t.description}`);
      console.log('------------------------------------------------------------------------');

      const startTime = Date.now();
      const res = await fetch(`${baseUrl}/api/chat/query`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId,
          query: t.query,
        }),
      });

      const data = await res.json();
      const durationMs = Date.now() - startTime;

      console.log(`>> Response Status: ${res.status}`);
      console.log(`>> Contextualized Query: ${data.contextualizedQuery || '(none / direct)'}`);
      console.log(`>> Active Program: ${data.activeProgram || '(none)'}`);
      console.log(`>> Needs Clarification: ${Boolean(data.needsClarification)}`);
      console.log(`>> Grounded Status: ${data.status}`);
      console.log(`>> Model Used: ${data.model}`);
      console.log(`\n>> ASSISTANT ANSWER:\n${data.answer}\n`);

      results.push({
        turn: t.turn,
        query: t.query,
        contextualizedQuery: data.contextualizedQuery || null,
        activeProgram: data.activeProgram || null,
        needsClarification: Boolean(data.needsClarification),
        status: data.status,
        model: data.model,
        answer: data.answer,
        durationMs,
      });
    }

    const reportPath = path.resolve('./data/processed/task_8_7_17_conversation_report.json');
    fs.mkdirSync(path.dirname(reportPath), { recursive: true });
    fs.writeFileSync(reportPath, JSON.stringify(results, null, 2), 'utf-8');
    console.log(`Full multi-turn transcript report saved to: ${reportPath}`);
  } finally {
    server.close();
  }
}

runLiveMultiTurnTest().catch((err) => {
  console.error('[Live Test Error]:', err);
  process.exit(1);
});

