import assert from 'node:assert/strict';
import test from 'node:test';
import worker from './index';
import { startsAsCalculation } from './brain';

const env = {
  TELEGRAM_BOT_TOKEN: 'fixture-token', TELEGRAM_WEBHOOK_SECRET: 'fixture-secret', TELEGRAM_CHAT_ID: '1234',
  SUPABASE_URL: 'https://example.supabase.co', SUPABASE_SERVICE_KEY: 'fixture-service', GAUGE_CONTEXT: '{}',
  GAUGE_CORPUS: { get: async () => null, list: async () => ({ objects: [], truncated: false, delimitedPrefixes: [] }) } as unknown as R2Bucket,
};
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });
const libraryRow = { product: 'Hydro test SOP', content: 'Hold time', rank: 1 };

async function deliver(message: Record<string, unknown>, brain: () => Response | Promise<Response> = () => json({ ok: true })) {
  const original = globalThis.fetch;
  const asked: Array<{ url: string; init?: RequestInit; update: any }> = [];
  const sent: string[] = [];
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (url.includes('/functions/v1/minion')) { asked.push({ url, init, update: JSON.parse(String(init?.body)) }); return brain(); }
    if (url.includes('/sendMessage')) { sent.push(JSON.parse(String(init?.body)).text); return json({ ok: true }); }
    if (url.includes('/rpc/gauge_reference_search')) return json([libraryRow]);
    throw new Error(`Unexpected request: ${url}`);
  };
  try {
    const response = await worker.fetch(new Request('https://gauge.example/', {
      method: 'POST',
      headers: { 'X-Telegram-Bot-Api-Secret-Token': env.TELEGRAM_WEBHOOK_SECRET },
      body: JSON.stringify({ update_id: 7, message: { chat: { id: 1234, type: 'private' }, from: { id: 1234, is_bot: false }, ...message } }),
    }), env);
    return { status: response.status, asked, sent };
  } finally { globalThis.fetch = original; }
}

test('questions reach the brain unchanged and the Worker adds no reply of its own', async () => {
  const { status, asked, sent } = await deliver({ text: 'hydro test hold time?' });
  assert.equal(status, 200);
  assert.equal(asked.length, 1);
  assert.equal(asked[0].url, 'https://example.supabase.co/functions/v1/minion?bot=gauge');
  assert.equal(new Headers(asked[0].init?.headers).get('X-Telegram-Bot-Api-Secret-Token'), 'fixture-secret');
  assert.equal(asked[0].update.update_id, 7);
  assert.equal(asked[0].update.message.text, 'hydro test hold time?');
  assert.deepEqual(sent, []);
});

test('commands the Worker does not own, photos, PDFs and voice notes reach the brain', async () => {
  for (const message of [
    { text: '/punch ready' },
    { photo: [{ file_id: 'print' }], caption: 'What size is this line?' },
    { document: { file_id: 'pdf', mime_type: 'application/pdf' } },
    { voice: { file_id: 'voice' } },
  ]) {
    const { asked, sent } = await deliver(message);
    assert.equal(asked.length, 1);
    assert.deepEqual(sent, []);
  }
});

test('calculations are answered without the brain', async () => {
  for (const text of ['/offset 12 12', '/takeout 6 90', "what's the takeout for 6 inch 90", 'convert 45 psi ft-head']) {
    const { asked, sent } = await deliver({ text });
    assert.equal(asked.length, 0, text);
    assert.match(sent[0], /CALCULATION/, text);
  }
});

test('a jobsite note or half-formed calculation goes to the brain, not the calculator', async () => {
  for (const text of ['installed rolling offset 12 12 8 at grid B4', 'offset for a 4 inch line around a beam?', 'log that we set flange 6 300 today']) {
    assert.equal((await deliver({ text })).asked.length, 1, text);
  }
  assert.equal(startsAsCalculation('What’s the offset 12 12'), true);
});

test('torque commands ask for a sourced value', async () => {
  for (const [text, detail] of [['/torque 3/4 8', '3/4 8'], ['/flange 6 300', '6 300']]) {
    const { asked, sent } = await deliver({ text });
    assert.equal(asked.length, 1);
    assert.ok(asked[0].update.message.text.includes(detail));
    assert.match(asked[0].update.message.text, /only if a source/);
    assert.deepEqual(sent, []);
  }
  const { asked, sent } = await deliver({ text: '/torque' });
  assert.equal(asked.length, 0);
  assert.match(sent[0], /Usage/);
});

test('when the brain cannot be reached Dave is told and gets the library match', async () => {
  const failures: Array<() => Response | Promise<Response>> = [
    () => { throw new TypeError('network'); },
    () => json({ code: 'BOOT_ERROR', message: 'failed to start' }, 503),
    () => new Response('Forbidden', { status: 403 }),
    () => json({ ok: true, inert: 'gauge' }),
    () => json({ ok: true, unauthorized: true }),
  ];
  for (const failure of failures) {
    const { status, sent } = await deliver({ text: 'hydro test hold time?' }, failure);
    assert.equal(status, 200);
    assert.equal(sent.length, 2);
    assert.match(sent[0], /isn't answering/);
    assert.match(sent[1], /Hydro test SOP/);
  }
  const photo = await deliver({ photo: [{ file_id: 'print' }] }, failures[0]);
  assert.equal(photo.sent.length, 1);
});

test('no second message when the brain is slow or already reported its own error', async () => {
  for (const outcome of [
    () => { throw new DOMException('slow', 'TimeoutError'); },
    () => json({ error: 'model failed' }, 500),
    () => json({ ok: true, duplicate: true }),
  ]) assert.deepEqual((await deliver({ text: 'hydro test hold time?' }, outcome)).sent, []);
});

test('other chats never reach the brain', async () => {
  assert.equal((await deliver({ text: 'hi', chat: { id: 9999, type: 'private' } })).asked.length, 0);
  assert.equal((await deliver({ photo: [{ file_id: 'x' }], chat: { id: 9999, type: 'private' } })).asked.length, 0);
});
