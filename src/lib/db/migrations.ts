// Ordered schema migrations, applied once each on startup. Never edit a shipped
// entry; append a new one instead.

export const MIGRATIONS: { version: number; statements: string[] }[] = [
  {
    version: 1,
    statements: [
      `CREATE TABLE tags (
        id serial PRIMARY KEY,
        name text NOT NULL UNIQUE,
        color text NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now()
      )`,
      `CREATE TABLE tasks (
        id serial PRIMARY KEY,
        title text NOT NULL,
        description text NOT NULL DEFAULT '',
        status text NOT NULL CHECK (status IN ('backlog', 'in_progress', 'pending', 'done')),
        story_points integer,
        day date NOT NULL,
        position double precision NOT NULL DEFAULT 0,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        completed_at timestamptz
      )`,
      `CREATE INDEX tasks_status_idx ON tasks (status, position)`,
      `CREATE INDEX tasks_completed_at_idx ON tasks (completed_at)`,
      `CREATE TABLE task_tags (
        task_id integer NOT NULL REFERENCES tasks (id) ON DELETE CASCADE,
        tag_id integer NOT NULL REFERENCES tags (id) ON DELETE CASCADE,
        PRIMARY KEY (task_id, tag_id)
      )`,
      `CREATE INDEX task_tags_tag_idx ON task_tags (tag_id)`,
    ],
  },
  {
    version: 2,
    statements: [
      `CREATE TABLE users (
        id serial PRIMARY KEY,
        name text NOT NULL,
        email text NOT NULL UNIQUE,
        password_hash text NOT NULL,
        role text NOT NULL DEFAULT 'admin',
        created_at timestamptz NOT NULL DEFAULT now()
      )`,
      // id is the SHA-256 of the cookie token, so a leaked table can't be replayed.
      `CREATE TABLE sessions (
        id text PRIMARY KEY,
        user_id integer NOT NULL REFERENCES users (id) ON DELETE CASCADE,
        expires_at timestamptz NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now()
      )`,
      `CREATE INDEX sessions_user_idx ON sessions (user_id)`,
    ],
  },
  {
    version: 3,
    statements: [
      // Small key/value store; holds the one-time setup code until the admin exists.
      `CREATE TABLE app_settings (
        key text PRIMARY KEY,
        value text NOT NULL
      )`,
    ],
  },
  {
    version: 4,
    statements: [
      // Failed (and in-flight) sign-in attempts per IP / account, for rate limiting.
      `CREATE TABLE auth_attempts (
        id serial PRIMARY KEY,
        key text NOT NULL,
        at timestamptz NOT NULL DEFAULT now()
      )`,
      `CREATE INDEX auth_attempts_key_at_idx ON auth_attempts (key, at)`,
      `CREATE INDEX auth_attempts_at_idx ON auth_attempts (at)`,
    ],
  },
  {
    version: 5,
    statements: [
      // Rich text description (editor JSON). tasks.description keeps its plain text for previews and search.
      `ALTER TABLE tasks ADD COLUMN description_doc jsonb`,
    ],
  },
  {
    version: 6,
    statements: [
      // Comments on a task, from the user or (later) the agent and the app itself.
      `CREATE TABLE task_comments (
        id serial PRIMARY KEY,
        task_id integer NOT NULL REFERENCES tasks (id) ON DELETE CASCADE,
        author text NOT NULL CHECK (author IN ('user', 'agent', 'system')),
        body text NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now()
      )`,
      `CREATE INDEX task_comments_task_idx ON task_comments (task_id, created_at)`,
    ],
  },
  {
    version: 7,
    statements: [
      // One agent run per row: what was asked (model, budget…) and how it ended.
      `CREATE TABLE agent_runs (
        id serial PRIMARY KEY,
        task_id integer NOT NULL REFERENCES tasks (id) ON DELETE CASCADE,
        status text NOT NULL CHECK (status IN ('queued', 'running', 'done', 'blocked', 'failed', 'timed_out', 'budget_exceeded', 'aborted')),
        trigger text NOT NULL CHECK (trigger IN ('manual', 'tag')),
        agent_id text,
        model text,
        thinking text,
        timeout_seconds integer NOT NULL,
        token_limit integer NOT NULL,
        limit_mode text NOT NULL CHECK (limit_mode IN ('soft', 'hard')),
        session_key text NOT NULL UNIQUE,
        openclaw_run_id text,
        token_hash text UNIQUE,
        tokens_used integer NOT NULL DEFAULT 0,
        error text,
        created_at timestamptz NOT NULL DEFAULT now(),
        started_at timestamptz,
        finished_at timestamptz
      )`,
      // At most one queued or running run per task.
      `CREATE UNIQUE INDEX agent_runs_active_task_idx ON agent_runs (task_id) WHERE status IN ('queued', 'running')`,
      `CREATE INDEX agent_runs_status_idx ON agent_runs (status, created_at)`,
      `ALTER TABLE task_comments ADD COLUMN run_id integer REFERENCES agent_runs (id) ON DELETE SET NULL`,
    ],
  },
  {
    version: 8,
    statements: [
      // Runs no longer hand the agent an API token: its final message is the report.
      `ALTER TABLE agent_runs DROP COLUMN token_hash`,
    ],
  },
  {
    version: 9,
    statements: [
      // A task's follow-up runs continue the same OpenClaw session, so the key repeats.
      `ALTER TABLE agent_runs DROP CONSTRAINT agent_runs_session_key_key`,
      `CREATE INDEX agent_runs_session_key_idx ON agent_runs (session_key)`,
      `ALTER TABLE agent_runs ADD COLUMN continues_run_id integer REFERENCES agent_runs (id) ON DELETE SET NULL`,
      // The session's token total when the run started; the run spent the difference.
      `ALTER TABLE agent_runs ADD COLUMN usage_baseline integer NOT NULL DEFAULT 0`,
      `ALTER TABLE agent_runs DROP CONSTRAINT agent_runs_trigger_check`,
      `ALTER TABLE agent_runs ADD CONSTRAINT agent_runs_trigger_check CHECK (trigger IN ('manual', 'tag', 'comment'))`,
    ],
  },
  {
    version: 10,
    statements: [
      // Recurring chores kept beside the board, to look up when their day comes.
      `CREATE TABLE routines (
        id serial PRIMARY KEY,
        title text NOT NULL,
        body text NOT NULL DEFAULT '',
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      )`,
    ],
  },
  {
    version: 11,
    statements: [
      // Scheduled routines: when due, the scheduler creates a task (and maybe an agent run) from them.
      `ALTER TABLE routines ADD COLUMN schedule jsonb`,
      `ALTER TABLE routines ADD COLUMN hand_to_agent boolean NOT NULL DEFAULT false`,
      `ALTER TABLE routines ADD COLUMN next_run_at timestamptz`,
      `ALTER TABLE routines ADD COLUMN last_run_at timestamptz`,
      `CREATE INDEX routines_next_run_idx ON routines (next_run_at) WHERE next_run_at IS NOT NULL`,
      `ALTER TABLE agent_runs DROP CONSTRAINT agent_runs_trigger_check`,
      `ALTER TABLE agent_runs ADD CONSTRAINT agent_runs_trigger_check CHECK (trigger IN ('manual', 'tag', 'comment', 'routine'))`,
    ],
  },
  {
    version: 12,
    statements: [
      // Every task has a deadline, apart from the day it's planned for. Existing
      // tasks get their planned day, the closest thing they had to one.
      `ALTER TABLE tasks ADD COLUMN due_date date`,
      `UPDATE tasks SET due_date = day`,
      `ALTER TABLE tasks ALTER COLUMN due_date SET NOT NULL`,
    ],
  },
  {
    version: 13,
    statements: [
      // Browsers (Web Push subscriptions) that get a notification when an agent run ends.
      // vapid_public_key: the server key the browser subscribed with; after a key change
      // the push service refuses the old subscriptions, so they're dropped.
      `CREATE TABLE push_subscriptions (
        id serial PRIMARY KEY,
        user_id integer NOT NULL REFERENCES users (id) ON DELETE CASCADE,
        endpoint text NOT NULL UNIQUE,
        p256dh text NOT NULL,
        auth text NOT NULL,
        vapid_public_key text NOT NULL,
        locale text NOT NULL,
        user_agent text,
        created_at timestamptz NOT NULL DEFAULT now(),
        last_success_at timestamptz,
        last_failure_at timestamptz,
        last_error text
      )`,
      // Outbox: one row per notification and browser, written in the same transaction
      // as what it reports, so nothing is lost to a crash; deleted once delivered.
      `CREATE TABLE push_deliveries (
        id serial PRIMARY KEY,
        subscription_id integer NOT NULL REFERENCES push_subscriptions (id) ON DELETE CASCADE,
        payload jsonb NOT NULL,
        topic text,
        attempts integer NOT NULL DEFAULT 0,
        next_attempt_at timestamptz NOT NULL DEFAULT now(),
        expires_at timestamptz NOT NULL,
        last_error text,
        created_at timestamptz NOT NULL DEFAULT now()
      )`,
      `CREATE INDEX push_deliveries_due_idx ON push_deliveries (next_attempt_at)`,
      `CREATE INDEX push_deliveries_subscription_idx ON push_deliveries (subscription_id)`,
    ],
  },
  {
    version: 14,
    statements: [
      // Several accounts: people sign in with a username, and everyone who signs up
      // after the admin is an employee. Older accounts get theirs from their email.
      `ALTER TABLE users ADD COLUMN username text`,
      `UPDATE users SET username = left(
        regexp_replace(regexp_replace(lower(split_part(email, '@', 1)), '[^a-z0-9._-]', '', 'g'), '^[._-]+', ''), 32)`,
      `UPDATE users SET username = 'user' || id WHERE length(username) < 3`,
      `UPDATE users SET username = left(username, 20) || '-' || id WHERE id IN (
        SELECT id FROM (SELECT id, row_number() OVER (PARTITION BY username ORDER BY id) AS n FROM users) AS numbered
        WHERE n > 1
      )`,
      `ALTER TABLE users ALTER COLUMN username SET NOT NULL`,
      `ALTER TABLE users ADD CONSTRAINT users_username_key UNIQUE (username)`,
      `ALTER TABLE users ALTER COLUMN email DROP NOT NULL`,
      `ALTER TABLE users ALTER COLUMN role DROP DEFAULT`,
      `ALTER TABLE users ADD CONSTRAINT users_role_check CHECK (role IN ('admin', 'employee'))`,
      // A closed account can't sign in; its name stays on the work it did.
      `ALTER TABLE users ADD COLUMN active boolean NOT NULL DEFAULT true`,
    ],
  },
  {
    version: 15,
    statements: [
      // Who carries a task out: an admin assigns it, or approves someone's request for it.
      `ALTER TABLE tasks ADD COLUMN assignee_id integer REFERENCES users (id) ON DELETE SET NULL`,
      `CREATE INDEX tasks_assignee_idx ON tasks (assignee_id)`,
      // Which person wrote a 'user' comment; until now that could only be the one account.
      `ALTER TABLE task_comments ADD COLUMN user_id integer REFERENCES users (id) ON DELETE SET NULL`,
      `UPDATE task_comments SET user_id = (SELECT min(id) FROM users) WHERE author = 'user'`,
      // Employees ask to take a task on (claim) or to have it handed to the agent; an admin decides.
      `CREATE TABLE task_requests (
        id serial PRIMARY KEY,
        task_id integer NOT NULL REFERENCES tasks (id) ON DELETE CASCADE,
        user_id integer NOT NULL REFERENCES users (id) ON DELETE CASCADE,
        kind text NOT NULL CHECK (kind IN ('claim', 'agent')),
        status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'cancelled')),
        created_at timestamptz NOT NULL DEFAULT now(),
        decided_at timestamptz,
        decided_by integer REFERENCES users (id) ON DELETE SET NULL
      )`,
      // One open request of each kind per person and task.
      `CREATE UNIQUE INDEX task_requests_pending_idx ON task_requests (task_id, user_id, kind) WHERE status = 'pending'`,
      `CREATE INDEX task_requests_status_idx ON task_requests (status, created_at)`,
      `CREATE INDEX task_requests_user_idx ON task_requests (user_id, created_at)`,
      `ALTER TABLE agent_runs DROP CONSTRAINT agent_runs_trigger_check`,
      `ALTER TABLE agent_runs ADD CONSTRAINT agent_runs_trigger_check CHECK (trigger IN ('manual', 'tag', 'comment', 'routine', 'request'))`,
    ],
  },
  {
    version: 16,
    statements: [
      // How a run reached its model (the Claude membership or an API key) and which one
      // it was, filled in when it starts. A follow-up carries on in the same OpenClaw
      // session only while both still hold.
      `ALTER TABLE agent_runs ADD COLUMN method text CHECK (method IN ('subscription', 'api_key'))`,
      `ALTER TABLE agent_runs ADD COLUMN used_model text`,
    ],
  },
];
