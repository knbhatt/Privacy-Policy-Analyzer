import { Embeddings } from "@langchain/core/embeddings";
import { pipeline } from "@xenova/transformers";

/** Narrow callable for sentence-transformers-style feature extraction (ONNX). */
type MiniLmFeatureExtractor = (
  text: string,
  options?: { pooling?: string; normalize?: boolean }
) => Promise<{ data: Float32Array }>;

let sharedPipe: MiniLmFeatureExtractor | null = null;

async function getFeatureExtractor(): Promise<MiniLmFeatureExtractor> {
  if (!sharedPipe) {
    const raw = await pipeline("feature-extraction", "Xenova/all-MiniLM-L6-v2");
    sharedPipe = raw as unknown as MiniLmFeatureExtractor;
  }
  return sharedPipe;
}

/**
 * LangChain embeddings backed by Transformers.js (@xenova/transformers) in Node.
 * Runs a local ONNX MiniLM model (no API key for retrieval embeddings).
 */
export class XenovaTransformersEmbeddings extends Embeddings {
  constructor() {
    super({});
  }

  async embedQuery(document: string): Promise<number[]> {
    const pipe = await getFeatureExtractor();
    const out = await pipe(document, { pooling: "mean", normalize: true });
    return Array.from(out.data);
  }

  async embedDocuments(documents: string[]): Promise<number[][]> {
    const vectors: number[][] = [];
    for (const doc of documents) {
      vectors.push(await this.embedQuery(doc));
    }
    return vectors;
  }
}
