// The version open pages poll: it has to change with everything they show, and
// only then.
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  process.env.PGLITE_DIR = "memory://";
});
vi.mock("server-only", () => ({}));
vi.mock("next/server", () => ({ connection: async () => {} }));

import { recordHealth, writeConnection } from "@/lib/agent/connection";
import { turnTarget } from "@/lib/agent/connection-shape";
import { claimNextRun, enqueueRun, finalizeRun } from "@/lib/agent/runs";
import { schema, type Db } from "@/lib/db";
import { readPanelVersion } from "@/lib/live";
import { addPerson, resetDb } from "./helpers";

const { appSettings, tasks, tags, routines, taskRequests, users } = schema;

let db: Db;
let last: string;

/** Whether the version differs from the last time this was asked. */
async function changed(): Promise<boolean> {
  const version = await readPanelVersion(db);
  const differs = version !== last;
  last = version;
  return differs;
}

beforeEach(async () => {
  db = await resetDb();
  last = await readPanelVersion(db);
});

describe("panel version", () => {
  it("stays the same while nothing happens, also on an empty panel", async () => {
    expect(last).toMatch(/^[0-9a-f]{32}-disabled$/);
    expect(await changed()).toBe(false);
  });

  it("follows tasks, their requests and the people", async () => {
    const [task] = await db
      .insert(tasks)
      .values({ title: "Report", status: "backlog", day: "2026-12-27", dueDate: "2026-12-27", position: 0 })
      .returning();
    expect(await changed()).toBe(true);
    await db.update(tasks).set({ status: "pending", updatedAt: new Date(Date.now() + 1000) }).where(eq(tasks.id, task.id));
    expect(await changed()).toBe(true);

    const person = await addPerson(db, "Ayse");
    expect(await changed()).toBe(true);
    const [request] = await db.insert(taskRequests).values({ taskId: task.id, userId: person.id, kind: "claim" }).returning();
    expect(await changed()).toBe(true);
    await db.update(taskRequests).set({ status: "rejected", decidedAt: new Date() }).where(eq(taskRequests.id, request.id));
    expect(await changed()).toBe(true);
    await db.update(users).set({ active: false }).where(eq(users.id, person.id));
    expect(await changed()).toBe(true);

    await db.delete(tasks);
    expect(await changed()).toBe(true);
    expect(await changed()).toBe(false);
  });

  it("follows an agent run from the queue to its end", async () => {
    const [task] = await db
      .insert(tasks)
      .values({ title: "Report", status: "backlog", day: "2026-12-27", dueDate: "2026-12-27", position: 0 })
      .returning();
    await changed();
    const input = { agentId: null, model: null, thinking: null, timeoutSeconds: 600, tokenLimit: 100_000, limitMode: "hard" as const };
    const run = (await enqueueRun(db, task.id, input, "manual"))!;
    expect(await changed()).toBe(true);
    await claimNextRun(db);
    expect(await changed()).toBe(true);
    await finalizeRun(db, run, { status: "failed", error: "boom" });
    expect(await changed()).toBe(true);
    expect(await changed()).toBe(false);
  });

  it("follows the agent's connection, but no other setting", async () => {
    const connection = { method: "subscription" as const, subscription: { model: "claude-opus-5-5" }, apiKey: null };
    await writeConnection(db, connection);
    expect(await changed()).toBe(true);
    await recordHealth(db, turnTarget(connection)!, { ok: true, source: "run" });
    expect(await changed()).toBe(true);
    await db.insert(appSettings).values({ key: "push.vapid", value: "{}" });
    expect(await changed()).toBe(false);
  });

  it("follows tags and routines", async () => {
    await db.insert(tags).values({ name: "Work", color: "#2563eb" });
    expect(await changed()).toBe(true);
    await db.update(tags).set({ color: "#000000" });
    expect(await changed()).toBe(true);
    await db.insert(routines).values({ title: "Weekly", body: "", schedule: null, handToAgent: false });
    expect(await changed()).toBe(true);
    await db.update(routines).set({ lastRunAt: new Date() });
    expect(await changed()).toBe(true);
  });
});
