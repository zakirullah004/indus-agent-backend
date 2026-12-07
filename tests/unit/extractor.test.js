import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractTextFromHtml,
  isHtmlContentType,
  evaluatePageContent,
  isGenericUniversityTitle
} from '../../src/extractor/index.js';

test('Content-Type Validation - HTML Only', () => {
  assert.strictEqual(isHtmlContentType('text/html; charset=UTF-8'), true);
  assert.strictEqual(isHtmlContentType('text/html'), true);
  assert.strictEqual(isHtmlContentType('application/xhtml+xml'), true);

  // Non-HTML types must be rejected
  assert.strictEqual(isHtmlContentType('application/pdf'), false);
  assert.strictEqual(isHtmlContentType('image/jpeg'), false);
  assert.strictEqual(isHtmlContentType('application/json'), false);
  assert.strictEqual(isHtmlContentType('text/css'), false);
  assert.strictEqual(isHtmlContentType('application/octet-stream'), false);
  assert.strictEqual(isHtmlContentType(null), false);
  assert.strictEqual(isHtmlContentType(''), false);
});

test('Portal Login Boilerplate Removal (Inside Generic Divs and Modals)', () => {
  const htmlWithPortalModal = `
<!DOCTYPE html>
<html>
<head>
  <title>Indus University | The Top-Ranked University in Karachi</title>
</head>
<body>
  <!-- Modal overlay with login cards inside generic divs -->
  <div id="indus_cms_portals" class="indus-modal-overlay">
    <div class="indus-modal-container">
      <div class="indus-modal-content">
        <div class="indus-header-title">
          <h3>Portal Login</h3>
        </div>
        <div class="indus-modal-cards-row">
          <a class="indus-login-card" href="/student-app">Student Login</a>
          <a class="indus-login-card" href="/faculty-app">Faculty Login</a>
          <a class="indus-login-card" href="/faculty-local">Faculty Login Local</a>
          <a class="indus-login-card" href="/admission-app">Student Admission</a>
        </div>
      </div>
    </div>
  </div>

  <main>
    <h1>Fee Structure & Scholarship Policy Fall 2026</h1>
    <p>Indus University offers generous merit and need-based scholarships for Fall 2026.</p>
  </main>
</body>
</html>
`;

  const result = extractTextFromHtml(htmlWithPortalModal, 'https://www.indus.edu.pk/fee.php');

  // Verify that Portal Login boilerplate is completely stripped
  assert.strictEqual(result.text.includes('Portal Login'), false, 'Portal Login text must be removed');
  assert.strictEqual(result.text.includes('Student Login'), false, 'Student Login text must be removed');
  assert.strictEqual(result.text.includes('Faculty Login Local'), false, 'Faculty Login Local must be removed');
  assert.strictEqual(result.text.includes('Student Admission'), false, 'Student Admission card text must be removed');

  // Verify meaningful content is preserved
  assert.strictEqual(result.text.includes('Fee Structure & Scholarship Policy Fall 2026'), true);
  assert.strictEqual(result.text.includes('Indus University offers generous merit and need-based scholarships'), true);
});

test('Meaningful Title Extraction - Generic Title Replaced with Page H1', () => {
  const genericHtml = `
<!DOCTYPE html>
<html>
<head>
  <title>Indus University | The Top-Ranked University in Karachi</title>
</head>
<body>
  <main>
    <h1>Board of Governors (BOG)</h1>
    <p>The Board of Governors is the supreme governing body of Indus University.</p>
  </main>
</body>
</html>
`;

  const result = extractTextFromHtml(genericHtml, 'https://www.indus.edu.pk/bog.php');

  // Since HTML title is the generic university string, title should be derived from the page's specific H1
  assert.strictEqual(result.title, 'Board of Governors (BOG) | Indus University');
});

test('Homepage Clean Title Handling (No Concatenated PDF Notices or SVGs)', () => {
  const homepageHtml = `
<!DOCTYPE html>
<html>
<head>
  <title>Indus University | The Top-Ranked University in Karachi</title>
</head>
<body>
  <div class="banner">
    <svg><title>PDF Notices</title></svg>
  </div>
  <main>
    <h1>Shaping Futures as the Top University in Karachi</h1>
    <p>Welcome to Indus University, established in 2004.</p>
  </main>
</body>
</html>
`;

  const result = extractTextFromHtml(homepageHtml, 'https://www.indus.edu.pk/');

  // Clean title for root homepage without "PDF Notices"
  assert.strictEqual(result.title, 'Indus University | The Top-Ranked University in Karachi');
  assert.strictEqual(result.title.includes('PDF Notices'), false, 'PDF Notices must not be concatenated to title');
});

test('Preservation of Table Content (Fee Figures and Policies)', () => {
  const tableHtml = `
<!DOCTYPE html>
<html>
<head><title>Academic Programs | Indus University</title></head>
<body>
  <main>
    <h1>Grading Criteria</h1>
    <table>
      <thead>
        <tr><th>Grade</th><th>Marks</th><th>Grade Points</th></tr>
      </thead>
      <tbody>
        <tr><td>A</td><td>85 Above</td><td>4.0</td></tr>
        <tr><td>B</td><td>71-74</td><td>3.00</td></tr>
        <tr><td>F</td><td>Below 50</td><td>0.0</td></tr>
      </tbody>
    </table>
  </main>
</body>
</html>
`;

  const result = extractTextFromHtml(tableHtml, 'https://www.indus.edu.pk/examination.php');

  // Verify table rows and cells are properly preserved
  assert.strictEqual(result.text.includes('Grade | Marks | Grade Points'), true);
  assert.strictEqual(result.text.includes('A | 85 Above | 4.0'), true);
  assert.strictEqual(result.text.includes('B | 71-74 | 3.00'), true);
  assert.strictEqual(result.text.includes('F | Below 50 | 0.0'), true);
});

test('Content Evaluation - Retain Useful Short Pages vs Skip Empty Stubs', () => {
  // 1. Useful short page (Contact page with email and phone numbers)
  const contactText = `
## Contact Us

Location: ST-2D, Block-17, Gulshan-e-Iqbal Adjacent to National Stadium, Karachi, Pakistan.
Email: admission@indus.edu.pk
Toll Free Number: 021 34801430-35
`;
  const contactEval = evaluatePageContent(contactText, 'https://www.indus.edu.pk/contact.php');
  assert.strictEqual(contactEval.isEligible, true, 'Contact page must be marked as eligible for RAG');
  assert.strictEqual(contactEval.reason, null);

  // 2. Empty or near-empty stub (less than 50 characters)
  const nearEmptyText = '   ## Portal Login   ';
  const nearEmptyEval = evaluatePageContent(nearEmptyText, 'https://www.indus.edu.pk/stub.php');
  assert.strictEqual(nearEmptyEval.isEligible, false);
  assert.strictEqual(nearEmptyEval.reason, 'empty_or_near_empty');

  // 3. Stub page with only headings and no substantive text (e.g. calendar stub)
  const stubHeadingText = `
## INDUS UNIVERSITY
## Academic Calendar 2026-2027
`;
  const stubEval = evaluatePageContent(stubHeadingText, 'https://www.indus.edu.pk/calendar.php');
  assert.strictEqual(stubEval.isEligible, false, 'Heading-only stub with no dates must be skipped');
  assert.strictEqual(stubEval.reason, 'stub_without_useful_content');
});

test('HTML Text Extraction - Empty and Malformed HTML Handling', () => {
  const emptyResult = extractTextFromHtml('', 'https://www.indus.edu.pk');
  assert.strictEqual(emptyResult.title, '');
  assert.strictEqual(emptyResult.text, '');
  assert.strictEqual(emptyResult.links.length, 0);

  const minimalHtml = '<html><body><p>   Only a small snippet with some text   </p></body></html>';
  const minResult = extractTextFromHtml(minimalHtml, 'https://www.indus.edu.pk/test');
  assert.strictEqual(minResult.text, 'Only a small snippet with some text');
  assert.strictEqual(minResult.canonicalUrl, null);
});
