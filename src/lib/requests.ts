import "server-only";

import { and, asc, count, desc, eq, ne, sql } from "drizzle-orm";
import { defaultRunInput } from "./agent/auto";
import { followUpInput } from "./agent/continuation";
import { activeRun, enqueueRun, latestRunRow } from "./agent/runs";
import { getAgentSettings } from "./agent/settings";
import { schema, type Db } from "./db";
import { agentEnabled } from "./openclaw/connection";
import { canRequest, isAdmin } from "./permissions";
import { queueAssignedPush, queueDecisionPush, queueRequestPush } from "./push/delivery";
import type { CurrentUser } from "./session";
import { lockBoard } from "./task-status";
import type { LimitMode, RequestKind, RequestStatus, RunStatus, Status, TaskRequest } from "./types";
import { UserError } from "./user-error";

// Taking tasks on: employees ask, an admin decides or assigns directly. Every
// change locks the board, then the task, so nothing about the task, its run, its
// requests or the people in them moves meanwhile and two changes can't deadlock.

const { tasks, taskRequests, users } = schema;

/** Decided requests the requests page still shows. */
const RECENT = 30;

async function lockTask(tx: Db, taskId: number) {
  await lockBoard(tx);
  const [task] = await tx.select().from(tasks).where(eq(tasks.id, taskId)).for("update");
  if (!task) throw new UserError("errors.taskNotFound");
  return task;
}

/** An employee asks to take a task on, or to have it handed to the agent. Admins are notified. */
export async function createRequest(db: Db, user: CurrentUser, taskId: number, kind: RequestKind): Promise<void> {
  if (kind === "agent" && !agentEnabled()) throw new UserError("errors.agentUnavailable");
  await db.transaction(async (tx) => {
    const task = await lockTask(tx, taskId);
    const run = await activeRun(tx, taskId);
    const subject = {
      assigneeId: task.assigneeId,
      status: task.status as Status,
      agentRun: (run?.status as RunStatus | undefined) ?? null,
    };
    if (!canRequest(user, subject, kind)) throw new UserError("errors.requestNotPossible");
    const rows = await tx
      .insert(taskRequests)
      .values({ taskId, userId: user.id, kind })
      // The partial unique index allows one open request of each kind per person and task.
      .onConflictDoNothing()
      .returning({ id: taskRequests.id });
    if (rows.length === 0) throw new UserError("errors.requestPending");
    await queueRequestPush(tx, { taskId, kind, requester: user.name });
  });
}

/** Takes back one's own request while it waits. */
export async function withdrawRequest(db: Db, user: CurrentUser, requestId: number): Promise<void> {
  const rows = await db
    .update(taskRequests)
    .set({ status: "cancelled", decidedAt: sql`now()` })
    .where(and(eq(taskRequests.id, requestId), eq(taskRequests.userId, user.id), eq(taskRequests.status, "pending")))
    .returning({ id: taskRequests.id });
  if (rows.length === 0) throw new UserError("errors.requestClosed");
}

/**
 * Gives the task to a person, or to nobody. A task has one person, so this also
 * answers every open claim on it: approved for whoever got it, rejected for the
 * rest. Everyone it concerns is notified. The caller holds the board and task locks.
 */
export async function assignTask(
  tx: Db,
  task: { id: number; assigneeId: number | null },
  assigneeId: number | null,
  admin: CurrentUser,
): Promise<void> {
  if (task.assigneeId === assigneeId) return;
  if (assigneeId !== null) {
    const [person] = await tx.select({ active: users.active }).from(users).where(eq(users.id, assigneeId));
    if (!person?.active) throw new UserError("errors.personNotFound");
  }
  await tx.update(tasks).set({ assigneeId, updatedAt: new Date() }).where(eq(tasks.id, task.id));
  if (assigneeId === null) return;

  const claims = await tx
    .update(taskRequests)
    .set({
      status: sql`CASE WHEN ${taskRequests.userId} = ${assigneeId} THEN 'approved' ELSE 'rejected' END`,
      decidedAt: sql`now()`,
      decidedBy: admin.id,
    })
    .where(and(eq(taskRequests.taskId, task.id), eq(taskRequests.kind, "claim"), eq(taskRequests.status, "pending")))
    .returning({ userId: taskRequests.userId });
  for (const { userId } of claims) {
    await queueDecisionPush(tx, { taskId: task.id, kind: "claim", approved: userId === assigneeId, userId });
  }
  if (assigneeId !== admin.id && !claims.some((claim) => claim.userId === assigneeId)) {
    await queueAssignedPush(tx, { taskId: task.id, userId: assigneeId });
  }
}

/** Hands the task to the agent for an approved request, going on with its last conversation if there is one. */
async function startRequestedRun(tx: Db, taskId: number): Promise<void> {
  if (!agentEnabled()) throw new UserError("errors.agentUnavailable");
  const previous = await latestRunRow(tx, taskId);
  const input = previous
    ? followUpInput({ ...previous, limitMode: previous.limitMode as LimitMode })
    : defaultRunInput(await getAgentSettings(tx));
  const run = await enqueueRun(tx, taskId, input, "request", previous ?? undefined);
  if (!run) throw new UserError("errors.agentRunActive");
}

/**
 * An admin's answer to a request. Approving a claim gives the person the task;
 * approving an agent request queues the run. Returns what was approved, so the
 * caller can wake the agent worker once this has committed.
 */
export async function decideRequest(
  db: Db,
  admin: CurrentUser,
  requestId: number,
  approve: boolean,
): Promise<{ kind: RequestKind; approved: boolean }> {
  return db.transaction(async (tx) => {
    const [found] = await tx.select({ taskId: taskRequests.taskId }).from(taskRequests).where(eq(taskRequests.id, requestId));
    if (!found) throw new UserError("errors.requestClosed");
    const task = await lockTask(tx, found.taskId);
    const [request] = await tx.select().from(taskRequests).where(eq(taskRequests.id, requestId)).for("update");
    // Withdrawn, or already decided in another tab.
    if (request?.status !== "pending") throw new UserError("errors.requestClosed");

    const kind = request.kind as RequestKind;
    if (kind === "claim" && approve) {
      // Settles this claim along with every other one on the task.
      await assignTask(tx, task, request.userId, admin);
      return { kind, approved: true };
    }
    if (kind === "agent" && approve) await startRequestedRun(tx, task.id);
    await tx
      .update(taskRequests)
      .set({ status: approve ? "approved" : "rejected", decidedAt: sql`now()`, decidedBy: admin.id })
      .where(eq(taskRequests.id, request.id));
    await queueDecisionPush(tx, { taskId: task.id, kind, approved: approve, userId: request.userId });
    return { kind, approved: approve };
  });
}

const iso = (value: Date | string) => new Date(value).toISOString();

/**
 * What the requests page shows: for an admin everything that waits (oldest first)
 * and the latest decisions; for an employee their own requests.
 */
export async function listRequests(
  db: Db,
  viewer: CurrentUser,
): Promise<{ pending: TaskRequest[]; decided: TaskRequest[] }> {
  const mine = isAdmin(viewer) ? undefined : eq(taskRequests.userId, viewer.id);
  const select = () =>
    db
      .select({ request: taskRequests, title: tasks.title, taskStatus: tasks.status })
      .from(taskRequests)
      .innerJoin(tasks, eq(tasks.id, taskRequests.taskId));
  const [pending, decided] = await Promise.all([
    select()
      .where(and(eq(taskRequests.status, "pending"), mine))
      .orderBy(asc(taskRequests.createdAt), asc(taskRequests.id)),
    select()
      .where(and(ne(taskRequests.status, "pending"), mine))
      .orderBy(desc(taskRequests.decidedAt), desc(taskRequests.id))
      .limit(RECENT),
  ]);
  const toRequest = ({ request, title, taskStatus }: (typeof pending)[number]): TaskRequest => ({
    id: request.id,
    kind: request.kind as RequestKind,
    status: request.status as RequestStatus,
    userId: request.userId,
    task: { id: request.taskId, title, status: taskStatus as Status },
    createdAt: iso(request.createdAt),
    decidedAt: request.decidedAt ? iso(request.decidedAt) : null,
    decidedBy: request.decidedBy,
  });
  return { pending: pending.map(toRequest), decided: decided.map(toRequest) };
}

/** Requests waiting for an admin, for the badge in the navigation. */
export async function pendingRequestCount(db: Db): Promise<number> {
  const [row] = await db.select({ value: count() }).from(taskRequests).where(eq(taskRequests.status, "pending"));
  return row?.value ?? 0;
}
