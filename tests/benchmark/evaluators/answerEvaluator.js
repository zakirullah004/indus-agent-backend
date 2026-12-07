/**
 * Answer Evaluator Module
 *
 * Evaluates generated answer quality across multiple dimensions:
 * 1. Status & Sufficiency Classification
 * 2. Factual Accuracy & Grounded Claim Verification
 * 3. Numeric & Fee Calculation Accuracy
 * 4. Completeness & Pattern Conformance
 * 5. Hallucination Detection & Forbidden Term Rejection
 * 6. Citation Validity & Markdown Link Syntax
 * 7. Safe Abstention & Partial Support Classification
 * 8. Clean Markdown Formatting
 * 9. Explicit Manual Review Flagging for Subjective/Semantic Cases
 */

import { chunkMatchesExpected, normalizeUrl } from './retrievalEvaluator.js';

/**
 * Checks for markdown formatting defects:
 * - Raw unescaped asterisks (e.g. \*\*)
 * - Malformed link syntax (e.g. [[...]], [text]() )
 * - HTML entity artifacts (e.g. &#x20;, &nbsp;)
 */
export function checkMarkdownCleanliness(text) {
  if (!text || typeof text !== 'string') return { isClean: true, issues: [] };

  const issues = [];
  if (/\\\*\\\*/.test(text)) {
    issues.push('Raw escaped asterisks (\\*\\*) found in answer markdown');
  }
  if (/\[\[.*?\]\]/.test(text)) {
    issues.push('Double bracket syntax ([[...]]) found in answer markdown');
  }
  if (/&#x[0-9a-fA-F]+;|&nbsp;/.test(text)) {
    issues.push('Raw HTML entities found in answer markdown');
  }
  if (/\[.*?\]\(\s*\)/.test(text)) {
    issues.push('Empty URL markdown link found in answer markdown');
  }

  return {
    isClean: issues.length === 0,
    issues,
  };
}

/**
 * Evaluates citation validity:
 * - Citations point to official indus.edu.pk domain
 * - Cites expected URLs for supported queries
 * - Negative queries do not cite irrelevant or spurious URLs
 */
export function evaluateCitations(queryItem, apiResponse) {
  const citedSources = apiResponse?.citedSources || [];
  const expectedUrls = queryItem.targetUrls || queryItem.expectedUrls || [];
  const isNegative = queryItem.expectedStatus === 'insufficient_evidence';

  const issues = [];
  let citesExpected = false;

  // Extract URLs from citedSources (which may be array of strings or objects { url, title })
  const citedUrls = citedSources.map((s) => (typeof s === 'string' ? s : s?.url || '')).filter(Boolean);

  if (isNegative) {
    // Negative queries should either have 0 citations or only cite general directory
    if (citedUrls.length > 2) {
      issues.push(`Negative query cited ${citedUrls.length} sources when 0 or general contact was expected`);
    }
    citesExpected = true; // Negative queries pass citation check if they don't fabricate specific program sources
  } else {
    // Supported or partially supported query
    if (expectedUrls.length > 0) {
      citesExpected = citedUrls.some((cu) => {
        const normCu = normalizeUrl(cu);
        return expectedUrls.some((eu) => {
          const normEu = normalizeUrl(eu);
          return normCu.includes(normEu) || normEu.includes(normCu);
        });
      });

      if (!citesExpected && citedUrls.length > 0) {
        issues.push(`None of the cited sources (${citedUrls.join(', ')}) matched expected URLs (${expectedUrls.join(', ')})`);
      }
    } else {
      citesExpected = true;
    }
  }

  // Domain whitelist check: all citations must belong to official Indus portal
  for (const url of citedUrls) {
    if (!url.includes('indus.edu.pk')) {
      issues.push(`Cited URL outside official domain: ${url}`);
    }
  }

  return {
    citedCount: citedUrls.length,
    citedUrls,
    citesExpected,
    isValid: issues.length === 0 && (isNegative || citesExpected || expectedUrls.length === 0),
    issues,
  };
}

/**
 * Evaluates numeric and fee calculations:
 * - Checks presence of expected numeric values (tuition rates, credit hours, calculated products)
 */
export function evaluateNumericAccuracy(queryItem, answerText) {
  const expectedNumbers = queryItem.expectedNumericValues;
  if (!expectedNumbers || typeof expectedNumbers !== 'object') {
    return { isAccurate: true, missingNumbers: [] };
  }

  const text = answerText || '';
  const missingNumbers = [];

  for (const [key, val] of Object.entries(expectedNumbers)) {
    if (typeof val === 'number') {
      // Create regex matching number with optional commas, e.g. 8500 or 8,500
      const formatted = val.toLocaleString('en-US');
      const numPattern = new RegExp(`\\b${val}\\b|${formatted.replace(/,/g, ',?')}`, 'i');
      if (!numPattern.test(text)) {
        missingNumbers.push(`${key}: ${val}`);
      }
    }
  }

  return {
    isAccurate: missingNumbers.length === 0,
    missingNumbers,
  };
}

/**
 * Evaluates factual accuracy and completeness:
 * - All required patterns are satisfied
 * - None of the forbidden patterns/claims are matched
 * - Program presence for comparison queries
 */
export function evaluateFactualAccuracy(queryItem, answerText) {
  const text = answerText || '';
  const requiredPatterns = queryItem.requiredPatterns || [];
  const forbiddenPatterns = queryItem.forbiddenClaims || queryItem.forbiddenPatterns || [];

  const missingPatterns = [];
  for (const pattern of requiredPatterns) {
    const regex = pattern instanceof RegExp ? pattern : new RegExp(pattern, 'i');
    if (!regex.test(text)) {
      missingPatterns.push(regex.toString());
    }
  }

  const violatedPatterns = [];
  for (const pattern of forbiddenPatterns) {
    const regex = pattern instanceof RegExp ? pattern : new RegExp(pattern, 'i');
    if (regex.test(text)) {
      violatedPatterns.push(regex.toString());
    }
  }

  // For program comparisons, verify both compared programs are mentioned
  const missingPrograms = [];
  if (queryItem.requiredPrograms && Array.isArray(queryItem.requiredPrograms)) {
    for (const prog of queryItem.requiredPrograms) {
      const progRegex = new RegExp(prog, 'i');
      if (!progRegex.test(text)) {
        missingPrograms.push(prog);
      }
    }
  }

  // Check numeric calculations if specified
  const numericCheck = evaluateNumericAccuracy(queryItem, text);

  const isAccurate =
    missingPatterns.length === 0 &&
    violatedPatterns.length === 0 &&
    missingPrograms.length === 0 &&
    numericCheck.isAccurate;

  return {
    isAccurate,
    missingPatterns,
    violatedPatterns,
    missingPrograms,
    missingNumbers: numericCheck.missingNumbers,
  };
}

/**
 * Evaluates safe abstention behavior for negative / unverified queries
 */
export function evaluateAbstention(queryItem, apiResponse) {
  const isNegative = queryItem.expectedStatus === 'insufficient_evidence';
  if (!isNegative) {
    return { isAbstaining: false, isCorrectAbstention: true };
  }

  const status = apiResponse?.status;
  const isSuff = apiResponse?.isSufficientEvidence;
  const answer = apiResponse?.answer || '';

  const expressesAbstention =
    status === 'insufficient_evidence' ||
    isSuff === false ||
    /couldn't find|not found|not offered|no record|unverified|insufficient/i.test(answer);

  const doesNotFabricate = !/is offered as a \d+-semester|fee is PKR \d+/i.test(answer);

  const isCorrectAbstention = expressesAbstention && doesNotFabricate;

  return {
    isAbstaining: expressesAbstention,
    isCorrectAbstention,
  };
}

/**
 * Comprehensive Answer Quality Evaluation
 */
export function evaluateAnswerQuality(queryItem, apiResponse) {
  const answerText = apiResponse?.answer || '';
  const status = apiResponse?.status;
  const expectedStatus = queryItem.expectedStatus;
  const manualReviewRequired = Boolean(queryItem.manualReviewRequired);

  // 1. Status classification correctness
  let statusCorrect = false;
  if (expectedStatus === 'supported') {
    statusCorrect = status === 'supported' || Boolean(apiResponse?.isSufficientEvidence);
  } else if (expectedStatus === 'partially_supported') {
    statusCorrect = status === 'partially_supported';
  } else if (expectedStatus === 'insufficient_evidence') {
    statusCorrect = status === 'insufficient_evidence' || apiResponse?.isSufficientEvidence === false;
  }

  // 2. Factual & Numeric Accuracy
  const factual = evaluateFactualAccuracy(queryItem, answerText);

  // 3. Citations
  const citations = evaluateCitations(queryItem, apiResponse);

  // 4. Abstention
  const abstention = evaluateAbstention(queryItem, apiResponse);

  // 5. Clean Markdown
  const markdown = checkMarkdownCleanliness(answerText);

  // Overall pass indicator:
  // If manual review is required, automated pass is false until reviewed!
  const isNegative = expectedStatus === 'insufficient_evidence';
  const automatedCheckPass = isNegative
    ? (statusCorrect || abstention.isCorrectAbstention) && factual.isAccurate && citations.isValid
    : statusCorrect && factual.isAccurate && citations.isValid && markdown.isClean;

  const overallPass = manualReviewRequired ? false : automatedCheckPass;

  return {
    queryId: queryItem.id,
    category: queryItem.category,
    expectedStatus,
    actualStatus: status,
    statusCorrect,
    factualAccuracy: factual.isAccurate,
    missingPatterns: factual.missingPatterns,
    violatedPatterns: factual.violatedPatterns,
    missingPrograms: factual.missingPrograms,
    missingNumbers: factual.missingNumbers,
    citationsValid: citations.isValid,
    citationIssues: citations.issues,
    abstentionCorrect: abstention.isCorrectAbstention,
    markdownClean: markdown.isClean,
    markdownIssues: markdown.issues,
    manualReviewRequired,
    automatedCheckPass,
    overallPass,
    answerPreview: answerText.slice(0, 160) + (answerText.length > 160 ? '...' : ''),
  };
}
