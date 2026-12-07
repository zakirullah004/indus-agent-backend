import test from 'node:test';
import assert from 'node:assert/strict';
import {
  retrieveRelevantContext,
  convertDistanceToSimilarity,
  classifyConfidence,
  extractSources,
  normalizeDegreeAliases,
  isProgramCatalogQuery,
  isFeeQuery,
} from '../../src/retrieval/index.js';
import { VectorStore } from '../../src/vectorstore/index.js';
import { generateAnswer } from '../../src/generation/index.js';

test('Retrieval Module - Metric Conversion (Squared L2 to Cosine Similarity)', () => {
  // Exact match: distance 0 -> similarity 1.0
  assert.strictEqual(convertDistanceToSimilarity(0, 'l2'), 1.0);

  // Orthogonal vectors: distance 2.0 -> similarity 0.0
  assert.strictEqual(convertDistanceToSimilarity(2.0, 'l2'), 0.0);

  // Opposite vectors: distance 4.0 -> similarity -1.0
  assert.strictEqual(convertDistanceToSimilarity(4.0, 'l2'), -1.0);

  // Typical empirical distance (e.g., 0.969772 -> ~0.5151)
  const converted = convertDistanceToSimilarity(0.969772, 'l2');
  assert.strictEqual(Number(converted.toFixed(4)), 0.5151);

  // Cosine distance space support: distance = 1 - sim
  assert.strictEqual(convertDistanceToSimilarity(0.2, 'cosine'), 0.8);
  assert.strictEqual(convertDistanceToSimilarity(0.0, 'cosine'), 1.0);

  // Invalid or non-finite inputs
  assert.strictEqual(convertDistanceToSimilarity(NaN), 0);
  assert.strictEqual(convertDistanceToSimilarity(null), 0);
  assert.strictEqual(convertDistanceToSimilarity(undefined), 0);
});

test('Retrieval Module - Confidence Classification', () => {
  assert.strictEqual(classifyConfidence(0.75, 0.48), 'high');
  assert.strictEqual(classifyConfidence(0.65, 0.48), 'high');
  assert.strictEqual(classifyConfidence(0.58, 0.48), 'medium');
  assert.strictEqual(classifyConfidence(0.50, 0.48), 'medium');
  assert.strictEqual(classifyConfidence(0.48, 0.48), 'low');
  assert.strictEqual(classifyConfidence(0.40, 0.48), 'insufficient');
  assert.strictEqual(classifyConfidence(0.15, 0.48), 'insufficient');
  assert.strictEqual(classifyConfidence(NaN, 0.48), 'insufficient');
});

test('Retrieval Module - Empty and Invalid Questions Validation', async () => {
  // Non-string inputs must throw TypeError
  await assert.rejects(
    async () => retrieveRelevantContext(null),
    { name: 'TypeError', message: 'Query must be a non-empty string' }
  );

  await assert.rejects(
    async () => retrieveRelevantContext(undefined),
    { name: 'TypeError', message: 'Query must be a non-empty string' }
  );

  await assert.rejects(
    async () => retrieveRelevantContext(12345),
    { name: 'TypeError', message: 'Query must be a non-empty string' }
  );

  await assert.rejects(
    async () => retrieveRelevantContext({ text: 'query' }),
    { name: 'TypeError', message: 'Query must be a non-empty string' }
  );

  await assert.rejects(
    async () => retrieveRelevantContext(['query']),
    { name: 'TypeError', message: 'Query must be a non-empty string' }
  );

  // Empty string or whitespace-only must throw Error
  await assert.rejects(
    async () => retrieveRelevantContext(''),
    /cannot be empty or contain only whitespace/
  );

  await assert.rejects(
    async () => retrieveRelevantContext('     '),
    /cannot be empty or contain only whitespace/
  );

  await assert.rejects(
    async () => retrieveRelevantContext('\n\t  \r\n'),
    /cannot be empty or contain only whitespace/
  );
});

test('Retrieval Module - Embedding Errors Handling', async () => {
  const failingEmbedder = async () => {
    throw new Error('Local ONNX runtime out of memory');
  };

  await assert.rejects(
    async () => retrieveRelevantContext('Valid query text', { embeddingFunction: failingEmbedder }),
    /Failed to generate query embedding: Local ONNX runtime out of memory/
  );
});

test('Retrieval Module - ChromaDB Connection Failures Handling', async () => {
  const disconnectedStore = {
    assertConnection: async () => {
      throw new Error('ChromaDB server is not reachable at http://localhost:8000');
    },
    queryByVector: async () => [],
  };

  const dummyEmbedder = async () => new Array(384).fill(0.01);

  await assert.rejects(
    async () =>
      retrieveRelevantContext('Who is the Vice Chancellor?', {
        vectorStore: disconnectedStore,
        embeddingFunction: dummyEmbedder,
      }),
    /ChromaDB server is not reachable/
  );
});

test('Retrieval Module - Result Metadata Preservation', async () => {
  const mockChunks = [
    {
      id: 'mock_criteria_chunk_7',
      document: 'Bachelor of Science Software Engineering (BSSE) requires 50% in HSSC Pre-Engineering.',
      distance: 0.62, // sim = 1 - 0.62/2 = 0.69
      metadata: {
        sourceUrl: 'https://www.indus.edu.pk/criteria.php',
        title: 'General Admissions Criteria | Indus University',
        chunkIndex: 7,
        totalChunks: 15,
        docIndex: 3,
        crawledAt: '2026-10-26T12:00:00.000Z',
        contentHash: 'hash987654321',
      },
    },
  ];

  const mockStore = {
    assertConnection: async () => true,
    queryByVector: async () => mockChunks,
  };

  const dummyEmbedder = async () => new Array(384).fill(0.01);

  const result = await retrieveRelevantContext('BS Software Engineering criteria', {
    vectorStore: mockStore,
    embeddingFunction: dummyEmbedder,
    threshold: 0.48,
  });

  assert.strictEqual(result.status, 'supported');
  assert.strictEqual(result.isSufficientEvidence, true);
  assert.strictEqual(result.confidence, 'high');
  assert.strictEqual(result.results.length, 1);

  const chunk = result.results[0];
  assert.strictEqual(chunk.id, 'mock_criteria_chunk_7');
  assert.strictEqual(chunk.text, mockChunks[0].document);
  assert.strictEqual(chunk.sourceUrl, 'https://www.indus.edu.pk/criteria.php');
  assert.strictEqual(chunk.title, 'General Admissions Criteria | Indus University');
  assert.strictEqual(chunk.chunkIndex, 7);
  assert.strictEqual(chunk.docIndex, 3);
  assert.strictEqual(chunk.crawledAt, '2026-10-26T12:00:00.000Z');
  assert.strictEqual(chunk.contentHash, 'hash987654321');
  assert.strictEqual(chunk.distance, 0.62);
  assert.strictEqual(chunk.similarity, 0.69);

  // Citations extraction verification
  assert.strictEqual(result.sources.length, 1);
  assert.strictEqual(result.sources[0].url, 'https://www.indus.edu.pk/criteria.php');
  assert.strictEqual(result.sources[0].title, 'General Admissions Criteria | Indus University');
  assert.strictEqual(result.sources[0].chunkCount, 1);
  assert.strictEqual(result.sources[0].highestSimilarity, 0.69);
});

test('Retrieval Module - Result Limits (topK)', async () => {
  let capturedTopK = null;
  const mockStore = {
    assertConnection: async () => true,
    queryByVector: async (vector, topK) => {
      capturedTopK = topK;
      return [];
    },
  };

  const dummyEmbedder = async () => new Array(384).fill(0.01);

  // Test explicit topK = 3
  await retrieveRelevantContext('Fee structure', {
    topK: 3,
    vectorStore: mockStore,
    embeddingFunction: dummyEmbedder,
  });
  assert.strictEqual(capturedTopK, 3);

  // Test explicit limit = 7
  await retrieveRelevantContext('Fee structure', {
    limit: 7,
    vectorStore: mockStore,
    embeddingFunction: dummyEmbedder,
  });
  assert.strictEqual(capturedTopK, 7);

  // Test default topK is 5
  await retrieveRelevantContext('Fee structure', {
    vectorStore: mockStore,
    embeddingFunction: dummyEmbedder,
  });
  assert.strictEqual(capturedTopK, 5);
});

test('Retrieval Module - Weak or Irrelevant Search Results', async () => {
  const weakChunks = [
    {
      id: 'unrelated_chunk_1',
      document: 'Annual sports gala was celebrated with cricket and badminton tournaments.',
      distance: 1.65, // sim = 1 - 1.65/2 = 0.175 (far below 0.48 threshold)
      metadata: {
        sourceUrl: 'https://www.indus.edu.pk/sports.php',
        title: 'Sports Events | Indus University',
        chunkIndex: 0,
      },
    },
    {
      id: 'unrelated_chunk_2',
      document: 'Cafeteria provides nutritious snacks and refreshments.',
      distance: 1.70, // sim = 1 - 1.70/2 = 0.15
      metadata: {
        sourceUrl: 'https://www.indus.edu.pk/campus-life.php',
        title: 'Campus Life | Indus University',
        chunkIndex: 1,
      },
    },
  ];

  const mockStore = {
    assertConnection: async () => true,
    queryByVector: async () => weakChunks,
  };

  const dummyEmbedder = async () => new Array(384).fill(0.01);

  const result = await retrieveRelevantContext('What is the syllabus for PhD Quantum Propulsion?', {
    vectorStore: mockStore,
    embeddingFunction: dummyEmbedder,
    threshold: 0.48,
    filterByThreshold: true,
  });

  assert.strictEqual(result.status, 'insufficient_evidence');
  assert.strictEqual(result.isSufficientEvidence, false);
  assert.strictEqual(result.confidence, 'insufficient');
  assert.strictEqual(result.matchedCount, 0);
  assert.strictEqual(result.results.length, 0, 'No weak chunks should be returned as relevant results');
  assert.strictEqual(result.candidates.length, 2, 'Candidates array should still preserve raw retrieved items for diagnosis');
  assert.strictEqual(result.sources.length, 0, 'No citations should be generated for filtered-out weak results');
});

test('Retrieval Module - Live ChromaDB End-to-End Test (Vice Chancellor Query)', async () => {
  const store = new VectorStore();
  const isAlive = await store.isAlive();
  if (!isAlive) {
    // Skip live assertion if ChromaDB happens not to be running in CI
    return;
  }

  const result = await retrieveRelevantContext('Who is the current Vice Chancellor of Indus University?', {
    topK: 5,
    threshold: 0.48,
  });

  assert.strictEqual(result.status, 'supported');
  assert.strictEqual(result.isSufficientEvidence, true);
  assert.ok(result.topSimilarity >= 0.65, `Expected high similarity >= 0.65, got ${result.topSimilarity}`);
  assert.strictEqual(result.confidence, 'high');
  assert.ok(result.results.length >= 1);

  // Top result should be from vicechancellor.php
  const topResult = result.results[0];
  assert.ok(
    topResult.sourceUrl.includes('vicechancellor.php'),
    `Expected top result from vicechancellor.php, got ${topResult.sourceUrl}`
  );
  assert.ok(result.sources.some((s) => s.url.includes('vicechancellor.php')));
});

test('Retrieval Module - Regression: Admissions Email Address Fact Retrieval', async () => {
  const store = new VectorStore();
  const isAlive = await store.isAlive();
  if (!isAlive) return;

  const result = await retrieveRelevantContext('What is the admissions email address?', {
    topK: 5,
    threshold: 0.48,
  });

  assert.strictEqual(result.status, 'supported');
  assert.strictEqual(result.isSufficientEvidence, true);
  assert.ok(result.topSimilarity >= 0.48);

  // Top result is faq.php chunk containing official admissions email
  const topCandidate = result.candidates[0];
  assert.ok(topCandidate.sourceUrl.includes('faq.php'));
  assert.ok(
    topCandidate.text.includes('admissions@indus.edu.pk'),
    'Expected admissions email to be present in top retrieved chunk'
  );
  assert.ok(result.sources.some((s) => s.url.includes('faq.php')));
});

test('Retrieval Module - Regression: Source Attribution Integrity and Deduplication', () => {
  const sampleResults = [
    {
      sourceUrl: 'https://www.indus.edu.pk/fee.php',
      title: 'Fee Structure',
      similarity: 0.72,
      distance: 0.56,
    },
    {
      sourceUrl: 'https://www.indus.edu.pk/fee.php', // Duplicate URL
      title: 'Fee Structure',
      similarity: 0.65,
      distance: 0.70,
    },
    {
      sourceUrl: 'https://www.indus.edu.pk/criteria.php',
      title: 'Criteria',
      similarity: 0.68,
      distance: 0.64,
    },
    {
      sourceUrl: '', // Invalid / empty URL
      title: 'Unknown',
      similarity: 0.80,
    },
    {
      sourceUrl: null, // Null URL
      title: 'Null',
      similarity: 0.90,
    },
  ];

  const sources = extractSources(sampleResults);

  // Must deduplicate to exactly 2 valid sources
  assert.strictEqual(sources.length, 2);

  // Must sort by highestSimilarity descending
  assert.strictEqual(sources[0].url, 'https://www.indus.edu.pk/fee.php');
  assert.strictEqual(sources[0].highestSimilarity, 0.72);
  assert.strictEqual(sources[0].lowestDistance, 0.56);
  assert.strictEqual(sources[0].chunkCount, 2);

  assert.strictEqual(sources[1].url, 'https://www.indus.edu.pk/criteria.php');
  assert.strictEqual(sources[1].highestSimilarity, 0.68);
  assert.strictEqual(sources[1].chunkCount, 1);
});

test('Retrieval Module - Regression: Multi-chunk Vice Chancellor Full Name Retention', async () => {
  const store = new VectorStore();
  const isAlive = await store.isAlive();
  if (!isAlive) return;

  const result = await retrieveRelevantContext('Who is the current Vice Chancellor of Indus University?', {
    topK: 5,
  });

  // Verify that top candidates include the chunk containing the full name
  const candidateWithFullName = result.candidates.find((c) =>
    c.text.includes('Prof. Dr. Engr. Asim ur Rehman')
  );
  assert.ok(
    candidateWithFullName,
    'Expected candidate chunks to contain the full name "Prof. Dr. Engr. Asim ur Rehman"'
  );
  assert.ok(candidateWithFullName.sourceUrl.includes('vicechancellor.php'));
  assert.strictEqual(candidateWithFullName.id, 'vicechancellor-php-chunk-3');
});

test('Retrieval Module - Regression: Campus Address Fact Retrieval Post Title-Aware Rebuild', async () => {
  const store = new VectorStore();
  const isAlive = await store.isAlive();
  if (!isAlive) return;

  const result = await retrieveRelevantContext('What is the campus address of Indus University?', {
    topK: 5,
    threshold: 0.48,
  });

  assert.strictEqual(result.status, 'supported');
  assert.strictEqual(result.isSufficientEvidence, true);
  assert.ok(result.topSimilarity >= 0.60);

  // Address evidence must be present in top candidate chunks
  const chunkWithAddress = result.candidates.find(
    (c) => c.text.includes('ST-2D') && c.text.includes('Gulshan-e-Iqbal')
  );
  assert.ok(
    chunkWithAddress,
    'Expected top candidates to contain physical address ST-2D, Block-17, Gulshan-e-Iqbal'
  );
  assert.ok(
    chunkWithAddress.sourceUrl.includes('faq.php') || chunkWithAddress.sourceUrl.includes('contact.php')
  );
});

test('Retrieval Module - Regression: Admissions Office Phone Retrieval Post Title-Aware Rebuild', async () => {
  const store = new VectorStore();
  const isAlive = await store.isAlive();
  if (!isAlive) return;

  const result = await retrieveRelevantContext('What is the phone number of Indus University admission office?', {
    topK: 5,
    threshold: 0.48,
  });

  assert.strictEqual(result.status, 'supported');
  assert.strictEqual(result.isSufficientEvidence, true);
  assert.ok(result.topSimilarity >= 0.60);

  // Top result should be from faq.php containing official phone roster
  const topCandidate = result.candidates[0];
  assert.ok(topCandidate.sourceUrl.includes('faq.php'));
  assert.ok(
    topCandidate.text.includes('111-400-300') || topCandidate.text.includes('34801430'),
    'Expected admission office phone number to be present in top retrieved chunk'
  );
});

test('Retrieval Module - Regression: BS Software Engineering Eligibility Criteria Retrieval', async () => {
  const store = new VectorStore();
  const isAlive = await store.isAlive();
  if (!isAlive) return;

  const result = await retrieveRelevantContext('What are the BS Software Engineering eligibility requirements at Indus University?', {
    topK: 5,
    threshold: 0.48,
  });

  assert.strictEqual(result.status, 'supported');
  assert.strictEqual(result.isSufficientEvidence, true);
  assert.ok(result.topSimilarity >= 0.60);

  const criteriaChunk = result.candidates.find(
    (c) => c.sourceUrl.includes('criteria.php') && c.text.includes('50%')
  );
  assert.ok(criteriaChunk, 'Expected criteria.php chunk containing 50% minimum requirement');
  assert.ok(result.sources.some((s) => s.url.includes('criteria.php')));
});

test('Retrieval Module - Regression: Fee Structure and Tuition Policy Retrieval', async () => {
  const store = new VectorStore();
  const isAlive = await store.isAlive();
  if (!isAlive) return;

  const result = await retrieveRelevantContext('What is the fee structure of Indus University?', {
    topK: 5,
    threshold: 0.48,
  });

  assert.strictEqual(result.status, 'supported');
  assert.strictEqual(result.isSufficientEvidence, true);
  assert.ok(result.topSimilarity >= 0.65);

  const feeChunk = result.candidates.find((c) => c.sourceUrl.includes('fee.php'));
  assert.ok(feeChunk, 'Expected fee.php chunk in top candidates');
  assert.ok(result.sources.some((s) => s.url.includes('fee.php')));
});

test('Retrieval Module - Regression: Examination Grading Scale and Policy Retrieval', async () => {
  const store = new VectorStore();
  const isAlive = await store.isAlive();
  if (!isAlive) return;

  const result = await retrieveRelevantContext('What is the examination grading scale of Indus University?', {
    topK: 5,
    threshold: 0.48,
  });

  assert.strictEqual(result.status, 'supported');
  assert.strictEqual(result.isSufficientEvidence, true);
  assert.ok(result.topSimilarity >= 0.50);

  const examChunk = result.candidates.find((c) => c.sourceUrl.includes('examination.php'));
  assert.ok(examChunk, 'Expected examination.php chunk in top candidates');
  assert.ok(result.sources.some((s) => s.url.includes('examination.php')));
});

test('Retrieval Module - Regression: Rejection of Nonexistent Program (PhD in Quantum Computing)', async () => {
  const store = new VectorStore();
  const isAlive = await store.isAlive();
  if (!isAlive) return;

  const result = await retrieveRelevantContext(
    'Can you provide the syllabus and admission requirements for the PhD in Quantum Computing program?',
    {
      topK: 5,
      threshold: 0.48,
    }
  );

  assert.strictEqual(result.status, 'insufficient_evidence');
  assert.strictEqual(result.isSufficientEvidence, false);
  assert.strictEqual(result.confidence, 'insufficient');
  assert.ok(result.topSimilarity < 0.48, `Expected top similarity < 0.48, got ${result.topSimilarity}`);
});

test('Retrieval Module - Hybrid RRF Retrieval and Source Diversity', async () => {
  const store = new VectorStore();
  const isAlive = await store.isAlive();
  if (!isAlive) return;

  const result = await retrieveRelevantContext('What is the address of Indus University?', {
    topK: 5,
    threshold: 0.48,
    hybrid: true,
  });

  assert.strictEqual(result.status, 'supported');
  assert.strictEqual(result.isSufficientEvidence, true);
  assert.ok(result.candidates.length <= 5);

  // Verify that candidate objects contain RRF score and lexical rank
  const topCandidate = result.candidates[0];
  assert.ok(typeof topCandidate.rrfScore === 'number', 'Expected rrfScore on hybrid candidate');
  assert.ok(typeof topCandidate.lexicalRank === 'number', 'Expected lexicalRank on hybrid candidate');
  assert.ok(typeof topCandidate.similarity === 'number', 'Expected cosine similarity preserved');

  // Verify source diversity: no URL appears more than 2 times in top results
  const urlCounts = new Map();
  for (const c of result.candidates) {
    urlCounts.set(c.sourceUrl, (urlCounts.get(c.sourceUrl) || 0) + 1);
  }
  for (const [url, count] of urlCounts.entries()) {
    assert.ok(count <= 2, `Expected at most 2 chunks per URL, got ${count} for ${url}`);
  }
});

test('Retrieval Module - Negative Testing: Nonexistent Unpublished Facility Rejection at Threshold', async () => {
  const store = new VectorStore();
  const isAlive = await store.isAlive();
  if (!isAlive) return;

  const result = await retrieveRelevantContext(
    'Where is the Olympic-size indoor swimming pool and ice skating rink located on campus?',
    {
      topK: 5,
      threshold: 0.48,
      hybrid: true,
    }
  );

  assert.strictEqual(result.status, 'insufficient_evidence');
  assert.strictEqual(result.isSufficientEvidence, false);
  assert.strictEqual(result.confidence, 'insufficient');
  assert.ok(result.topSimilarity < 0.48, `Expected top similarity < 0.48, got ${result.topSimilarity}`);
  assert.strictEqual(result.results.length, 0);
});

test('Retrieval Module - Strict Threshold Enforcement on Returned Results', async () => {
  const store = new VectorStore();
  const isAlive = await store.isAlive();
  if (!isAlive) return;

  const result = await retrieveRelevantContext('What is the admissions email address?', {
    topK: 5,
    threshold: 0.48,
    hybrid: true,
    filterByThreshold: true,
  });

  assert.strictEqual(result.status, 'supported');
  assert.strictEqual(result.isSufficientEvidence, true);
  assert.ok(result.results.length >= 1, 'Expected at least 1 result');
  // Every single chunk returned in results MUST strictly satisfy similarity >= threshold (0.48)
  for (const chunk of result.results) {
    assert.ok(
      chunk.similarity >= 0.48,
      `Expected chunk similarity >= 0.48, got ${chunk.similarity} for chunk ${chunk.id}`
    );
  }
});

test('Retrieval Module - Evidence Sufficiency Rejection for Nonexistent Named Scholarship', async () => {
  const store = new VectorStore();
  const isAlive = await store.isAlive();
  if (!isAlive) return;

  const result = await retrieveRelevantContext(
    'How can I apply for the Elon Musk Mars Exploration Scholarship at Indus University?',
    {
      topK: 5,
      threshold: 0.48,
      hybrid: true,
    }
  );

  assert.strictEqual(result.status, 'insufficient_evidence');
  assert.strictEqual(result.isSufficientEvidence, false);
  assert.strictEqual(result.results.length, 0);
  assert.ok(result.evidenceReason.includes('Official website index does not contain evidence for specific entity/terms'));
  assert.ok(result.evidenceDetails.missingTokens.includes('elon'));
});

test('Retrieval Module - Evidence Sufficiency Rejection for Nonexistent International Branch Location', async () => {
  const store = new VectorStore();
  const isAlive = await store.isAlive();
  if (!isAlive) return;

  const result = await retrieveRelevantContext(
    'What are the office hours of the Indus University international branch campus in London, UK?',
    {
      topK: 5,
      threshold: 0.48,
      hybrid: true,
    }
  );

  assert.strictEqual(result.status, 'insufficient_evidence');
  assert.strictEqual(result.isSufficientEvidence, false);
  assert.strictEqual(result.results.length, 0);
  assert.ok(result.evidenceReason.includes('Official website index does not contain evidence for specific entity/terms'));
  assert.ok(result.evidenceDetails.missingTokens.includes('london'));
});

test('Retrieval Module - Regression: Address-Query Phrasing Sensitivity Multi-Paraphrase Test', async () => {
  const store = new VectorStore();
  const isAlive = await store.isAlive();
  if (!isAlive) return;

  const addressParaphrases = [
    'What is the complete campus address?',
    'Where is the campus located?',
    'Can you tell me the campus address?',
    'What is the address?',
  ];

  for (const q of addressParaphrases) {
    const result = await retrieveRelevantContext(q, {
      topK: 5,
      threshold: 0.48,
      hybrid: true,
    });

    assert.strictEqual(result.status, 'supported', `Expected "${q}" to be supported`);
    assert.strictEqual(result.isSufficientEvidence, true, `Expected sufficient evidence for "${q}"`);
    assert.ok(
      result.topSimilarity >= 0.55,
      `Expected top similarity >= 0.55 for "${q}", got ${result.topSimilarity}`
    );
    assert.ok(result.results.length > 0, `Expected retrieved results for "${q}"`);

    // Verify presence of official campus address in retrieved candidates
    const hasAddressSnippet = result.results.some(
      (r) =>
        r.text.includes('ST-2D') ||
        r.text.includes('Block-17') ||
        r.text.includes('Gulshan-e-Iqbal')
    );
    assert.ok(hasAddressSnippet, `Expected address snippet in retrieved results for "${q}"`);
  }
});

test('Retrieval Module - Regression: Negative Campus Location Rejection (London Branch Campus Paraphrases)', async () => {
  const store = new VectorStore();
  const isAlive = await store.isAlive();
  if (!isAlive) return;

  const negativeLocationQueries = [
    'What is the complete campus address in London?',
    'Where is the London campus located?',
    'What are the office hours of the Indus University international branch campus in London, UK?',
  ];

  for (const q of negativeLocationQueries) {
    const result = await retrieveRelevantContext(q, {
      topK: 5,
      threshold: 0.48,
      hybrid: true,
    });

    assert.strictEqual(
      result.status,
      'insufficient_evidence',
      `Expected "${q}" to be rejected as insufficient_evidence`
    );
    assert.strictEqual(result.isSufficientEvidence, false);
    assert.strictEqual(result.results.length, 0);
    assert.ok(
      result.evidenceReason.includes('Official website index does not contain evidence for specific entity/terms') ||
        result.evidenceReason.includes('below threshold')
    );
  }
});

test('Retrieval Module - Regression: Vice Chancellor Official Evidence Retrieval From Board of Governors', async () => {
  const store = new VectorStore();
  const isAlive = await store.isAlive();
  if (!isAlive) return;

  const result = await retrieveRelevantContext('Who is the Vice Chancellor of Indus University?', {
    topK: 5,
    threshold: 0.48,
    hybrid: true,
  });

  assert.strictEqual(result.status, 'supported');
  assert.strictEqual(result.isSufficientEvidence, true);
  assert.ok(result.results.length >= 2);

  // Both the dedicated message page and Board of Governors roster must be retrieved
  const hasViceChancellorMsg = result.results.some((r) => r.sourceUrl.includes('vicechancellor.php'));
  const hasBogRoster = result.results.some((r) => r.sourceUrl.includes('bog.php'));

  assert.ok(hasViceChancellorMsg, 'Expected vicechancellor.php in retrieved evidence');
  assert.ok(hasBogRoster, 'Expected bog.php in retrieved evidence to support full official legal name');

  const bogChunk = result.results.find((r) => r.sourceUrl.includes('bog.php'));
  assert.ok(
    bogChunk.text.includes('Prof Dr. Engr. Asim ur Rehman Khan'),
    'Expected BOG chunk to contain "Prof Dr. Engr. Asim ur Rehman Khan"'
  );
});

test('Retrieval Module - Regression: BS Software Engineering Percentage Eligibility Retention', async () => {
  const store = new VectorStore();
  const isAlive = await store.isAlive();
  if (!isAlive) return;

  const result = await retrieveRelevantContext(
    'What are the eligibility criteria for BS Software Engineering at Indus University?',
    {
      topK: 5,
      threshold: 0.48,
      hybrid: true,
    }
  );

  assert.strictEqual(result.status, 'supported');
  assert.strictEqual(result.isSufficientEvidence, true);

  const criteriaChunk = result.results.find(
    (r) => r.sourceUrl.includes('criteria.php') && r.text.includes('50%')
  );
  assert.ok(
    criteriaChunk,
    'Expected criteria.php chunk containing explicit 50% minimum criteria in top results'
  );
  assert.ok(
    criteriaChunk.text.includes('Bachelor of Science Software Engineering') ||
      criteriaChunk.text.includes('BSSE') ||
      criteriaChunk.text.includes('Pre-Engineering'),
    'Expected criteria text to preserve program and requirement association'
  );
});

test('Retrieval Module - Task 8.7.2 Normalization and Catalog Query Helpers', () => {
  // Degree alias normalization
  assert.strictEqual(
    normalizeDegreeAliases('i want to take admission in bs se'),
    'i want to take admission in BS Software Engineering BSSE'
  );
  assert.strictEqual(
    normalizeDegreeAliases('admission in bs-se program'),
    'admission in BS Software Engineering BSSE program'
  );
  assert.strictEqual(
    normalizeDegreeAliases('what is the fee for bs cs?'),
    'what is the fee for BS Computer Science BSCS?'
  );
  assert.strictEqual(
    normalizeDegreeAliases('eligibility for bs it'),
    'eligibility for BS Information Technology BSIT'
  );

  // Broad catalog query detection
  assert.strictEqual(isProgramCatalogQuery('program offered in indus'), true);
  assert.strictEqual(isProgramCatalogQuery('programmes offered at Indus University'), true);
  assert.strictEqual(isProgramCatalogQuery('what programs are offered at Indus University'), true);
  assert.strictEqual(isProgramCatalogQuery('list of undergraduate programs'), true);
  assert.strictEqual(isProgramCatalogQuery('what courses are offered at Indus'), true);

  // Single-major specific queries MUST NOT be treated as broad catalog queries
  assert.strictEqual(isProgramCatalogQuery('BS Software Engineering admission requirements'), false);
  assert.strictEqual(isProgramCatalogQuery('BSSE eligibility criteria'), false);
  assert.strictEqual(isProgramCatalogQuery('PhD in Quantum Computing program requirements'), false);
});

test('Retrieval Module - Task 8.7.2 Regression: "i want to take admission in bs se"', async () => {
  const store = new VectorStore();
  const isAlive = await store.isAlive();
  if (!isAlive) return;

  const result = await retrieveRelevantContext('i want to take admission in bs se', {
    topK: 5,
    threshold: 0.48,
    hybrid: true,
  });

  assert.strictEqual(result.status, 'supported');
  assert.strictEqual(result.isSufficientEvidence, true);
  assert.ok(result.topSimilarity >= 0.48, `Expected top similarity >= 0.48, got ${result.topSimilarity}`);
  assert.ok(result.results.length > 0, 'Expected results for conversational BS SE admission query');

  const criteriaChunk = result.results.find((r) => r.sourceUrl.includes('criteria.php'));
  assert.ok(criteriaChunk, 'Expected criteria.php in retrieved chunks for BS SE admission query');
  assert.ok(result.sources.some((s) => s.url.includes('criteria.php')), 'Expected criteria.php in sources');
});

test('Retrieval Module - Task 8.7.2 Regression: "BS Software Engineering admission requirements" & "BSSE eligibility criteria"', async () => {
  const store = new VectorStore();
  const isAlive = await store.isAlive();
  if (!isAlive) return;

  // Query 1
  const res1 = await retrieveRelevantContext('BS Software Engineering admission requirements', {
    topK: 5,
    threshold: 0.48,
    hybrid: true,
  });
  assert.strictEqual(res1.status, 'supported');
  assert.strictEqual(res1.isSufficientEvidence, true);
  assert.ok(res1.sources.some((s) => s.url.includes('criteria.php')));

  // Query 2
  const res2 = await retrieveRelevantContext('BSSE eligibility criteria', {
    topK: 5,
    threshold: 0.48,
    hybrid: true,
  });
  assert.strictEqual(res2.status, 'supported');
  assert.strictEqual(res2.isSufficientEvidence, true);
  assert.ok(res2.sources.some((s) => s.url.includes('criteria.php')));
});

test('Retrieval Module - Task 8.7.2 Regression: "minimum marks required for BSSE"', async () => {
  const store = new VectorStore();
  const isAlive = await store.isAlive();
  if (!isAlive) return;

  const result = await retrieveRelevantContext('minimum marks required for BSSE', {
    topK: 5,
    threshold: 0.48,
    hybrid: true,
  });

  assert.strictEqual(result.status, 'supported');
  assert.strictEqual(result.isSufficientEvidence, true);
  assert.ok(result.topSimilarity >= 0.48);

  const criteriaChunk = result.results.find(
    (r) => r.sourceUrl.includes('criteria.php') && r.text.includes('50%')
  );
  assert.ok(criteriaChunk, 'Expected criteria.php chunk containing 50% minimum marks requirement');
});

test('Retrieval Module - Task 8.7.2 Regression: "program offered in indus" & "programmes offered at Indus University"', async () => {
  const store = new VectorStore();
  const isAlive = await store.isAlive();
  if (!isAlive) return;

  // Query 1: American spelling
  const res1 = await retrieveRelevantContext('program offered in indus', {
    topK: 5,
    threshold: 0.48,
    hybrid: true,
  });
  assert.strictEqual(res1.status, 'supported');
  assert.strictEqual(res1.isSufficientEvidence, true);
  assert.ok(res1.topSimilarity >= 0.48);
  assert.ok(
    res1.results.some((r) => r.sourceUrl.includes('course.php')),
    'Expected master course catalog (course.php) in top results for "program offered in indus"'
  );
  assert.ok(res1.sources.some((s) => s.url.includes('course.php')));

  // Query 2: British/Pakistani spelling with university name
  const res2 = await retrieveRelevantContext('programmes offered at Indus University', {
    topK: 5,
    threshold: 0.48,
    hybrid: true,
  });
  assert.strictEqual(res2.status, 'supported');
  assert.strictEqual(res2.isSufficientEvidence, true);
  assert.ok(res2.topSimilarity >= 0.48);
  assert.ok(
    res2.results.some((r) => r.sourceUrl.includes('course.php')),
    'Expected master course catalog (course.php) in top results for "programmes offered at Indus University"'
  );
  assert.ok(res2.sources.some((s) => s.url.includes('course.php')));
});

test('Retrieval Module - Task 8.7.2 Regression: "who is the head of computing department" preserves safe abstention', async () => {
  const store = new VectorStore();
  const isAlive = await store.isAlive();
  if (!isAlive) return;

  const result = await retrieveRelevantContext('who is the head of computing department', {
    topK: 5,
    threshold: 0.48,
    hybrid: true,
  });

  // Retrieved context comes from official department page
  assert.ok(result.results.some((r) => r.sourceUrl.includes('fcit.php')));

  // Generate answer with mock LLM or generation logic to verify safe abstention behavior:
  // When evidence does not state the head, the system must not fabricate or cite internal audit attendee lists
  const genResult = await generateAnswer({
    query: 'who is the head of computing department',
    retrievalResult: result,
    options: {
      llmProvider: {
        generate: async () => ({
          text: 'The requested information could not be verified from the official Indus University website.',
          model: 'mock-llm',
          durationMs: 5,
        }),
      },
    },
  });

  assert.strictEqual(genResult.status, 'insufficient_evidence');
  assert.strictEqual(genResult.isSufficientEvidence, false);
  assert.ok(
    genResult.answer.toLowerCase().includes('could not be verified') ||
      genResult.answer.toLowerCase().includes('no sufficient evidence')
  );
});

test('Retrieval Module - Task 8.7.2 Regression: "Does Indus University have a campus in London?" retains safe rejection', async () => {
  const store = new VectorStore();
  const isAlive = await store.isAlive();
  if (!isAlive) return;

  const result = await retrieveRelevantContext('Does Indus University have a campus in London?', {
    topK: 5,
    threshold: 0.48,
    hybrid: true,
  });

  assert.strictEqual(result.status, 'insufficient_evidence');
  assert.strictEqual(result.isSufficientEvidence, false);
  assert.strictEqual(result.results.length, 0, 'Sub-threshold or ungrounded results must be filtered out');
  assert.ok(
    result.evidenceReason.includes('london'),
    `Expected evidence reason to cite missing entity "london", got: ${result.evidenceReason}`
  );
});

test('Retrieval Module - Task 8.7.6 Regression: Roman Urdu "undergraduate degree ma konse programs ha" returns supported with course.php', async () => {
  const store = new VectorStore();
  const isAlive = await store.isAlive();
  if (!isAlive) return;

  const result = await retrieveRelevantContext('undergraduate degree ma konse programs ha', {
    topK: 5,
    threshold: 0.48,
    hybrid: true,
  });

  assert.strictEqual(result.status, 'supported');
  assert.strictEqual(result.isSufficientEvidence, true);
  assert.ok(result.topSimilarity >= 0.48, `Expected top similarity >= 0.48, got ${result.topSimilarity}`);
  assert.ok(result.results.length > 0);
  assert.ok(
    result.sources.some((s) => s.url.includes('course.php')),
    'Expected course.php in sources for Roman Urdu undergraduate catalog query'
  );
});

test('Retrieval Module - Task 8.7.6 Regression: Roman Urdu "programs konse offered hotein ha indus ma" returns supported with course.php', async () => {
  const store = new VectorStore();
  const isAlive = await store.isAlive();
  if (!isAlive) return;

  const result = await retrieveRelevantContext('programs konse offered hotein ha indus ma', {
    topK: 5,
    threshold: 0.48,
    hybrid: true,
  });

  assert.strictEqual(result.status, 'supported');
  assert.strictEqual(result.isSufficientEvidence, true);
  assert.ok(result.topSimilarity >= 0.48, `Expected top similarity >= 0.48, got ${result.topSimilarity}`);
  assert.ok(result.results.length > 0);
  assert.ok(
    result.sources.some((s) => s.url.includes('course.php')),
    'Expected course.php in sources for Roman Urdu programs offered query'
  );
});

test('Retrieval Module - Task 8.7.6 Regression: Plural campus query returns both Gulshan and Education City evidence', async () => {
  const store = new VectorStore();
  const isAlive = await store.isAlive();
  if (!isAlive) return;

  const result = await retrieveRelevantContext('Where are Indus University campuses located?', {
    topK: 5,
    threshold: 0.48,
    hybrid: true,
  });

  assert.strictEqual(result.status, 'supported');
  assert.strictEqual(result.isSufficientEvidence, true);
  assert.ok(result.topSimilarity >= 0.48);

  const hasGulshan = result.sources.some((s) => s.url.includes('contact.php') || s.url === 'https://www.indus.edu.pk/');
  const hasEducationCity = result.sources.some((s) => s.url.includes('educationcity.php'));

  assert.ok(hasGulshan, 'Expected Gulshan campus source (contact.php or homepage) in plural campus query');
  assert.ok(hasEducationCity, 'Expected Education City Gadap source (educationcity.php) in plural campus query');
});

test('Retrieval Module - Task 8.7.9: normalizeDegreeAliases supports all BS SE, BS CS, and BS IT variations including parentheses and spacing', () => {
  // BS SE variations
  assert.ok(normalizeDegreeAliases('what is fees of bs se').includes('BS Software Engineering BSSE'));
  assert.ok(normalizeDegreeAliases('what is fees of BS-SE').includes('BS Software Engineering BSSE'));
  assert.ok(normalizeDegreeAliases('what is fees of BS_SE').includes('BS Software Engineering BSSE'));
  assert.ok(normalizeDegreeAliases('what is fee of bs(se)').includes('BS Software Engineering BSSE'));
  assert.ok(normalizeDegreeAliases('what is fee of BS (SE)').includes('BS Software Engineering BSSE'));
  assert.ok(normalizeDegreeAliases('what is fee of BS [SE]').includes('BS Software Engineering BSSE'));
  assert.ok(normalizeDegreeAliases('what is fee of b.s. se').includes('BS Software Engineering BSSE'));
  assert.ok(normalizeDegreeAliases('what is fee of b.s(se)').includes('BS Software Engineering BSSE'));
  assert.ok(normalizeDegreeAliases('admission in bsse').includes('BS Software Engineering BSSE'));

  // BS CS variations
  assert.ok(normalizeDegreeAliases('what is fee of bs cs').includes('BS Computer Science BSCS'));
  assert.ok(normalizeDegreeAliases('what is fee of BS-CS').includes('BS Computer Science BSCS'));
  assert.ok(normalizeDegreeAliases('tuition fee of bs(cs)').includes('BS Computer Science BSCS'));
  assert.ok(normalizeDegreeAliases('tuition fee of BS (CS)').includes('BS Computer Science BSCS'));
  assert.ok(normalizeDegreeAliases('tuition fee of bscs').includes('BS Computer Science BSCS'));

  // BS IT variations
  assert.ok(normalizeDegreeAliases('eligibility for bs it').includes('BS Information Technology BSIT'));
  assert.ok(normalizeDegreeAliases('eligibility for BS-IT').includes('BS Information Technology BSIT'));
  assert.ok(normalizeDegreeAliases('eligibility for bs(it)').includes('BS Information Technology BSIT'));
  assert.ok(normalizeDegreeAliases('eligibility for BS (IT)').includes('BS Information Technology BSIT'));
  assert.ok(normalizeDegreeAliases('eligibility for bsit').includes('BS Information Technology BSIT'));
});

test('Retrieval Module - Task 8.7.9: isFeeQuery correctly detects fee-related intent', () => {

  assert.strictEqual(isFeeQuery('what is fees of bs se'), true);
  assert.strictEqual(isFeeQuery('what is fee of bs(se)'), true);
  assert.strictEqual(isFeeQuery('tuition fee of BSCS'), true);
  assert.strictEqual(isFeeQuery('what is fee structure of bs software engineering'), true);
  assert.strictEqual(isFeeQuery('fee of computing'), true);
  assert.strictEqual(isFeeQuery('what are the semester charges and dues'), true);

  // Non-fee queries must evaluate to false
  assert.strictEqual(isFeeQuery('What is the eligibility for BS Computer Science?'), false);
  assert.strictEqual(isFeeQuery('who is vc of indus?'), false);
  assert.strictEqual(isFeeQuery('Where are Indus University campuses located?'), false);
});

test('Retrieval Module - Task 8.7.9 Regression: "what is fees of bs se" retrieves fee.php table chunk', async () => {
  const store = new VectorStore();
  const isAlive = await store.isAlive();
  if (!isAlive) return;

  const result = await retrieveRelevantContext('what is fees of bs se', {
    topK: 5,
    threshold: 0.48,
    hybrid: true,
  });

  assert.strictEqual(result.status, 'supported');
  assert.strictEqual(result.isSufficientEvidence, true);
  assert.ok(result.topSimilarity >= 0.48, `Expected top similarity >= 0.48, got ${result.topSimilarity}`);
  assert.ok(result.results.length > 0);
  assert.ok(result.sources.some((s) => s.url.includes('fee.php')), 'Expected fee.php in sources');

  // Must include the actual fee table chunk containing PKR 8,500 for BSSE
  const tableChunk = result.results.find((r) => r.text.includes('8,500') && r.text.includes('Software Engineering'));
  assert.ok(tableChunk, 'Expected fee table chunk with BSSE PKR 8,500 in retrieved results');
});

test('Retrieval Module - Task 8.7.9 Regression: "what is fee of bs(se)" retrieves fee.php table chunk', async () => {
  const store = new VectorStore();
  const isAlive = await store.isAlive();
  if (!isAlive) return;

  const result = await retrieveRelevantContext('what is fee of bs(se)', {
    topK: 5,
    threshold: 0.48,
    hybrid: true,
  });

  assert.strictEqual(result.status, 'supported');
  assert.strictEqual(result.isSufficientEvidence, true);
  assert.ok(result.topSimilarity >= 0.48);
  assert.ok(result.sources.some((s) => s.url.includes('fee.php')));

  const tableChunk = result.results.find((r) => r.text.includes('8,500'));
  assert.ok(tableChunk, 'Expected fee table chunk in retrieved results');
});

test('Retrieval Module - Task 8.7.9 Regression: "what is fee structure of bs software engineering" retrieves fee.php table chunk', async () => {
  const store = new VectorStore();
  const isAlive = await store.isAlive();
  if (!isAlive) return;

  const result = await retrieveRelevantContext('what is fee structure of bs software engineering', {
    topK: 5,
    threshold: 0.48,
    hybrid: true,
  });

  assert.strictEqual(result.status, 'supported');
  assert.strictEqual(result.isSufficientEvidence, true);
  assert.ok(result.topSimilarity >= 0.48);
  assert.ok(result.sources.some((s) => s.url.includes('fee.php')));
});

test('Retrieval Module - Task 8.7.9 Regression: "fee of computing" retrieves fee.php evidence', async () => {
  const store = new VectorStore();
  const isAlive = await store.isAlive();
  if (!isAlive) return;

  const result = await retrieveRelevantContext('fee of computing', {
    topK: 5,
    threshold: 0.48,
    hybrid: true,
  });

  assert.strictEqual(result.status, 'supported');
  assert.strictEqual(result.isSufficientEvidence, true);
  assert.ok(result.topSimilarity >= 0.48);
  assert.ok(result.sources.some((s) => s.url.includes('fee.php')));
});

test('Retrieval Module - Task 8.7.9 Regression: "tuition fee of BSCS" retrieves fee.php table chunk', async () => {
  const store = new VectorStore();
  const isAlive = await store.isAlive();
  if (!isAlive) return;

  const result = await retrieveRelevantContext('tuition fee of BSCS', {
    topK: 5,
    threshold: 0.48,
    hybrid: true,
  });

  assert.strictEqual(result.status, 'supported');
  assert.strictEqual(result.isSufficientEvidence, true);
  assert.ok(result.topSimilarity >= 0.48);
  assert.ok(result.sources.some((s) => s.url.includes('fee.php')));

  const tableChunk = result.results.find((r) => r.text.includes('8,500') && r.text.includes('Computer Science'));
  assert.ok(tableChunk, 'Expected BSCS fee chunk with PKR 8,500');
});

test('Retrieval Module - Task 8.7.9 Regression: Unsupported negative fee query safely abstains', async () => {
  const store = new VectorStore();
  const isAlive = await store.isAlive();
  if (!isAlive) return;

  const result = await retrieveRelevantContext('what is the fee of MBBS in Indus University?', {
    topK: 5,
    threshold: 0.48,
    hybrid: true,
  });

  assert.strictEqual(result.status, 'insufficient_evidence');
  assert.strictEqual(result.isSufficientEvidence, false);
  assert.strictEqual(result.results.length, 0);
});




