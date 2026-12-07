# Indus University RAG Chatbot — Backend

A specialized Retrieval-Augmented Generation (RAG) backend engine designed to provide accurate, verified, evidence-based answers strictly derived from the public HTML web pages of the official Indus University website.

---

## 1. Strict Scope & Core Principles

- **Official Website HTML Text Only**: The knowledge base is strictly limited to publicly accessible HTML pages on the official Indus University domain (`indus.edu.pk`).
- **Strictly Excluded**: PDFs, images, OCR, audio/video, student/faculty LMS data, and non-official external sources are excluded.
- **Evidence-Based Answers with Provenance**: Every response provides verified answers backed by relevant official Indus University source URLs.
- **Verification Guarantee**: If the official website does not contain sufficient facts to answer a query, the model explicitly refuses to speculate and states that the information could not be verified.
- **Free & Local First**: Prioritizes local, open-source, and free components (such as Ollama for LLM/embeddings and local vector storage) wherever practical.
- **Decoupled Architecture**: Standalone backend designed to be fully tested and validated before connecting to a Next.js frontend.

---

## 2. RAG Pipeline Architecture

```mermaid
flowchart TD
    A[Official Indus University HTML Pages] -->|Crawl restricted to HTML| B[Crawler Module]
    B -->|Raw HTML Documents| C[Extractor Module]
    C -->|Strip Nav/Footers/Tags| D[Clean Plain Text + Page URLs]
    D -->|Whitespace & Formatting Cleanup| E[Cleaner Module]
    E -->|Sliding Window / Semantic Slicing| F[Chunker Module]
    F -->|Chunks with Source URLs| G[Embeddings Module]
    G -->|Vectors + Metadata| H[(Local Vector Store)]

    I[User Query via Express API] --> J[RAG Retrieval Module]
    J -->|Query Vector| H
    H -->|Top-K Chunks + Similarity Scores| J
    J -->|Threshold Check Passed?| K{Sufficient Evidence?}
    K -->|Yes: Context Chunks + Source URLs| L[Answer Generation Module]
    K -->|No: Below Threshold| M["Could not be verified from official website"]
    L -->|Grounded Answer + Official Citations| N[JSON Response to Client]
    M --> N
```

---

## 3. Project Structure

```
indusWEBAgent/
├── .env.example              # Environment variables template (placeholders only)
├── .gitignore                # Ignores dependencies, env files, datasets, and logs
├── package.json              # Project metadata, ES modules, and npm scripts
├── README.md                 # Architecture documentation and system overview
├── data/                     # Local data directory (gitignored content)
│   ├── raw/                  # Storage for fetched raw HTML pages
│   ├── processed/            # Storage for extracted text and chunked artifacts
│   └── vectorstore/          # Local persistent vector database files
├── src/                      # Source code
│   ├── config/               # Configuration and environment loaders
│   │   └── index.js
│   ├── crawler/              # Web crawler restricted to official HTML pages
│   │   └── index.js
│   ├── extractor/            # HTML parsing and clean text extraction
│   │   └── index.js
│   ├── chunking/             # Text cleaning, normalization, and chunking
│   │   ├── cleaner.js
│   │   ├── chunker.js
│   │   └── index.js
│   ├── embeddings/           # Vector embeddings generation (local/free models)
│   │   └── index.js
│   ├── vectorstore/          # Vector storage, indexing, and similarity search
│   │   └── index.js
│   ├── retrieval/            # RAG retrieval orchestration and relevance thresholding
│   │   └── index.js
│   ├── generation/           # Prompt templates and evidence-grounded answer generation
│   │   ├── prompts.js
│   │   └── index.js
│   ├── routes/               # Express API endpoints
│   │   ├── chatRoutes.js
│   │   ├── healthRoutes.js
│   │   └── index.js
│   ├── middleware/           # Express middleware (error handling, cors)
│   │   └── errorHandler.js
│   ├── app.js                # Express app setup and middleware registration
│   └── server.js             # HTTP server entrypoint
└── tests/                    # Test suite
    ├── unit/                 # Unit tests for chunking, cleaner, embeddings, etc.
    │   ├── chunking.test.js
    │   └── retrieval.test.js
    └── integration/          # Integration tests for end-to-end API and RAG flow
        └── api.test.js
```

---

## 4. Module Responsibilities

| Module | Location | Purpose |
| :--- | :--- | :--- |
| **Configuration** | `src/config/` | Centralizes runtime settings, URLs, model names, and RAG thresholds. |
| **Crawler** | `src/crawler/` | Traverses official Indus University web pages; discards PDFs/media/external URLs. |
| **Extractor** | `src/extractor/` | Extracts core textual content from HTML while retaining title and URL metadata. |
| **Chunking** | `src/chunking/` | Cleans extracted text and partitions it into structured chunks with provenance tags. |
| **Embeddings** | `src/embeddings/` | Interfaces with local/free embedding services (e.g., Ollama `nomic-embed-text`). |
| **Vector Store** | `src/vectorstore/` | Persists embeddings and metadata; performs cosine similarity searches. |
| **Retrieval** | `src/retrieval/` | Evaluates query-chunk similarity, filters low-confidence matches, and prepares context. |
| **Generation** | `src/generation/` | Synthesizes evidence-grounded answers citing official URLs or returns unverified fallback. |
| **API Routes** | `src/routes/` | Exposes REST endpoints (`/api/health`, `/api/chat/query`) for frontend interaction. |
| **Testing** | `tests/` | Unit and integration test suites using Node.js native test runner. |

---

## 5. Getting Started (Setup Guide)

### Prerequisites
- Node.js (v18+ or v20+ recommended)
- (Optional, for local inference) [Ollama](https://ollama.com/) running locally with models like `llama3` and `nomic-embed-text`

### Environment Setup
1. Copy the environment template:
   ```bash
   cp .env.example .env
   ```
2. Adjust environment settings in `.env` as required (using placeholders or your local configuration).

### Development Scripts
- `npm start`: Starts the backend server in production mode.
- `npm run dev`: Starts the server with live-reloading via `nodemon`.
- `npm test`: Runs the test suite via Node.js native test runner.
- `npm run test:unit`: Runs unit test suites.
- `npm run test:integration`: Runs integration test suites.
