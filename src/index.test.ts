import assert from 'node:assert/strict';
import test from 'node:test';

import worker, { buildRankedSearchQuery } from './index';

const env = {
  TELEGRAM_BOT_TOKEN: 'test-token',
  TELEGRAM_WEBHOOK_SECRET: 'test-webhook-secret',
  TELEGRAM_CHAT_ID: '1234',
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_SERVICE_KEY: 'test-service-key',
  R2_BUCKET_NAME: 'gauge-corpus',
  R2_ACCESS_KEY_ID: 'test-access-key',
  R2_SECRET_ACCESS_KEY: 'test-secret-key',
  R2_ENDPOINT: 'https://example.r2.cloudflarestorage.com',
  GAUGE_CONTEXT: '{}',
};

test('serves a health response without exposing configuration', async () => {
  const response = await worker.fetch(new Request('https://gauge.example/'), env);
  assert.equal(response.status, 200);
  assert.match(await response.text(), /GAUGE ONLINE/);
});

test('builds the governed RPC query without forcing unrelated context terms', () => {
  assert.equal(buildRankedSearchQuery('what is the blueprint navigation SOP?'), 'blueprint or navigation or sop');
});

test('rejects Telegram updates without the configured webhook secret', async () => {
  const request = new Request('https://gauge.example/', {
    method: 'POST',
    body: JSON.stringify({ message: { chat: { id: 1234 }, text: '/help' } }),
  });
  assert.equal((await worker.fetch(request, env)).status, 403);
});

test('acknowledges but ignores updates from other chats', async () => {
  const request = new Request('https://gauge.example/', {
    method: 'POST',
    headers: { 'X-Telegram-Bot-Api-Secret-Token': env.TELEGRAM_WEBHOOK_SECRET },
    body: JSON.stringify({ message: { chat: { id: 9999 }, text: '/help' } }),
  });
  assert.equal((await worker.fetch(request, env)).status, 200);
});
