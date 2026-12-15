const LOCAL_DIM = 384;

const STOPWORDS = new Set([
  'a', 'an', 'and', 'are', 'as', 'at', 'be', 'been', 'being', 'but', 'by',
  'can', 'could', 'did', 'do', 'does', 'doing', 'done', 'for', 'from', 'had',
  'has', 'have', 'having', 'he', 'her', 'here', 'hers', 'him', 'his', 'how',
  'i', 'if', 'in', 'into', 'is', 'it', 'its', 'just', 'may', 'me', 'might',
  'more', 'most', 'my', 'no', 'nor', 'not', 'of', 'on', 'or', 'our', 'out',
  'over', 'own', 'same', 'she', 'should', 'so', 'some', 'such', 'than', 'that',
  'the', 'their', 'them', 'then', 'there', 'these', 'they', 'this', 'those',
  'through', 'to', 'too', 'under', 'up', 'use', 'used', 'using', 'very', 'was',
  'we', 'were', 'what', 'when', 'where', 'which', 'while', 'who', 'whom', 'why',
  'will', 'with', 'would', 'you', 'your', 'about', 'explain', 'tell', 'describe',
  'define', 'between', 'difference'
]);

export function stemToken(word) {
  if (word.length <= 3) return word;
  if (word.endsWith('ies') && word.length > 4) return `${word.slice(0, -3)}y`;
  if (word.endsWith('ing') && word.length > 5) return word.slice(0, -3);
  if (word.endsWith('ed') && word.length > 4) return word.slice(0, -2);
  if (word.endsWith('es') && word.length > 4) return word.slice(0, -2);
  if (word.endsWith('s') && !word.endsWith('ss') && word.length > 3) return word.slice(0, -1);
  return word;
}

export function tokenize(text) {
  const raw = text
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);

  const tokens = [];
  for (const w of raw) {
    if (w.length < 2 || STOPWORDS.has(w)) continue;
    tokens.push(stemToken(w));
  }
  return tokens;
}

function fnv1aHash(str) {
  let hash = 2166136261;
  for (let i = 0; i < str.length; i += 1) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function addHashedFeature(vec, feature, weight) {
  const h = fnv1aHash(feature);
  const idx = h % LOCAL_DIM;
  const sign = (h & 1) === 0 ? 1 : -1;
  vec[idx] += sign * weight;
}

export function embedLocal(text) {
  const vec = new Array(LOCAL_DIM).fill(0);
  const tokens = tokenize(text);

  if (tokens.length === 0) {
    return { vector: vec, tokens };
  }

  const tf = new Map();
  for (const t of tokens) {
    tf.set(t, (tf.get(t) || 0) + 1);
  }

  // Unigrams with sublinear TF scaling
  for (const [term, count] of tf.entries()) {
    const weight = 1 + Math.log(count);
    addHashedFeature(vec, `u:${term}`, weight);

    // Character 4-grams for morphological/fuzzy resilience
    if (term.length >= 4) {
      for (let i = 0; i <= term.length - 4; i += 1) {
        addHashedFeature(vec, `c:${term.slice(i, i + 4)}`, 0.25);
      }
    }
  }

  // Bigrams for phrase matching
  for (let i = 0; i < tokens.length - 1; i += 1) {
    addHashedFeature(vec, `b:${tokens[i]}_${tokens[i + 1]}`, 0.9);
  }

  // L2 normalize
  let norm = 0;
  for (let i = 0; i < vec.length; i += 1) {
    norm += vec[i] * vec[i];
  }
  norm = Math.sqrt(norm);
  if (norm > 0) {
    for (let i = 0; i < vec.length; i += 1) {
      vec[i] = Number((vec[i] / norm).toFixed(6));
    }
  }

  return { vector: vec, tokens };
}

export function cosineSimilarity(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length || a.length === 0) {
    return 0;
  }
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i += 1) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom > 0 ? Math.max(0, Math.min(1, dot / denom)) : 0;
}

export function lexicalMatchScore(queryTokens, chunkTokens) {
  if (queryTokens.length === 0 || chunkTokens.length === 0) return 0;
  const chunkSet = new Set(chunkTokens);
  const uniqueQuery = [...new Set(queryTokens)];
  let hits = 0;
  for (const qt of uniqueQuery) {
    if (chunkSet.has(qt)) hits += 1;
  }
  const recall = hits / uniqueQuery.length;

  // Term frequency boost for exact query terms in chunk
  let freqHits = 0;
  for (const ct of chunkTokens) {
    if (uniqueQuery.includes(ct)) freqHits += 1;
  }
  const density = Math.min(1, freqHits / Math.max(uniqueQuery.length * 2, 1));
  return 0.75 * recall + 0.25 * density;
}

export function getProviderStatus() {
  const hasGemini = Boolean(process.env.GEMINI_API_KEY?.trim());
  const hasOpenAI = Boolean(process.env.OPENAI_API_KEY?.trim());
  const defaultProvider = hasGemini ? 'gemini' : hasOpenAI ? 'openai' : 'local';

  return {
    defaultProvider,
    available: {
      local: true,
      gemini: hasGemini,
      openai: hasOpenAI
    }
  };
}

export function resolveProvider(requestedMode) {
  const status = getProviderStatus();
  if (requestedMode === 'local') return 'local';
  if (requestedMode === 'gemini' && status.available.gemini) return 'gemini';
  if (requestedMode === 'openai' && status.available.openai) return 'openai';
  return status.defaultProvider;
}

async function embedWithGemini(texts) {
  const apiKey = process.env.GEMINI_API_KEY.trim();
  const model = process.env.GEMINI_EMBED_MODEL || 'text-embedding-004';
  const results = [];

  for (const text of texts) {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:embedContent?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: `models/${model}`,
          content: { parts: [{ text }] }
        })
      }
    );

    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`Gemini embedding error (${res.status}): ${errText}`);
    }

    const data = await res.json();
    results.push(data.embedding.values);
  }

  return results;
}

async function embedWithOpenAI(texts) {
  const apiKey = process.env.OPENAI_API_KEY.trim();
  const model = process.env.OPENAI_EMBED_MODEL || 'text-embedding-3-small';

  const res = await fetch('https://api.openai.com/v1/embeddings', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`
    },
    body: JSON.stringify({ model, input: texts })
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`OpenAI embedding error (${res.status}): ${errText}`);
  }

  const data = await res.json();
  return data.data.sort((a, b) => a.index - b.index).map((item) => item.embedding);
}

/**
 * Computes embeddings and lexical tokens for an array of texts.
 * Falls back cleanly to local embeddings if external provider fails.
 */
export async function embedTexts(texts, requestedMode = 'auto') {
  const mode = resolveProvider(requestedMode);
  const tokenized = texts.map((t) => tokenize(t));

  if (mode === 'gemini') {
    try {
      const vectors = await embedWithGemini(texts);
      return { mode: 'gemini', vectors, tokenized };
    } catch (err) {
      console.warn('Gemini embedding failed, falling back to local:', err.message);
    }
  } else if (mode === 'openai') {
    try {
      const vectors = await embedWithOpenAI(texts);
      return { mode: 'openai', vectors, tokenized };
    } catch (err) {
      console.warn('OpenAI embedding failed, falling back to local:', err.message);
    }
  }

  const vectors = texts.map((t) => embedLocal(t).vector);
  return { mode: 'local', vectors, tokenized };
}
