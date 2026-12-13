// The agent_runs queue (enqueue / claim / requeue / finalize) on a real database.
import { eq, sql } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  process.env.PGLITE_DIR = "memory://";
});
vi.mock("server-only", () => ({}));
vi.mock("next/server", () => ({ connection: async () => {} }));

import {
  activeRunStatuses,
  adoptRun,
  claimNextRun,
  enqueueRun,
  finalizeRun,
  markRunStarted,
  renewLeases,
  requeueRun,
  runById,
  runHold,
  updateRun,
} from "@/lib/agent/runs";
import { schema, type Db } from "@/lib/db";
import { resetDb } from "./helpers";

const { tasks, taskComments } = schema;

const input = {
  agentId: null,
  model: null,
  thinking: null,
  timeoutSeconds: 600,
  tokenLimit: 100_000,
  limitMode: "hard" as const,
};

let db: Db;

async function task(title = "Task", status = "backlog"): Promise<number> {
  const [row] = await db
    .insert(tasks)
    .values({ title, status, day: "2026-11-18", dueDate: "2026-11-18", position: 0 })
    .returning({ id: tasks.id });
  return row.id;
}

beforeEach(async () => {
  db = await resetDb();
});

describe("agent run queue", () => {
  it("keeps one active run per task", async () => {
    const taskId = await task();
    expect(await enqueueRun(db, taskId, input, "manual")).not.toBeNull();
    expect(await enqueueRun(db, taskId, input, "tag")).toBeNull();
    expect(await activeRunStatuses(db, [taskId])).toEqual(new Map([[taskId, "queued"]]));
  });

  it("claims queued runs oldest first and marks them running", async () => {
    const first = (await enqueueRun(db, await task("A"), input, "manual"))!;
    const second = (await enqueueRun(db, await task("B"), input, "manual"))!;

    const claimed = await claimNextRun(db, "worker-a");
    expect(claimed).toMatchObject({ id: first.id, status: "running" });
    expect(claimed!.startedAt).toBeInstanceOf(Date);
    expect((await claimNextRun(db, "worker-a"))?.id).toBe(second.id);
    expect(await claimNextRun(db, "worker-a")).toBeNull();
  });

  it("requeues a new run with a fresh session but keeps a follow-up's conversation", async () => {
    const taskId = await task();
    const run = (await enqueueRun(db, taskId, input, "manual"))!;
    const claimed = (await claimNextRun(db, "worker-a"))!;
    await requeueRun(db, claimed, "worker-a");
    const requeued = (await runById(db, run.id))!;
    expect(requeued).toMatchObject({ status: "queued", startedAt: null });
    expect(requeued.sessionKey).not.toBe(claimed.sessionKey);

    await finalizeRun(db, requeued, { status: "done" });
    const followUp = (await enqueueRun(db, taskId, input, "comment", requeued))!;
    const claimedFollowUp = (await claimNextRun(db, "worker-a"))!;
    await requeueRun(db, claimedFollowUp, "worker-a");
    expect((await runById(db, followUp.id))!.sessionKey).toBe(requeued.sessionKey);
  });

  it("finalizes a run only once, writing its comment and moving the task", async () => {
    const taskId = await task();
    const run = (await enqueueRun(db, taskId, input, "manual"))!;
    await claimNextRun(db, "worker-a");

    const report = { status: "done" as const, comment: { author: "agent" as const, body: "Finished." }, moveTo: "pending" as const };
    expect(await finalizeRun(db, run, report)).toBe(true);
    // A late stop or timeout loses the race and changes nothing.
    expect(await finalizeRun(db, run, { status: "aborted", moveTo: "backlog" })).toBe(false);

    expect((await runById(db, run.id))!.status).toBe("done");
    const [row] = await db.select().from(tasks).where(eq(tasks.id, taskId));
    expect(row.status).toBe("pending");
    const comments = await db.select().from(taskComments).where(eq(taskComments.taskId, taskId));
    expect(comments).toMatchObject([{ author: "agent", body: "Finished.", runId: run.id }]);
  });

  describe("leases", () => {
    /** Lets the run's lease lapse, as if its worker had stopped renewing it a while ago. */
    async function expireLease(runId: number) {
      await db
        .update(schema.agentRuns)
        .set({ leaseExpiresAt: sql`now() - interval '1 second'` })
        .where(eq(schema.agentRuns.id, runId));
    }

    it("leases a claimed run to its worker for a minute", async () => {
      await enqueueRun(db, await task(), input, "manual");
      const claimed = (await claimNextRun(db, "worker-a"))!;
      expect(claimed.leaseOwner).toBe("worker-a");
      const left = claimed.leaseExpiresAt!.getTime() - claimed.startedAt!.getTime();
      expect(left).toBeGreaterThan(55_000);
      expect(left).toBeLessThanOrEqual(60_000);
    });

    it("never lets another worker take over a run whose lease still holds", async () => {
      await enqueueRun(db, await task(), input, "manual");
      const claimed = (await claimNextRun(db, "worker-a"))!;

      expect(await adoptRun(db, claimed.id, "worker-b")).toBeNull();
      // Nor can it requeue, start, update or end it in the owner's place.
      await requeueRun(db, claimed, "worker-b");
      expect(await markRunStarted(db, claimed, "oc-b", "worker-b")).toBe(false);
      expect(await updateRun(db, claimed.id, "worker-b", { tokensUsed: 5 })).toBe(false);
      expect(await finalizeRun(db, claimed, { status: "failed" }, "worker-b")).toBe(false);
      expect(await runById(db, claimed.id)).toMatchObject({
        status: "running",
        leaseOwner: "worker-a",
        openclawRunId: null,
        tokensUsed: 0,
        sessionKey: claimed.sessionKey,
      });
    });

    it("hands a run over once its owner stops renewing, and the old owner loses it", async () => {
      await enqueueRun(db, await task(), input, "manual");
      const claimed = (await claimNextRun(db, "worker-a"))!;
      await expireLease(claimed.id);

      const adopted = await adoptRun(db, claimed.id, "worker-b");
      expect(adopted).toMatchObject({ id: claimed.id, leaseOwner: "worker-b" });
      expect(adopted!.leaseExpiresAt!.getTime()).toBeGreaterThan(Date.now() + 50_000);
      // Only one worker wins a lapsed run.
      expect(await adoptRun(db, claimed.id, "worker-c")).toBeNull();

      expect(await renewLeases(db, "worker-a", [claimed.id])).toEqual(new Set());
      expect(await runHold(db, claimed.id, "worker-a")).toEqual({ status: "running", held: false });
      expect(await runHold(db, claimed.id, "worker-b")).toEqual({ status: "running", held: true });
      expect(await markRunStarted(db, claimed, "oc-a", "worker-a")).toBe(false);
    });

    it("renews only the leases a worker still holds", async () => {
      await enqueueRun(db, await task("A"), input, "manual");
      await enqueueRun(db, await task("B"), input, "manual");
      const mine = (await claimNextRun(db, "worker-a"))!;
      const ended = (await claimNextRun(db, "worker-a"))!;
      await finalizeRun(db, ended, { status: "aborted" });
      await expireLease(mine.id);

      expect(await renewLeases(db, "worker-a", [mine.id, ended.id])).toEqual(new Set([mine.id]));
      expect(await adoptRun(db, mine.id, "worker-b")).toBeNull();
    });

    it("takes over runs left running without a lease (from before leases existed)", async () => {
      await enqueueRun(db, await task(), input, "manual");
      const claimed = (await claimNextRun(db, "worker-a"))!;
      await db
        .update(schema.agentRuns)
        .set({ leaseOwner: null, leaseExpiresAt: null })
        .where(eq(schema.agentRuns.id, claimed.id));
      expect(await adoptRun(db, claimed.id, "worker-b")).toMatchObject({ leaseOwner: "worker-b" });
    });

    it("clears the lease when the owner requeues, and the user can still stop any run", async () => {
      const taskId = await task();
      await enqueueRun(db, taskId, input, "manual");
      const claimed = (await claimNextRun(db, "worker-a"))!;
      await requeueRun(db, claimed, "worker-a");
      expect(await runById(db, claimed.id)).toMatchObject({ status: "queued", leaseOwner: null, leaseExpiresAt: null });

      const again = (await claimNextRun(db, "worker-b"))!;
      expect(await finalizeRun(db, again, { status: "aborted" })).toBe(true);
    });
  });
});
