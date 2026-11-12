
# minimi — Temporal Web Research Agent

A chat agent with a single tool (`web_search`), built with a 3-layer local episodic memory pre-processor (`chrono-node` temporal parsing, SQLite FTS5 BM25 keyword search, and local quantized IBM Granite-R2 ONNX 384-d embeddings), parallel fan-out web search, and an inline cognitive memory gate with semantic deduplication.

For the full one-page architectural breakdown, trade-off analysis, and system diagram, see **[`DESIGN.md`](./DESIGN.md)**.

---

## Quick Start

### 1. Install Dependencies

```bash
npm install
```

### 2. Configure Environment Variables

Copy `.env.example` to `.env.local`:

```bash
cp .env.example .env.local
```

Add your NVIDIA NIM API key(s) in `.env.local`:

```env
# Comma-separated keys supported for automatic round-robin rotation + 38 RPM rate-limiting
NVIDIA_API_KEYS="nvapi-your-key-here"
NVIDIA_BASE_URL="https://integrate.api.nvidia.com/v1"
NVIDIA_MODEL="stepfun-ai/step-5-preview"

# Optional: If omitted, the agent automatically uses its zero-key DuckDuckGo +
# Mozilla Readability + Turndown Markdown extraction pipeline.
TAVILY_API_KEY=""
```

### 3. Run the Development Server

```bash
npm run dev
```

Open **`http://localhost:3000`** in your browser.

> **First-Run Note:** On the very first request, `@huggingface/transformers` automatically downloads and caches the quantized `q8` **IBM Granite Embedding R2 (ONNX)** model into `./.models/` (~45 MB) and seeds `./data/agent.db` with the evaluation dataset's historical baselines (Monday's 5 CRM shortlist, 3 November Q&A, and Last Tuesday's Postgres hosting pricing). Subsequent startups and queries execute locally in ~12–15ms.

---

## Key Architectural Highlights

- **Single-Tool Compliance (`web_search` Only)**: Episodic memory is resolved deterministically *before* the tool loop and curated via an inline `<memory_gate>` block at the end of the final response—consuming **0 extra LLM API calls**.
- **3-Layer Hybrid Episodic Recall (`src/lib/memory.ts`)**:
  1. **Temporal Layer**: `chrono-node` resolves relative and absolute date expressions (*"On Monday"*, *"3 November"*, *"Last Tuesday"*) against the active reference clock.
  2. **Lexical Layer**: SQLite FTS5 virtual table for sub-millisecond BM25 keyword matching.
  3. **Semantic Layer**: Local CPU inference using `onnx-community/granite-embedding-small-english-r2-ONNX` (384-dim cosine similarity).
- **Semantic Upsert Deduplication (`consolidateOrSaveTurn`)**: Prevents memory bloat from repeated or paraphrased prompts (`cosine + token overlap >= 0.82`) by consolidating existing User + Assistant pairs in-place while protecting historical baseline seeds.
- **Parallel Fan-Out Web Search (`src/lib/search-tool.ts`)**: Executes up to 5 concurrent sub-queries in a single tool call via `Promise.all()`, backed by Tier 1 (`Tavily API`) and Tier 2 (`Zero-Key DuckDuckGo + Linkedom + Mozilla Readability + Turndown`).
- **38-RPM Sliding-Window Rate Limiter (`src/lib/nim-client.ts`)**: Protects against NVIDIA NIM `HTTP 429` errors using per-key sliding-window timestamp buckets and automatic key rotation.
- **Interactive Episodic Memory Ledger & Date Simulator**: Inspect, edit, backdate, or re-seed SQLite records directly from the header bar (`MEMORY` and `DATE` controls) with linked User-to-Assistant hover highlighting.

---

## Project Structure

```text
minimi-agent/
├── .env.example                           # Environment variable template
├── DESIGN.md                              # One-page architecture & trade-off analysis
├── README.md                              # Setup & overview documentation
├── src/
│   ├── lib/
│   │   ├── nim-client.ts                  # Multi-key rotator + 38 RPM sliding-window limiter
│   │   ├── embedder.ts                    # Local quantized IBM Granite-R2 ONNX embedder
│   │   ├── memory.ts                      # 3-layer hybrid retrieval + semantic upsert consolidation
│   │   ├── search-tool.ts                 # Parallel fan-out web_search (Tavily + Zero-Key fallback)
│   │   └── seed-history.ts                # Pre-seeds Monday CRM, Nov 3, and Tuesday Postgres turns
│   ├── components/
│   │   ├── ai-elements/                   # ChainOfThought, scrollable Reasoning, Portal Citations, PromptInput
│   │   └── ui/                            # View-Transition Theme Toggler, TextShimmer, Collapsible primitives
│   └── app/
│       ├── api/chat/route.ts              # Streaming tool-calling loop & inline <memory_gate> parser
│       ├── api/memory/route.ts            # CRUD endpoints for the Episodic Memory Ledger modal
│       └── page.tsx                       # Editorial chat interface, custom popovers & intro sequence
```
