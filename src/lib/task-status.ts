import "server-only";

import { and, eq, min, sql } from "drizzle-orm";
import { getClock } from "./data";
import { addDays, dayKey, startOfDay } from "./dates";
import { schema, type Db } from "./db";
import type { Status } from "./types";

const { tasks, taskRequests } = schema;

/**
 * Taken first by every change that touches several tasks at once (a column's order,
 * everything one person has) or says who works on a task, so two of them wait for
 * each other instead of deadlocking. Row locks follow in one order everywhere:
 * task, then its run, then its requests.
 */
export async function lockBoard(tx: Db): Promise<void> {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(727276)`);
}

/** A finished task can't be taken on or handed over any more, so what people still asked for it is closed. */
export async function closeRequestsOnDone(db: Db, taskId: number, status: Status): Promise<void> {
  if (status !== "done") return;
  await db
    .update(taskRequests)
    .set({ status: "cancelled", decidedAt: sql`now()` })
    .where(and(eq(taskRequests.taskId, taskId), eq(taskRequests.status, "pending")));
}

/** Position that puts a task on top of `status`'s column. */
export async function topPosition(db: Db, status: Status): Promise<number> {
  const [row] = await db
    .select({ value: min(tasks.position) })
    .from(tasks)
    .where(eq(tasks.status, status));
  return row?.value == null ? 0 : row.value - 1;
}

/**
 * completed_at follows the status: stamped on entering Done, cleared on leaving it.
 * `completedDay` records the completion on an earlier day (e.g. yesterday's leftovers
 * finished this morning) by stamping the last moment of that day.
 */
export function completedAtFor(
  next: Status,
  previous: { status: string; completedAt: Date | null } | null,
  completedDay?: string,
) {
  if (next !== "done") return null;
  const kept = previous?.status === "done" ? previous.completedAt : null;
  if (completedDay) {
    const { today, timeZone } = getClock();
    if (kept && dayKey(kept, timeZone) === completedDay) return kept;
    if (completedDay === today) return new Date();
    return new Date(startOfDay(addDays(completedDay, 1), timeZone).getTime() - 1);
  }
  return kept ?? new Date();
}

/** Moves a task to the top of another column, outside the board's drag and drop (e.g. when the agent finishes). */
export async function moveTaskTo(db: Db, taskId: number, status: Status): Promise<void> {
  const [current] = await db
    .select({ status: tasks.status, completedAt: tasks.completedAt })
    .from(tasks)
    .where(eq(tasks.id, taskId));
  if (!current || current.status === status) return;
  await db
    .update(tasks)
    .set({
      status,
      position: await topPosition(db, status),
      completedAt: completedAtFor(status, current),
      updatedAt: new Date(),
    })
    .where(eq(tasks.id, taskId));
  await closeRequestsOnDone(db, taskId, status);
}
