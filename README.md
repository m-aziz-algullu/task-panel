# Task Panel

[![CI](https://github.com/m-aziz-algullu/task-panel/actions/workflows/ci.yml/badge.svg)](https://github.com/m-aziz-algullu/task-panel/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

**English** · [Türkçe](README.tr.md)

A self-hosted, single-user kanban board for your own tasks. Tags with your own colors, story points, a day and a due date on every task, scheduled routines that create tasks for you, and finished tasks that leave the board at midnight and land in a day-by-day archive. Optionally, a bundled AI agent works on the tasks you hand it, and a push notification tells you when it is done or needs you.

![Board](docs/screenshots/board-light.png)

| Dark mode | Task details | Completed, grouped by day | A scheduled routine |
| --- | --- | --- | --- |
| ![Board in dark mode](docs/screenshots/board-dark.png) | ![Task dialog](docs/screenshots/task-light.png) | ![Completed tasks](docs/screenshots/completed-dark.png) | ![Scheduled routine](docs/screenshots/routine-light.png) |

## Features

- **Board** with four fixed columns: Backlog, In Progress, Pending, Done. Drag and drop between and within columns (mouse, touch and keyboard).
- **Tasks** have a title, description, day, due date, story points (1, 2, 3, 5, 8, 13, 21) and tags. Cards show tags, the day, the due date (compact, e.g. *Nov 23*; the full date on hover), `#id` and points; open tasks past their day are highlighted. The card footer never breaks a date or the points badge in two: when space runs out, the dates and the `#id`/points group wrap as whole pieces.
- **Due dates:** every task has one (today by default; *Today*, *Tomorrow* and *In a week* are one click away). From two days before the deadline an open task's card shows an amber light next to the due date, and a red one once it has passed. Tasks created from routines are due on the day they are created, and the agent sees the due date in its prompt.
- **Rich text descriptions** (Jira-style): headings, bold/italic/underline/strike, text colors and highlights, bullet/numbered lists, checklists, quotes, code, links, tables and dividers. Markdown shortcuts (`# `, `- `, `[ ] `, `**bold**`…), a `/` quick-insert menu, `Ctrl+K` for links and `Ctrl`+click to open them.
- **Comments** on every task, from you, the agent and the system (e.g. why an agent run stopped).
- **Tags** with a name and any color; filter the board by tag or search text.
- **End of day:** tasks moved to Done stay on the board until midnight (in `APP_TIMEZONE`), then move to the **Completed** page, which lists them by day at full card size, for the last 7 or 30 days or a whole month. An open tab refreshes itself at midnight. Moving a task planned for another day to Done asks whether to record it on that day or move it to today.
- **Routines:** a last column on the board for recurring chores, each a title and Markdown notes. They aren't tasks, so they have no status, day or points. Give one a schedule (every day, chosen weekdays, or a cron expression, in `APP_TIMEZONE`) and Task Panel creates a task from it each time it's due, with the notes as its description; tick *Hand the task to the agent* and that task also goes to the agent with the default settings (e.g. a news summary every morning). Times missed while the server was down are not made up: you get one task, then the schedule carries on. *Create task now* runs a routine once without touching its schedule.
- **AI agent (optional):** the default Docker image bundles an [OpenClaw](https://openclaw.ai) agent that works on your tasks, running on your Claude subscription or a model provider's API key (see [Self-hosting](#self-hosting)).
  - **Hand to agent** in a task queues a run: the task moves to In Progress, the agent posts its report as a comment and moves the task on (to Pending by default). Each run has its own model, thinking level, time limit and token budget (Simple, Medium or Hard; a soft budget the agent keeps to, or a hard one Task Panel enforces). A run only counts as done when the agent's report says so; a report without its `RESULT:` line counts as stuck, so you take a look. Stopping a run, or deleting its task, also stops the agent in OpenClaw, even while the run is still starting. A run is never started twice: on a zero-downtime redeploy the new container leaves the old one's runs alone, and takes them over only if that container stops without finishing them.
  - Adding a tag you choose hands a task to the agent automatically. A comment on a task the agent has worked on continues the same conversation.
  - The **Agent** page shows the connection and Claude sign-in, holds the defaults (model, budgets, how many runs at once, where finished or stuck tasks go, standing instructions) and opens OpenClaw's own interface.
- **Push notifications:** turn them on per browser or phone in *Settings* and you get a notification when the agent finishes a task or stops and needs you (stuck, out of budget or time, failed), with the start of its report; clicking it opens the task. Standard Web Push (VAPID, no third-party account), with retries, so a notification survives a restart or a push service hiccup. See [Notifications](#notifications).
- **Backup and restore:** *Settings* downloads everything you made (tasks with their tags and comments, tags, routines and agent settings) as one JSON file, and restores the panel from such a file in one step. A restore replaces the board, keeps every `#id`, and waits until no agent run is active. Your account and agent run history aren't included.
- **English and Turkish** UI, picked from the browser language and switchable in the header.
- Light and dark mode.
- Keyboard shortcuts: `N` new task, `/` search, `Ctrl+Enter` save, `Esc` close. The task dialog closes only with its × button or `Esc`, so a stray click beside it never loses what you typed.
- **Single admin account, protected setup** (see below).

## Backup and restore

*Settings* downloads the whole panel as one JSON file and restores it from such a file.

![Settings page with backup and restore](docs/screenshots/settings-light.png)

While the backup downloads, the button shows a spinner: first *Preparing backup…* while the server builds the file, then *Downloading… 42%* as it arrives, and a short *Downloaded* with a check mark once the file is saved. If the download fails or the connection drops, the reason appears under the buttons and the button is ready to try again.

| Preparing | Done (dark mode) |
| --- | --- |
| ![Backup button while the backup is being prepared](docs/screenshots/backup-download-light.png) | ![Backup button after the download finished, dark mode](docs/screenshots/backup-download-dark.png) |

## Notifications

*Settings* → *Notifications* → *Turn on for this device* asks the browser for permission and subscribes it. From then on, when an agent run ends you get a notification on every device you turned on: *Agent finished: …* or *Agent needs you: …*, with the start of the agent's report or the reason it stopped. Clicking it opens the task on the board. A run you stop yourself doesn't notify. *Send a test* shows right away whether the push service accepts the notification, and the device list shows the last delivery or error per device.

![Notifications in Settings](docs/screenshots/notifications-light.png)

- Works in Chrome, Edge, Firefox and Safari (macOS) on any HTTPS address (or `localhost`). On iPhone and iPad, Safari only allows it for a site added to the Home Screen: *Share* → *Add to Home Screen*, open Task Panel from there, then turn notifications on.
- Nothing to configure: on first use the server generates a VAPID key pair and keeps it in the database, so it survives redeploys (it isn't part of backups). To manage the keys yourself, set `VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY` (`npx web-push generate-vapid-keys`). If the keys change, browsers subscribe again the next time the app is opened.
- Notifications are written to an outbox in the same database transaction that ends the run, then sent; a push service that is down or throttling is retried with backoff (up to 8 tries within a day). A device that unsubscribed or expired (404/410) is removed automatically.
- Apple's push service checks the VAPID contact address: by default it's the admin account's email. If that isn't a real address, set `VAPID_SUBJECT` (`mailto:you@example.com` or an `https://` URL).

## Scheduled routines

Give a routine a schedule and it creates its task when it's due. Here a news summary every morning at 07:30, handed straight to the agent; the routine card shows the schedule, and the routine itself the next and last run.

![Editing a routine's schedule](docs/screenshots/routine-schedule-light.png)

## The agent at work

A task handed to the agent (here through the *Agent* tag) gets a run; the agent posts its report as a comment and moves the task on. You can reply in the comments to continue the same conversation.

![The agent's report on a task](docs/screenshots/agent-run-light.png)

![Agent page](docs/screenshots/agent-light.png)

**OpenClaw's own interface** (Agent page → *Open OpenClaw's interface*) lets you talk to the agent directly, create more agents, and choose each agent's tools and skills.

| Chat in OpenClaw | Your agents |
| --- | --- |
| ![Chat in OpenClaw](docs/screenshots/openclaw-chat.png) | ![Agents in OpenClaw](docs/screenshots/openclaw-agents.png) |
| **An agent's tools** | **An agent's skills** |
| ![Agent tools](docs/screenshots/openclaw-tools.png) | ![Agent skills](docs/screenshots/openclaw-skills.png) |

## How sign-up works

There's exactly one account. On a fresh install the app has no users and:

1. On startup, the server prints a one-time **setup code** to its logs:
   ```
   ============================================================
    Task Panel setup: no admin account yet.
    Open /register and enter this setup code:

        K7PQ-3XMA-9WRT-H2CD
   ============================================================
   ```
2. Opening the app takes you to the **Setup** page, which asks for that code plus your name, email and password.
3. Once the admin account exists, the setup page and the sign-up action are closed for good. Only sign-in remains.

Only someone who can read the server logs can create the account, so a stranger who finds your URL before you do can't take it over. To pick the code yourself, set `SETUP_TOKEN`.

**Brute-force protection:** sign-in allows 10 failed attempts per IP and 50 per account within 15 minutes, then refuses further attempts (without checking the password) until the window passes. Setup codes are limited per IP the same way. Responses also send `Strict-Transport-Security`, so browsers stick to HTTPS once they've seen your domain over it.

<img src="docs/screenshots/setup.png" alt="Setup page" width="420">

## Quick start (local development)

Requires Node.js 24+.

```bash
npm install
npm run dev
```

Open http://localhost:3000 and use the setup code printed in the terminal. Without `DATABASE_URL`, development uses an embedded PostgreSQL ([PGlite](https://pglite.dev)) stored in `./.data/pglite`, so there's nothing else to install. To use a real Postgres, copy `.env.example` to `.env.local` and set `DATABASE_URL`.

```bash
npm run lint
npm run typecheck
npm test
```

`npm test` also runs the database tests in `tests/db/` (Server Actions, the agent run queue, the routine scheduler); they use an in-memory PGlite, so they need nothing installed either. CI runs lint, typecheck, tests and the build on every pull request.

The screenshots in this README come from `npm run screenshots`: it starts the app on a throwaway database, fills it with demo data and saves them to `docs/screenshots/` (it needs Playwright with Chromium; the agent and OpenClaw screenshots are taken by hand).

**Bundled OpenClaw agent (optional):** run `npm run agent:dev` in a second terminal. It installs the OpenClaw Gateway into `./.data/openclaw-runtime` once and starts it on `127.0.0.1:18799` with `./.data/openclaw` as its home, so your own `~/.openclaw` is never touched. To let it use your Claude subscription, sign in to Claude Code on your computer (`claude auth login`) and run `npm run agent:cli -- models auth login --provider anthropic --method cli --set-default`, then select Sonnet 5.5 with `npm run agent:cli -- config set agents.defaults.models.anthropic/claude-sonnet-5-5.agentRuntime.id claude-cli` and `npm run agent:cli -- models set anthropic/claude-sonnet-5-5`; the **Agent** page shows whether it worked.

To move to another OpenClaw release, run `npm run openclaw:upgrade -- <version>`: it updates the client packages and the Docker image's `OPENCLAW_VERSION` together, once that image is published. Dependabot leaves OpenClaw alone, since the two must match.

## Self-hosting

Production runs on **PostgreSQL only**: the server refuses to start without `DATABASE_URL`. Tables are created and migrated automatically on startup.

The default Docker image also runs a bundled [OpenClaw](https://openclaw.ai) Gateway in the same container as Task Panel:
- The Gateway is reachable only from inside the container (loopback) and generates its own token on first start. Only model provider keys and OpenClaw's own settings are passed on to it; `DATABASE_URL` and the app's other variables stay with Task Panel.
- OpenClaw's own web interface (Control UI: settings, sessions, agents, files) opens from the **Agent** page with **Open OpenClaw's interface**. It's served at `/openclaw/` on Task Panel's own address, only to a signed-in user; no SSH tunnel or extra port is needed. Settings Task Panel writes on every start (listed on that page) don't stick when changed there.
- The agent's memory, sessions, provider keys and skills live under `/data`. **Mount a volume at `/data`**, or they are reset on every deploy.
- Plan for at least 2 GB of RAM for this image.
- The agent's browser (Chromium) runs with `browser.noSandbox` and `--disable-dev-shm-usage`: Chromium's own sandbox needs privileges Docker doesn't grant, and Docker's `/dev/shm` is only 64 MB. The container and its unprivileged user still isolate it. To keep Chromium's sandbox instead, give the container `--cap-add=SYS_ADMIN` (or a seccomp profile that allows it) and set `TASKPANEL_BROWSER_SANDBOX=on`.
- To keep every model call small, the agent gets only the tools Task Panel's work needs (`tools.allow`: files, the shell, `web_search`, `web_fetch`, memory, goals, PDFs, images and skills; no browser, sessions, canvas or media generation), a few bundled skills (`skills.allowBundled`; skills you install are not affected), and a 150k-token context for Sonnet 5.5 and Opus 5.5 (`models.providers.anthropic.models[].contextTokens`), at which Claude Code compacts the conversation. These are written on every start; to give the agent more, change `managedConfig` in `docker/openclaw-bootstrap.mjs`.
- OpenClaw's own background model calls are turned off, since the agent only works when a task hands it work: the hourly heartbeat (`agents.defaults.heartbeat.every: 0m`), nightly dreaming (`plugins.entries.memory-core.config.dreaming.enabled`) and the utility model behind session titles, activity recaps and progress narration (`agents.defaults.utilityModel: ""`). With a Claude subscription each of these is a full Claude Code turn; the heartbeat also fills the main session's history, so even a "hello" there used to cost tens of thousands of tokens. Workspace files (`AGENTS.md`, `MEMORY.md`, …), which go into every system prompt, are capped at 8,000 characters each and 20,000 in all (`agents.defaults.bootstrapMaxChars`, `bootstrapTotalMaxChars`).
- The agent searches the web with OpenClaw's `web_search` and reads pages with `web_fetch`. Each start installs the Parallel plugin (`@openclaw/parallel-plugin`, same version as OpenClaw) if it's missing, and picks its key-free `parallel-free` search provider when no provider is set. A provider you choose yourself (`tools.web.search.provider`) is kept.
- If you don't want the agent, build the smaller image with `docker build --target plain .`, or set `TASKPANEL_AGENT=off`.

### Docker Compose

```bash
POSTGRES_PASSWORD=choose-a-password docker compose up -d
docker compose logs app   # the setup code is here
```

Then open http://localhost:3000. The `app-data` volume is mounted at `/data`.

### Dokploy

1. **Database:** *Create Service → Database → PostgreSQL*, deploy it, and copy its **Internal Connection URL**.
2. **App:** *Create Service → Application*, connect this repository, **Build Type: Dockerfile**.
3. **Environment:**
   ```
   DATABASE_URL=<internal connection URL from step 1>
   APP_TIMEZONE=Europe/Istanbul
   ```
4. **Volume:** under *Advanced → Volumes → Volume Mount*, add a volume named `task-panel-data` mounted at `/data`.
5. **Domain:** add one with **container port 3000** and HTTPS.
6. **Deploy**, open **Logs**, copy the setup code, and open your domain to create the admin account.

**Backups:** your tasks live in the Postgres volume on the server, the agent's data in the `task-panel-data` volume. In Dokploy, add an S3 destination (AWS S3, Cloudflare R2, Backblaze B2, …) under *Settings → S3 Destinations*, then schedule backups in the database's **Backups** tab, e.g. daily at `0 3 * * *`.

### Agent: sign in with your Claude account

The agent can run on your own Claude subscription through the official Claude Code CLI, without an API key. Do this once per server; the CLI and its login stay on the `/data` volume:

```bash
docker exec -it -u node <container> /srv/docker/agent-shell.sh
curl -fsSL https://claude.ai/install.sh | bash     # installs Claude Code under /data
claude auth login                                   # opens Anthropic's own sign-in
openclaw models auth login --provider anthropic --method cli --set-default
openclaw config set agents.defaults.models.anthropic/claude-sonnet-5-5.agentRuntime.id claude-cli
openclaw models set anthropic/claude-sonnet-5-5    # the agent runs on Sonnet 5.5
```

Each person signs in with their own account, and the sign-in always completes in Anthropic's flow; Task Panel never sees or stores Claude credentials. Subscription limits assume ordinary individual use; see Anthropic's [Claude Code legal and compliance](https://code.claude.com/docs/en/legal-and-compliance) page. For heavy, always-on use, set `ANTHROPIC_API_KEY` instead.

**Is the sign-in still valid?** OpenClaw's config only says a sign-in was set up; it can't tell whether Claude Code's OAuth session behind it can still be refreshed (it can't after a long pause, a password change or a sign-out). So the **Agent** page proves it with one tiny real message (**Check sign-in**, also run by itself when you open the page and nothing has proven the sign-in in the last 12 hours) and shows when it last worked. A task run that fails to authenticate marks the sign-in **expired** right away, says so in the task's comment, and the page shows what to do: open the agent shell and run `claude auth login` again, then press **Check sign-in**. The next run or check that gets an answer clears it. A sign-in nothing has proven yet shows as "Not verified yet" (never green), and a check that fails for another reason shows as a problem with the error.

### Environment variables

| Variable | Required | Description |
| --- | --- | --- |
| `DATABASE_URL` | In production | PostgreSQL connection string. |
| `APP_TIMEZONE` | No | IANA time zone that decides when a day ends. Default `Europe/Istanbul`. |
| `SETUP_TOKEN` | No | Your own setup code. If unset, one is generated and printed in the logs. |
| `DATABASE_POOL_SIZE` | No | Max Postgres connections. Default `5`. |
| `PGLITE_DIR` | No | Development only: where the embedded database is stored. |
| `TASKPANEL_AGENT` | No | `off` keeps the agent image from starting OpenClaw. |
| `TASKPANEL_BROWSER_SANDBOX` | No | `on` keeps Chromium's own sandbox for the agent's browser; the container then needs `SYS_ADMIN` or a matching seccomp profile. |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` | No | Web Push key pair (URL-safe base64, both or neither). If unset, one is generated and kept in the database. |
| `VAPID_SUBJECT` | No | Contact for push services: `mailto:` or `https://` URL. Default: `mailto:` the admin account's email. |
| `OPENCLAW_GATEWAY_TOKEN` | No | Pin the Gateway token yourself. If unset it is generated and kept in `/data/secrets`. |
| `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, … | No | Model provider keys, passed on to OpenClaw. |

Health check: `GET /api/health`.

## Tech stack

Next.js 16 (App Router, Cache Components, Server Actions), React 19, Tailwind CSS 4, Drizzle ORM, PostgreSQL, dnd-kit, TipTap, Web Push (`web-push`), and [OpenClaw](https://openclaw.ai) for the agent. Passwords are hashed with scrypt; sessions are random tokens stored as SHA-256 hashes.

## Project structure

```
src/app/[lang]/(panel)/        Board, Completed, Agent and Settings pages
src/app/[lang]/(auth)/         Setup (first admin), sign-in, sign-out
src/app/actions.ts             Server Actions for tasks, comments, tags, routines and agent runs
src/app/api/health/            Health check
src/app/api/backup/            Backup download and restore
src/app/api/push/              Push subscription, VAPID public key, test notification
src/app/manifest.ts            Web app manifest (Home Screen install, needed for push on iOS)
public/sw.js                   Service worker: shows push notifications, opens the task on click
src/app/api/agent/             Claude sign-in status and check, run options, Control UI session
docker/                        Container supervisor, bundled OpenClaw setup, Control UI proxy
scripts/agent-dev.mjs          OpenClaw Gateway for development
scripts/screenshots.mjs        Re-takes the README screenshots from demo data; fails if a card footer breaks
src/proxy.ts                   Locale redirects and session-cookie gate
src/i18n/                      Dictionaries (en, tr) and helpers
src/lib/db/                    Connection, schema, migrations
src/lib/session.ts             Session checks against the database
src/lib/auth.ts                Password hashing, session tokens
src/lib/setup*.ts              One-time setup code
src/lib/rate-limit*.ts         Sign-in attempt limits
src/lib/dates.ts               Time-zone-aware day math
src/lib/due-date.ts            When a card's due-date light turns on
src/lib/routine-schedule*.ts   Routine schedules (cron) and the loop that creates their tasks
src/lib/rich-text/             Description schema, checked on every save
src/lib/backup*.ts             Backup file shape and the all-or-nothing restore
src/lib/download.ts            File download with progress (backup button)
src/lib/agent/                 Agent run queue and worker, prompts, settings
src/lib/push/                  Web Push: VAPID keys, subscriptions, outbox and delivery loop, notification text
src/lib/openclaw/              Connection to the OpenClaw Gateway
src/components/                UI
tests/                         Unit tests; tests/db/ runs against a real (in-memory) database
```

Schema changes go in `src/lib/db/migrations.ts` as a new version; shipped versions are never edited.

## Contributing

A change is done when, in the same pull request, its tests are added or updated, both READMEs (English and Turkish) describe it (with fresh screenshots if the UI changed), `CLAUDE.md` follows any new convention, and the GitHub repository's About description and topics still match the app. The full checklist is in [CLAUDE.md](CLAUDE.md#definition-of-done).

## License

[MIT](LICENSE)
