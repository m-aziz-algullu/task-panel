import "server-only";

import { and, asc, eq, ne, sql } from "drizzle-orm";
import { schema, type Db } from "./db";
import type { Role } from "./permissions";
import { lockBoard } from "./task-status";
import type { Person } from "./types";
import { UserError } from "./user-error";

const { users, sessions, tasks, taskRequests, pushSubscriptions } = schema;

/** A person as the team page lists them. */
export type TeamMember = Person & {
  createdAt: string;
  /** Tasks they carry out that aren't done yet, and the ones they finished. */
  openTasks: number;
  doneTasks: number;
};

/** Everyone with an account, the admin first, then by when they joined. */
export async function listTeam(db: Db): Promise<TeamMember[]> {
  const isDone = sql`${tasks.status} = 'done'`;
  const rows = await db
    .select({
      id: users.id,
      name: users.name,
      username: users.username,
      role: users.role,
      active: users.active,
      createdAt: users.createdAt,
      openTasks: sql<number>`count(${tasks.id}) FILTER (WHERE NOT ${isDone})`,
      doneTasks: sql<number>`count(${tasks.id}) FILTER (WHERE ${isDone})`,
    })
    .from(users)
    .leftJoin(tasks, eq(tasks.assigneeId, users.id))
    .groupBy(users.id)
    .orderBy(asc(users.role), asc(users.id));
  return rows.map((row) => ({
    ...row,
    role: row.role as Role,
    createdAt: new Date(row.createdAt).toISOString(),
    openTasks: Number(row.openTasks),
    doneTasks: Number(row.doneTasks),
  }));
}

/**
 * Closes or reopens an employee's account. A closed one is signed out everywhere and
 * can't sign in; what it still had goes back: its open tasks have no one, its waiting
 * requests are closed. Finished work and comments keep the person's name.
 */
export async function setAccountActive(db: Db, userId: number, active: boolean): Promise<void> {
  await db.transaction(async (tx) => {
    await lockBoard(tx);
    if (!active) {
      await tx
        .update(tasks)
        .set({ assigneeId: null, updatedAt: new Date() })
        .where(and(eq(tasks.assigneeId, userId), ne(tasks.status, "done")));
      await tx
        .update(taskRequests)
        .set({ status: "cancelled", decidedAt: sql`now()` })
        .where(and(eq(taskRequests.userId, userId), eq(taskRequests.status, "pending")));
      await tx.delete(sessions).where(eq(sessions.userId, userId));
      await tx.delete(pushSubscriptions).where(eq(pushSubscriptions.userId, userId));
    }
    // Employees only: closing the admin's account would leave a panel nobody can run.
    const changed = await tx
      .update(users)
      .set({ active })
      .where(and(eq(users.id, userId), eq(users.role, "employee")))
      .returning({ id: users.id });
    if (changed.length === 0) throw new UserError("errors.personNotFound");
  });
}
