import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Cpu,
  FileText,
  HelpCircle,
  Loader2,
  Send,
  ShieldCheck,
  Sliders,
  Sparkles,
  Trash2,
  Upload,
  X
} from 'lucide-react';

const SAMPLE_QUESTIONS = [
  {
    label: 'How does Raft leader election work?',
    tag: 'In-Scope'
  },
  {
    label: 'Why is PR-AUC preferred over ROC-AUC on imbalanced datasets?',
    tag: 'In-Scope'
  },
  {
    label: 'What is the difference between write-through and write-back caching?',
    tag: 'In-Scope'
  },
  {
    label: 'What is the boiling point of liquid nitrogen?',
    tag: 'Out-of-Scope Test'
  }
];

function formatBytesLikeChars(chars) {
  if (chars < 1000) return `${chars} chars`;
  return `${(chars / 1000).toFixed(1)}k chars`;
}

function AnswerWithCitations({ text, citations, onSelectCitation }) {
  const parts = useMemo(() => text.split(/(\[\d+\])/g), [text]);
  return (
    <p className="answer-text">
      {parts.map((part, idx) => {
        const match = part.match(/^\[(\d+)\]$/);
        if (!match) return <span key={idx}>{part}</span>;
        const num = Number(match[1]);
        const cit = citations.find((c) => c.index === num);
        return (
          <button
            key={idx}
            type="button"
            className="inline-citation-btn"
            title={cit ? `${cit.filename} (p. ${cit.pageNumber})` : `Source ${num}`}
            onClick={() => onSelectCitation(num)}
          >
            [{num}]
          </button>
        );
      })}
    </p>
  );
}

export default function App() {
  const [documents, setDocuments] = useState([]);
  const [selectedDocIds, setSelectedDocIds] = useState([]);
  const [history, setHistory] = useState([]);
  const [providerInfo, setProviderInfo] = useState({
    defaultProvider: 'local',
    available: { local: true, gemini: false, openai: false }
  });

  const [question, setQuestion] = useState('');
  const [threshold, setThreshold] = useState(0.28);
  const [mode, setMode] = useState('auto');
  const [isAsking, setIsAsking] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [error, setError] = useState('');
  const [dragOver, setDragOver] = useState(false);

  const [expandedCitations, setExpandedCitations] = useState({});
  const [highlightedCitation, setHighlightedCitation] = useState(null);
  const [inspectDoc, setInspectDoc] = useState(null);
  const [inspectChunks, setInspectChunks] = useState([]);

  const fileInputRef = useRef(null);
  const feedEndRef = useRef(null);

  async function refreshAll() {
    try {
      const [healthRes, docsRes, histRes] = await Promise.all([
        fetch('/api/health'),
        fetch('/api/documents'),
        fetch('/api/history')
      ]);
      const health = await healthRes.json();
      const docsData = await docsRes.json();
      const histData = await histRes.json();

      if (health.provider) setProviderInfo(health.provider);
      setDocuments(docsData.documents || []);
      setHistory((histData.history || []).slice().reverse());
    } catch (err) {
      setError('Could not connect to the RAG backend server.');
    }
  }

  useEffect(() => {
    refreshAll();
  }, []);

  useEffect(() => {
    feedEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [history.length]);

  async function handleFileUpload(fileList) {
    const files = Array.from(fileList || []);
    if (files.length === 0) return;

    setError('');
    setIsUploading(true);
    try {
      const formData = new FormData();
      formData.append('mode', mode);
      files.forEach((f) => formData.append('files', f));

      const res = await fetch('/api/documents/upload', {
        method: 'POST',
        body: formData
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Upload failed.');

      await refreshAll();
    } catch (err) {
      setError(err.message);
    } finally {
      setIsUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  }

  async function handleLoadSamples() {
    setError('');
    setIsUploading(true);
    try {
      const res = await fetch('/api/documents/load-samples', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to load samples.');
      await refreshAll();
    } catch (err) {
      setError(err.message);
    } finally {
      setIsUploading(false);
    }
  }

  async function handleDeleteDoc(docId) {
    setError('');
    try {
      const res = await fetch(`/api/documents/${docId}`, { method: 'DELETE' });
      if (!res.ok) throw new Error('Delete failed.');
      setSelectedDocIds((prev) => prev.filter((id) => id !== docId));
      await refreshAll();
    } catch (err) {
      setError(err.message);
    }
  }

  async function handleInspectDoc(doc) {
    setInspectDoc(doc);
    setInspectChunks([]);
    try {
      const res = await fetch(`/api/documents/${doc.id}/chunks`);
      const data = await res.json();
      setInspectChunks(data.chunks || []);
    } catch {
      setError('Failed to load document chunks.');
    }
  }

  async function handleAsk(promptOverride = null) {
    const q = (promptOverride ?? question).trim();
    if (!q || isAsking) return;

    setError('');
    setIsAsking(true);
    if (!promptOverride) setQuestion('');

    try {
      const res = await fetch('/api/ask', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          question: q,
          threshold,
          topK: 4,
          mode,
          docIds: selectedDocIds
        })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Query failed.');

      setHistory((prev) => [...prev, data]);
      setExpandedCitations((prev) => ({ ...prev, [data.id]: true }));
    } catch (err) {
      setError(err.message);
    } finally {
      setIsAsking(false);
    }
  }

  async function handleClearHistory() {
    await fetch('/api/history', { method: 'DELETE' });
    setHistory([]);
  }

  function toggleDocFilter(docId) {
    setSelectedDocIds((prev) =>
      prev.includes(docId) ? prev.filter((id) => id !== docId) : [...prev, docId]
    );
  }

  function handleSelectCitation(qaId, citIndex) {
    setExpandedCitations((prev) => ({ ...prev, [qaId]: true }));
    setHighlightedCitation(`${qaId}:${citIndex}`);
  }

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-icon">
            <BookOpen size={20} />
          </div>
          <div>
            <h1>RAG Study Assistant</h1>
            <p>Grounded Q&A with Citations</p>
          </div>
        </div>

        <section className="panel">
          <div className="panel-header">
            <span>Upload Study Sources</span>
            <span className="pill subtle">PDF • MD • TXT</span>
          </div>

          <div
            className={`dropzone ${dragOver ? 'drag-over' : ''}`}
            onDragOver={(e) => {
              e.preventDefault();
              setDragOver(true);
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragOver(false);
              handleFileUpload(e.dataTransfer.files);
            }}
            onClick={() => fileInputRef.current?.click()}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept=".pdf,.md,.markdown,.txt"
              multiple
              hidden
              onChange={(e) => handleFileUpload(e.target.files)}
            />
            {isUploading ? (
              <div className="dropzone-content">
                <Loader2 className="spin" size={22} />
                <span>Extracting & indexing pages...</span>
              </div>
            ) : (
              <div className="dropzone-content">
                <Upload size={22} />
                <strong>Drop files or click to upload</strong>
                <span>Page-level chunking + vector indexing</span>
              </div>
            )}
          </div>

          <button
            type="button"
            className="btn-secondary full-width"
            onClick={handleLoadSamples}
            disabled={isUploading}
          >
            <Sparkles size={15} />
            Load Sample Study Notes
          </button>
        </section>

        <section className="panel docs-panel">
          <div className="panel-header">
            <span>Indexed Sources ({documents.length})</span>
            {selectedDocIds.length > 0 && (
              <button
                type="button"
                className="link-btn"
                onClick={() => setSelectedDocIds([])}
              >
                Clear filter
              </button>
            )}
          </div>

          {documents.length === 0 ? (
            <p className="muted-empty">
              No sources uploaded yet. Load the sample study notes or drop a PDF above.
            </p>
          ) : (
            <div className="doc-list">
              {documents.map((doc) => {
                const checked = selectedDocIds.includes(doc.id);
                return (
                  <div key={doc.id} className={`doc-item ${checked ? 'selected' : ''}`}>
                    <label className="doc-check">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleDocFilter(doc.id)}
                      />
                      <FileText size={16} className="doc-icon" />
                      <div className="doc-meta">
                        <span className="doc-name" title={doc.filename}>
                          {doc.filename}
                        </span>
                        <span className="doc-stats">
                          {doc.page_count}p • {doc.chunk_count} chunks •{' '}
                          {formatBytesLikeChars(doc.char_count)}
                        </span>
                      </div>
                    </label>
                    <div className="doc-actions">
                      <button
                        type="button"
                        className="icon-btn"
                        title="Inspect indexed chunks"
                        onClick={() => handleInspectDoc(doc)}
                      >
                        <BookOpen size={14} />
                      </button>
                      <button
                        type="button"
                        className="icon-btn danger"
                        title="Delete document"
                        onClick={() => handleDeleteDoc(doc.id)}
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        <section className="panel">
          <div className="panel-header">
            <span className="inline-flex">
              <Sliders size={14} /> Grounding Guardrails
            </span>
          </div>

          <div className="control-group">
            <div className="control-label">
              <span>Similarity Threshold</span>
              <strong>{Math.round(threshold * 100)}%</strong>
            </div>
            <input
              type="range"
              min="0.10"
              max="0.85"
              step="0.02"
              value={threshold}
              onChange={(e) => setThreshold(Number(e.target.value))}
            />
            <p className="control-hint">
              If top retrieval match is below {Math.round(threshold * 100)}%, the assistant replies{' '}
              <em>&ldquo;I don&apos;t know&rdquo;</em> instead of guessing.
            </p>
          </div>

          <div className="control-group">
            <div className="control-label">
              <span className="inline-flex">
                <Cpu size={13} /> Engine Mode
              </span>
              <span className="pill active-mode">{mode === 'auto' ? providerInfo.defaultProvider : mode}</span>
            </div>
            <select value={mode} onChange={(e) => setMode(e.target.value)}>
              <option value="auto">
                Auto ({providerInfo.defaultProvider === 'local' ? 'Local Hybrid' : providerInfo.defaultProvider})
              </option>
              <option value="local">Local Hybrid (Offline, zero API cost)</option>
              <option value="gemini" disabled={!providerInfo.available.gemini}>
                Google Gemini {!providerInfo.available.gemini ? '(Add GEMINI_API_KEY in .env)' : ''}
              </option>
              <option value="openai" disabled={!providerInfo.available.openai}>
                OpenAI {!providerInfo.available.openai ? '(Add OPENAI_API_KEY in .env)' : ''}
              </option>
            </select>
          </div>
        </section>
      </aside>

      <main className="main-area">
        <header className="topbar">
          <div>
            <h2>Study Q&A Workspace</h2>
            <span className="subtitle">
              {selectedDocIds.length > 0
                ? `Searching ${selectedDocIds.length} selected source(s)`
                : `Searching all ${documents.length} uploaded source(s)`}
            </span>
          </div>
          {history.length > 0 && (
            <button type="button" className="btn-ghost" onClick={handleClearHistory}>
              <Trash2 size={14} /> Clear History
            </button>
          )}
        </header>

        {error && (
          <div className="error-banner">
            <AlertTriangle size={16} />
            <span>{error}</span>
            <button type="button" className="icon-btn" onClick={() => setError('')}>
              <X size={14} />
            </button>
          </div>
        )}

        <div className="qa-feed">
          {history.length === 0 ? (
            <div className="empty-hero">
              <ShieldCheck size={38} className="hero-icon" />
              <h3>Ask grounded questions from your notes</h3>
              <p>
                Every answer cites the exact file and page number, verifies grounding overlap, and
                explicitly says <strong>&ldquo;I don&apos;t know&rdquo;</strong> when evidence falls
                below your similarity threshold.
              </p>

              <div className="sample-grid">
                {SAMPLE_QUESTIONS.map((sq) => (
                  <button
                    key={sq.label}
                    type="button"
                    className="sample-chip"
                    onClick={() => handleAsk(sq.label)}
                  >
                    <span className={`chip-tag ${sq.tag === 'Out-of-Scope Test' ? 'warn' : ''}`}>
                      {sq.tag}
                    </span>
                    <span>{sq.label}</span>
                  </button>
                ))}
              </div>
            </div>
          ) : (
            history.map((item) => {
              const isDeclined = item.status === 'declined';
              const isExpanded = Boolean(expandedCitations[item.id]);

              return (
                <article key={item.id} className={`qa-card ${isDeclined ? 'declined' : ''}`}>
                  <div className="qa-question">
                    <span className="q-badge">Q</span>
                    <strong>{item.question}</strong>
                  </div>

                  <div className="qa-metrics">
                    <span className={`conf-badge conf-${item.confidence.toLowerCase()}`}>
                      {isDeclined ? <HelpCircle size={13} /> : <CheckCircle2 size={13} />}
                      {isDeclined ? 'Declined (I Don’t Know)' : `${item.confidence} Confidence`}
                    </span>
                    <span className="metric-pill">
                      Grounding Score: <strong>{item.groundingScore}%</strong>
                    </span>
                    <span className="metric-pill">
                      Top Match: <strong>{Math.round(item.topSimilarity * 100)}%</strong> (min{' '}
                      {Math.round(item.threshold * 100)}%)
                    </span>
                    <span className="metric-pill muted">{item.providerMode}</span>
                  </div>

                  <div className="qa-answer">
                    <AnswerWithCitations
                      text={item.answer}
                      citations={item.citations || []}
                      onSelectCitation={(num) => handleSelectCitation(item.id, num)}
                    />
                  </div>

                  {item.citations && item.citations.length > 0 && (
                    <div className="citations-section">
                      <button
                        type="button"
                        className="citations-toggle"
                        onClick={() =>
                          setExpandedCitations((prev) => ({
                            ...prev,
                            [item.id]: !prev[item.id]
                          }))
                        }
                      >
                        <span>
                          {isDeclined
                            ? `Closest Checked Excerpts (${item.citations.length} below threshold)`
                            : `Source Citations (${item.citations.length})`}
                        </span>
                        {isExpanded ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
                      </button>

                      {isExpanded && (
                        <div className="citations-list">
                          {item.citations.map((cit) => {
                            const isHl = highlightedCitation === `${item.id}:${cit.index}`;
                            return (
                              <div
                                key={`${item.id}-${cit.chunkId}`}
                                className={`citation-card ${isHl ? 'highlighted' : ''}`}
                              >
                                <div className="citation-header">
                                  <span className="cit-num">[{cit.index}]</span>
                                  <span className="cit-file">{cit.filename}</span>
                                  <span className="cit-page">Page {cit.pageNumber}</span>
                                  <span className="cit-sim">
                                    {Math.round(cit.similarity * 100)}% match
                                  </span>
                                </div>
                                <p className="cit-excerpt">{cit.excerpt}</p>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  )}
                </article>
              );
            })
          )}
          <div ref={feedEndRef} />
        </div>

        <form
          className="composer"
          onSubmit={(e) => {
            e.preventDefault();
            handleAsk();
          }}
        >
          <input
            type="text"
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder="Ask a question grounded in your uploaded PDFs or notes..."
            disabled={isAsking}
          />
          <button type="submit" className="btn-primary" disabled={isAsking || !question.trim()}>
            {isAsking ? <Loader2 size={16} className="spin" /> : <Send size={16} />}
            Ask
          </button>
        </form>
      </main>

      {inspectDoc && (
        <div className="modal-backdrop" onClick={() => setInspectDoc(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <div>
                <h3>{inspectDoc.filename}</h3>
                <p>
                  {inspectDoc.page_count} pages • {inspectDoc.chunk_count} overlapping chunks
                </p>
              </div>
              <button type="button" className="icon-btn" onClick={() => setInspectDoc(null)}>
                <X size={18} />
              </button>
            </div>
            <div className="modal-body">
              {inspectChunks.map((c) => (
                <div key={c.id} className="chunk-preview">
                  <div className="chunk-meta">
                    <span>Page {c.page_number}</span>
                    <span>Chunk #{c.chunk_index + 1}</span>
                  </div>
                  <p>{c.content}</p>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
