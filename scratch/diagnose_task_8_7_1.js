import { retrieveRelevantContext, extractSpecificEntityTokens, evaluateEvidenceSufficiency, tokenizeAndExpandQuery, stemToken } from '../src/retrieval/index.js';
import { generateAnswer } from '../src/generation/index.js';
import { VectorStore } from '../src/vectorstore/index.js';
import fs from 'node:fs/promises';

async function diagnose() {
  console.log('=== TASK 8.7.1 COMPREHENSIVE DIAGNOSIS ===\n');

  // 1. Inspect chunks in data/processed/chunks.json
  const rawChunks = JSON.parse(await fs.readFile('./data/processed/chunks.json', 'utf8'));
  console.log(`Total indexed chunks in chunks.json: ${rawChunks.length}`);

  // Search for BS SE / Software Engineering in chunks
  const seChunks = rawChunks.filter(c => 
    /software engineering|bsse|bs-se|\bbs se\b/i.test(c.text) || 
    /software engineering|bsse|bs-se|\bbs se\b/i.test(c.title)
  );
  console.log(`\n--- Chunks mentioning Software Engineering / BSSE / BS SE: ${seChunks.length} ---`);
  seChunks.slice(0, 5).forEach((c, i) => {
    console.log(`[Chunk ${i+1}] ID: ${c.id}, Title: "${c.title}", URL: ${c.sourceUrl}`);
    console.log(`Preview: ${c.text.slice(0, 250).replace(/\n/g, ' ')}...`);
  });

  // Search for Computing department head / chairperson / HOD / Dean
  const compHeadChunks = rawChunks.filter(c =>
    (/computing|computer science/i.test(c.text) || /computing|computer science/i.test(c.title)) &&
    (/head|chairperson|hod|dean|incharge|in-charge|director/i.test(c.text) || /head|chairperson|hod|dean|incharge|in-charge|director/i.test(c.title))
  );
  console.log(`\n--- Chunks mentioning Computing AND Head/Chairperson/HOD/Dean: ${compHeadChunks.length} ---`);
  compHeadChunks.forEach((c, i) => {
    console.log(`[CompHead Chunk ${i+1}] ID: ${c.id}, Title: "${c.title}", URL: ${c.sourceUrl}`);
    console.log(`Text segment matching:`);
    const lines = c.text.split('\n').filter(l => /head|chairperson|hod|dean|computing|computer/i.test(l));
    console.log(lines.slice(0, 5).join(' | '));
  });

  // Search for Computing faculty pages
  const compFacultyChunks = rawChunks.filter(c =>
    /computing/i.test(c.sourceUrl) || /computing/i.test(c.title) || /faculty of computing/i.test(c.text)
  );
  console.log(`\n--- Chunks from Computing faculty / department: ${compFacultyChunks.length} ---`);
  compFacultyChunks.slice(0, 5).forEach((c, i) => {
    console.log(`[CompFaculty Chunk ${i+1}] ID: ${c.id}, Title: "${c.title}", URL: ${c.sourceUrl}`);
  });

  // Search for "programs offered" or program lists
  const programChunks = rawChunks.filter(c =>
    /program|programme|undergraduate|postgraduate|degree/i.test(c.title) ||
    /programs offered/i.test(c.text)
  );
  console.log(`\n--- Chunks matching programs / programs offered: ${programChunks.length} ---`);
  const uniqueProgramUrls = [...new Set(programChunks.map(c => c.sourceUrl))];
  console.log('Unique program URLs:', uniqueProgramUrls);

  // 2. Specific test queries
  const testQueries = [
    // Issue 1 queries
    'i want to take admission in bs se',
    'BS Software Engineering admission requirements',
    'BSSE eligibility criteria',
    'minimum marks required for BSSE',
    'How can I get admission in BS Software Engineering at Indus?',
    'What are the eligibility criteria for BS Software Engineering at Indus University?',
    // Issue 2 queries
    'who is the head of computing department',
    'head of computing department',
    'dean faculty of computing',
    'chairperson computing department',
    // Issue 3 queries
    'program offered in indus',
    'programs offered at Indus University',
    'what programs are offered at Indus University',
    'list of undergraduate programs',
    // Issue 4 reference queries (working)
    'Who is the current Vice Chancellor of Indus University?',
    'Where is Indus University located?'
  ];

  console.log('\n======================================================');
  console.log('=== RUNNING RETRIEVAL-ONLY & GENERATION TESTS ===');
  console.log('======================================================\n');

  for (const q of testQueries) {
    console.log(`\n>>> QUERY: "${q}"`);
    const specificTokens = extractSpecificEntityTokens(q);
    console.log(`Specific Entity Tokens extracted: [${specificTokens.join(', ')}]`);

    try {
      const retrieval = await retrieveRelevantContext(q, { topK: 5, hybrid: true });
      console.log(`Retrieval Status: ${retrieval.status}`);
      console.log(`Confidence: ${retrieval.confidence}`);
      console.log(`Is Sufficient Evidence: ${retrieval.isSufficientEvidence}`);
      console.log(`Evidence Reason: ${retrieval.evidenceReason}`);
      console.log(`Evidence Details:`, JSON.stringify(retrieval.evidenceDetails));
      console.log(`Top Similarity: ${retrieval.topSimilarity}`);
      console.log(`Candidates retrieved count: ${retrieval.candidates?.length || 0}`);
      console.log(`Filtered results count: ${retrieval.results?.length || 0}`);
      console.log(`Sources count: ${retrieval.sources?.length || 0}`);
      
      console.log('Top Chunks:');
      const chunksToShow = (retrieval.results?.length > 0 ? retrieval.results : retrieval.candidates || []).slice(0, 3);
      chunksToShow.forEach((c, idx) => {
        console.log(`  #${idx+1} [Sim: ${c.similarity}, DenseRank: ${c.denseRank}, LexRank: ${c.lexicalRank}, RRF: ${c.rrfScore}]`);
        console.log(`      Title: "${c.title}"`);
        console.log(`      URL: ${c.sourceUrl}`);
        console.log(`      Snippet: ${c.text.slice(0, 150).replace(/\n/g, ' ')}...`);
      });

      // Try grounded generation
      const gen = await generateAnswer({
        query: q,
        retrievalResult: retrieval,
      });
      console.log(`Generation Status: ${gen.status}`);
      console.log(`Generation Answer Preview: ${gen.answer.slice(0, 200).replace(/\n/g, ' ')}...`);
      console.log(`Cited Sources: ${gen.citedSources?.map(s => s.url).join(', ') || 'none'}`);
    } catch (err) {
      console.error(`Error processing "${q}":`, err.message);
    }
  }
}

diagnose().catch(console.error);
