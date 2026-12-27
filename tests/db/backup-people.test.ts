// Backups keep who does what by username: exported and restored against a real
// (in-memory PGlite) database.
import { asc, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  process.env.PGLITE_DIR = "memory://";
  process.env.APP_TIMEZONE = "Europe/Istanbul";
});
vi.mock("server-only", () => ({}));
vi.mock("next/server", () => ({ connection: async () => {} }));

import { exportBackup, restoreBackup } from "@/lib/backup";
import { parseBackup, type Backup } from "@/lib/backup-shape";
import { schema, type Db } from "@/lib/db";
import type { CurrentUser } from "@/lib/session";
import { addPerson, resetDb } from "./helpers";

const { tasks, taskComments, taskRequests, users } = schema;

let db: Db;
let ayse: CurrentUser;

const taskRows = () => db.select().from(tasks).orderBy(asc(tasks.id));

/** Through JSON and the same check an uploaded file gets. */
function uploaded(backup: unknown): Backup {
  const parsed = parseBackup(JSON.parse(JSON.stringify(backup)));
  if (!parsed.ok) throw new Error(`${parsed.error} ${parsed.detail}`);
  return parsed.backup;
}

beforeEach(async () => {
  db = await resetDb();
  const admin = await addPerson(db, "Aziz", "admin");
  ayse = await addPerson(db, "Ayse");
  const values = { day: "2026-12-27", dueDate: "2026-12-28", position: 0 };
  await db.insert(tasks).values([
    { ...values, title: "Open", status: "in_progress", assigneeId: ayse.id },
    { ...values, title: "Finished", status: "done", completedAt: new Date(), assigneeId: ayse.id },
    { ...values, title: "Free", status: "backlog" },
  ]);
  await db.insert(taskComments).values([
    { taskId: 1, author: "user", userId: ayse.id, body: "on it" },
    { taskId: 1, author: "user", userId: admin.id, body: "good" },
    { taskId: 1, author: "agent", body: "report" },
  ]);
  await db.insert(taskRequests).values({ taskId: 3, userId: ayse.id, kind: "claim" });
});

describe("a backup with several people", () => {
  it("brings tasks and comments back to the same people, also under other ids", async () => {
    const backup = uploaded(await exportBackup(db));
    expect(backup.data.tasks.map((task) => task.assignee)).toEqual(["ayse", "ayse", null]);

    // Another panel, where the same people signed up in another order.
    db = await resetDb();
    await addPerson(db, "Someone", "admin");
    const again = await addPerson(db, "Ayse");
    const aziz = await addPerson(db, "Aziz");
    expect(again.id).toBe(2);
    await restoreBackup(db, backup);
    expect((await taskRows()).map((task) => task.assigneeId)).toEqual([again.id, again.id, null]);
    const comments = await db.select().from(taskComments).orderBy(asc(taskComments.id));
    expect(comments.map(({ author, userId }) => [author, userId])).toEqual([
      ["user", again.id],
      ["user", aziz.id],
      ["agent", null],
    ]);
  });

  it("leaves people without an account here out, and nobody waits for a closed one", async () => {
    const backup = uploaded(await exportBackup(db));
    await db.update(users).set({ active: false }).where(eq(users.id, ayse.id));
    await restoreBackup(db, backup);
    expect((await taskRows()).map((task) => task.assigneeId)).toEqual([null, ayse.id, null]);

    await db.delete(users).where(eq(users.id, ayse.id));
    await restoreBackup(db, backup);
    expect((await taskRows()).map((task) => task.assigneeId)).toEqual([null, null, null]);
    const [first] = await db.select().from(taskComments).orderBy(asc(taskComments.id));
    expect(first).toMatchObject({ author: "user", userId: null, body: "on it" });
  });

  it("keeps the accounts and drops requests for the replaced tasks", async () => {
    await restoreBackup(db, uploaded(await exportBackup(db)));
    expect(await db.select().from(users)).toHaveLength(2);
    expect(await db.select().from(taskRequests)).toEqual([]);
  });

  it("still reads a file from before there were several people", async () => {
    const { data, ...header } = await exportBackup(db);
    const old = {
      ...header,
      version: 1,
      data: {
        ...data,
        tasks: data.tasks.map((task) => ({
          ...task,
          assignee: undefined,
          comments: task.comments.map((comment) => ({ ...comment, username: undefined })),
        })),
      },
    };
    expect(JSON.stringify(old)).not.toMatch(/assignee|username/);
    await restoreBackup(db, uploaded(old));
    expect((await taskRows()).map((task) => [task.title, task.assigneeId])).toEqual([
      ["Open", null],
      ["Finished", null],
      ["Free", null],
    ]);
    expect(await db.select().from(taskComments)).toHaveLength(3);
  });
});
