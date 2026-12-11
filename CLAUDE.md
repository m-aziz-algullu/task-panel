# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

@AGENTS.md

Task Panel is a self-hosted, single-user kanban board (Next.js 16 App Router, React 19, Drizzle on PostgreSQL, Tailwind 4) with an optional bundled OpenClaw agent that works on tasks. Requires Node.js 24+.

## Commands

```bash
npm run dev            # dev server on :3000; uses embedded PGlite in ./.data/pglite when DATABASE_URL is unset
npm run agent:dev      # (second terminal, optional) local OpenClaw Gateway on 127.0.0.1:18799, home in ./.data/openclaw
npm run agent:cli -- … # run the openclaw CLI against that local gateway
npm run openclaw:upgrade -- <version>  # bump OpenClaw client packages + Dockerfile image together (Dependabot ignores them)
npm run lint
npm run typecheck      # next typegen && tsc --noEmit
npm test               # vitest run (tests/**/*.test.ts)
npx vitest run tests/dates.test.ts        # one file
npx vitest run -t "name of the test"      # one test by name
npm run build
npm run screenshots    # re-take the README screenshots from demo data (needs Playwright + Chromium)
```

CI (`.github/workflows/ci.yml`) runs lint, typecheck, test and build in that order.

On a fresh database the server prints a one-time setup code to the logs; `/register` needs it to create the only (admin) account. `SETUP_TOKEN` pins it. `.env.example` lists every env var.

`README.md` and `README.tr.md` are translations of each other; change both together.

## Definition of done

Every feature or behavior change ships, in the same PR, with all of the following. A PR that misses one is not done; check each item before opening or updating it.

1. **Tests.** Add or update tests for the changed behavior. Pure logic goes in `tests/*.test.ts`; anything that reads or writes the database (Server Actions, the agent run queue, the routine scheduler, backup/restore) gets a test in `tests/db/` against the in-memory PGlite (see "Tests" below). A bug fix comes with a test that fails without it.
2. **README.md and README.tr.md.** Update the feature list, setup, env vars and project structure where they changed, in both languages. If the UI changed, run `npm run screenshots` and commit the new images; add a screenshot for a new page or dialog to the script. The agent/OpenClaw screenshots are taken by hand: say in the PR if they are now out of date.
3. **CLAUDE.md.** Update it when a convention, command or architectural rule changes.
4. **GitHub About.** If the change adds or removes a headline feature, update the repository's About description and topics (`gh repo edit m-aziz-algullu/task-panel --description "…" --add-topic …`) and keep `package.json`'s `description` matching. Without access, put the exact text in the PR description for the owner to paste.
5. **CI green.** `npm run lint`, `npm run typecheck`, `npm test` and `npm run build` all pass (CI runs them in that order on every PR).

The PR template (`.github/pull_request_template.md`) repeats this list as a checklist; fill it in.

## Tests

`tests/*.test.ts` import only pure modules (no `import "server-only"`), plus `docker/openclaw-bootstrap.mjs` and `docker/control-ui-proxy.mjs`; `public/sw.js` is run in a fake service worker global (`node:vm`). `tests/db/*.test.ts` run server code against a real database: each file sets `PGLITE_DIR=memory://` in `vi.hoisted` (so `getDb()` builds an in-memory PGlite with every migration applied), mocks `server-only`, `next/cache`, `next/server`, `@/lib/session` and the OpenClaw connection/worker, and calls `resetDb()` from `tests/db/helpers.ts` in `beforeEach`. Add new tables to `TABLES` there.

## Architecture

**Routing and i18n.** Every page lives under `src/app/[lang]/` (`en`, `tr`). `src/proxy.ts` (Next 16's replacement for middleware) adds the locale prefix to bare paths and does an optimistic cookie-only auth redirect; the real session check happens against the DB in every data read and Server Action via `requireSession()` (`src/lib/session.ts`). Server Components get strings from `getI18n()` (`src/i18n/server.ts`, uses `next/root-params`, so it fails in Client Components); Client Components use the `I18nProvider` context from `src/i18n/client.tsx`. `dictionaries/tr.ts` defines the `Dictionary` type, so every new key must be added to both `tr.ts` and `en.ts`. Imports use the `@/` alias for `src/` (tsconfig and vitest).

**Auth.** Login and register actions live in `src/app/[lang]/(auth)/actions.ts`. Attempts are rate limited per IP in the `auth_attempts` table (`rate-limit.ts`, pure rules in `rate-limit-rules.ts`); an attempt is recorded before it is checked, and blocked attempts are refused before any password or code is compared.

**Data layer.** `getDb()` (`src/lib/db/index.ts`) is a global, lazily created connection that applies migrations on first use: `postgres` when `DATABASE_URL` is set, PGlite otherwise (dev only; production refuses to start without `DATABASE_URL`). Migrations are raw SQL in `src/lib/db/migrations.ts`, applied in order under an advisory lock. Never edit a shipped entry; append a new version and keep `schema.ts` in sync by hand (there is no drizzle-kit). Reads are in `src/lib/data.ts`; all panel mutations are Server Actions in `src/app/actions.ts` (zod-validated, end with `refresh()`). Server Actions run one at a time, so anything that polls (e.g. `api/tasks/[id]/activity`, which the task dialog polls while a run is active) is a route handler instead; route handlers check the session with `getCurrentUser()`. `api/health` is the unauthenticated liveness probe and deliberately never touches the DB. `cacheComponents` is on, so DB reads call `connection()` first and use the DB clock (`sql\`now()\``) instead of `new Date()` where prerendering could happen.

**Days and ordering.** A "day" is computed in `APP_TIMEZONE` (`getClock()` in `data.ts`, helpers in `dates.ts`). Task cards show days with `formatShortDay` (no weekday) and the full date in the tooltip; every footer item is a `data-card-chip` that never wraps inside, and `npm run screenshots` fails if one breaks or overflows its card (also at a forced 14px footer). Done tasks stay on the board until midnight, then appear on `/completed`; open tabs refresh themselves at the rollover (`use-day-rollover.ts`). Card order is a float `position` per column (`task-status.ts`, `ordering.ts`).

**Routines.** Recurring chores in their own `routines` table (title + markdown body), shown as a last, non-draggable column on the board (`src/components/routines.tsx`). They are not tasks: no status, position or tags. A routine may have a schedule (daily / weekly / cron, `routine-schedule.ts`, pure; evaluated on the wall clock of `APP_TIMEZONE`) stored with a precomputed `next_run_at`. `routine-scheduler.ts` is an in-process loop, started at boot whether or not the agent is on, that locks due rows (`FOR UPDATE SKIP LOCKED`), creates the task (and, with `hand_to_agent`, queues a `routine` run) and advances `next_run_at` in one transaction; missed occurrences are not made up. Saving a routine only recomputes `next_run_at` when the schedule changed.

**Rich text.** Task descriptions are TipTap documents (`src/lib/rich-text/`, editor in `src/components/rich-text/`). `document.ts` validates every save on the server against the schema from `extensions.ts`, the palette in `marks.ts` and `isAllowedHref`, so a new extension, mark or color must be added there too or saves will reject it.

**Push notifications.** Web Push with VAPID (`web-push` builds the encrypted request, `fetch` sends it), in `src/lib/push/`. `finalizeRun` queues the notification inside the transaction that ends the run, in a savepoint (`queueRunEndPush`), so a run that ends always has one and a push problem never stops a run from ending; every outcome except `aborted` notifies. `push_deliveries` is an outbox, one row per notification and browser; `dispatcher.ts` is an in-process loop (started at boot, poked after a run ends) that claims due rows with a lease (`FOR UPDATE SKIP LOCKED`), deletes them once delivered, drops the subscription on 404/410, retries 408/429/5xx/network errors with backoff (honouring `Retry-After`, `MAX_PUSH_ATTEMPTS`, one-day TTL) and records the last error on the subscription for the Settings page. VAPID keys come from `VAPID_PUBLIC_KEY`/`VAPID_PRIVATE_KEY` or are generated once into `app_settings` (`push.vapid`, never in backups); a subscription made with another key is dropped, and `PushSync` in the panel layout resubscribes the browser. Subscriptions go through route handlers under `api/push` (not Server Actions) because the service worker calls them on `pushsubscriptionchange`; they check the session and same-origin (`src/lib/http.ts`). Notification text is rendered per subscription in its stored locale (`notification.ts`, keys under `push.*`). `public/sw.js` shows the notification and opens `/<lang>?task=<id>`, which the board turns into an open task dialog. `src/app/manifest.ts` exists so iOS can install the app (it only allows push for Home Screen apps); there is no offline caching.

**Startup.** `src/instrumentation-node.ts` connects to the DB, prints the setup code, starts the routine scheduler and the push dispatcher, and if the agent is enabled warms the Gateway connection and starts the agent worker.

**Agent (OpenClaw).** `src/lib/openclaw/` connects to the Gateway (token from env or `.data/secrets` in dev). `src/lib/agent/`:
- `runs.ts`: `agent_runs` rows act as a DB-backed queue (enqueue / claim / finalize).
- `worker.ts`: an in-process polling loop that claims queued runs, sends prompts (`prompt.ts`), waits on the Gateway, enforces token and time limits, posts results as task comments, and moves the task's status. A run can be stopped or its task deleted at any moment, so every write after a Gateway call is conditional on the run still being `running` (`markRunStarted`, `finalizeRun`), and whoever finds the run gone aborts the OpenClaw turn. A running run is leased to one worker (`lease_owner`, `lease_expires_at`, `RUN_LEASE_SECONDS`, DB clock): each worker has its own id, renews its runs' leases every tick, and another worker takes a run over (`adoptRun`) only once its lease has lapsed, since on a start-first redeploy two processes share the queue. Every worker write (`requeueRun`, `markRunStarted`, `updateRun`, `finalizeRun` with an owner) requires holding the lease; a worker that lost it stops quietly, aborting only a turn it started itself. The user's stop calls `finalizeRun` without an owner. A report without a `RESULT:` line counts as `blocked`. `tests/db/worker.test.ts` drives the worker against a fake Gateway (`gatewayRequest` mocked, `worker.idle()` waits for it to settle).
- `auto.ts`: adding the agent tag to a task enqueues a run.
- `continue.ts` / `continuation.ts`: a user comment on an agent task continues the same OpenClaw session unless it has grown too big.
- `settings.ts` / `settings-shape.ts`: agent settings, stored as JSON under one key in `app_settings`; edited on the `/agent` page.
- `claude-auth.ts` / `claude-status.ts` plus `api/agent/claude`: how OpenClaw reaches Claude (subscription or API key), as shown in the UI; Task Panel never sees the credentials. OpenClaw's config can't tell a dead Claude Code OAuth session from a live one (a CLI sign-in always looks connected), so the status is corrected by the last real turn, stored as `agent.claudeHealth` in `app_settings` (`claude-health.ts`): a run whose error `isClaudeAuthError` matches marks it expired (and gets the `systemClaudeSignIn` comment), an answered run marks it working, and `api/agent/claude/check` (a route handler, since it waits on a turn) proves it with one tiny `sessions.create` turn on the runs' agent and model, then deletes that session. Never report a sign-in as working from config alone. `api/agent/options` serves what the run panel offers: the Gateway's agents and configured models, plus the defaults.

Files named `*-shape.ts` (and other modules without `import "server-only"`) are pure and safe for Client Components and unit tests; server modules are tested from `tests/db/` (see "Tests").

**Docker.** The default image runs `docker/supervisor.mjs`, which starts the OpenClaw Gateway (loopback only, as user `node`, home on `/data`) and the Next standalone server (as `nextjs`) in one container. `docker/openclaw-bootstrap.mjs` rewrites the Gateway's managed config on every start (allowed tools, bundled skills, context limits, workspace-file limits, web search provider) and turns off OpenClaw's own background model calls (heartbeat, dreaming, utility model), since with a Claude subscription each is a full Claude Code turn; token problems belong there, not in more prompt text. The app's env never reaches the Gateway. On a start-first redeploy (Dokploy) the old container's Gateway still owns `/data` and OpenClaw refuses config writes until it stops, so the supervisor starts the app first and retries the config write in the background before starting the Gateway; keep the OpenClaw CLI calls async, since the proxy shares that process. With the agent on, the public port belongs to `docker/control-ui-proxy.mjs`: it passes everything to Next (moved to 127.0.0.1:3001, headers untouched) except `/openclaw`, `/__openclaw__` and every WebSocket, which go to the Gateway's Control UI once `/api/agent/control-ui/session` confirms the session; to the Gateway those requests look local (forwarded headers stripped, Host/Origin rewritten), so the proxy's session and same-origin checks are the only gate. `/api/agent/control-ui` hands the token over in a `#token=` fragment. `docker build --target plain .` builds the image without the agent; `TASKPANEL_AGENT=off` disables it at runtime. `next.config.ts` keeps PGlite and the OpenClaw/`ws` packages unbundled and traced in whole; keep that when adding similar runtime-resolved deps.
