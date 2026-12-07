import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanText } from '../../src/chunking/cleaner.js';
import {
  createChunks,
  chunkDocuments,
  generateChunkId
} from '../../src/chunking/chunker.js';

test('Text Cleaning - Preserves Numeric Values, Currencies, and Table Pipes', () => {
  const dirtyText = `
  ## Portal Login

  Click Here
  Skip to content

  ## Fee Structure Fall 2026

  Tuition Fee per semester: PKR 85,000
  Admission Fee: Rs. 25,000
  Merit Scholarship: 50% discount for Intermediate Board score of 80% and above.
  Grading Scale: Grade A requires 85 Above with 4.0 GPA. Grade B requires 71-74 with 3.00 GPA.

  Program | Duration | Total Fee
  BSCS | 4 Years | PKR 680,000
  BBA | 4 Years | PKR 620,000

  Fall 2026
  Fall 2026
  Fall 2026

  [Back to top]
  Follow us on Facebook
`;

  const cleaned = cleanText(dirtyText);

  // Boilerplate lines must be eliminated
  assert.strictEqual(cleaned.includes('Click Here'), false);
  assert.strictEqual(cleaned.includes('Skip to content'), false);
  assert.strictEqual(cleaned.includes('[Back to top]'), false);
  assert.strictEqual(cleaned.includes('Follow us on Facebook'), false);

  // Consecutive duplicate lines collapsed
  const fallMatches = cleaned.match(/Fall 2026/g) || [];
  assert.ok(fallMatches.length <= 2, 'Consecutive repeated marquee lines must be collapsed');

  // Critical factual information must be 100% preserved
  assert.ok(cleaned.includes('PKR 85,000'), 'Fee PKR 85,000 must be preserved');
  assert.ok(cleaned.includes('Rs. 25,000'), 'Fee Rs. 25,000 must be preserved');
  assert.ok(cleaned.includes('50% discount'), 'Scholarship percentage 50% must be preserved');
  assert.ok(cleaned.includes('80% and above'), 'Eligibility percentage 80% must be preserved');
  assert.ok(cleaned.includes('4.0 GPA'), 'GPA 4.0 must be preserved');
  assert.ok(cleaned.includes('3.00 GPA'), 'GPA 3.00 must be preserved');

  // Table structure preserved
  assert.ok(cleaned.includes('Program | Duration | Total Fee'), 'Table header must be preserved');
  assert.ok(cleaned.includes('BSCS | 4 Years | PKR 680,000'), 'Table rows must be preserved');
});

test('Chunk Size and Semantic Boundary Splitting', () => {
  // Construct a document with 3 paragraphs (~400 chars each)
  const p1 = 'Indus University was chartered by the Government of Sindh in 2012. It provides higher education in computing and engineering.';
  const p2 = 'The Faculty of Computing and Information Technology offers BS in Computer Science and BS in Software Engineering accredited by HEC and NCEAC.';
  const p3 = 'Admission eligibility requires a minimum of 50% marks in Intermediate (HSSC Pre-Engineering) or equivalent qualification with Mathematics.';
  const p4 = 'Tuition fees can be paid in installments through Kuickpay or 1Link banking channels across Pakistan.';

  const fullText = `${p1}\n\n${p2}\n\n${p3}\n\n${p4}`;

  // Set chunkSize to 250 characters with 50 characters overlap
  const chunks = createChunks(fullText, {
    url: 'https://www.indus.edu.pk/programs.php',
    title: 'Academic Programs | Indus University',
    crawledAt: '2026-10-26T12:00:00.000Z'
  }, {
    chunkSize: 250,
    chunkOverlap: 50,
    minChunkLength: 40
  });

  assert.ok(chunks.length >= 3, `Expected at least 3 chunks, got ${chunks.length}`);

  // Each chunk must not grossly exceed the configured chunk size
  for (const chunk of chunks) {
    assert.ok(chunk.charCount > 0);
    assert.ok(chunk.text.length <= 320, `Chunk exceeds reasonable boundary: ${chunk.text.length}`);
  }
});

test('Chunk Overlap Verification Between Consecutive Chunks', () => {
  const p1 = 'First section detailing university policies on attendance and semester credits.';
  const p2 = 'Second section covering the grading criteria and examination conduct for midterms and finals.';
  const p3 = 'Third section covering grade appeals and final transcript issuance by controller of examinations.';

  const docText = `${p1}\n\n${p2}\n\n${p3}`;

  const chunks = createChunks(docText, {
    url: 'https://www.indus.edu.pk/examination.php',
    title: 'Examination Department | Indus University'
  }, {
    chunkSize: 120,
    chunkOverlap: 40,
    minChunkLength: 30
  });

  assert.ok(chunks.length >= 2, 'Should produce multiple overlapping chunks');

  // Consecutive chunks should have some shared vocabulary/text at boundaries
  for (let i = 1; i < chunks.length; i++) {
    const prevText = chunks[i - 1].text;
    const currText = chunks[i].text;
    // Overlap text from the end of prevText should appear at start of currText
    const prevWords = prevText.split(/\s+/).slice(-5);
    const hasOverlap = prevWords.some(word => word.length > 4 && currText.includes(word));
    assert.ok(hasOverlap, `Chunk ${i} should overlap with Chunk ${i - 1}`);
  }
});

test('Metadata and Stable Chunk ID Preservation', () => {
  const docText = 'Indus University Main Campus is located at ST-2D, Block-17, Gulshan-e-Iqbal, Adjacent to National Stadium, Karachi.\n\nEmail: admission@indus.edu.pk\nToll Free: 021 34801430-35';

  const metadata = {
    url: 'https://www.indus.edu.pk/contact.php',
    title: 'Keep In Touch | Indus University',
    crawledAt: '2026-10-26T12:22:50.000Z',
    docIndex: 5
  };

  const chunks = createChunks(docText, metadata, {
    chunkSize: 500,
    chunkOverlap: 100
  });

  assert.strictEqual(chunks.length, 1, 'Short contact page should remain a single chunk');
  const chunk = chunks[0];

  assert.strictEqual(chunk.sourceUrl, 'https://www.indus.edu.pk/contact.php');
  assert.strictEqual(chunk.title, 'Keep In Touch | Indus University');
  assert.strictEqual(chunk.crawledAt, '2026-10-26T12:22:50.000Z');
  assert.strictEqual(chunk.docIndex, 5);
  assert.strictEqual(chunk.chunkIndex, 0);
  assert.strictEqual(chunk.totalChunks, 1);
  assert.strictEqual(chunk.id, 'contact-php-chunk-0');
  assert.ok(chunk.charCount > 50);
  assert.ok(chunk.wordCount > 10);
});

test('Empty and Invalid Documents Handling', () => {
  assert.deepStrictEqual(createChunks('', { url: 'https://www.indus.edu.pk' }), []);
  assert.deepStrictEqual(createChunks('   \n\n  \t  ', { url: 'https://www.indus.edu.pk' }), []);
  assert.deepStrictEqual(createChunks(null, { url: 'https://www.indus.edu.pk' }), []);

  const { chunks, report } = chunkDocuments([
    { url: 'https://www.indus.edu.pk/empty1', title: 'Empty', text: '' },
    { url: 'https://www.indus.edu.pk/empty2', title: 'Empty2', text: '   ' }
  ]);

  assert.strictEqual(chunks.length, 0);
  assert.strictEqual(report.counts.emptyDocumentsSkipped, 2);
  assert.strictEqual(report.counts.totalChunks, 0);
});

test('Useful Short Pages Preservation Without Fragmentation', () => {
  const shortDoc = {
    url: 'https://www.indus.edu.pk/educationcity.php',
    title: 'Education City Gadap Karachi | Indus University',
    text: '## Education City Gadap Karachi\n\nCampus is Under Construction for the upcoming faculties.'
  };

  const chunks = createChunks(shortDoc.text, shortDoc, {
    chunkSize: 800,
    minChunkLength: 30
  });

  assert.strictEqual(chunks.length, 1, 'Useful short page must not be chopped into multiple pieces');
  assert.strictEqual(chunks[0].text.includes('Campus is Under Construction'), true);
  assert.strictEqual(chunks[0].totalChunks, 1);
});

test('Document Isolation - Separate Pages Are Never Merged', () => {
  const docA = {
    url: 'https://www.indus.edu.pk/pageA.php',
    title: 'Page A',
    text: 'Page A contains information exclusively about electrical engineering labs and courses.'
  };

  const docB = {
    url: 'https://www.indus.edu.pk/pageB.php',
    title: 'Page B',
    text: 'Page B contains information exclusively about business administration faculty and MBAs.'
  };

  const { chunks } = chunkDocuments([docA, docB]);

  assert.strictEqual(chunks.length, 2);
  assert.strictEqual(chunks[0].sourceUrl, 'https://www.indus.edu.pk/pageA.php');
  assert.strictEqual(chunks[0].text.includes('business administration'), false);

  assert.strictEqual(chunks[1].sourceUrl, 'https://www.indus.edu.pk/pageB.php');
  assert.strictEqual(chunks[1].text.includes('electrical engineering'), false);
});

test('Deduplication Within One Document', () => {
  const repeatingParagraph = 'Indus University offers higher education programmes accredited by HEC and chartered by the Sindh Assembly in 2012.';
  const middleParagraph = 'The Faculty of Computing and Information Technology provides BS and MS programmes in Computer Science and Software Engineering.';
  // Single document with non-consecutive repeating text block
  const docWithInternalDuplicate = {
    url: 'https://www.indus.edu.pk/overview.php',
    title: 'University Overview',
    text: `${repeatingParagraph}\n\n${middleParagraph}\n\n${repeatingParagraph}`
  };

  const { chunks, report } = chunkDocuments([docWithInternalDuplicate], {
    chunkSize: 150,
    chunkOverlap: 0,
    minChunkLength: 30
  });

  assert.strictEqual(chunks.length, 2, 'Document should produce 2 unique chunks, dropping the internal duplicate');
  assert.strictEqual(report.counts.duplicateChunksSkipped, 1);
});

test('Preservation of Shared Text Across Distinct URLs (HND Computing vs HND Fashion)', () => {
  const sharedParagraph = '## Global Career Opportunities\n\nDesigned with global industry input, Pearson Higher Nationals equip students with practical skills.';

  const docComputing = {
    url: 'https://www.indus.edu.pk/hnd-computing.php',
    title: 'HND Computing | Indus University',
    text: sharedParagraph
  };

  const docFashion = {
    url: 'https://www.indus.edu.pk/hnd-fashion.php',
    title: 'HND Fashion | Indus University',
    text: sharedParagraph
  };

  const { chunks, report } = chunkDocuments([docComputing, docFashion]);

  // Both distinct URLs must retain their chunk and URL attribution
  assert.strictEqual(chunks.length, 2, 'Shared text across different URLs must NOT be dropped');
  assert.strictEqual(report.counts.duplicateChunksSkipped, 0);

  assert.strictEqual(chunks[0].sourceUrl, 'https://www.indus.edu.pk/hnd-computing.php');
  assert.strictEqual(chunks[0].title, 'HND Computing | Indus University');

  assert.strictEqual(chunks[1].sourceUrl, 'https://www.indus.edu.pk/hnd-fashion.php');
  assert.strictEqual(chunks[1].title, 'HND Fashion | Indus University');
});

