/** Explicit BatField captures bypass Gauge's calculation and knowledge brains. */
export const MAX_TELEGRAM_BYTES = 64 * 1024;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export type CaptureEnv = { TELEGRAM_CHAT_ID: string; SUPABASE_URL: string; SUPABASE_SERVICE_KEY: string };
export type TelegramUpdate = { update_id?: number; message?: {
  text?: string; caption?: string; chat?: {id?: number; type?: string};
  from?: {id?: number; is_bot?: boolean}; [key: string]: unknown;
}; [key: string]: unknown };

async function boundedText(input: Request | Response, maximum: number): Promise<string> {
  if (!input.body || Number(input.headers.get('content-length') ?? 0) > maximum) throw new Error('Oversized or empty request');
  const reader = input.body.getReader(), chunks: Uint8Array[] = []; let total = 0;
  try {
    while (true) {
      const part = await reader.read(); if (part.done) break;
      total += part.value.byteLength;
      if (total > maximum) { await reader.cancel(); throw new Error('Oversized request'); }
      chunks.push(part.value);
    }
  } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(total); let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk,offset); offset += chunk.length; }
  return new TextDecoder('utf-8',{fatal:true}).decode(bytes);
}

export async function readTelegramUpdate(request: Request): Promise<{raw: string; update: TelegramUpdate}> {
  const raw = await boundedText(request,MAX_TELEGRAM_BYTES);
  const update = JSON.parse(raw);
  if (!update || typeof update !== 'object' || Array.isArray(update)) throw new Error('Invalid Telegram update');
  return {raw,update};
}

export function isBatFieldCapture(update: TelegramUpdate): boolean {
  return [update.message?.text,update.message?.caption].some(text => typeof text === 'string' && /^\/(?:bf|batfield)(?:\s|$)/i.test(text.trim()));
}

export async function forwardBatField(update: TelegramUpdate, raw: string, env: CaptureEnv,
  sendPlain: (chatId: number, reply: string) => Promise<Response>): Promise<Response> {
  const message = update.message;
  if (!env.TELEGRAM_CHAT_ID || message?.chat?.type !== 'private' ||
      String(message.chat.id) !== String(env.TELEGRAM_CHAT_ID) ||
      String(message.from?.id) !== String(env.TELEGRAM_CHAT_ID) || message.from?.is_bot !== false) {
    // Unauthorized delivery is acknowledged without disclosing or contacting storage.
    return new Response('OK');
  }
  if (!Number.isSafeInteger(update.update_id) || update.update_id! < 0 ||
      new TextEncoder().encode(raw).byteLength > MAX_TELEGRAM_BYTES) return new Response('Invalid capture',{status:400});
  try {
    const base = new URL(env.SUPABASE_URL);
    if (base.protocol !== 'https:' || base.username || base.password || !env.SUPABASE_SERVICE_KEY) throw new Error('Capture unavailable');
    const endpoint = `${env.SUPABASE_URL.replace(/\/$/,'')}/functions/v1/batfield-ingest`;
    const saved = await fetch(endpoint,{
      method:'POST',redirect:'error',signal:AbortSignal.timeout(25_000),
      headers:{Authorization:`Bearer ${env.SUPABASE_SERVICE_KEY}`,'Content-Type':'application/json'},body:raw,
    });
    if (!saved.ok) throw new Error('Capture service unavailable');
    const result = JSON.parse(await boundedText(saved,16 * 1024));
    if (result?.ok !== true || !['saved','help','invalid_input'].includes(result.state) ||
        typeof result.reply !== 'string' || !result.reply.trim() || result.reply.length > 4096) throw new Error('Invalid capture receipt');
    if (result.state === 'saved' && (!UUID.test(result.capture_id ?? '') ||
        !Number.isSafeInteger(result.sequence) || result.sequence <= 0)) throw new Error('Missing capture receipt identity');
    const delivered = await sendPlain(message.chat.id!,result.reply);
    if (!delivered.ok || (await delivered.json() as {ok?: boolean}).ok !== true) throw new Error('Capture receipt delivery failed');
    return new Response('OK');
  } catch {
    // The inbox is idempotent by owner + Telegram update ID. Telegram retries
    // storage and delivery failures; no saved capture is falsely acknowledged.
    return new Response('BatField capture is temporarily unavailable. Retry pending.',{status:503});
  }
}
