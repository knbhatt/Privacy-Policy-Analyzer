import {
  InferenceClient,
  InferenceClientHubApiError,
  InferenceClientInputError,
  InferenceClientProviderApiError,
  type InferenceProviderOrPolicy
} from "@huggingface/inference";
import { loadEnvConfig } from "@next/env";
import { MemoryVectorStore } from "@langchain/classic/vectorstores/memory";
import { Document } from "@langchain/core/documents";
import { RecursiveCharacterTextSplitter } from "@langchain/textsplitters";
import { existsSync, readFileSync } from "fs";
import path from "path";
import { fileURLToPath } from "url";

import type { AnalyzeResult, RiskLevel } from "./analyze";
import { extractPageTextWithSelenium } from "./selenium-extract";
import { XenovaTransformersEmbeddings } from "./xenova-embeddings";

/** Next monorepo: cwd / inferred root can be wrong; always merge `web/.env.local` into `process.env`. */
const WEB_APP_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  ".."
);
loadEnvConfig(WEB_APP_ROOT, process.env.NODE_ENV !== "production", undefined, true);
loadEnvConfig(process.cwd(), process.env.NODE_ENV !== "production", undefined, true);

/**
 * Bundled code lives under `.next/` so `import.meta.url` + `../..` is NOT always `web/`.
 * Scan several paths for `.env.local` and parse GROQ_API_KEY (Next may also strip env from the bundle).
 */
let groqFileScanDone = false;
let groqFileResult: string | undefined;

/** Notepad / some Windows editors save UTF-16 LE; utf8 read breaks KEY=value parsing. */
function readEnvFileAsString(filePath: string): string {
  const buf = readFileSync(filePath);
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) {
    return buf.subarray(2).toString("utf16le");
  }
  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
    return buf.subarray(3).toString("utf8");
  }
  return buf.toString("utf8");
}

function parseGroqKeyFromEnvText(text: string): string | undefined {
  const normalized = text.replace(/^\uFEFF/, "").replace(/\u0000/g, "");
  const lineMatch = normalized.match(
    /(?:^|[\r\n])\s*GROQ_API_KEY\s*=\s*([^\r\n#]+?)(?:\s+#|\s*[\r\n]|$)/i
  );
  if (lineMatch) {
    let v = lineMatch[1].trim();
    if (
      (v.startsWith('"') && v.endsWith('"')) ||
      (v.startsWith("'") && v.endsWith("'"))
    ) {
      v = v.slice(1, -1).trim();
    }
    if (v) return v;
  }
  for (const line of normalized.split(/\r?\n/)) {
    const trimmedLine = line.trim();
    if (!trimmedLine || trimmedLine.startsWith("#")) continue;
    const eq = trimmedLine.indexOf("=");
    if (eq < 1) continue;
    const key = trimmedLine
      .slice(0, eq)
      .trim()
      .replace(/^\uFEFF/, "")
      .replace(/\u200b/g, "");
    if (key !== "GROQ_API_KEY") continue;
    let val = trimmedLine.slice(eq + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    const v = val.trim();
    return v || undefined;
  }
  return undefined;
}

function readGroqKeyFromEnvLocalFile(): string | undefined {
  if (groqFileScanDone) return groqFileResult;
  groqFileScanDone = true;
  groqFileResult = undefined;

  const candidates = [
    path.resolve(process.cwd(), ".env.local"),
    path.resolve(WEB_APP_ROOT, ".env.local"),
    path.resolve(process.cwd(), "web", ".env.local")
  ];
  const tried = new Set<string>();

  for (const envPath of candidates) {
    const norm = path.normalize(envPath);
    if (tried.has(norm)) continue;
    tried.add(norm);
    try {
      if (!existsSync(norm)) continue;
      const text = readEnvFileAsString(norm);
      const v = parseGroqKeyFromEnvText(text);
      if (v) {
        groqFileResult = v;
        if (process.env.NODE_ENV === "development") {
          console.info("[privacy-analyzer] Loaded GROQ_API_KEY from file:", norm);
        }
        return v;
      }
    } catch {
      /* try next path */
    }
  }

  if (process.env.NODE_ENV === "development") {
    console.warn(
      "[privacy-analyzer] No GROQ_API_KEY in .env.local (checked:",
      [...tried].join(", "),
      ") — using Hugging Face for LLM if configured."
    );
  }
  return undefined;
}

/**
 * Tried in order (after any env-specified ids). Any one may work depending on
 * which inference providers you enabled at huggingface.co/settings/inference-providers
 */
const DEFAULT_MODEL_FALLBACK_CHAIN = [
  "Qwen/Qwen2.5-1.5B-Instruct",
  "Qwen/Qwen2.5-0.5B-Instruct",
  "google/gemma-2-2b-it",
  "HuggingFaceTB/SmolLM2-1.7B-Instruct",
  "mistralai/Mistral-7B-Instruct-v0.2"
] as const;

function uniquePush(list: string[], id: string) {
  const t = id.trim();
  if (t && !list.includes(t)) list.push(t);
}

/**
 * `PPA_HF_MODEL` can be comma-separated to try multiple ids first.
 * `HF_LLM_REPO` is merged next (often set globally on Windows).
 * Then the built-in chain fills in. Duplicates are skipped.
 */
function resolveChatModelCandidates(): string[] {
  const out: string[] = [];
  const ppa = process.env.PPA_HF_MODEL?.trim();
  if (ppa) {
    if (ppa.includes(",")) {
      for (const part of ppa.split(",")) uniquePush(out, part);
    } else {
      uniquePush(out, ppa);
    }
  }
  const legacy = process.env.HF_LLM_REPO?.trim();
  if (legacy) uniquePush(out, legacy);
  for (const m of DEFAULT_MODEL_FALLBACK_CHAIN) uniquePush(out, m);
  return out.length > 0 ? out : [...DEFAULT_MODEL_FALLBACK_CHAIN];
}

const RETRIEVAL_QUERIES = [
  "What personal information is collected from users?",
  "Third parties partners sharing selling advertising tracking cookies",
  "Data retention how long data is stored security encryption",
  "User rights access delete opt out minors children location biometric health"
];

const LLM_SYSTEM_PROMPT =
  "You are an expert privacy-policy analyst. Follow the user instructions exactly. Output only the requested JSON object, no markdown.";

function hfApiKey(): string {
  const k =
    process.env.HF_TOKEN?.trim() ||
    process.env.HUGGINGFACEHUB_API_KEY?.trim() ||
    process.env.HUGGINGFACE_API_KEY?.trim();
  if (!k) {
    throw new Error(
      "Set GROQ_API_KEY (recommended — free at https://console.groq.com/keys ) for chat, " +
        "or set HUGGINGFACE_API_KEY / HF_TOKEN and enable inference providers at https://huggingface.co/settings/inference-providers"
    );
  }
  return k;
}

function groqApiKey(): string | undefined {
  // Bracket access avoids Next bundler replacing unknown env vars with `undefined` at compile time.
  const fromProcess =
    process.env["GROQ_API_KEY"]?.trim() || process.env.GROQ_API_KEY?.trim();
  const fromFile = readGroqKeyFromEnvLocalFile();
  const k = fromProcess || fromFile;
  if (fromFile && !fromProcess) {
    process.env["GROQ_API_KEY"] = fromFile;
  }
  return k || undefined;
}

/**
 * Groq OpenAI-compatible API — works without Hugging Face Inference Providers.
 * @see https://console.groq.com/docs/quickstart
 */
async function runPrivacyLlmGroq(apiKey: string, userPrompt: string): Promise<string> {
  const model =
    process.env.GROQ_MODEL?.trim() || "llama-3.1-8b-instant";
  const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      model,
      messages: [
        { role: "system", content: LLM_SYSTEM_PROMPT },
        { role: "user", content: userPrompt }
      ],
      temperature: 0.55,
      max_tokens: 768
    })
  });

  const text = await res.text();
  if (!res.ok) {
    throw new Error(
      `Groq API error HTTP ${res.status}: ${text.slice(0, 600)}`
    );
  }

  let data: unknown;
  try {
    data = JSON.parse(text) as {
      choices?: Array<{ message?: { content?: string | null } }>;
    };
  } catch {
    throw new Error("Groq returned non-JSON response.");
  }

  const d = data as {
    choices?: Array<{ message?: { content?: string | null } }>;
    error?: { message?: string };
  };
  if (d.error?.message) {
    throw new Error(`Groq: ${d.error.message}`);
  }

  const raw = String(d.choices?.[0]?.message?.content ?? "").trim();
  if (!raw) {
    throw new Error("Groq chat completion returned empty content.");
  }
  return raw;
}

function inferenceFollowUpHint(detail: string): string {
  try {
    const o = JSON.parse(detail) as {
      error?: { code?: string; message?: string };
    };
    const code = o?.error?.code;
    const msg = o?.error?.message ?? "";
    if (
      code === "model_not_supported" ||
      /not supported by any provider you have enabled/i.test(msg)
    ) {
      return (
        `Easiest fix: add GROQ_API_KEY to .env.local from https://console.groq.com/keys (free). This app uses Groq for the LLM when that key is set and skips Hugging Face Inference. ` +
        `Alternatively enable providers at https://huggingface.co/settings/inference-providers`
      );
    }
  } catch {
    /* detail not JSON */
  }
  return (
    `Confirm your token can use the Inference API. Do not set HF_INFERENCE_PROVIDER=hf-inference unless the model lists that provider on the Hub. ` +
        `See https://huggingface.co/settings/inference-providers`
  );
}

function formatHfInferenceError(err: unknown): string {
  if (err instanceof InferenceClientInputError) {
    const m = err.message;
    if (/find inference provider information/i.test(m)) {
      return (
        `${m} ` +
        `Fix: Remove HF_INFERENCE_PROVIDER from .env.local (or set it to auto) so chat uses Hub auto-routing. ` +
        `Pinning hf-inference only works for models that list that provider on the Hub.`
      );
    }
    return m;
  }
  if (
    err instanceof InferenceClientProviderApiError ||
    err instanceof InferenceClientHubApiError
  ) {
    const status = err.httpResponse?.status;
    const body = err.httpResponse?.body;
    const detail =
      body === undefined || body === null
        ? ""
        : typeof body === "string"
          ? body
          : JSON.stringify(body);
    const parts = [err.message];
    if (status != null) parts.push(`HTTP status: ${status}.`);
    if (detail) parts.push(`Provider response: ${detail.slice(0, 1800)}`);
    parts.push(inferenceFollowUpHint(detail || "{}"));
    return parts.join(" ");
  }
  if (err instanceof Error) return err.message;
  return String(err);
}

function messageContentToString(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((chunk) => {
      if (typeof chunk === "object" && chunk !== null && "text" in chunk) {
        return String((chunk as { text?: string }).text ?? "");
      }
      return "";
    })
    .join("");
}

function httpErrorBodyString(err: unknown): string {
  if (
    err instanceof InferenceClientProviderApiError ||
    err instanceof InferenceClientHubApiError
  ) {
    const b = err.httpResponse?.body;
    return typeof b === "string" ? b : JSON.stringify(b ?? {});
  }
  return "";
}

function isModelNotSupportedError(err: unknown): boolean {
  if (!(err instanceof InferenceClientProviderApiError)) return false;
  if (err.httpResponse?.status !== 400) return false;
  const s = httpErrorBodyString(err);
  return (
    /model_not_supported/i.test(s) ||
    /not supported by any provider you have enabled/i.test(s)
  );
}

async function runPrivacyLlmChatOnce(
  apiKey: string,
  model: string,
  userPrompt: string
): Promise<string> {
  const client = new InferenceClient(apiKey);
  const providerEnv = process.env.HF_INFERENCE_PROVIDER?.trim();
  const useProvider =
    providerEnv &&
    !/^auto$/i.test(providerEnv) &&
    providerEnv !== "";
  const provider = useProvider
    ? (providerEnv as InferenceProviderOrPolicy)
    : undefined;

  const out = await client.chatCompletion({
    model,
    ...(provider ? { provider } : {}),
    messages: [
      {
        role: "system",
        content: LLM_SYSTEM_PROMPT
      },
      { role: "user", content: userPrompt }
    ],
    max_tokens: 768,
    temperature: 0.55
  });
  const raw = messageContentToString(out.choices[0]?.message?.content).trim();
  if (!raw) {
    throw new Error("Hugging Face chat completion returned empty content.");
  }
  return raw;
}

async function runPrivacyLlmChatWithFallback(
  apiKey: string,
  models: string[],
  userPrompt: string
): Promise<string> {
  let lastErr: unknown;
  for (let i = 0; i < models.length; i++) {
    const model = models[i];
    try {
      if (process.env.NODE_ENV === "development") {
        console.info(
          `[privacy-analyzer] HF chat model try ${i + 1}/${models.length}:`,
          model
        );
      }
      return await runPrivacyLlmChatOnce(apiKey, model, userPrompt);
    } catch (e) {
      lastErr = e;
      const canRetry =
        isModelNotSupportedError(e) && i < models.length - 1;
      if (canRetry) continue;
      throw new Error(formatHfInferenceError(e));
    }
  }
  throw new Error(formatHfInferenceError(lastErr));
}

function firstBalancedJsonObject(text: string): Record<string, unknown> {
  const start = text.indexOf("{");
  if (start < 0) throw new Error("No JSON object in model output");
  let depth = 0;
  let end = -1;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (c === "{") depth++;
    else if (c === "}") {
      depth--;
      if (depth === 0) {
        end = i + 1;
        break;
      }
    }
  }
  if (end < 0) throw new Error("Unbalanced JSON in model output");
  return JSON.parse(text.slice(start, end)) as Record<string, unknown>;
}

function normalizeParsed(
  parsed: Record<string, unknown>,
  raw: string
): { summary: AnalyzeResult["summary"]; risk: AnalyzeResult["risk"] } {
  let riskLevel = String(parsed.risk_level ?? "medium").toLowerCase() as RiskLevel;
  if (riskLevel !== "low" && riskLevel !== "medium" && riskLevel !== "high") {
    riskLevel = "medium";
  }
  let score = Number(parsed.risk_score);
  if (!Number.isFinite(score)) score = 50;
  score = Math.max(0, Math.min(100, Math.round(score)));

  const bullets = Array.isArray(parsed.bullets)
    ? (parsed.bullets as unknown[]).map((x) => String(x)).filter(Boolean).slice(0, 6)
    : [raw.slice(0, 220) + (raw.length > 220 ? "…" : "")];

  const short = String(parsed.short_summary ?? "").trim() || bullets.join(" ");

  const reasons = Array.isArray(parsed.risk_reasons)
    ? (parsed.risk_reasons as unknown[]).map((x) => String(x)).filter(Boolean).slice(0, 6)
    : ["No structured reasons returned."];

  return {
    summary: { bullets, short },
    risk: { level: riskLevel, score, reasons }
  };
}

export type AnalyzeFromExtractedInput = {
  /** Original URL the user submitted or the tab URL (for attribution). */
  pageUrl: string;
  /** Full policy page text (e.g. from a browser extension content script). */
  policyText: string;
  pageTitle?: string;
  /** Canonical or final URL if different from pageUrl. */
  resolvedPolicyUrl?: string;
};

/**
 * Run embeddings + RAG + LLM on text already extracted (e.g. extension `innerText`).
 * Skips Selenium.
 */
export async function analyzePrivacyPolicyFromExtracted(
  input: AnalyzeFromExtractedInput
): Promise<AnalyzeResult> {
  const text = input.policyText.trim();
  if (text.length < 80) {
    throw new Error(
      "Policy text is very short; open the full policy page or try the web app URL mode."
    );
  }

  const resolvedUrl =
    (input.resolvedPolicyUrl?.trim() || input.pageUrl.trim()) || input.pageUrl;
  const title = input.pageTitle?.trim() || undefined;
  const pageUrl = input.pageUrl.trim();

  return runAnalyzePipeline(pageUrl, resolvedUrl, title, text);
}

async function runAnalyzePipeline(
  pageUrl: string,
  resolvedUrl: string,
  title: string | undefined,
  text: string
): Promise<AnalyzeResult> {
  const splitter = new RecursiveCharacterTextSplitter({
    chunkSize: 1000,
    chunkOverlap: 120,
    separators: ["\n\n", "\n", ". ", " ", ""]
  });
  const chunkStrings = await splitter.splitText(text);
  const docs = chunkStrings.map((c) => new Document({ pageContent: c }));

  const embeddings = new XenovaTransformersEmbeddings();
  const store = await MemoryVectorStore.fromDocuments(docs, embeddings);
  const retriever = store.asRetriever({ k: 5 });

  const seen = new Set<string>();
  const bodyChunks: string[] = [];
  for (const q of RETRIEVAL_QUERIES) {
    const batch = await retriever.invoke(q);
    for (const d of batch) {
      const key = d.pageContent.slice(0, 240).trim();
      if (key && !seen.has(key)) {
        seen.add(key);
        bodyChunks.push(d.pageContent.trim());
      }
    }
  }

  let context = bodyChunks.join("\n\n---\n\n");
  if (context.length < 80) {
    context = chunkStrings.slice(0, 8).join("\n\n---\n\n");
  }
  if (context.length > 12000) {
    context = context.slice(0, 12000);
  }

  const userPrompt = `Using ONLY the excerpts below, produce a concise analysis for a non-lawyer.

Excerpts from the policy:
${context}

Output a single JSON object (no markdown fences, no commentary) with this exact shape:
{
  "bullets": ["up to 6 short bullet points in plain English"],
  "short_summary": "1-3 sentences summarizing the main privacy practices",
  "risk_level": "low" OR "medium" OR "high",
  "risk_score": <integer 0-100, higher means more privacy risk to the user>,
  "risk_reasons": ["up to 6 brief reasons for the risk score"]
}

Rules:
- risk_level must be exactly one of: low, medium, high.
- Before writing JSON, compute risk_score as the sum of these five integer bands (they must add up to risk_score, 0–100 total):
  (1) Collection breadth & types of personal data: 0–25
  (2) Sharing, sale, advertising, analytics & third parties: 0–25
  (3) Sensitive categories (e.g. health, biometrics, children, precise location) if mentioned: 0–20 (0 if clearly not collected)
  (4) Retention, security, breaches, automated decision-making: 0–15
  (5) User control & rights (access, deletion, opt-out, portability): 0–15 (higher score = weaker control or more restrictions)
- Align risk_level with risk_score: low for roughly 0–39, medium for 40–69, high for 70–100 (adjust if excerpts strongly suggest otherwise).
- Each bullet and each risk_reason must reflect something specific from the excerpts (data types, parties, purposes, or rights)—avoid generic filler sentences that could apply to any company.
- If excerpts are incomplete, say so in risk_reasons but still score from what is visible.`;

  const gKey = groqApiKey();
  let raw: string;

  if (gKey) {
    if (process.env.NODE_ENV === "development") {
      console.info(
        "[privacy-analyzer] LLM: Groq",
        process.env.GROQ_MODEL?.trim() || "llama-3.1-8b-instant"
      );
    }
    raw = await runPrivacyLlmGroq(gKey, userPrompt);
  } else {
    try {
      const apiKey = hfApiKey();
      const modelCandidates = resolveChatModelCandidates();
      raw = await runPrivacyLlmChatWithFallback(
        apiKey,
        modelCandidates,
        userPrompt
      );
    } catch (hfErr) {
      const gFallback = groqApiKey();
      if (gFallback) {
        console.warn(
          "[privacy-analyzer] Hugging Face LLM failed; using Groq instead."
        );
        raw = await runPrivacyLlmGroq(gFallback, userPrompt);
      } else {
        throw hfErr;
      }
    }
  }

  let parsed: Record<string, unknown>;
  try {
    let cleaned = raw;
    for (const prefix of ["```json", "```JSON", "```"]) {
      if (cleaned.startsWith(prefix)) cleaned = cleaned.slice(prefix.length).trimStart();
    }
    if (cleaned.endsWith("```")) cleaned = cleaned.slice(0, -3).trimEnd();
    parsed = firstBalancedJsonObject(cleaned);
  } catch {
    parsed = {
      bullets: [raw.slice(0, 280) + (raw.length > 280 ? "…" : "")],
      short_summary: "The model returned text that could not be parsed as JSON.",
      risk_level: "medium",
      risk_score: 50,
      risk_reasons: ["LLM output was not valid JSON."]
    };
  }

  const { summary, risk } = normalizeParsed(parsed, raw);
  const fetchedAtIso = new Date().toISOString();

  return {
    input: {
      pageUrl,
      resolvedPolicyUrl: resolvedUrl,
      fetchedAtIso
    },
    policy: {
      title: title ?? "Privacy Policy",
      textCharCount: text.length
    },
    summary,
    risk
  };
}

export async function analyzePrivacyPolicyUrl(pageUrl: string): Promise<AnalyzeResult> {
  const { text, resolvedUrl, title } = await extractPageTextWithSelenium(pageUrl);
  if (text.length < 80) {
    throw new Error(
      "Extracted text is very short; the page may require login, block automation, or show a CAPTCHA."
    );
  }
  return runAnalyzePipeline(pageUrl, resolvedUrl, title, text);
}
