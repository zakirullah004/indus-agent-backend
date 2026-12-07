/**
 * Answer Generation Service
 *
 * Coordinates retrieval evidence, safety boundaries, prompt construction,
 * LLM completion, citation validation, and structured responses.
 */

import { config } from '../config/index.js';
import { LlmProvider, defaultLlmProvider, LLMUnavailableError, LLMTimeoutError, LLMGenerationError } from './llmProvider.js';
import { buildGroundedPrompt } from './prompts.js';
import { validateAndEnforceCitations, detectAbstentionOrNegativeClaim } from './citations.js';
import { generateIntelligentFallback } from '../retrieval/fallbackHandler.js';

export * from './llmProvider.js';
export * from './prompts.js';
export * from './citations.js';
export { generateGreetingAnswer } from '../retrieval/greetingHandler.js';
export { generateIntelligentFallback } from '../retrieval/fallbackHandler.js';

export const SAFE_ABSTENTION_MESSAGE =
  'Based on official Indus University website records, no sufficient evidence was found to answer this question.';

/**
 * Main grounded answer generation function.
 *
 * @param {object} params
 * @param {string} params.query - Cleaned user question
 * @param {object} params.retrievalResult - Output from retrieveRelevantContext
 * @param {object} [params.options] - Generation options (provider, model, timeoutMs)
 * @returns {Promise<{
 *   answer: string,
 *   status: 'supported' | 'insufficient_evidence' | 'error',
 *   isSufficientEvidence: boolean,
 *   evidenceReason: string,
 *   sources: Array<{ title: string, url: string }>,
 *   citedSources?: Array<{ title: string, url: string }>,
 *   evidence: Array<object>,
 *   model: string,
 *   durationMs: number,
 *   error?: string
 * }>}
 */
export async function generateAnswer({ query, contextualizedQuery, history, retrievalResult, options = {} }) {
  if (!query || typeof query !== 'string' || query.trim() === '') {
    throw new TypeError('Query must be a non-empty string');
  }

  const cleanedQuery = query.trim();

  // 1. Enforce Retrieval Safety Boundary:
  // If retrieval determined evidence is insufficient or below threshold,
  // NEVER invoke the LLM to guess or fabricate university information.
  if (
    !retrievalResult ||
    retrievalResult.isSufficientEvidence === false ||
    retrievalResult.status === 'insufficient_evidence' ||
    !Array.isArray(retrievalResult.results) ||
    retrievalResult.results.length === 0
  ) {
    const reason = retrievalResult?.evidenceReason || 'No supporting evidence found in official index.';
    if (options.useNaturalFallback) {
      const fallback = generateIntelligentFallback(cleanedQuery, { history, contextualizedQuery });
      return {
        answer: fallback.answer,
        status: 'insufficient_evidence',
        isSufficientEvidence: false,
        evidenceReason: reason,
        sources: fallback.sources || [],
        citedSources: (fallback.sources || []).map((s) => s.url),
        evidence: [],
        model: 'none (safety gate enforced)',
        durationMs: 0,
      };
    }
    return {
      answer: SAFE_ABSTENTION_MESSAGE,
      status: 'insufficient_evidence',
      isSufficientEvidence: false,
      evidenceReason: reason,
      sources: [],
      citedSources: [],
      evidence: [],
      model: 'none (safety gate enforced)',
      durationMs: 0,
    };
  }

  // 2. Build Structured Grounded Prompt with Conversation Context
  const evidenceChunks = retrievalResult.results;
  const compoundPartialInfo = retrievalResult?.evidenceDetails?.isPartialCompoundQuery
    ? retrievalResult.evidenceDetails
    : null;
  const { systemPrompt, userPrompt } = buildGroundedPrompt(cleanedQuery, evidenceChunks, {
    history,
    contextualizedQuery,
    compoundPartialInfo,
    programContext: retrievalResult.programContext || null,
  });

  // 3. Invoke LLM Provider
  const provider =
    options.llmProvider ||
    (options.provider ? new LlmProvider({ provider: options.provider, model: options.model }) : defaultLlmProvider);
  let rawGeneration;
  try {
    rawGeneration = await provider.generate({
      systemPrompt,
      userPrompt,
      options: {
        model: options.model,
        timeoutMs: options.timeoutMs,
        temperature: options.temperature,
      },
    });
  } catch (err) {
    if (err instanceof LLMUnavailableError) {
      const activeProvider = (options.provider || config.llm.provider || 'local').toLowerCase();
      const friendlyAnswer = activeProvider === 'gemini'
        ? (err.statusCode === 401 || err.statusCode === 403
            ? 'The Gemini API key is invalid or unauthorized. Please verify your GEMINI_API_KEY.'
            : 'The answer generation service is currently unavailable. Please try again later.')
        : 'The answer generation service is currently unavailable. Please verify that the local LLM runtime (Ollama) is running.';
      return {
        answer: friendlyAnswer,
        status: 'error',
        statusCode: err.statusCode || 503,
        isSufficientEvidence: retrievalResult.isSufficientEvidence,
        evidenceReason: err.message,
        details: err.originalError?.googleErrorMessage || err.message,
        sources: retrievalResult.sources || [],
        evidence: evidenceChunks,
        model: 'unavailable',
        durationMs: 0,
        error: err.statusCode === 401 || err.statusCode === 403 ? 'LLM_AUTH_FAILED' : 'LLM_UNAVAILABLE',
      };
    }

    if (err instanceof LLMTimeoutError) {
      return {
        answer: 'The answer generation request timed out. Please try asking again or simplify your query.',
        status: 'error',
        statusCode: 504,
        isSufficientEvidence: retrievalResult.isSufficientEvidence,
        evidenceReason: err.message,
        details: 'LLM request timed out',
        sources: retrievalResult.sources || [],
        evidence: evidenceChunks,
        model: 'timeout',
        durationMs: err.timeoutMs,
        error: 'LLM_TIMEOUT',
      };
    }

    if (err instanceof LLMGenerationError && (err.statusCode === 429 || err.message.includes('429') || err.message.includes('quota'))) {
      return {
        answer: 'The answer generation service is currently experiencing high demand or quota limits. Please try again in a few moments.',
        status: 'error',
        statusCode: 429,
        isSufficientEvidence: retrievalResult.isSufficientEvidence,
        evidenceReason: err.message,
        details: err.details?.googleErrorMessage || err.message,
        sources: retrievalResult.sources || [],
        evidence: evidenceChunks,
        model: 'rate_limited',
        durationMs: 0,
        error: 'LLM_QUOTA_EXCEEDED',
      };
    }

    if (err instanceof LLMGenerationError && (err.statusCode === 404 || err.message.includes('404'))) {
      return {
        answer: 'The requested model was not found by the provider. Please verify the configured model name.',
        status: 'error',
        statusCode: 404,
        isSufficientEvidence: retrievalResult.isSufficientEvidence,
        evidenceReason: err.message,
        details: err.details?.googleErrorMessage || err.message,
        sources: retrievalResult.sources || [],
        evidence: evidenceChunks,
        model: 'not_found',
        durationMs: 0,
        error: 'LLM_MODEL_NOT_FOUND',
      };
    }

    return {
      answer: 'An error occurred while generating the answer. Please try again.',
      status: 'error',
      statusCode: err.statusCode || 500,
      isSufficientEvidence: retrievalResult.isSufficientEvidence,
      evidenceReason: err.message,
      details: err.details?.googleErrorMessage || err.message,
      sources: retrievalResult.sources || [],
      evidence: evidenceChunks,
      model: 'error',
      durationMs: 0,
      error: 'LLM_ERROR',
    };
  }

  // 4. Validate & Enforce Citations
  const validated = validateAndEnforceCitations(
    rawGeneration.text,
    evidenceChunks,
    retrievalResult.sources || [],
    cleanedQuery
  );

  // 5. Post-Generation Grounding Assessment:
  // Evaluates claim polarity: full abstention, compound partial, or fully supported.
  const claimAnalysis = detectAbstentionOrNegativeClaim(validated.answer);
  const isPartialQuery = Boolean(retrievalResult?.evidenceDetails?.isPartialDegreeQuery);
  const isPartialCompound = Boolean(retrievalResult?.evidenceDetails?.isPartialCompoundQuery);

  let finalStatus = 'supported';
  let finalSufficiency = true;
  let finalEvidenceReason = retrievalResult.evidenceReason;

  if (isPartialCompound && validated.citedSources.length > 0 && validated.answer.trim().length > 40) {
    finalStatus = 'partially_supported';
    finalSufficiency = false;
    finalEvidenceReason = retrievalResult.evidenceReason ||
      'Partially supported: confirmed facts were answered while unverified compound parts were disclosed.';
  } else if (claimAnalysis.isAbstaining || !validated.isClaimSupported) {
    finalStatus = 'insufficient_evidence';
    finalSufficiency = false;
    finalEvidenceReason = claimAnalysis.isAbstaining
      ? 'Response expresses unverified or abstaining claims.'
      : (retrievalResult.evidenceReason || 'No supporting evidence found in official index.');
  } else if (claimAnalysis.isPartial || validated.isPartial || (isPartialQuery && claimAnalysis.hasNegativeClaim)) {
    finalStatus = 'partially_supported';
    finalSufficiency = false;
    finalEvidenceReason = 'Partially supported: some claims are confirmed by official records while other claims are unverified.';
  }

  return {
    answer: validated.answer,
    status: finalStatus,
    isSufficientEvidence: finalSufficiency,
    evidenceReason: finalEvidenceReason,
    sources: validated.allSources,
    citedSources: validated.citedSources,
    evidence: evidenceChunks,
    model: rawGeneration.model,
    durationMs: rawGeneration.durationMs,
  };
}

export default {
  generateAnswer,
  buildGroundedPrompt,
  validateAndEnforceCitations,
  SAFE_ABSTENTION_MESSAGE,
};
