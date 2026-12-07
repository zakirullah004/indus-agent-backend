import { retrieveRelevantContext } from '../../src/retrieval/index.js';
import { contextualizeQuery } from '../../src/retrieval/context.js';
import { generateAnswer } from '../../src/generation/index.js';

async function runLivePipeline(query, history = []) {
  const { contextualizedQuery, activeProgram, isFollowUp } = contextualizeQuery(query, history);

  const retrievalResult = await retrieveRelevantContext(contextualizedQuery, {
    topK: 5,
    hybrid: true,
  });

  const generationResult = await generateAnswer({
    query,
    contextualizedQuery,
    history,
    retrievalResult,
    options: {
      provider: 'gemini',
      timeoutMs: 45000,
    },
  });

  return {
    query,
    contextualizedQuery,
    activeProgram,
    isFollowUp,
    retrievalResult,
    generationResult,
  };
}

async function main() {
  console.log('========================================================================');
  console.log('TASK 8.7.13 LIVE END-TO-END EVALUATION SUITE');
  console.log('========================================================================\n');

  const liveResults = [];

  // ==========================================================================
  // SCENARIO 1: Multi-Turn Conversation with Elliptical Follow-ups & Topic Switch
  // ==========================================================================
  console.log('>>> [SCENARIO 1] Multi-Turn Thread: BSSE Fee -> Total -> Registration -> BBA -> Campus Location\n');

  const history = [];

  // Turn 1: BSSE Fee
  console.log('Turn 1: "What is the fee of BSSE?"');
  const t1 = await runLivePipeline('What is the fee of BSSE?', history);
  console.log('Answer:\n' + t1.generationResult.answer);
  console.log('Status:', t1.generationResult.status, '| Cited Sources:', t1.generationResult.citedSources.length);
  console.log('------------------------------------------------------------------------\n');
  history.push({ role: 'user', content: 'What is the fee of BSSE?' });
  history.push({ role: 'assistant', content: t1.generationResult.answer });
  liveResults.push({ turn: 1, query: 'What is the fee of BSSE?', status: t1.generationResult.status, answer: t1.generationResult.answer });

  // Turn 2: Total kitni hogi? (Follow-up)
  console.log('Turn 2: "Total kitni hogi?"');
  const t2 = await runLivePipeline('Total kitni hogi?', history);
  console.log('Contextualized query:', t2.contextualizedQuery);
  console.log('Active Program:', t2.activeProgram);
  console.log('Answer:\n' + t2.generationResult.answer);
  console.log('Status:', t2.generationResult.status);
  console.log('------------------------------------------------------------------------\n');
  history.push({ role: 'user', content: 'Total kitni hogi?' });
  history.push({ role: 'assistant', content: t2.generationResult.answer });
  liveResults.push({ turn: 2, query: 'Total kitni hogi?', status: t2.generationResult.status, answer: t2.generationResult.answer });

  // Turn 3: Registration bhi add karo (Additional Charges Follow-up)
  console.log('Turn 3: "Registration bhi add karo"');
  const t3 = await runLivePipeline('Registration bhi add karo', history);
  console.log('Contextualized query:', t3.contextualizedQuery);
  console.log('Answer:\n' + t3.generationResult.answer);
  console.log('Status:', t3.generationResult.status);
  console.log('------------------------------------------------------------------------\n');
  history.push({ role: 'user', content: 'Registration bhi add karo' });
  history.push({ role: 'assistant', content: t3.generationResult.answer });
  liveResults.push({ turn: 3, query: 'Registration bhi add karo', status: t3.generationResult.status, answer: t3.generationResult.answer });

  // Turn 4: Context switch to BBA
  console.log('Turn 4: "What about BBA?"');
  const t4 = await runLivePipeline('What about BBA?', history);
  console.log('Active Program:', t4.activeProgram);
  console.log('Answer:\n' + t4.generationResult.answer);
  console.log('Status:', t4.generationResult.status);
  console.log('------------------------------------------------------------------------\n');
  history.push({ role: 'user', content: 'What about BBA?' });
  history.push({ role: 'assistant', content: t4.generationResult.answer });
  liveResults.push({ turn: 4, query: 'What about BBA?', status: t4.generationResult.status, answer: t4.generationResult.answer });

  // Turn 5: Topic switch to Campus Location
  console.log('Turn 5: "Where is the campus located?"');
  const t5 = await runLivePipeline('Where is the campus located?', history);
  console.log('Is topic switch?:', !t5.activeProgram);
  console.log('Answer:\n' + t5.generationResult.answer);
  console.log('Status:', t5.generationResult.status);
  console.log('------------------------------------------------------------------------\n');
  liveResults.push({ turn: 5, query: 'Where is the campus located?', status: t5.generationResult.status, answer: t5.generationResult.answer });

  // ==========================================================================
  // SCENARIO 2: Standalone Fee Calculation for DPT (189 Credit Hours)
  // ==========================================================================
  console.log('>>> [SCENARIO 2] Standalone Calculation: Doctor of Physical Therapy (DPT)\n');
  const dpt = await runLivePipeline('What is the total tuition fee for Doctor of Physical Therapy (DPT)?');
  console.log('Answer:\n' + dpt.generationResult.answer);
  console.log('Status:', dpt.generationResult.status);
  console.log('------------------------------------------------------------------------\n');
  liveResults.push({ query: 'DPT Total Fee', status: dpt.generationResult.status, answer: dpt.generationResult.answer });

  // ==========================================================================
  // SCENARIO 3: Missing Information Handling (MS Management Science)
  // ==========================================================================
  console.log('>>> [SCENARIO 3] Missing Credit Hours Handling: MS Management Science\n');
  const ms = await runLivePipeline('What is the total fee of MS Management Science?');
  console.log('Answer:\n' + ms.generationResult.answer);
  console.log('Status:', ms.generationResult.status);
  console.log('------------------------------------------------------------------------\n');
  liveResults.push({ query: 'MS Management Science', status: ms.generationResult.status, answer: ms.generationResult.answer });

  // ==========================================================================
  // SCENARIO 4: Roman Urdu Natural Query Variations
  // ==========================================================================
  console.log('>>> [SCENARIO 4] Roman Urdu Variations\n');
  const ru1 = await runLivePipeline('140 credit hours ki total fees kitni hain?');
  console.log('140 credit hours ki total fees kitni hain?:\n' + ru1.generationResult.answer);
  console.log('Status:', ru1.generationResult.status);
  console.log('------------------------------------------------------------------------\n');
  liveResults.push({ query: '140 credit hours ki total fees kitni hain?', status: ru1.generationResult.status, answer: ru1.generationResult.answer });

  const ru2 = await runLivePipeline('registration fees kitni ha');
  console.log('registration fees kitni ha:\n' + ru2.generationResult.answer);
  console.log('Status:', ru2.generationResult.status);
  console.log('------------------------------------------------------------------------\n');
  liveResults.push({ query: 'registration fees kitni ha', status: ru2.generationResult.status, answer: ru2.generationResult.answer });

  // Save report
  import('fs').then((fs) => {
    fs.writeFileSync('./data/processed/task_8_7_13_live_report.json', JSON.stringify(liveResults, null, 2), 'utf8');
    console.log('Report saved to ./data/processed/task_8_7_13_live_report.json');
  });
}

main().catch((err) => {
  console.error('Fatal live test failure:', err);
  process.exit(1);
});
