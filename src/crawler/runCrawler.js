#!/usr/bin/env node
/**
 * CLI Runner for Indus University Website Crawler
 * Usage: npm run crawl
 */

import { crawlOfficialWebsite } from './index.js';

// Parse optional CLI overrides (e.g., node src/crawler/runCrawler.js --max-pages=20)
const args = process.argv.slice(2);
const customConfig = {};

for (const arg of args) {
  if (arg.startsWith('--max-pages=')) {
    customConfig.maxPages = parseInt(arg.split('=')[1], 10);
  } else if (arg.startsWith('--rate-limit=')) {
    customConfig.rateLimitMs = parseInt(arg.split('=')[1], 10);
  } else if (arg.startsWith('--timeout=')) {
    customConfig.timeoutMs = parseInt(arg.split('=')[1], 10);
  }
}

console.log('='.repeat(60));
console.log('  INDUS UNIVERSITY OFFICIAL WEBSITE CRAWLER');
console.log('='.repeat(60));

try {
  const { documents, report } = await crawlOfficialWebsite(customConfig);

  console.log('\n' + '='.repeat(60));
  console.log('  CRAWL COMPLETE — SUMMARY');
  console.log('='.repeat(60));
  console.log(`Target URL:      ${report.targetBaseUrl}`);
  console.log(`Duration:        ${report.durationSeconds}s`);
  console.log(`Discovered URLs: ${report.counts.discovered}`);
  console.log(`Attempted:       ${report.counts.attempted}`);
  console.log(`Successful:      ${report.counts.successful}`);
  console.log(`Skipped:         ${report.counts.skipped}`);
  console.log(`Failed:          ${report.counts.failed}`);
  console.log('-'.repeat(60));
  console.log('Skipped Breakdown:');
  for (const [reason, count] of Object.entries(report.skippedReasons)) {
    if (count > 0) {
      console.log(`  - ${reason}: ${count}`);
    }
  }

  if (report.failures.length > 0) {
    console.log('-'.repeat(60));
    console.log('Failures:');
    report.failures.slice(0, 5).forEach(f => {
      console.log(`  - ${f.url}: ${f.reason}`);
    });
    if (report.failures.length > 5) {
      console.log(`  ... and ${report.failures.length - 5} more (see crawl-report.json)`);
    }
  }

  console.log('='.repeat(60));
  process.exit(0);
} catch (error) {
  console.error('\n[Fatal Error] Crawl encountered an unhandled exception:', error);
  process.exit(1);
}
