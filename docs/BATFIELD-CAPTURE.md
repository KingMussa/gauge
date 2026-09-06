# BatField capture forwarding

Gauge remains the standalone three-brain Worker in this repository. Its calculator, governed Supabase reference search, R2 corpus and normal `/help` response remain in place. Telegram's webhook URL and existing secrets are unchanged.

Only explicit `/bf` or `/batfield` text/photo captions enter the capture path. Before forwarding, the Worker validates Telegram's webhook secret, configured private chat, owner sender, non-bot sender and safe update identity. Requests are limited to 64 KiB of actual streamed bytes. Unauthorized deliveries make no storage or Telegram API request.

The fixed destination is `${SUPABASE_URL}/functions/v1/batfield-ingest`, authenticated with the existing `SUPABASE_SERVICE_KEY`. No API credential appears in replies or health responses. The forwarding request uses a 25-second timeout and rejects redirects. The ingest function is responsible for parsing commands, storing the immutable capture identity, preserving media, and returning one of:

```json
{"ok":true,"state":"saved","reply":"Saved to your phone inbox.","capture_id":"UUID","sequence":1}
{"ok":true,"state":"help","reply":"Command instructions."}
{"ok":true,"state":"invalid_input","reply":"A specific correction to make."}
```

A saved receipt must contain its capture UUID and positive integer sequence. Replies use the existing Telegram API helper with plain text. Both Telegram HTTP success and JSON `ok: true` must be confirmed before acknowledging the update. Storage or receipt-delivery failures return HTTP 503 so Telegram can retry the same update. Ingest idempotency prevents duplicate capture rows and permits retrying a pending attachment. Repeated Telegram retries can repeat a receipt after an uncertain delivery; they cannot duplicate the saved capture.

A plain photo without a capture command keeps its existing ignored behavior. Broader phone photo interpretation is outside this adapter.

## Shipping and verification

This repository's `scripts/fleet` is a narrow implementation of the shared fleet doctrine for the public `KingMussa/gauge` source repository. Its production lane is the dedicated manual `deploy-gauge-worker.yml` workflow in `KingMussa/alfred`, which owns the existing Cloudflare deployment credential. Gauge source remains canonical here; no Cloudflare secret is copied into this public repository and no new credential is required. The generic Alfred shipping script's site/bot workflow mapping is not used for this Gauge release.

The Gauge adapter accepts only `ship "message" -- <exact reviewed paths>` and only its named application, test, documentation and workflow files. It rejects foreign dirty files, renamed paths, another origin and unreviewed local history. It commits only the supplied paths, uses a normal fast-forward push to origin/main, verifies the resulting remote SHA, and explicitly dispatches `deploy-gauge-worker.yml` in `KingMussa/alfred` on main with `source_sha` set to the reviewed Gauge commit. It never falls back to an Alfred site deployment or the old Gauge-local deployment workflow.

The central deployment workflow checks out that exact Gauge SHA for tests, type checking and Wrangler dry-run. Its release checks keep the source revision pinned, embed the Gauge `DEPLOYED_SHA` into the Worker configuration, and deploy with the existing Fleet credential. It does not modify Telegram's webhook or any database schema. The older `.github/workflows/deploy-worker.yml` in this Gauge repository is retained unchanged for history; it is not the canonical deployment lane.

Ship the central `deploy-gauge-worker.yml` workflow and deploy/verify the dedicated ingest function first through Alfred’s own reviewed fleet path. Then review this Worker release and invoke its local fleet adapter. After a successful Actions run, read:

```text
GET /batfield-health
{"capability":"batfield-capture-v1","deployed_sha":"40-character reviewed commit"}
```

Also verify the unchanged root health endpoint. An authorized end-to-end Telegram capture can then confirm a real receipt and Mac import. It is separate from fixture tests; tests never send Telegram messages or deploy anything.

## Local checks

```sh
npm test
python3 scripts/tests/fleet_test.py
npm run typecheck
npx wrangler deploy --dry-run
```

Node tests cover explicit captions, authorization without forwarding, preserved ordinary routes, bounded payloads, fixed endpoint/authentication, plaintext receipts, transient errors and failed Telegram receipts. The Python shipping tests use fake Git/GitHub executables in disposable directories; they cannot push or dispatch production workflows.
