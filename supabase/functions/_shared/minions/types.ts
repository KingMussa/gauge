// ╔═══════════════════════════════════════════════════════════════════════╗
// ║ minions/types.ts — what a minion's "brain" is                          ║
// ╚═══════════════════════════════════════════════════════════════════════╝

import type { ToolSchema, ToolRunner } from "./agent-core.ts";

export type { ToolSchema, ToolRunner };

/** A slash command: matched by prefix, runs with the trailing argument. */
export interface Command {
  match: string[];                                  // e.g. ["/spec", "/specs"]
  run: (arg: string) => Promise<string> | string;
}

/** The pluggable personality + capabilities of one minion. */
export interface Brain {
  id: string;
  /** /start and /help body. */
  greeting: () => string;
  /** System prompt (character + guidelines) for free-form Opus chat. */
  system: () => string;
  /** Tools this minion exposes to Opus. */
  tools: ToolSchema[];
  /** Dispatcher for this minion's tools. */
  runTool: ToolRunner;
  /** Slash commands, checked in order (first prefix match wins). */
  commands: Command[];
}
