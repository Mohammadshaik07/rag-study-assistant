import assert from 'node:assert/strict';
import test from 'node:test';
import { chunkPages } from '../server/chunker.js';
import { createDatabase, insertDocumentWithChunks, listDocuments, listQaHistory, updateDocumentInsights } from '../server/db.js';
import { embedTexts } from '../server/embeddings.js';
import { extractDocumentPages } from '../server/extractor.js';
import { extractDocumentKeyData } from '../server/insights.js';
import { answerQuestion } from '../server/rag.js';
import { SAMPLE_STUDY_NOTES } from '../server/sampleData.js';

test('chunkPages preserves page metadata and overlap', () => {
  const pages = [
    {
      pageNumber: 1,
      text: 'Raft elects a single leader using RequestVote RPCs. Followers start elections when heartbeat timeouts expire. Majority quorum is required to win.'
    },
    {
      pageNumber: 2,
      text: 'Quorum reads and writes require W + R > N in leaderless replication.'
    }
  ];

  const chunks = chunkPages(pages, { chunkSize: 80, overlap: 20 });
  assert.ok(chunks.length >= 3);
  assert.equal(chunks[0].pageNumber, 1);
  assert.equal(chunks[chunks.length - 1].pageNumber, 2);
});

test('extractDocumentKeyData extracts summary, takeaways, metrics, terms, and study questions', async () => {
  const sample = SAMPLE_STUDY_NOTES[0];
  const { pages } = await extractDocumentPages(sample.filename, Buffer.from(sample.content, 'utf8'));
  const insights = await extractDocumentKeyData({
    filename: sample.filename,
    pages,
    mode: 'local'
  });

  assert.ok(insights.summary.length > 40);
  assert.ok(insights.keyPoints.length >= 4);
  assert.ok(insights.keyPoints.every((kp) => kp.pageNumber >= 1));
  assert.ok(insights.topics.length >= 2);
  assert.ok(insights.keyMetrics.some((m) => /W\s*\+\s*R\s*>\s*N/.test(m.value)));
  assert.ok(insights.keyTerms.length >= 2);
  assert.ok(insights.suggestedQuestions.length >= 2);
});

test('RAG pipeline cites relevant sources and declines out-of-scope questions with "I don\'t know"', async () => {
  const db = createDatabase(':memory:');

  for (const sample of SAMPLE_STUDY_NOTES) {
    const { fileType, pages } = await extractDocumentPages(
      sample.filename,
      Buffer.from(sample.content, 'utf8')
    );
    const rawChunks = chunkPages(pages, { chunkSize: 650, overlap: 120 });
    const { vectors, tokenized } = await embedTexts(
      rawChunks.map((c) => c.content),
      'local'
    );

    insertDocumentWithChunks(
      db,
      {
        id: sample.filename,
        filename: sample.filename,
        fileType,
        pageCount: pages.length,
        charCount: sample.content.length,
        embeddingMode: 'local',
        insights: null,
        createdAt: new Date().toISOString()
      },
      rawChunks.map((c, idx) => ({
        ...c,
        id: `${sample.filename}-${idx}`,
        embedding: vectors[idx],
        tokens: tokenized[idx]
      }))
    );
  }

  // Verify on-demand insights update works cleanly
  const sample0 = SAMPLE_STUDY_NOTES[0];
  const { pages } = await extractDocumentPages(sample0.filename, Buffer.from(sample0.content, 'utf8'));
  const insights = await extractDocumentKeyData({ filename: sample0.filename, pages, mode: 'local' });
  const updatedDoc = updateDocumentInsights(db, sample0.filename, insights);
  assert.ok(updatedDoc.insights?.summary);

  assert.equal(listDocuments(db).length, 2);

  // In-scope question
  const inScope = await answerQuestion({
    db,
    question: 'How does Raft leader election work?',
    threshold: 0.28,
    mode: 'local'
  });

  assert.equal(inScope.status, 'answered');
  assert.ok(inScope.groundingScore >= 40, `Expected solid grounding score, got ${inScope.groundingScore}`);
  assert.ok(inScope.citations.length >= 1);
  assert.equal(inScope.citations[0].filename, 'Distributed_Systems_Study_Notes.md');
  assert.ok(inScope.answer.includes('[1]'));

  // Out-of-scope question should trigger "I don't know"
  const outOfScope = await answerQuestion({
    db,
    question: 'What is the boiling point of liquid nitrogen and helium?',
    threshold: 0.28,
    mode: 'local'
  });

  assert.equal(outOfScope.status, 'declined');
  assert.equal(outOfScope.confidence, 'None');
  assert.match(outOfScope.answer, /I don't know/i);

  const hist = listQaHistory(db);
  assert.equal(hist.length, 2);
  assert.equal(typeof hist[0].groundingScore, 'number');
  assert.equal(typeof hist[0].topSimilarity, 'number');
  assert.equal(typeof hist[0].providerMode, 'string');

  db.close();
});
