// ╔═══════════════════════════════════════════════════════════════════════╗
// ║ embeddings.ts — Gemini text-embedding-004 (768d). The brain's senses.  ║
// ║                                                                       ║
// ║ Turns text into a 768-dim vector so Alfred can recall by MEANING      ║
// ║ (pgvector cosine search), not just keywords. Free on the Gemini key.  ║
// ╚═══════════════════════════════════════════════════════════════════════╝

const GEMINI_KEY = Deno.env.get("GEMINI_API_KEY");
const MODEL = "gemini-embedding-001";         // 768-dim via outputDimensionality (MRL)
const BASE = "https://generativelanguage.googleapis.com/v1beta/models";
const MAX_CHARS = 8000;                        // keep input under the token cap

export const EMBED_DIM = 768;

// MRL-truncated embeddings (<3072d) aren't unit-norm by default; normalize so
// magnitudes are consistent. Cosine distance is scale-invariant, but this keeps
// the vectors clean and future-proofs any switch to inner-product indexing.
function normalize(vec: number[]): number[] {
  let sum = 0;
  for (const x of vec) sum += x * x;
  const mag = Math.sqrt(sum);
  return mag > 0 ? vec.map((x) => x / mag) : vec;
}

/** True when embeddings can run (Gemini key present). */
export function embeddingsConfigured(): boolean {
  return !!GEMINI_KEY;
}

/** pgvector text literal: [0.1,0.2,...] — pass to a vector-typed cast in SQL. */
export function toVectorLiteral(vec: number[]): string {
  return `[${vec.join(",")}]`;
}

async function postJSON(url: string, body: unknown): Promise<Response> {
  const RETRYABLE = new Set([429, 500, 503]);
  let lastErr = "unknown";
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (RETRYABLE.has(res.status)) {
        lastErr = `HTTP ${res.status}`;
        await new Promise((r) => setTimeout(r, 600 * 2 ** attempt));
        continue;
      }
      return res;
    } catch (e) {
      lastErr = e instanceof Error ? e.message : String(e);
      await new Promise((r) => setTimeout(r, 600 * 2 ** attempt));
    }
  }
  throw new Error(`Gemini embed unreachable after 3 attempts — ${lastErr}`);
}

/** Embed a single string → 768-dim vector. Throws on hard failure. */
export async function embed(text: string): Promise<number[]> {
  if (!GEMINI_KEY) throw new Error("GEMINI_API_KEY not set");
  const clean = text.trim().slice(0, MAX_CHARS);
  if (!clean) throw new Error("empty text");

  const res = await postJSON(`${BASE}/${MODEL}:embedContent?key=${GEMINI_KEY}`, {
    model: `models/${MODEL}`,
    content: { parts: [{ text: clean }] },
    outputDimensionality: EMBED_DIM,
  });
  if (!res.ok) throw new Error(`embed ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const data = await res.json() as { embedding?: { values?: number[] } };
  const vec = data.embedding?.values;
  if (!Array.isArray(vec) || vec.length !== EMBED_DIM) {
    throw new Error(`embed: bad vector (len ${vec?.length ?? "none"})`);
  }
  return normalize(vec);
}

/** Embed many strings in one call (backfill). Returns vectors in input order. */
export async function embedMany(texts: string[]): Promise<number[][]> {
  if (!GEMINI_KEY) throw new Error("GEMINI_API_KEY not set");
  if (!texts.length) return [];
  const res = await postJSON(`${BASE}/${MODEL}:batchEmbedContents?key=${GEMINI_KEY}`, {
    requests: texts.map((t) => ({
      model: `models/${MODEL}`,
      content: { parts: [{ text: t.trim().slice(0, MAX_CHARS) || " " }] },
      outputDimensionality: EMBED_DIM,
    })),
  });
  if (!res.ok) throw new Error(`batchEmbed ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const data = await res.json() as { embeddings?: Array<{ values?: number[] }> };
  const out = (data.embeddings ?? []).map((e) => normalize(e.values ?? []));
  if (out.length !== texts.length) throw new Error(`batchEmbed: expected ${texts.length}, got ${out.length}`);
  return out;
}
