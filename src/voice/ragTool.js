/**
 * RAG Tool for Gemini Live Voice Sessions
 *
 * Scope & Guardrails:
 * - Declares the query_indus_knowledge tool schema for Gemini Live API.
 * - Bridges Gemini Live tool calls to the official Indus University RAG pipeline (retrieveRelevantContext).
 * - Contextualizes elliptical follow-ups using conversation history.
 * - Enforces strict evidence sufficiency: if evidence is insufficient, instructs the model to abstain.
 * - Extracts and bundles source URLs and titles for attribution.
 * - Never hallucinates, never hardcodes program answers, and never alters indexed data.
 */

import { retrieveRelevantContext } from '../retrieval/index.js';
import { contextualizeQuery } from '../retrieval/context.js';

/**
 * Gemini Live tool declaration for Indus University official knowledge base
 */
export const RAG_TOOL_DECLARATION = {
  functionDeclarations: [
    {
      name: 'query_indus_knowledge',
      description: 'Searches the official Indus University knowledge base for academic programs, tuition fees, eligibility criteria, admission deadlines, scholarships, and campus facilities.',
      parameters: {
        type: 'OBJECT',
        properties: {
          query: {
            type: 'STRING',
            description: 'The search query or entity to look up in official university records (e.g., "BS Software Engineering fee", "Hafiz-e-Quran scholarship percentage").',
          },
        },
        required: ['query'],
      },
    },
  ],
};

/**
 * Executes official university retrieval for a tool call.
 *
 * @param {string} query - Raw search query from Gemini
 * @param {Array<{ role: string, content: string }>} [history=[]] - Recent conversation turns
 * @returns {Promise<{
 *   isSufficient: boolean,
 *   evidenceText: string,
 *   sources: Array<{ title: string, url: string }>,
 *   contextualizedQuery: string,
 *   status: string
 * }>}
 */
export async function executeRagTool(query, history = []) {
  if (!query || typeof query !== 'string' || query.trim() === '') {
    return {
      isSufficient: false,
      evidenceText: 'No search query was provided. Inform the student to specify what information they are looking for.',
      sources: [],
      contextualizedQuery: '',
      status: 'insufficient_evidence',
    };
  }

  const cleanedQuery = query.trim();

  // Contextualize query with recent session turns if available
  const { contextualizedQuery } = contextualizeQuery(cleanedQuery, history);
  const targetQuery = contextualizedQuery || cleanedQuery;

  try {
    const retrievalResult = await retrieveRelevantContext(targetQuery, {
      topK: 4,
      hybrid: true,
    });

    const isSufficient = Boolean(retrievalResult.isSufficientEvidence && retrievalResult.results?.length > 0);
    const sources = (retrievalResult.sources || []).map((s) => ({
      title: s.title,
      url: s.url,
    }));

    if (!isSufficient) {
      return {
        isSufficient: false,
        evidenceText: `OFFICIAL RECORD CHECK: No verified information found in official Indus University records for "${cleanedQuery}".
STRICT INSTRUCTION: Politely state in the user's language (English or Urdu) that official university records do not have verified details for this specific inquiry, and advise contacting the admissions office directly. Do not invent or estimate numbers, dates, or policies.`,
        sources: [],
        contextualizedQuery: targetQuery,
        status: 'insufficient_evidence',
      };
    }

    // Format verified evidence chunks with titles and URLs
    const evidenceBlocks = retrievalResult.results.map((r, idx) => {
      const title = r.title ? `[Document ${idx + 1}: ${r.title}]` : `[Document ${idx + 1}]`;
      const url = r.sourceUrl ? `[Source: ${r.sourceUrl}]` : '';
      return `${title} ${url}\n${r.text.trim()}`;
    });

    const formattedEvidence = `VERIFIED OFFICIAL UNIVERSITY RECORDS:
${evidenceBlocks.join('\n\n---\n\n')}

GROUNDING DIRECTIVE:
Use ONLY the verified facts from the official records above. Answer the user's question concisely and accurately.
If the user spoke in Urdu or Roman Urdu, reply fluently in that language while preserving exact monetary values, percentages, and course titles.`;

    return {
      isSufficient: true,
      evidenceText: formattedEvidence,
      sources,
      contextualizedQuery: targetQuery,
      status: 'supported',
    };
  } catch (error) {
    console.error(`[Voice RAG Tool Error]: ${error.message}`);
    return {
      isSufficient: false,
      evidenceText: 'The official records service is currently temporarily unreachable. Please advise the user to try again shortly.',
      sources: [],
      contextualizedQuery: targetQuery,
      status: 'error',
    };
  }
}

