# RAG Study Studio — Grounded Q&A with Key Data & Citations

A grounded Retrieval-Augmented Generation (RAG) study assistant that lets users upload PDFs, Markdown, or text notes, automatically extracts **important Key Data on upload** (with an **ON/OFF toggle**), and answers questions backed by **page-level source citations**, an **accuracy verification score**, and an explicit **"I don't know" threshold guardrail**.

## Architecture

```mermaid
flowchart LR
    A["PDF / MD / TXT Upload"] --> B["Page-by-Page Extractor (pdfjs-dist)"]
    B --> C["Overlapping Chunker (650 chars / 120 overlap)"]
    B --> K{"Auto Key Data ON?"}
    K -- Yes --> KD["Extract Summary, Takeaways, Metrics, Terms & Questions"]
    K -- No --> S["Skip (can extract on demand later)"]
    C --> D["Hybrid Embeddings (Local TF-IDF+Ngram or Gemini/OpenAI)"]
    D --> E["SQLite Vector & Insights Store (node:sqlite)"]
    Q["User Question"] --> D
    E --> F["Top-K Hybrid Retrieval"]
    F --> G{"Top Score >= Threshold?"}
    G -- No --> H["Decline: 'I don't know based on your sources'"]
    G -- Yes --> I["Grounded Synthesis + Inline [1] Citations"]
    I --> J["Accuracy Ring + Highlighted Page Reader"]
```

## Key Features

- **Auto Key Data on Upload (ON / OFF Toggle)**:
  - Toggleable directly from the Upload panel or Top Bar (`ON` by default, persisted in `localStorage`).
  - Automatically extracts **Executive Summary**, **Topics**, **Important Key Takeaways (with page jump links)**, **Metrics / Formulas / Numbers**, **Key Terms**, and **1-Click Study Questions**, plus **Export to Markdown (`.md`)**.
  - When toggled `OFF`, uploads skip extraction for speed — and you can still trigger **Extract Key Data Now** on demand for any indexed document.
- **Interactive 3-Pane Source & Page Reader**: Click any `[1]` citation or Key Data page badge (`p. X`) to open that exact page highlighted in context, with full in-document search.
- **Anti-Hallucination Guardrail & Accuracy Score**: Threshold presets (`Relaxed`, `Balanced`, `Strict`) + slider; questions below the threshold return `"I don't know"` instead of guessing.
- **Hybrid Provider Support**: Works **100% offline out of the box** and upgrades to **Google Gemini** or **OpenAI** when `GEMINI_API_KEY` or `OPENAI_API_KEY` is set in `.env`.

## Quick Start

```bash
cd rag-study-assistant
npm install
npm run build
npm start
```

- App & API: `http://localhost:3001`
- Run tests: `npm test`
- Development mode: `npm run dev`
