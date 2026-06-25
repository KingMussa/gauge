// ╔═══════════════════════════════════════════════════════════════════════╗
// ║ gauge — 🔧 standalone HVAC-foreman bot (own repo, shared brain)         ║
// ║                                                                       ║
// ║ Telegram webhook for the Gauge bot. Lives in its own GitHub repo and    ║
// ║ deploys to the SHARED Supabase project, reading/writing the same brain  ║
// ║ scoped to agent='gauge'. Point the bot's webhook at:                    ║
// ║   …/functions/v1/gauge                                                   ║
// ║ Inert until GAUGE_BOT_TOKEN / GAUGE_CHAT_ID / GAUGE_WEBHOOK_SECRET set.  ║
// ╚═══════════════════════════════════════════════════════════════════════╝

import { gauge } from "../_shared/minions/gauge.ts";
import { minionChat } from "../_shared/minions/agent-core.ts";
import { memoryBlock, recentTurns, saveTurn } from "../_shared/minions/store.ts";
import { audit } from "../_shared/memory.ts";

const SB = Deno.env.get("SUPABASE_URL")!;
const KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const H = { Authorization: `Bearer ${KEY}`, apikey: KEY, "Content-Type": "application/json" };

const BOT_TOKEN = Deno.env.get("GAUGE_BOT_TOKEN") ?? "";
const CHAT_ID = Deno.env.get("GAUGE_CHAT_ID") ?? "";
const WEBHOOK_SECRET = Deno.env.get("GAUGE_WEBHOOK_SECRET") ?? "";
const AGENT = "gauge";
const TG_MAX = 4096;

interface TgMessage { chat?: { id: number }; text?: string; photo?: unknown[]; document?: { file_id?: string }; voice?: { file_id?: string } }
interface TgUpdate { update_id?: number; message?: TgMessage }

const ok = (extra: Record<string, unknown> = {}) =>
  new Response(JSON.stringify({ ok: true, ...extra }), { status: 200 });

function splitMessage(str: string, size: number): string[] {
  if (str.length <= size) return [str];
  const out: string[] = [];
  for (let i = 0; i < str.length; i += size) out.push(str.slice(i, i + size));
  return out;
}

async function send(body: string): Promise<void> {
  for (const chunk of splitMessage(body, TG_MAX)) {
    const res = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: CHAT_ID, text: chunk, disable_web_page_preview: true }),
    });
    if (!res.ok) throw new Error(`Telegram send ${res.status}: ${await res.text()}`);
  }
}

// Per-bot idempotency (shared minion_updates table, bot='gauge').
async function claim(updateId: number): Promise<boolean> {
  try {
    const r = await fetch(`${SB}/rest/v1/minion_updates`, {
      method: "POST",
      headers: { ...H, Prefer: "return=representation,resolution=ignore-duplicates" },
      body: JSON.stringify({ bot: AGENT, update_id: updateId }),
    });
    if (!r.ok) return true;
    const rows = await r.json();
    return Array.isArray(rows) && rows.length > 0;
  } catch { return true; }
}

function nowPT(): string {
  return new Date().toLocaleString("en-US", {
    weekday: "short", month: "short", day: "numeric",
    hour: "numeric", minute: "2-digit", timeZone: "America/Los_Angeles",
  });
}

async function dispatch(text: string): Promise<string> {
  const trimmed = text.trim();
  const lc = trimmed.toLowerCase();
  const arg = trimmed.includes(" ") ? trimmed.slice(trimmed.indexOf(" ") + 1).trim() : "";

  if (lc === "/start" || lc === "/help") return gauge.greeting();
  for (const cmd of gauge.commands) {
    if (cmd.match.some((p) => lc === p || lc.startsWith(p + " "))) return await cmd.run(arg);
  }
  if (lc.startsWith("/")) return "Unknown command. Try /help";

  const history = await recentTurns(AGENT, 6);
  const userPrompt =
    `NOW: ${nowPT()} PT\n\n` +
    `PRIOR CONVERSATION:\n${memoryBlock(history, "Gauge")}\n\n` +
    `Dave just messaged you:\n"${trimmed}"`;
  const reply = await minionChat(gauge.system(), userPrompt, gauge.tools, gauge.runTool, `gauge`, 1500);
  await saveTurn(AGENT, "user", trimmed);
  await saveTurn(AGENT, "assistant", reply.slice(0, 2000));
  return reply;
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("Method not allowed", { status: 405 });
  if (!BOT_TOKEN || !CHAT_ID) return ok({ inert: true }); // not configured yet

  const headerSecret = req.headers.get("X-Telegram-Bot-Api-Secret-Token") ?? "";
  if (!WEBHOOK_SECRET || headerSecret !== WEBHOOK_SECRET) return new Response("Forbidden", { status: 403 });

  let update: TgUpdate;
  try { update = await req.json() as TgUpdate; } catch { return new Response("Invalid JSON", { status: 400 }); }

  const msg = update.message;
  if (!msg?.chat?.id) return ok({ ignored: true });
  if (String(msg.chat.id) !== CHAT_ID) return ok({ unauthorized: true });

  if (typeof update.update_id === "number") {
    const fresh = await claim(update.update_id);
    if (!fresh) return ok({ duplicate: true });
  }

  if (msg.photo || msg.document?.file_id || msg.voice?.file_id) {
    await send("🔧 I only handle text right now — blueprint photo reads are coming next.");
    return ok({ unsupported: "media" });
  }
  if (!msg.text) return ok({ ignored: "no-text" });

  try {
    const reply = await dispatch(msg.text);
    await send(reply);
    await audit({ function_name: "gauge", action: "reply-sent", details: { cmd: msg.text.split(" ")[0] } });
    return ok();
  } catch (e) {
    console.error("gauge error:", e);
    await audit({ function_name: "gauge", action: "error", status: "error", details: { error: String(e) } });
    try { await send(`🔧 Hit an error: ${String(e).slice(0, 200)}`); } catch { /* notify best-effort */ }
    return new Response(JSON.stringify({ error: String(e) }), { status: 500 });
  }
});
