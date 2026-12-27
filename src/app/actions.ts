"use server";

import { and, asc, desc, eq, inArray, ne, sql } from "drizzle-orm";
import { refresh } from "next/cache";
import { z } from "zod";
import { isHexColor } from "@/lib/colors";
import { getDb, schema, type Db } from "@/lib/db";
import { syncAgentTag } from "@/lib/agent/auto";
import { continueFromComment } from "@/lib/agent/continue";
import { activeRun, enqueueRun, finalizeRun, latestRunRow } from "@/lib/agent/runs";
import { MAX_TIMEOUT_SECONDS, MAX_TOKEN_LIMIT, MIN_TOKEN_LIMIT } from "@/lib/agent/settings-shape";
import { systemCommentBody } from "@/lib/agent/system-comments";
import { abortSession, pokeAgentWorker } from "@/lib/agent/worker";
import { appTimeZone, getClock, loadTask, toComment, toRoutine } from "@/lib/data";
import { isDayKey } from "@/lib/dates";
import { agentEnabled } from "@/lib/openclaw/connection";
import { placeInColumn } from "@/lib/ordering";
import { canWorkOn, isAdmin } from "@/lib/permissions";
import { pokePushDispatcher } from "@/lib/push/dispatcher";
import { assignTask, createRequest, decideRequest, withdrawRequest } from "@/lib/requests";
import { InvalidDocumentError, normalizeDocument } from "@/lib/rich-text/document";
import { nextRunAt, parseSchedule, routineScheduleSchema, type RoutineSchedule } from "@/lib/routine-schedule";
import { createTaskFromRoutine, pokeRoutineScheduler } from "@/lib/routine-scheduler";
import { requireSession, type CurrentUser } from "@/lib/session";
import { closeRequestsOnDone, completedAtFor, lockBoard, moveTaskTo, topPosition } from "@/lib/task-status";
import { setAccountActive } from "@/lib/team";
import { UserError } from "@/lib/user-error";
import {
  LIMIT_MODES,
  MAX_COMMENT_LENGTH,
  MAX_ROUTINE_BODY_LENGTH,
  REQUEST_KINDS,
  STATUSES,
  type AgentRun,
  type AgentRunInput,
  type RequestKind,
  type Routine,
  type RoutineInput,
  type Status,
  type Tag,
  type TagInput,
  type Task,
  type TaskComment,
  type TaskInput,
} from "@/lib/types";
import type { MessageKey } from "@/i18n/translate";

const { tasks, tags, taskTags, taskComments, routines } = schema;

/** Errors are message keys; the browser translates them into the viewer's language. */
export type ActionResult<T = undefined> = { ok: true; data: T } | { ok: false; error: MessageKey };

const msg = (key: MessageKey) => key;

const id = z.number().int().positive();

const taskInput = z.object({
  title: z.string().trim().min(1, msg("errors.titleRequired")).max(300, msg("errors.titleTooLong")),
  descriptionDoc: z.unknown(),
  status: z.enum(STATUSES),
  storyPoints: z.number().int().min(0).max(1000).nullable(),
  day: z.string().refine(isDayKey, msg("errors.dayInvalid")),
  dueDate: z.string().refine(isDayKey, msg("errors.dueDateInvalid")),
  completedDay: z
    .string()
    .refine((value) => isDayKey(value) && value <= getClock().today, msg("errors.dayInvalid"))
    .optional(),
  tagIds: z.array(id).max(50),
  assigneeId: id.nullable(),
});

const commentBody = z
  .string()
  .trim()
  .min(1, msg("errors.commentRequired"))
  .max(MAX_COMMENT_LENGTH, msg("errors.commentTooLong"));

const optionalName = z.string().trim().min(1).max(200).nullable();

const agentRunInput = z.object({
  agentId: optionalName,
  model: optionalName,
  thinking: optionalName,
  timeoutSeconds: z.number().int().min(60, msg("errors.timeoutInvalid")).max(MAX_TIMEOUT_SECONDS, msg("errors.timeoutInvalid")),
  tokenLimit: z
    .number()
    .int()
    .min(MIN_TOKEN_LIMIT, msg("errors.tokenLimitInvalid"))
    .max(MAX_TOKEN_LIMIT, msg("errors.tokenLimitInvalid")),
  limitMode: z.enum(LIMIT_MODES),
});

const tagInput = z.object({
  name: z.string().trim().min(1, msg("errors.tagNameRequired")).max(40, msg("errors.tagNameTooLong")),
  color: z.string().refine(isHexColor, msg("errors.colorInvalid")),
});

const routineInput = z.object({
  title: z.string().trim().min(1, msg("errors.titleRequired")).max(300, msg("errors.titleTooLong")),
  body: z.string().trim().max(MAX_ROUTINE_BODY_LENGTH, msg("errors.routineTooLong")),
  schedule: routineScheduleSchema.nullable(),
  handToAgent: z.boolean(),
});

function fail(error: unknown): { ok: false; error: MessageKey } {
  if (error instanceof UserError) return { ok: false, error: error.key };
  if (error instanceof z.ZodError) {
    // Custom messages above are keys; anything else (type errors etc.) is a generic "invalid".
    const message = error.issues[0]?.message ?? "";
    return { ok: false, error: message.startsWith("errors.") ? (message as MessageKey) : "errors.invalid" };
  }
  if (error instanceof InvalidDocumentError) {
    console.warn("[task] rejected description:", error.message);
    return { ok: false, error: "errors.descriptionInvalid" };
  }
  console.error(error);
  return { ok: false, error: "errors.generic" };
}

/** Everything but one's own tasks, comments and requests is the admin's. The UI hides it; this enforces it. */
function assertAdmin(user: CurrentUser): void {
  if (!isAdmin(user)) throw new UserError("errors.forbidden");
}

async function setTags(db: Db, taskId: number, tagIds: number[]) {
  await db.delete(taskTags).where(eq(taskTags.taskId, taskId));
  const unique = [...new Set(tagIds)];
  if (unique.length === 0) return;
  const existing = await db.select({ id: tags.id }).from(tags).where(inArray(tags.id, unique));
  if (existing.length === 0) return;
  await db.insert(taskTags).values(existing.map((t) => ({ taskId, tagId: t.id })));
}

export async function createTask(raw: TaskInput): Promise<ActionResult<Task>> {
  const user = await requireSession();
  try {
    assertAdmin(user);
    const input = taskInput.parse(raw);
    const description = normalizeDocument(input.descriptionDoc);
    const db = await getDb();
    const taskId = await db.transaction(async (tx) => {
      await lockBoard(tx);
      const [row] = await tx
        .insert(tasks)
        .values({
          title: input.title,
          description: description.text,
          descriptionDoc: description.doc,
          status: input.status,
          storyPoints: input.storyPoints,
          day: input.day,
          dueDate: input.dueDate,
          position: await topPosition(tx, input.status),
          completedAt: completedAtFor(input.status, null, input.completedDay),
        })
        .returning({ id: tasks.id, assigneeId: tasks.assigneeId });
      await setTags(tx, row.id, input.tagIds);
      await assignTask(tx, row, input.assigneeId, user);
      return row.id;
    });
    pokePushDispatcher();
    await syncAgentTag(db, { id: taskId, status: input.status }, [], input.tagIds);
    const task = await loadTask(db, taskId, user);
    refresh();
    return { ok: true, data: task! };
  } catch (error) {
    return fail(error);
  }
}

/**
 * Saves the fields that were edited. The rest stay as they are now, so an open dialog
 * can't undo what someone else (or the agent) did to the task meanwhile.
 */
export async function updateTask(rawId: number, raw: Partial<TaskInput>): Promise<ActionResult<Task>> {
  const user = await requireSession();
  try {
    assertAdmin(user);
    const taskId = id.parse(rawId);
    const input = taskInput.partial().parse(raw);
    const description = input.descriptionDoc === undefined ? null : normalizeDocument(input.descriptionDoc);
    const db = await getDb();
    const previousTagIds = await db
      .select({ tagId: taskTags.tagId })
      .from(taskTags)
      .where(eq(taskTags.taskId, taskId))
      .then((rows) => rows.map((row) => row.tagId));
    const status = await db.transaction(async (tx) => {
      await lockBoard(tx);
      const [current] = await tx.select().from(tasks).where(eq(tasks.id, taskId)).for("update");
      if (!current) throw new UserError("errors.taskNotFound");
      const status = input.status ?? (current.status as Status);
      await tx
        .update(tasks)
        .set({
          title: input.title,
          ...(description ? { description: description.text, descriptionDoc: description.doc } : {}),
          status,
          storyPoints: input.storyPoints,
          day: input.day,
          dueDate: input.dueDate,
          completedAt: completedAtFor(status, current, input.completedDay),
          updatedAt: new Date(),
          ...(status === current.status ? {} : { position: await topPosition(tx, status) }),
        })
        .where(eq(tasks.id, taskId));
      if (input.tagIds) await setTags(tx, taskId, input.tagIds);
      if (input.assigneeId !== undefined) await assignTask(tx, current, input.assigneeId, user);
      await closeRequestsOnDone(tx, taskId, status);
      return status;
    });
    pokePushDispatcher();
    if (input.tagIds) await syncAgentTag(db, { id: taskId, status }, previousTagIds, input.tagIds);
    const task = await loadTask(db, taskId, user);
    refresh();
    return { ok: true, data: task! };
  } catch (error) {
    return fail(error);
  }
}

const moveResolution = z
  .object({
    /** Re-plan the task onto this day. */
    day: taskInput.shape.day.optional(),
    /** Record the completion on this (past or current) day. */
    completedDay: taskInput.shape.completedDay,
  })
  .optional();

/**
 * Moves a task to `status`, at its place in `order` (that column as the browser shows
 * it). An employee moves only the tasks they carry out, and nothing but the status
 * and place changes: the task's day stays what the admin planned.
 */
export async function moveTask(
  rawId: number,
  rawStatus: Status,
  rawOrder: number[],
  rawResolution?: { day?: string; completedDay?: string },
): Promise<ActionResult> {
  const user = await requireSession();
  try {
    const taskId = id.parse(rawId);
    const status = z.enum(STATUSES).parse(rawStatus);
    const order = z.array(id).max(5000).parse(rawOrder);
    const resolution = isAdmin(user) ? moveResolution.parse(rawResolution) : undefined;
    const db = await getDb();
    await db.transaction(async (tx) => {
      await lockBoard(tx);
      const [current] = await tx.select().from(tasks).where(eq(tasks.id, taskId)).for("update");
      if (!current) return;
      if (!canWorkOn(user, current)) throw new UserError("errors.forbidden");
      await tx
        .update(tasks)
        .set({
          status,
          completedAt: completedAtFor(status, current, resolution?.completedDay),
          ...(resolution?.day ? { day: resolution.day } : {}),
          updatedAt: new Date(),
        })
        .where(eq(tasks.id, taskId));
      // Placed into the column as it is now: others may have moved cards since the browser loaded it.
      const column = await tx
        .select({ id: tasks.id })
        .from(tasks)
        .where(eq(tasks.status, status))
        .orderBy(asc(tasks.position), desc(tasks.id));
      const placed = placeInColumn(
        column.map((task) => task.id),
        order,
        taskId,
      );
      for (const [index, orderedId] of placed.entries()) {
        await tx.update(tasks).set({ position: index }).where(eq(tasks.id, orderedId));
      }
      await closeRequestsOnDone(tx, taskId, status);
    });
    refresh();
    return { ok: true, data: undefined };
  } catch (error) {
    return fail(error);
  }
}

/** Changes only a task's status, from the dialog of whoever carries it out. */
export async function setTaskStatus(rawId: number, rawStatus: Status): Promise<ActionResult> {
  const user = await requireSession();
  try {
    const taskId = id.parse(rawId);
    const status = z.enum(STATUSES).parse(rawStatus);
    const db = await getDb();
    await db.transaction(async (tx) => {
      const [current] = await tx.select().from(tasks).where(eq(tasks.id, taskId)).for("update");
      if (!current) throw new UserError("errors.taskNotFound");
      if (!canWorkOn(user, current)) throw new UserError("errors.forbidden");
      await moveTaskTo(tx, taskId, status);
    });
    refresh();
    return { ok: true, data: undefined };
  } catch (error) {
    return fail(error);
  }
}

export async function deleteTask(rawId: number): Promise<ActionResult> {
  const user = await requireSession();
  try {
    assertAdmin(user);
    const db = await getDb();
    const taskId = id.parse(rawId);
    const run = await activeRun(db, taskId);
    // The run row goes with the task; its OpenClaw session has to be stopped too.
    await db.delete(tasks).where(eq(tasks.id, taskId));
    if (run?.status === "running") await abortSession(run);
    refresh();
    return { ok: true, data: undefined };
  } catch (error) {
    return fail(error);
  }
}

export async function addComment(rawTaskId: number, rawBody: string): Promise<ActionResult<TaskComment>> {
  const user = await requireSession();
  try {
    const taskId = id.parse(rawTaskId);
    const body = commentBody.parse(rawBody);
    const db = await getDb();
    const [task] = await db.select({ assigneeId: tasks.assigneeId }).from(tasks).where(eq(tasks.id, taskId));
    if (!task) throw new UserError("errors.taskNotFound");
    if (!canWorkOn(user, task)) throw new UserError("errors.forbidden");
    const [row] = await db.insert(taskComments).values({ taskId, author: "user", userId: user.id, body }).returning();
    // On a task the agent has worked on, an admin's comment carries the conversation
    // on. An employee's doesn't: the agent works for them only once an admin agrees.
    if (isAdmin(user) && (await continueFromComment(db, taskId))) refresh();
    return { ok: true, data: toComment(row, user.name) };
  } catch (error) {
    return fail(error);
  }
}

/** An admin deletes any comment, an employee only what they wrote themselves. */
export async function deleteComment(rawId: number): Promise<ActionResult> {
  const user = await requireSession();
  try {
    const db = await getDb();
    const own = and(eq(taskComments.author, "user"), eq(taskComments.userId, user.id));
    const deleted = await db
      .delete(taskComments)
      .where(and(eq(taskComments.id, id.parse(rawId)), isAdmin(user) ? undefined : own))
      .returning({ id: taskComments.id });
    if (deleted.length === 0 && !isAdmin(user)) throw new UserError("errors.forbidden");
    return { ok: true, data: undefined };
  } catch (error) {
    return fail(error);
  }
}

/** An employee asks an admin for a task: to take it on, or to have it handed to the agent. */
export async function requestTask(rawTaskId: number, rawKind: RequestKind): Promise<ActionResult> {
  const user = await requireSession();
  try {
    await createRequest(await getDb(), user, id.parse(rawTaskId), z.enum(REQUEST_KINDS).parse(rawKind));
    pokePushDispatcher();
    refresh();
    return { ok: true, data: undefined };
  } catch (error) {
    return fail(error);
  }
}

export async function withdrawTaskRequest(rawId: number): Promise<ActionResult> {
  const user = await requireSession();
  try {
    await withdrawRequest(await getDb(), user, id.parse(rawId));
    refresh();
    return { ok: true, data: undefined };
  } catch (error) {
    return fail(error);
  }
}

/** Approves or rejects an employee's request; an approved agent request starts the run. */
export async function decideTaskRequest(rawId: number, rawApprove: boolean): Promise<ActionResult> {
  const user = await requireSession();
  try {
    assertAdmin(user);
    const decision = await decideRequest(await getDb(), user, id.parse(rawId), z.boolean().parse(rawApprove));
    pokePushDispatcher();
    if (decision.kind === "agent" && decision.approved) pokeAgentWorker();
    refresh();
    return { ok: true, data: undefined };
  } catch (error) {
    return fail(error);
  }
}

/** Closes an employee's account, or opens it again. */
export async function setPersonActive(rawId: number, rawActive: boolean): Promise<ActionResult> {
  const user = await requireSession();
  try {
    assertAdmin(user);
    await setAccountActive(await getDb(), id.parse(rawId), z.boolean().parse(rawActive));
    refresh();
    return { ok: true, data: undefined };
  } catch (error) {
    return fail(error);
  }
}

/**
 * Hands a task to the agent: queues a run that the worker starts as soon as there's
 * room. If the agent has worked on the task before, the run continues that
 * conversation unless `fresh` asks for a new one.
 */
export async function startAgentRun(
  rawTaskId: number,
  raw: AgentRunInput,
  fresh = false,
): Promise<ActionResult<AgentRun>> {
  const user = await requireSession();
  try {
    assertAdmin(user);
    const taskId = id.parse(rawTaskId);
    const input = agentRunInput.parse(raw);
    if (!agentEnabled()) return { ok: false, error: "errors.agentUnavailable" };
    const db = await getDb();
    const [task] = await db.select({ id: tasks.id }).from(tasks).where(eq(tasks.id, taskId));
    if (!task) return { ok: false, error: "errors.taskNotFound" };
    const previous = fresh ? null : await latestRunRow(db, taskId);
    const run = await enqueueRun(db, taskId, input, "manual", previous ?? undefined);
    if (!run) return { ok: false, error: "errors.agentRunActive" };
    pokeAgentWorker();
    refresh();
    return { ok: true, data: run };
  } catch (error) {
    return fail(error);
  }
}

/** Stops the task's queued or running agent run. */
export async function stopAgentRun(rawTaskId: number): Promise<ActionResult> {
  const user = await requireSession();
  try {
    assertAdmin(user);
    const db = await getDb();
    const run = await activeRun(db, id.parse(rawTaskId));
    if (run) {
      const ended = await finalizeRun(db, run, {
        status: "aborted",
        comment: { author: "system", body: systemCommentBody("agentRun.systemAborted") },
      });
      if (ended && run.status === "running") await abortSession(run);
    }
    refresh();
    return { ok: true, data: undefined };
  } catch (error) {
    return fail(error);
  }
}

async function nameTaken(db: Db, name: string, exceptId?: number): Promise<boolean> {
  const sameName = sql`lower(${tags.name}) = lower(${name})`;
  const rows = await db
    .select({ id: tags.id })
    .from(tags)
    .where(exceptId ? and(sameName, ne(tags.id, exceptId)) : sameName);
  return rows.length > 0;
}

export async function createTag(raw: TagInput): Promise<ActionResult<Tag>> {
  const user = await requireSession();
  try {
    assertAdmin(user);
    const input = tagInput.parse(raw);
    const db = await getDb();
    if (await nameTaken(db, input.name)) return { ok: false, error: "errors.tagExists" };
    const [tag] = await db
      .insert(tags)
      .values({ name: input.name, color: input.color.toLowerCase() })
      .returning({ id: tags.id, name: tags.name, color: tags.color });
    refresh();
    return { ok: true, data: tag };
  } catch (error) {
    return fail(error);
  }
}

export async function updateTag(rawId: number, raw: TagInput): Promise<ActionResult<Tag>> {
  const user = await requireSession();
  try {
    assertAdmin(user);
    const tagId = id.parse(rawId);
    const input = tagInput.parse(raw);
    const db = await getDb();
    if (await nameTaken(db, input.name, tagId)) return { ok: false, error: "errors.tagExists" };
    const [tag] = await db
      .update(tags)
      .set({ name: input.name, color: input.color.toLowerCase() })
      .where(eq(tags.id, tagId))
      .returning({ id: tags.id, name: tags.name, color: tags.color });
    if (!tag) return { ok: false, error: "errors.tagNotFound" };
    refresh();
    return { ok: true, data: tag };
  } catch (error) {
    return fail(error);
  }
}

export async function deleteTag(rawId: number): Promise<ActionResult> {
  const user = await requireSession();
  try {
    assertAdmin(user);
    const db = await getDb();
    await db.delete(tags).where(eq(tags.id, id.parse(rawId)));
    refresh();
    return { ok: true, data: undefined };
  } catch (error) {
    return fail(error);
  }
}

/** When a schedule next comes due, counted from now. */
function firstRun(schedule: RoutineSchedule | null): Date | null {
  return schedule ? nextRunAt(schedule, new Date(), appTimeZone()) : null;
}

export async function createRoutine(raw: RoutineInput): Promise<ActionResult<Routine>> {
  const user = await requireSession();
  try {
    assertAdmin(user);
    const input = routineInput.parse(raw);
    const db = await getDb();
    const [row] = await db
      .insert(routines)
      .values({ ...input, nextRunAt: firstRun(input.schedule) })
      .returning();
    if (input.schedule) pokeRoutineScheduler();
    refresh();
    return { ok: true, data: toRoutine(row) };
  } catch (error) {
    return fail(error);
  }
}

export async function updateRoutine(rawId: number, raw: RoutineInput): Promise<ActionResult<Routine>> {
  const user = await requireSession();
  try {
    assertAdmin(user);
    const routineId = id.parse(rawId);
    const input = routineInput.parse(raw);
    const db = await getDb();
    const row = await db.transaction(async (tx) => {
      const [current] = await tx.select().from(routines).where(eq(routines.id, routineId)).for("update");
      if (!current) return null;
      // An unchanged schedule keeps its due time, so editing the notes never skips or repeats a run.
      const rescheduled = JSON.stringify(parseSchedule(current.schedule)) !== JSON.stringify(input.schedule);
      const [updated] = await tx
        .update(routines)
        .set({
          ...input,
          updatedAt: new Date(),
          ...(rescheduled ? { nextRunAt: firstRun(input.schedule) } : {}),
        })
        .where(eq(routines.id, routineId))
        .returning();
      return updated;
    });
    if (!row) return { ok: false, error: "errors.routineNotFound" };
    pokeRoutineScheduler();
    refresh();
    return { ok: true, data: toRoutine(row) };
  } catch (error) {
    return fail(error);
  }
}

/** Creates the routine's task right away, without waiting for (or moving) its schedule. */
export async function runRoutineNow(rawId: number): Promise<ActionResult<{ taskId: number }>> {
  const user = await requireSession();
  try {
    assertAdmin(user);
    const db = await getDb();
    const result = await createTaskFromRoutine(db, id.parse(rawId));
    if (!result) return { ok: false, error: "errors.routineNotFound" };
    if (result.queued) pokeAgentWorker();
    refresh();
    return { ok: true, data: { taskId: result.taskId } };
  } catch (error) {
    return fail(error);
  }
}

export async function deleteRoutine(rawId: number): Promise<ActionResult> {
  const user = await requireSession();
  try {
    assertAdmin(user);
    const db = await getDb();
    await db.delete(routines).where(eq(routines.id, id.parse(rawId)));
    refresh();
    return { ok: true, data: undefined };
  } catch (error) {
    return fail(error);
  }
}
