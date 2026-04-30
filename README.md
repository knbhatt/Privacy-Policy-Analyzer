# DP Assignment – Privacy Policy Analyzer

A tool that **extracts and analyzes privacy policies** and returns:

- a **plain‑English summary**
- a **risk level** (Low/Medium/High)
- a **risk score** (0–100) with reasons

It is built as:

- a **Next.js app** exposing an API endpoint (`/api/analyze`)
- a **Chrome Extension (Manifest V3)** that reads the current tab’s policy text and calls the API

## Where this analyzer is used

- **End users (browser extension)**: open a privacy policy page → click “Analyze” → get summary + risk.
- **Students / demos / research**: compare privacy policies across websites and observe patterns (tracking, sharing, retention, user rights).
- **Developers / product teams**: sanity‑check a policy draft by analyzing the policy page text/URL.

## Repository structure

- `privacy_policy_demo/privacy_policy_demo/privacy-policy-analyzer/`
  - `web/` – Next.js app + API (`/api/analyze`)
  - `extension/` – Chrome extension UI + settings

## How it works (end‑to‑end)

### 1) Input modes

The analyzer supports two modes:

- **Extension mode (recommended)**: the extension extracts visible text from the current tab and sends it as `policyText`. This **skips Selenium**.
- **URL mode**: the API receives a `pageUrl` only. The server uses **headless Chrome (Selenium)** to render and extract text.

### 2) Text extraction

- **Extension mode**: reads `innerText` from the most relevant container (`main`, `article`, etc.), then sends it to the API.
- **URL mode (server)**: Selenium loads the page, waits for it to finish loading, extracts rendered text; falls back to stripping HTML source if needed.

### 3) Chunking + retrieval (RAG)

Privacy policies are long. The API:

- splits policy text into overlapping chunks
- generates embeddings locally (no external embeddings API required)
- retrieves the most relevant chunks for a few privacy-focused queries (collection, sharing, retention, rights, sensitive categories)

### 4) LLM analysis (summary + risk)

The selected excerpts are sent to an LLM with strict instructions to output **only JSON** containing:

- bullets (up to 6)
- short summary (1–3 sentences)
- risk level + risk score + risk reasons

Supported backends:

- **Groq** (recommended) via an OpenAI‑compatible endpoint
- **Hugging Face** chat completion as fallback (with model/provider fallbacks)

## Tech stack

- **Frontend/API**: Next.js (Node.js runtime), TypeScript
- **Browser extension**: Chrome Extension (Manifest V3)
- **Extraction**: Selenium WebDriver + headless Chrome (server mode)
- **RAG**: LangChain (in‑memory vector store), recursive text splitter
- **Embeddings**: local transformer embeddings (`@xenova/transformers`)
- **LLM**: Groq or Hugging Face Inference

## Setup (local)

### Prerequisites

- Node.js (LTS)
- Google Chrome installed (needed for Selenium in URL mode)

### 1) Install dependencies

From:
`privacy_policy_demo/privacy_policy_demo/privacy-policy-analyzer/web/`

```bash
npm install
```

### 2) Configure environment variables

Create:
`privacy_policy_demo/privacy_policy_demo/privacy-policy-analyzer/web/.env.local`

Use **one** of the following:

- **Option A (recommended): Groq**

```env
GROQ_API_KEY=your_key_here
# Optional:
# GROQ_MODEL=llama-3.1-8b-instant
```

- **Option B: Hugging Face**

```env
HUGGINGFACE_API_KEY=hf_your_token_here
# Optional model override(s). You can provide a comma-separated list.
# PPA_HF_MODEL=Qwen/Qwen2.5-1.5B-Instruct,mistralai/Mistral-7B-Instruct-v0.2
# Optional provider pin (advanced). Use "auto" unless you know the model supports a specific provider.
# HF_INFERENCE_PROVIDER=auto
```

### 3) Run the web app + API

```bash
npm run dev
```

API endpoint:
- `POST http://localhost:3000/api/analyze`

## Chrome extension setup + usage

### Load the extension (unpacked)

1. Open Chrome → `chrome://extensions`
2. Enable **Developer mode**
3. Click **Load unpacked**
4. Select: `privacy_policy_demo/privacy_policy_demo/privacy-policy-analyzer/extension/`

### Point the extension to your API

In the extension’s Options/Settings page set:

- `http://localhost:3000` (local)
- or your deployed base URL

Then open a privacy policy page and click **Analyze**.

## API contract

### Request (JSON)

- `pageUrl` (required): URL of the page being analyzed
- `policyText` (optional): if provided, Selenium is skipped and this text is analyzed
- `pageTitle` (optional): page title (metadata)

### Response (JSON)

The response includes:

- `summary.short` and `summary.bullets`
- `risk.level`, `risk.score`, `risk.reasons`
- URL + extraction metadata (including analyzed text length)

## Challenges faced (and how we resolved them)

- **CORS / Chrome Private Network Access (PNA)**:
  - **Problem**: `chrome-extension://...` calling `http://localhost:3000` can fail preflight with “Failed to fetch”.
  - **Fix**: API adds CORS headers and `access-control-allow-private-network: true` on both preflight and response.

- **Long policies exceeding model context**:
  - **Problem**: full text is too large and noisy for an LLM.
  - **Fix**: chunking + embeddings + retrieval to send only the most relevant excerpts (RAG-style).

- **JavaScript-rendered pages (SPAs)**:
  - **Problem**: simple HTML fetch misses content.
  - **Fix**: Selenium reads **rendered** text (`innerText`) and falls back to stripped HTML source if needed.

- **Model/provider availability issues**:
  - **Problem**: some hosted models fail depending on enabled inference providers.
  - **Fix**: model fallback chain + clearer error hints; optional Groq path that avoids provider routing.

- **Windows `.env.local` encoding quirks**:
  - **Problem**: some editors save `.env.local` as UTF‑16, breaking naive parsing.
  - **Fix**: robust `.env.local` reading that detects UTF‑16/UTF‑8 BOM and parses keys reliably.

## Limitations

- **Not legal advice**: the output is informational and heuristic.
- **Extraction can fail** on pages requiring login, strong bot protection, or CAPTCHAs.
- **Selenium needs Chrome** installed and is heavier than pure serverless environments.

## Future improvements

- Auto-detect privacy policy links from a homepage.
- Add citations: link bullets/reasons to the exact excerpt chunk.
- Store analysis history and compare multiple sites.
- Multilingual support and readability scoring.

## Security notes (important)

- Do **not** commit API keys or `.env.local`.
- This repo’s `.gitignore` ignores `.env*`, `node_modules/`, `.next/`, and virtual environments by default.
