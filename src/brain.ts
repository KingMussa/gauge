// Hands a Telegram update to Gauge's AI brain (the fleet's `minion` function).
// The brain checks the same webhook secret, ignores repeat deliveries, and
// sends its own Telegram reply, so the Worker only needs to know it was taken.
import type { TelegramUpdate } from './batfield';

export type BrainEnv = { SUPABASE_URL: string; TELEGRAM_WEBHOOK_SECRET: string };

const BRAIN_TIMEOUT_MS = 55_000;

/** True when the brain took the message; false when nothing will answer it. */
export async function askBrain(update: TelegramUpdate, env: BrainEnv): Promise<boolean> {
  try {
    const response = await fetch(`${env.SUPABASE_URL.replace(/\/$/, '')}/functions/v1/minion?bot=gauge`, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(BRAIN_TIMEOUT_MS),
      headers: {
        'Content-Type': 'application/json',
        'X-Telegram-Bot-Api-Secret-Token': env.TELEGRAM_WEBHOOK_SECRET,
      },
      body: JSON.stringify(update),
    });
    const body = await response.json().catch(() => null) as
      { ok?: boolean; inert?: unknown; unauthorized?: unknown; error?: unknown } | null;
    if (response.ok) return body?.ok === true && !body.inert && !body.unauthorized;
    // The brain's own errors carry `error` and it has already told Dave.
    // Platform errors (failed boot, missing function) do not.
    return typeof body?.error === 'string';
  } catch (error) {
    // A slow answer is still coming: the brain sends it without the Worker.
    if (error instanceof Error && error.name === 'TimeoutError') return true;
    console.error('Gauge brain unreachable:', error instanceof Error ? error.name : 'unknown error');
    return false;
  }
}

const CALCULATION = /^(?:(?:what'?s|what is|calc|calculate|give me|the|an?)\s+)*(?:rolling|offset|takeout|convert|delta[\s-]?t|gpm|[\d.,]+\s*(?:psi|btu))\b/i;

/** Only text that opens as a calculation skips the brain, so a jobsite note
 *  that mentions an offset is never answered with arithmetic. */
export function startsAsCalculation(text: string): boolean {
  return CALCULATION.test(text.trim().replace(/’/g, "'"));
}

/** Torque depends on the bolt, gasket, lubricant and project spec, so the
 *  command asks the brain for a sourced value instead of reading a table. */
export function torqueQuestion(command: '/torque' | '/flange', args: string): string {
  const subject = command === '/flange' ? `flange bolts, ${args}` : `bolt, ${args}`;
  return `What is the torque spec for this: ${subject}? Give a number only if a source in the field library ` +
    'or an approved document states it, and cite it. If none does, say so and list what I need to get the approved value.';
}
