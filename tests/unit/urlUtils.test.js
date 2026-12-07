import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isApprovedHost,
  normalizeUrl,
  isNonHtmlResource,
  isPrivateOrRestricted,
  parseRobotsTxt,
  isDisallowedByRobots
} from '../../src/crawler/urlUtils.js';

test('URL Validation - Approved Hosts and HTTPS', () => {
  // Valid official HTTPS hosts
  assert.strictEqual(isApprovedHost('https://www.indus.edu.pk/'), true);
  assert.strictEqual(isApprovedHost('https://indus.edu.pk/contact.php'), true);

  // Insecure HTTP must be rejected
  assert.strictEqual(isApprovedHost('http://www.indus.edu.pk/'), false);

  // External domains must be rejected
  assert.strictEqual(isApprovedHost('https://google.com'), false);
  assert.strictEqual(isApprovedHost('https://facebook.com/indusuniversity'), false);

  // Unapproved subdomains must be rejected
  assert.strictEqual(isApprovedHost('https://mail.indus.edu.pk'), false);
  assert.strictEqual(isApprovedHost('https://external-site.com/indus.edu.pk'), false);

  // Invalid URLs must be rejected
  assert.strictEqual(isApprovedHost('not-a-valid-url'), false);
});

test('Non-HTML Resource Filtering', () => {
  // Document and media formats must be detected as non-HTML
  assert.strictEqual(isNonHtmlResource('https://www.indus.edu.pk/docs/fee_structure.pdf'), true);
  assert.strictEqual(isNonHtmlResource('https://www.indus.edu.pk/images/banner.jpg'), true);
  assert.strictEqual(isNonHtmlResource('https://www.indus.edu.pk/assets/logo.png'), true);
  assert.strictEqual(isNonHtmlResource('https://www.indus.edu.pk/files/handbook.docx'), true);
  assert.strictEqual(isNonHtmlResource('https://www.indus.edu.pk/media/convocation.mp4'), true);
  assert.strictEqual(isNonHtmlResource('https://www.indus.edu.pk/downloads/forms.zip'), true);
  assert.strictEqual(isNonHtmlResource('https://www.indus.edu.pk/assets/style.css'), true);
  assert.strictEqual(isNonHtmlResource('https://www.indus.edu.pk/js/main.js'), true);

  // Standard web pages must NOT be flagged as non-HTML
  assert.strictEqual(isNonHtmlResource('https://www.indus.edu.pk/'), false);
  assert.strictEqual(isNonHtmlResource('https://www.indus.edu.pk/contact.php'), false);
  assert.strictEqual(isNonHtmlResource('https://www.indus.edu.pk/about-us'), false);
  assert.strictEqual(isNonHtmlResource('https://www.indus.edu.pk/departments/computer-science'), false);
});

test('Duplicate URL Handling & Normalization', () => {
  const base = 'https://www.indus.edu.pk';

  // Fragment removal: URLs with different fragments must normalize to the exact same URL
  const withFragment1 = normalizeUrl('https://www.indus.edu.pk/admissions#fees', base);
  const withFragment2 = normalizeUrl('https://www.indus.edu.pk/admissions#requirements', base);
  const cleanUrl = normalizeUrl('https://www.indus.edu.pk/admissions', base);
  assert.strictEqual(withFragment1, cleanUrl);
  assert.strictEqual(withFragment2, cleanUrl);

  // Tracking and session query parameter stripping
  const withTracking = normalizeUrl('https://www.indus.edu.pk/programs.php?utm_source=facebook&utm_medium=cpc&session_id=123', base);
  const cleanProgram = normalizeUrl('https://www.indus.edu.pk/programs.php', base);
  assert.strictEqual(withTracking, cleanProgram);

  // Host standardization (indus.edu.pk -> www.indus.edu.pk)
  const nonWww = normalizeUrl('https://indus.edu.pk/history.php', base);
  const www = normalizeUrl('https://www.indus.edu.pk/history.php', base);
  assert.strictEqual(nonWww, www);

  // Relative link resolution
  assert.strictEqual(normalizeUrl('/contact.php', base), 'https://www.indus.edu.pk/contact.php');
  assert.strictEqual(normalizeUrl('about.php', 'https://www.indus.edu.pk/sub/'), 'https://www.indus.edu.pk/sub/about.php');

  // Trailing slash normalization for non-root paths
  assert.strictEqual(normalizeUrl('https://www.indus.edu.pk/faculty/', base), 'https://www.indus.edu.pk/faculty');
  assert.strictEqual(normalizeUrl('https://www.indus.edu.pk/', base), 'https://www.indus.edu.pk/');

  // Scheme exclusions: javascript:, mailto:, tel:
  assert.strictEqual(normalizeUrl('javascript:void(0)', base), null);
  assert.strictEqual(normalizeUrl('mailto:info@indus.edu.pk', base), null);
  assert.strictEqual(normalizeUrl('tel:+9221111400300', base), null);
});

test('Private and Restricted Path Detection', () => {
  // Private / Admin / Portal areas must be detected
  assert.strictEqual(isPrivateOrRestricted('https://www.indus.edu.pk/admin/index.php'), true);
  assert.strictEqual(isPrivateOrRestricted('https://www.indus.edu.pk/wp-admin/'), true);
  assert.strictEqual(isPrivateOrRestricted('https://www.indus.edu.pk/login'), true);
  assert.strictEqual(isPrivateOrRestricted('https://www.indus.edu.pk/lms/course'), true);
  assert.strictEqual(isPrivateOrRestricted('https://www.indus.edu.pk/portal/student'), true);
  assert.strictEqual(isPrivateOrRestricted('https://www.indus.edu.pk/cpanel'), true);

  // Public pages must NOT be flagged
  assert.strictEqual(isPrivateOrRestricted('https://www.indus.edu.pk/'), false);
  assert.strictEqual(isPrivateOrRestricted('https://www.indus.edu.pk/history.php'), false);
  assert.strictEqual(isPrivateOrRestricted('https://www.indus.edu.pk/contact.php'), false);
});

test('Robots.txt Parsing and Disallow Rules', () => {
  const robotsSample = `
User-agent: *
Disallow: /*.html$
Disallow: /private/
Allow: /
Sitemap: https://www.indus.edu.pk/sitemap.xml
`;

  const { disallowRules, sitemaps } = parseRobotsTxt(robotsSample);
  assert.strictEqual(sitemaps.length, 1);
  assert.strictEqual(sitemaps[0], 'https://www.indus.edu.pk/sitemap.xml');
  assert.strictEqual(disallowRules.length, 2);

  // Check matching against disallowed pattern /*.html$
  assert.strictEqual(isDisallowedByRobots('https://www.indus.edu.pk/index.html', disallowRules), true);
  assert.strictEqual(isDisallowedByRobots('https://www.indus.edu.pk/about.html', disallowRules), true);
  assert.strictEqual(isDisallowedByRobots('https://www.indus.edu.pk/private/info', disallowRules), true);

  // Allowed pages (like .php and root)
  assert.strictEqual(isDisallowedByRobots('https://www.indus.edu.pk/', disallowRules), false);
  assert.strictEqual(isDisallowedByRobots('https://www.indus.edu.pk/contact.php', disallowRules), false);
});
