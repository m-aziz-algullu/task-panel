// The agent worker against a real (in-memory PGlite) database and a fake OpenClaw
// Gateway: each test scripts the Gateway's answers and drives one run to its end.
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Handler = (params: Record<string, unknown>) => unknown;

const gateway = vi.hoisted(() => {
  process.env.PGLITE_DIR = "memory://";
  return {
    handlers: {} as Record<string, Handler>,
    calls: [] as { method: string; params: Record<string, unknown> }[],
    reply: null as string | null,
  };
});

vi.mock("server-only", () => ({}));
vi.mock("next/server", () => ({ connection: async () => {} }));
vi.mock("@/lib/push/dispatcher", () => ({ pokePushDispatcher: vi.fn() }));
vi.mock("@/lib/openclaw/connection", () => ({
  agentEnabled: () => true,
  gatewayConnection: () => ({ url: "ws://127.0.0.1:1", token: "test" }),
}));
vi.mock("@/lib/openclaw/client", () => {
  class GatewayUnavailableError extends Error {}
  return {
    GatewayUnavailableError,
    gatewayRequest: vi.fn(async (method: string, params: Record<string, unknown> = {}) => {
      gateway.calls.push({ method, params });
      const handler = gateway.handlers[method];
      if (!handler) throw new Error(`unexpected Gateway call ${method}`);
      return handler(params);
    }),
  };
});
vi.mock("@/lib/agent/reply", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/agent/reply")>()),
  turnReply: vi.fn(async () => gateway.reply),
}));

import { readConnection, writeConnection } from "@/lib/agent/connection";
import type { AgentConnection } from "@/lib/agent/connection-shape";
import { enqueueRun, finalizeRun, runById } from "@/lib/agent/runs";
import { AgentWorker } from "@/lib/agent/worker";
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
let worker: AgentWorker;

async function task(status = "backlog"): Promise<number> {
  const [row] = await db
    .insert(tasks)
    .values({ title: "Find offers", status, day: "2026-11-24", dueDate: "2026-11-24", position: 0 })
    .returning({ id: tasks.id });
  return row.id;
}

async function taskStatus(taskId: number): Promise<string | undefined> {
  const [row] = await db.select({ status: tasks.status }).from(tasks).where(eq(tasks.id, taskId));
  return row?.status;
}

/** The active method with DeepSeek set up next to the membership. */
async function use(method: AgentConnection["method"], apiKey: Partial<NonNullable<AgentConnection["apiKey"]>> = {}) {
  await writeConnection(db, {
    method,
    subscription: { model: "claude-sonnet-5-5" },
    apiKey: { provider: "deepseek", model: "deepseek-v4-pro", baseUrl: null, ...apiKey },
  });
}

async function systemComment(taskId: number) {
  const [comment] = await db.select().from(taskComments).where(eq(taskComments.taskId, taskId));
  return JSON.parse(comment.body) as { key: string; vars?: Record<string, string> };
}

/** Runs the worker until it has nothing left in flight. */
async function work(): Promise<void> {
  worker.poke();
  await worker.idle();
}

function called(method: string) {
  return gateway.calls.filter((call) => call.method === method);
}

beforeEach(async () => {
  db = await resetDb();
  // Most tests run on the membership; the others pick their method with use().
  await writeConnection(db, { method: "subscription", subscription: { model: "claude-sonnet-5-5" }, apiKey: null });
  worker = new AgentWorker();
  gateway.calls = [];
  gateway.reply = "RESULT: done\nFound 3 offers.";
  gateway.handlers = {
    "sessions.create": () => ({ runId: "oc-1", runStarted: true }),
    "sessions.usage": () => ({ totals: { totalTokens: 1_000 } }),
    "agent.wait": () => ({ status: "ok" }),
    "sessions.abort": () => ({}),
    "models.list": () => ({ models: [], providerOutcomes: [{ provider: "deepseek", status: "ready" }] }),
  };
});

afterEach(async () => {
  await worker.idle();
});

describe("agent worker", () => {
  it("starts a run, posts the agent's report and moves the task on", async () => {
    const taskId = await task();
    const run = (await enqueueRun(db, taskId, input, "manual"))!;
    await work();

    expect(await runById(db, run.id)).toMatchObject({ status: "done", openclawRunId: "oc-1", tokensUsed: 1_000 });
    const comments = await db.select().from(taskComments).where(eq(taskComments.taskId, taskId));
    expect(comments).toMatchObject([{ author: "agent", body: "Found 3 offers.", runId: run.id }]);
    expect(await taskStatus(taskId)).toBe("pending");
  });

  it("aborts the OpenClaw turn when the run was stopped while it was starting", async () => {
    const taskId = await task();
    const run = (await enqueueRun(db, taskId, input, "manual"))!;
    gateway.handlers["sessions.create"] = async () => {
      // The user presses Stop before the Gateway has answered.
      await finalizeRun(db, run, { status: "aborted" });
      return { runId: "oc-1", runStarted: true };
    };
    await work();

    expect(called("sessions.abort")).toMatchObject([{ params: { runId: "oc-1" } }]);
    expect(called("agent.wait")).toHaveLength(0);
    const row = await runById(db, run.id);
    expect(row).toMatchObject({ status: "aborted", openclawRunId: null });
    // The task stays where the user left it.
    expect(await taskStatus(taskId)).toBe("backlog");
  });

  it("aborts the OpenClaw session when the task is deleted while the run works", async () => {
    const taskId = await task();
    await enqueueRun(db, taskId, input, "manual");
    let waits = 0;
    gateway.handlers["agent.wait"] = async () => {
      if (++waits === 1) await db.delete(tasks).where(eq(tasks.id, taskId));
      return { status: "timeout" };
    };
    await work();

    expect(waits).toBe(1);
    expect(called("sessions.abort")).toMatchObject([{ params: { runId: "oc-1" } }]);
  });

  it("counts a run without a RESULT line as blocked", async () => {
    const taskId = await task();
    const run = (await enqueueRun(db, taskId, input, "manual"))!;
    gateway.reply = "Here is what I found so far.";
    await work();

    expect(await runById(db, run.id)).toMatchObject({ status: "blocked", error: "report without a RESULT line" });
    const comments = await db.select().from(taskComments).where(eq(taskComments.taskId, taskId));
    expect(comments).toMatchObject([{ author: "agent", body: "Here is what I found so far." }]);
  });

  describe("follow-ups", () => {
    async function finishedRun(taskId: number) {
      const first = (await enqueueRun(db, taskId, input, "manual"))!;
      const [row] = await db
        .update(schema.agentRuns)
        .set({
          status: "blocked",
          startedAt: new Date(Date.now() - 60_000),
          finishedAt: new Date(),
          method: "subscription",
          usedModel: "anthropic/claude-sonnet-5-5",
        })
        .where(eq(schema.agentRuns.id, first.id))
        .returning();
      await db.insert(taskComments).values({ taskId, author: "user", body: "Try the other shop too." });
      return row;
    }

    it("continues the session and charges only the tokens added since it started", async () => {
      const taskId = await task("pending");
      const previous = await finishedRun(taskId);
      const run = (await enqueueRun(db, taskId, input, "comment", previous))!;
      let total = 90_000;
      gateway.handlers["sessions.describe"] = () => ({ session: { sessionId: "s-1", totalTokens: 20_000 } });
      gateway.handlers["sessions.patch"] = () => ({});
      gateway.handlers["sessions.send"] = () => {
        total += 5_000;
        return { runId: "oc-2", runStarted: true };
      };
      gateway.handlers["sessions.usage"] = () => ({ totals: { totalTokens: total } });
      await work();

      expect(called("sessions.create")).toHaveLength(0);
      expect(String(called("sessions.send")[0].params.message)).toContain("Try the other shop too.");
      expect(await runById(db, run.id)).toMatchObject({
        status: "done",
        sessionKey: previous.sessionKey,
        usageBaseline: 90_000,
        tokensUsed: 5_000,
      });
    });

    it("starts a new session instead of charging the whole conversation when usage can't be read", async () => {
      const taskId = await task("pending");
      const previous = await finishedRun(taskId);
      const run = (await enqueueRun(db, taskId, input, "comment", previous))!;
      gateway.handlers["sessions.describe"] = () => ({ session: { sessionId: "s-1", totalTokens: 20_000 } });
      let created = false;
      gateway.handlers["sessions.usage"] = () => {
        // The old session's usage is unreadable; the new one counts from zero.
        if (!created) throw new Error("usage unavailable");
        return { totals: { totalTokens: 3_000 } };
      };
      gateway.handlers["sessions.create"] = () => {
        created = true;
        return { runId: "oc-2", runStarted: true };
      };
      await work();

      expect(called("sessions.send")).toHaveLength(0);
      const row = await runById(db, run.id);
      expect(row).toMatchObject({ status: "done", continuesRunId: null, usageBaseline: 0, tokensUsed: 3_000 });
      expect(row!.sessionKey).not.toBe(previous.sessionKey);
      // The new session sees the whole task, the user's comment included.
      expect(String(called("sessions.create")[0].params.message)).toContain("Try the other shop too.");
    });
  });

  describe("Claude sign-in", () => {
    const expired = "Failed to authenticate: OAuth session expired and could not be refreshed";
    const health = async () => (await readConnection(db)).health.subscription;

    it("marks the sign-in expired and says to sign in again when Claude Code can't authenticate", async () => {
      const taskId = await task();
      const run = (await enqueueRun(db, taskId, input, "manual"))!;
      gateway.handlers["agent.wait"] = () => ({ status: "error", error: { message: expired } });
      await work();

      expect(await runById(db, run.id)).toMatchObject({ status: "failed", error: expired });
      expect(await systemComment(taskId)).toEqual({ key: "agentRun.systemClaudeSignIn", vars: { error: expired } });
      expect(await health()).toMatchObject({ ok: false, source: "run", error: expired });
    });

    it("treats OpenClaw's failed-turn notice as a failed run, not as the agent's report", async () => {
      const taskId = await task();
      const run = (await enqueueRun(db, taskId, input, "manual"))!;
      gateway.reply = `Your request couldn't be completed: ${expired}`;
      await work();

      expect(await runById(db, run.id)).toMatchObject({ status: "failed" });
      expect((await systemComment(taskId)).key).toBe("agentRun.systemClaudeSignIn");
      expect(await health()).toMatchObject({ ok: false, source: "run" });
    });

    it("counts an answered run as proof that the sign-in works again", async () => {
      const taskId = await task();
      gateway.handlers["agent.wait"] = () => ({ status: "error", error: { message: expired } });
      const failed = (await enqueueRun(db, taskId, input, "manual"))!;
      await work();
      expect((await runById(db, failed.id))?.status).toBe("failed");

      gateway.handlers["agent.wait"] = () => ({ status: "ok" });
      await enqueueRun(db, taskId, input, "manual");
      await work();
      expect(await health()).toMatchObject({ ok: true, source: "run", error: null });
    });

    it("leaves the sign-in state alone for errors that have nothing to do with it", async () => {
      const taskId = await task();
      await enqueueRun(db, taskId, input, "manual");
      gateway.handlers["agent.wait"] = () => ({ status: "error", error: { message: "the disk is full" } });
      await work();

      expect(await systemComment(taskId)).toEqual({ key: "agentRun.systemFailed", vars: { error: "the disk is full" } });
      expect(await health()).toBeNull();
    });
  });

  describe("the active method", () => {
    it("decides what a run works on, and the run remembers it", async () => {
      const first = (await enqueueRun(db, await task(), input, "manual"))!;
      await work();
      expect(called("sessions.create")[0].params).toMatchObject({
        model: "anthropic/claude-sonnet-5-5",
        agentRuntime: "claude-cli",
        thinkingLevel: "medium",
      });
      expect(await runById(db, first.id)).toMatchObject({ method: "subscription", usedModel: "anthropic/claude-sonnet-5-5" });

      await use("api_key");
      const second = (await enqueueRun(db, await task(), { ...input, model: "deepseek/deepseek-flash" }, "manual"))!;
      await work();
      expect(called("sessions.create")[1].params).toMatchObject({ model: "deepseek/deepseek-flash", agentRuntime: "openclaw" });
      expect(await runById(db, second.id)).toMatchObject({ method: "api_key", usedModel: "deepseek/deepseek-flash" });
      expect((await readConnection(db)).health.api_key).toMatchObject({ ok: true, source: "run", model: "deepseek/deepseek-flash" });
    });

    it("applies to a run that was queued before the switch", async () => {
      const run = (await enqueueRun(db, await task(), { ...input, model: "anthropic/claude-opus-5-5" }, "manual"))!;
      await use("api_key");
      await work();
      expect(called("sessions.create")[0].params).toMatchObject({ model: "deepseek/deepseek-v4-pro" });
      expect(await runById(db, run.id)).toMatchObject({ status: "done", usedModel: "deepseek/deepseek-v4-pro" });
    });

    it("has the provider's models listed before each turn", async () => {
      await use("api_key");
      await enqueueRun(db, await task(), input, "manual");
      await work();
      const order = gateway.calls.map((call) => call.method);
      expect(called("models.list")[0].params).toMatchObject({ provider: "deepseek", refresh: true });
      expect(order.indexOf("models.list")).toBeLessThan(order.indexOf("sessions.create"));
    });

    it("asks again once Claude Code is known to OpenClaw, after a restart", async () => {
      const run = (await enqueueRun(db, await task(), input, "manual"))!;
      let listed = false;
      gateway.handlers["models.list"] = () => {
        listed = true;
        return { models: [] };
      };
      gateway.handlers["sessions.create"] = () => {
        if (!listed) throw new Error('Runtime "claude-cli" is not available for anthropic/claude-sonnet-5-5.');
        return { runId: "oc-1", runStarted: true };
      };
      await work();
      expect(await runById(db, run.id)).toMatchObject({ status: "done" });
    });

    it("takes the nearest thinking level a model has", async () => {
      await use("api_key");
      const run = (await enqueueRun(db, await task(), input, "manual"))!;
      gateway.handlers["sessions.create"] = ({ thinkingLevel }) => {
        if (thinkingLevel === "medium") {
          throw new Error('thinkingLevel "medium" is not supported for deepseek/deepseek-v4-pro (use off|low|high|ultra)');
        }
        return { runId: "oc-1", runStarted: true };
      };
      await work();
      expect(called("sessions.create").map((call) => call.params.thinkingLevel)).toEqual(["medium", "low"]);
      expect(await runById(db, run.id)).toMatchObject({ status: "done" });
    });

    it("starts a new conversation with the whole task when a follow-up comes after a switch", async () => {
      const taskId = await task("pending");
      const first = (await enqueueRun(db, taskId, input, "manual"))!;
      await work();
      const previous = (await runById(db, first.id))!;

      await db.insert(taskComments).values({ taskId, author: "user", body: "Add a chart." });
      await use("api_key");
      const run = (await enqueueRun(db, taskId, input, "comment", previous))!;
      await work();

      expect(called("sessions.describe")).toHaveLength(0);
      const second = called("sessions.create")[1].params;
      expect(second).toMatchObject({ model: "deepseek/deepseek-v4-pro", agentRuntime: "openclaw" });
      expect(second.key).not.toBe(previous.sessionKey);
      expect(String(second.message)).toContain("Add a chart.");
      expect(await runById(db, run.id)).toMatchObject({ status: "done", continuesRunId: null, method: "api_key" });
    });

    it("says what is missing when no connection is set up", async () => {
      await writeConnection(db, { method: "api_key", subscription: { model: "claude-sonnet-5-5" }, apiKey: null });
      const taskId = await task();
      const run = (await enqueueRun(db, taskId, input, "manual"))!;
      await work();
      expect(called("sessions.create")).toHaveLength(0);
      expect(await runById(db, run.id)).toMatchObject({ status: "failed", method: null });
      expect((await systemComment(taskId)).key).toBe("agentRun.systemNotConnected");
    });

    it.each([
      ["agentRun.systemKeyRefused", "⚠️ Couldn't sign in to the AI service. Sign in again under Models."],
      ["agentRun.systemNoCredit", "⚠️ The AI service reported a billing problem."],
      ["agentRun.systemLimit", "⚠️ The AI service needs a short break. Please try again in a few minutes."],
      ["agentRun.systemNoModel", "⚠️ This model was not found."],
      ["agentRun.systemUnreachable", "⚠️ Couldn't connect to the AI service. Check your connection, then try again."],
    ])("explains the failure on the task: %s", async (key, error) => {
      await use("api_key");
      const taskId = await task();
      const run = (await enqueueRun(db, taskId, input, "manual"))!;
      gateway.handlers["agent.wait"] = () => ({ status: "error", error: { message: error } });
      await work();
      expect(await runById(db, run.id)).toMatchObject({ status: "failed", error });
      expect(await systemComment(taskId)).toMatchObject({ key, vars: { provider: "DeepSeek", error } });
      expect((await readConnection(db)).health.api_key).toMatchObject({ ok: false, source: "run", error });
      // The membership has nothing to do with it.
      expect((await readConnection(db)).health.subscription).toBeNull();
    });

    it("still says that the account is empty while OpenClaw rests the provider", async () => {
      await use("api_key");
      await enqueueRun(db, await task(), input, "manual");
      gateway.handlers["agent.wait"] = () => ({ status: "error", error: { message: "⚠️ The AI service reported a billing problem." } });
      await work();

      // The next task is refused without a word about the account.
      const taskId = await task();
      const run = (await enqueueRun(db, taskId, input, "manual"))!;
      gateway.handlers["models.list"] = () => ({
        models: [{ id: "deepseek-v4-pro", available: false, unavailableReason: "cooldown" }],
        providerOutcomes: [{ provider: "deepseek", status: "ready" }],
      });
      gateway.handlers["sessions.create"] = () => {
        throw new Error('Runtime "openclaw" is not available for deepseek/deepseek-v4-pro. Refresh the model catalog and choose again.');
      };
      await work();
      expect(await runById(db, run.id)).toMatchObject({ status: "failed" });
      expect((await systemComment(taskId)).key).toBe("agentRun.systemNoCredit");
      expect((await readConnection(db)).health.api_key).toMatchObject({ ok: false, error: "⚠️ The AI service reported a billing problem." });
    });

    it("asks for the models once more when OpenClaw's config changes meanwhile", async () => {
      await use("api_key");
      const run = (await enqueueRun(db, await task(), input, "manual"))!;
      let asked = 0;
      gateway.handlers["models.list"] = () => {
        if (++asked === 1) throw new Error("Model catalog changed while preparing this result. Retry the request.");
        return { models: [], providerOutcomes: [{ provider: "deepseek", status: "ready" }] };
      };
      await work();
      expect(asked).toBe(2);
      expect(await runById(db, run.id)).toMatchObject({ status: "done" });
    });

    it("finds out why where OpenClaw doesn't say", async () => {
      await use("api_key");
      const taskId = await task();
      await enqueueRun(db, taskId, input, "manual");
      gateway.handlers["models.list"] = () => ({ providerOutcomes: [{ provider: "deepseek", status: "auth-rejected" }] });
      gateway.handlers["agent.wait"] = () => ({ status: "error", error: { message: "⚠️ OpenClaw couldn't finish this reply." } });
      await work();
      expect((await systemComment(taskId)).key).toBe("agentRun.systemKeyRefused");
    });
  });

  it("waits for OpenClaw's count of the turn that just ended", async () => {
    const run = (await enqueueRun(db, await task(), input, "manual"))!;
    let ended = false;
    gateway.handlers["agent.wait"] = () => {
      ended = true;
      return { status: "ok" };
    };
    let asked = 0;
    gateway.handlers["sessions.usage"] = () => {
      if (!ended) return { totals: { totalTokens: 0 }, cacheStatus: { status: "refreshing" } };
      // The first answer after the turn is still the old count.
      const counted = ++asked > 1;
      return { totals: { totalTokens: counted ? 42_000 : 0 }, cacheStatus: { status: counted ? "fresh" : "refreshing" } };
    };
    await work();
    expect(await runById(db, run.id)).toMatchObject({ status: "done", tokensUsed: 42_000 });
    // Never the same question twice, or OpenClaw would repeat its last answer.
    const limits = called("sessions.usage").map((call) => call.params.limit);
    expect(new Set(limits).size).toBe(limits.length);
  });
});
