/**
 * Prototype test for Program Registry and Degree Alias Normalization
 */

import { PROGRAM_REGISTRY, resolveProgram, normalizeDegreeAliases, calculateTuition } from '../src/retrieval/programRegistry.js';

console.log('Total programs in registry:', PROGRAM_REGISTRY.length);

const testCases = [
  { q: 'i want to take admission in bs se', expectCanonical: 'BS Software Engineering BSSE' },
  { q: 'admission in bs-se program', expectCanonical: 'BS Software Engineering BSSE' },
  { q: 'what is fees of bs se', expectCanonical: 'BS Software Engineering BSSE' },
  { q: 'what is fees of BS-SE', expectCanonical: 'BS Software Engineering BSSE' },
  { q: 'what is the fee for bs cs?', expectCanonical: 'BS Computer Science BSCS' },
  { q: 'eligibility for bs it', expectCanonical: 'BS Information Technology BSIT' },
  { q: 'MSCS fee per credit hour', expectCanonical: 'MS Computer Science MSCS', notContain: 'MSBS' },
  { q: 'What is fee of MS Computer Science?', expectCanonical: 'MS Computer Science MSCS', notContain: 'MSBS' },
  { q: 'What is the total fee of BTD?', expectCanonical: 'Bachelor of Textile Design BTD' },
  { q: 'Bachelor of Textile Design ki total fees kitni hai?', expectCanonical: 'Bachelor of Textile Design BTD' },
  { q: 'What is the fee of BS Textile?', expectCanonical: 'Bachelor of Textile Design BTD' },
  { q: 'BS Fashion fee', expectCanonical: 'Bachelor of Fashion Design BFD' },
  { q: 'BID tuition fee', expectCanonical: 'Bachelor of Interior Design BID' },
  { q: 'BE Tech Civil fee', expectCanonical: 'B.E.Tech Civil' },
  { q: 'B.E.Tech Mechanical fees', expectCanonical: 'B.E.Tech Mechanical' },
  { q: 'Doctor of Physical Therapy total fee', expectCanonical: 'Doctor of Physical Therapy DPT' },
  { q: 'dpt total cost', expectCanonical: 'Doctor of Physical Therapy DPT' },
  { q: 'BS Psychology fee', expectCanonical: 'BS Psychology' },
  { q: 'BS Medical Technology total fee', expectCanonical: 'BS Medical Technology' },
  { q: 'BBA 4 years total fee', expectCanonical: 'Bachelor of Business Administration BBA' },
  { q: 'MBA fee per credit', expectCanonical: 'Master of Business Administration MBA' },
  { q: 'MS Management Science total fee', expectCanonical: 'MS Management Science' },
  { q: 'Associate Degree in Digital Marketing fee', expectCanonical: 'Associate Degree in Digital Marketing (2 Years)' },
  { q: 'ADP Fashion fee', expectCanonical: 'Associate Degree in Fashion (2 Years)' },
  { q: 'Civil Tech fee', expectCanonical: 'B.E.Tech Civil' },
];

let failed = 0;
for (const tc of testCases) {
  const norm = normalizeDegreeAliases(tc.q);
  const resolved = resolveProgram(tc.q);
  const containsCanonical = norm.includes(tc.expectCanonical);
  const passesNotContain = !tc.notContain || !norm.includes(tc.notContain);
  const resolvedMatches = resolved && resolved.canonical.includes(tc.expectCanonical);

  if (!containsCanonical || !passesNotContain || !resolvedMatches) {
    console.error(`FAILED: "${tc.q}" -> norm: "${norm}", resolved: "${resolved?.canonical}"`);
    failed++;
  } else {
    console.log(`PASSED: "${tc.q}" -> "${norm}"`);
  }
}

console.log(`\nTest results: ${testCases.length - failed}/${testCases.length} passed.`);
if (failed > 0) process.exit(1);

