import crypto from 'node:crypto';
import { getAllChunksForSearch, saveQaEntry } from './db.js';
import {
  cosineSimilarity,
  embedLocal,
  embedTexts,
  lexicalMatchScore,
  resolveProvider,
  tokenize
} from './embeddings.js';

function splitSentences(text) {
  return text
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 20);
}

/**
 * Scores how well a generated answer is supported by the cited chunk texts.
 */
export function computeAnswerGroundingScore(answerText, citedChunks, topSimilarity) {
  if (!answerText || citedChunks.length === 0) return 0;

  const answerTokens = tokenize(answerText);
  if (answerTokens.length === 0) return 0;

  const sourceTokenSet = new Set();
  for (const c of citedChunks) {
    for (const t of tokenize(c.content)) {
      sourceTokenSet.add(t);
    }
  }

  let supported = 0;
  for (const t of answerTokens) {
    if (sourceTokenSet.has(t)) supported += 1;
  }

  const lexicalSupport = supported / answerTokens.length;
  const combined = 0.55 * lexicalSupport + 0.45 * Math.min(1, topSimilarity);
  return Math.round(Math.max(0, Math.min(1, combined)) * 100);
}

function scoreToConfidence(groundingScore, status) {
  if (status === 'declined') return 'None';
  if (groundingScore >= 75) return 'High';
  if (groundingScore >= 52) return 'Medium';
  return 'Low';
}

/**
 * Extractive grounded synthesis for offline/local mode:
 * selects the top sentences across retrieved chunks that directly match the query,
 * attaches inline [1], [2] citations, and never invents facts outside the sources.
 */
function synthesizeLocalGroundedAnswer(question, rankedChunks) {
  const queryTokens = tokenize(question);
  const candidates = [];

  rankedChunks.forEach((chunk, idx) => {
    const citationNum = idx + 1;
    const sentences = splitSentences(chunk.content);
    for (const sentence of sentences) {
      const sTokens = tokenize(sentence);
      const overlap = lexicalMatchScore(queryTokens, sTokens);
      if (overlap > 0.12) {
        candidates.push({
          citationNum,
          sentence: sentence.replace(/^#+\s*/, ''),
          score: overlap * 0.7 + chunk.score * 0.3,
          chunk
        });
      }
    }
  });

  candidates.sort((a, b) => b.score - a.score);

  // Deduplicate near-identical sentences across overlapping chunks
  const chosen = [];
  const seenPrefixes = new Set();
  for (const item of candidates) {
    const key = item.sentence.toLowerCase().slice(0, 48);
    if (seenPrefixes.has(key)) continue;
    seenPrefixes.add(key);
    chosen.push(item);
    if (chosen.length >= 4) break;
  }

  if (chosen.length === 0) {
    // Fallback to leading sentences of top chunk if chunk passed overall similarity
    const top = rankedChunks[0];
    const fallbackSentences = splitSentences(top.content).slice(0, 2);
    const body = fallbackSentences.map((s) => `${s.replace(/^#+\s*/, '')} [1]`).join(' ');
    return {
      answer: body || `${top.content.slice(0, 280)} [1]`,
      usedIndices: [1],
      llmSupportLevel: null
    };
  }

  const usedIndices = [...new Set(chosen.map((c) => c.citationNum))].sort((a, b) => a - b);
  const answer = chosen.map((c) => `${c.sentence} [${c.citationNum}]`).join(' ');
  return { answer, usedIndices, llmSupportLevel: null };
}

async function synthesizeWithGemini(question, rankedChunks) {
  const apiKey = process.env.GEMINI_API_KEY.trim();
  const model = process.env.GEMINI_MODEL || 'gemini-2.5-flash';

  const contextBlock = rankedChunks
    .map((c, idx) => `[${idx + 1}] (${c.filename}, p. ${c.page_number}):\n${c.content}`)
    .join('\n\n');

  const prompt = `You are a strict RAG Study Assistant.
Answer the user's question using ONLY the numbered source excerpts below.
Rules:
1. Cite source numbers inline like [1] or [2] for every factual claim.
2. If the provided sources do NOT contain enough information to answer the question, set "sufficient": false and set "answer" to "I don't know based on the uploaded sources."
3. Do NOT use outside knowledge or guess.
4. Return ONLY valid JSON with keys:
   - "sufficient": boolean
   - "answer": string
   - "citedIndices": number[]
   - "supportLevel": "High" | "Medium" | "Low"

Sources:
${contextBlock}

Question: ${question}`;

  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: {
          temperature: 0.1,
          responseMimeType: 'application/json'
        }
      })
    }
  );

  if (!res.ok) {
    throw new Error(`Gemini generation failed (${res.status})`);
  }

  const data = await res.json();
  const raw = data.candidates?.[0]?.content?.parts?.[0]?.text || '{}';
  const parsed = JSON.parse(raw);
  return {
    sufficient: Boolean(parsed.sufficient),
    answer: String(parsed.answer || '').trim(),
    usedIndices: Array.isArray(parsed.citedIndices) ? parsed.citedIndices : [1],
    llmSupportLevel: parsed.supportLevel || null
  };
}

async function synthesizeWithOpenAI(question, rankedChunks) {
  const apiKey = process.env.OPENAI_API_KEY.trim();
  const model = process.env.OPENAI_MODEL || 'gpt-4o-mini';

  const contextBlock = rankedChunks
    .map((c, idx) => `[${idx + 1}] (${c.filename}, p. ${c.page_number}):\n${c.content}`)
    .join('\n\n');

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
        {
          role: 'system',
          content:
            'You are a strict RAG Study Assistant. Answer ONLY from the numbered sources, cite [1], [2] inline, and if unsupported set sufficient=false and answer="I don\'t know based on the uploaded sources." Output JSON: {"sufficient": boolean, "answer": string, "citedIndices": number[], "supportLevel": "High"|"Medium"|"Low"}.'
        },
        {
          role: 'user',
          content: `Sources:\n${contextBlock}\n\nQuestion: ${question}`
        }
      ]
    })
  });

  if (!res.ok) {
    throw new Error(`OpenAI generation failed (${res.status})`);
  }

  const data = await res.json();
  const parsed = JSON.parse(data.choices?.[0]?.message?.content || '{}');
  return {
    sufficient: Boolean(parsed.sufficient),
    answer: String(parsed.answer || '').trim(),
    usedIndices: Array.isArray(parsed.citedIndices) ? parsed.citedIndices : [1],
    llmSupportLevel: parsed.supportLevel || null
  };
}

export async function answerQuestion({
  db,
  question,
  threshold = 0.28,
  topK = 4,
  mode = 'auto',
  docIds = null,
  saveHistory = true
}) {
  const cleanQuestion = String(question || '').trim();
  if (!cleanQuestion) {
    throw new Error('Question cannot be empty.');
  }

  const allChunks = getAllChunksForSearch(db, docIds);
  if (allChunks.length === 0) {
    const emptyResult = {
      id: crypto.randomUUID(),
      question: cleanQuestion,
      answer: "I don't know because no documents have been uploaded yet. Upload a PDF, Markdown, or text file (or load the sample study notes) first.",
      status: 'declined',
      confidence: 'None',
      groundingScore: 0,
      topSimilarity: 0,
      threshold,
      citations: [],
      providerMode: resolveProvider(mode),
      createdAt: new Date().toISOString()
    };
    if (saveHistory) saveQaEntry(db, emptyResult);
    return emptyResult;
  }

  const activeProvider = resolveProvider(mode);
  const { vectors: [queryDenseVec], mode: embedMode } = await embedTexts([cleanQuestion], activeProvider);
  const { vector: queryLocalVec, tokens: queryTokens } = embedLocal(cleanQuestion);

  const scored = allChunks.map((row) => {
    const storedVec = JSON.parse(row.embedding_json);
    const storedTokens = JSON.parse(row.tokens_json);
    const lexScore = lexicalMatchScore(queryTokens, storedTokens);

    let simScore = 0;
    if (embedMode !== 'local' && storedVec.length === queryDenseVec.length) {
      const denseCosine = cosineSimilarity(queryDenseVec, storedVec);
      simScore = 0.8 * denseCosine + 0.2 * lexScore;
    } else {
      const localVec = storedVec.length === queryLocalVec.length ? storedVec : embedLocal(row.content).vector;
      const localCosine = cosineSimilarity(queryLocalVec, localVec);
      simScore = 0.52 * localCosine + 0.48 * lexScore;
    }

    return {
      ...row,
      score: Number(simScore.toFixed(4)),
      lexScore: Number(lexScore.toFixed(4))
    };
  });

  scored.sort((a, b) => b.score - a.score);
  const topCandidates = scored.slice(0, topK);
  const topSimilarity = topCandidates[0]?.score ?? 0;

  // Guardrail 1: Similarity Threshold check -> refuse to guess
  if (topSimilarity < threshold) {
    const declined = {
      id: crypto.randomUUID(),
      question: cleanQuestion,
      answer: `I don't know based on your uploaded sources. The closest passage scored ${(topSimilarity * 100).toFixed(1)}% relevance, which is below your ${(threshold * 100).toFixed(0)}% grounding threshold.`,
      status: 'declined',
      confidence: 'None',
      groundingScore: Math.round(topSimilarity * 100),
      topSimilarity,
      threshold,
      citations: topCandidates.slice(0, 2).map((c, idx) => ({
        index: idx + 1,
        chunkId: c.id,
        docId: c.doc_id,
        filename: c.filename,
        pageNumber: c.page_number,
        chunkIndex: c.chunk_index,
        similarity: c.score,
        excerpt: c.content,
        citedInAnswer: false
      })),
      providerMode: activeProvider,
      createdAt: new Date().toISOString()
    };
    if (saveHistory) saveQaEntry(db, declined);
    return declined;
  }

  // Filter chunks reasonably close to threshold so low-value noise isn't injected
  const relevantChunks = topCandidates.filter((c, i) => i === 0 || c.score >= threshold * 0.75);

  let synth;
  let usedMode = activeProvider;

  if (activeProvider === 'gemini') {
    try {
      synth = await synthesizeWithGemini(cleanQuestion, relevantChunks);
    } catch (err) {
      console.warn('Gemini synthesis failed, using local grounded synthesis:', err.message);
      usedMode = 'local';
      synth = synthesizeLocalGroundedAnswer(cleanQuestion, relevantChunks);
    }
  } else if (activeProvider === 'openai') {
    try {
      synth = await synthesizeWithOpenAI(cleanQuestion, relevantChunks);
    } catch (err) {
      console.warn('OpenAI synthesis failed, using local grounded synthesis:', err.message);
      usedMode = 'local';
      synth = synthesizeLocalGroundedAnswer(cleanQuestion, relevantChunks);
    }
  } else {
    synth = synthesizeLocalGroundedAnswer(cleanQuestion, relevantChunks);
  }

  // Guardrail 2: LLM itself reports insufficient context
  if (synth.sufficient === false) {
    const declinedByModel = {
      id: crypto.randomUUID(),
      question: cleanQuestion,
      answer: synth.answer || "I don't know based on the uploaded sources.",
      status: 'declined',
      confidence: 'None',
      groundingScore: Math.round(topSimilarity * 100),
      topSimilarity,
      threshold,
      citations: relevantChunks.map((c, idx) => ({
        index: idx + 1,
        chunkId: c.id,
        docId: c.doc_id,
        filename: c.filename,
        pageNumber: c.page_number,
        chunkIndex: c.chunk_index,
        similarity: c.score,
        excerpt: c.content,
        citedInAnswer: false
      })),
      providerMode: usedMode,
      createdAt: new Date().toISOString()
    };
    if (saveHistory) saveQaEntry(db, declinedByModel);
    return declinedByModel;
  }

  const usedSet = new Set(synth.usedIndices);
  const citedChunks = relevantChunks.filter((_, idx) => usedSet.has(idx + 1));
  const groundingScore = computeAnswerGroundingScore(
    synth.answer,
    citedChunks.length > 0 ? citedChunks : [relevantChunks[0]],
    topSimilarity
  );
  const confidence = synth.llmSupportLevel || scoreToConfidence(groundingScore, 'answered');

  const result = {
    id: crypto.randomUUID(),
    question: cleanQuestion,
    answer: synth.answer,
    status: 'answered',
    confidence,
    groundingScore,
    topSimilarity,
    threshold,
    citations: relevantChunks.map((c, idx) => ({
      index: idx + 1,
      chunkId: c.id,
      docId: c.doc_id,
      filename: c.filename,
      pageNumber: c.page_number,
      chunkIndex: c.chunk_index,
      similarity: c.score,
      excerpt: c.content,
      citedInAnswer: usedSet.has(idx + 1)
    })),
    providerMode: usedMode,
    createdAt: new Date().toISOString()
  };

  if (saveHistory) saveQaEntry(db, result);
  return result;
}
