/**
 * Website Crawling Module for Indus University
 *
 * Scope & Constraints:
 * - Restricts requests strictly to approved Indus University official hostnames and HTTPS.
 * - Discovers pages via official sitemap with internal links fallback.
 * - Respects robots.txt rules and polite crawl delays.
 * - Strictly filters out PDFs, images, binaries, scripts, styles, and non-HTML assets.
 * - Enforces limits on maximum pages, request timeout, and crawl depth.
 * - Deduplicates URLs, removes fragments and session/tracking query parameters.
 * - Rejects external redirects and handles network/HTTP errors safely.
 * - Saves raw documents and crawl report under data/raw/.
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { config } from '../config/index.js';
import {
  isApprovedHost,
  normalizeUrl,
  isNonHtmlResource,
  isPrivateOrRestricted,
  parseRobotsTxt,
  isDisallowedByRobots
} from './urlUtils.js';
import {
  extractTextFromHtml,
  isHtmlContentType,
  evaluatePageContent
} from '../extractor/index.js';

const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));

/**
 * Fetches robots.txt and sitemap URLs from the target base URL.
 * @param {string} baseUrl
 * @param {object} options
 * @returns {Promise<{ disallowRules: RegExp[], sitemapUrls: string[], totalSitemapCount: number }>}
 */
export async function fetchRobotsAndSitemaps(baseUrl, options = {}) {
  const timeoutMs = options.timeoutMs || 20000;
  const userAgent = options.userAgent || 'IndusRAGBot/1.0';
  let disallowRules = [];
  let sitemapCandidateUrls = [];
  let totalSitemapCount = 0;

  // 1. Fetch robots.txt
  try {
    const robotsUrl = new URL('/robots.txt', baseUrl).toString();
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);

    const res = await fetch(robotsUrl, {
      signal: controller.signal,
      headers: { 'User-Agent': userAgent }
    });
    clearTimeout(timeout);

    if (res.ok) {
      const robotsContent = await res.text();
      const parsed = parseRobotsTxt(robotsContent);
      disallowRules = parsed.disallowRules;
      sitemapCandidateUrls = parsed.sitemaps;
    }
  } catch (err) {
    console.warn(`[Crawler] Warning: Unable to fetch robots.txt: ${err.message}`);
  }

  // Fallback to default sitemap location if none discovered
  if (!sitemapCandidateUrls.length) {
    sitemapCandidateUrls.push(new URL('/sitemap.xml', baseUrl).toString());
  }

  // 2. Fetch sitemaps and collect page URLs
  const sitemapUrls = [];
  for (const sitemapUrl of sitemapCandidateUrls) {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), timeoutMs);

      const res = await fetch(sitemapUrl, {
        signal: controller.signal,
        headers: { 'User-Agent': userAgent }
      });
      clearTimeout(timeout);

      if (res.ok) {
        const xml = await res.text();
        const matches = [...xml.matchAll(/<loc>\s*(.*?)\s*<\/loc>/gi)];
        totalSitemapCount += matches.length;

        for (const match of matches) {
          const loc = match[1];
          const normalized = normalizeUrl(loc, baseUrl);
          if (
            normalized &&
            isApprovedHost(normalized) &&
            !isNonHtmlResource(normalized) &&
            !isPrivateOrRestricted(normalized) &&
            !isDisallowedByRobots(normalized, disallowRules)
          ) {
            sitemapUrls.push(normalized);
          }
        }
      }
    } catch (err) {
      console.warn(`[Crawler] Warning: Failed to fetch sitemap ${sitemapUrl}: ${err.message}`);
    }
  }

  const uniqueSitemapUrls = Array.from(new Set(sitemapUrls));
  return {
    disallowRules,
    sitemapUrls: uniqueSitemapUrls,
    totalSitemapCount
  };
}

/**
 * Safely fetches a single HTML page with timeouts, host validation, redirect protection, and retry.
 * @param {string} url
 * @param {object} options
 * @returns {Promise<{ html: string, contentType: string, finalUrl: string }>}
 */
export async function fetchHtmlPage(url, options = {}) {
  const timeoutMs = options.timeoutMs || 20000;
  const userAgent = options.userAgent || 'IndusRAGBot/1.0';
  const approvedHosts = options.approvedHosts || ['www.indus.edu.pk', 'indus.edu.pk'];
  const maxRetries = options.retries !== undefined ? options.retries : 1;

  let lastError;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    if (attempt > 0) {
      await sleep(1000); // 1s backoff on retry
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await fetch(url, {
        signal: controller.signal,
        headers: {
          'User-Agent': userAgent,
          'Accept': 'text/html,application/xhtml+xml'
        },
        redirect: 'follow'
      });

      clearTimeout(timeout);

      // Reject redirects to unapproved external hosts
      if (response.redirected && !isApprovedHost(response.url, approvedHosts)) {
        throw new Error(`Redirected to unapproved external host: ${response.url}`);
      }

      if (!response.ok) {
        const error = new Error(`HTTP ${response.status}: ${response.statusText}`);
        error.status = response.status;
        throw error;
      }

      const contentType = response.headers.get('content-type') || '';
      if (!isHtmlContentType(contentType)) {
        const error = new Error(`Non-HTML Content-Type encountered: ${contentType}`);
        error.isNonHtml = true;
        error.contentType = contentType;
        throw error;
      }

      const html = await response.text();
      return { html, contentType, finalUrl: response.url };
    } catch (err) {
      clearTimeout(timeout);
      lastError = err;

      // Do not retry client 404s, unapproved host redirects, or non-HTML responses
      if (err.isNonHtml || err.status === 404 || (err.message && err.message.includes('Redirected to unapproved'))) {
        throw err;
      }
    }
  }

  throw lastError;
}

/**
 * Main crawler execution function.
 * @param {object} customConfig - Optional overrides for crawler configuration
 * @returns {Promise<{ documents: Array, report: object }>}
 */
export async function crawlOfficialWebsite(customConfig = {}) {
  const opts = {
    targetBaseUrl: customConfig.targetBaseUrl || config.crawler.targetBaseUrl,
    approvedHosts: customConfig.approvedHosts || config.crawler.approvedHosts,
    maxPages: customConfig.maxPages || config.crawler.maxPages,
    maxDepth: customConfig.maxDepth || config.crawler.maxDepth,
    rateLimitMs: customConfig.rateLimitMs !== undefined ? customConfig.rateLimitMs : config.crawler.rateLimitMs,
    timeoutMs: customConfig.timeoutMs || config.crawler.timeoutMs,
    userAgent: customConfig.userAgent || config.crawler.userAgent,
    rawOutputDir: customConfig.rawOutputDir || config.crawler.rawOutputDir,
    minPageTextLength: customConfig.minPageTextLength || config.crawler.minPageTextLength,
  };

  const startedAt = new Date().toISOString();
  console.log(`[Crawler] Starting crawl for: ${opts.targetBaseUrl}`);
  console.log(`[Crawler] Max pages: ${opts.maxPages}, Rate limit: ${opts.rateLimitMs}ms, Timeout: ${opts.timeoutMs}ms, Max depth: ${opts.maxDepth}`);

  const report = {
    targetBaseUrl: opts.targetBaseUrl,
    startedAt,
    finishedAt: null,
    durationSeconds: 0,
    sitemapStats: {
      totalFoundInSitemap: 0,
      eligibleHtmlFoundInSitemap: 0
    },
    counts: {
      discovered: 0,
      attempted: 0,
      successful: 0,
      skipped: 0,
      failed: 0,
    },
    skippedReasons: {
      disallowed_by_robots: 0,
      non_html_extension: 0,
      unapproved_host: 0,
      private_or_restricted: 0,
      non_html_content_type: 0,
      empty_or_near_empty: 0,
      stub_without_useful_content: 0,
      duplicate_or_visited: 0,
      max_depth_exceeded: 0,
    },
    failures: []
  };

  const queue = [];
  const discoveredUrls = new Set();
  const visitedUrls = new Set();
  const successfulDocuments = [];

  // Step 1: Discover sitemaps and robots rules
  console.log(`[Crawler] Fetching robots.txt and sitemap...`);
  const { disallowRules, sitemapUrls, totalSitemapCount } = await fetchRobotsAndSitemaps(opts.targetBaseUrl, {
    timeoutMs: opts.timeoutMs,
    userAgent: opts.userAgent
  });

  report.sitemapStats.totalFoundInSitemap = totalSitemapCount;
  report.sitemapStats.eligibleHtmlFoundInSitemap = sitemapUrls.length;

  console.log(`[Crawler] Sitemap Discovery: ${totalSitemapCount} total entries found, ${sitemapUrls.length} eligible HTML URLs.`);
  console.log(`[Crawler] Found ${disallowRules.length} robots disallow rules.`);

  // Enqueue sitemap URLs
  for (const url of sitemapUrls) {
    if (!discoveredUrls.has(url)) {
      discoveredUrls.add(url);
      queue.push({ url, depth: 0 });
    }
  }

  // Fallback: Ensure targetBaseUrl root is enqueued first
  const normalizedRoot = normalizeUrl(opts.targetBaseUrl, opts.targetBaseUrl);
  if (normalizedRoot) {
    if (!discoveredUrls.has(normalizedRoot)) {
      discoveredUrls.add(normalizedRoot);
      queue.unshift({ url: normalizedRoot, depth: 0 });
    } else {
      // Ensure homepage is at the front of the queue
      const existingIdx = queue.findIndex(item => item.url === normalizedRoot);
      if (existingIdx > 0) {
        const [rootItem] = queue.splice(existingIdx, 1);
        queue.unshift(rootItem);
      }
    }
  }

  report.counts.discovered = discoveredUrls.size;

  // Step 2: Main crawling loop
  while (queue.length > 0 && report.counts.attempted < opts.maxPages) {
    const { url, depth } = queue.shift();

    if (visitedUrls.has(url)) {
      report.counts.skipped++;
      report.skippedReasons.duplicate_or_visited++;
      continue;
    }
    visitedUrls.add(url);

    // Pre-request validations
    if (!isApprovedHost(url, opts.approvedHosts)) {
      report.counts.skipped++;
      report.skippedReasons.unapproved_host++;
      continue;
    }

    if (isNonHtmlResource(url)) {
      report.counts.skipped++;
      report.skippedReasons.non_html_extension++;
      continue;
    }

    if (isPrivateOrRestricted(url)) {
      report.counts.skipped++;
      report.skippedReasons.private_or_restricted++;
      continue;
    }

    if (isDisallowedByRobots(url, disallowRules)) {
      report.counts.skipped++;
      report.skippedReasons.disallowed_by_robots++;
      continue;
    }

    // Rate limiting delay (politeness)
    if (report.counts.attempted > 0 && opts.rateLimitMs > 0) {
      await sleep(opts.rateLimitMs);
    }

    report.counts.attempted++;
    console.log(`[Crawler] [${report.counts.attempted}/${opts.maxPages}] (Depth: ${depth}) Fetching: ${url}`);

    try {
      const { html, contentType, finalUrl } = await fetchHtmlPage(url, {
        timeoutMs: opts.timeoutMs,
        userAgent: opts.userAgent,
        approvedHosts: opts.approvedHosts
      });

      // Extract text content and metadata
      const extracted = extractTextFromHtml(html, finalUrl || url);

      // Evaluate whether the content is useful or an empty/non-informative stub
      const evalResult = evaluatePageContent(extracted.text, finalUrl || url);
      if (!evalResult.isEligible) {
        console.log(`[Crawler] Skipped non-eligible page (${evalResult.reason}, text len: ${extracted.text.length}): ${url}`);
        report.counts.skipped++;
        if (report.skippedReasons[evalResult.reason] !== undefined) {
          report.skippedReasons[evalResult.reason]++;
        } else {
          report.skippedReasons[evalResult.reason] = 1;
        }
        continue;
      }

      // Add to successful documents
      const doc = {
        title: extracted.title || 'Indus University',
        url: extracted.canonicalUrl || normalizeUrl(finalUrl || url, opts.targetBaseUrl),
        crawledAt: new Date().toISOString(),
        text: extracted.text,
        contentType: contentType || 'text/html'
      };

      successfulDocuments.push(doc);
      report.counts.successful++;
      console.log(`[Crawler] Extracted: "${doc.title}" (${doc.text.length} chars)`);

      // Enqueue newly discovered internal links if within maxDepth
      if (depth < opts.maxDepth) {
        for (const link of extracted.links) {
          if (!discoveredUrls.has(link)) {
            discoveredUrls.add(link);
            report.counts.discovered++;
            if (
              !isDisallowedByRobots(link, disallowRules) &&
              !isPrivateOrRestricted(link) &&
              !isNonHtmlResource(link)
            ) {
              queue.push({ url: link, depth: depth + 1 });
            }
          }
        }
      }
    } catch (err) {
      if (err.isNonHtml) {
        report.counts.skipped++;
        report.skippedReasons.non_html_content_type++;
        console.log(`[Crawler] Skipped non-HTML content type (${err.contentType}): ${url}`);
      } else {
        report.counts.failed++;
        report.failures.push({
          url,
          status: err.status || null,
          reason: err.message
        });
        console.warn(`[Crawler] Failed fetching ${url}: ${err.message}`);
      }
    }
  }

  // Wrap up crawl stats
  const finishedAt = new Date().toISOString();
  report.finishedAt = finishedAt;
  report.durationSeconds = Math.round((new Date(finishedAt).getTime() - new Date(startedAt).getTime()) / 1000);

  // Step 3: Persist documents and report to data/raw/
  try {
    await fs.mkdir(opts.rawOutputDir, { recursive: true });

    const documentsFile = path.join(opts.rawOutputDir, 'documents.json');
    await fs.writeFile(documentsFile, JSON.stringify(successfulDocuments, null, 2), 'utf-8');
    console.log(`[Crawler] Saved ${successfulDocuments.length} documents to: ${documentsFile}`);

    const reportFile = path.join(opts.rawOutputDir, 'crawl-report.json');
    await fs.writeFile(reportFile, JSON.stringify(report, null, 2), 'utf-8');
    console.log(`[Crawler] Saved crawl report to: ${reportFile}`);
  } catch (err) {
    console.error(`[Crawler] Error saving crawl output: ${err.message}`);
  }

  return { documents: successfulDocuments, report };
}
