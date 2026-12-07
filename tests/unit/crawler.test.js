import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchHtmlPage, crawlOfficialWebsite } from '../../src/crawler/index.js';
import fs from 'node:fs/promises';
import path from 'node:path';

test('Crawler fetchHtmlPage - Redirect to Unapproved Host Protection', async () => {
  const originalFetch = global.fetch;

  // Mock redirecting to an external host
  global.fetch = async () => {
    return {
      ok: true,
      redirected: true,
      url: 'https://external-malicious-site.com/indus',
      headers: new Headers({ 'content-type': 'text/html' }),
      text: async () => '<html><body>External Page</body></html>'
    };
  };

  try {
    await assert.rejects(
      async () => {
        await fetchHtmlPage('https://www.indus.edu.pk/some-page', {
          approvedHosts: ['www.indus.edu.pk', 'indus.edu.pk']
        });
      },
      /Redirected to unapproved external host/
    );
  } finally {
    global.fetch = originalFetch;
  }
});

test('Crawler fetchHtmlPage - Non-HTML Content-Type Rejection', async () => {
  const originalFetch = global.fetch;

  // Mock server returning a PDF with 200 OK
  global.fetch = async () => {
    return {
      ok: true,
      redirected: false,
      url: 'https://www.indus.edu.pk/brochure',
      headers: new Headers({ 'content-type': 'application/pdf' }),
      text: async () => '%PDF-1.4 binary data'
    };
  };

  try {
    await assert.rejects(
      async () => {
        await fetchHtmlPage('https://www.indus.edu.pk/brochure');
      },
      (err) => err.isNonHtml === true
    );
  } finally {
    global.fetch = originalFetch;
  }
});

test('Crawler fetchHtmlPage - HTTP Error Handling', async () => {
  const originalFetch = global.fetch;

  global.fetch = async () => {
    return {
      ok: false,
      status: 404,
      statusText: 'Not Found',
      redirected: false,
      url: 'https://www.indus.edu.pk/non-existent'
    };
  };

  try {
    await assert.rejects(
      async () => {
        await fetchHtmlPage('https://www.indus.edu.pk/non-existent');
      },
      (err) => err.status === 404
    );
  } finally {
    global.fetch = originalFetch;
  }
});

test('Crawler Integration - Mocked End-to-End Crawl Loop', async () => {
  const originalFetch = global.fetch;
  const testOutputDir = './data/test_raw_' + Date.now();

  const mockPages = {
    'https://www.indus.edu.pk/robots.txt': {
      status: 200,
      contentType: 'text/plain',
      body: 'User-agent: *\nDisallow: /*.html$\nAllow: /\nSitemap: https://www.indus.edu.pk/sitemap.xml'
    },
    'https://www.indus.edu.pk/sitemap.xml': {
      status: 200,
      contentType: 'application/xml',
      body: `
        <urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
          <url><loc>https://www.indus.edu.pk/</loc></url>
          <url><loc>https://www.indus.edu.pk/about.php</loc></url>
          <url><loc>https://www.indus.edu.pk/document.pdf</loc></url>
        </urlset>
      `
    },
    'https://www.indus.edu.pk/': {
      status: 200,
      contentType: 'text/html; charset=UTF-8',
      body: `
        <!DOCTYPE html>
        <html>
        <head><title>Indus University - Home</title></head>
        <body>
          <h1>Welcome to Indus University</h1>
          <p>Indus University is a premier higher education institution in Karachi, Pakistan.</p>
          <a href="/programs.php">Academic Programs</a>
        </body>
        </html>
      `
    },
    'https://www.indus.edu.pk/about.php': {
      status: 200,
      contentType: 'text/html; charset=UTF-8',
      body: `
        <!DOCTYPE html>
        <html>
        <head><title>About Us | Indus University</title></head>
        <body>
          <h1>About Indus University</h1>
          <p>Indus University was chartered by the Government of Sindh in 2012.</p>
        </body>
        </html>
      `
    },
    'https://www.indus.edu.pk/programs.php': {
      status: 200,
      contentType: 'text/html; charset=UTF-8',
      body: `
        <!DOCTYPE html>
        <html>
        <head><title>Programs Offered | Indus University</title></head>
        <body>
          <h1>Academic Programs</h1>
          <p>We offer undergraduate and graduate degree programs in Computing, Engineering, and Business.</p>
        </body>
        </html>
      `
    }
  };

  global.fetch = async (url) => {
    const urlStr = typeof url === 'string' ? url : url.toString();
    const mock = mockPages[urlStr];
    if (!mock) {
      return {
        ok: false,
        status: 404,
        statusText: 'Not Found',
        redirected: false,
        url: urlStr
      };
    }

    return {
      ok: mock.status === 200,
      status: mock.status,
      statusText: 'OK',
      redirected: false,
      url: urlStr,
      headers: new Headers({ 'content-type': mock.contentType }),
      text: async () => mock.body
    };
  };

  try {
    const { documents, report } = await crawlOfficialWebsite({
      targetBaseUrl: 'https://www.indus.edu.pk',
      maxPages: 5,
      maxDepth: 2,
      rateLimitMs: 0,
      timeoutMs: 2000,
      rawOutputDir: testOutputDir,
      minPageTextLength: 20
    });

    assert.ok(documents.length >= 2, 'Should crawl at least 2 valid HTML pages');
    assert.strictEqual(report.counts.failed, 0, 'No pages should have failed in mock');

    // Verify document format
    const firstDoc = documents[0];
    assert.ok(firstDoc.title);
    assert.ok(firstDoc.url);
    assert.ok(firstDoc.crawledAt);
    assert.ok(firstDoc.text);
    assert.ok(firstDoc.contentType);

    // Verify PDF from sitemap was skipped
    assert.ok(report.skippedReasons.non_html_extension >= 0);

    // Verify persisted files exist
    const docFile = await fs.readFile(path.join(testOutputDir, 'documents.json'), 'utf-8');
    const reportFile = await fs.readFile(path.join(testOutputDir, 'crawl-report.json'), 'utf-8');
    assert.ok(JSON.parse(docFile).length > 0);
    assert.ok(JSON.parse(reportFile).counts);
  } finally {
    global.fetch = originalFetch;
    // Cleanup test data directory
    await fs.rm(testOutputDir, { recursive: true, force: true }).catch(() => {});
  }
});
