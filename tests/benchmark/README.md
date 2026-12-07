# Indus University Chatbot Evaluation & Quality Benchmark (Feature 6)

This directory contains the automated evaluation framework and benchmark dataset for measuring retrieval accuracy, answer grounding, safe abstention, multi-turn conversation memory, and operational latency of the `indusWEBAgent` chatbot.

---

## 1. Directory Structure

```
tests/benchmark/
├── dataset/
│   ├── index.js                  # Dataset aggregator, programmatic counts, filter utilities
│   ├── generalQueries.js         # Categories 1–8: Overview, Admissions, Programs, Eligibility, Fees, etc.
│   ├── featureQueries.js         # Categories 9–11: Comparison, Program Finder, Negative / Partial Support
│   └── multiTurnSessions.js      # Categories 12–13: Linguistic variations & 5 Multi-turn sessions
├── evaluators/
│   ├── retrievalEvaluator.js     # Precision@K, Recall@K, MRR, MAP, Target Coverage
│   ├── answerEvaluator.js        # Factual, numeric, citation, markdown, and safe abstention evaluation
│   └── performanceEvaluator.js   # Latency percentiles (P50, P90, P95, P99), error & timeout rates
├── reporters/
│   ├── consoleReporter.js        # Formatted console output with tables
│   └── markdownReporter.js       # Builds full 12-section GitHub Flavored Markdown report
├── runners/
│   ├── runFullBenchmark.js       # Main CLI benchmark runner (Retrieval-only & Full API modes)
│   └── runMultiTurnBenchmark.js  # Dedicated multi-turn session and isolation runner
└── reports/                      # Output directory for generated JSON & Markdown reports
    ├── benchmark-report.md
    ├── comprehensive-benchmark-report.json
    ├── multi-turn-report.md
    └── multi-turn-benchmark-report.json
```

---

## 2. Dataset Overview

- **Categories 1–8 (General Queries):** 70 queries covering University Overview, Admissions, Programs, Eligibility, Fees, Scholarships, Faculties, and Contacts.
- **Categories 9–11 (Advanced Feature Queries):** 30 queries covering University-Wide Program Comparison (Feature 2), Program Finder (Feature 3), and Negative / Partial-Support Queries (Feature 5).
- **Category 12 (Linguistic Diversity):** 10 queries covering Roman Urdu phrasing and colloquial student queries.
- **Category 13 (Multi-Turn Dialogue Sessions):** 5 multi-turn conversation sessions comprising 16 sequential turns.
- **Exact Programmatic Counts:**
  - **Standalone Queries:** 110
  - **Conversational Session Turns:** 16
  - **Total Evaluated Interactions:** 126

All ground truth values are directly derived from official Indus University records and `PROGRAM_REGISTRY`. Fee rates and credit hours for DPT (PKR 7,500 / 189 cr), BBA (PKR 7,779 / 136 cr), BTD (PKR 7,000 / 134 cr), and MSCS (PKR 8,500 / 33 cr) strictly match published schedules.

---

## 3. Execution Commands

### Fast Retrieval Benchmark (Offline Vector Retrieval)
Evaluates retrieval accuracy, Precision@5, Recall@5, and MRR across all 110 standalone queries against ChromaDB without calling the LLM generation runtime.

```bash
npm run benchmark:retrieval
# Or directly:
node tests/benchmark/runners/runFullBenchmark.js --mode=retrieval
```

### Full End-to-End Chat API Benchmark
Executes all queries through the live HTTP endpoint (`POST /api/chat/query`), evaluating retrieval, answer generation, numeric math, citation grounding, safe abstention, and latency percentiles.

```bash
npm run benchmark:full
# Or with options:
node tests/benchmark/runners/runFullBenchmark.js --mode=full --delay=200
```

### Category-Filtered Benchmark
Runs only a specific category of interest:

```bash
node tests/benchmark/runners/runFullBenchmark.js --category="Tuition Fees"
node tests/benchmark/runners/runFullBenchmark.js --category="Program Comparison"
node tests/benchmark/runners/runFullBenchmark.js --category="Program Finder"
```

### Multi-Turn Conversational Session Benchmark
Executes the 5 multi-turn dialogue scenarios sequentially to verify turn retention, profile accumulation, follow-up disambiguation, and session isolation.

```bash
npm run benchmark:multi-turn
# Or directly:
node tests/benchmark/runners/runMultiTurnBenchmark.js
```

---

## 4. Evaluated Metrics

1. **Retrieval Precision@K:** Fraction of retrieved top-K chunks from verified target documents.
2. **Retrieval Recall@K (Hit Rate):** Whether at least one target chunk appears in top-K results.
3. **Mean Reciprocal Rank (MRR):** Harmonic mean of the first relevant chunk's rank ($\frac{1}{\text{rank}}$).
4. **Factual Accuracy:** Complete presence of required facts without forbidden hallucinated claims.
5. **Numeric Accuracy:** Verification that fee rates and total calculation products match official formulas.
6. **Safe Abstention Rate:** Affirmative polite abstention on unverified or non-existent degrees/campuses.
7. **Latency Profile:** Mean, Median ($P_{50}$), $P_{90}$, $P_{95}$, $P_{99}$, Min, and Max response times.
