// ╔═══════════════════════════════════════════════════════════════════════╗
// ║ minions/store.ts — bot-scoped persistence over the shared brain         ║
// ║                                                                       ║
// ║ Writes/reads tagged with the calling minion's id (the `agent` column   ║
// ║ added in 20260625000001) so each bot keeps its OWN chat memory and     ║
// ║ capture/cost/audit trail without crossing wires. Plus Sensei's         ║
// ║ project/lesson CRUD.                                                    ║
// ╚═══════════════════════════════════════════════════════════════════════╝

import { embed, toVectorLiteral, embeddingsConfigured } from "../embeddings.ts";

const URL = Deno.env.get("SUPABASE_URL")!;
const KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const H = { Authorization: `Bearer ${KEY}`, apikey: KEY, "Content-Type": "application/json" };

async function insert(table: string, row: Record<string, unknown>, prefer = "return=representation"): Promise<unknown[]> {
  const r = await fetch(`${URL}/rest/v1/${table}`, {
    method: "POST",
    headers: { ...H, Prefer: prefer },
    body: JSON.stringify(row),
  });
  if (!r.ok) throw new Error(`SB insert ${table} ${r.status}: ${(await r.text()).slice(0, 200)}`);
  return prefer.includes("minimal") ? [] : await r.json();
}

async function select(path: string): Promise<unknown[]> {
  const r = await fetch(`${URL}/rest/v1/${path}`, { headers: H });
  if (!r.ok) throw new Error(`SB select ${path} ${r.status}: ${(await r.text()).slice(0, 200)}`);
  return r.json();
}

async function patch(path: string, body: Record<string, unknown>): Promise<void> {
  await fetch(`${URL}/rest/v1/${path}`, {
    method: "PATCH",
    headers: { ...H, Prefer: "return=minimal" },
    body: JSON.stringify(body),
  });
}

// ── Scoped conversation memory ──────────────────────────────────────────────
export interface Turn { role: "user" | "assistant"; content: string }

export async function saveTurn(agent: string, role: "user" | "assistant", content: string): Promise<void> {
  await insert("conversation_memory", { agent, role, content }, "return=minimal")
    .catch(() => {/* memory is best-effort */});
}

export async function recentTurns(agent: string, limit = 6): Promise<Turn[]> {
  const rows = (await select(
    `conversation_memory?agent=eq.${agent}&select=role,content&order=created_at.desc&limit=${limit}`,
  ).catch(() => [])) as Turn[];
  return rows.reverse();
}

export function memoryBlock(turns: Turn[], botName: string): string {
  if (!turns.length) return "(no prior conversation)";
  return turns.map((t) => `${t.role === "user" ? "Dave" : botName}: ${t.content}`).join("\n");
}

// ── Scoped capture (shared brain — readable across bots, tagged by writer) ───
export async function saveScopedCapture(
  agent: string,
  kind: string,
  body: string,
  tags: string[] = [],
): Promise<{ id: number }> {
  const inlineTags = Array.from(body.matchAll(/#(\w+)/g)).map((m) => m[1]);
  const cleanBody = body.replace(/#\w+/g, "").trim();
  const allTags = [...new Set([...tags, ...inlineTags])];
  const rows = (await insert("captures", { agent, kind, body: cleanBody, tags: allTags })) as Array<{ id: number }>;
  const saved = rows[0];
  if (embeddingsConfigured() && cleanBody) {
    try {
      const vec = await embed(cleanBody);
      await patch(`captures?id=eq.${saved.id}`, { embedding: toVectorLiteral(vec) });
    } catch (e) {
      console.error("scoped capture embed failed (non-fatal):", e);
    }
  }
  return saved;
}

// ── Sensei: projects + lessons ──────────────────────────────────────────────
export interface Project {
  id: number; name: string; goal: string | null; status: string;
  skill_level: string; next_step: string | null; notes: string | null;
}

export async function addProject(p: { name: string; goal?: string; skill_level?: string; next_step?: string }): Promise<Project> {
  const rows = (await insert("projects", {
    name: p.name,
    goal: p.goal ?? null,
    skill_level: p.skill_level ?? "beginner",
    next_step: p.next_step ?? null,
  })) as Project[];
  return rows[0];
}

export async function listProjects(status = "active"): Promise<Project[]> {
  const filter = status === "all" ? "" : `status=eq.${status}&`;
  return (await select(`projects?${filter}order=updated_at.desc&select=*`)) as Project[];
}

export async function updateProject(id: number, fields: Record<string, unknown>): Promise<void> {
  await patch(`projects?id=eq.${id}`, { ...fields, updated_at: new Date().toISOString() });
}

export async function addLesson(projectId: number, title: string, body: string): Promise<void> {
  await insert("lessons", { project_id: projectId, title, body }, "return=minimal");
}
