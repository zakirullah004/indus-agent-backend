/**
 * Real HTTP API Integration Tests (Task 8.4.1 Hardened)
 *
 * Tests the live Indus RAG backend server running on http://localhost:5000:
 * 1. GET /api/health
 * 2. CORS: Allowed Localhost (http://localhost:3000)
 * 3. CORS: Allowed Configured Production (https://www.indus.edu.pk)
 * 4. CORS: Disallowed Origin (https://unauthorized-attacker.com)
 * 5. CORS: OPTIONS Preflight for Allowed Origin
 * 6. CORS: OPTIONS Preflight for Disallowed Origin
 * 7. POST /api/chat/query - Supported VC query (Real Gemini)
 * 8. POST /api/chat/query - Supported BSSE eligibility query (Real Gemini)
 * 9. POST /api/chat/query - Unsupported London branch query (Safe Abstention)
 * 10. POST /api/chat/query - Empty, whitespace, and malformed requests
 * 11. POST /api/chat/query - Simulated provider failure (Sanitized response)
 */

import fs from 'node:fs';
import path from 'node:path';

const BASE_URL = 'http://localhost:5000';

async function main() {
  console.log('======================================================================');
  console.log('TASK 8.4.1: LIVE HTTP API INTEGRATION & CORS HARDENING TESTS');
  console.log('======================================================================\n');

  const report = {
    testedAt: new Date().toISOString(),
    baseUrl: BASE_URL,
    results: [],
  };

  // --- 1. Health Check ---
  console.log('[1/11] Testing GET /api/health...');
  const healthRes = await fetch(`${BASE_URL}/api/health`);
  const healthJson = await healthRes.json();
  console.log(`    Status: ${healthRes.status} ${healthRes.statusText}`);
  console.log(`    Body:`, JSON.stringify(healthJson, null, 2));
  report.results.push({
    test: 'GET /api/health',
    statusCode: healthRes.status,
    response: healthJson,
  });

  // --- 2. CORS: Allowed Localhost Origin ---
  console.log('\n[2/11] Testing CORS: Allowed Localhost Origin (http://localhost:3000)...');
  const corsLocalRes = await fetch(`${BASE_URL}/api/health`, {
    headers: { Origin: 'http://localhost:3000' },
  });
  const corsLocalHeader = corsLocalRes.headers.get('access-control-allow-origin');
  console.log(`    Status: ${corsLocalRes.status}, Access-Control-Allow-Origin: ${corsLocalHeader}`);
  report.results.push({
    test: 'CORS: Allowed Localhost Origin',
    requestedOrigin: 'http://localhost:3000',
    allowOriginHeader: corsLocalHeader,
    granted: corsLocalHeader === 'http://localhost:3000',
  });

  // --- 3. CORS: Allowed Production Origin ---
  console.log('\n[3/11] Testing CORS: Allowed Configured Production Origin (https://www.indus.edu.pk)...');
  const corsProdRes = await fetch(`${BASE_URL}/api/health`, {
    headers: { Origin: 'https://www.indus.edu.pk' },
  });
  const corsProdHeader = corsProdRes.headers.get('access-control-allow-origin');
  console.log(`    Status: ${corsProdRes.status}, Access-Control-Allow-Origin: ${corsProdHeader}`);
  report.results.push({
    test: 'CORS: Allowed Production Origin',
    requestedOrigin: 'https://www.indus.edu.pk',
    allowOriginHeader: corsProdHeader,
    granted: corsProdHeader === 'https://www.indus.edu.pk',
  });

  // --- 4. CORS: Disallowed Origin ---
  console.log('\n[4/11] Testing CORS: Disallowed Origin (https://unauthorized-attacker.com)...');
  const corsDisallowedRes = await fetch(`${BASE_URL}/api/health`, {
    headers: { Origin: 'https://unauthorized-attacker.com' },
  });
  const corsDisallowedHeader = corsDisallowedRes.headers.get('access-control-allow-origin');
  console.log(`    Status: ${corsDisallowedRes.status}, Access-Control-Allow-Origin: ${corsDisallowedHeader}`);
  report.results.push({
    test: 'CORS: Disallowed Origin',
    requestedOrigin: 'https://unauthorized-attacker.com',
    allowOriginHeader: corsDisallowedHeader,
    blocked: corsDisallowedHeader === null,
  });

  // --- 5. CORS: Preflight for Allowed Origin ---
  console.log('\n[5/11] Testing CORS: Preflight OPTIONS for Allowed Origin (http://localhost:3000)...');
  const preflightRes = await fetch(`${BASE_URL}/api/chat/query`, {
    method: 'OPTIONS',
    headers: {
      Origin: 'http://localhost:3000',
      'Access-Control-Request-Method': 'POST',
      'Access-Control-Request-Headers': 'Content-Type, Authorization',
    },
  });
  const preflightHeaders = {
    'access-control-allow-origin': preflightRes.headers.get('access-control-allow-origin'),
    'access-control-allow-methods': preflightRes.headers.get('access-control-allow-methods'),
    'access-control-allow-headers': preflightRes.headers.get('access-control-allow-headers'),
  };
  console.log(`    Status: ${preflightRes.status}`);
  console.log(`    Headers:`, JSON.stringify(preflightHeaders, null, 2));
  report.results.push({
    test: 'CORS: OPTIONS Preflight for Allowed Origin',
    statusCode: preflightRes.status,
    headers: preflightHeaders,
  });

  // --- 6. CORS: Preflight for Disallowed Origin ---
  console.log('\n[6/11] Testing CORS: Preflight OPTIONS for Disallowed Origin (https://unauthorized-attacker.com)...');
  const preflightDisallowedRes = await fetch(`${BASE_URL}/api/chat/query`, {
    method: 'OPTIONS',
    headers: {
      Origin: 'https://unauthorized-attacker.com',
      'Access-Control-Request-Method': 'POST',
      'Access-Control-Request-Headers': 'Content-Type',
    },
  });
  const preflightDisallowedHeader = preflightDisallowedRes.headers.get('access-control-allow-origin');
  console.log(`    Status: ${preflightDisallowedRes.status}, Access-Control-Allow-Origin: ${preflightDisallowedHeader}`);
  report.results.push({
    test: 'CORS: OPTIONS Preflight for Disallowed Origin',
    statusCode: preflightDisallowedRes.status,
    allowOriginHeader: preflightDisallowedHeader,
    blocked: preflightDisallowedHeader === null,
  });

  // --- 7. Supported Test: Vice Chancellor ---
  console.log('\n[7/11] Testing POST /api/chat/query: Vice Chancellor (Real Gemini)...');
  let vcRes, vcJson, vcDuration;
  for (let attempt = 1; attempt <= 3; attempt++) {
    const vcStart = Date.now();
    vcRes = await fetch(`${BASE_URL}/api/chat/query`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'http://localhost:3000',
      },
      body: JSON.stringify({
        question: 'Who is the Vice Chancellor of Indus University?',
      }),
    });
    vcDuration = Date.now() - vcStart;
    vcJson = await vcRes.json();
    if (vcRes.status === 200 || attempt === 3) break;
    console.log(`    (Attempt ${attempt} returned ${vcRes.status}, retrying in 2s...)`);
    await new Promise((r) => setTimeout(r, 2000));
  }
  console.log(`    Status: ${vcRes.status} (${vcDuration}ms)`);
  console.log(`    Answer: ${vcJson.answer}`);
  console.log(`    Status: ${vcJson.status} | Sufficiency: ${vcJson.isSufficientEvidence} | Citations: ${vcJson.citedSources?.length || 0}`);
  report.results.push({
    test: 'Supported: Vice Chancellor',
    statusCode: vcRes.status,
    latencyMs: vcDuration,
    response: vcJson,
  });

  // --- 8. Supported Test: BS Software Engineering Eligibility ---
  console.log('\n[8/11] Testing POST /api/chat/query: BSSE Eligibility (Real Gemini)...');
  const bsseStart = Date.now();
  const bsseRes = await fetch(`${BASE_URL}/api/chat/query`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: 'http://localhost:3000',
    },
    body: JSON.stringify({
      message: 'What are the eligibility criteria for BS Software Engineering?',
    }),
  });
  const bsseDuration = Date.now() - bsseStart;
  const bsseJson = await bsseRes.json();
  console.log(`    Status: ${bsseRes.status} (${bsseDuration}ms)`);
  console.log(`    Answer: ${bsseJson.answer}`);
  report.results.push({
    test: 'Supported: BSSE Eligibility',
    statusCode: bsseRes.status,
    latencyMs: bsseDuration,
    response: bsseJson,
  });

  // --- 9. Unsupported Test: London Branch Campus ---
  console.log('\n[9/11] Testing POST /api/chat/query: London Branch (Safe Abstention)...');
  const londonStart = Date.now();
  const londonRes = await fetch(`${BASE_URL}/api/chat/query`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: 'http://localhost:3000',
    },
    body: JSON.stringify({
      query: 'Does Indus University have an international branch in London, UK?',
    }),
  });
  const londonDuration = Date.now() - londonStart;
  const londonJson = await londonRes.json();
  console.log(`    Status: ${londonRes.status} (${londonDuration}ms)`);
  console.log(`    Answer: ${londonJson.answer}`);
  console.log(`    Status: ${londonJson.status} | Sufficiency: ${londonJson.isSufficientEvidence}`);
  report.results.push({
    test: 'Unsupported: London Branch',
    statusCode: londonRes.status,
    latencyMs: londonDuration,
    response: londonJson,
  });

  // --- 10. Malformed & Empty Requests ---
  console.log('\n[10/11] Testing Malformed & Empty Requests...');
  const emptyRes = await fetch(`${BASE_URL}/api/chat/query`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({}),
  });
  const emptyJson = await emptyRes.json();

  const wsRes = await fetch(`${BASE_URL}/api/chat/query`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: '   ' }),
  });
  const wsJson = await wsRes.json();

  const malformedRes = await fetch(`${BASE_URL}/api/chat/query`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{"query": unclosed_string',
  });
  const malformedJson = await malformedRes.json();

  console.log(`    Empty Body -> Status: ${emptyRes.status}`, emptyJson);
  console.log(`    Whitespace -> Status: ${wsRes.status}`, wsJson);
  console.log(`    Malformed JSON -> Status: ${malformedRes.status}`, malformedJson);

  report.results.push({
    test: 'Malformed / Empty Requests',
    cases: [
      { name: 'Empty Body', statusCode: emptyRes.status, response: emptyJson },
      { name: 'Whitespace Query', statusCode: wsRes.status, response: wsJson },
      { name: 'Malformed JSON', statusCode: malformedRes.status, response: malformedJson },
    ],
  });

  // --- 11. Sanitized Provider Failure ---
  console.log('\n[11/11] Testing Simulated Provider Failure (Sanitized Response)...');
  const failRes = await fetch(`${BASE_URL}/api/chat/query`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      query: 'Who is the Vice Chancellor of Indus University?',
      provider: 'unsupported_test_provider_trigger',
    }),
  });
  const failJson = await failRes.json();
  console.log(`    Status: ${failRes.status}`);
  console.log(`    Body:`, JSON.stringify(failJson, null, 2));

  // Verification checks for error sanitization
  const isSanitized =
    !JSON.stringify(failJson).includes('11434') &&
    !JSON.stringify(failJson).includes('gemini-3.1-flash-lite') &&
    !JSON.stringify(failJson).includes('Ollama responded') &&
    failJson.confidence === 'error' &&
    failJson.isSufficientEvidence === false &&
    failJson.evidence?.length === 0 &&
    failJson.sources?.length === 0 &&
    failJson.citedSources?.length === 0 &&
    failJson.topSimilarity === null;

  console.log(`    Sanitization & Safety Verified: ${isSanitized}`);

  report.results.push({
    test: 'Simulated Provider Failure (Sanitized)',
    statusCode: failRes.status,
    response: failJson,
    isSanitized,
  });

  const outPath = path.resolve('data/processed/real-api-http-report.json');
  fs.writeFileSync(outPath, JSON.stringify(report, null, 2), 'utf8');
  console.log(`\nAll 11 tests completed. Full report saved to: ${outPath}`);
}

main().catch((err) => {
  console.error('Test execution failed:', err);
  process.exit(1);
});
