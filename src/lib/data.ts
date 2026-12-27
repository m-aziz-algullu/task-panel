import "server-only";

import { connection } from "next/server";
import { and, asc, desc, eq, gte, inArray, isNotNull, ne, or, type SQL } from "drizzle-orm";
import { getDb, schema, type Db } from "./db";
import { DEFAULT_TIME_ZONE, addDays, dayKey, isDayKey, startOfDay } from "./dates";
import { panelVersion } from "./live";
import { parseSchedule } from "./routine-schedule";
import { requireSession, type CurrentUser } from "./session";
import { agentEnabled } from "./openclaw/connection";
import { isAdmin, type Role } from "./permissions";
import {
  ACTIVE_RUN_STATUSES,
  type Clock,
  type CommentAuthor,
  type PendingRequest,
  type Person,
  type RequestKind,
  type Routine,
  type RunStatus,
  type Status,
  type Tag,
  type Task,
  type TaskComment,
} from "./types";

const { tasks, tags, taskTags, taskComments, taskRequests, agentRuns, routines, users } = schema;

export function appTimeZone(): string {
  const tz = process.env.APP_TIMEZONE || DEFAULT_TIME_ZONE;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return tz;
  } catch {
    return DEFAULT_TIME_ZONE;
  }
}

export function getClock(now = new Date()): Clock {
  const timeZone = appTimeZone();
  const today = dayKey(now, timeZone);
  return { today, timeZone, nextDayAt: startOfDay(addDays(today, 1), timeZone).getTime() };
}

type TaskRow = typeof tasks.$inferSelect;

/** `date` columns come back as YYYY-MM-DD, but some drivers hand over a Date or a timestamp string. */
function toDayKey(value: string | Date): string {
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return isDayKey(value) ? value : String(value).slice(0, 10);
}

export function toTask(
  row: TaskRow,
  tagIds: number[],
  timeZone: string,
  agentRun: RunStatus | null = null,
  requests: PendingRequest[] = [],
): Task {
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    descriptionDoc: row.descriptionDoc ?? null,
    status: row.status as Status,
    storyPoints: row.storyPoints,
    day: toDayKey(row.day),
    dueDate: toDayKey(row.dueDate),
    position: row.position,
    tagIds,
    createdAt: new Date(row.createdAt).toISOString(),
    completedAt: row.completedAt ? new Date(row.completedAt).toISOString() : null,
    completedDay: row.completedAt ? dayKey(new Date(row.completedAt), timeZone) : null,
    agentRun,
    assigneeId: row.assigneeId,
    requests,
  };
}

async function tagIdsByTask(db: Db, taskIds: number[]): Promise<Map<number, number[]>> {
  const map = new Map<number, number[]>();
  if (taskIds.length === 0) return map;
  const rows = await db
    .select({ taskId: taskTags.taskId, tagId: taskTags.tagId })
    .from(taskTags)
    .where(inArray(taskTags.taskId, taskIds));
  for (const { taskId, tagId } of rows) {
    map.set(taskId, [...(map.get(taskId) ?? []), tagId]);
  }
  return map;
}

/** Queued or running agent run per task. */
async function activeRunsByTask(db: Db, taskIds: number[]): Promise<Map<number, RunStatus>> {
  if (taskIds.length === 0) return new Map();
  const rows = await db
    .select({ taskId: agentRuns.taskId, status: agentRuns.status })
    .from(agentRuns)
    .where(and(inArray(agentRuns.taskId, taskIds), inArray(agentRuns.status, [...ACTIVE_RUN_STATUSES])));
  return new Map(rows.map((row) => [row.taskId, row.status as RunStatus]));
}

/** Requests waiting on each task: everyone's for an admin, an employee's own for themselves. */
async function pendingRequestsByTask(
  db: Db,
  taskIds: number[],
  viewer: CurrentUser | null,
): Promise<Map<number, PendingRequest[]>> {
  const map = new Map<number, PendingRequest[]>();
  if (taskIds.length === 0 || !viewer) return map;
  const rows = await db
    .select()
    .from(taskRequests)
    .where(
      and(
        inArray(taskRequests.taskId, taskIds),
        eq(taskRequests.status, "pending"),
        isAdmin(viewer) ? undefined : eq(taskRequests.userId, viewer.id),
      ),
    )
    .orderBy(asc(taskRequests.createdAt), asc(taskRequests.id));
  for (const row of rows) {
    const request: PendingRequest = {
      id: row.id,
      kind: row.kind as RequestKind,
      userId: row.userId,
      createdAt: new Date(row.createdAt).toISOString(),
    };
    map.set(row.taskId, [...(map.get(row.taskId) ?? []), request]);
  }
  return map;
}

/** Tasks as `viewer` sees them; without one (the agent worker) they carry no requests. */
async function loadTasks(
  db: Db,
  where: SQL | undefined,
  order: SQL[],
  timeZone: string,
  viewer: CurrentUser | null,
): Promise<Task[]> {
  const rows = await db
    .select()
    .from(tasks)
    .where(where)
    .orderBy(...order);
  const ids = rows.map((r) => r.id);
  const [tagMap, runMap, requestMap] = await Promise.all([
    tagIdsByTask(db, ids),
    activeRunsByTask(db, ids),
    pendingRequestsByTask(db, ids, viewer),
  ]);
  return rows.map((row) =>
    toTask(row, tagMap.get(row.id) ?? [], timeZone, runMap.get(row.id) ?? null, requestMap.get(row.id) ?? []),
  );
}

export async function loadTask(db: Db, id: number, viewer: CurrentUser | null = null): Promise<Task | null> {
  const [task] = await loadTasks(db, eq(tasks.id, id), [], appTimeZone(), viewer);
  return task ?? null;
}

/** Everyone with an account, closed ones too: their names stay on their tasks and comments. */
export async function listPeople(db: Db): Promise<Person[]> {
  const rows = await db
    .select({ id: users.id, name: users.name, username: users.username, role: users.role, active: users.active })
    .from(users)
    .orderBy(asc(users.name), asc(users.id));
  return rows.map((row) => ({ ...row, role: row.role as Role }));
}

/** `userName`: the name of the person behind a 'user' comment. */
export function toComment(row: typeof taskComments.$inferSelect, userName: string | null): TaskComment {
  return {
    id: row.id,
    taskId: row.taskId,
    author: row.author as CommentAuthor,
    userId: row.userId,
    userName,
    body: row.body,
    runId: row.runId,
    createdAt: new Date(row.createdAt).toISOString(),
  };
}

/** A task's comments, oldest first. */
export async function listComments(db: Db, taskId: number): Promise<TaskComment[]> {
  const rows = await db
    .select({ comment: taskComments, userName: users.name })
    .from(taskComments)
    .leftJoin(users, eq(users.id, taskComments.userId))
    .where(eq(taskComments.taskId, taskId))
    .orderBy(asc(taskComments.createdAt), asc(taskComments.id));
  return rows.map((row) => toComment(row.comment, row.userName));
}

export async function listTags(db: Db): Promise<Tag[]> {
  return db
    .select({ id: tags.id, name: tags.name, color: tags.color })
    .from(tags)
    .orderBy(asc(tags.name));
}

export function toRoutine(row: typeof routines.$inferSelect): Routine {
  return {
    id: row.id,
    title: row.title,
    body: row.body,
    schedule: parseSchedule(row.schedule),
    handToAgent: row.handToAgent,
    nextRunAt: row.nextRunAt ? new Date(row.nextRunAt).toISOString() : null,
    lastRunAt: row.lastRunAt ? new Date(row.lastRunAt).toISOString() : null,
  };
}

export async function listRoutines(db: Db): Promise<Routine[]> {
  const rows = await db.select().from(routines).orderBy(asc(routines.title), asc(routines.id));
  return rows.map(toRoutine);
}

/** Who is looking, plus a request-time anchor, since "today" depends on the clock. */
async function requestScope(): Promise<{ user: CurrentUser; clock: Clock }> {
  await connection();
  const user = await requireSession();
  // Before the data, so a change made while it loads is noticed by the open page.
  await panelVersion();
  return { user, clock: getClock() };
}

/** Open tasks plus the tasks finished today; earlier finished ones live on /completed. */
export async function getBoardData() {
  const { user, clock } = await requestScope();
  const db = await getDb();
  const visible = or(ne(tasks.status, "done"), gte(tasks.completedAt, startOfDay(clock.today, clock.timeZone)));
  const [taskList, tagList, routineList, people] = await Promise.all([
    loadTasks(db, visible, [asc(tasks.position), desc(tasks.id)], clock.timeZone, user),
    listTags(db),
    // Routines create tasks, so they are the admin's.
    isAdmin(user) ? listRoutines(db) : [],
    listPeople(db),
  ]);
  return { user, people, tasks: taskList, tags: tagList, routines: routineList, clock, agent: agentEnabled() };
}

export async function getCompletedData() {
  const { user, clock } = await requestScope();
  const db = await getDb();
  const [taskList, tagList, people] = await Promise.all([
    loadTasks(
      db,
      and(eq(tasks.status, "done"), isNotNull(tasks.completedAt)),
      [desc(tasks.completedAt), desc(tasks.id)],
      clock.timeZone,
      user,
    ),
    listTags(db),
    listPeople(db),
  ]);
  return { user, people, tasks: taskList, tags: tagList, clock, agent: agentEnabled() };
}
