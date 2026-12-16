import { resolveProvider, tokenize } from './embeddings.js';

function cleanSentence(s) {
  return s.replace(/^#+\s*/, '').replace(/\s+/g, ' ').trim();
}

function extractTopics(pages) {
  const topics = [];
  const seen = new Set();

  for (const page of pages) {
    const lines = page.text.split('\n');
    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line) continue;

      const mdMatch = line.match(/^#{1,3}\s+(.+)$/);
      let candidate = mdMatch ? mdMatch[1].trim() : null;

      // Also detect numbered section headers in PDFs/plain text like "1. Introduction"
      if (!candidate && /^(?:\d+\.){1,2}\s+[A-Z][A-Za-z0-9\s,&:-]{3,60}$/.test(line)) {
        candidate = line;
      }

      if (candidate) {
        const normalized = candidate.replace(/^\d+(\.\d+)?\.?\s*/, '').trim();
        const key = normalized.toLowerCase();
        if (normalized.length >= 3 && normalized.length <= 75 && !seen.has(key)) {
          seen.add(key);
          topics.push(normalized);
        }
      }
    }
  }

  return topics.slice(0, 8);
}

function extractMetricsAndFormulas(pages) {
  const metrics = [];
  const seen = new Set();

  for (const page of pages) {
    const sentences = page.text
      .split(/(?<=[.!?])\s+|\n+/)
      .map(cleanSentence)
      .filter((s) => s.length >= 18 && s.length <= 240);

    for (const sentence of sentences) {
      const formulaMatch = sentence.match(/\b[A-Z0-9_]+\s*=\s*[^.,;]{3,45}/);
      const inequalityMatch = sentence.match(/\b[A-Z]\s*\+\s*[A-Z]\s*[><=]+\s*[A-Z0-9]+/);
      const percentOrUnitMatch = sentence.match(/\b\d+(?:\.\d+)?\s*(?:%|ms|s|sec|mins?|minutes?|hours?|MB|GB|KB|chars?|characters?|x)\b/i);

      const hit = formulaMatch?.[0] || inequalityMatch?.[0] || percentOrUnitMatch?.[0];
      if (!hit) continue;

      const key = hit.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);

      metrics.push({
        value: hit.trim(),
        context: sentence,
        pageNumber: page.pageNumber
      });
      if (metrics.length >= 6) return metrics;
    }
  }

  return metrics;
}

function extractKeyTerms(pages) {
  const termCounts = new Map();
  const termSample = new Map();

  for (const page of pages) {
    const sentences = page.text
      .split(/(?<=[.!?])\s+|\n+/)
      .map(cleanSentence)
      .filter((s) => s.length >= 20);

    for (const sentence of sentences) {
      // Match acronyms (CAP, PACELC, ROC-AUC, RPC) or multi-word capitalized concepts
      const matches = sentence.match(
        /\b(?:[A-Z]{2,}(?:-[A-Z]{2,})*|[A-Z][a-z]+(?:\s+[A-Z][a-z]+){1,2})\b/g
      ) || [];

      for (const m of matches) {
        const term = m.trim();
        if (
          term.length < 3 ||
          /^(The|This|That|These|When|Where|What|How|During|In|For|If|Note|However|Unlike|Because|Every)$/.test(
            term
          )
        ) {
          continue;
        }
        termCounts.set(term, (termCounts.get(term) || 0) + 1);
        if (!termSample.has(term)) {
          termSample.set(term, {
            context: sentence.slice(0, 180),
            pageNumber: page.pageNumber
          });
        }
      }
    }
  }

  return [...termCounts.entries()]
    .sort((a, b) => b[1] - a[1] || b[0].length - a[0].length)
    .slice(0, 8)
    .map(([term]) => ({
      term,
      context: termSample.get(term).context,
      pageNumber: termSample.get(term).pageNumber
    }));
}

function extractLocalKeyData(filename, pages) {
  const allSentences = [];
  const docFreq = new Map();

  for (const page of pages) {
    const rawSentences = page.text
      .split(/(?<=[.!?])\s+|\n+/)
      .map(cleanSentence)
      .filter((s) => s.length >= 35 && s.length <= 280 && !/^#{1,4}\s/.test(s));

    for (const s of rawSentences) {
      const toks = tokenize(s);
      if (toks.length < 4) continue;
      const unique = new Set(toks);
      for (const t of unique) {
        docFreq.set(t, (docFreq.get(t) || 0) + 1);
      }
      allSentences.push({ text: s, pageNumber: page.pageNumber, tokens: toks });
    }
  }

  const totalSentences = Math.max(allSentences.length, 1);
  const scored = allSentences.map((item, idx) => {
    let tfidf = 0;
    for (const t of item.tokens) {
      const df = docFreq.get(t) || 1;
      tfidf += Math.log(1 + totalSentences / df);
    }
    tfidf = tfidf / Math.sqrt(item.tokens.length);

    let bonus = 0;
    if (/\b(states that|defined as|means|measures|requires|ensures|preferred|unlike|consists of|prevents)\b/i.test(item.text)) {
      bonus += 1.4;
    }
    if (/[=%]|\d+/.test(item.text)) bonus += 0.6;
    if (idx < 3) bonus += 0.5;

    return { ...item, score: tfidf + bonus, idx };
  });

  scored.sort((a, b) => b.score - a.score);

  const selected = [];
  const seenPrefixes = new Set();
  for (const s of scored) {
    const prefix = s.text.toLowerCase().slice(0, 42);
    if (seenPrefixes.has(prefix)) continue;
    seenPrefixes.add(prefix);
    selected.push(s);
    if (selected.length >= 7) break;
  }

  // Order summary sentences by document appearance for natural reading
  const summaryParts = [...selected.slice(0, 3)].sort((a, b) => a.idx - b.idx);
  const summary =
    summaryParts.map((s) => s.text).join(' ') ||
    pages[0]?.text.slice(0, 260) ||
    `Indexed ${filename} across ${pages.length} page(s).`;

  const keyPoints = selected.slice(0, 6).map((s, i) => ({
    text: s.text,
    pageNumber: s.pageNumber,
    importance: i < 3 ? 'high' : 'medium'
  }));

  const topics = extractTopics(pages);
  const keyTerms = extractKeyTerms(pages);
  const keyMetrics = extractMetricsAndFormulas(pages);

  const suggestedQuestions = [];
  if (topics[0]) {
    suggestedQuestions.push(`Explain ${topics[0]} based on ${filename}.`);
  }
  if (keyTerms[0] && keyTerms[1]) {
    suggestedQuestions.push(`How do ${keyTerms[0].term} and ${keyTerms[1].term} relate or differ?`);
  } else if (keyTerms[0]) {
    suggestedQuestions.push(`What are the key details about ${keyTerms[0].term}?`);
  }
  if (keyMetrics[0]) {
    suggestedQuestions.push(`What does "${keyMetrics[0].value}" represent in these notes?`);
  }
  if (topics[1]) {
    suggestedQuestions.push(`What are the core takeaways for ${topics[1]}?`);
  }
  if (suggestedQuestions.length === 0) {
    suggestedQuestions.push(`What are the main points covered in ${filename}?`);
  }

  return {
    summary,
    keyPoints,
    keyTerms,
    keyMetrics,
    topics,
    suggestedQuestions: suggestedQuestions.slice(0, 4),
    generatedBy: 'local',
    generatedAt: new Date().toISOString()
  };
}

async function extractWithLLM(provider, filename, pages) {
  const condensed = pages
    .slice(0, 12)
    .map((p) => `[Page ${p.pageNumber}]\n${p.text.slice(0, 1800)}`)
    .join('\n\n');

  const prompt = `Extract structured Key Data strictly from the uploaded document "${filename}".
Return ONLY valid JSON matching this schema:
{
  "summary": "2-3 sentence grounded executive summary",
  "keyPoints": [{"text": "important fact", "pageNumber": 1, "importance": "high" | "medium"}],
  "keyTerms": [{"term": "Concept or Acronym", "context": "brief definition from source", "pageNumber": 1}],
  "keyMetrics": [{"value": "formula, number, or metric", "context": "what it measures", "pageNumber": 1}],
  "topics": ["Main Section 1", "Main Section 2"],
  "suggestedQuestions": ["3-4 grounded study questions"]
}

Document content:
${condensed}`;

  if (provider === 'gemini') {
    const apiKey = process.env.GEMINI_API_KEY.trim();
    const model = process.env.GEMINI_MODEL || 'gemini-2.5-flash';
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: { temperature: 0.1, responseMimeType: 'application/json' }
        })
      }
    );
    if (!res.ok) throw new Error(`Gemini insights failed (${res.status})`);
    const data = await res.json();
    const parsed = JSON.parse(data.candidates?.[0]?.content?.parts?.[0]?.text || '{}');
    return { ...parsed, generatedBy: 'gemini', generatedAt: new Date().toISOString() };
  }

  if (provider === 'openai') {
    const apiKey = process.env.OPENAI_API_KEY.trim();
    const model = process.env.OPENAI_MODEL || 'gpt-4o-mini';
    const res = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`
      },
      body: JSON.stringify({
        model,
        temperature: 0.1,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: 'Extract structured grounded key data from the provided pages as JSON.' },
          { role: 'user', content: prompt }
        ]
      })
    });
    if (!res.ok) throw new Error(`OpenAI insights failed (${res.status})`);
    const data = await res.json();
    const parsed = JSON.parse(data.choices?.[0]?.message?.content || '{}');
    return { ...parsed, generatedBy: 'openai', generatedAt: new Date().toISOString() };
  }

  return null;
}

export async function extractDocumentKeyData({ filename, pages, mode = 'auto' }) {
  const provider = resolveProvider(mode);
  if (provider === 'gemini' || provider === 'openai') {
    try {
      const llmInsights = await extractWithLLM(provider, filename, pages);
      if (llmInsights && llmInsights.summary) return llmInsights;
    } catch (err) {
      console.warn('LLM key data extraction failed, falling back to local:', err.message);
    }
  }
  return extractLocalKeyData(filename, pages);
}
