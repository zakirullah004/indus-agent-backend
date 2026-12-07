/**
 * Phase 2B Unit Tests: Conversations & Messages Repositories
 * Tests schema defaults, ownership isolation, soft deletion, chronological ordering,
 * pagination, title generation, and bounded recent-context filtering (excluding errors).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import {
  generateConversationTitle,
  createConversation,
  findConversationByIdAndVisitor,
  listConversationsForVisitor,
  updateConversationTitle,
  updateConversationActiveProgram,
  updateConversationActivity,
  softDeleteConversation,
} from '../../src/db/conversationRepository.js';
import {
  saveUserMessage,
  saveAssistantMessage,
  getMessagesForConversation,
  getRecentContextMessages,
} from '../../src/db/messageRepository.js';

function matchesFilter(doc, filter = {}) {
  for (const [key, cond] of Object.entries(filter)) {
    const val = doc[key];
    if (cond && typeof cond === 'object' && !Array.isArray(cond) && !(cond instanceof Date) && !(cond instanceof ObjectId)) {
      if ('$ne' in cond && val === cond.$ne) return false;
      if ('$gt' in cond && !(val > cond.$gt)) return false;
      continue;
    }
    if (cond instanceof ObjectId || val instanceof ObjectId) {
      if (String(val) !== String(cond)) return false;
    } else if (val !== cond) {
      return false;
    }
  }
  return true;
}

function createInMemoryCollection() {
  const docs = [];
  return {
    docs,
    async insertOne(doc) {
      docs.push({ ...doc });
      return { acknowledged: true, insertedId: doc._id };
    },
    async findOne(filter) {
      return docs.find((d) => matchesFilter(d, filter)) || null;
    },
    find(filter = {}) {
      let result = docs.filter((d) => matchesFilter(d, filter));
      let skipCount = 0;
      let limitCount = result.length;

      const cursor = {
        sort(sortSpec) {
          const entries = Object.entries(sortSpec);
          result = [...result].sort((a, b) => {
            for (const [field, dir] of entries) {
              const av = a[field] instanceof Date ? a[field].getTime() : a[field];
              const bv = b[field] instanceof Date ? b[field].getTime() : b[field];
              if (av !== bv) {
                return dir >= 0 ? (av > bv ? 1 : -1) : (av < bv ? 1 : -1);
              }
            }
            return 0;
          });
          return cursor;
        },
        skip(n) {
          skipCount = n;
          return cursor;
        },
        limit(n) {
          limitCount = n;
          return cursor;
        },
        async toArray() {
          return result.slice(skipCount, skipCount + limitCount).map((d) => ({ ...d }));
        },
      };
      return cursor;
    },
    async countDocuments(filter = {}) {
      return docs.filter((d) => matchesFilter(d, filter)).length;
    },
    async updateOne(filter, update) {
      const idx = docs.findIndex((d) => matchesFilter(d, filter));
      if (idx === -1) return { matchedCount: 0, modifiedCount: 0 };
      if (update.$set) {
        Object.assign(docs[idx], update.$set);
      }
      if (update.$inc) {
        for (const [k, delta] of Object.entries(update.$inc)) {
          docs[idx][k] = (docs[idx][k] || 0) + delta;
        }
      }
      return { matchedCount: 1, modifiedCount: 1 };
    },
  };
}

test('Conversation Repository - generateConversationTitle truncates cleanly and handles empty input', () => {
  assert.equal(generateConversationTitle(''), 'New Conversation');
  assert.equal(generateConversationTitle('   \n\t  '), 'New Conversation');
  assert.equal(generateConversationTitle(null), 'New Conversation');
  assert.equal(generateConversationTitle('  What is   BSCS fee?  '), 'What is BSCS fee');

  const longQuery =
    'Can you tell me the detailed semester fee structure and scholarship policy for BS Computer Science at Indus University?';
  const title = generateConversationTitle(longQuery, 60);
  assert.ok(title.length <= 60);
  assert.ok(title.endsWith('...'));
});

test('Conversation Repository - create, ownership lookup, activity update, list ordering, and soft delete', async () => {
  const convCol = createInMemoryCollection();
  const visitorA = new ObjectId().toString();
  const visitorB = new ObjectId().toString();

  const c1 = await createConversation({
    visitorId: visitorA,
    collection: convCol,
  });
  assert.ok(c1.conversationId);
  assert.equal(c1.title, 'New Conversation');
  assert.equal(c1.messageCount, 0);
  assert.equal(c1._id, undefined, 'Mongo internal _id must not leak in serialized DTO');

  // Cross-visitor isolation check
  assert.equal(
    await findConversationByIdAndVisitor({
      conversationId: c1.conversationId,
      visitorId: visitorB,
      collection: convCol,
    }),
    null
  );

  assert.ok(
    await findConversationByIdAndVisitor({
      conversationId: c1.conversationId,
      visitorId: visitorA,
      collection: convCol,
    })
  );

  // Create newer second conversation and verify ordering
  const c2 = await createConversation({
    visitorId: visitorA,
    title: 'Admission Criteria Inquiry',
    activeProgram: 'BS Software Engineering',
    collection: convCol,
  });

  // Update c1 activity later than c2 so c1 moves to top + auto-titles from default
  const futureTime = new Date(Date.now() + 5000);
  await updateConversationActivity({
    conversationId: c1.conversationId,
    visitorId: visitorA,
    incrementMessages: 2,
    lastMessagePreview: 'The BSCS program tuition fee per credit hour is listed in the fee schedule.',
    activeProgram: 'BS Computer Science',
    titleIfDefault: 'What is the fee of BS Computer Science?',
    activityAt: futureTime,
    collection: convCol,
  });

  // Ensure c2 custom title is NOT overwritten even if titleIfDefault is passed
  await updateConversationActivity({
    conversationId: c2.conversationId,
    visitorId: visitorA,
    incrementMessages: 2,
    titleIfDefault: 'Should not overwrite custom title',
    activityAt: new Date(Date.now() - 1000),
    collection: convCol,
  });

  const page1 = await listConversationsForVisitor({
    visitorId: visitorA,
    page: 1,
    limit: 1,
    collection: convCol,
  });
  assert.equal(page1.conversations.length, 1);
  assert.equal(page1.conversations[0].conversationId, c1.conversationId);
  assert.equal(page1.conversations[0].title, 'What is the fee of BS Computer Science');
  assert.equal(page1.conversations[0].activeProgram, 'BS Computer Science');
  assert.equal(page1.conversations[0].messageCount, 2);
  assert.equal(page1.pagination.total, 2);
  assert.equal(page1.pagination.hasMore, true);

  const page2 = await listConversationsForVisitor({
    visitorId: visitorA,
    page: 2,
    limit: 1,
    collection: convCol,
  });
  assert.equal(page2.conversations[0].conversationId, c2.conversationId);
  assert.equal(page2.conversations[0].title, 'Admission Criteria Inquiry');
  assert.equal(page2.pagination.hasMore, false);

  // Explicit title / activeProgram update helpers
  assert.equal(
    await updateConversationTitle({
      conversationId: c2.conversationId,
      visitorId: visitorA,
      title: 'Updated BSSE Inquiry',
      collection: convCol,
    }),
    true
  );
  assert.equal(
    await updateConversationActiveProgram({
      conversationId: c2.conversationId,
      visitorId: visitorA,
      activeProgram: 'BS Artificial Intelligence',
      collection: convCol,
    }),
    true
  );

  // Soft delete by wrong visitor fails; right visitor succeeds
  assert.equal(
    await softDeleteConversation({
      conversationId: c1.conversationId,
      visitorId: visitorB,
      collection: convCol,
    }),
    false
  );
  assert.equal(
    await softDeleteConversation({
      conversationId: c1.conversationId,
      visitorId: visitorA,
      collection: convCol,
    }),
    true
  );

  // Deleted conversation excluded from lookup, list, and second delete
  assert.equal(
    await findConversationByIdAndVisitor({
      conversationId: c1.conversationId,
      visitorId: visitorA,
      collection: convCol,
    }),
    null
  );
  assert.equal(
    await softDeleteConversation({
      conversationId: c1.conversationId,
      visitorId: visitorA,
      collection: convCol,
    }),
    false
  );

  const afterDeleteList = await listConversationsForVisitor({
    visitorId: visitorA,
    collection: convCol,
  });
  assert.equal(afterDeleteList.conversations.length, 1);
  assert.equal(afterDeleteList.conversations[0].conversationId, c2.conversationId);
});

test('Message Repository - chronological ordering, metadata, pagination & recent context filtering', async () => {
  const msgCol = createInMemoryCollection();
  const visitorId = new ObjectId().toString();
  const otherVisitorId = new ObjectId().toString();
  const convId = 'conv-uuid-1234';
  const baseTime = Date.now();

  // Save 5 turns (10 messages) plus 1 assistant error record
  for (let i = 1; i <= 5; i += 1) {
    await saveUserMessage({
      conversationId: convId,
      visitorId,
      content: `User question ${i}`,
      timestamp: new Date(baseTime + i * 20),
      collection: msgCol,
    });
    await saveAssistantMessage({
      conversationId: convId,
      visitorId,
      content: `Assistant answer ${i}`,
      status: 'supported',
      isSufficientEvidence: true,
      citedSources: ['https://www.indus.edu.pk/bscs.php'],
      suggestions: ['Tell me about admission criteria'],
      evidence: [{ source: 'https://www.indus.edu.pk/bscs.php', similarity: 0.91 }],
      activeProgram: 'BS Computer Science',
      topSimilarity: 0.91,
      model: 'gemini-2.5-flash',
      durationMs: 120,
      timestamp: new Date(baseTime + i * 20 + 10),
      collection: msgCol,
    });
  }

  // Save a failed assistant turn that must appear in UI messages but NOT in recent context
  await saveAssistantMessage({
    conversationId: convId,
    visitorId,
    content: 'The generation service is temporarily unavailable.',
    status: 'error',
    isSufficientEvidence: false,
    citedSources: [],
    suggestions: [],
    evidence: [],
    topSimilarity: null,
    model: 'unavailable',
    durationMs: 5000,
    timestamp: new Date(baseTime + 999),
    collection: msgCol,
  });

  // Paginated message history preserves strict chronological order & metadata
  const historyPage1 = await getMessagesForConversation({
    conversationId: convId,
    visitorId,
    page: 1,
    limit: 6,
    collection: msgCol,
  });
  assert.equal(historyPage1.messages.length, 6);
  assert.equal(historyPage1.pagination.total, 11);
  assert.equal(historyPage1.pagination.hasMore, true);
  assert.equal(historyPage1.messages[0].content, 'User question 1');
  assert.equal(historyPage1.messages[1].content, 'Assistant answer 1');
  assert.deepEqual(historyPage1.messages[1].citedSources, ['https://www.indus.edu.pk/bscs.php']);
  assert.equal(historyPage1.messages[1].activeProgram, 'BS Computer Science');
  assert.equal(historyPage1.messages[0]._id, undefined);

  // Other visitor gets 0 messages
  const otherHistory = await getMessagesForConversation({
    conversationId: convId,
    visitorId: otherVisitorId,
    collection: msgCol,
  });
  assert.equal(otherHistory.messages.length, 0);

  // Recent context for LLM/RAG: last 4 turns = 8 messages, excludes status: 'error', chronological
  const recentContext = await getRecentContextMessages({
    conversationId: convId,
    visitorId,
    maxTurns: 4,
    collection: msgCol,
  });
  assert.equal(recentContext.length, 8);
  assert.deepEqual(recentContext[0], { role: 'user', content: 'User question 2' });
  assert.deepEqual(recentContext[1], { role: 'assistant', content: 'Assistant answer 2' });
  assert.deepEqual(recentContext[6], { role: 'user', content: 'User question 5' });
  assert.deepEqual(recentContext[7], { role: 'assistant', content: 'Assistant answer 5' });
});
