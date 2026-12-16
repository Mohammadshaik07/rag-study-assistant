import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import cors from 'cors';
import dotenv from 'dotenv';
import express from 'express';
import multer from 'multer';
import { chunkPages } from './chunker.js';
import {
  clearQaHistory,
  createDatabase,
  deleteDocument,
  getDocumentById,
  getDocumentChunks,
  insertDocumentWithChunks,
  listDocuments,
  listQaHistory,
  updateDocumentInsights
} from './db.js';
import { embedTexts, getProviderStatus } from './embeddings.js';
import { extractDocumentPages } from './extractor.js';
import { extractDocumentKeyData } from './insights.js';
import { answerQuestion } from './rag.js';
import { SAMPLE_STUDY_NOTES } from './sampleData.js';

dotenv.config();

const PORT = Number(process.env.PORT || 3001);
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024 }
});

export function createApp(dbPath) {
  const app = express();
  const db = createDatabase(dbPath);

  app.use(cors());
  app.use(express.json({ limit: '2mb' }));

  async function ingestDocument({ filename, buffer, mode = 'auto', extractInsights = true }) {
    const { fileType, pages } = await extractDocumentPages(filename, buffer);
    if (pages.length === 0) {
      throw new Error(`No readable text found in "${filename}".`);
    }

    const rawChunks = chunkPages(pages, { chunkSize: 650, overlap: 120 });
    const { mode: embeddingMode, vectors, tokenized } = await embedTexts(
      rawChunks.map((c) => c.content),
      mode
    );

    const insights = extractInsights
      ? await extractDocumentKeyData({ filename, pages, mode })
      : null;

    const docId = crypto.randomUUID();
    const charCount = pages.reduce((sum, p) => sum + p.text.length, 0);
    const enrichedChunks = rawChunks.map((chunk, idx) => ({
      ...chunk,
      id: crypto.randomUUID(),
      embedding: vectors[idx],
      tokens: tokenized[idx]
    }));

    const doc = {
      id: docId,
      filename,
      fileType,
      pageCount: pages.length,
      charCount,
      embeddingMode,
      insights,
      createdAt: new Date().toISOString()
    };

    insertDocumentWithChunks(db, doc, enrichedChunks);
    return {
      ...doc,
      chunk_count: enrichedChunks.length,
      page_count: doc.pageCount,
      file_type: doc.fileType,
      char_count: doc.charCount,
      embedding_mode: doc.embeddingMode,
      created_at: doc.createdAt
    };
  }

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      provider: getProviderStatus(),
      documentCount: listDocuments(db).length
    });
  });

  app.get('/api/documents', (_req, res) => {
    res.json({ documents: listDocuments(db) });
  });

  app.get('/api/documents/:id/chunks', (req, res) => {
    const chunks = getDocumentChunks(db, req.params.id);
    res.json({ chunks });
  });

  app.post('/api/documents/upload', upload.array('files', 10), async (req, res) => {
    try {
      const files = req.files || [];
      if (files.length === 0) {
        return res.status(400).json({ error: 'No files uploaded. Supported formats: .pdf, .md, .txt' });
      }

      const mode = req.body?.mode || 'auto';
      const extractInsights = req.body?.extractInsights !== 'false' && req.body?.extractInsights !== false;
      const ingested = [];
      for (const file of files) {
        const doc = await ingestDocument({
          filename: file.originalname,
          buffer: file.buffer,
          mode,
          extractInsights
        });
        ingested.push(doc);
      }

      res.status(201).json({ documents: ingested });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  app.post('/api/documents/load-samples', async (req, res) => {
    try {
      const existing = new Set(listDocuments(db).map((d) => d.filename));
      const mode = req.body?.mode || 'auto';
      const extractInsights = req.body?.extractInsights !== false && req.body?.extractInsights !== 'false';
      const loaded = [];

      for (const sample of SAMPLE_STUDY_NOTES) {
        if (existing.has(sample.filename)) continue;
        const doc = await ingestDocument({
          filename: sample.filename,
          buffer: Buffer.from(sample.content, 'utf8'),
          mode,
          extractInsights
        });
        loaded.push(doc);
      }

      res.json({
        loaded,
        documents: listDocuments(db),
        message: loaded.length > 0 ? `Loaded ${loaded.length} sample study documents.` : 'Sample study documents are already loaded.'
      });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.post('/api/documents/:id/insights', async (req, res) => {
    try {
      const doc = getDocumentById(db, req.params.id);
      if (!doc) return res.status(404).json({ error: 'Document not found.' });

      const chunks = getDocumentChunks(db, doc.id);
      const pageMap = new Map();
      for (const c of chunks) {
        if (!pageMap.has(c.page_number)) pageMap.set(c.page_number, []);
        pageMap.get(c.page_number).push(c.content);
      }
      const pages = [...pageMap.entries()]
        .sort((a, b) => a[0] - b[0])
        .map(([pageNumber, parts]) => ({ pageNumber, text: parts.join('\n') }));

      const insights = await extractDocumentKeyData({
        filename: doc.filename,
        pages,
        mode: req.body?.mode || 'auto'
      });

      const updated = updateDocumentInsights(db, doc.id, insights);
      res.json({ document: updated });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.delete('/api/documents/:id', (req, res) => {
    const deleted = deleteDocument(db, req.params.id);
    if (!deleted) {
      return res.status(404).json({ error: 'Document not found.' });
    }
    res.json({ ok: true });
  });

  app.post('/api/ask', async (req, res) => {
    try {
      const { question, threshold, topK, mode, docIds } = req.body || {};
      const parsedThreshold = typeof threshold === 'number' ? Math.max(0.05, Math.min(0.95, threshold)) : 0.28;
      const parsedTopK = typeof topK === 'number' ? Math.max(1, Math.min(10, topK)) : 4;

      const result = await answerQuestion({
        db,
        question,
        threshold: parsedThreshold,
        topK: parsedTopK,
        mode: mode || 'auto',
        docIds: Array.isArray(docIds) && docIds.length > 0 ? docIds : null
      });

      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  app.get('/api/history', (_req, res) => {
    res.json({ history: listQaHistory(db) });
  });

  app.delete('/api/history', (_req, res) => {
    clearQaHistory(db);
    res.json({ ok: true });
  });

  // Serve built frontend in production
  const distDir = path.resolve(process.cwd(), 'dist');
  if (fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  return { app, db, ingestDocument };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
if (isMain) {
  const { app } = createApp();
  app.listen(PORT, () => {
    console.log(`RAG Study Assistant API running at http://localhost:${PORT}`);
  });
}
