// ╔═══════════════════════════════════════════════════════════════════════╗
// ║ gauge-tools.ts — Gauge's OWN lean toolset                              ║
// ║                                                                       ║
// ║ Standalone (split from Alfred's alfred-tools.ts): only the tools a     ║
// ║ foreman needs — spec lookup, web search, jobsite recall + logging.     ║
// ║ No money/credit/DC tools. Reads the same shared Supabase brain.        ║
// ╚═══════════════════════════════════════════════════════════════════════╝

import { webSearch, webSearchConfigured } from "./web.ts";
import { embed, toVectorLiteral, embeddingsConfigured } from "./embeddings.ts";
import { saveScopedCapture } from "./minions/store.ts";
import type { ToolSchema, ToolRunner } from "./minions/agent-core.ts";

const SB_URL = Deno.env.get("SUPABASE_URL")!;
const SB_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const SB_H = { Authorization: `Bearer ${SB_KEY}`, apikey: SB_KEY };

const AGENT = "gauge";

// Firewall: never ship Dave's private financial/personal data to a third-party
// model. Copied from Alfred's grok.ts so Gauge stands alone.
const SENSITIVE_PATTERNS: RegExp[] = [
  /\$\s?\d/,
  /\b\d{3}-\d{2}-\d{4}\b/,
  /\b(?:ssn|social security number)\b/i,
  /\b(?:routing|account)\s*(?:#|no\.?|number)\b/i,
  /\bpay\s?stub\b/i,
  /\bpayroll\b/i,
  /\b(?:credit\s?card|card number|pin number)\b/i,
  /\bmy\s+(?:salary|wage|pay|paycheck|balance|debt|taxes?|income|bank|account|card|net\s?worth|401k?|mortgage|rent)\b/i,
  /\b(?:w-?2|1099)\b/i,
];
const isSensitive = (q: string) => SENSITIVE_PATTERNS.some((re) => re.test(q));

export const GAUGE_TOOLS: ToolSchema[] = [
  {
    name: "get_spec",
    description:
      "Look up product specs from the reference-docs database — fitting/valve/pipe " +
      "specs, size charts, pressure ratings, materials, part codes. Optionally filter by pipe size.",
    input_schema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Product name, manufacturer, category, or keywords." },
        size: { type: "string", description: "Optional pipe size (e.g. '2', '1-1/2', '3/4')." },
      },
      required: ["query"],
    },
  },
  {
    name: "web_search",
    description:
      "Search the live web for current code references (IMC/UMC/ASHRAE), OSHA rules, " +
      "manufacturer install guidance, or anything that may have changed. Don't put Dave's " +
      "personal or financial details in the query.",
    input_schema: { type: "object", properties: { query: { type: "string" } }, required: ["query"] },
  },
  {
    name: "search_memory",
    description:
      "Recall Dave's past jobsite notes and field captures by MEANING (semantic search). " +
      "Use for 'did I note anything about…', 'what was that field condition on…'.",
    input_schema: {
      type: "object",
      properties: {
        query: { type: "string" },
        limit: { type: "number", description: "Max results (default 8)." },
      },
      required: ["query"],
    },
  },
  {
    name: "get_recent_jobsite",
    description: "Get Dave's recent jobsite notes from the last N hours.",
    input_schema: {
      type: "object",
      properties: { hours: { type: "number", description: "How far back (default 72)." } },
    },
  },
  {
    name: "log_jobsite",
    description:
      "Save a jobsite note (install, RFI, field condition, punch item, measurement). " +
      "Use when Dave reports something from the field worth keeping.",
    input_schema: {
      type: "object",
      properties: {
        body: { type: "string" },
        tags: { type: "array", items: { type: "string" } },
      },
      required: ["body"],
    },
  },
];

async function impl_get_spec(input: Record<string, unknown>): Promise<string> {
  const query = String(input.query ?? "").trim();
  const size = input.size ? String(input.size).trim() : null;
  if (!query) return "Error: query is required.";
  const res = await fetch(`${SB_URL}/rest/v1/rpc/get_spec`, {
    method: "POST",
    headers: { ...SB_H, "Content-Type": "application/json" },
    body: JSON.stringify({ p_query: query, p_size: size }),
  });
  if (!res.ok) return `DB error: ${res.status} ${(await res.text()).slice(0, 200)}`;
  const rows = (await res.json()) as Array<{
    product: string; manufacturer: string; category: string | null;
    pressure_class: string | null; service_temp: string | null;
    specs: Record<string, unknown> | null;
    size_match: { size: string; code: string; thk?: number } | null;
  }>;
  if (!rows.length) return `No specs found for "${query}".`;
  const lines: string[] = [];
  for (const row of rows) {
    lines.push(`— ${row.manufacturer} ${row.product}${row.category ? ` (${row.category})` : ""}`);
    if (row.pressure_class) lines.push(`  Pressure class: ${row.pressure_class}`);
    if (row.service_temp) lines.push(`  Service temp: ${row.service_temp}`);
    const s = row.specs ?? {};
    if (s.material) lines.push(`  Material: ${s.material}`);
    if (s.working_pressure_psi) lines.push(`  Working pressure: ${s.working_pressure_psi} psi`);
    if (Array.isArray(s.standards)) lines.push(`  Standards: ${(s.standards as string[]).join(", ")}`);
    if (size && row.size_match) {
      const m = row.size_match;
      lines.push(`  Size ${m.size}": part ${m.code}${m.thk ? ` | thk ${m.thk}"` : ""}`);
    } else if (size) {
      lines.push(`  Size ${size}" not found in this product.`);
    } else if (Array.isArray(s.sizes)) {
      const sizes = s.sizes as Array<{ code: string; size: string; thk?: number }>;
      lines.push("  Sizes:");
      for (const sz of sizes.slice(0, 10)) lines.push(`    ${sz.size}" (${sz.code})${sz.thk ? ` | thk ${sz.thk}"` : ""}`);
      if (sizes.length > 10) lines.push(`    ... and ${sizes.length - 10} more`);
    }
    lines.push("");
  }
  return lines.join("\n").trimEnd();
}

async function impl_web_search(input: Record<string, unknown>): Promise<string> {
  const query = String(input.query ?? "").trim();
  if (!query) return "Error: query is required.";
  if (isSensitive(query)) return "I keep personal/financial details out of web searches — ask me that directly.";
  if (!webSearchConfigured()) return "Web search isn't available right now (Gemini key missing).";
  try {
    return await webSearch(query);
  } catch (err) {
    return `Web search failed right now (${err instanceof Error ? err.message : String(err)}). Try again shortly.`;
  }
}

async function impl_search_memory(input: Record<string, unknown>): Promise<string> {
  const query = String(input.query ?? "").trim();
  if (!query) return "Error: query is required.";
  if (!embeddingsConfigured()) return "Semantic memory isn't available right now (embeddings key missing).";
  const limit = Math.min(Math.max(Number(input.limit ?? 8), 1), 20);
  let vec: number[];
  try { vec = await embed(query); } catch (err) {
    return `Couldn't search memory (embed failed: ${err instanceof Error ? err.message : String(err)}).`;
  }
  const res = await fetch(`${SB_URL}/rest/v1/rpc/match_captures`, {
    method: "POST",
    headers: { ...SB_H, "Content-Type": "application/json" },
    body: JSON.stringify({ query_embedding: toVectorLiteral(vec), match_count: limit, p_kind: null }),
  });
  if (!res.ok) return `Memory search error: ${res.status} ${(await res.text()).slice(0, 200)}`;
  const rows = (await res.json()) as Array<{ id: number; kind: string; body: string; created_at: string; similarity: number }>;
  if (!rows.length) return `Nothing in memory matches "${query}" yet.`;
  return rows.map((r) => {
    const when = new Date(r.created_at).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "America/Los_Angeles" });
    const pct = Math.round((r.similarity ?? 0) * 100);
    return `[${r.id}] ${r.kind} (${pct}% · ${when}) — ${r.body.slice(0, 160)}`;
  }).join("\n");
}

async function impl_get_recent_jobsite(input: Record<string, unknown>): Promise<string> {
  const hours = Number(input.hours ?? 72);
  const since = new Date(Date.now() - hours * 3600 * 1000).toISOString();
  const res = await fetch(
    `${SB_URL}/rest/v1/captures?agent=eq.${AGENT}&kind=eq.jobsite&created_at=gte.${since}&order=created_at.desc&limit=50&select=id,body,created_at`,
    { headers: SB_H },
  );
  if (!res.ok) return `DB error: ${res.status}`;
  const rows = (await res.json()) as Array<{ id: number; body: string; created_at: string }>;
  if (!rows.length) return `No jobsite notes in the last ${hours}h.`;
  return rows.map((r) => {
    const ts = new Date(r.created_at).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/Los_Angeles" });
    return `[${r.id}] ${ts} — ${r.body}`;
  }).join("\n");
}

async function impl_log_jobsite(input: Record<string, unknown>): Promise<string> {
  const body = String(input.body ?? "").trim();
  if (!body) return "Error: body is required.";
  const tags = Array.isArray(input.tags) ? (input.tags as string[]) : [];
  const row = await saveScopedCapture(AGENT, "jobsite", body, tags);
  return `Logged jobsite note #${row.id}.`;
}

export const runGaugeTool: ToolRunner = async (name, input) => {
  try {
    switch (name) {
      case "get_spec": return await impl_get_spec(input);
      case "web_search": return await impl_web_search(input);
      case "search_memory": return await impl_search_memory(input);
      case "get_recent_jobsite": return await impl_get_recent_jobsite(input);
      case "log_jobsite": return await impl_log_jobsite(input);
      default: return `Unknown tool: ${name}`;
    }
  } catch (err) {
    return `Tool error (${name}): ${err instanceof Error ? err.message : String(err)}`;
  }
};
