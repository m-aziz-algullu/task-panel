// Moving an existing single-account panel to accounts with usernames and roles:
// the older migrations on a real (in-memory PGlite) database, then the rest.
import { PGlite } from "@electric-sql/pglite";
import { describe, expect, it } from "vitest";
import { MIGRATIONS } from "@/lib/db/migrations";

async function run(db: PGlite, versions: (version: number) => boolean) {
  for (const migration of MIGRATIONS.filter(({ version }) => versions(version))) {
    for (const statement of migration.statements) await db.exec(statement);
  }
}

/** A panel as version 13 left it, with these accounts. */
async function panelBefore(emails: string[]) {
  const db = await PGlite.create("memory://");
  await run(db, (version) => version <= 13);
  for (const email of emails) {
    await db.query(`INSERT INTO users (name, email, password_hash) VALUES ('Someone', $1, 'x')`, [email]);
  }
  return db;
}

const usernames = async (db: PGlite) =>
  (await db.query<{ username: string }>(`SELECT username FROM users ORDER BY id`)).rows.map((row) => row.username);

describe("remembering how a run reached its model", () => {
  it("knows nothing about the runs so far, and only takes the two methods", async () => {
    const db = await panelBefore([]);
    await db.exec(`INSERT INTO tasks (title, status, day, due_date) VALUES ('Old task', 'backlog', '2026-12-01', '2026-12-02')`);
    await db.exec(`INSERT INTO agent_runs (task_id, status, trigger, timeout_seconds, token_limit, limit_mode, session_key)
       VALUES (1, 'done', 'manual', 600, 0, 'soft', 'taskpanel:task-1:a')`);
    await run(db, (version) => version > 13);
    const { rows } = await db.query(`SELECT method, used_model FROM agent_runs`);
    expect(rows).toEqual([{ method: null, used_model: null }]);
    await db.exec(`UPDATE agent_runs SET method = 'api_key', used_model = 'deepseek/deepseek-v4-pro'`);
    await expect(db.exec(`UPDATE agent_runs SET method = 'magic'`)).rejects.toThrow(/method_check/);
  });
});

describe("moving to usernames and roles", () => {
  it("keeps the account as the admin, with a username from its email", async () => {
    const db = await panelBefore(["aziz@example.com"]);
    await run(db, (version) => version > 13);
    const { rows } = await db.query(`SELECT username, email, role, active FROM users`);
    expect(rows).toEqual([{ username: "aziz", email: "aziz@example.com", role: "admin", active: true }]);
  });

  it("makes every username valid and unique", async () => {
    const db = await panelBefore(["a+b@example.com", "me@one.com", "me@two.com", "john.doe@one.com", "john.doe@two.com", `${"x".repeat(60)}@one.com`]);
    await run(db, (version) => version > 13);
    const names = await usernames(db);
    expect(names).toEqual(["user1", "user2", "user3", "john.doe", "john.doe-5", "x".repeat(32)]);
    for (const name of names) expect(name).toMatch(/^[a-z0-9][a-z0-9._-]{2,31}$/);
  });

  it("gives the comments written so far to the account, and leaves tasks to nobody", async () => {
    const db = await panelBefore(["aziz@example.com"]);
    await db.exec(`INSERT INTO tasks (title, status, day, due_date) VALUES ('Old task', 'backlog', '2026-12-01', '2026-12-02')`);
    await db.exec(`INSERT INTO task_comments (task_id, author, body) VALUES (1, 'user', 'mine'), (1, 'agent', 'its')`);
    await run(db, (version) => version > 13);
    const comments = await db.query(`SELECT author, user_id FROM task_comments ORDER BY id`);
    expect(comments.rows).toEqual([
      { author: "user", user_id: 1 },
      { author: "agent", user_id: null },
    ]);
    expect((await db.query(`SELECT assignee_id FROM tasks`)).rows).toEqual([{ assignee_id: null }]);
  });

  it("refuses an unknown role", async () => {
    const db = await panelBefore([]);
    await run(db, (version) => version > 13);
    const insert = (role: string) =>
      db.query(`INSERT INTO users (name, username, password_hash, role) VALUES ('X', 'x-${role}', 'x', $1)`, [role]);
    await insert("employee");
    await expect(insert("owner")).rejects.toThrow(/users_role_check/);
  });
});
