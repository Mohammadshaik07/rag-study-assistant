import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

function ensureColumn(db, tableName, columnName, definition) {
  const cols = db.prepare(`PRAGMA table_info(${tableName})`).all().map((c) => c.name);
  if (!cols.includes(columnName)) {
    db.exec(`ALTER TABLE ${tableName} ADD COLUMN ${columnName} ${definition};`);
  }
}

export function createDatabase(dbPath) {
  const resolved = dbPath || path.resolve(process.cwd(), 'data', 'rag_assistant.sqlite');
  if (resolved !== ':memory:') {
    fs.mkdirSync(path.dirname(resolved), { recursive: true });
  }

  const db = new DatabaseSync(resolved);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');

  db.exec(`
    CREATE TABLE IF NOT EXISTS documents (
      id TEXT PRIMARY KEY,
      filename TEXT NOT NULL,
      file_type TEXT NOT NULL,
      page_count INTEGER NOT NULL DEFAULT 1,
      chunk_count INTEGER NOT NULL DEFAULT 0,
      char_count INTEGER NOT NULL DEFAULT 0,
      embedding_mode TEXT NOT NULL DEFAULT 'local',
      insights_json TEXT DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS chunks (
      id TEXT PRIMARY KEY,
      doc_id TEXT NOT NULL,
      filename TEXT NOT NULL,
      page_number INTEGER NOT NULL,
      chunk_index INTEGER NOT NULL,
      content TEXT NOT NULL,
      embedding_json TEXT NOT NULL,
      tokens_json TEXT NOT NULL,
      char_start INTEGER NOT NULL,
      char_end INTEGER NOT NULL,
      FOREIGN KEY (doc_id) REFERENCES documents(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_chunks_doc_id ON chunks(doc_id);

    CREATE TABLE IF NOT EXISTS qa_history (
      id TEXT PRIMARY KEY,
      question TEXT NOT NULL,
      answer TEXT NOT NULL,
      status TEXT NOT NULL,
      confidence TEXT NOT NULL,
      grounding_score INTEGER NOT NULL,
      top_similarity REAL NOT NULL,
      threshold REAL NOT NULL,
      citations_json TEXT NOT NULL,
      provider_mode TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
  `);

  ensureColumn(db, 'documents', 'insights_json', "TEXT DEFAULT ''");

  return db;
}

export function listDocuments(db) {
  return db
    .prepare(
      `SELECT id, filename, file_type, page_count, chunk_count, char_count, embedding_mode, insights_json, created_at
       FROM documents
       ORDER BY created_at DESC`
    )
    .all()
    .map((d) => ({
      ...d,
      insights: d.insights_json ? JSON.parse(d.insights_json) : null
    }));
}

export function getDocumentById(db, docId) {
  const row = db
    .prepare(
      `SELECT id, filename, file_type, page_count, chunk_count, char_count, embedding_mode, insights_json, created_at
       FROM documents
       WHERE id = ?`
    )
    .get(docId);
  if (!row) return null;
  return {
    ...row,
    insights: row.insights_json ? JSON.parse(row.insights_json) : null
  };
}

export function updateDocumentInsights(db, docId, insights) {
  db.prepare('UPDATE documents SET insights_json = ? WHERE id = ?').run(
    insights ? JSON.stringify(insights) : '',
    docId
  );
  return getDocumentById(db, docId);
}

export function getDocumentChunks(db, docId) {
  return db
    .prepare(
      `SELECT id, doc_id, filename, page_number, chunk_index, content, char_start, char_end
       FROM chunks
       WHERE doc_id = ?
       ORDER BY page_number ASC, chunk_index ASC`
    )
    .all(docId);
}

export function insertDocumentWithChunks(db, doc, chunks) {
  const insertDoc = db.prepare(`
    INSERT INTO documents (id, filename, file_type, page_count, chunk_count, char_count, embedding_mode, insights_json, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const insertChunk = db.prepare(`
    INSERT INTO chunks (id, doc_id, filename, page_number, chunk_index, content, embedding_json, tokens_json, char_start, char_end)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  db.exec('BEGIN;');
  try {
    insertDoc.run(
      doc.id,
      doc.filename,
      doc.fileType,
      doc.pageCount,
      chunks.length,
      doc.charCount,
      doc.embeddingMode,
      doc.insights ? JSON.stringify(doc.insights) : '',
      doc.createdAt
    );

    for (const chunk of chunks) {
      insertChunk.run(
        chunk.id,
        doc.id,
        doc.filename,
        chunk.pageNumber,
        chunk.chunkIndex,
        chunk.content,
        JSON.stringify(chunk.embedding),
        JSON.stringify(chunk.tokens),
        chunk.charStart,
        chunk.charEnd
      );
    }

    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }
}

export function deleteDocument(db, docId) {
  const res = db.prepare('DELETE FROM documents WHERE id = ?').run(docId);
  return res.changes > 0;
}

export function getAllChunksForSearch(db, docIds = null) {
  if (Array.isArray(docIds) && docIds.length > 0) {
    const placeholders = docIds.map(() => '?').join(',');
    return db
      .prepare(
        `SELECT id, doc_id, filename, page_number, chunk_index, content, embedding_json, tokens_json
         FROM chunks
         WHERE doc_id IN (${placeholders})`
      )
      .all(...docIds);
  }

  return db
    .prepare(
      `SELECT id, doc_id, filename, page_number, chunk_index, content, embedding_json, tokens_json
       FROM chunks`
    )
    .all();
}

export function saveQaEntry(db, entry) {
  db.prepare(`
    INSERT INTO qa_history (
      id, question, answer, status, confidence, grounding_score,
      top_similarity, threshold, citations_json, provider_mode, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    entry.id,
    entry.question,
    entry.answer,
    entry.status,
    entry.confidence,
    entry.groundingScore,
    entry.topSimilarity,
    entry.threshold,
    JSON.stringify(entry.citations),
    entry.providerMode,
    entry.createdAt
  );
}

export function listQaHistory(db, limit = 50) {
  const rows = db
    .prepare(
      `SELECT id, question, answer, status, confidence, grounding_score,
              top_similarity, threshold, citations_json, provider_mode, created_at
       FROM qa_history
       ORDER BY created_at DESC
       LIMIT ?`
    )
    .all(limit);

  return rows.map((r) => ({
    id: r.id,
    question: r.question,
    answer: r.answer,
    status: r.status,
    confidence: r.confidence,
    groundingScore: r.grounding_score,
    topSimilarity: r.top_similarity,
    threshold: r.threshold,
    citations: JSON.parse(r.citations_json),
    providerMode: r.provider_mode,
    createdAt: r.created_at
  }));
}

export function clearQaHistory(db) {
  db.exec('DELETE FROM qa_history;');
}
