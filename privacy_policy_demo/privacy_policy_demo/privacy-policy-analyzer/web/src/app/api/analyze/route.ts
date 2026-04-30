import { z } from "zod";

import {
  analyzePrivacyPolicyFromExtracted,
  analyzePrivacyPolicyUrl
} from "@/lib/node-analyze";

export const runtime = "nodejs";
export const maxDuration = 180;

const BodySchema = z.object({
  pageUrl: z.string().url(),
  /** When set (e.g. browser extension), Selenium is skipped and this text is analyzed. */
  policyText: z.string().min(80).max(500_000).optional(),
  pageTitle: z.string().max(600).optional()
});

/**
 * Chrome Private Network Access: requests from non-local origins (including
 * chrome-extension://) to http://127.0.0.1 / http://localhost require this
 * on the preflight and response, or fetch() fails with "Failed to fetch".
 */
function corsHeaders(_req?: Request) {
  return {
    "access-control-allow-origin": "*",
    "access-control-allow-methods": "POST, OPTIONS",
    "access-control-allow-headers": "content-type",
    "access-control-allow-private-network": "true"
  };
}

export async function OPTIONS(req: Request) {
  return new Response(null, { status: 204, headers: corsHeaders(req) });
}

export async function POST(req: Request) {
  try {
    const json = await req.json();
    const body = BodySchema.parse(json);

    const result = body.policyText
      ? await analyzePrivacyPolicyFromExtracted({
          pageUrl: body.pageUrl,
          policyText: body.policyText,
          pageTitle: body.pageTitle,
          resolvedPolicyUrl: body.pageUrl
        })
      : await analyzePrivacyPolicyUrl(body.pageUrl);
    return Response.json(result, { status: 200, headers: corsHeaders(req) });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unknown error";
    return Response.json({ error: message }, { status: 400, headers: corsHeaders(req) });
  }
}
