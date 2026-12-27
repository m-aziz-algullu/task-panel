// What employees can and can't do, and how a task reaches a person or the agent:
// requests, decisions and assignment, against a real (in-memory PGlite) database.
import { asc, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => {
  process.env.PGLITE_DIR = "memory://";
  process.env.APP_TIMEZONE = "Europe/Istanbul";
  return { agent: true, user: null as unknown as CurrentUser };
});

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ refresh: vi.fn() }));
vi.mock("next/server", () => ({ connection: async () => {} }));
vi.mock("@/lib/session", () => ({
  requireSession: vi.fn(async () => state.user),
  getCurrentUser: vi.fn(async () => state.user),
}));
vi.mock("@/lib/openclaw/connection", () => ({ agentEnabled: () => state.agent, gatewayConnection: () => null }));
vi.mock("@/lib/agent/worker", () => ({ pokeAgentWorker: vi.fn(), abortSession: vi.fn() }));
vi.mock("@/lib/push/dispatcher", () => ({ pokePushDispatcher: vi.fn() }));

import * as actions from "@/app/actions";
import { pokeAgentWorker } from "@/lib/agent/worker";
import { getBoardData, getClock, listComments, loadTask } from "@/lib/data";
import { schema, type Db } from "@/lib/db";
import { listRequests, pendingRequestCount } from "@/lib/requests";
import type { CurrentUser } from "@/lib/session";
import { listTeam } from "@/lib/team";
import type { RequestKind, Task, TaskInput } from "@/lib/types";
import { addPerson, doc, resetDb } from "./helpers";

const { tasks, taskRequests, agentRuns, pushSubscriptions, pushDeliveries, sessions } = schema;

let db: Db;
let admin: CurrentUser;
let ayse: CurrentUser;
let mehmet: CurrentUser;

function taskInput(overrides: Partial<TaskInput> = {}): TaskInput {
  const { today } = getClock();
  return {
    title: "Write the report",
    descriptionDoc: doc("details"),
    status: "backlog",
    storyPoints: null,
    day: today,
    dueDate: today,
    tagIds: [],
    assigneeId: null,
    ...overrides,
  };
}

type Result<T> = { ok: true; data: T } | { ok: false; error: string };

async function ok<T>(promise: Promise<Result<T>>): Promise<T> {
  const result = await promise;
  if (!result.ok) throw new Error(`expected ok, got ${result.error}`);
  return result.data;
}

const refused = (error: string) => ({ ok: false, error });

/** Does something as another person, then goes back to being the admin. */
async function as<T>(user: CurrentUser, act: () => Promise<T>): Promise<T> {
  state.user = user;
  try {
    return await act();
  } finally {
    state.user = admin;
  }
}

const newTask = (overrides: Partial<TaskInput> = {}): Promise<Task> => ok(actions.createTask(taskInput(overrides)));
const taskRow = async (id: number) => (await db.select().from(tasks).where(eq(tasks.id, id)))[0];
const requests = () => db.select().from(taskRequests).orderBy(asc(taskRequests.id));

async function ask(user: CurrentUser, taskId: number, kind: RequestKind = "claim"): Promise<number> {
  await as(user, () => ok(actions.requestTask(taskId, kind)));
  return (await requests()).at(-1)!.id;
}

/** Turns notifications on for someone, so what they are told can be read from the outbox. */
async function subscribe(user: CurrentUser) {
  const [row] = await db
    .insert(pushSubscriptions)
    .values({
      userId: user.id,
      endpoint: `https://push.example.com/${user.username}`,
      p256dh: "x",
      auth: "x",
      vapidPublicKey: "x",
      locale: "en",
    })
    .returning({ id: pushSubscriptions.id });
  return row.id;
}

/** Notification titles waiting for one subscription, oldest first. */
async function notified(subscriptionId: number) {
  const rows = await db
    .select()
    .from(pushDeliveries)
    .where(eq(pushDeliveries.subscriptionId, subscriptionId))
    .orderBy(asc(pushDeliveries.id));
  return rows.map((row) => row.payload.title);
}

beforeEach(async () => {
  db = await resetDb();
  vi.clearAllMocks();
  state.agent = true;
  admin = await addPerson(db, "Aziz", "admin");
  ayse = await addPerson(db, "Ayse");
  mehmet = await addPerson(db, "Mehmet");
  state.user = admin;
});

describe("what an employee can't do", () => {
  it("refuses everything that is the admin's, and changes nothing", async () => {
    const task = await newTask({ assigneeId: ayse.id });
    const tag = await ok(actions.createTag({ name: "Work", color: "#2563eb" }));
    const routine = { title: "Weekly", body: "", schedule: null, handToAgent: false };
    const saved = await ok(actions.createRoutine(routine));
    const run = { agentId: null, model: null, thinking: null, timeoutSeconds: 600, tokenLimit: 100_000, limitMode: "hard" as const };

    await as(ayse, async () => {
      const attempts = {
        createTask: () => actions.createTask(taskInput({ title: "Mine" })),
        updateTask: () => actions.updateTask(task.id, { title: "Renamed" }),
        deleteTask: () => actions.deleteTask(task.id),
        startAgentRun: () => actions.startAgentRun(task.id, run),
        stopAgentRun: () => actions.stopAgentRun(task.id),
        createTag: () => actions.createTag({ name: "Other", color: "#000000" }),
        updateTag: () => actions.updateTag(tag.id, { name: "Other", color: "#000000" }),
        deleteTag: () => actions.deleteTag(tag.id),
        createRoutine: () => actions.createRoutine(routine),
        updateRoutine: () => actions.updateRoutine(saved.id, { ...routine, title: "Other" }),
        runRoutineNow: () => actions.runRoutineNow(saved.id),
        deleteRoutine: () => actions.deleteRoutine(saved.id),
        decideTaskRequest: () => actions.decideTaskRequest(1, true),
        setPersonActive: () => actions.setPersonActive(mehmet.id, false),
      };
      for (const [name, attempt] of Object.entries(attempts)) {
        expect(await attempt(), name).toEqual(refused("errors.forbidden"));
      }
    });

    expect(await db.select().from(tasks)).toMatchObject([{ id: task.id, title: "Write the report" }]);
    expect(await db.select().from(schema.tags)).toMatchObject([{ name: "Work" }]);
    expect(await db.select().from(schema.routines)).toMatchObject([{ title: "Weekly" }]);
    expect(await db.select().from(agentRuns)).toEqual([]);
  });

  it("covers every action there is, so a new one can't be forgotten", () => {
    // Open to employees, each limited to what is theirs (see below), or refused above.
    const open = ["addComment", "deleteComment", "moveTask", "requestTask", "setTaskStatus", "withdrawTaskRequest"];
    const adminOnly = [
      "createRoutine", "createTag", "createTask", "decideTaskRequest", "deleteRoutine", "deleteTag", "deleteTask",
      "runRoutineNow", "setPersonActive", "startAgentRun", "stopAgentRun", "updateRoutine", "updateTag", "updateTask",
    ];
    expect(Object.keys(actions).sort()).toEqual([...open, ...adminOnly].sort());
  });

  it("shows the routines to the admin only", async () => {
    await ok(actions.createRoutine({ title: "Weekly", body: "", schedule: null, handToAgent: false }));
    expect((await getBoardData()).routines).toHaveLength(1);
    expect((await as(ayse, getBoardData)).routines).toEqual([]);
  });
});

describe("an employee's own tasks", () => {
  it("change status from the dialog and the board, but only their own", async () => {
    const own = await newTask({ assigneeId: ayse.id });
    const other = await newTask({ assigneeId: mehmet.id });
    const free = await newTask();
    await as(ayse, async () => {
      await ok(actions.setTaskStatus(own.id, "in_progress"));
      await ok(actions.moveTask(own.id, "pending", [own.id]));
      for (const task of [other, free]) {
        expect(await actions.setTaskStatus(task.id, "done")).toEqual(refused("errors.forbidden"));
        expect(await actions.moveTask(task.id, "done", [task.id])).toEqual(refused("errors.forbidden"));
      }
      expect(await actions.setTaskStatus(999, "done")).toEqual(refused("errors.taskNotFound"));
    });
    expect((await taskRow(own.id)).status).toBe("pending");
    expect((await taskRow(other.id)).status).toBe("backlog");
    expect((await taskRow(free.id)).status).toBe("backlog");
  });

  it("are finished now, whatever day the browser asks for", async () => {
    const own = await newTask({ assigneeId: ayse.id, day: "2026-01-05" });
    await as(ayse, () => ok(actions.moveTask(own.id, "done", [own.id], { day: "2026-02-02", completedDay: "2026-01-05" })));
    const row = await taskRow(own.id);
    expect(row.day).toBe("2026-01-05");
    expect(Date.now() - row.completedAt!.getTime()).toBeLessThan(60_000);
  });

  it("take comments from the person on it and the admin, with their names", async () => {
    const own = await newTask({ assigneeId: ayse.id });
    await as(ayse, () => ok(actions.addComment(own.id, "half done")));
    expect(await as(mehmet, () => actions.addComment(own.id, "hi"))).toEqual(refused("errors.forbidden"));
    const note = await ok(actions.addComment(own.id, "thanks"));

    const comments = await listComments(db, own.id);
    expect(comments.map(({ userName, body }) => [userName, body])).toEqual([
      ["Ayse", "half done"],
      ["Aziz", "thanks"],
    ]);
    // Everyone deletes what they wrote; the admin deletes anything.
    expect(await as(ayse, () => actions.deleteComment(note.id))).toEqual(refused("errors.forbidden"));
    await as(ayse, () => ok(actions.deleteComment(comments[0].id)));
    await ok(actions.deleteComment(note.id));
    expect(await listComments(db, own.id)).toEqual([]);
  });

  it("don't start the agent with an employee's comment, only with the admin's", async () => {
    const own = await newTask({ assigneeId: ayse.id });
    await db.insert(agentRuns).values({
      taskId: own.id,
      status: "done",
      trigger: "manual",
      sessionKey: "taskpanel:1",
      timeoutSeconds: 600,
      tokenLimit: 100_000,
      limitMode: "hard",
      finishedAt: new Date(),
    });
    await as(ayse, () => ok(actions.addComment(own.id, "please redo the summary")));
    expect(await db.select().from(agentRuns)).toHaveLength(1);
    await ok(actions.addComment(own.id, "do what Ayse says"));
    expect(await db.select().from(agentRuns)).toHaveLength(2);
  });
});

describe("asking for a task", () => {
  it("gives it to the person once the admin approves", async () => {
    const phone = await subscribe(admin);
    const laptop = await subscribe(ayse);
    const task = await newTask();
    const requestId = await ask(ayse, task.id);

    expect(await notified(phone)).toEqual(["New request: Write the report"]);
    expect(await pendingRequestCount(db)).toBe(1);
    // Not theirs until then.
    expect(await as(ayse, () => actions.setTaskStatus(task.id, "in_progress"))).toEqual(refused("errors.forbidden"));

    await ok(actions.decideTaskRequest(requestId, true));
    expect((await taskRow(task.id)).assigneeId).toBe(ayse.id);
    expect(await requests()).toMatchObject([{ status: "approved", decidedBy: admin.id }]);
    expect(await notified(laptop)).toEqual(["Request approved: Write the report"]);
    expect(await pendingRequestCount(db)).toBe(0);
    await as(ayse, () => ok(actions.setTaskStatus(task.id, "in_progress")));
  });

  it("leaves the task free when the admin rejects, and lets the person ask again", async () => {
    const laptop = await subscribe(ayse);
    const task = await newTask();
    await ok(actions.decideTaskRequest(await ask(ayse, task.id), false));
    expect((await taskRow(task.id)).assigneeId).toBeNull();
    expect(await notified(laptop)).toEqual(["Request rejected: Write the report"]);
    await ask(ayse, task.id);
    expect((await requests()).map((request) => request.status)).toEqual(["rejected", "pending"]);
  });

  it("answers everyone who asked once one of them gets it", async () => {
    const task = await newTask();
    const first = await ask(ayse, task.id);
    const second = await ask(mehmet, task.id);
    const loser = await subscribe(ayse);
    await ok(actions.decideTaskRequest(second, true));
    expect((await taskRow(task.id)).assigneeId).toBe(mehmet.id);
    expect((await requests()).map(({ id, status }) => [id, status])).toEqual([
      [first, "rejected"],
      [second, "approved"],
    ]);
    expect(await notified(loser)).toEqual(["Request rejected: Write the report"]);
    // The other tab still showed the first request.
    expect(await actions.decideTaskRequest(first, true)).toEqual(refused("errors.requestClosed"));
    expect((await taskRow(task.id)).assigneeId).toBe(mehmet.id);
  });

  it("takes one request at a time, and only for a task that is free and open", async () => {
    const task = await newTask();
    await ask(ayse, task.id);
    const taken = await newTask({ assigneeId: mehmet.id });
    const done = await newTask({ status: "done" });
    await as(ayse, async () => {
      expect(await actions.requestTask(task.id, "claim")).toEqual(refused("errors.requestPending"));
      expect(await actions.requestTask(taken.id, "claim")).toEqual(refused("errors.requestNotPossible"));
      expect(await actions.requestTask(done.id, "claim")).toEqual(refused("errors.requestNotPossible"));
      expect(await actions.requestTask(999, "claim")).toEqual(refused("errors.taskNotFound"));
      expect(await actions.requestTask(task.id, "steal" as RequestKind)).toEqual(refused("errors.invalid"));
    });
    // An admin has no one to ask.
    expect(await actions.requestTask(task.id, "claim")).toEqual(refused("errors.requestNotPossible"));
    expect(await requests()).toHaveLength(1);
  });

  it("can be withdrawn while it waits, by whoever asked", async () => {
    const task = await newTask();
    const requestId = await ask(ayse, task.id);
    expect(await as(mehmet, () => actions.withdrawTaskRequest(requestId))).toEqual(refused("errors.requestClosed"));
    await as(ayse, () => ok(actions.withdrawTaskRequest(requestId)));
    expect(await as(ayse, () => actions.withdrawTaskRequest(requestId))).toEqual(refused("errors.requestClosed"));
    expect(await actions.decideTaskRequest(requestId, true)).toEqual(refused("errors.requestClosed"));
    expect((await taskRow(task.id)).assigneeId).toBeNull();
  });

  it("is over once the task is done", async () => {
    const task = await newTask();
    await ask(ayse, task.id);
    await ok(actions.setTaskStatus(task.id, "done"));
    expect(await requests()).toMatchObject([{ status: "cancelled", decidedBy: null }]);
  });

  it("goes with the task when the admin deletes it", async () => {
    const task = await newTask();
    await ask(ayse, task.id);
    await ok(actions.deleteTask(task.id));
    expect(await requests()).toEqual([]);
  });

  it("shows everyone's requests to the admin and an employee only their own", async () => {
    const task = await newTask();
    await ask(ayse, task.id);
    await ask(mehmet, task.id);
    expect((await loadTask(db, task.id, admin))!.requests.map((request) => request.userId)).toEqual([ayse.id, mehmet.id]);
    expect((await loadTask(db, task.id, ayse))!.requests.map((request) => request.userId)).toEqual([ayse.id]);
    expect((await listRequests(db, admin)).pending).toHaveLength(2);
    const own = await listRequests(db, mehmet);
    expect(own.pending).toMatchObject([{ userId: mehmet.id, task: { id: task.id, title: "Write the report", status: "backlog" } }]);
    expect(own.decided).toEqual([]);
  });
});

describe("asking for the agent", () => {
  it("queues a run with the default settings once the admin approves", async () => {
    const task = await newTask({ assigneeId: ayse.id });
    const laptop = await subscribe(ayse);
    const requestId = await ask(ayse, task.id, "agent");
    expect(await db.select().from(agentRuns)).toEqual([]);
    expect(pokeAgentWorker).not.toHaveBeenCalled();

    await ok(actions.decideTaskRequest(requestId, true));
    expect(await db.select().from(agentRuns)).toMatchObject([{ taskId: task.id, status: "queued", trigger: "request" }]);
    expect(pokeAgentWorker).toHaveBeenCalled();
    // Still theirs.
    expect((await taskRow(task.id)).assigneeId).toBe(ayse.id);
    expect(await notified(laptop)).toEqual(["Request approved: Write the report"]);
  });

  it("starts nothing when the admin rejects", async () => {
    const task = await newTask();
    await ok(actions.decideTaskRequest(await ask(ayse, task.id, "agent"), false));
    expect(await db.select().from(agentRuns)).toEqual([]);
    expect(pokeAgentWorker).not.toHaveBeenCalled();
  });

  it("goes on with the agent's last conversation about the task", async () => {
    const task = await newTask({ assigneeId: ayse.id });
    const [previous] = await db
      .insert(agentRuns)
      .values({
        taskId: task.id,
        status: "done",
        trigger: "manual",
        sessionKey: "taskpanel:earlier",
        timeoutSeconds: 900,
        tokenLimit: 50_000,
        limitMode: "soft",
        finishedAt: new Date(),
      })
      .returning();
    await ok(actions.decideTaskRequest(await ask(ayse, task.id, "agent"), true));
    const [run] = await db.select().from(agentRuns).where(eq(agentRuns.status, "queued"));
    expect(run).toMatchObject({ continuesRunId: previous.id, sessionKey: "taskpanel:earlier", tokenLimit: 50_000 });
  });

  it("isn't possible on someone else's task, while the agent is on it, or without an agent", async () => {
    const other = await newTask({ assigneeId: mehmet.id });
    const own = await newTask({ assigneeId: ayse.id });
    const requestId = await ask(ayse, own.id, "agent");
    expect(await as(ayse, () => actions.requestTask(other.id, "agent"))).toEqual(refused("errors.requestNotPossible"));

    // The admin handed it over directly meanwhile.
    const run = { agentId: null, model: null, thinking: null, timeoutSeconds: 600, tokenLimit: 100_000, limitMode: "hard" as const };
    await ok(actions.startAgentRun(own.id, run));
    expect(await actions.decideTaskRequest(requestId, true)).toEqual(refused("errors.agentRunActive"));
    // Refusing to start leaves the request as it was.
    expect((await requests())[0].status).toBe("pending");
    expect(await as(mehmet, () => actions.requestTask(own.id, "agent"))).toEqual(refused("errors.requestNotPossible"));

    state.agent = false;
    expect(await as(mehmet, () => actions.requestTask(other.id, "agent"))).toEqual(refused("errors.agentUnavailable"));
  });
});

describe("assigning a task directly", () => {
  it("tells the person, and answers what was asked for the task", async () => {
    const task = await newTask();
    await ask(mehmet, task.id);
    const [toAyse, toMehmet, toAdmin] = [await subscribe(ayse), await subscribe(mehmet), await subscribe(admin)];
    await ok(actions.updateTask(task.id, { assigneeId: ayse.id }));
    expect((await taskRow(task.id)).assigneeId).toBe(ayse.id);
    expect(await notified(toAyse)).toEqual(["A task was assigned to you: Write the report"]);
    expect(await notified(toMehmet)).toEqual(["Request rejected: Write the report"]);
    expect(await notified(toAdmin)).toEqual([]);
    expect((await requests())[0].status).toBe("rejected");

    await ok(actions.updateTask(task.id, { assigneeId: null }));
    expect((await taskRow(task.id)).assigneeId).toBeNull();
  });

  it("counts as approving when that person had asked", async () => {
    const task = await newTask();
    await ask(ayse, task.id);
    const laptop = await subscribe(ayse);
    await ok(actions.updateTask(task.id, { assigneeId: ayse.id }));
    expect((await requests())[0].status).toBe("approved");
    expect(await notified(laptop)).toEqual(["Request approved: Write the report"]);
  });

  it("works while creating the task, and refuses unknown people", async () => {
    const task = await newTask({ assigneeId: mehmet.id });
    expect(task.assigneeId).toBe(mehmet.id);
    expect(await actions.createTask(taskInput({ assigneeId: 999 }))).toEqual(refused("errors.personNotFound"));
    expect(await actions.updateTask(task.id, { title: "New", assigneeId: 999 })).toEqual(refused("errors.personNotFound"));
    // All or nothing.
    expect(await taskRow(task.id)).toMatchObject({ title: "Write the report", assigneeId: mehmet.id });
    expect(await db.select().from(tasks)).toHaveLength(1);
  });

  it("saves only what was edited, keeping what others did meanwhile", async () => {
    const task = await newTask({ assigneeId: ayse.id });
    await as(ayse, () => ok(actions.setTaskStatus(task.id, "in_progress")));
    await ok(actions.updateTask(task.id, { title: "Write the long report" }));
    expect(await taskRow(task.id)).toMatchObject({
      title: "Write the long report",
      status: "in_progress",
      assigneeId: ayse.id,
      description: "details",
    });
  });
});

describe("closing an account", () => {
  it("frees the open tasks, closes the requests and signs the person out", async () => {
    const open = await newTask({ assigneeId: ayse.id });
    const done = await newTask({ assigneeId: ayse.id, status: "done" });
    const wanted = await newTask();
    await ask(ayse, wanted.id);
    await subscribe(ayse);
    await db.insert(sessions).values({ id: "s1", userId: ayse.id, expiresAt: new Date(Date.now() + 60_000) });

    await ok(actions.setPersonActive(ayse.id, false));
    expect((await taskRow(open.id)).assigneeId).toBeNull();
    expect((await taskRow(done.id)).assigneeId).toBe(ayse.id);
    expect((await requests())[0].status).toBe("cancelled");
    expect(await db.select().from(sessions)).toEqual([]);
    expect(await db.select().from(pushSubscriptions)).toEqual([]);
    expect(await actions.updateTask(open.id, { assigneeId: ayse.id })).toEqual(refused("errors.personNotFound"));

    const member = (await listTeam(db)).find((person) => person.id === ayse.id);
    expect(member).toMatchObject({ role: "employee", active: false, openTasks: 0, doneTasks: 1 });

    await ok(actions.setPersonActive(ayse.id, true));
    await ok(actions.updateTask(open.id, { assigneeId: ayse.id }));
  });

  it("never closes the admin's", async () => {
    expect(await actions.setPersonActive(admin.id, false)).toEqual(refused("errors.personNotFound"));
    expect((await listTeam(db)).map(({ name, role, active }) => [name, role, active])).toEqual([
      ["Aziz", "admin", true],
      ["Ayse", "employee", true],
      ["Mehmet", "employee", true],
    ]);
  });
});
