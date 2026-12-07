/**
 * Chat and RAG Retrieval Routes
 *
 * Scope & Constraints:
 * - Provides retrieval endpoints for RAG context and source citations.
 * - Grounded answer generation endpoint with conversational memory and guided admission assistance.
 * - Maintains sliding window of last 4 conversation turns (4 user + 4 assistant = 8 messages) per session.
 * - Supports sessionId / conversationId isolation to prevent cross-session context bleeding.
 * - Persists conversations and messages in MongoDB when visitor cookie authentication is active.
 * - Preserves full backward compatibility and non-fatal DB fallback for anonymous or offline callers.
 */
import { Router } from 'express';
import {
  retrieveRelevantContext,
  handleGreeting,
  isGreetingOrSmallTalk,
  detectOutOfScope,
  isUnclearMessage,
  extractMixedIntent,
  getMixedIntentLeadIn,
  getOutOfScopeMixedLeadIn,
  getUnclearClarificationAnswer,
  generateGreetingAnswer,
  generateOutOfScopeAnswer,
  isCapabilityQuery,
  generateCapabilityAnswer,
  generateFollowUpSuggestions,
  isComparisonQuery,
  extractMultiplePrograms,
  isProgramFinderQuery,
  extractStudentProfile,
  matchProgramsForStudent,
} from '../retrieval/index.js';
import {
  contextualizeQuery,
  isGeneralAdmissionInquiryWithoutProgram,
  generateAdmissionClarificationMessage,
  defaultSessionManager,
  pruneTurns,
} from '../retrieval/context.js';
import { generateAnswer } from '../generation/index.js';
import { DatabaseUnavailableError } from '../db/mongoClient.js';
import { createVisitorAuthMiddleware } from '../middleware/visitorAuth.js';
import {
  createConversation,
  findConversationByIdAndVisitor,
  generateConversationTitle,
  updateConversationActivity,
} from '../db/conversationRepository.js';
import {
  saveUserMessage,
  saveAssistantMessage,
  getRecentContextMessages,
} from '../db/messageRepository.js';

const PERSISTENCE_WARNING_MESSAGE =
  'Database temporarily unavailable; this message was not saved to your history.';

/**
 * Resolves bounded conversation history for anonymous requests using body history or in-memory session state.
 * @param {object} params
 * @param {Array} [params.history]
 * @param {Array} [params.conversationHistory]
 * @param {Array} [params.messages]
 * @param {object} params.activeSession
 * @returns {Array<{ role: string, content: string }>}
 */
function resolveAnonymousHistory({ history, conversationHistory, messages, activeSession }) {
  if (Array.isArray(history) && history.length > 0) {
    return pruneTurns(history, 4);
  }
  if (Array.isArray(conversationHistory) && conversationHistory.length > 0) {
    return pruneTurns(conversationHistory, 4);
  }
  if (Array.isArray(messages) && messages.length > 0) {
    return pruneTurns(messages, 4);
  }
  return activeSession.history;
}

/**
 * Create an Express router for chat retrieval, grounded generation, and session reset.
 * Optional dependency injection enables isolated and simulated-restart testing.
 * @param {object} [options]
 * @param {Function} [options.getConvCollection]
 * @param {Function} [options.getMsgCollection]
 * @param {Function} [options.getVisitorCollection]
 * @param {object} [options.sessionManager]
 * @returns {Router}
 */
export function createChatRouter({
  getConvCollection,
  getMsgCollection,
  getVisitorCollection,
  sessionManager = defaultSessionManager,
} = {}) {
  const router = Router();
  const { optionalVisitorAuth } = createVisitorAuthMiddleware({
    getCollection: getVisitorCollection,
  });

  /**
   * POST /api/chat/retrieve
   * Dedicated RAG retrieval endpoint returning matched chunks, distances, similarities, and citations.
   */
  router.post('/retrieve', async (req, res, next) => {
    try {
      const {
        query,
        question,
        message,
        history,
        conversationHistory,
        messages,
        sessionId,
        conversationId,
        topK,
        limit,
        threshold,
        similarityThreshold,
        filterByThreshold,
        hybrid,
      } = req.body || {};
      const rawQuery = query ?? question ?? message;

      if (rawQuery === null || rawQuery === undefined || typeof rawQuery !== 'string' || rawQuery.trim() === '') {
        return res.status(400).json({
          success: false,
          error: 'BadRequest',
          message: 'A non-empty "query", "question", or "message" string is required in request body',
        });
      }

      const cleanedQuery = rawQuery.trim();
      const currentSessionId = sessionId || conversationId;

      // Check for conversational greeting or small-talk before RAG retrieval
      const greetingMatch = isGreetingOrSmallTalk(cleanedQuery);
      if (greetingMatch) {
        return res.status(200).json({
          success: true,
          sessionId: currentSessionId || undefined,
          query: cleanedQuery,
          isGreeting: true,
          greetingType: greetingMatch.type,
          data: {
            query: cleanedQuery,
            status: 'supported',
            confidence: 'high',
            isSufficientEvidence: true,
            evidenceReason: 'Handled by conversational greeting assistant; RAG retrieval bypassed.',
            results: [],
            sources: [],
          },
        });
      }

      let resolvedHistory = [];
      if (Array.isArray(history) && history.length > 0) {
        resolvedHistory = pruneTurns(history, 4);
      } else if (Array.isArray(conversationHistory) && conversationHistory.length > 0) {
        resolvedHistory = pruneTurns(conversationHistory, 4);
      } else if (Array.isArray(messages) && messages.length > 0) {
        resolvedHistory = pruneTurns(messages, 4);
      } else if (currentSessionId) {
        resolvedHistory = sessionManager.getHistory(currentSessionId);
      }

      const {
        contextualizedQuery,
        activeProgram,
        isFollowUp,
        isProgramFinder,
        studentProfile,
      } = contextualizeQuery(cleanedQuery, resolvedHistory);

      const result = await retrieveRelevantContext(contextualizedQuery, {
        topK: topK || limit,
        threshold: threshold || similarityThreshold,
        filterByThreshold,
        hybrid: hybrid !== false,
      });

      return res.status(200).json({
        success: true,
        sessionId: currentSessionId || undefined,
        query: cleanedQuery,
        contextualizedQuery: isFollowUp ? contextualizedQuery : undefined,
        activeProgram: activeProgram || undefined,
        isProgramFinder: isProgramFinder ? true : undefined,
        studentProfile: studentProfile || undefined,
        data: result,
      });
    } catch (error) {
      console.error(`[Chat API Retrieve Error]: ${error.message}`);
      if (error.message && error.message.includes('ChromaDB server is not reachable')) {
        return res.status(503).json({
          success: false,
          error: 'ServiceUnavailable',
          message: 'The search index service is currently unavailable. Please try again later.',
        });
      }
      next(error);
    }
  });

  /**
   * POST /api/chat/query
   * Grounded answer generation endpoint.
   * Accepts "query", "question", or "message" string along with optional "history" or "sessionId"/"conversationId".
   * Persists conversations/messages when authenticated via visitor cookie, without breaking anonymous callers.
   */
  router.post('/query', optionalVisitorAuth, async (req, res, next) => {
    try {
      const {
        query,
        question,
        message,
        history,
        conversationHistory,
        messages,
        sessionId,
        conversationId,
        session_id,
        topK,
        limit,
        hybrid,
        provider,
        model,
      } = req.body || {};
      const rawQuery = query ?? question ?? message;

      if (rawQuery === null || rawQuery === undefined || typeof rawQuery !== 'string' || rawQuery.trim() === '') {
        return res.status(400).json({
          success: false,
          error: 'BadRequest',
          message: 'A non-empty "query", "question", or "message" string is required in request body',
        });
      }

      const cleanedQuery = rawQuery.trim();
      const requestedId = conversationId || sessionId || session_id;
      const visitor = req.visitor || null;

      let persistenceEnabled = Boolean(visitor);
      let persistenceWarning = req.dbUnavailable ? PERSISTENCE_WARNING_MESSAGE : null;
      let persistentConversation = null;
      let convCollection;
      let msgCollection;
      let userMessageSaved = false;
      let userMessageTimestamp = new Date();
      let resolvedHistory = [];
      let responseSessionId = null;

      if (visitor) {
        try {
          convCollection = getConvCollection ? await getConvCollection() : undefined;
          msgCollection = getMsgCollection ? await getMsgCollection() : undefined;

          if (requestedId) {
            persistentConversation = await findConversationByIdAndVisitor({
              conversationId: requestedId,
              visitorId: visitor.visitorId,
              collection: convCollection,
            });

            if (!persistentConversation) {
              return res.status(404).json({
                success: false,
                error: 'NotFound',
                code: 'CONVERSATION_NOT_FOUND',
                message: 'Conversation not found.',
              });
            }

            resolvedHistory = await getRecentContextMessages({
              conversationId: persistentConversation.conversationId,
              visitorId: visitor.visitorId,
              maxTurns: 4,
              collection: msgCollection,
            });
          } else {
            persistentConversation = await createConversation({
              visitorId: visitor.visitorId,
              title: generateConversationTitle(cleanedQuery),
              collection: convCollection,
            });
            resolvedHistory = [];
          }

          responseSessionId = persistentConversation.conversationId;
        } catch (dbErr) {
          if (dbErr instanceof DatabaseUnavailableError || dbErr?.name?.startsWith('Mongo')) {
            console.warn(`[Chat Persistence Warning] Conversation load/create failed: ${dbErr.message}`);
            persistenceEnabled = false;
            persistenceWarning = PERSISTENCE_WARNING_MESSAGE;
          } else {
            throw dbErr;
          }
        }
      }

      // Fall back cleanly to SessionManager/body history for anonymous callers or when MongoDB is unreachable
      let activeSession = null;
      if (!responseSessionId) {
        activeSession = sessionManager.getOrCreateSession(requestedId);
        responseSessionId = activeSession.id;
        resolvedHistory = resolveAnonymousHistory({
          history,
          conversationHistory,
          messages,
          activeSession,
        });
      } else {
        // Keep in-memory session synced as fallback if a subsequent call occurs without DB
        activeSession = sessionManager.getOrCreateSession(responseSessionId);
      }

      // Persist the incoming user message before running greeting/RAG branches
      if (persistenceEnabled && persistentConversation) {
        try {
          userMessageTimestamp = new Date();
          await saveUserMessage({
            conversationId: persistentConversation.conversationId,
            visitorId: visitor.visitorId,
            content: cleanedQuery,
            timestamp: userMessageTimestamp,
            collection: msgCollection,
          });
          userMessageSaved = true;
        } catch (dbErr) {
          console.warn(`[Chat Persistence Warning] Failed to save user message: ${dbErr.message}`);
          persistenceEnabled = false;
          persistenceWarning = PERSISTENCE_WARNING_MESSAGE;
        }
      }

      /**
       * Persists assistant outcome (success, abstained, or generation error) and updates conversation metadata.
       * Never throws DB errors back into chat generation responses.
       */
      const persistTurnOutcome = async ({
        answer,
        status,
        isSufficientEvidence,
        citedSources,
        suggestions,
        evidence,
        activeProgram: turnActiveProgram,
        topSimilarity,
        model: turnModel,
        durationMs,
        isError = false,
      }) => {
        if (!isError) {
          sessionManager.addTurn(responseSessionId, cleanedQuery, answer);
        }

        if (!persistenceEnabled || !persistentConversation || !userMessageSaved) {
          return {
            persisted: false,
            ...(persistenceWarning ? { persistenceWarning } : {}),
          };
        }

        try {
          const assistantTimestamp = new Date(
            Math.max(Date.now(), userMessageTimestamp.getTime() + 1)
          );

          await saveAssistantMessage({
            conversationId: persistentConversation.conversationId,
            visitorId: visitor.visitorId,
            content: answer,
            status,
            isSufficientEvidence,
            citedSources,
            suggestions,
            evidence,
            activeProgram: turnActiveProgram,
            topSimilarity,
            model: turnModel,
            durationMs,
            timestamp: assistantTimestamp,
            collection: msgCollection,
          });

          await updateConversationActivity({
            conversationId: persistentConversation.conversationId,
            visitorId: visitor.visitorId,
            incrementMessages: 2,
            lastMessagePreview: isError ? cleanedQuery : answer,
            activeProgram: turnActiveProgram || undefined,
            titleIfDefault: cleanedQuery,
            activityAt: assistantTimestamp,
            collection: convCollection,
          });

          return { persisted: true };
        } catch (dbErr) {
          console.warn(`[Chat Persistence Warning] Failed to save assistant message: ${dbErr.message}`);
          return {
            persisted: false,
            persistenceWarning: PERSISTENCE_WARNING_MESSAGE,
          };
        }
      };

      // Check for conversational greeting or small-talk before RAG retrieval
      const greetingMatch = isGreetingOrSmallTalk(cleanedQuery);
      if (greetingMatch) {
        const startTime = Date.now();
        const greetingResult = await generateGreetingAnswer({
          query: cleanedQuery,
          greetingType: greetingMatch.type,
          history: resolvedHistory,
          options: {
            provider,
            model,
            llmProvider: req.body?.llmProvider,
          },
        });

        const suggestions = generateFollowUpSuggestions({
          query: cleanedQuery,
          isGreeting: true,
          greetingType: greetingMatch.type,
          status: 'supported',
          history: resolvedHistory,
          answer: greetingResult.answer,
        });

        const durationMs = greetingResult.durationMs || (Date.now() - startTime);
        const turnModel = greetingResult.model || 'llm_greeting';
        const persistenceMeta = await persistTurnOutcome({
          answer: greetingResult.answer,
          status: 'supported',
          isSufficientEvidence: true,
          citedSources: [],
          suggestions,
          evidence: [],
          topSimilarity: 1.0,
          model: turnModel,
          durationMs,
        });

        return res.status(200).json({
          success: true,
          sessionId: responseSessionId,
          conversationId: responseSessionId,
          ...persistenceMeta,
          message: 'Greeting handled.',
          query: cleanedQuery,
          intent: greetingMatch.intent || 'greeting',
          answer: greetingResult.answer,
          status: 'supported',
          confidence: 'high',
          isSufficientEvidence: true,
          isGreeting: true,
          greetingType: greetingMatch.type,
          suggestions,
          topSimilarity: 1.0,
          evidenceReason: 'Handled by conversational greeting assistant.',
          evidence: [],
          sources: [],
          citedSources: [],
          model: turnModel,
          durationMs,
        });
      }

      // Handle pure punctuation, meaningless gibberish, or ambiguous context-free fragments
      if (isUnclearMessage(cleanedQuery, resolvedHistory)) {
        const clarificationAnswer = getUnclearClarificationAnswer(cleanedQuery);
        const suggestions = generateFollowUpSuggestions({
          query: cleanedQuery,
          isGreeting: true,
          status: 'supported',
          history: resolvedHistory,
          answer: clarificationAnswer,
        });

        const persistenceMeta = await persistTurnOutcome({
          answer: clarificationAnswer,
          status: 'supported',
          isSufficientEvidence: true,
          citedSources: [],
          suggestions,
          evidence: [],
          topSimilarity: 1.0,
          model: 'conversational_clarification',
          durationMs: 0,
        });

        return res.status(200).json({
          success: true,
          sessionId: responseSessionId,
          conversationId: responseSessionId,
          ...persistenceMeta,
          message: 'Clarification requested for unclear message.',
          query: cleanedQuery,
          intent: 'unclear',
          answer: clarificationAnswer,
          status: 'supported',
          confidence: 'high',
          isSufficientEvidence: true,
          needsClarification: true,
          clarificationType: 'unclear_input',
          suggestions,
          topSimilarity: 1.0,
          evidenceReason: 'Requested clarification for unclear or non-meaningful message.',
          evidence: [],
          sources: [],
          citedSources: [],
          model: 'conversational_clarification',
          durationMs: 0,
        });
      }

      // Check for mixed-intent messages (conversational + university, conversational + out-of-scope, or out-of-scope + university)
      const mixedIntent = extractMixedIntent(cleanedQuery, resolvedHistory);

      // Mixed conversational + out-of-scope (e.g., "Bhai kaise ho, aur Karachi ka weather kaisa hai?")
      if (mixedIntent?.subtype === 'conversational_plus_out_of_scope') {
        const startTime = Date.now();
        const convLeadIn = getMixedIntentLeadIn(
          mixedIntent.conversationalMatch,
          mixedIntent.conversationalText,
          cleanedQuery
        );
        const oosResult = await generateOutOfScopeAnswer({
          query: mixedIntent.outOfScopeQuery,
          category: mixedIntent.outOfScopeMatch?.category || 'general_knowledge',
          conversationalLeadIn: convLeadIn,
          history: resolvedHistory,
          options: {
            provider,
            model,
            llmProvider: req.body?.llmProvider,
          },
        });

        const suggestions = generateFollowUpSuggestions({
          query: cleanedQuery,
          isGreeting: true,
          status: 'supported',
          history: resolvedHistory,
          answer: oosResult.answer,
        });

        const durationMs = oosResult.durationMs || (Date.now() - startTime);
        const turnModel = oosResult.model || 'llm_out_of_scope';
        const persistenceMeta = await persistTurnOutcome({
          answer: oosResult.answer,
          status: 'supported',
          isSufficientEvidence: true,
          citedSources: [],
          suggestions,
          evidence: [],
          topSimilarity: 1.0,
          model: turnModel,
          durationMs,
        });

        return res.status(200).json({
          success: true,
          sessionId: responseSessionId,
          conversationId: responseSessionId,
          ...persistenceMeta,
          message: 'Mixed conversational and out-of-scope inquiry handled.',
          query: cleanedQuery,
          intent: 'mixed_intent',
          isOutOfScope: true,
          outOfScopeCategory: mixedIntent.outOfScopeMatch?.category || 'general_knowledge',
          answer: oosResult.answer,
          status: 'supported',
          confidence: 'high',
          isSufficientEvidence: true,
          suggestions,
          topSimilarity: 1.0,
          evidenceReason: 'Handled conversational greeting and out-of-scope limitation without triggering RAG.',
          evidence: [],
          sources: [],
          citedSources: [],
          model: turnModel,
          durationMs,
        });
      }

      // Standalone out-of-scope query (weather, sports, news, politics, entertainment, general knowledge)
      const outOfScopeMatch = !mixedIntent ? detectOutOfScope(cleanedQuery, resolvedHistory) : null;
      if (outOfScopeMatch) {
        const startTime = Date.now();
        const oosResult = await generateOutOfScopeAnswer({
          query: cleanedQuery,
          category: outOfScopeMatch.category,
          history: resolvedHistory,
          options: {
            provider,
            model,
            llmProvider: req.body?.llmProvider,
          },
        });

        const suggestions = generateFollowUpSuggestions({
          query: cleanedQuery,
          isGreeting: true,
          status: 'supported',
          history: resolvedHistory,
          answer: oosResult.answer,
        });

        const durationMs = oosResult.durationMs || (Date.now() - startTime);
        const turnModel = oosResult.model || 'llm_out_of_scope';
        const persistenceMeta = await persistTurnOutcome({
          answer: oosResult.answer,
          status: 'supported',
          isSufficientEvidence: true,
          citedSources: [],
          suggestions,
          evidence: [],
          topSimilarity: 1.0,
          model: turnModel,
          durationMs,
        });

        return res.status(200).json({
          success: true,
          sessionId: responseSessionId,
          conversationId: responseSessionId,
          ...persistenceMeta,
          message: 'Out-of-scope inquiry handled politely.',
          query: cleanedQuery,
          intent: 'out_of_scope',
          isOutOfScope: true,
          outOfScopeCategory: outOfScopeMatch.category,
          answer: oosResult.answer,
          status: 'supported',
          confidence: 'high',
          isSufficientEvidence: true,
          suggestions,
          topSimilarity: 1.0,
          evidenceReason: `Query categorized as out-of-scope (${outOfScopeMatch.category}); bypassed university RAG.`,
          evidence: [],
          sources: [],
          citedSources: [],
          model: turnModel,
          durationMs,
        });
      }

      const factualQuery = mixedIntent?.universityQuery || cleanedQuery;
      const mixedLeadIn = mixedIntent?.subtype === 'out_of_scope_plus_university'
        ? getOutOfScopeMixedLeadIn(mixedIntent.outOfScopeMatch, cleanedQuery)
        : mixedIntent?.conversationalMatch
          ? getMixedIntentLeadIn(mixedIntent.conversationalMatch, mixedIntent.conversationalText, cleanedQuery)
          : '';
      const withMixedLeadIn = (answerText) => {
        if (!mixedLeadIn || !answerText) return answerText;
        const trimmedAnswer = answerText.trim();
        const leadFirstToken = mixedLeadIn.trim().split(/[\s!?.۔]+/)[0]?.toLowerCase() || '';
        if (leadFirstToken && trimmedAnswer.toLowerCase().startsWith(leadFirstToken)) {
          return trimmedAnswer;
        }
        return `${mixedLeadIn}${trimmedAnswer}`;
      };

      // Check for cross-program comparison query before capability or generic admission handlers
      const isComparison = isComparisonQuery(factualQuery);

      // Check for Program Finder query before capability or generic admission handlers
      const isProgramFinder = !isComparison && isProgramFinderQuery(factualQuery, resolvedHistory);

      // Check for conversational capability or direct Yes/No question before RAG retrieval
      const capabilityMatch = !isComparison && !isProgramFinder ? isCapabilityQuery(factualQuery, resolvedHistory) : null;
      if (capabilityMatch) {
        const startTime = Date.now();
        const capabilityResult = await generateCapabilityAnswer({
          query: factualQuery,
          capabilityType: capabilityMatch.type,
          supported: capabilityMatch.supported,
          activeProgram: capabilityMatch.activeProgram,
          history: resolvedHistory,
          options: {
            provider,
            model,
            llmProvider: req.body?.llmProvider,
          },
        });

        const capabilityAnswer = withMixedLeadIn(capabilityResult.answer);
        const suggestions = generateFollowUpSuggestions({
          query: factualQuery,
          isCapability: true,
          capabilityType: capabilityMatch.type,
          activeProgram: capabilityMatch.activeProgram,
          status: 'supported',
          history: resolvedHistory,
          answer: capabilityAnswer,
        });

        const citedSources = ['https://www.indus.edu.pk/'];
        const durationMs = capabilityResult.durationMs || (Date.now() - startTime);
        const turnModel = capabilityResult.model || 'llm_capability';
        const persistenceMeta = await persistTurnOutcome({
          answer: capabilityAnswer,
          status: 'supported',
          isSufficientEvidence: true,
          citedSources,
          suggestions,
          evidence: [],
          activeProgram: capabilityMatch.activeProgram || undefined,
          topSimilarity: 1.0,
          model: turnModel,
          durationMs,
        });

        return res.status(200).json({
          success: true,
          sessionId: responseSessionId,
          conversationId: responseSessionId,
          ...persistenceMeta,
          message: 'Capability inquiry handled.',
          query: cleanedQuery,
          intent: mixedIntent ? 'mixed_intent' : 'capability_question',
          answer: capabilityAnswer,
          status: 'supported',
          confidence: 'high',
          isSufficientEvidence: true,
          isCapability: true,
          capabilityType: capabilityMatch.type,
          capabilitySupported: capabilityMatch.supported,
          activeProgram: capabilityMatch.activeProgram || null,
          suggestions,
          topSimilarity: 1.0,
          evidenceReason: 'Handled by conversational capability assistant.',
          evidence: [],
          sources: [
            {
              title: 'Indus University Official Portal',
              url: 'https://www.indus.edu.pk/',
            },
          ],
          citedSources,
          model: turnModel,
          durationMs,
        });
      }

      // Check for guided admission inquiry lacking a specific academic program
      if (!isComparison && !isProgramFinder && isGeneralAdmissionInquiryWithoutProgram(factualQuery, resolvedHistory)) {
        const clarificationAnswer = withMixedLeadIn(generateAdmissionClarificationMessage(factualQuery));

        const suggestions = generateFollowUpSuggestions({
          query: factualQuery,
          needsClarification: true,
          status: 'supported',
          history: resolvedHistory,
          answer: clarificationAnswer,
        });

        const citedSources = ['https://www.indus.edu.pk/criteria.php'];
        const persistenceMeta = await persistTurnOutcome({
          answer: clarificationAnswer,
          status: 'supported',
          isSufficientEvidence: true,
          citedSources,
          suggestions,
          evidence: [],
          topSimilarity: 1.0,
          model: 'guided_assistant',
          durationMs: 0,
        });

        return res.status(200).json({
          success: true,
          sessionId: responseSessionId,
          conversationId: responseSessionId,
          ...persistenceMeta,
          message: 'Grounded answer generation completed.',
          query: cleanedQuery,
          intent: mixedIntent ? 'mixed_intent' : 'university_information',
          answer: clarificationAnswer,
          status: 'supported',
          confidence: 'high',
          isSufficientEvidence: true,
          needsClarification: true,
          clarificationType: 'program_selection',
          suggestions,
          topSimilarity: 1.0,
          evidenceReason: 'Clarification requested for program-specific admission guidance.',
          evidence: [],
          sources: [
            {
              title: 'General Admissions Criteria | Indus University',
              url: 'https://www.indus.edu.pk/criteria.php',
            },
            {
              title: 'Programs Offered | Indus University',
              url: 'https://www.indus.edu.pk/course.php',
            },
          ],
          citedSources,
          model: 'guided_assistant',
          durationMs: 0,
        });
      }

      const {
        contextualizedQuery,
        activeProgram,
        isFollowUp,
        isComparison: ctxIsComparison,
        comparedPrograms: ctxComparedPrograms,
        isProgramFinder: ctxIsProgramFinder,
        studentProfile: ctxStudentProfile,
        needsClarification: ctxNeedsClarification,
        clarificationMessage: ctxClarificationMessage,
      } = contextualizeQuery(factualQuery, resolvedHistory);

      if (ctxNeedsClarification && ctxClarificationMessage) {
        const disambiguationAnswer = withMixedLeadIn(ctxClarificationMessage);
        const suggestions = (ctxComparedPrograms && ctxComparedPrograms.length >= 2)
          ? [
              `What is the fee of ${ctxComparedPrograms[0]}?`,
              `What is the fee of ${ctxComparedPrograms[1]}?`,
              `What is the duration of ${ctxComparedPrograms[0]}?`,
              `What is the duration of ${ctxComparedPrograms[1]}?`,
            ]
          : [
              'Tell me more about BS Computer Science',
              'Tell me more about BS Software Engineering',
            ];

        const persistenceMeta = await persistTurnOutcome({
          answer: disambiguationAnswer,
          status: 'supported',
          isSufficientEvidence: true,
          citedSources: [],
          suggestions,
          evidence: [],
          topSimilarity: 1.0,
          model: 'guided_assistant',
          durationMs: 0,
        });

        return res.status(200).json({
          success: true,
          sessionId: responseSessionId,
          conversationId: responseSessionId,
          ...persistenceMeta,
          message: 'Clarification requested for ambiguous program follow-up.',
          query: cleanedQuery,
          intent: mixedIntent ? 'mixed_intent' : 'university_information',
          answer: disambiguationAnswer,
          status: 'supported',
          confidence: 'high',
          isSufficientEvidence: true,
          needsClarification: true,
          clarificationType: 'program_disambiguation',
          suggestions,
          topSimilarity: 1.0,
          evidenceReason: 'Disambiguation requested between multiple programs in prior context.',
          evidence: [],
          sources: [],
          citedSources: [],
          model: 'guided_assistant',
          durationMs: 0,
        });
      }

      const multiPrograms = extractMultiplePrograms(factualQuery);
      const comparedPrograms = (multiPrograms && multiPrograms.length >= 2)
        ? multiPrograms.map((p) => p.canonical)
        : (ctxComparedPrograms || []);
      const effectiveIsComparison = Boolean(isComparison || ctxIsComparison || comparedPrograms.length >= 2);
      const effectiveIsProgramFinder = Boolean(isProgramFinder || ctxIsProgramFinder);
      const effectiveStudentProfile = ctxStudentProfile || (effectiveIsProgramFinder ? extractStudentProfile(factualQuery, resolvedHistory) : null);

      const retrievalResult = await retrieveRelevantContext(contextualizedQuery, {
        topK: topK || limit,
        hybrid: hybrid !== false,
      });

      const generationResult = await generateAnswer({
        query: factualQuery,
        contextualizedQuery,
        history: resolvedHistory,
        retrievalResult,
        options: {
          provider,
          model,
          useNaturalFallback: true,
        },
      });

      if (generationResult.status === 'error') {
        const statusCode = generationResult.statusCode || (generationResult.error === 'LLM_TIMEOUT' ? 504 : 503);
        const safeErrorCode = generationResult.error || 'LLM_ERROR';
        const safeMessage = generationResult.answer || (generationResult.error === 'LLM_TIMEOUT'
          ? 'The answer generation request timed out. Please try asking again or simplify your query.'
          : 'The answer generation service is currently unavailable. Please try again later.');

        console.error(
          `[Chat API Generation Error] StatusCode: ${statusCode}, ErrorCode: ${safeErrorCode}, Query: "${cleanedQuery}"`,
          generationResult.internalError || generationResult.details || generationResult.evidenceReason
        );

        const persistenceMeta = await persistTurnOutcome({
          answer: safeMessage,
          status: 'error',
          isSufficientEvidence: false,
          citedSources: [],
          suggestions: [],
          evidence: [],
          activeProgram: activeProgram || undefined,
          topSimilarity: null,
          model: 'unavailable',
          durationMs: generationResult.durationMs || 0,
          isError: true,
        });

        return res.status(statusCode).json({
          success: false,
          sessionId: responseSessionId,
          conversationId: responseSessionId,
          ...persistenceMeta,
          error: safeErrorCode,
          message: safeMessage,
          query: cleanedQuery,
          answer: safeMessage,
          status: 'error',
          confidence: 'error',
          isSufficientEvidence: false,
          topSimilarity: null,
          evidenceReason: safeErrorCode === 'LLM_TIMEOUT'
            ? 'The generation request timed out.'
            : 'The answer generation service is temporarily unavailable.',
          suggestions: [],
          evidence: [],
          sources: [],
          citedSources: [],
          model: 'unavailable',
          durationMs: generationResult.durationMs || 0,
        });
      }

      const finalAnswer = withMixedLeadIn(generationResult.answer);

      const suggestions = generateFollowUpSuggestions({
        query: factualQuery,
        activeProgram,
        intent: retrievalResult?.intent || (effectiveIsProgramFinder ? 'program_finder' : undefined),
        status: generationResult.status,
        isSufficientEvidence: generationResult.isSufficientEvidence,
        history: resolvedHistory,
        answer: finalAnswer,
        isComparison: effectiveIsComparison,
        comparedPrograms,
        isProgramFinder: effectiveIsProgramFinder,
        studentProfile: effectiveStudentProfile,
      });

      const resolvedEvidence = generationResult.evidence || retrievalResult.results;
      const resolvedCitedSources = generationResult.citedSources || [];
      const persistenceMeta = await persistTurnOutcome({
        answer: finalAnswer,
        status: generationResult.status,
        isSufficientEvidence: generationResult.isSufficientEvidence,
        citedSources: resolvedCitedSources,
        suggestions,
        evidence: resolvedEvidence,
        activeProgram: activeProgram || undefined,
        topSimilarity: retrievalResult.topSimilarity,
        model: generationResult.model,
        durationMs: generationResult.durationMs,
      });

      return res.status(200).json({
        success: true,
        sessionId: responseSessionId,
        conversationId: responseSessionId,
        ...persistenceMeta,
        message: 'Grounded answer generation completed.',
        query: cleanedQuery,
        intent: mixedIntent
          ? 'mixed_intent'
          : (retrievalResult?.intent || (effectiveIsProgramFinder ? 'program_finder' : 'university_information')),
        contextualizedQuery: isFollowUp ? contextualizedQuery : undefined,
        activeProgram: activeProgram || undefined,
        isComparison: effectiveIsComparison ? true : undefined,
        comparedPrograms: comparedPrograms.length > 0 ? comparedPrograms : undefined,
        isProgramFinder: effectiveIsProgramFinder ? true : undefined,
        studentProfile: effectiveStudentProfile || undefined,
        answer: finalAnswer,
        status: generationResult.status,
        confidence: retrievalResult.confidence,
        isSufficientEvidence: generationResult.isSufficientEvidence,
        topSimilarity: retrievalResult.topSimilarity,
        evidenceReason: generationResult.evidenceReason,
        suggestions,
        evidence: resolvedEvidence,
        sources: generationResult.sources || retrievalResult.sources,
        citedSources: resolvedCitedSources,
        model: generationResult.model,
        durationMs: generationResult.durationMs,
      });
    } catch (error) {
      console.error(`[Chat API Query Error]: ${error.message}`);
      if (error.message && error.message.includes('ChromaDB server is not reachable')) {
        return res.status(503).json({
          success: false,
          error: 'ServiceUnavailable',
          message: 'The knowledge retrieval service is currently unavailable. Please try again later.',
          status: 'error',
          confidence: 'error',
          isSufficientEvidence: false,
          topSimilarity: null,
          evidenceReason: 'The knowledge retrieval service is currently unavailable.',
          evidence: [],
          sources: [],
          citedSources: [],
          model: 'unavailable',
          durationMs: 0,
        });
      }
      next(error);
    }
  });

  /**
   * POST /api/chat/session/reset
   * Resets or clears conversation context for a given sessionId.
   */
  router.post('/session/reset', (req, res) => {
    const { sessionId, conversationId } = req.body || {};
    const targetId = sessionId || conversationId;
    if (targetId) {
      sessionManager.clearSession(targetId);
    }
    return res.status(200).json({
      success: true,
      message: 'Session conversation context reset successfully.',
      sessionId: targetId || null,
    });
  });

  return router;
}

export default createChatRouter();
