// Who may do what. Pure: the server enforces these rules in every Server Action,
// route handler and data read, and the UI uses the same ones to decide what to show.

import type { RequestKind, Task } from "./types";

/** The first account is the admin; everyone who signs up after it is an employee. */
export const ROLES = ["admin", "employee"] as const;
export type Role = (typeof ROLES)[number];

type Viewer = { id: number; role: Role };

/** Creates, edits, assigns and deletes tasks, decides requests, and runs the agent and the panel. */
export function isAdmin(user: Pick<Viewer, "role">): boolean {
  return user.role === "admin";
}

/** Change the task's status and comment on it: an admin, or whoever carries the task out. */
export function canWorkOn(user: Viewer, task: Pick<Task, "assigneeId">): boolean {
  return isAdmin(user) || task.assigneeId === user.id;
}

/**
 * Employees ask, an admin decides: to take on a task nobody has yet, or to have a
 * free task or their own handed to the agent. Not once the task is done, and not
 * for the agent while it is already on it.
 */
export function canRequest(
  user: Viewer,
  task: Pick<Task, "assigneeId" | "status" | "agentRun">,
  kind: RequestKind,
): boolean {
  if (isAdmin(user) || task.status === "done") return false;
  if (kind === "claim") return task.assigneeId === null;
  return task.agentRun === null && (task.assigneeId === null || task.assigneeId === user.id);
}

/** An employee with nothing left to do: every task they carry out is done, or they have none. */
export function lacksWork(user: Viewer, tasks: Pick<Task, "assigneeId" | "status">[]): boolean {
  return !isAdmin(user) && !tasks.some((task) => task.assigneeId === user.id && task.status !== "done");
}
