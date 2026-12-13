import "server-only";

import { randomUUID } from "node:crypto";
import { inArray } from "drizzle-orm";
import { getDb, schema, type Db } from "../db";
import { listComments, loadTask } from "../data";
import { GatewayUnavailableError, gatewayRequest } from "../openclaw/client";
import { gatewayConnection } from "../openclaw/connection";
import type { LimitMode, RunStatus, Status, Task } from "../types";
import { isClaudeAuthError } from "./claude-auth";
import { noteRunAnswered, noteRunFailure } from "./claude-health";
import { continuesAfterRun, continuesSession, followUpInput, runTokens, type SessionContext } from "./continuation";
import { buildFollowUpPrompt, buildRunPrompt, parseRunReport } from "./prompt";
import { errorText, turnReply } from "./reply";
import {
  adoptRun,
  claimNextRun,
  enqueueRun,
  finalizeRun,
  markRunStarted,
  newSessionKey,
  renewLeases,
  requeueRun,
  runById,
  runHold,
  runningRuns,
  updateRun,
  userCommentsSince,
  type RunRow,
} from "./runs";
import { getAgentSettings } from "./settings";
import { effectiveThinking, type AgentSettings } from "./settings-shape";
import { systemCommentBody } from "./system-comments";

const { tags } = schema;

const TICK_MS = 5_000;
/** How long one agent.wait call blocks before the watcher checks usage and deadlines again. */
const WAIT_SLICE_MS = 10_000;
/** OpenClaw's own turn timeout gets a little head start before Task Panel steps in. */
const DEADLINE_GRACE_MS = 60_000;

type WaitResult = { status?: string; error?: unknown; message?: string };
type TurnStarted = { runId?: string; runStarted?: boolean; runError?: { message?: string } };

/**
 * A follow-up starts a new conversation instead: the one it was meant to continue
 * doesn't exist (anymore), or it has grown too big to carry on.
 */
class NewSessionNeeded extends Error {}

/** Another worker took the run over while this one was starting it. */
class LeaseLost extends Error {}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * The OpenClaw session's token total so far; null when it can't be read (not
 * recorded yet right after the session starts, or the call failed). Throws
 * GatewayUnavailableError while the Gateway is unreachable.
 */
async function sessionTokens(sessionKey: string): Promise<number | null> {
  try {
    const usage = await gatewayRequest<{ totals?: { totalTokens?: number } }>("sessions.usage", { key: sessionKey });
    return usage.totals?.totalTokens ?? null;
  } catch (error) {
    if (error instanceof GatewayUnavailableError) throw error;
    return null;
  }
}

/** Stops the run's OpenClaw session; best effort, the run is ended in Task Panel either way. */
export async function abortSession(run: RunRow): Promise<void> {
  try {
    await gatewayRequest("sessions.abort", {
      key: run.sessionKey,
      ...(run.openclawRunId ? { runId: run.openclawRunId } : {}),
      ...(run.agentId ? { agentId: run.agentId } : {}),
      clearQueued: true,
    });
  } catch (error) {
    console.warn(`[agent] Could not abort run ${run.id}:`, errorText(error));
  }
}

/** The agent's final message: its report on the task. */
function finalReply(run: RunRow, result: unknown): Promise<string | null> {
  return turnReply({ runId: run.openclawRunId, sessionKey: run.sessionKey, agentId: run.agentId, result });
}

/**
 * A run that ended with an error. When Claude Code refused to authenticate, the
 * comment says to sign in again instead of showing a bare error, and the agent
 * page shows the sign-in as expired (`noteRunFailure`).
 */
function failure(reason: string) {
  const key = isClaudeAuthError(reason) ? "agentRun.systemClaudeSignIn" : "agentRun.systemFailed";
  return {
    status: "failed" as const,
    error: reason,
    comment: { author: "system" as const, body: systemCommentBody(key, { error: reason }) },
  };
}

/** OpenClaw's notice for a turn that failed before the model replied. */
function isFailedTurnNotice(reply: string | null): boolean {
  return !!reply && /^\s*your request couldn[’']t be completed\b/i.test(reply);
}

/** Ends the run as failed and records what the error says about the Claude sign-in. */
async function failRun(
  db: Db,
  run: RunRow,
  owner: string,
  reason: string,
  extra: { tokensUsed?: number; moveTo?: Status } = {},
) {
  await noteRunFailure(db, reason);
  await finalizeRun(db, run, { ...failure(reason), ...extra }, owner);
}

export class AgentWorker {
  /**
   * This worker's lease owner id, unique per process: on a start-first redeploy
   * the old and the new container work the same queue, and a run belongs to
   * whichever worker holds its lease.
   */
  readonly id = randomUUID();
  private watching = new Set<number>();
  private timer: ReturnType<typeof setInterval> | undefined;
  private ticking: Promise<void> | undefined;
  private work = new Set<Promise<void>>();

  start() {
    if (this.timer) return;
    this.timer = setInterval(() => void this.tick(), TICK_MS);
    void this.tick();
  }

  /** Picks up new work right away instead of on the next tick. */
  poke() {
    void this.tick();
  }

  /** Resolves once no tick and no run this worker follows is in flight. */
  async idle(): Promise<void> {
    while (this.ticking || this.work.size > 0) {
      await Promise.allSettled([this.ticking, ...this.work]);
    }
  }

  private tick(): Promise<void> {
    this.ticking ??= this.runTick().finally(() => {
      this.ticking = undefined;
    });
    return this.ticking;
  }

  private async runTick() {
    try {
      const db = await getDb();
      // The heartbeat: keeps this worker's runs its own.
      await renewLeases(db, this.id, [...this.watching]);
      const settings = await getAgentSettings(db);
      const running = await runningRuns(db);
      let busy = running.length;
      // Runs whose worker stopped renewing its lease (a crash, or the old container
      // of a redeploy once it's gone): take them over. A run another live process
      // works on keeps its lease and is left alone.
      for (const row of running) {
        if (this.watching.has(row.id)) continue;
        const adopted = await adoptRun(db, row.id, this.id);
        if (!adopted) continue;
        if (adopted.openclawRunId) this.track(db, adopted.id, () => this.watch(db, adopted));
        // It never got as far as starting a turn: start it again from the queue.
        else {
          await requeueRun(db, adopted, this.id);
          busy--;
        }
      }
      let free = settings.concurrency - busy;
      while (free-- > 0) {
        const claimed = await claimNextRun(db, this.id);
        if (!claimed) break;
        this.track(db, claimed.id, () => this.dispatch(db, claimed));
      }
    } catch (error) {
      console.error("[agent] Worker tick failed:", error);
    }
  }

  private track(db: Db, runId: number, work: () => Promise<void>) {
    this.watching.add(runId);
    const done: Promise<void> = work()
      .then(() => this.continueAfter(db, runId))
      .catch((error) => console.error(`[agent] Run ${runId} failed:`, error))
      .finally(() => {
        this.watching.delete(runId);
        this.work.delete(done);
        this.poke();
      });
    this.work.add(done);
  }

  /** The user commented while the run worked: carry the conversation on with them. */
  private async continueAfter(db: Db, runId: number) {
    const run = await runById(db, runId);
    if (!run?.startedAt || run.status === "queued" || run.status === "running") return;
    const task = await loadTask(db, run.taskId);
    if (!task) return;
    const comments = await userCommentsSince(db, run.taskId, new Date(run.startedAt));
    const goOn = continuesAfterRun({
      runStatus: run.status as RunStatus,
      taskStatus: task.status,
      userCommentsSinceStart: comments,
    });
    if (!goOn) return;
    await enqueueRun(db, run.taskId, followUpInput({ ...run, limitMode: run.limitMode as LimitMode }), "comment", run);
  }

  private async dispatch(db: Db, run: RunRow) {
    const task = await loadTask(db, run.taskId);
    if (!task || !gatewayConnection()) {
      await finalizeRun(db, run, { status: "failed", error: task ? "agent disabled" : "task not found" }, this.id);
      return;
    }
    const settings = await getAgentSettings(db);

    let started: TurnStarted;
    let current = run;
    try {
      if (run.continuesRunId) {
        try {
          ({ started, run: current } = await this.sendFollowUp(db, run, task));
        } catch (error) {
          // The conversation is gone (never started, deleted or reset) or too big:
          // start a new one that sees the whole task and its comments instead.
          if (!(error instanceof NewSessionNeeded) && !/session not found/i.test(errorText(error))) throw error;
          current = { ...run, sessionKey: newSessionKey(run.taskId), continuesRunId: null, usageBaseline: 0 };
          const moved = await updateRun(db, run.id, this.id, {
            sessionKey: current.sessionKey,
            continuesRunId: null,
            usageBaseline: 0,
          });
          if (!moved) return;
          started = await this.createSession(db, current, task, settings);
        }
      } else {
        started = await this.createSession(db, run, task, settings);
      }
    } catch (error) {
      if (error instanceof LeaseLost) return;
      if (error instanceof GatewayUnavailableError) {
        // Probably still starting next to the app; try again on a later tick.
        await requeueRun(db, current, this.id);
        await sleep(TICK_MS);
        return;
      }
      await failRun(db, current, this.id, errorText(error));
      return;
    }
    if (!started.runId || started.runError) {
      await failRun(db, current, this.id, started.runError?.message ?? "the run did not start");
      return;
    }
    if (!(await markRunStarted(db, current, started.runId, this.id))) {
      // Stopped (or its task deleted, or taken over by another worker) while the
      // turn was starting: nobody had this OpenClaw run to abort yet, so the turn
      // would carry on unseen.
      await abortSession({ ...current, openclawRunId: started.runId });
      return;
    }
    await this.watch(db, { ...current, openclawRunId: started.runId, startedAt: current.startedAt ?? new Date() });
  }

  /** The first turn of a task's conversation: a new OpenClaw session with the whole task. */
  private async createSession(db: Db, run: RunRow, task: Task, settings: AgentSettings): Promise<TurnStarted> {
    const [comments, tagRows] = await Promise.all([
      listComments(db, task.id),
      task.tagIds.length
        ? db.select({ name: tags.name }).from(tags).where(inArray(tags.id, task.tagIds))
        : Promise.resolve([]),
    ]);
    const message = buildRunPrompt({
      task,
      tagNames: tagRows.map((tag) => tag.name),
      comments,
      instructions: settings.instructions,
      tokenLimit: run.tokenLimit,
      limitMode: run.limitMode as LimitMode,
      timeoutSeconds: run.timeoutSeconds,
    });
    return gatewayRequest<TurnStarted>(
      "sessions.create",
      {
        // No idempotency key: the Gateway only takes one from device-paired clients.
        // The unique session key (renewed on requeue) keeps a run from starting twice.
        key: run.sessionKey,
        // Labels must be unique in OpenClaw; the session key's tail differs per attempt.
        label: `Task #${task.id} · ${run.sessionKey.slice(-8)} · ${task.title}`.slice(0, 120),
        message,
        timeoutMs: run.timeoutSeconds * 1000,
        ...(run.agentId ? { agentId: run.agentId } : {}),
        ...(run.model ? { model: run.model } : {}),
        thinkingLevel: effectiveThinking(run.thinking),
      },
      { timeoutMs: 60_000, connectTimeoutMs: 15_000 },
    );
  }

  /** A follow-up turn in the task's existing session, with just what's new. */
  private async sendFollowUp(db: Db, run: RunRow, task: Task): Promise<{ started: TurnStarted; run: RunRow }> {
    const previous = run.continuesRunId ? await runById(db, run.continuesRunId) : null;
    const since = new Date(previous?.startedAt ?? previous?.createdAt ?? 0);
    const newComments = (await listComments(db, task.id)).filter(
      (comment) => comment.author === "user" && new Date(comment.createdAt) > since,
    );
    // Token usage is per session; this run spends what's added from here on.
    // Checked first: patching a missing session would quietly create an empty one,
    // and the agent would get this short follow-up without the task's history.
    const described = await gatewayRequest<{ session?: SessionContext & { sessionId?: string } }>("sessions.describe", {
      key: run.sessionKey,
      ...(run.agentId ? { agentId: run.agentId } : {}),
    });
    if (!described.session?.sessionId) throw new NewSessionNeeded(run.sessionKey);
    // Every turn re-reads the whole conversation; the task's comments, the agent's
    // earlier reports included, carry what matters into a new one for much less.
    if (!continuesSession(described.session)) throw new NewSessionNeeded(run.sessionKey);
    // Without it the run would be charged the whole conversation so far, and a hard
    // budget would end it at once; a new session counts from zero instead.
    const usageBaseline = await sessionTokens(run.sessionKey);
    if (usageBaseline == null) throw new NewSessionNeeded(run.sessionKey);
    if (!(await updateRun(db, run.id, this.id, { usageBaseline }))) throw new LeaseLost();
    await gatewayRequest("sessions.patch", {
      key: run.sessionKey,
      ...(run.agentId ? { agentId: run.agentId } : {}),
      ...(run.model ? { model: run.model } : {}),
      thinkingLevel: effectiveThinking(run.thinking),
    });
    const started = await gatewayRequest<TurnStarted>(
      "sessions.send",
      {
        key: run.sessionKey,
        message: buildFollowUpPrompt({
          task,
          newComments,
          tokenLimit: run.tokenLimit,
          limitMode: run.limitMode as LimitMode,
          timeoutSeconds: run.timeoutSeconds,
        }),
        timeoutMs: run.timeoutSeconds * 1000,
        ...(run.agentId ? { agentId: run.agentId } : {}),
      },
      { timeoutMs: 60_000, connectTimeoutMs: 15_000 },
    );
    return { started, run: { ...run, usageBaseline } };
  }

  /** Follows a running run until it ends, enforcing the hard budget and the time limit. */
  private async watch(db: Db, run: RunRow) {
    const settings = await getAgentSettings(db);
    const startedAt = run.startedAt ? new Date(run.startedAt).getTime() : Date.now();
    const deadline = startedAt + run.timeoutSeconds * 1000 + DEADLINE_GRACE_MS;
    let tokensUsed = run.tokensUsed;
    const spent = async () => {
      const total = await sessionTokens(run.sessionKey).catch(() => null);
      return total == null ? tokensUsed : runTokens(total, run.usageBaseline);
    };

    while (true) {
      const hold = await runHold(db, run.id, this.id);
      // Its task was deleted, and the run with it: nobody else stops the session.
      if (hold == null) {
        await abortSession(run);
        return;
      }
      // The stop button (or removing the agent tag) ended it, and aborted the
      // session; or another worker took it over and watches it now.
      if (!hold.held) return;

      const used = await spent();
      if (used !== tokensUsed) {
        tokensUsed = used;
        if (!(await updateRun(db, run.id, this.id, { tokensUsed }))) continue;
      }
      if (run.limitMode === "hard" && tokensUsed >= run.tokenLimit) {
        const ended = await finalizeRun(
          db,
          run,
          {
            status: "budget_exceeded",
            tokensUsed,
            moveTo: settings.statusOnBlocked,
            comment: {
              author: "system",
              body: systemCommentBody("agentRun.systemBudget", { used: tokensUsed, limit: run.tokenLimit }),
            },
          },
          this.id,
        );
        // Only the worker that ended the run stops the turn: a run taken over is the new owner's.
        if (ended) await abortSession(run);
        return;
      }
      if (Date.now() > deadline) {
        const ended = await finalizeRun(
          db,
          run,
          {
            status: "timed_out",
            tokensUsed,
            moveTo: settings.statusOnBlocked,
            comment: {
              author: "system",
              body: systemCommentBody("agentRun.systemTimedOut", { minutes: Math.round(run.timeoutSeconds / 60) }),
            },
          },
          this.id,
        );
        if (ended) await abortSession(run);
        return;
      }

      let result: WaitResult;
      try {
        result = await gatewayRequest<WaitResult>(
          "agent.wait",
          { runId: run.openclawRunId, timeoutMs: WAIT_SLICE_MS },
          { timeoutMs: WAIT_SLICE_MS + 15_000, connectTimeoutMs: 15_000 },
        );
      } catch (error) {
        if (error instanceof GatewayUnavailableError) {
          await sleep(TICK_MS);
          continue;
        }
        await failRun(db, run, this.id, errorText(error), { tokensUsed, moveTo: settings.statusOnBlocked });
        return;
      }

      const waited = result.status ?? "";
      // "timeout" means only that this wait slice ended; the run goes on.
      if (waited === "timeout" || waited === "pending" || waited === "running" || waited === "") continue;

      tokensUsed = await spent();
      if (waited === "cancelled" || waited === "aborted") {
        await finalizeRun(
          db,
          run,
          {
            status: "aborted",
            tokensUsed,
            comment: { author: "system", body: systemCommentBody("agentRun.systemAborted") },
          },
          this.id,
        );
        return;
      }
      if (waited === "error" || waited === "failed") {
        await failRun(db, run, this.id, errorText(result.error ?? result.message), {
          tokensUsed,
          moveTo: settings.statusOnBlocked,
        });
        return;
      }
      // The turn is over: the agent's final message is its report. Without one the
      // app says so, so every run leaves a comment behind.
      if (!(await runHold(db, run.id, this.id))?.held) return;
      const reply = await finalReply(run, result);
      // OpenClaw can end a turn Claude never took with its "Your request couldn't be
      // completed: …" notice as the final message: a failed run, not a report.
      if (isFailedTurnNotice(reply) && isClaudeAuthError(reply)) {
        await failRun(db, run, this.id, reply!, { tokensUsed, moveTo: settings.statusOnBlocked });
        return;
      }
      if (reply) await noteRunAnswered(db);
      const report = parseRunReport(reply);
      await finalizeRun(
        db,
        run,
        report
          ? {
              status: report.outcome,
              error: report.missingResult ? "report without a RESULT line" : null,
              tokensUsed,
              moveTo: report.outcome === "done" ? settings.statusOnDone : settings.statusOnBlocked,
              comment: { author: "agent", body: report.body },
            }
          : {
              status: "blocked",
              error: "ended without a report",
              tokensUsed,
              moveTo: settings.statusOnBlocked,
              comment: { author: "system", body: systemCommentBody("agentRun.systemNoReportEmpty") },
            },
        this.id,
      );
      return;
    }
  }
}

const globalForWorker = globalThis as unknown as { taskPanelAgentWorker?: AgentWorker };

function worker(): AgentWorker {
  globalForWorker.taskPanelAgentWorker ??= new AgentWorker();
  return globalForWorker.taskPanelAgentWorker;
}

export function startAgentWorker(): void {
  worker().start();
}

export function pokeAgentWorker(): void {
  if (gatewayConnection()) worker().poke();
}
