# RAG Study & Notes Assistant with Citations

A grounded Retrieval-Augmented Generation (RAG) study assistant that lets users upload PDFs, Markdown, or text notes and ask questions backed by **page-level source citations**, a **grounding accuracy score**, and an explicit **"I don't know" threshold guardrail** to prevent hallucinations.

## Architecture

```mermaid
flowchart LR
    A["PDF / MD / TXT Upload"] --> B["Page-by-Page Extractor (pdfjs-dist)"]
    B --> C["Overlapping Chunker (650 chars / 120 overlap)"]
    C --> D["Hybrid Embeddings (Local TF-IDF+Ngram or Gemini/OpenAI)"]
    D --> E["SQLite Vector & Chunk Store (node:sqlite)"]
    Q["User Question"] --> D
    E --> F["Top-K Hybrid Retrieval"]
    F --> G{"Top Score >= Threshold?"}
    G -- No --> H["Decline: 'I don't know based on your sources'"]
    G -- Yes --> I["Grounded Synthesis + Inline [1] Citations"]
    I --> J["Lexical Grounding Score & Confidence Badge"]
```

## Key Features

- **Page-Level Ingestion**: Extracts PDFs page-by-page via `pdfjs-dist` and splits Markdown/TXT by headings into tracked sections so every citation points to `(filename, pageNumber)`.
- **Hybrid Provider Support**: Works **100% offline out of the box** using deterministic 384-dim hashed TF-IDF/bigram embeddings + lexical overlap, and seamlessly upgrades to **Google Gemini** or **OpenAI** embeddings & grounded JSON generation when `GEMINI_API_KEY` or `OPENAI_API_KEY` is set in `.env`.
- **Anti-Hallucination Guardrail**: Adjustable similarity threshold slider; questions below the threshold return `"I don't know"` instead of guessing.
- **Accuracy / Grounding Score**: Combines retrieval similarity and answer-to-source lexical verification into a transparent 0–100% score and `High / Medium / Low` confidence badge.
- **Interactive Citation Inspection**: Click inline `[1]`, `[2]` badges to highlight the exact supporting passage and inspect all indexed chunks per document.

## Trade-offs

- **SQLite + in-process cosine search (`node:sqlite`)** keeps setup zero-dependency and fast for study-sized corpora (thousands of chunks), rather than requiring a separate Qdrant/Chroma server.
- **Local hybrid embeddings** ensure zero-cost reproducibility without API keys, while dense neural embeddings (`GEMINI_API_KEY` / `OPENAI_API_KEY`) improve semantic paraphrase recall.

## Quick Start

```bash
cd rag-study-assistant
npm install
npm run dev
```

- App & API: `http://localhost:3001`
- Run tests: `npm test`
- Production build & serve: `npm run build && npm start`
