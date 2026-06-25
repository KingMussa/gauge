// ╔═══════════════════════════════════════════════════════════════════════╗
// ║ minions/agent-core.ts — generic Opus tool-loop for any minion          ║
// ║                                                                       ║
// ║ The bot-agnostic sibling of _shared/opus.ts. Where opusWithTools()     ║
// ║ hard-wires ALFRED_TOOLS + Alfred's persona, this takes the calling     ║
// ║ minion's system prompt, toolset, and tool dispatcher. Same cost-cap,   ║
// ║ retry, and Gemini fallback behavior.                                   ║
// ╚═══════════════════════════════════════════════════════════════════════╝

import { logCost, underCostCap } from "../cost.ts";

const ANTHROPIC_KEY = Deno.env.get("ANTHROPIC_API_KEY");
const OPUS_MODEL = "claude-opus-4-8";
const MAX_ROUNDS = 8;

export interface ToolSchema {
  name: string;
  description: string;
  input_schema: { type: "object"; properties: Record<string, unknown>; required?: string[] };
}

export type ToolRunner = (name: string, input: Record<string, unknown>) => Promise<string>;

interface TextBlock { type: "text"; text: string }
interface ToolUseBlock { type: "tool_use"; id: string; name: string; input: Record<string, unknown> }
interface ToolResultBlock { type: "tool_result"; tool_use_id: string; content: string }
type ContentBlock = TextBlock | ToolUseBlock;
interface ApiMessage { role: "user" | "assistant"; content: string | ContentBlock[] | ToolResultBlock[] }
interface AnthropicResponse {
  stop_reason: string;
  content: ContentBlock[];
  usage: { input_tokens: number; output_tokens: number };
}

/**
 * Run one Opus turn for a minion: system persona + user prompt + the minion's
 * own tools. Falls back to a quick Gemini/Haiku answer with no key or over the
 * 24h cost cap — caps spend, not the conversation.
 */
export async function minionChat(
  system: string,
  userPrompt: string,
  tools: ToolSchema[],
  runTool: ToolRunner,
  label: string,
  maxTokens = 1500,
): Promise<string> {
  if (!ANTHROPIC_KEY) {
    const { aiChat } = await import("../ai.ts");
    return aiChat(`${system}\n\n${userPrompt}`, maxTokens);
  }
  if (!(await underCostCap())) {
    const { aiChat } = await import("../ai.ts");
    const quick = await aiChat(`${system}\n\n${userPrompt}`, maxTokens);
    return `${quick}\n\n(daily AI cost cap reached — quick answer, tools paused; see /cost)`;
  }

  const messages: ApiMessage[] = [{ role: "user", content: userPrompt }];

  for (let round = 0; round < MAX_ROUNDS; round++) {
    const res = await callOpus(system, messages, tools, maxTokens);
    logCost(OPUS_MODEL, res.usage.input_tokens, res.usage.output_tokens, label)
      .catch(() => {/* non-critical */});

    if (res.stop_reason === "end_turn" || res.stop_reason === "max_tokens") {
      return res.content.find((b): b is TextBlock => b.type === "text")?.text ?? "";
    }

    if (res.stop_reason === "tool_use") {
      const calls = res.content.filter((b): b is ToolUseBlock => b.type === "tool_use");
      if (!calls.length) {
        return res.content.find((b): b is TextBlock => b.type === "text")?.text ?? "";
      }
      messages.push({ role: "assistant", content: res.content });
      const results: ToolResultBlock[] = await Promise.all(
        calls.map(async (b) => ({
          type: "tool_result" as const,
          tool_use_id: b.id,
          content: await runTool(b.name, b.input),
        })),
      );
      messages.push({ role: "user", content: results });
      continue;
    }

    return res.content.find((b): b is TextBlock => b.type === "text")?.text ??
      `(unexpected stop_reason: ${res.stop_reason})`;
  }
  return "(tool loop exceeded max rounds)";
}

async function callOpus(
  system: string,
  messages: ApiMessage[],
  tools: ToolSchema[],
  maxTokens: number,
): Promise<AnthropicResponse> {
  const RETRYABLE = new Set([429, 500, 529]);
  let lastErr = "unknown error";
  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "x-api-key": ANTHROPIC_KEY!,
        "anthropic-version": "2023-06-01",
        "content-type": "application/json",
      },
      body: JSON.stringify({ model: OPUS_MODEL, max_tokens: maxTokens, system, tools, messages }),
    });
    if (RETRYABLE.has(res.status)) {
      lastErr = `HTTP ${res.status}`;
      await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt));
      continue;
    }
    if (!res.ok) throw new Error(`Opus API error (${res.status}): ${(await res.text()).slice(0, 300)}`);
    return (await res.json()) as AnthropicResponse;
  }
  throw new Error(`Opus API unavailable after 3 attempts — ${lastErr}`);
}
