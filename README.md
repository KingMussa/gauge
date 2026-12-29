# 🔧 Gauge — HVAC Foreman Bot

Gauge is one of Dave's "mini minions" — a standalone Telegram bot for the **work
side**: spec & submittal lookups, line sizing, code/OSHA questions, and jobsite
notes. It lives in its **own repo** but shares **one Supabase brain** with the
rest of the fleet (Alfred = money, Sensei = teacher).

## Cloudflare three-brain worker

The next Gauge runtime lives at `src/index.ts` and combines:

1. Embedded pipe and HVAC calculations. Fitting takeouts are ASME B16.9 butt-weld dimensions.
2. The governed `gauge_reference_search` Supabase RPC.
3. A native R2 `gauge-corpus/gauge-index.json` document index.

Everything else (questions, prints, PDFs, voice notes and other commands) goes to
Gauge's AI brain, the `minion?bot=gauge` function in the `alfred` repo, which
sends its own reply. The Worker's `TELEGRAM_WEBHOOK_SECRET` must therefore match
the brain's `GAUGE_WEBHOOK_SECRET`. If the brain can't be reached, the Worker says
so and shows the closest library match. Torque questions always go to the brain,
because a torque value needs a source.

The existing `supabase/functions/gauge` implementation remains the live rollback
path until the Cloudflare Worker passes health, command, knowledge, and webhook
smoke tests. Telegram must not be repointed before those gates pass.

The Worker verifies both Telegram's webhook secret header and Dave's chat ID.
Runtime secrets are never committed. The Worker receives `gauge-corpus` through
a native R2 binding. Local indexing uses the authenticated Cloudflare REST API
with the variables shown in `.env.example`.

### Local verification

```bash
npm ci
npm test
npm run typecheck
npx wrangler deploy --dry-run
```

### BatField phone capture

Explicit `/bf` or `/batfield` messages and photo captions are forwarded to the
private `batfield-ingest` function, then acknowledged with a plain-text receipt.
Other messages follow the routes above. Capture routing requires the existing webhook secret, Dave's private
chat, Dave as sender, and a non-bot sender. The private ingest function must be
shipped and verified before deploying this forwarding capability.

Read `docs/BATFIELD-CAPTURE.md` for the release contract and recovery behavior.
The read-only `/batfield-health` endpoint reports the deployed capability and
exact source SHA; `/` retains its existing health response.

### Production sequence

1. Enable R2 in the Cloudflare dashboard and create `gauge-corpus`.
2. Build `gauge-index.json` locally with `npm run build-index`.
3. Set the four Worker secrets listed in `wrangler.toml`.
4. Ship reviewed exact paths through this repo’s `scripts/fleet ship "message" -- <paths>`. It dispatches the dedicated `deploy-gauge-worker.yml` workflow in the central `KingMussa/alfred` Fleet repository with the exact reviewed Gauge SHA.
5. Smoke-test the Worker URL before switching Telegram with the same webhook secret.

The canonical Cloudflare deployment is intentionally manual and runs through
Alfred Fleet’s existing deployment credential. Gauge’s public repository keeps
its source and tests; it does not need a new Cloudflare token or copied secret.
The older Gauge-local `deploy-worker.yml` workflow is retained as historical
configuration, not the current shipping lane. Pushing code alone does not deploy
the Worker or repoint Telegram.

> **Model B — split repos, shared brain.** This repo owns Gauge's *code* and
> *deploy*. It does **not** own the database schema — the shared tables
> (`captures`, `conversation_memory`, `minion_updates`, `reference_docs`) are
> owned by the main `alfred` repo. Gauge reads/writes them scoped to
> `agent='gauge'`. See the alfred repo's `docs/MINIONS-ARCHITECTURE.md`.

## What's here

```
supabase/functions/
  gauge/index.ts        ← the Telegram webhook (this bot)
  _shared/              ← Gauge's lean core (its OWN copy, no money modules)
    minions/
      gauge.ts          ← persona + commands
      agent-core.ts     ← Opus tool-loop
      store.ts          ← scoped memory + captures (agent='gauge')
      types.ts
    gauge-tools.ts      ← Gauge's OWN toolset (get_spec, web_search,
                          search_memory, get_recent_jobsite, log_jobsite)
    web.ts ai.ts cost.ts embeddings.ts memory.ts
```

## Commands
- `/spec <what>` — pull a fitting/valve/pipe spec from the reference DB
- `/jobsite <note>` — log a field note
- `/recent` — recent jobsite notes
- `/help`
- …or just talk to it (line sizing, code/OSHA, install Q&A via Opus + web search)

## First-time setup

It deploys to the **shared** Supabase project (`rwhfueaclqcunnoraaix`). The
`GAUGE_*` secrets are already set there from the original fleet activation.

1. **Create the GitHub repo** `KingMussa/gauge` (empty, no README).
2. **Push this code:**
   ```bash
   cd gauge-repo
   git remote add origin https://github.com/KingMussa/gauge.git
   git push -u origin main
   ```
3. **Add the CI secrets** in the new repo → Settings → Secrets → Actions:
   - `SUPABASE_ACCESS_TOKEN` (same value as the alfred repo)
   - `SUPABASE_PROJECT_REF` = `rwhfueaclqcunnoraaix`
   (No DB password needed — this repo doesn't run migrations.)
4. **Let it deploy** (push to `main` triggers the Action) — it deploys a NEW
   edge function `gauge` to the shared project.
5. **Repoint the Telegram webhook** from the old multiplexed endpoint to this
   bot's own function (run on your laptop — replace `<TOKEN>`/`<SECRET>` with the
   values already in Supabase secrets):
   ```bash
   curl "https://api.telegram.org/bot<GAUGE_BOT_TOKEN>/setWebhook" \
     -d "url=https://rwhfueaclqcunnoraaix.supabase.co/functions/v1/gauge" \
     -d "secret_token=<GAUGE_WEBHOOK_SECRET>" \
     -d "drop_pending_updates=true"
   ```
6. **Test:** text Gauge `/help`, then `/spec 2" copper coupling 150lb`.

## Runtime secrets (already set in the shared Supabase project)
`GAUGE_BOT_TOKEN`, `GAUGE_CHAT_ID`, `GAUGE_WEBHOOK_SECRET`,
plus the shared `ANTHROPIC_API_KEY`, `GEMINI_API_KEY`, `SUPABASE_URL`,
`SUPABASE_SERVICE_ROLE_KEY`.

## Cleanup in the alfred repo (after this is live)
Once Gauge runs from here, remove it from the monorepo so there's one owner:
delete `_shared/minions/gauge.ts` + the `gauge` entry from `registry.ts`/`brains.ts`
(leave the generic `minion` function for Sensei). Gauge's data stays — it's in
the shared DB, not the repo.

## Notes
- Blueprint **photo** reads are not wired yet (text-first) — that's the next build.
- This is a fully independent codebase: change/add Gauge features here freely
  without any risk to Alfred or Sensei.
