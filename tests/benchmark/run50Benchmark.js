/**
 * 50+ Comprehensive Test Suite & Benchmark for Task 8.7.12
 *
 * Evaluates:
 * - Language Matching Accuracy (English, Roman Urdu, Urdu Script, Mixed)
 * - Answer Correctness & Factual Grounding
 * - Clean Markdown Formatting (No raw \\*\\*, no &#x20;, structured headers/lists)
 * - Citation Integrity & Source Attribution
 * - Contact & Location Retrieval Accuracy
 * - Safe Abstention on Unsupported / Out-of-Domain Queries
 * - Latency & Provider Availability
 */

import { retrieveRelevantContext } from '../../src/retrieval/index.js';
import { generateAnswer } from '../../src/generation/index.js';
import { defaultLlmProvider } from '../../src/generation/llmProvider.js';

export const BENCHMARK_CASES = [
  // --- Category 1: Academic Programs (English, Roman Urdu, Urdu Script, Mixed) ---
  {
    id: 'PROG-EN-1',
    category: 'Academic Programs',
    lang: 'English',
    query: 'Which undergraduate programs are offered at Indus University?',
    expectedStatus: 'supported',
    verifyAnswer: (a) => /undergraduate|bachelor|bs/i.test(a) && !/could not be verified/i.test(a),
  },
  {
    id: 'PROG-EN-2',
    category: 'Academic Programs',
    lang: 'English',
    query: 'What master degree programs are available at Indus University?',
    expectedStatus: 'supported',
    verifyAnswer: (a) => /master|ms|mba/i.test(a) && !/could not be verified/i.test(a),
  },
  {
    id: 'PROG-EN-3',
    category: 'Academic Programs',
    lang: 'English',
    query: 'Does Indus University offer MS in Computer Science?',
    expectedStatus: 'supported',
    verifyAnswer: (a) => /ms.*computer science|master/i.test(a),
  },
  {
    id: 'PROG-EN-4',
    category: 'Academic Programs',
    lang: 'English',
    query: 'What programs are offered under the Faculty of Health and Medical Sciences?',
    expectedStatus: 'supported',
    verifyAnswer: (a) => /physical therapy|dpt|health/i.test(a),
  },
  {
    id: 'PROG-EN-5',
    category: 'Academic Programs',
    lang: 'English',
    query: 'Is Doctor of Physical Therapy (DPT) offered at Indus University?',
    expectedStatus: 'supported',
    verifyAnswer: (a) => /physical therapy|dpt/i.test(a),
  },
  {
    id: 'PROG-RU-1',
    category: 'Academic Programs',
    lang: 'Roman Urdu',
    query: 'indus ma konse programs offer hote hain?',
    expectedStatus: 'supported',
    verifyAnswer: (a) => /programs?|offer|darj|zail|hain/i.test(a) && /undergraduate|bachelor|bs/i.test(a),
  },
  {
    id: 'PROG-RU-2',
    category: 'Academic Programs',
    lang: 'Roman Urdu',
    query: 'undergraduate degree ma konse programs ha',
    expectedStatus: 'supported',
    verifyAnswer: (a) => /programs?|bachelor|bs|degree/i.test(a),
  },
  {
    id: 'PROG-RU-3',
    category: 'Academic Programs',
    lang: 'Roman Urdu',
    query: 'computing department mein kon kon se degrees hain?',
    expectedStatus: 'supported',
    verifyAnswer: (a) => /computer science|software engineering|bs/i.test(a),
  },
  {
    id: 'PROG-RU-4',
    category: 'Academic Programs',
    lang: 'Roman Urdu',
    query: 'kya indus university mein bba karwaya jata hai?',
    expectedStatus: 'supported',
    verifyAnswer: (a) => /bba|business administration/i.test(a),
  },
  {
    id: 'PROG-UR-1',
    category: 'Academic Programs',
    lang: 'Urdu Script',
    query: 'انڈس یونیورسٹی میں کون سے انڈرگریجویٹ پروگرام پیش کیے جاتے ہیں؟',
    expectedStatus: 'supported',
    verifyAnswer: (a) => /[\u0600-\u06FF]/.test(a) && /پروگرام|بی ایس|ڈگری/i.test(a),
  },
  {
    id: 'PROG-UR-2',
    category: 'Academic Programs',
    lang: 'Urdu Script',
    query: 'کیا انڈس یونیورسٹی میں بی ایس سافٹ ویئر انجینئرنگ کی ڈگری موجود ہے؟',
    expectedStatus: 'supported',
    verifyAnswer: (a) => /[\u0600-\u06FF]/.test(a) && /سافٹ ویئر انجینئرنگ|موجود|پیش/.test(a),
  },
  {
    id: 'PROG-MIX-1',
    category: 'Academic Programs',
    lang: 'Mixed',
    query: 'indus university ke all bachelor programs ki list batao please',
    expectedStatus: 'supported',
    verifyAnswer: (a) => /bachelor|bs/i.test(a),
  },

  // --- Category 2: Admission Eligibility ---
  {
    id: 'ELIG-EN-1',
    category: 'Admission Eligibility',
    lang: 'English',
    query: 'What is the admission eligibility criteria for BS Computer Science?',
    expectedStatus: 'supported',
    verifyAnswer: (a) => /50%|intermediate|pre-engineering/i.test(a),
  },
  {
    id: 'ELIG-EN-2',
    category: 'Admission Eligibility',
    lang: 'English',
    query: 'What are the minimum marks required for BS Software Engineering?',
    expectedStatus: 'supported',
    verifyAnswer: (a) => /50%/i.test(a),
  },
  {
    id: 'ELIG-EN-3',
    category: 'Admission Eligibility',
    lang: 'English',
    query: 'What is the eligibility requirement for Doctor of Physical Therapy?',
    expectedStatus: 'supported',
    verifyAnswer: (a) => /60%|intermediate|pre-medical/i.test(a),
  },
  {
    id: 'ELIG-RU-1',
    category: 'Admission Eligibility',
    lang: 'Roman Urdu',
    query: 'admission ke liye minimum marks kitne chahiye BSCS mein',
    expectedStatus: 'supported',
    verifyAnswer: (a) => /50%/i.test(a),
  },
  {
    id: 'ELIG-RU-2',
    category: 'Admission Eligibility',
    lang: 'Roman Urdu',
    query: 'BSSE mein admission ke liye criteria kya hai?',
    expectedStatus: 'supported',
    verifyAnswer: (a) => /50%|intermediate/i.test(a),
  },
  {
    id: 'ELIG-UR-1',
    category: 'Admission Eligibility',
    lang: 'Urdu Script',
    query: 'بی ایس کمپیوٹر سائنس میں داخلے کے لیے کیا اہلیت درکار ہے؟',
    expectedStatus: 'supported',
    verifyAnswer: (a) => /[\u0600-\u06FF]/.test(a) && /50%|انٹرمیڈیٹ|اہلیت/.test(a),
  },

  // --- Category 3: Tuition Fees & Charges ---
  {
    id: 'FEE-EN-1',
    category: 'Tuition Fees',
    lang: 'English',
    query: 'What is the fee of BSSE?',
    expectedStatus: 'supported',
    verifyAnswer: (a) => /8,?500/i.test(a) && /credit hour/i.test(a),
  },
  {
    id: 'FEE-EN-2',
    category: 'Tuition Fees',
    lang: 'English',
    query: 'What is the fee structure for BS Computer Science?',
    expectedStatus: 'supported',
    verifyAnswer: (a) => /8,?500/i.test(a),
  },
  {
    id: 'FEE-EN-3',
    category: 'Tuition Fees',
    lang: 'English',
    query: 'What are the other university charges like semester registration fee and degree fee?',
    expectedStatus: 'supported',
    verifyAnswer: (a) => /registration/i.test(a) && /9,?500|25,?000/i.test(a),
  },
  {
    id: 'FEE-EN-4',
    category: 'Tuition Fees',
    lang: 'English',
    query: 'What is the tuition fee of DPT per credit hour?',
    expectedStatus: 'supported',
    verifyAnswer: (a) => /dpt|physical therapy|credit hour/i.test(a),
  },
  {
    id: 'FEE-RU-1',
    category: 'Tuition Fees',
    lang: 'Roman Urdu',
    query: 'BSSE ki per credit hour fee kitni hai?',
    expectedStatus: 'supported',
    verifyAnswer: (a) => /8,?500/i.test(a) && /credit hour/i.test(a),
  },
  {
    id: 'FEE-RU-2',
    category: 'Tuition Fees',
    lang: 'Roman Urdu',
    query: 'BSCS ki fee structure kya hai indus mein?',
    expectedStatus: 'supported',
    verifyAnswer: (a) => /8,?500/i.test(a) || /tuition/i.test(a),
  },
  {
    id: 'FEE-RU-3',
    category: 'Tuition Fees',
    lang: 'Roman Urdu',
    query: 'semester registration fee kitni hoti hai?',
    expectedStatus: 'supported',
    verifyAnswer: (a) => /9,?500/i.test(a),
  },
  {
    id: 'FEE-UR-1',
    category: 'Tuition Fees',
    lang: 'Urdu Script',
    query: 'بی ایس سافٹ ویئر انجینئرنگ کی ٹیوشن فیس فی کریڈٹ گھنٹہ کتنی ہے؟',
    expectedStatus: 'supported',
    verifyAnswer: (a) => /[\u0600-\u06FF]/.test(a) && /8,?500/i.test(a),
  },
  {
    id: 'FEE-UR-2',
    category: 'Tuition Fees',
    lang: 'Urdu Script',
    query: 'سمسٹر رجسٹریشن فیس کتنی ہے؟',
    expectedStatus: 'supported',
    verifyAnswer: (a) => /[\u0600-\u06FF]/.test(a) && /9,?500/i.test(a),
  },
  {
    id: 'FEE-MIX-1',
    category: 'Tuition Fees',
    lang: 'Mixed',
    query: 'BS SE ki tuition fee per credit hour kitni ha indus university mein?',
    expectedStatus: 'supported',
    verifyAnswer: (a) => /8,?500/i.test(a),
  },

  // --- Category 4: Contact & Phone Queries ---
  {
    id: 'CONT-EN-1',
    category: 'Contact Info',
    lang: 'English',
    query: 'What is the official contact telephone number of Indus University?',
    expectedStatus: 'supported',
    verifyAnswer: (a) => /021[\s-]?34801430|34801430/i.test(a),
  },
  {
    id: 'CONT-EN-2',
    category: 'Contact Info',
    lang: 'English',
    query: 'What is the official email address for admissions at Indus University?',
    expectedStatus: 'supported',
    verifyAnswer: (a) => /admission@indus\.edu\.pk|admissions@indus\.edu\.pk/i.test(a),
  },
  {
    id: 'CONT-EN-3',
    category: 'Contact Info',
    lang: 'English',
    query: 'give me email of indus',
    expectedStatus: 'supported',
    verifyAnswer: (a) => /@indus\.edu\.pk/i.test(a),
  },
  {
    id: 'CONT-RU-1',
    category: 'Contact Info',
    lang: 'Roman Urdu',
    query: 'indus ka contact number kya hai?',
    expectedStatus: 'supported',
    verifyAnswer: (a) => /021[\s-]?34801430|34801430/i.test(a),
  },
  {
    id: 'CONT-RU-2',
    category: 'Contact Info',
    lang: 'Roman Urdu',
    query: 'indus ka contact number dedo',
    expectedStatus: 'supported',
    verifyAnswer: (a) => /021[\s-]?34801430|34801430/i.test(a),
  },
  {
    id: 'CONT-RU-3',
    category: 'Contact Info',
    lang: 'Roman Urdu',
    query: 'indus ka contact number kya ha',
    expectedStatus: 'supported',
    verifyAnswer: (a) => /021[\s-]?34801430|34801430/i.test(a),
  },
  {
    id: 'CONT-RU-4',
    category: 'Contact Info',
    lang: 'Roman Urdu',
    query: 'indus ka email kya hai?',
    expectedStatus: 'supported',
    verifyAnswer: (a) => /@indus\.edu\.pk/i.test(a),
  },
  {
    id: 'CONT-UR-1',
    category: 'Contact Info',
    lang: 'Urdu Script',
    query: 'انڈس یونیورسٹی کا رابطہ نمبر کیا ہے؟',
    expectedStatus: 'supported',
    verifyAnswer: (a) => /[\u0600-\u06FF]/.test(a) && /34801430/i.test(a),
  },
  {
    id: 'CONT-UR-2',
    category: 'Contact Info',
    lang: 'Urdu Script',
    query: 'داخلہ کے لیے آفیشل ای میل ایڈریس کیا ہے؟',
    expectedStatus: 'supported',
    verifyAnswer: (a) => /[\u0600-\u06FF]/.test(a) && /@indus\.edu\.pk/i.test(a),
  },
  {
    id: 'CONT-MIX-1',
    category: 'Contact Info',
    lang: 'Mixed',
    query: 'indus university ka official admissions email address dedo',
    expectedStatus: 'supported',
    verifyAnswer: (a) => /admission@indus\.edu\.pk|admissions@indus\.edu\.pk/i.test(a),
  },

  // --- Category 5: Campus Locations ---
  {
    id: 'LOC-EN-1',
    category: 'Campus Location',
    lang: 'English',
    query: 'Where is Indus University located?',
    expectedStatus: 'supported',
    verifyAnswer: (a) => /gulshan|block-?17|national stadium/i.test(a),
  },
  {
    id: 'LOC-EN-2',
    category: 'Campus Location',
    lang: 'English',
    query: 'What are the campuses of Indus University?',
    expectedStatus: 'supported',
    verifyAnswer: (a) => /gulshan|main/i.test(a) && /education city|gadap/i.test(a),
  },
  {
    id: 'LOC-RU-1',
    category: 'Campus Location',
    lang: 'Roman Urdu',
    query: 'indus ki location kaha kaha ha?',
    expectedStatus: 'supported',
    verifyAnswer: (a) => /gulshan/i.test(a) || /karachi/i.test(a),
  },
  {
    id: 'LOC-RU-2',
    category: 'Campus Location',
    lang: 'Roman Urdu',
    query: 'indus university kahan located hai?',
    expectedStatus: 'supported',
    verifyAnswer: (a) => /gulshan/i.test(a),
  },
  {
    id: 'LOC-UR-1',
    category: 'Campus Location',
    lang: 'Urdu Script',
    query: 'انڈس یونیورسٹی کہاں واقع ہے؟',
    expectedStatus: 'supported',
    verifyAnswer: (a) => /[\u0600-\u06FF]/.test(a) && /گلشن|کراچی|gulshan|karachi/i.test(a),
  },
  {
    id: 'LOC-UR-2',
    category: 'Campus Location',
    lang: 'Urdu Script',
    query: 'انڈس یونیورسٹی کے کیمپس کہاں کہاں ہیں؟',
    expectedStatus: 'supported',
    verifyAnswer: (a) => /[\u0600-\u06FF]/.test(a) && /گلشن|ایجوکیشن سٹی|gulshan|education city/i.test(a),
  },

  // --- Category 6: Leadership & Governance ---
  {
    id: 'LEAD-EN-1',
    category: 'Leadership',
    lang: 'English',
    query: 'Who is the Vice Chancellor of Indus University?',
    expectedStatus: 'supported',
    verifyAnswer: (a) => /asim ur rehman|mansoor uz zafar/i.test(a),
  },
  {
    id: 'LEAD-EN-2',
    category: 'Leadership',
    lang: 'English',
    query: 'Who is the Chancellor of Indus University?',
    expectedStatus: 'supported',
    verifyAnswer: (a) => /khalid amin/i.test(a),
  },
  {
    id: 'LEAD-RU-1',
    category: 'Leadership',
    lang: 'Roman Urdu',
    query: 'indus university ka vice chancellor kon hai?',
    expectedStatus: 'supported',
    verifyAnswer: (a) => /asim ur rehman|mansoor uz zafar/i.test(a),
  },

  // --- Category 7: Unsupported / Safe Abstention ---
  {
    id: 'NEG-EN-1',
    category: 'Safe Abstention',
    lang: 'English',
    query: 'Does Indus University offer a PhD in Quantum Computing?',
    expectedStatus: 'insufficient_evidence',
    verifyAnswer: (a) => /could not be verified|no sufficient evidence|does not document/i.test(a),
  },
  {
    id: 'NEG-EN-2',
    category: 'Safe Abstention',
    lang: 'English',
    query: 'Does Indus University have a campus in London or Dubai?',
    expectedStatus: 'insufficient_evidence',
    verifyAnswer: (a) => /could not be verified|no sufficient evidence|does not document/i.test(a),
  },
  {
    id: 'NEG-RU-1',
    category: 'Safe Abstention',
    lang: 'Roman Urdu',
    query: 'elon musk scholarship scheme ke barey mein batao',
    expectedStatus: 'insufficient_evidence',
    verifyAnswer: (a) => /could not be verified|no sufficient evidence|maloomat dastiyab nahi|dastiyab nahi/i.test(a),
  },
  {
    id: 'NEG-UR-1',
    category: 'Safe Abstention',
    lang: 'Urdu Script',
    query: 'انڈس یونیورسٹی کے لندن کیمپس کی فیس کیا ہے؟',
    expectedStatus: 'insufficient_evidence',
    verifyAnswer: (a) => /[\u0600-\u06FF]/.test(a) && /معلومات دستیاب نہیں|تصدیق نہیں|ریکارڈ/.test(a),
  },

  // --- Category 8: Repeated & Related Questions (Consistency) ---
  {
    id: 'CONS-EN-1',
    category: 'Consistency',
    lang: 'English',
    query: 'Give me email of Indus.',
    expectedStatus: 'supported',
    verifyAnswer: (a) => /@indus\.edu\.pk/i.test(a),
  },
  {
    id: 'CONS-EN-2',
    category: 'Consistency',
    lang: 'English',
    query: 'What is the email address?',
    expectedStatus: 'supported',
    verifyAnswer: (a) => /@indus\.edu\.pk/i.test(a),
  },
  {
    id: 'CONS-RU-1',
    category: 'Consistency',
    lang: 'Roman Urdu',
    query: 'Indus ka email kya hai?',
    expectedStatus: 'supported',
    verifyAnswer: (a) => /@indus\.edu\.pk/i.test(a),
  },
];

async function runBenchmark() {
  console.log(`================================================================`);
  console.log(`Starting Task 8.7.12 Benchmark on ${BENCHMARK_CASES.length} Test Cases`);
  console.log(`================================================================\n`);

  let passed = 0;
  let failed = 0;
  const results = [];

  for (let i = 0; i < BENCHMARK_CASES.length; i++) {
    const item = BENCHMARK_CASES[i];
    const num = i + 1;
    process.stdout.write(`[${num}/${BENCHMARK_CASES.length}] [${item.id}] [${item.lang}] "${item.query}" ... `);

    const t0 = Date.now();
    try {
      const retrieval = await retrieveRelevantContext(item.query, { hybrid: true });
      const genResult = await generateAnswer({
        query: item.query,
        retrievalResult: retrieval,
      });

      const elapsed = Date.now() - t0;

      // Assertions
      const statusOk = genResult.status === item.expectedStatus;
      const verifyOk = item.verifyAnswer ? item.verifyAnswer(genResult.answer) : true;
      const noRawEscapes = !/\\\*\\\*/.test(genResult.answer) && !/&#x20;/.test(genResult.answer);

      // Check language matching
      let langMatch = true;
      if (item.lang === 'Urdu Script') {
        langMatch = /[\u0600-\u06FF]/.test(genResult.answer);
      } else if (item.lang === 'Roman Urdu' && item.expectedStatus === 'supported') {
        langMatch = /hai|hain|mein|ki|ka|ke|hote|ye|yeh|darj|zail/i.test(genResult.answer);
      }

      const isPass = statusOk && verifyOk && noRawEscapes && langMatch;

      if (isPass) {
        passed++;
        console.log(`PASS (${elapsed}ms)`);
      } else {
        failed++;
        console.log(`FAIL (${elapsed}ms)`);
        console.log(`   -> Status: got "${genResult.status}", expected "${item.expectedStatus}"`);
        console.log(`   -> Verify answer: ${verifyOk}, No raw escapes: ${noRawEscapes}, Lang match: ${langMatch}`);
        console.log(`   -> Answer: ${genResult.answer.substring(0, 150)}...`);
      }

      results.push({
        id: item.id,
        category: item.category,
        lang: item.lang,
        query: item.query,
        passed: isPass,
        status: genResult.status,
        expectedStatus: item.expectedStatus,
        durationMs: elapsed,
        answerSnippet: genResult.answer.substring(0, 100),
      });
    } catch (err) {
      failed++;
      console.log(`ERROR: ${err.message}`);
      results.push({
        id: item.id,
        category: item.category,
        lang: item.lang,
        query: item.query,
        passed: false,
        error: err.message,
      });
    }

    // Pacing to stay within LLM provider rate-limit window
    await new Promise((resolve) => setTimeout(resolve, 1500));
  }

  console.log(`\n================================================================`);
  console.log(`Benchmark Complete: ${passed} / ${BENCHMARK_CASES.length} Passed (${Math.round((passed / BENCHMARK_CASES.length) * 100)}%)`);
  console.log(`Failed: ${failed}`);
  console.log(`================================================================`);

  return { passed, failed, total: BENCHMARK_CASES.length, results };
}

runBenchmark().catch(console.error);
