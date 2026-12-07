import { resolveProgram } from '../src/retrieval/programRegistry.js';

const queries = [
  { q: 'What is the fee of BSSE?', exp: 'BS Software Engineering BSSE' },
  { q: 'bs se ki overall fees?', exp: 'BS Software Engineering BSSE' },
  { q: 'BSCS ke total credits ki fees?', exp: 'BS Computer Science BSCS' },
  { q: 'tell me about bba fee', exp: 'Bachelor of Business Administration BBA' },
  { q: 'dpt total cost', exp: 'Doctor of Physical Therapy DPT' },
  { q: 'MS Computer Science fee structure', exp: 'MS Computer Science MSCS' },
  { q: 'MS Management Science', exp: 'MS Management Science' },
  { q: 'Where is the campus located?', exp: null },
  { q: 'What about BTD?', exp: 'Bachelor of Textile Design BTD' },
  { q: 'Tell me about Civil Tech', exp: 'B.E.Tech Civil' },
  { q: 'Is BS Psychology offered?', exp: 'BS Psychology' },
  { q: 'Associate Degree in Digital Marketing', exp: 'Associate Degree in Digital Marketing (2 Years)' },
  { q: 'ADP Fashion', exp: 'Associate Degree in Fashion (2 Years)' },
  { q: 'B.E.Tech Mechanical', exp: 'B.E.Tech Mechanical' },
  { q: 'MS Media Studies', exp: 'MS Media Studies' },
];

let failed = 0;
for (const tc of queries) {
  const prog = resolveProgram(tc.q);
  const canonical = prog ? prog.canonical : null;
  if (canonical !== tc.exp) {
    console.error(`FAILED: "${tc.q}" -> got "${canonical}", expected "${tc.exp}"`);
    failed++;
  } else {
    console.log(`PASSED: "${tc.q}" -> "${canonical}"`);
  }
}

if (failed > 0) process.exit(1);
console.log('All context program resolution tests passed!');

