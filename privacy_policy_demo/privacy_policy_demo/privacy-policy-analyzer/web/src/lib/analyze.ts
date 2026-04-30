/**
 * Shared response types for /api/analyze.
 * The pipeline runs in Node (see node-analyze.ts): Selenium extraction,
 * Transformers.js embeddings + LangChain MemoryVectorStore retrieval,
 * Hugging Face Inference API for summarization and risk scoring.
 */

export type RiskLevel = "low" | "medium" | "high";

export type AnalyzeResult = {
  input: {
    pageUrl: string;
    resolvedPolicyUrl: string;
    fetchedAtIso: string;
  };
  policy: {
    title?: string;
    textCharCount: number;
  };
  summary: {
    bullets: string[];
    short: string;
  };
  risk: {
    level: RiskLevel;
    score: number;
    reasons: string[];
  };
};
