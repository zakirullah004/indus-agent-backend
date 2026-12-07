/**
 * Task 8.7.8 Diagnostic Script
 * Fee Retrieval & LLM Reliability Diagnosis
 */

import fs from 'node:fs';
import path from 'node:path';
import { VectorStore } from '../src/vectorstore/index.js';
import { generateEmbedding } from '../src/embeddings/index.js';
import {
  retrieveRelevantContext,
  normalizeDegreeAliases,
  isProgramCatalogQuery,
  extractSpecificEntityTokens,
  evaluateEvidenceSufficiency,
  stemToken,
  INSTITUTIONAL_ANCHORS,
  GENERIC_ATTRIBUTES,
  QUERY_SYNONYMS,
} from '../src/retrieval/index.js';
import { generateAnswer } from '../src/generation/index.js';
import { LlmProvider } from '../src/generation/llmProvider.js';

async function runDiagnosis() {
  console.log('='.repeat(90));
  console.log('TASK 8.7.8: FEE RETRIEVAL & LLM RELIABILITY DIAGNOSIS');
  console.log('='.repeat(90));

  const store = new VectorStore();
  const col = await store.getCollection();
  const totalDocs = await col.count();
  console.log(`\n[ChromaDB Status] Collection: "${store.collectionName}", Total Docs: ${totalDocs}`);

  // =========================================================================
  // REQUIREMENT 1: Inspect ChromaDB collection for official fee information
  // =========================================================================
  console.log('\n' + '='.repeat(90));
  console.log('REQ 1: INSPECTING 623 INDEXED CHUNKS IN CHROMADB FOR FEE INFORMATION');
  console.log('='.repeat(90));

  const allChunks = await col.get({
    include: ['documents', 'metadatas'],
  });

  const feeRegex = /\b(fee|fees|tuition|dues|charges|pkr|rs\.?)\b/i;
  const chunksWithFee = [];

  for (let i = 0; i < allChunks.ids.length; i++) {
    const id = allChunks.ids[i];
    const doc = allChunks.documents[i] || '';
    const meta = allChunks.metadatas[i] || {};
    if (feeRegex.test(doc) || feeRegex.test(meta.title || '')) {
      chunksWithFee.push({
        id,
        title: meta.title,
        url: meta.sourceUrl,
        doc,
      });
    }
  }

  console.log(`Chunks containing fee-related keywords (fee/fees/tuition/dues/charges/pkr/rs): ${chunksWithFee.length} / ${allChunks.ids.length}`);
  chunksWithFee.forEach((item, idx) => {
    console.log(`\n--- Match #${idx + 1}: Chunk ID: ${item.id} ---`);
    console.log(`Title: ${item.title}`);
    console.log(`URL:   ${item.url}`);
    const lines = item.doc.split('\n').filter((l) => feeRegex.test(l));
    console.log(`Lines with fee keywords:`);
    lines.forEach((l) => console.log(`  > ${l.trim()}`));
    console.log(`Full chunk text preview (first 250 chars):\n  ${item.doc.slice(0, 250).replace(/\n/g, ' ')}...`);
  });

  // =========================================================================
  // REQUIREMENT 2: Check raw documents (approved website HTML pages)
  // =========================================================================
  console.log('\n' + '='.repeat(90));
  console.log('REQ 2: CHECKING APPROVED WEBSITE HTML PAGES IN RAW DATA');
  console.log('='.repeat(90));

  const rawDocsPath = path.resolve('./data/raw/documents.json');
  let rawDocs = [];
  if (fs.existsSync(rawDocsPath)) {
    rawDocs = JSON.parse(fs.readFileSync(rawDocsPath, 'utf-8'));
    console.log(`Loaded ${rawDocs.length} raw crawled documents from data/raw/documents.json`);
  } else {
    console.log('data/raw/documents.json NOT FOUND');
  }

  const rawDocsWithFee = [];
  for (const doc of rawDocs) {
    const content = doc.content || doc.text || doc.html || '';
    const title = doc.title || '';
    const url = doc.url || '';
    if (feeRegex.test(content) || feeRegex.test(title) || feeRegex.test(url)) {
      rawDocsWithFee.push({
        url,
        title,
        matchedIn: {
          url: feeRegex.test(url),
          title: feeRegex.test(title),
          content: feeRegex.test(content),
        },
        contentSnippet: content.slice(0, 300),
      });
    }
  }

  console.log(`Raw pages with fee keywords: ${rawDocsWithFee.length} / ${rawDocs.length}`);
  rawDocsWithFee.forEach((item, idx) => {
    console.log(`\n--- Raw Page #${idx + 1}: ${item.url} (${item.title}) ---`);
    console.log(`Matches in: ${JSON.stringify(item.matchedIn)}`);
    console.log(`Snippet: ${item.contentSnippet.replace(/\n/g, ' ')}...`);
  });

  // Also check if any crawled URLs or discovered links mention fee
  const crawlReportPath = path.resolve('./data/raw/crawl-report.json');
  if (fs.existsSync(crawlReportPath)) {
    const report = JSON.parse(fs.readFileSync(crawlReportPath, 'utf-8'));
    console.log('\nChecking crawl-report.json:');
    console.log('Discovered:', report.counts?.discovered, 'Attempted:', report.counts?.attempted, 'Successful:', report.counts?.successful);
  }

  // =========================================================================
  // REQUIREMENT 3 & 4: Trace each query through normalization, dense, lexical, ranking, sufficiency
  // =========================================================================
  console.log('\n' + '='.repeat(90));
  console.log('REQ 3 & 4: TRACING QUERIES (FEE QUERIES & COMPARISON QUERIES)');
  console.log('='.repeat(90));

  const queriesToTest = [
    // Fee queries
    'what is fees of bs se',
    'what is fee structure of bs',
    'what is fee of bs(se)',
    'fee of computing',
    // Comparison queries
    'What is the eligibility for BS Computer Science?',
    'who is vc of indus?',
    // LLM query
    'vc name?',
  ];

  for (const q of queriesToTest) {
    console.log('\n' + '-'.repeat(80));
    console.log(`QUERY: "${q}"`);
    console.log('-'.repeat(80));

    // 1. Normalization
    const norm = normalizeDegreeAliases(q);
    console.log(`  1. Normalization:`);
    console.log(`     Raw query:        "${q}"`);
    console.log(`     Normalized query: "${norm}"`);

    // 2. Tokenization & Entity Extraction
    const specificEntities = extractSpecificEntityTokens(norm);
    console.log(`  2. Entity Extraction:`);
    console.log(`     Specific Entities: ${JSON.stringify(specificEntities)}`);

    // Check query tokens
    const queryTokens = norm
      .toLowerCase()
      .replace(/[^a-z0-9\s-]/g, ' ')
      .split(/[\s-]+/)
      .filter((t) => t.length > 1);
    console.log(`     Tokens breakdown:`);
    queryTokens.forEach((t) => {
      const s = stemToken(t);
      const isAnchor = INSTITUTIONAL_ANCHORS.has(s);
      const isAttr = GENERIC_ATTRIBUTES.has(s);
      console.log(`       - "${t}" -> stem: "${s}", isAnchor: ${isAnchor}, isGenericAttr: ${isAttr}`);
    });

    // 3. Dense Embedding Query
    const hasInstitutionalAnchor = /\bindus\b|\biu\b/i.test(norm);
    const isCat = isProgramCatalogQuery(q);
    let embQuery;
    if (isCat) {
      embQuery = 'Programmes Offered: Undergraduate, Post-Graduate, Transnational, and Professional degree programs at Indus University';
    } else if (!hasInstitutionalAnchor && specificEntities.length === 0) {
      embQuery = `${norm} Indus University`;
    } else {
      embQuery = norm;
    }
    console.log(`  3. Dense Embedding Query: "${embQuery}" (hasAnchor: ${hasInstitutionalAnchor}, isCatalog: ${isCat})`);

    // 4. Retrieve Context (Hybrid: true, topK: 5, threshold: 0.48)
    const ret = await retrieveRelevantContext(q, {
      topK: 5,
      threshold: 0.48,
      hybrid: true,
    });

    console.log(`  4. Retrieval Output:`);
    console.log(`     Status:               ${ret.status}`);
    console.log(`     Confidence:           ${ret.confidence}`);
    console.log(`     IsSufficientEvidence: ${ret.isSufficientEvidence}`);
    console.log(`     Top Similarity:       ${ret.topSimilarity?.toFixed(4)} (Threshold: ${ret.threshold})`);
    console.log(`     Evidence Reason:      ${ret.evidenceReason}`);
    console.log(`     Evidence Details:     ${JSON.stringify(ret.evidenceDetails)}`);
    console.log(`     Matched Count:        ${ret.matchedCount}`);
    console.log(`     Total Candidates:     ${ret.totalRetrieved}`);

    console.log(`     Candidates (Top 5):`);
    ret.candidates?.slice(0, 5).forEach((c, idx) => {
      console.log(`       [${idx + 1}] ID: ${c.id} | Sim: ${c.similarity?.toFixed(4)} | Dist: ${c.distance?.toFixed(4)} | LexRank: ${c.lexicalRank} | RRF: ${c.rrfScore}`);
      console.log(`           Title: "${c.title}"`);
      console.log(`           URL:   ${c.sourceUrl}`);
      console.log(`           Text preview: "${c.text.slice(0, 120).replace(/\n/g, ' ')}..."`);
    });

    // Also run evaluateEvidenceSufficiency directly to see what happened
    const directSufficiency = evaluateEvidenceSufficiency(norm, ret.candidates || []);
    console.log(`     Direct evaluateEvidenceSufficiency:`, JSON.stringify(directSufficiency));

    // 5. Answer Generation
    console.log(`  5. Generate Answer Call:`);
    const gen = await generateAnswer({
      query: q,
      retrievalResult: ret,
    });
    console.log(`     Gen Status:        ${gen.status}`);
    console.log(`     Gen Model:         ${gen.model}`);
    console.log(`     Gen Error:         ${gen.error || 'none'}`);
    console.log(`     Gen Sufficiency:   ${gen.isSufficientEvidence}`);
    console.log(`     Gen EvidenceReason:${gen.evidenceReason}`);
    console.log(`     Answer Preview:    "${(gen.answer || '').slice(0, 180).replace(/\n/g, ' ')}..."`);
  }

  // =========================================================================
  // REQUIREMENT 5 & 6: Inspect LLM_UNAVAILABLE on 'vc name?'
  // =========================================================================
  console.log('\n' + '='.repeat(90));
  console.log('REQ 5 & 6: INSPECTING LLM_UNAVAILABLE ON "vc name?"');
  console.log('='.repeat(90));

  const provider = new LlmProvider();
  console.log(`Configured Provider: ${provider.provider}`);
  console.log(`Configured Model:    ${provider.model}`);
  console.log(`Base URL:            ${provider.baseUrl}`);
  console.log(`Has Gemini Key:      ${Boolean(provider.geminiApiKey)} (Length: ${provider.geminiApiKey?.length})`);

  const availability = await provider.isAvailable();
  console.log(`Provider isAvailable probe:`, availability);

  // Trace "vc name?" through retrieval step-by-step
  console.log('\n--- Step-by-step trace of "vc name?" vs "who is vc of indus?" ---');
  for (const q of ['vc name?', 'who is vc of indus?']) {
    console.log(`\nQuery: "${q}"`);
    const norm = normalizeDegreeAliases(q);
    const spec = extractSpecificEntityTokens(norm);
    console.log(`  Normalized: "${norm}", Specific Entities: ${JSON.stringify(spec)}`);
    const ret = await retrieveRelevantContext(q, { topK: 5, threshold: 0.48, hybrid: true });
    console.log(`  Retrieval: status=${ret.status}, sufficiency=${ret.isSufficientEvidence}, topSim=${ret.topSimilarity}, reason=${ret.evidenceReason}`);
    console.log(`  Results count: ${ret.results.length}, Candidates count: ${ret.candidates.length}`);
    if (ret.results.length > 0) {
      console.log(`  Top Result: id=${ret.results[0].id}, sim=${ret.results[0].similarity}, title="${ret.results[0].title}"`);
    }

    try {
      const gen = await generateAnswer({ query: q, retrievalResult: ret });
      console.log(`  Generation: status=${gen.status}, model=${gen.model}, error=${gen.error}`);
      console.log(`  Answer: "${gen.answer.slice(0, 200).replace(/\n/g, ' ')}"`);
    } catch (e) {
      console.log(`  Generation threw exception:`, e.name, e.message, e.code);
    }
  }
}

runDiagnosis().catch((err) => {
  console.error('Diagnostic failed:', err);
});
