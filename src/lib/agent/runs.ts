import "server-only";

import { randomUUID } from "node:crypto";
import { and, asc, count, desc, eq, gt, inArray, sql } from "drizzle-orm";
import { schema, type Db } from "../db";
import { queueRunEndPush } from "../push/delivery";
import { pokePushDispatcher } from "../push/dispatcher";
import { notifiesRunEnd } from "../push/notification";
import { moveTaskTo } from "../task-status";
import {
  ACTIVE_RUN_STATUSES,
  AGENT_SESSION_KEY_PREFIX,
  type AgentRun,
  type AgentRunInput,
  type CommentAuthor,
  type LimitMode,
  type RunStatus,
  type Status,
} from "../types";

const { agentRuns, taskComments, tasks } = schema;

export type RunRow = typeof agentRuns.$inferSelect;

export function toRun(row: RunRow): AgentRun {
  return {
    id: row.id,
    taskId: row.taskId,
    status: row.status as RunStatus,
    trigger: row.trigger as AgentRun["trigger"],
    agentId: row.agentId,
    model: row.model,
    thinking: row.thinking,
    timeoutSeconds: row.timeoutSeconds,
    tokenLimit: row.tokenLimit,
    limitMode: row.limitMode as LimitMode,
    tokensUsed: row.tokensUsed,
    error: row.error,
    createdAt: new Date(row.createdAt).toISOString(),
    startedAt: row.startedAt ? new Date(row.startedAt).toISOString() : null,
    finishedAt: row.finishedAt ? new Date(row.finishedAt).toISOString() : null,
  };
}

const isActive = inArray(agentRuns.status, [...ACTIVE_RUN_STATUSES]);

/**
 * How long a worker's claim on a running run holds without being renewed. The
 * worker renews it every tick (5 s), so only a process that has stopped (or hung
 * this long) loses its runs to another one. Measured on the DB clock, which every
 * app process shares.
 */
export const RUN_LEASE_SECONDS = 60;

const leaseUntil = sql`now() + ${RUN_LEASE_SECONDS} * interval '1 second'`;

/** The run is running and this worker holds it. */
const heldBy = (owner: string) => and(eq(agentRuns.status, "running"), eq(agentRuns.leaseOwner, owner));

/** The task's newest run, finished or not. */
export async function latestRunRow(db: Db, taskId: number): Promise<RunRow | null> {
  const [row] = await db
    .select()
    .from(agentRuns)
    .where(eq(agentRuns.taskId, taskId))
    .orderBy(desc(agentRuns.id))
    .limit(1);
  return row ?? null;
}

export async function latestRun(db: Db, taskId: number): Promise<AgentRun | null> {
  const row = await latestRunRow(db, taskId);
  return row ? toRun(row) : null;
}

export async function runById(db: Db, runId: number): Promise<RunRow | null> {
  const [row] = await db.select().from(agentRuns).where(eq(agentRuns.id, runId));
  return row ?? null;
}

export async function activeRun(db: Db, taskId: number): Promise<RunRow | null> {
  const [row] = await db
    .select()
    .from(agentRuns)
    .where(and(eq(agentRuns.taskId, taskId), isActive));
  return row ?? null;
}

/** Queued or running run status per task, for the board's cards. */
export async function activeRunStatuses(db: Db, taskIds: number[]): Promise<Map<number, RunStatus>> {
  if (taskIds.length === 0) return new Map();
  const rows = await db
    .select({ taskId: agentRuns.taskId, status: agentRuns.status })
    .from(agentRuns)
    .where(and(inArray(agentRuns.taskId, taskIds), isActive));
  return new Map(rows.map((row) => [row.taskId, row.status as RunStatus]));
}

/**
 * Queues a run; null when the task already has one queued or running. With
 * `continues`, the run carries on that run's OpenClaw conversation (same session).
 */
export async function enqueueRun(
  db: Db,
  taskId: number,
  input: AgentRunInput,
  trigger: AgentRun["trigger"],
  continues?: Pick<RunRow, "id" | "sessionKey">,
): Promise<AgentRun | null> {
  const rows = await db
    .insert(agentRuns)
    .values({
      taskId,
      status: "queued",
      trigger,
      agentId: input.agentId,
      model: input.model,
      thinking: input.thinking,
      timeoutSeconds: input.timeoutSeconds,
      tokenLimit: input.tokenLimit,
      limitMode: input.limitMode,
      sessionKey: continues?.sessionKey ?? newSessionKey(taskId),
      continuesRunId: continues?.id ?? null,
    })
    // The partial unique index allows one active run per task.
    .onConflictDoNothing()
    .returning();
  return rows[0] ? toRun(rows[0]) : null;
}

/** Takes the oldest queued run, marks it running and leases it to `owner`. */
export async function claimNextRun(db: Db, owner: string): Promise<RunRow | null> {
  const rows = await db.execute<{ id: number }>(sql`
    UPDATE agent_runs SET status = 'running', started_at = now(), lease_owner = ${owner}, lease_expires_at = ${leaseUntil}
    WHERE id = (
      SELECT id FROM agent_runs WHERE status = 'queued' ORDER BY created_at, id LIMIT 1 FOR UPDATE SKIP LOCKED
    )
    RETURNING id`);
  const id = (Array.isArray(rows) ? rows : (rows as { rows: { id: number }[] }).rows)[0]?.id;
  if (id == null) return null;
  const [row] = await db.select().from(agentRuns).where(eq(agentRuns.id, id));
  return row ?? null;
}

export function newSessionKey(taskId: number): string {
  return `${AGENT_SESSION_KEY_PREFIX}task-${taskId}:${randomUUID()}`;
}

/**
 * Puts a run `owner` holds back in the queue, e.g. while the Gateway is
 * restarting. A new run gets a fresh session key, since an interrupted attempt
 * may have created the old session; a follow-up keeps its conversation's key.
 */
export async function requeueRun(
  db: Db,
  run: Pick<RunRow, "id" | "taskId" | "continuesRunId">,
  owner: string,
): Promise<void> {
  await db
    .update(agentRuns)
    .set({
      status: "queued",
      startedAt: null,
      leaseOwner: null,
      leaseExpiresAt: null,
      ...(run.continuesRunId ? {} : { sessionKey: newSessionKey(run.taskId) }),
    })
    .where(and(eq(agentRuns.id, run.id), heldBy(owner)));
}

export async function runningRuns(db: Db): Promise<RunRow[]> {
  return db.select().from(agentRuns).where(eq(agentRuns.status, "running")).orderBy(asc(agentRuns.id));
}

/**
 * Extends `owner`'s lease on the given runs. Returns the ones it still holds: a
 * run that ended, or that another worker took over, is no longer its own.
 */
export async function renewLeases(db: Db, owner: string, runIds: number[]): Promise<Set<number>> {
  if (runIds.length === 0) return new Set();
  const rows = await db
    .update(agentRuns)
    .set({ leaseExpiresAt: leaseUntil })
    .where(and(inArray(agentRuns.id, runIds), heldBy(owner)))
    .returning({ id: agentRuns.id });
  return new Set(rows.map((row) => row.id));
}

/**
 * Takes over a running run whose owner has stopped renewing its lease (a process
 * that crashed, or was replaced by a deploy). Null while the lease still holds:
 * its owner is alive and working on it, and taking it would run it twice.
 */
export async function adoptRun(db: Db, runId: number, owner: string): Promise<RunRow | null> {
  const [row] = await db
    .update(agentRuns)
    .set({ leaseOwner: owner, leaseExpiresAt: leaseUntil })
    .where(
      and(
        eq(agentRuns.id, runId),
        eq(agentRuns.status, "running"),
        sql`(${agentRuns.leaseExpiresAt} IS NULL OR ${agentRuns.leaseExpiresAt} <= now())`,
      ),
    )
    .returning();
  return row ?? null;
}

/** The run's status, and whether `owner` holds it. Null once the run is gone (its task was deleted). */
export async function runHold(db: Db, runId: number, owner: string): Promise<{ status: RunStatus; held: boolean } | null> {
  const [row] = await db
    .select({ status: agentRuns.status, leaseOwner: agentRuns.leaseOwner })
    .from(agentRuns)
    .where(eq(agentRuns.id, runId));
  if (!row) return null;
  return { status: row.status as RunStatus, held: row.status === "running" && row.leaseOwner === owner };
}

export async function runStatus(db: Db, runId: number): Promise<RunStatus | null> {
  const [row] = await db.select({ status: agentRuns.status }).from(agentRuns).where(eq(agentRuns.id, runId));
  return (row?.status as RunStatus | undefined) ?? null;
}

/** Updates a running run, only while `owner` holds it. */
export async function updateRun(
  db: Db,
  runId: number,
  owner: string,
  values: Partial<Pick<RunRow, "tokensUsed" | "usageBaseline" | "sessionKey" | "continuesRunId">>,
): Promise<boolean> {
  const rows = await db
    .update(agentRuns)
    .set(values)
    .where(and(eq(agentRuns.id, runId), heldBy(owner)))
    .returning({ id: agentRuns.id });
  return rows.length > 0;
}

/**
 * Records that the run's OpenClaw turn has started and moves the task to In
 * Progress, but only while the run is still running and `owner` holds it: the
 * user may have stopped it, or deleted its task, while the Gateway was starting
 * the turn, or another worker took it over after this one stopped renewing its
 * lease. False means nobody wants this turn any more and the caller has to abort it.
 */
export async function markRunStarted(
  db: Db,
  run: Pick<RunRow, "id" | "taskId">,
  openclawRunId: string,
  owner: string,
): Promise<boolean> {
  return db.transaction(async (tx) => {
    // Locks the run row, so a stop (finalizeRun) waits for this transaction and
    // then sees the OpenClaw run id it has to abort.
    const marked = await tx
      .update(agentRuns)
      .set({ openclawRunId })
      .where(and(eq(agentRuns.id, run.id), heldBy(owner)))
      .returning({ id: agentRuns.id });
    if (marked.length === 0) return false;
    const [task] = await tx.select({ status: tasks.status }).from(tasks).where(eq(tasks.id, run.taskId));
    if (task && task.status !== "in_progress" && task.status !== "done") await moveTaskTo(tx, run.taskId, "in_progress");
    return true;
  });
}

/** How many comments the user wrote on the task after `since`. */
export async function userCommentsSince(db: Db, taskId: number, since: Date): Promise<number> {
  const [row] = await db
    .select({ value: count() })
    .from(taskComments)
    .where(and(eq(taskComments.taskId, taskId), eq(taskComments.author, "user"), gt(taskComments.createdAt, since)));
  return row?.value ?? 0;
}

export async function addRunComment(db: Db, run: Pick<RunRow, "id" | "taskId">, author: CommentAuthor, body: string) {
  await db.insert(taskComments).values({ taskId: run.taskId, runId: run.id, author, body });
}

/**
 * Ends a queued or running run, once: the agent's report, a budget stop, a
 * failure and the user's stop button can race, and only the first one counts.
 * Writes the run's closing comment, moves the task and queues the push
 * notification (unless the user stopped it). Returns false if the run had
 * already ended (or, with `owner`, another worker had taken it over).
 */
export async function finalizeRun(
  db: Db,
  run: Pick<RunRow, "id" | "taskId">,
  outcome: {
    status: Exclude<RunStatus, "queued" | "running">;
    error?: string | null;
    tokensUsed?: number;
    comment?: { author: CommentAuthor; body: string };
    moveTo?: Status;
  },
  /** The worker ending it: then only while that worker still holds the run. */
  owner?: string,
): Promise<boolean> {
  const ended = await db.transaction(async (tx) => {
    const ended = await tx
      .update(agentRuns)
      .set({
        status: outcome.status,
        error: outcome.error ?? null,
        finishedAt: new Date(),
        ...(outcome.tokensUsed != null ? { tokensUsed: outcome.tokensUsed } : {}),
      })
      .where(and(eq(agentRuns.id, run.id), owner ? heldBy(owner) : isActive))
      .returning({ id: agentRuns.id });
    if (ended.length === 0) return false;
    if (outcome.comment) await addRunComment(tx, run, outcome.comment.author, outcome.comment.body);
    if (outcome.moveTo) await moveTaskTo(tx, run.taskId, outcome.moveTo);
    // In the same transaction: the notification exists exactly when the run has ended.
    if (notifiesRunEnd(outcome.status)) {
      await queueRunEndPush(tx, { taskId: run.taskId, status: outcome.status, comment: outcome.comment });
    }
    return true;
  });
  if (ended) pokePushDispatcher();
  return ended;
}
