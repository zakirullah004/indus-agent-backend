/**
 * Task 8.7.5 Comprehensive Diagnostic Script
 */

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

async function diagnose() {
  console.log('='.repeat(80));
  console.log('TASK 8.7.5: DIAGNOSIS OF PROGRAM RETRIEVAL REGRESSION & CAMPUSES / VC');
  console.log('='.repeat(80));

  const store = new VectorStore();
  const col = await store.getCollection();
  const totalDocs = await col.count();
  console.log(`\n[ChromaDB Collection Status] Total Docs: ${totalDocs}`);

  // 1. Trace the failing queries and comparison query
  const targetQueries = [
    'undergraduate degree ma konse programs ha',
    'programs konse offered hotein ha indus ma',
    'program offered in indus',
    'Where are Indus University campuses located?',
    'Who is the Vice Chancellor of Indus University?',
  ];

  console.log('\n' + '-'.repeat(80));
  console.log('1. TRACING QUERIES THROUGH PIPELINE STAGES');
  console.log('-'.repeat(80));

  for (const q of targetQueries) {
    console.log(`\n>>> QUERY: "${q}"`);

    // Stage A: Normalization
    const norm = normalizeDegreeAliases(q);
    console.log(`  [A. Normalization] Output: "${norm}"`);

    // Stage B: Tokenization & Entity Extraction
    const specificEntities = extractSpecificEntityTokens(q);
    console.log(`  [B. Specific Entities] Extracted: ${JSON.stringify(specificEntities)}`);

    // Stage C: Catalog Query Check
    const isCat = isProgramCatalogQuery(q);
    console.log(`  [C. isProgramCatalogQuery] Result: ${isCat}`);

    // Stage D: Dense Embedding Query Text
    const hasInstitutionalAnchor = /\bindus\b|\biu\b/i.test(norm);
    let embQuery;
    if (isCat) {
      embQuery = 'Programmes Offered: Undergraduate, Post-Graduate, Transnational, and Professional degree programs at Indus University';
    } else if (!hasInstitutionalAnchor && specificEntities.length === 0) {
      embQuery = `${norm} Indus University`;
    } else {
      embQuery = norm;
    }
    console.log(`  [D. Embedding Query String] "${embQuery}"`);

    // Stage E: Full Retrieval Call
    const ret = await retrieveRelevantContext(q, {
      topK: 5,
      threshold: 0.48,
      hybrid: true,
    });
    console.log(`  [E. Retrieval Result]`);
    console.log(`    Status:                ${ret.status}`);
    console.log(`    Confidence:            ${ret.confidence}`);
    console.log(`    IsSufficientEvidence:  ${ret.isSufficientEvidence}`);
    console.log(`    Top Similarity:        ${ret.topSimilarity?.toFixed(4)}`);
    console.log(`    Evidence Reason:       ${ret.evidenceReason}`);
    console.log(`    Evidence Details:      ${JSON.stringify(ret.evidenceDetails)}`);
    console.log(`    Total Retrieved:       ${ret.totalRetrieved} (Candidates) | Matched: ${ret.matchedCount}`);
    console.log(`    Top 3 Candidates:`);
    ret.candidates?.slice(0, 3).forEach((c, i) => {
      console.log(`      [${i + 1}] sim: ${c.similarity?.toFixed(4)}, url: ${c.sourceUrl}, title: "${c.title}"`);
    });

    // Stage F: Answer Generation Call
    const gen = await generateAnswer({
      query: q,
      retrievalResult: ret,
    });
    console.log(`  [F. Generation Result]`);
    console.log(`    Status:                ${gen.status}`);
    console.log(`    Model:                 ${gen.model}`);
    console.log(`    Answer Snippet:        "${(gen.answer || '').slice(0, 160).replace(/\n/g, ' ')}..."`);
    console.log(`    Cited Sources:         ${JSON.stringify(gen.citedSources?.map((s) => s.url) || [])}`);
  }

  // 2. Verify course.php content in ChromaDB
  console.log('\n' + '-'.repeat(80));
  console.log('2. VERIFYING course.php IN CHROMADB COLLECTION');
  console.log('-'.repeat(80));

  const courseChunks = await col.get({
    where: { sourceUrl: 'https://www.indus.edu.pk/course.php' },
    include: ['documents', 'metadatas'],
  });
  console.log(`course.php chunks found: ${courseChunks.ids.length}`);
  courseChunks.ids.forEach((id, idx) => {
    const meta = courseChunks.metadatas[idx];
    const doc = courseChunks.documents[idx];
    console.log(`  Chunk [${id}] - Title: "${meta.title}", chunkIndex: ${meta.chunkIndex}, len: ${doc.length}`);
    console.log(`    Snippet: "${doc.slice(0, 150).replace(/\n/g, ' ')}..."`);
  });

  // 3. Inspect campus location content in ChromaDB
  console.log('\n' + '-'.repeat(80));
  console.log('3. INSPECTING CAMPUS LOCATION CHUNKS IN CHROMADB');
  console.log('-'.repeat(80));

  // Query for campus / location
  const campusRes = await col.get({
    include: ['documents', 'metadatas'],
  });
  const campusMatches = [];
  campusRes.ids.forEach((id, idx) => {
    const doc = campusRes.documents[idx] || '';
    const meta = campusRes.metadatas[idx] || {};
    const lower = doc.toLowerCase();
    if (lower.includes('campus') || lower.includes('campuses') || lower.includes('gulshan') || lower.includes('clifton')) {
      campusMatches.push({ id, title: meta.title, url: meta.sourceUrl, doc });
    }
  });
  console.log(`Total chunks mentioning campus/campuses: ${campusMatches.length}`);
  // Check if multiple campuses are mentioned in website text
  const multiCampusMentions = campusMatches.filter((m) => {
    const l = m.doc.toLowerCase();
    return l.includes('sub campus') || l.includes('campuses') || l.includes('clifton') || l.includes('karachi');
  });
  console.log(`Chunks with plural campus / sub-campus / location mentions: ${multiCampusMentions.length}`);
  multiCampusMentions.slice(0, 5).forEach((m) => {
    console.log(`  Chunk [${m.id}] (${m.url}): "${m.doc.slice(0, 200).replace(/\n/g, ' ')}..."`);
  });

  // 4. Inspect Vice Chancellor evidence in ChromaDB
  console.log('\n' + '-'.repeat(80));
  console.log('4. INSPECTING VICE CHANCELLOR EVIDENCE & NAMING CONSISTENCY');
  console.log('-'.repeat(80));

  const vcMatches = [];
  campusRes.ids.forEach((id, idx) => {
    const doc = campusRes.documents[idx] || '';
    const meta = campusRes.metadatas[idx] || {};
    const lower = doc.toLowerCase();
    if (lower.includes('vice chancellor') || lower.includes('vice-chancellor') || lower.includes('vc')) {
      vcMatches.push({ id, title: meta.title, url: meta.sourceUrl, doc });
    }
  });
  console.log(`Total chunks mentioning Vice Chancellor: ${vcMatches.length}`);
  vcMatches.forEach((m) => {
    console.log(`  Chunk [${m.id}] - Title: "${m.title}", URL: ${m.url}`);
    // extract line mentioning VC
    const lines = m.doc.split('\n').filter((l) => /vice.?chancellor/i.test(l));
    lines.forEach((l) => console.log(`    Line: "${l.trim()}"`));
  });
}

diagnose().catch((e) => {
  console.error('Diagnostic error:', e);
  process.exit(1);
});
