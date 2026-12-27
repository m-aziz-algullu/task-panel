# Task Panel

[![CI](https://github.com/m-aziz-algullu/task-panel/actions/workflows/ci.yml/badge.svg)](https://github.com/m-aziz-algullu/task-panel/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

**English** · [Türkçe](README.tr.md)

A self-hosted kanban board where a small team and an AI agent work on the same tasks. The admin plans the work; employees open their own accounts, ask to take tasks on and move them along; and a bundled AI agent works on the tasks it is handed, on your Claude membership or on an API key from the provider you choose. Every task has tags with your own colors, story points, a day and a due date; scheduled routines create tasks for you; finished tasks leave the board at midnight and land in a day-by-day archive; and a push notification tells you when someone, or the agent, needs you.

![Board](docs/screenshots/board-light.png)

| Dark mode | Task details | Completed, grouped by day | A scheduled routine |
| --- | --- | --- | --- |
| ![Board in dark mode](docs/screenshots/board-dark.png) | ![Task dialog](docs/screenshots/task-light.png) | ![Completed tasks](docs/screenshots/completed-dark.png) | ![Scheduled routine](docs/screenshots/routine-light.png) |

## Features

- **Admin and employees:** everyone signs in with a username and a password. The first account is the admin's; whoever signs up after that is an employee. The admin plans, assigns and approves; employees work on their own tasks and ask for the rest. The board tells an employee without open tasks to talk to the admin. See [Admin and employees](#admin-and-employees).
- **Requests:** an employee asks to take on a task nobody has, or to have a task handed to the agent. The admin approves or rejects it on the **Requests** page or in the task itself; until then nothing about the task changes and the agent doesn't start.
- **Board** with four fixed columns: Backlog, In Progress, Pending, Done. Drag and drop between and within columns (mouse, touch and keyboard). An open page follows what the others and the agent do within a few seconds, without a reload.
- **Tasks** have a title, description, day, due date, story points (1, 2, 3, 5, 8, 13, 21), tags and one person who carries them out. Cards show tags, that person, the day, the due date (compact, e.g. *Nov 23*; the full date on hover), `#id` and points; open tasks past their day are highlighted. The card footer never breaks a date or the points badge in two: when space runs out, the dates and the `#id`/points group wrap as whole pieces.
- **Due dates:** every task has one (today by default; *Today*, *Tomorrow* and *In a week* are one click away). From two days before the deadline an open task's card shows an amber light next to the due date, and a red one once it has passed. Tasks created from routines are due on the day they are created, and the agent sees the due date in its prompt.
- **Rich text descriptions** (Jira-style): headings, bold/italic/underline/strike, text colors and highlights, bullet/numbered lists, checklists, quotes, code, links, tables and dividers. Markdown shortcuts (`# `, `- `, `[ ] `, `**bold**`…), a `/` quick-insert menu, `Ctrl+K` for links and `Ctrl`+click to open them.
- **Comments** on every task, from the people working on it, the agent and the system (e.g. why an agent run stopped).
- **Tags** with a name and any color; filter the board by person, tag or search text.
- **End of day:** tasks moved to Done stay on the board until midnight (in `APP_TIMEZONE`), then move to the **Completed** page, which lists them by day at full card size, for the last 7 or 30 days or a whole month. An open tab refreshes itself at midnight. Moving a task planned for another day to Done asks whether to record it on that day or move it to today.
- **Routines:** a last column on the board for recurring chores, each a title and Markdown notes. They aren't tasks, so they have no status, day or points. Give one a schedule (every day, chosen weekdays, or a cron expression, in `APP_TIMEZONE`) and Task Panel creates a task from it each time it's due, with the notes as its description; tick *Hand the task to the agent* and that task also goes to the agent with the default settings (e.g. a news summary every morning). Times missed while the server was down are not made up: you get one task, then the schedule carries on. *Create task now* runs a routine once without touching its schedule.
- **AI agent (optional):** the default Docker image bundles an [OpenClaw](https://openclaw.ai) agent that works on your tasks. It runs on your **Claude membership** or on an **API key**, and you switch between the two whenever you like; see [The agent's two methods](#the-agents-two-methods).
  - **Hand to agent** in a task queues a run: the task moves to In Progress, the agent posts its report as a comment and moves the task on (to Pending). Each run has its own model, thinking level, time limit and token budget (Simple, Medium or Hard; a soft budget the agent keeps to, or a hard one Task Panel enforces). A run only counts as done when the agent's report says so; a report without its `RESULT:` line counts as stuck, so you take a look. Stopping a run, or deleting its task, also stops the agent in OpenClaw, even while the run is still starting.
  - An admin's comment on a task the agent has worked on continues the same conversation.
  - The **Agent** page shows live which method is active, whether it works and what the agent is doing right now. That's also where you set up and switch methods and open OpenClaw's own interface.
- **Push notifications:** turn them on per browser or phone in *Settings* and you get a notification when the agent finishes a task or stops and needs you (stuck, out of budget or time, failed), with the start of its report. The admin also hears about new requests, and employees about the answer and about tasks assigned to them. Clicking one opens the task. Standard Web Push (VAPID, no third-party account), with retries, so a notification survives a restart or a push service hiccup. See [Notifications](#notifications).
- **Backup and restore:** *Settings* downloads everything you made (tasks with their tags and comments, tags, routines and agent settings) as one JSON file, and restores the panel from such a file in one step. A restore replaces the board, keeps every `#id`, and waits until no agent run is active. Who a task and a comment belong to is kept by username. Accounts, requests, API keys and agent run history aren't included.
- **English and Turkish** UI, picked from the browser language and switchable in the header.
- Light and dark mode.
- Keyboard shortcuts: `N` new task, `/` search, `Ctrl+Enter` save, `Esc` close. The task dialog closes only with its × button or `Esc`, so a stray click beside it never loses what you typed.
- **Protected setup, rate-limited sign-in** (see [How sign-up works](#how-sign-up-works)).

## Admin and employees

The server checks the role in every action and every request; hidden buttons are only there to keep the page tidy.

| | Admin | Employee |
| --- | --- | --- |
| See the board, the archive and the comments | Yes | Yes |
| Create, edit, assign and delete tasks; tags and routines | Yes | No |
| Change a task's status, comment on it | Every task | The tasks they carry out |
| Take a task on | Assigns it to anyone directly | Asks; the admin approves |
| Hand a task to the agent | Directly | Asks; the admin approves |
| Requests page | Answers everyone's | Follows and withdraws their own |
| Team page, Agent page, backups | Yes | No |

An employee opens a task and asks for it, or for the agent to do it:

![An employee asks to take a task on or to have it handed to the agent](docs/screenshots/agent-request-light.png)

The admin finds what waits on the **Requests** page, on the card and in the task, and answers with one click. Giving a task to someone answers every open request to take it on.

| Requests | Team |
| --- | --- |
| ![Requests page](docs/screenshots/requests-light.png) | ![Team page](docs/screenshots/team-light.png) |

On the **Team** page the admin sees who joined and what they have on their plate, copies the sign-up address, and closes or reopens accounts. Closing one signs that person out on every device; their unfinished tasks become unassigned and their waiting requests are closed. Finished work and comments keep their name.

## Backup and restore

*Settings* downloads the whole panel as one JSON file and restores it from such a file.

![Settings page with backup and restore](docs/screenshots/settings-light.png)

While the backup downloads, the button shows a spinner: first *Preparing backup…* while the server builds the file, then *Downloading… 42%* as it arrives, and a short *Downloaded* with a check mark once the file is saved. If the download fails or the connection drops, the reason appears under the buttons and the button is ready to try again.

| Preparing | Done (dark mode) |
| --- | --- |
| ![Backup button while the backup is being prepared](docs/screenshots/backup-download-light.png) | ![Backup button after the download finished, dark mode](docs/screenshots/backup-download-dark.png) |

## Notifications

*Settings* → *Notifications* → *Turn on for this device* asks the browser for permission and subscribes it. From then on, when an agent run ends you get a notification on every device you turned on: *Agent finished: …* or *Agent needs you: …*, with the start of the agent's report or the reason it stopped. It goes to the admin and to whoever carries the task out. A new request notifies the admin; the answer, or a task assigned to someone, notifies that person. Clicking a notification opens the task on the board. A run you stop yourself doesn't notify. *Send a test* shows right away whether the push service accepts the notification, and the device list shows the last delivery or error per device.

![Notifications in Settings](docs/screenshots/notifications-light.png)

- Works in Chrome, Edge, Firefox and Safari (macOS) on any HTTPS address (or `localhost`). On iPhone and iPad, Safari only allows it for a site added to the Home Screen: *Share* → *Add to Home Screen*, open Task Panel from there, then turn notifications on.
- Nothing to configure: on first use the server generates a VAPID key pair and keeps it in the database, so it survives redeploys (it isn't part of backups). To manage the keys yourself, set `VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY` (`npx web-push generate-vapid-keys`). If the keys change, browsers subscribe again the next time the app is opened.
- Notifications are written to an outbox in the same database transaction that ends the run, then sent; a push service that is down or throttling is retried with backoff (up to 8 tries within a day). A device that unsubscribed or expired (404/410) is removed automatically.
- Push services get a contact address with every notification (VAPID's *subject*), and Apple's refuses made-up ones. By default it's this project's page (or the admin's email, for an account from before usernames); set `VAPID_SUBJECT` to give your own (`mailto:you@example.com` or an `https://` URL).

## Scheduled routines

Give a routine a schedule and it creates its task when it's due. Here a news summary every morning at 07:30, handed straight to the agent; the routine card shows the schedule, and the routine itself the next and last run.

![Editing a routine's schedule](docs/screenshots/routine-schedule-light.png)

## The agent's two methods

The **Agent** page has the two methods side by side: the API key on the left, the Claude membership on the right. Both can be set up, one is active, and one click switches to the other; the band on top of each card says whether that method is active or inactive. A new installation starts on the API key: once one is saved, the agent is ready to work. The top of the page always says which one is active, with which model, whether it works, and which task the agent is on; it follows changes by itself.

![Agent page with the active method, the API key and the Claude membership](docs/screenshots/agent-light.png)

- **Claude membership:** the agent works with your own Claude account through Claude Code, within your plan's limits. You sign in once in a terminal; the page lists the steps ([more below](#agent-sign-in-with-your-claude-account)).
- **API key:** pick the provider, paste its key, pick the model, and press *Save and test*. The model list is the provider's own; one that isn't listed can be typed in. Task Panel hands the key to OpenClaw and doesn't store it, show it or put it in backups.
  - **Cloud:** DeepSeek, OpenAI (ChatGPT), Anthropic (Claude), Google (Gemini), xAI (Grok), Mistral, OpenRouter, Alibaba (Qwen), Baidu Qianfan, Baseten, BytePlus ModelArk, Cerebras, Chutes, Cohere, Featherless, Fireworks AI, Groq, Hugging Face, LongCat, Meta, MiniMax, Moonshot AI (Kimi), Novita AI, NVIDIA, Ollama Cloud, OpenCode Go, OpenCode Zen, Together AI, Venice AI, Vercel AI Gateway, Volcengine (Doubao), Xiaomi (MiMo) and Z.ai (GLM).
  - **On your own computer or server:** Ollama, LM Studio, vLLM, SGLang, or anything else that speaks OpenAI's API (llama.cpp, LocalAI, a company gateway…), with or without a key.

**It only says "Working" after a real answer.** A setting can't tell a dead sign-in or an empty account from a good one, so a connection is saved, and a method switched to, only once the model has answered a tiny test message. *Test* repeats that any time, and the active method is tested by itself when you open the page and nothing has shown in the last 12 hours that it works. What goes wrong is told apart: not signed in, sign-in expired, key refused, out of credit, limit reached, model not found, unreachable. A run that hits one of these says so in the task's comments, with what to do, and the page shows it right away.

**Switching never breaks a task.** A run takes the active method when it starts, so tasks waiting in the queue follow a switch and the one being worked on finishes where it started. If you comment on a task after a switch, the agent starts a new conversation with the whole task and its comments, since a conversation stays with the method and provider it began on.

## The agent at work

A task handed to the agent gets a run; the agent posts its report as a comment and moves the task on. The admin can reply in the comments to continue the same conversation.

![The agent's report on a task](docs/screenshots/agent-run-light.png)

**OpenClaw's own interface** (Agent page → *Open OpenClaw's interface*) lets you talk to the agent directly, create more agents, and choose each agent's tools and skills.

| Chat in OpenClaw | Your agents |
| --- | --- |
| ![Chat in OpenClaw](docs/screenshots/openclaw-chat.png) | ![Agents in OpenClaw](docs/screenshots/openclaw-agents.png) |
| **An agent's tools** | **An agent's skills** |
| ![Agent tools](docs/screenshots/openclaw-tools.png) | ![Agent skills](docs/screenshots/openclaw-skills.png) |

## How sign-up works

On a fresh install the app has no users, and only the person who runs the server can create the first account, the admin's:

1. On startup, the server prints a one-time **setup code** to its logs:
   ```
   ============================================================
    Task Panel setup: no admin account yet.
    Open /register and enter this setup code:

        K7PQ-3XMA-9WRT-H2CD
   ============================================================
   ```
2. Opening the app takes you to the **Setup** page, which asks for that code plus your name, a username and a password.
3. Once the admin account exists, the same address becomes the **sign-up** page: anyone who opens it can create an employee account. There is only one admin.

A stranger who finds your URL before you do can't take the panel over, since the setup code is only in the server logs. To pick the code yourself, set `SETUP_TOKEN`. After that, whoever knows the address can sign up and read the board, so close accounts you don't recognize on the **Team** page.

| Setup (the admin) | Sign-up (employees) |
| --- | --- |
| ![Setup page](docs/screenshots/setup.png) | ![Sign-up page](docs/screenshots/sign-up.png) |

**Brute-force protection:** sign-in allows 10 failed attempts per IP and 50 per account within 15 minutes, then refuses further attempts (without checking the password) until the window passes. Setup codes are limited per IP the same way, and one IP can open at most 30 accounts in that time. Responses also send `Strict-Transport-Security`, so browsers stick to HTTPS once they've seen your domain over it.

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

`npm test` also runs the database tests in `tests/db/` (Server Actions, roles and requests, the agent's connection and run queue, the routine scheduler); they use an in-memory PGlite, so they need nothing installed either. CI runs lint, typecheck, tests and the build on every pull request.

The screenshots in this README come from `npm run screenshots`: it starts the app on a throwaway database, fills it with demo data and saves them to `docs/screenshots/` (it needs Playwright with Chromium; the agent and OpenClaw screenshots are taken by hand).

**Bundled OpenClaw agent (optional):** run `npm run agent:dev` in a second terminal. It installs the OpenClaw Gateway into `./.data/openclaw-runtime` once and starts it on `127.0.0.1:18799` with `./.data/openclaw` as its home, so your own `~/.openclaw` is never touched. Then set up a method on the **Agent** page: paste a provider's API key, or sign in to Claude Code on your computer (`claude auth login`; on Linux and macOS `HOME="$PWD/.data/openclaw" claude auth login`, since that's the Gateway's home) and press *Test* under *Claude membership*.

To move to another OpenClaw release, run `npm run openclaw:upgrade -- <version>`: it updates the client packages and the Docker image's `OPENCLAW_VERSION` together, once that image is published. Dependabot leaves OpenClaw alone, since the two must match.

## Self-hosting

Production runs on **PostgreSQL only**: the server refuses to start without `DATABASE_URL`. Tables are created and migrated automatically on startup.

The default Docker image also runs a bundled [OpenClaw](https://openclaw.ai) Gateway in the same container as Task Panel:
- The Gateway is reachable only from inside the container (loopback) and generates its own token on first start. It starts after Task Panel, so the agent is ready about a minute after the container; the **Agent** page shows when. Only model provider keys and OpenClaw's own settings are passed on to it from the environment; `DATABASE_URL` and the app's other variables stay with Task Panel.
- OpenClaw's own web interface (Control UI: settings, sessions, agents, files) opens from the **Agent** page with **Open OpenClaw's interface**. It's served at `/openclaw/` on Task Panel's own address, only to the signed-in admin; no SSH tunnel or extra port is needed. Settings Task Panel writes on every start (listed on that page) don't stick when changed there.
- The agent's memory, sessions, API keys, Claude sign-in and skills live under `/data`. **Mount a volume at `/data`**, or they are reset on every deploy.
- Plan for at least 2 GB of RAM for this image.
- The agent's browser (Chromium) runs with `browser.noSandbox` and `--disable-dev-shm-usage`: Chromium's own sandbox needs privileges Docker doesn't grant, and Docker's `/dev/shm` is only 64 MB. The container and its unprivileged user still isolate it. To keep Chromium's sandbox instead, give the container `--cap-add=SYS_ADMIN` (or a seccomp profile that allows it) and set `TASKPANEL_BROWSER_SANDBOX=on`.
- To keep every model call small, the agent gets only the tools Task Panel's work needs (`tools.allow`: files, the shell, `web_search`, `web_fetch`, memory, goals, PDFs, images and skills; no browser, sessions, canvas or media generation), a few bundled skills (`skills.allowBundled`; skills you install are not affected), and a 150k-token context for Sonnet 5.5 and Opus 5.5 (`models.providers.anthropic.models[].contextTokens`), at which Claude Code compacts the conversation. These are written on every start; to give the agent more, change `managedConfig` in `docker/openclaw-bootstrap.mjs`.
- OpenClaw's own background model calls are turned off, since the agent only works when a task hands it work: the hourly heartbeat (`agents.defaults.heartbeat.every: 0m`), nightly dreaming (`plugins.entries.memory-core.config.dreaming.enabled`) and the utility model behind session titles, activity recaps and progress narration (`agents.defaults.utilityModel: ""`). With a Claude membership each of these is a full Claude Code turn; the heartbeat also fills the main session's history, so even a "hello" there used to cost tens of thousands of tokens. Workspace files (`AGENTS.md`, `MEMORY.md`, …), which go into every system prompt, are capped at 8,000 characters each and 20,000 in all (`agents.defaults.bootstrapMaxChars`, `bootstrapTotalMaxChars`).
- The agent searches the web with OpenClaw's `web_search` and reads pages with `web_fetch`. Each start installs the Parallel plugin (`@openclaw/parallel-plugin`, same version as OpenClaw) if it's missing, and picks its key-free `parallel-free` search provider when no provider is set. A provider you choose yourself (`tools.web.search.provider`) is kept.
- If you don't want the agent, build the smaller image with `docker build --target plain .`, or set `TASKPANEL_AGENT=off`.

### Docker Compose

```bash
POSTGRES_PASSWORD=choose-a-password docker compose up -d
docker compose logs app   # the setup code is here
```

Then open http://localhost:3000. The `app-data` volume is mounted at `/data`. The file also lets the container reach a model server on the same machine as `http://host.docker.internal:<port>` (see [A model on your own computer](#agent-a-model-on-your-own-computer)).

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

The agent can run on your own Claude membership through the official Claude Code CLI, without an API key. Do this once per server; the CLI and its login stay on the `/data` volume:

```bash
docker exec -it -u node <container> /srv/docker/agent-shell.sh
curl -fsSL https://claude.ai/install.sh | bash     # installs Claude Code under /data
claude auth login                                   # opens Anthropic's own sign-in
```

Then press *Test* under *Claude membership* on the **Agent** page. The page lists the same steps, and the model is chosen there too.

You sign in with your own account, and the sign-in always completes in Anthropic's flow; Task Panel never sees or stores Claude credentials. Subscription limits assume ordinary individual use; see Anthropic's [Claude Code legal and compliance](https://code.claude.com/docs/en/legal-and-compliance) page. For heavy, always-on use, switch to an API key.

A sign-in can end (after a long pause, a password change or a sign-out). The run that notices says so in its task's comments, and the **Agent** page shows *Sign-in needed*: open the agent shell, run `claude auth login` again and press *Test*. If you don't want to wait for that, or your plan's limit is reached, switch to the API key.

### Agent: API key

On the **Agent** page, under *API key*: choose the provider, paste the key (*Create a key* opens the provider's own page), choose a model, press *Save and test*, then *Switch to this*. Some providers are OpenClaw plugins, which are installed the first time you use them; that takes about half a minute.

Keys set as environment variables (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, …) reach OpenClaw as well; for those you only choose the provider and the model.

### Agent: a model on your own computer

Choose Ollama, LM Studio, vLLM, SGLang or *Another OpenAI-compatible server* and enter its address. Two things to know:

- Task Panel runs in a container, where `localhost` is the container itself. With the Compose file here, a server on the same machine is at `http://host.docker.internal:11434` (Ollama's port). On Dokploy, use the machine's address on your network instead.
- The model server has to accept connections from outside itself: for Ollama on Linux, start it with `OLLAMA_HOST=0.0.0.0`.

The model has to support tool calls, and its context should be at least 32k tokens: the agent's own instructions and tools take up a good part of it.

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
| `VAPID_SUBJECT` | No | Contact for push services: `mailto:` or `https://` URL. Default: this project's page. |
| `OPENCLAW_GATEWAY_TOKEN` | No | Pin the Gateway token yourself. If unset it is generated and kept in `/data/secrets`. |
| `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, … | No | Model provider keys, passed on to OpenClaw. Usually not needed: paste keys on the **Agent** page instead. |

Health check: `GET /api/health`.

## Tech stack

Next.js 16 (App Router, Cache Components, Server Actions), React 19, Tailwind CSS 4, Drizzle ORM, PostgreSQL, dnd-kit, TipTap, Web Push (`web-push`), and [OpenClaw](https://openclaw.ai) for the agent. Passwords are hashed with scrypt; sessions are random tokens stored as SHA-256 hashes.

## Project structure

```
docs/analiz-ve-tasarim.md      Analysis and design document (in Turkish): requirements, use cases, ER, architecture and sequence diagrams
src/app/[lang]/(panel)/        Board, Completed, Requests, Team, Agent and Settings pages
src/app/[lang]/(auth)/         Setup (the admin), sign-up (employees), sign-in, sign-out
src/app/actions.ts             Server Actions for tasks, comments, tags, routines, requests, accounts and agent runs
src/app/api/health/            Health check
src/app/api/backup/            Backup download and restore
src/app/api/push/              Push subscription, VAPID public key, test notification
src/app/manifest.ts            Web app manifest (Home Screen install, needed for push on iOS)
public/sw.js                   Service worker: shows push notifications, opens the task on click
src/app/api/updates/           What open pages poll to follow each other's changes
src/app/api/agent/             Setting up, testing and switching the agent's method, run options, Control UI session
docker/                        Container supervisor, bundled OpenClaw setup, Control UI proxy
scripts/agent-dev.mjs          OpenClaw Gateway for development
scripts/screenshots.mjs        Re-takes the README screenshots from demo data; fails if a card footer breaks
src/proxy.ts                   Locale redirects and session-cookie gate
src/i18n/                      Dictionaries (en, tr) and helpers
src/lib/db/                    Connection, schema, migrations
src/lib/session.ts             Session checks against the database
src/lib/permissions.ts         Who may do what, for the server and the UI
src/lib/requests.ts            Requests, their approval, and assigning tasks
src/lib/team.ts                The team list, closing and reopening accounts
src/lib/live.ts                One version for everything the pages show
src/lib/auth.ts                Password hashing, session tokens
src/lib/setup*.ts              One-time setup code
src/lib/rate-limit*.ts         Sign-in attempt limits
src/lib/dates.ts               Time-zone-aware day math
src/lib/due-date.ts            When a card's due-date light turns on
src/lib/routine-schedule*.ts   Routine schedules (cron) and the loop that creates their tasks
src/lib/rich-text/             Description schema, checked on every save
src/lib/backup*.ts             Backup file shape and the all-or-nothing restore
src/lib/download.ts            File download with progress (backup button)
src/lib/agent/                 Agent run queue and worker, prompts; providers, connection and its tests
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
