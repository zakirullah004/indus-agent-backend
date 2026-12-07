/**
 * Performance Evaluator Module
 *
 * Computes performance, latency, and reliability statistics:
 * - Mean, Median (P50), P90, P95, P99 Latency
 * - Component Breakdown: Retrieval ms, Generation ms, Total API ms
 * - Reliability: Success Rate, Timeout Rate, HTTP Error Rate
 */

/**
 * Computes the p-th percentile from a numerical array (0 <= p <= 100)
 */
export function calculatePercentile(numbers = [], p = 50) {
  if (!numbers || numbers.length === 0) return 0;
  const sorted = [...numbers].sort((a, b) => a - b);
  if (sorted.length === 1) return sorted[0];

  const index = (p / 100) * (sorted.length - 1);
  const lower = Math.floor(index);
  const upper = Math.ceil(index);
  const weight = index - lower;

  if (upper === lower) {
    return sorted[lower];
  }
  return Math.round(sorted[lower] * (1 - weight) + sorted[upper] * weight);
}

/**
 * Computes statistical summary (mean, median, P90, P95, P99, min, max) for an array of numbers
 */
export function calculateDistribution(numbers = []) {
  if (!numbers || numbers.length === 0) {
    return { count: 0, mean: 0, median: 0, p90: 0, p95: 0, p99: 0, min: 0, max: 0 };
  }

  const sum = numbers.reduce((acc, v) => acc + v, 0);
  const mean = Math.round(sum / numbers.length);
  const sorted = [...numbers].sort((a, b) => a - b);

  return {
    count: numbers.length,
    mean,
    median: calculatePercentile(sorted, 50),
    p90: calculatePercentile(sorted, 90),
    p95: calculatePercentile(sorted, 95),
    p99: calculatePercentile(sorted, 99),
    min: sorted[0],
    max: sorted[sorted.length - 1],
  };
}

/**
 * Computes comprehensive latency profile across all recorded query records
 */
export function calculateLatencyProfile(records = []) {
  const totalLatencies = [];
  const retrievalLatencies = [];
  const generationLatencies = [];
  const inMemoryBypassLatencies = [];
  const ragGenerationLatencies = [];

  for (const rec of records) {
    if (typeof rec.durationMs === 'number' && rec.durationMs >= 0) {
      totalLatencies.push(rec.durationMs);
      if (rec.isBypass || (rec.generationMs > 0 && rec.durationMs <= 15)) {
        inMemoryBypassLatencies.push(rec.durationMs);
      } else if (rec.generationMs > 0) {
        ragGenerationLatencies.push(rec.durationMs);
      }
    }
    if (typeof rec.retrievalMs === 'number' && rec.retrievalMs >= 0) {
      retrievalLatencies.push(rec.retrievalMs);
    }
    if (typeof rec.generationMs === 'number' && rec.generationMs >= 0) {
      generationLatencies.push(rec.generationMs);
    }
  }

  return {
    total: calculateDistribution(totalLatencies),
    retrieval: calculateDistribution(retrievalLatencies),
    generation: calculateDistribution(generationLatencies),
    inMemoryBypass: calculateDistribution(inMemoryBypassLatencies),
    ragGeneration: calculateDistribution(ragGenerationLatencies),
  };
}

/**
 * Computes reliability and error rate metrics
 */
export function calculateReliabilityMetrics(records = []) {
  const total = records.length;
  if (total === 0) {
    return { total: 0, successful: 0, errors: 0, timeouts: 0, errorRate: 0, timeoutRate: 0, successRate: 0 };
  }

  let errors = 0;
  let timeouts = 0;
  let successful = 0;

  for (const rec of records) {
    if (rec.isTimeout || rec.error === 'LLM_TIMEOUT' || rec.statusCode === 504) {
      timeouts++;
    } else if (rec.isError || rec.status === 'error' || (rec.statusCode && rec.statusCode >= 400)) {
      errors++;
    } else {
      successful++;
    }
  }

  const errorRate = Number(((errors / total) * 100).toFixed(2));
  const timeoutRate = Number(((timeouts / total) * 100).toFixed(2));
  const successRate = Number(((successful / total) * 100).toFixed(2));

  return {
    total,
    successful,
    errors,
    timeouts,
    errorRate,
    timeoutRate,
    successRate,
  };
}
