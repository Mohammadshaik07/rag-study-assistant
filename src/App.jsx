import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Copy,
  Cpu,
  Download,
  FileText,
  Hash,
  HelpCircle,
  Info,
  Layers,
  Lightbulb,
  ListChecks,
  Loader2,
  Moon,
  PanelRightClose,
  PanelRightOpen,
  Power,
  Search,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sliders,
  Sparkles,
  Sun,
  Tag,
  Trash2,
  Upload,
  X
} from 'lucide-react';

const IN_SCOPE_PROMPTS = [
  {
    title: 'Raft Leader Election',
    question: 'How does Raft leader election work and what is required to win?'
  },
  {
    title: 'PR-AUC vs ROC-AUC',
    question: 'Why is PR-AUC preferred over ROC-AUC on imbalanced datasets?'
  },
  {
    title: 'Caching Strategies',
    question: 'What is the difference between write-through and write-back caching?'
  }
];

const OUT_OF_SCOPE_PROMPTS = [
  {
    title: 'Unrelated Physics Fact',
    question: 'What is the boiling point of liquid nitrogen?'
  },
  {
    title: 'Unrelated Recipe',
    question: 'How do you make classic Italian tiramisu?'
  }
];

const THRESHOLD_PRESETS = [
  { label: 'Relaxed', value: 0.16, hint: 'Allows looser matches' },
  { label: 'Balanced', value: 0.28, hint: 'Recommended default' },
  { label: 'Strict', value: 0.46, hint: 'Only strong exact matches' }
];

function formatChars(chars) {
  if (chars < 1000) return `${chars} chars`;
  return `${(chars / 1000).toFixed(1)}k chars`;
}

function ScoreRing({ score, status }) {
  const radius = 17;
  const circumference = 2 * Math.PI * radius;
  const clamped = Math.max(0, Math.min(100, score || 0));
  const offset = circumference - (clamped / 100) * circumference;
  const color =
    status === 'declined'
      ? 'var(--warn)'
      : clamped >= 75
        ? 'var(--success)'
        : clamped >= 52
          ? 'var(--accent)'
          : 'var(--warn)';

  return (
    <div className="score-ring" title={`Grounding verification score: ${clamped}%`}>
      <svg width="44" height="44" viewBox="0 0 44 44">
        <circle cx="22" cy="22" r={radius} className="ring-bg" strokeWidth="4" fill="none" />
        <circle
          cx="22"
          cy="22"
          r={radius}
          stroke={color}
          strokeWidth="4"
          fill="none"
          strokeDasharray={circumference}
          strokeDashoffset={offset}
          strokeLinecap="round"
          transform="rotate(-90 22 22)"
        />
      </svg>
      <span>{clamped}%</span>
    </div>
  );
}

function AnswerWithCitations({ text, citations, activeCitationKey, qaId, onSelectCitation }) {
  const parts = useMemo(() => text.split(/(\[\d+\])/g), [text]);
  return (
    <p className="answer-text">
      {parts.map((part, idx) => {
        const match = part.match(/^\[(\d+)\]$/);
        if (!match) return <span key={idx}>{part}</span>;
        const num = Number(match[1]);
        const cit = citations.find((c) => c.index === num);
        const isActive = activeCitationKey === `${qaId}:${num}`;
        return (
          <button
            key={idx}
            type="button"
            className={`inline-citation-btn ${isActive ? 'active' : ''}`}
            title={cit ? `Open ${cit.filename} (Page ${cit.pageNumber}) in reader` : `Source ${num}`}
            onClick={() => cit && onSelectCitation(qaId, cit)}
          >
            [{num}]
          </button>
        );
      })}
    </p>
  );
}

export default function App() {
  const [theme, setTheme] = useState(() => localStorage.getItem('rag_theme') || 'light');
  const [showGuide, setShowGuide] = useState(true);
  const [autoKeyData, setAutoKeyData] = useState(() => {
    const saved = localStorage.getItem('rag_auto_key_data');
    return saved === null ? true : saved === 'true';
  });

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
  const [extractingDocId, setExtractingDocId] = useState(null);
  const [toast, setToast] = useState('');
  const [error, setError] = useState('');
  const [dragOver, setDragOver] = useState(false);
  const [copiedId, setCopiedId] = useState(null);

  // Right Split Pane: 'insights' (Key Data) or 'reader' (Page Reader)
  const [rightOpen, setRightOpen] = useState(false);
  const [rightTab, setRightTab] = useState('insights');
  const [activeDocId, setActiveDocId] = useState(null);
  const [readerChunks, setReaderChunks] = useState([]);
  const [readerPage, setReaderPage] = useState(1);
  const [readerFilter, setReaderFilter] = useState('');
  const [highlightedChunkId, setHighlightedChunkId] = useState(null);
  const [activeCitationKey, setActiveCitationKey] = useState(null);

  const fileInputRef = useRef(null);
  const feedEndRef = useRef(null);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem('rag_theme', theme);
  }, [theme]);

  useEffect(() => {
    localStorage.setItem('rag_auto_key_data', String(autoKeyData));
  }, [autoKeyData]);

  useEffect(() => {
    if (!toast) return undefined;
    const t = setTimeout(() => setToast(''), 3400);
    return () => clearTimeout(t);
  }, [toast]);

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
      const list = docsData.documents || [];
      setDocuments(list);
      setHistory((histData.history || []).slice().reverse());
      return list;
    } catch {
      setError('Could not connect to the RAG backend server.');
      return [];
    }
  }

  useEffect(() => {
    refreshAll();
  }, []);

  useEffect(() => {
    feedEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [history.length]);

  const activeDoc = useMemo(
    () => documents.find((d) => d.id === activeDocId) || null,
    [documents, activeDocId]
  );

  async function openRightPane(docId, tab = 'reader', targetPage = 1, targetChunkId = null) {
    setRightOpen(true);
    setRightTab(tab);
    setActiveDocId(docId);
    setReaderPage(targetPage);
    setHighlightedChunkId(targetChunkId);

    try {
      const res = await fetch(`/api/documents/${docId}/chunks`);
      const data = await res.json();
      setReaderChunks(data.chunks || []);
    } catch {
      setError('Failed to load document pages.');
    }
  }

  async function handleFileUpload(fileList) {
    const files = Array.from(fileList || []);
    if (files.length === 0) return;

    setError('');
    setIsUploading(true);
    try {
      const formData = new FormData();
      formData.append('mode', mode);
      formData.append('extractInsights', String(autoKeyData));
      files.forEach((f) => formData.append('files', f));

      const res = await fetch('/api/documents/upload', {
        method: 'POST',
        body: formData
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Upload failed.');

      await refreshAll();
      const uploadedDocs = data.documents || [];

      if (uploadedDocs.length > 0 && autoKeyData) {
        await openRightPane(uploadedDocs[0].id, 'insights', 1, null);
        setToast(
          `Indexed ${uploadedDocs.length} file(s) and extracted Key Data automatically.`
        );
      } else {
        setToast(
          `Indexed ${uploadedDocs.length} file(s) (Auto Key Data is OFF).`
        );
      }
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
        body: JSON.stringify({ mode, extractInsights: autoKeyData })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to load samples.');
      const allDocs = await refreshAll();
      const target = data.loaded?.[0] || allDocs[0];
      if (target && autoKeyData) {
        await openRightPane(target.id, 'insights', 1, null);
      }
      setToast(data.message || 'Sample study notes loaded.');
      return allDocs;
    } catch (err) {
      setError(err.message);
      return [];
    } finally {
      setIsUploading(false);
    }
  }

  async function handleExtractInsightsOnDemand(docId) {
    setError('');
    setExtractingDocId(docId);
    try {
      const res = await fetch(`/api/documents/${docId}/insights`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Key Data extraction failed.');
      await refreshAll();
      await openRightPane(docId, 'insights', 1, null);
      setToast(`Extracted Key Data for ${data.document?.filename}.`);
    } catch (err) {
      setError(err.message);
    } finally {
      setExtractingDocId(null);
    }
  }

  async function handleQuickTour() {
    let docs = documents;
    if (docs.length === 0) {
      docs = await handleLoadSamples();
    }
    if (docs.length > 0) {
      await handleAsk('How does Raft leader election work and what is required to win?');
    }
  }

  async function handleDeleteDoc(docId) {
    setError('');
    try {
      const res = await fetch(`/api/documents/${docId}`, { method: 'DELETE' });
      if (!res.ok) throw new Error('Delete failed.');
      setSelectedDocIds((prev) => prev.filter((id) => id !== docId));
      if (activeDocId === docId) {
        setRightOpen(false);
        setActiveDocId(null);
      }
      await refreshAll();
      setToast('Removed document from index.');
    } catch (err) {
      setError(err.message);
    }
  }

  async function handleAsk(promptOverride = null, thresholdOverride = null, autoLoadIfEmpty = false) {
    const q = (promptOverride ?? question).trim();
    if (!q || isAsking) return;

    const effectiveThreshold = thresholdOverride ?? threshold;
    if (thresholdOverride !== null) setThreshold(thresholdOverride);

    setError('');
    setIsAsking(true);
    if (!promptOverride) setQuestion('');

    try {
      if (autoLoadIfEmpty && documents.length === 0) {
        await handleLoadSamples();
      }

      const res = await fetch('/api/ask', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          question: q,
          threshold: effectiveThreshold,
          topK: 4,
          mode,
          docIds: selectedDocIds
        })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Query failed.');

      setHistory((prev) => [...prev, data]);
      if (data.citations?.length > 0 && data.status === 'answered') {
        const first = data.citations[0];
        setActiveCitationKey(`${data.id}:${first.index}`);
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setIsAsking(false);
    }
  }

  async function handleClearHistory() {
    await fetch('/api/history', { method: 'DELETE' });
    setHistory([]);
    setToast('Cleared Q&A history.');
  }

  function toggleDocFilter(docId) {
    setSelectedDocIds((prev) =>
      prev.includes(docId) ? prev.filter((id) => id !== docId) : [...prev, docId]
    );
  }

  function handleSelectCitation(qaId, cit) {
    setActiveCitationKey(`${qaId}:${cit.index}`);
    openRightPane(cit.docId, 'reader', cit.pageNumber, cit.chunkId);
  }

  function copyAnswer(item) {
    const sourcesText = (item.citations || [])
      .filter((c) => c.citedInAnswer)
      .map((c) => `[${c.index}] ${c.filename} (p. ${c.pageNumber})`)
      .join('\n');
    const full = `${item.answer}${sourcesText ? `\n\nSources:\n${sourcesText}` : ''}`;
    navigator.clipboard?.writeText(full);
    setCopiedId(item.id);
    setTimeout(() => setCopiedId(null), 1800);
  }

  function exportInsightsMarkdown(doc) {
    if (!doc?.insights) return;
    const ins = doc.insights;
    const md = [
      `# Key Data Brief: ${doc.filename}`,
      '',
      `## Summary`,
      ins.summary,
      '',
      ins.topics?.length ? `## Topics\n${ins.topics.map((t) => `- ${t}`).join('\n')}\n` : '',
      ins.keyPoints?.length
        ? `## Key Takeaways\n${ins.keyPoints.map((kp) => `- ${kp.text} (p. ${kp.pageNumber})`).join('\n')}\n`
        : '',
      ins.keyMetrics?.length
        ? `## Metrics & Formulas\n${ins.keyMetrics.map((m) => `- **${m.value}** — ${m.context} (p. ${m.pageNumber})`).join('\n')}\n`
        : '',
      ins.keyTerms?.length
        ? `## Key Terms\n${ins.keyTerms.map((t) => `- **${t.term}**: ${t.context} (p. ${t.pageNumber})`).join('\n')}\n`
        : ''
    ]
      .filter(Boolean)
      .join('\n');

    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${doc.filename.replace(/\.[^.]+$/, '')}-key-data.md`;
    a.click();
    URL.revokeObjectURL(url);
    setToast('Exported Key Data brief as Markdown.');
  }

  const readerPages = useMemo(() => {
    const map = new Map();
    for (const c of readerChunks) {
      if (!map.has(c.page_number)) map.set(c.page_number, []);
      map.get(c.page_number).push(c);
    }
    return [...map.entries()].sort((a, b) => a[0] - b[0]);
  }, [readerChunks]);

  const displayedReaderChunks = useMemo(() => {
    const q = readerFilter.trim().toLowerCase();
    if (q) {
      return readerChunks.filter((c) => c.content.toLowerCase().includes(q));
    }
    return readerChunks.filter((c) => c.page_number === readerPage);
  }, [readerChunks, readerPage, readerFilter]);

  return (
    <div className={`app-shell ${rightOpen ? 'with-reader' : ''}`}>
      {/* LEFT SIDEBAR: Upload, Key Data Toggle, Sources & Guardrail */}
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-icon">
            <BookOpen size={20} />
          </div>
          <div className="brand-copy">
            <h1>RAG Study Studio</h1>
            <p>Key Data + Grounded Citations</p>
          </div>
        </div>

        <section className="panel">
          <div className="panel-header">
            <span>1. Upload Study Sources</span>
            <span className="pill subtle">PDF • MD • TXT</span>
          </div>

          {/* ON / OFF TOGGLE FOR AUTO KEY DATA EXTRACTION */}
          <div className="toggle-card">
            <div className="toggle-info">
              <div className="toggle-title">
                <Lightbulb size={14} />
                <strong>Auto Key Data on Upload</strong>
              </div>
              <span>
                {autoKeyData
                  ? 'Extracts summary, metrics & key points right after upload'
                  : 'Paused — upload skips extraction (can extract manually later)'}
              </span>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={autoKeyData}
              className={`switch-btn ${autoKeyData ? 'on' : 'off'}`}
              onClick={() => {
                const next = !autoKeyData;
                setAutoKeyData(next);
                setToast(`Auto Key Data on Upload turned ${next ? 'ON' : 'OFF'}.`);
              }}
            >
              <Power size={12} />
              {autoKeyData ? 'ON' : 'OFF'}
            </button>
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
                <strong>
                  {autoKeyData ? 'Indexing & extracting key data...' : 'Indexing pages...'}
                </strong>
                <span>Preserving page metadata</span>
              </div>
            ) : (
              <div className="dropzone-content">
                <Upload size={20} />
                <strong>Drop PDFs or notes here</strong>
                <span>Click to browse • Instant RAG indexing</span>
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
            <span>Indexed Library ({documents.length})</span>
            {selectedDocIds.length > 0 && (
              <button
                type="button"
                className="link-btn"
                onClick={() => setSelectedDocIds([])}
              >
                Search all
              </button>
            )}
          </div>

          {documents.length === 0 ? (
            <div className="empty-docs-box">
              <p>No documents indexed yet.</p>
              <span>Upload a PDF/note or load the sample study guides above.</span>
            </div>
          ) : (
            <div className="doc-list">
              {documents.map((doc) => {
                const checked = selectedDocIds.includes(doc.id);
                const isActive = rightOpen && activeDocId === doc.id;
                const hasInsights = Boolean(doc.insights);
                return (
                  <div
                    key={doc.id}
                    className={`doc-item ${checked ? 'selected' : ''} ${isActive ? 'reading' : ''}`}
                  >
                    <label className="doc-check" title="Filter Q&A search to this document">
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
                          {doc.page_count}p • {doc.chunk_count} chunks • {formatChars(doc.char_count)}
                        </span>
                      </div>
                    </label>
                    <div className="doc-actions">
                      <button
                        type="button"
                        className={`icon-btn ${hasInsights ? 'has-insights' : ''}`}
                        title={hasInsights ? 'View Extracted Key Data' : 'Extract Key Data'}
                        onClick={() =>
                          hasInsights
                            ? openRightPane(doc.id, 'insights', 1, null)
                            : handleExtractInsightsOnDemand(doc.id)
                        }
                        disabled={extractingDocId === doc.id}
                      >
                        {extractingDocId === doc.id ? (
                          <Loader2 size={14} className="spin" />
                        ) : (
                          <Lightbulb size={14} />
                        )}
                      </button>
                      <button
                        type="button"
                        className="icon-btn"
                        title="Open in Page Reader"
                        onClick={() => openRightPane(doc.id, 'reader', 1, null)}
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
              <Sliders size={14} /> 2. Accuracy Gate
            </span>
            <strong className="threshold-readout">{Math.round(threshold * 100)}%</strong>
          </div>

          <div className="preset-row">
            {THRESHOLD_PRESETS.map((p) => (
              <button
                key={p.label}
                type="button"
                className={`preset-btn ${Math.abs(threshold - p.value) < 0.03 ? 'active' : ''}`}
                title={p.hint}
                onClick={() => setThreshold(p.value)}
              >
                {p.label}
              </button>
            ))}
          </div>

          <input
            type="range"
            min="0.10"
            max="0.80"
            step="0.02"
            value={threshold}
            onChange={(e) => setThreshold(Number(e.target.value))}
          />

          <p className="control-hint">
            Questions scoring below <strong>{Math.round(threshold * 100)}%</strong> trigger an
            explicit <strong>&ldquo;I don&apos;t know&rdquo;</strong> refusal instead of guessing.
          </p>

          <div className="control-group">
            <div className="control-label">
              <span className="inline-flex">
                <Cpu size={13} /> Retrieval Engine
              </span>
              <span className="pill active-mode">
                {mode === 'auto' ? providerInfo.defaultProvider : mode}
              </span>
            </div>
            <select value={mode} onChange={(e) => setMode(e.target.value)}>
              <option value="auto">
                Auto ({providerInfo.defaultProvider === 'local' ? 'Local Hybrid' : providerInfo.defaultProvider})
              </option>
              <option value="local">Local Hybrid (Offline, zero cost)</option>
              <option value="gemini" disabled={!providerInfo.available.gemini}>
                Google Gemini {!providerInfo.available.gemini ? '(Add GEMINI_API_KEY)' : ''}
              </option>
              <option value="openai" disabled={!providerInfo.available.openai}>
                OpenAI {!providerInfo.available.openai ? '(Add OPENAI_API_KEY)' : ''}
              </option>
            </select>
          </div>
        </section>
      </aside>

      {/* CENTER WORKSPACE: Guided Q&A + Grounding Inspector */}
      <main className="main-area">
        <header className="topbar">
          <div>
            <h2>Grounded Study Workspace</h2>
            <span className="subtitle">
              {selectedDocIds.length > 0
                ? `Filtering to ${selectedDocIds.length} selected document(s)`
                : `Searching across ${documents.length} uploaded document(s)`}
            </span>
          </div>

          <div className="topbar-right">
            <button
              type="button"
              className={`btn-ghost ${autoKeyData ? 'pill-on' : ''}`}
              onClick={() => {
                const next = !autoKeyData;
                setAutoKeyData(next);
                setToast(`Auto Key Data on Upload turned ${next ? 'ON' : 'OFF'}.`);
              }}
              title="Toggle automatic Key Data extraction on upload"
            >
              <Lightbulb size={14} /> Key Data: {autoKeyData ? 'ON' : 'OFF'}
            </button>

            <button
              type="button"
              className="btn-ghost"
              onClick={() => setShowGuide((v) => !v)}
            >
              <Info size={14} /> {showGuide ? 'Hide Guide' : 'Guide'}
            </button>

            {documents.length > 0 && (
              <button
                type="button"
                className="btn-ghost"
                onClick={() =>
                  rightOpen
                    ? setRightOpen(false)
                    : openRightPane(
                        activeDocId || documents[0].id,
                        documents[0].insights ? 'insights' : 'reader',
                        1,
                        null
                      )
                }
              >
                {rightOpen ? <PanelRightClose size={14} /> : <PanelRightOpen size={14} />}
                {rightOpen ? 'Close Panel' : 'Key Data & Reader'}
              </button>
            )}

            <button
              type="button"
              className="icon-btn theme-btn"
              title={`Switch to ${theme === 'dark' ? 'Light' : 'Dark'} mode`}
              onClick={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
            >
              {theme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}
            </button>

            {history.length > 0 && (
              <button type="button" className="btn-ghost" onClick={handleClearHistory}>
                <Trash2 size={14} /> Clear
              </button>
            )}
          </div>
        </header>

        {showGuide && (
          <div className="guide-strip">
            <div className="guide-step">
              <span className="step-num">1</span>
              <div>
                <strong>Upload Notes + Key Data</strong>
                <span>Auto-extracts summary, metrics &amp; takeaways (toggle ON/OFF)</span>
              </div>
            </div>
            <ArrowRight size={14} className="guide-arrow" />
            <div className="guide-step">
              <span className="step-num">2</span>
              <div>
                <strong>Similarity Gate</strong>
                <span>Blocks guessing when evidence is below {Math.round(threshold * 100)}%</span>
              </div>
            </div>
            <ArrowRight size={14} className="guide-arrow" />
            <div className="guide-step">
              <span className="step-num">3</span>
              <div>
                <strong>Inspect [1] Citations</strong>
                <span>Opens the exact highlighted source page in the Reader</span>
              </div>
            </div>
          </div>
        )}

        {toast && (
          <div className="toast-banner">
            <CheckCircle2 size={15} />
            <span>{toast}</span>
          </div>
        )}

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
              <div className="hero-badge">
                <ShieldCheck size={28} />
              </div>
              <h3>Upload notes to get instant Key Data &amp; cited answers</h3>
              <p>
                Every uploaded PDF or note can automatically surface key takeaways, formulas, and
                study questions — and every Q&amp;A response verifies its claims or says{' '}
                <strong>&ldquo;I don&apos;t know&rdquo;</strong> when evidence is missing.
              </p>

              {documents.length === 0 && (
                <button
                  type="button"
                  className="btn-primary tour-btn"
                  onClick={handleQuickTour}
                  disabled={isUploading || isAsking}
                >
                  <Sparkles size={16} />
                  1-Click Interactive Demo (Load Notes, Extract Key Data &amp; Ask)
                </button>
              )}

              <div className="starter-columns">
                <div className="starter-col">
                  <span className="col-tag ok">Try Grounded Questions</span>
                  {IN_SCOPE_PROMPTS.map((item) => (
                    <button
                      key={item.title}
                      type="button"
                      className="sample-chip"
                      onClick={() => handleAsk(item.question, null, true)}
                    >
                      <strong>{item.title}</strong>
                      <span>{item.question}</span>
                    </button>
                  ))}
                </div>

                <div className="starter-col">
                  <span className="col-tag warn">Test &ldquo;I Don&apos;t Know&rdquo; Guardrail</span>
                  {OUT_OF_SCOPE_PROMPTS.map((item) => (
                    <button
                      key={item.title}
                      type="button"
                      className="sample-chip warn"
                      onClick={() => handleAsk(item.question, null, true)}
                    >
                      <strong>{item.title}</strong>
                      <span>{item.question}</span>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            history.map((item) => {
              const isDeclined = item.status === 'declined';
              const citedList = (item.citations || []).filter((c) => c.citedInAnswer || isDeclined);

              return (
                <article key={item.id} className={`qa-card ${isDeclined ? 'declined' : ''}`}>
                  <div className="qa-card-top">
                    <div className="qa-question">
                      <span className="q-badge">Q</span>
                      <strong>{item.question}</strong>
                    </div>

                    <button
                      type="button"
                      className="icon-btn"
                      title="Copy answer with citations"
                      onClick={() => copyAnswer(item)}
                    >
                      {copiedId === item.id ? <Check size={15} /> : <Copy size={15} />}
                    </button>
                  </div>

                  <div className="trace-strip">
                    <span className="trace-pill">
                      <Search size={11} /> Top Match: <strong>{Math.round(item.topSimilarity * 100)}%</strong>
                    </span>
                    <span className="trace-pill">
                      <Sliders size={11} /> Gate: <strong>{Math.round(item.threshold * 100)}%</strong>
                    </span>
                    <span className={`trace-pill ${isDeclined ? 'gate-fail' : 'gate-pass'}`}>
                      {isDeclined ? <ShieldAlert size={11} /> : <ShieldCheck size={11} />}
                      {isDeclined ? 'Below Gate — Refused' : 'Passed Gate — Verified'}
                    </span>
                    <span className="trace-pill muted">{item.providerMode}</span>
                  </div>

                  <div className="qa-body-row">
                    <div className="qa-answer-col">
                      <div className="conf-row">
                        <span className={`conf-badge conf-${item.confidence.toLowerCase()}`}>
                          {isDeclined ? <HelpCircle size={13} /> : <CheckCircle2 size={13} />}
                          {isDeclined ? 'Safe Refusal (I Don’t Know)' : `${item.confidence} Confidence`}
                        </span>
                      </div>

                      <AnswerWithCitations
                        text={item.answer}
                        citations={item.citations || []}
                        activeCitationKey={activeCitationKey}
                        qaId={item.id}
                        onSelectCitation={handleSelectCitation}
                      />

                      {isDeclined && (
                        <div className="refusal-helper">
                          <p>
                            No uploaded passage cleared your{' '}
                            <strong>{Math.round(item.threshold * 100)}%</strong> relevance bar, so
                            hallucination was prevented.
                          </p>
                          {item.topSimilarity > 0.1 && (
                            <button
                              type="button"
                              className="btn-inline"
                              onClick={() =>
                                handleAsk(
                                  item.question,
                                  Math.max(0.1, Number((item.topSimilarity - 0.03).toFixed(2)))
                                )
                              }
                            >
                              Retry with lower threshold (
                              {Math.max(10, Math.round((item.topSimilarity - 0.03) * 100))}%)
                            </button>
                          )}
                        </div>
                      )}
                    </div>

                    <div className="qa-score-col">
                      <ScoreRing score={item.groundingScore} status={item.status} />
                      <span className="score-caption">Accuracy</span>
                    </div>
                  </div>

                  {citedList.length > 0 && (
                    <div className="citations-bar">
                      <span className="citations-label">
                        {isDeclined
                          ? 'Closest checked pages (below gate):'
                          : 'Click a source to inspect in Reader:'}
                      </span>
                      <div className="citation-pills-wrap">
                        {citedList.map((cit) => {
                          const isSelected = activeCitationKey === `${item.id}:${cit.index}`;
                          return (
                            <button
                              key={`${item.id}-${cit.chunkId}`}
                              type="button"
                              className={`source-pill-btn ${isSelected ? 'active' : ''}`}
                              onClick={() => handleSelectCitation(item.id, cit)}
                            >
                              <span className="cit-num">[{cit.index}]</span>
                              <span className="cit-file">{cit.filename}</span>
                              <span className="cit-page">p.{cit.pageNumber}</span>
                              <span className="cit-sim">{Math.round(cit.similarity * 100)}%</span>
                            </button>
                          );
                        })}
                      </div>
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
            placeholder={
              documents.length === 0
                ? 'Load sample notes or upload a PDF first, then ask a question...'
                : 'Ask a study question grounded in your uploaded sources...'
            }
            disabled={isAsking}
          />
          <button type="submit" className="btn-primary" disabled={isAsking || !question.trim()}>
            {isAsking ? <Loader2 size={16} className="spin" /> : <Send size={16} />}
            Ask
          </button>
        </form>
      </main>

      {/* RIGHT PANE: Key Data Insights + Interactive Page Reader */}
      {rightOpen && activeDoc && (
        <aside className="reader-pane">
          <div className="reader-header">
            <div className="reader-title">
              <Layers size={16} />
              <div>
                <h3 title={activeDoc.filename}>{activeDoc.filename}</h3>
                <span>
                  {activeDoc.page_count} page(s) • {activeDoc.chunk_count} chunks
                </span>
              </div>
            </div>
            <button
              type="button"
              className="icon-btn"
              title="Close Right Panel"
              onClick={() => setRightOpen(false)}
            >
              <X size={17} />
            </button>
          </div>

          <div className="right-tabs">
            <button
              type="button"
              className={rightTab === 'insights' ? 'active' : ''}
              onClick={() => setRightTab('insights')}
            >
              <Lightbulb size={13} /> Key Data
            </button>
            <button
              type="button"
              className={rightTab === 'reader' ? 'active' : ''}
              onClick={() => setRightTab('reader')}
            >
              <BookOpen size={13} /> Page Reader
            </button>
          </div>

          {rightTab === 'insights' ? (
            <div className="reader-body">
              {!activeDoc.insights ? (
                <div className="no-insights-box">
                  <Lightbulb size={28} />
                  <h4>Key Data Not Extracted Yet</h4>
                  <p>
                    This document was uploaded while <strong>Auto Key Data</strong> was turned OFF.
                    You can extract its summary, metrics, terms, and study questions right now.
                  </p>
                  <button
                    type="button"
                    className="btn-primary"
                    onClick={() => handleExtractInsightsOnDemand(activeDoc.id)}
                    disabled={extractingDocId === activeDoc.id}
                  >
                    {extractingDocId === activeDoc.id ? (
                      <Loader2 size={15} className="spin" />
                    ) : (
                      <Sparkles size={15} />
                    )}
                    Extract Key Data Now
                  </button>
                </div>
              ) : (
                <div className="insights-stack">
                  <div className="insights-toolbar">
                    <span className="pill subtle">
                      Extracted via {activeDoc.insights.generatedBy}
                    </span>
                    <button
                      type="button"
                      className="btn-inline"
                      onClick={() => exportInsightsMarkdown(activeDoc)}
                    >
                      <Download size={12} /> Export .md
                    </button>
                  </div>

                  <div className="insight-card">
                    <div className="insight-label">Executive Summary</div>
                    <p className="insight-summary">{activeDoc.insights.summary}</p>
                  </div>

                  {activeDoc.insights.topics?.length > 0 && (
                    <div className="insight-card">
                      <div className="insight-label">
                        <Tag size={12} /> Topics Covered
                      </div>
                      <div className="tag-wrap">
                        {activeDoc.insights.topics.map((topic) => (
                          <button
                            key={topic}
                            type="button"
                            className="topic-chip"
                            onClick={() => handleAsk(`Explain ${topic} based on ${activeDoc.filename}.`)}
                            title="Click to ask about this topic"
                          >
                            {topic}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {activeDoc.insights.keyPoints?.length > 0 && (
                    <div className="insight-card">
                      <div className="insight-label">
                        <ListChecks size={12} /> Important Key Takeaways
                      </div>
                      <div className="takeaway-list">
                        {activeDoc.insights.keyPoints.map((kp, i) => (
                          <div key={i} className={`takeaway-item imp-${kp.importance}`}>
                            <p>{kp.text}</p>
                            <button
                              type="button"
                              className="page-jump-btn"
                              onClick={() =>
                                openRightPane(activeDoc.id, 'reader', kp.pageNumber, null)
                              }
                            >
                              p. {kp.pageNumber}
                            </button>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {activeDoc.insights.keyMetrics?.length > 0 && (
                    <div className="insight-card">
                      <div className="insight-label">
                        <Hash size={12} /> Key Metrics, Formulas &amp; Numbers
                      </div>
                      <div className="metrics-list">
                        {activeDoc.insights.keyMetrics.map((m, i) => (
                          <button
                            key={i}
                            type="button"
                            className="metric-item-btn"
                            onClick={() =>
                              openRightPane(activeDoc.id, 'reader', m.pageNumber, null)
                            }
                          >
                            <div className="metric-head">
                              <code>{m.value}</code>
                              <span>p. {m.pageNumber}</span>
                            </div>
                            <p>{m.context}</p>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {activeDoc.insights.keyTerms?.length > 0 && (
                    <div className="insight-card">
                      <div className="insight-label">Key Terms &amp; Concepts</div>
                      <div className="terms-list">
                        {activeDoc.insights.keyTerms.map((t, i) => (
                          <div key={i} className="term-item">
                            <div className="term-head">
                              <strong>{t.term}</strong>
                              <button
                                type="button"
                                className="page-jump-btn"
                                onClick={() =>
                                  openRightPane(activeDoc.id, 'reader', t.pageNumber, null)
                                }
                              >
                                p. {t.pageNumber}
                              </button>
                            </div>
                            <p>{t.context}</p>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {activeDoc.insights.suggestedQuestions?.length > 0 && (
                    <div className="insight-card">
                      <div className="insight-label">
                        <Sparkles size={12} /> 1-Click Study Questions
                      </div>
                      <div className="suggested-q-list">
                        {activeDoc.insights.suggestedQuestions.map((sq) => (
                          <button
                            key={sq}
                            type="button"
                            className="suggested-q-btn"
                            onClick={() => handleAsk(sq)}
                          >
                            {sq}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          ) : (
            <>
              <div className="reader-search">
                <Search size={13} />
                <input
                  type="text"
                  value={readerFilter}
                  onChange={(e) => setReaderFilter(e.target.value)}
                  placeholder="Search inside this document..."
                />
                {readerFilter && (
                  <button
                    type="button"
                    className="icon-btn"
                    onClick={() => setReaderFilter('')}
                  >
                    <X size={12} />
                  </button>
                )}
              </div>

              {!readerFilter && (
                <div className="reader-nav">
                  <button
                    type="button"
                    className="btn-inline"
                    disabled={readerPage <= 1}
                    onClick={() => {
                      setReaderPage((p) => Math.max(1, p - 1));
                      setHighlightedChunkId(null);
                    }}
                  >
                    <ChevronLeft size={14} /> Prev
                  </button>

                  <div className="page-dots">
                    {readerPages.map(([pNum]) => (
                      <button
                        key={pNum}
                        type="button"
                        className={`page-dot ${pNum === readerPage ? 'active' : ''}`}
                        onClick={() => {
                          setReaderPage(pNum);
                          setHighlightedChunkId(null);
                        }}
                      >
                        {pNum}
                      </button>
                    ))}
                  </div>

                  <button
                    type="button"
                    className="btn-inline"
                    disabled={readerPage >= readerPages.length}
                    onClick={() => {
                      setReaderPage((p) => Math.min(readerPages.length, p + 1));
                      setHighlightedChunkId(null);
                    }}
                  >
                    Next <ChevronRight size={14} />
                  </button>
                </div>
              )}

              <div className="reader-body">
                {displayedReaderChunks.length === 0 ? (
                  <p className="muted-empty">No matching chunks on this page/filter.</p>
                ) : (
                  displayedReaderChunks.map((chunk) => {
                    const isHl = chunk.id === highlightedChunkId;
                    return (
                      <div
                        key={chunk.id}
                        className={`reader-chunk ${isHl ? 'highlighted-passage' : ''}`}
                      >
                        <div className="reader-chunk-meta">
                          <span>
                            Page {chunk.page_number} • Chunk #{chunk.chunk_index + 1}
                          </span>
                          {isHl && <span className="cited-badge">Cited Passage</span>}
                        </div>
                        <p>{chunk.content}</p>
                      </div>
                    );
                  })
                )}
              </div>
            </>
          )}
        </aside>
      )}
    </div>
  );
}
