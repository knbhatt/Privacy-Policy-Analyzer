import type { NextConfig } from "next";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const nextConfig: NextConfig = {
  reactStrictMode: true,
  /** Monorepo: parent folder has another package-lock.json; keep tracing rooted on this app. */
  outputFileTracingRoot: __dirname,
  serverExternalPackages: ["@xenova/transformers", "onnxruntime-node", "selenium-webdriver"]
};

export default nextConfig;

