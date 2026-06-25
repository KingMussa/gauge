// ╔═══════════════════════════════════════════════════════════════════════╗
// ║ web.ts — grounded web search via Gemini (google_search). Free key.    ║
// ║                                                                       ║
// ║ The general-web counterpart to grok.ts's live-X. Returns a grounded   ║
// ║ answer + real source links. No new API key — rides GEMINI_API_KEY.    ║
// ╚═══════════════════════════════════════════════════════════════════════╝

import { logCost } from "./cost.ts";

const GEMINI_KEY = Deno.env.get("GEMINI_API_KEY");
const MODEL = "gemini-2.5-flash";
const BASE = "https://generativelanguage.googleapis.com/v1beta/models";

export function webSearchConfigured(): boolean {
  return !!GEMINI_KEY;
}

interface GeminiResp {
  candidates?: Array<{
    content?: { parts?: Array<{ text?: string }> };
    groundingMetadata?: { groundingChunks?: Array<{ web?: { uri?: string; title?: string } }> };
  }>;
  usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
}

/** Grounded web search. Throws on hard failure (caller shows a fallback). */
export async function webSearch(query: string): Promise<string> {
  if (!GEMINI_KEY) throw new Error("GEMINI_API_KEY not set");

  const body = {
    contents: [{ parts: [{ text: query }] }],
    tools: [{ google_search: {} }],
    generationConfig: { temperature: 0.3, maxOutputTokens: 800 },
  };

  const RETRYABLE = new Set([429, 500, 503]);
  let lastErr = "unknown";
  for (let attempt = 0; attempt < 3; attempt++) {
    let res: Response;
    try {
      res = await fetch(`${BASE}/${MODEL}:generateContent?key=${GEMINI_KEY}`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
      });
    } catch (e) {
      lastErr = `network: ${e instanceof Error ? e.message : String(e)}`;
      await new Promise((r) => setTimeout(r, 600 * 2 ** attempt));
      continue;
    }
    if (RETRYABLE.has(res.status)) {
      lastErr = `HTTP ${res.status}`;
      await new Promise((r) => setTimeout(r, 600 * 2 ** attempt));
      continue;
    }
    if (!res.ok) throw new Error(`Web search ${res.status}: ${(await res.text()).slice(0, 200)}`);

    const data = await res.json() as GeminiResp;
    logCost("gemini-2.5-flash", data.usageMetadata?.promptTokenCount ?? 0, data.usageMetadata?.candidatesTokenCount ?? 0, "webSearch")
      .catch(() => {});

    const cand = data.candidates?.[0];
    const text = (cand?.content?.parts ?? []).map((p) => p.text ?? "").join("").trim();
    if (!text) throw new Error("Web search returned no text");

    const sources = (cand?.groundingMetadata?.groundingChunks ?? [])
      .map((c) => c.web?.uri).filter((u): u is string => !!u).slice(0, 4);

    return sources.length ? `${text}\n\nSources:\n${sources.map((s) => `• ${s}`).join("\n")}` : text;
  }
  throw new Error(`Web search unavailable after 3 attempts — ${lastErr}`);
}
