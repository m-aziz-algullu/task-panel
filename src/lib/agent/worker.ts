import "server-only";

import { inArray } from "drizzle-orm";
import { getDb, schema, type Db } from "../db";
import { listComments, loadTask } from "../data";
import { GatewayUnavailableError, gatewayRequest } from "../openclaw/client";
import { gatewayConnection } from "../openclaw/connection";
import type { LimitMode, RunStatus, Status, Task } from "../types";
import { noteRunAnswered, noteRunFailure, readConnection } from "./connection";
import {
  connectionProblem,
  isFailedTurnNotice,
  refModel,
  refProvider,
  runTarget,
  turnTarget,
  type TurnTarget,
} from "./connection-shape";
import { continuesAfterRun, continuesSession, followUpInput, runTokens, type SessionContext } from "./continuation";
import { buildFollowUpPrompt, buildRunPrompt, parseRunReport } from "./prompt";
import { providerName } from "./providers";
import { errorText, turnReply } from "./reply";
import {
  adminCommentsSince,
  claimNextRun,
  enqueueRun,
  finalizeRun,
  markRunStarted,
  newSessionKey,
  requeueRun,
  runById,
  runStatus,
  runningRuns,
  updateRun,
  type RunRow,
} from "./runs";
import { getAgentSettings } from "./settings";
import { effectiveThinking, type AgentSettings } from "./settings-shape";
import { systemCommentBody } from "./system-comments";
import { createSession, explainFailure, retargetSession, type TurnStarted } from "./turns";

const { tags } = schema;

const TICK_MS = 5_000;
/** How long one agent.wait call blocks before the watcher checks usage and deadlines again. */
const WAIT_SLICE_MS = 10_000;
/** OpenClaw's own turn timeout gets a little head start before Task Panel steps in. */
const DEADLINE_GRACE_MS = 60_000;

type WaitResult = { status?: string; error?: unknown; message?: string };

/**
 * A follow-up starts a new conversation instead: the one it was meant to continue
 * doesn't exist (anymore), belongs to another method or provider, or has grown too
 * big to carry on.
 */
class NewSessionNeeded extends Error {}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

type SessionUsage = { totals?: { totalTokens?: number }; cacheStatus?: { status?: string } };

let usageRequests = 0;

/**
 * The OpenClaw session's token total so far; null when it can't be read (not
 * recorded yet right after the session starts, or the call failed). Throws
 * GatewayUnavailableError while the Gateway is unreachable.
 *
 * OpenClaw counts in the background and answers with what it has until then; `final`
 * waits for the new count, for a total that has to include the turn that just ended.
 */
async function sessionTokens(sessionKey: string, { final = false } = {}): Promise<number | null> {
  try {
    for (let attempt = 1; ; attempt++) {
      const usage = await gatewayRequest<SessionUsage>("sessions.usage", {
        key: sessionKey,
        // How many sessions to list, and there is one. OpenClaw repeats the same answer to
        // the same question for half a minute, so each question is a little different.
        limit: 1 + (usageRequests++ % 1_000),
      });
      const counted = !usage.cacheStatus || usage.cacheStatus.status === "fresh";
      if (counted || !final || attempt === 8) return usage.totals?.totalTokens ?? null;
      await sleep(400);
    }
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
 * The comment a failed run leaves: what to do about it when the connection to the
 * model is to blame, the error itself when it isn't.
 */
function failureComment(target: TurnTarget | null, error: string): string {
  if (!target) return systemCommentBody("agentRun.systemFailed", { error });
  const provider = target.method === "subscription" ? "Claude" : providerName(target.provider);
  switch (connectionProblem(target.method, error)) {
    case "setup":
    case "auth":
      return target.method === "subscription"
        ? systemCommentBody("agentRun.systemClaudeSignIn", { error })
        : systemCommentBody("agentRun.systemKeyRefused", { provider, error });
    case "credit":
      return systemCommentBody("agentRun.systemNoCredit", { provider, error });
    case "limit":
      return systemCommentBody("agentRun.systemLimit", { provider, error });
    case "model":
      return systemCommentBody("agentRun.systemNoModel", { provider, model: refModel(target.model), error });
    case "unreachable":
      return systemCommentBody("agentRun.systemUnreachable", { provider, error });
    default:
      return systemCommentBody("agentRun.systemFailed", { error });
  }
}

/** Ends the run as failed and records what the failure says about the connection. */
async function failRun(db: Db, run: RunRow, text: string, extra: { tokensUsed?: number; moveTo?: Status } = {}) {
  const target = runTarget(run);
  const error = target ? await explainFailure(db, target, text) : text;
  if (target) await noteRunFailure(db, target, error);
  const comment = { author: "system" as const, body: failureComment(target, error) };
  await finalizeRun(db, run, { status: "failed", error, comment, ...extra });
}

export class AgentWorker {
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
      const settings = await getAgentSettings(db);
      const running = await runningRuns(db);
      // Runs left running by an earlier process (a restart or deploy): watch them again.
      for (const row of running) {
        if (this.watching.has(row.id)) continue;
        if (row.openclawRunId) this.track(db, row.id, () => this.watch(db, row));
        else await requeueRun(db, row);
      }
      let free = settings.concurrency - running.length;
      while (free-- > 0) {
        const claimed = await claimNextRun(db);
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

  /** An admin commented while the run worked: carry the conversation on with them. */
  private async continueAfter(db: Db, runId: number) {
    const run = await runById(db, runId);
    if (!run?.startedAt || run.status === "queued" || run.status === "running") return;
    const task = await loadTask(db, run.taskId);
    if (!task) return;
    const comments = await adminCommentsSince(db, run.taskId, new Date(run.startedAt));
    const goOn = continuesAfterRun({
      runStatus: run.status as RunStatus,
      taskStatus: task.status,
      adminCommentsSinceStart: comments,
    });
    if (!goOn) return;
    await enqueueRun(db, run.taskId, followUpInput({ ...run, limitMode: run.limitMode as LimitMode }), "comment", run);
  }

  private async dispatch(db: Db, claimed: RunRow) {
    const task = await loadTask(db, claimed.taskId);
    if (!task || !gatewayConnection()) {
      await finalizeRun(db, claimed, { status: "failed", error: task ? "agent disabled" : "task not found" });
      return;
    }
    const settings = await getAgentSettings(db);

    // Decided now, not when it was queued: a run waiting through a switch takes the new method.
    const { connection } = await readConnection(db);
    const target = turnTarget(connection, connection.method, claimed.model);
    if (!target) {
      await finalizeRun(db, claimed, {
        status: "failed",
        error: "no connection to a model",
        comment: { author: "system", body: systemCommentBody("agentRun.systemNotConnected") },
      });
      return;
    }
    const run: RunRow = { ...claimed, method: target.method, usedModel: target.model };
    await updateRun(db, run.id, { method: run.method, usedModel: run.usedModel });

    let started: TurnStarted;
    let current = run;
    try {
      if (run.continuesRunId) {
        try {
          ({ started, run: current } = await this.sendFollowUp(db, run, task, target));
        } catch (error) {
          // The conversation is gone (never started, deleted or reset) or too big:
          // start a new one that sees the whole task and its comments instead.
          if (!(error instanceof NewSessionNeeded) && !/session not found/i.test(errorText(error))) throw error;
          current = { ...run, sessionKey: newSessionKey(run.taskId), continuesRunId: null, usageBaseline: 0 };
          await updateRun(db, run.id, { sessionKey: current.sessionKey, continuesRunId: null, usageBaseline: 0 });
          started = await this.startConversation(db, current, task, target, settings);
        }
      } else {
        started = await this.startConversation(db, run, task, target, settings);
      }
    } catch (error) {
      if (error instanceof GatewayUnavailableError) {
        // Probably still starting next to the app; try again on a later tick.
        await requeueRun(db, current);
        await sleep(TICK_MS);
        return;
      }
      await failRun(db, current, errorText(error));
      return;
    }
    if (!started.runId || started.runError) {
      await failRun(db, current, started.runError?.message ?? "the run did not start");
      return;
    }
    if (!(await markRunStarted(db, current, started.runId))) {
      // Stopped (or its task deleted) while the turn was starting: the stop had no
      // OpenClaw run to abort yet, so the turn would carry on unseen.
      await abortSession({ ...current, openclawRunId: started.runId });
      return;
    }
    await this.watch(db, { ...current, openclawRunId: started.runId, startedAt: current.startedAt ?? new Date() });
  }

  /** The first turn of a task's conversation: a new OpenClaw session with the whole task. */
  private async startConversation(
    db: Db,
    run: RunRow,
    task: Task,
    target: TurnTarget,
    settings: AgentSettings,
  ): Promise<TurnStarted> {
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
    return createSession(
      {
        key: run.sessionKey,
        // Labels must be unique in OpenClaw; the session key's tail differs per attempt.
        label: `Task #${task.id} · ${run.sessionKey.slice(-8)} · ${task.title}`.slice(0, 120),
        message,
        timeoutMs: run.timeoutSeconds * 1000,
        agentId: run.agentId,
        thinking: effectiveThinking(run.thinking),
      },
      target,
    );
  }

  /** A follow-up turn in the task's existing session, with just what's new. */
  private async sendFollowUp(
    db: Db,
    run: RunRow,
    task: Task,
    target: TurnTarget,
  ): Promise<{ started: TurnStarted; run: RunRow }> {
    const previous = run.continuesRunId ? await runById(db, run.continuesRunId) : null;
    // A conversation stays with the method and provider it was held on.
    if (previous?.method !== target.method || refProvider(previous.usedModel ?? "") !== target.provider) {
      throw new NewSessionNeeded(run.sessionKey);
    }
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
    const usageBaseline = await sessionTokens(run.sessionKey, { final: true });
    if (usageBaseline == null) throw new NewSessionNeeded(run.sessionKey);
    await updateRun(db, run.id, { usageBaseline });
    await retargetSession(
      { key: run.sessionKey, agentId: run.agentId, thinking: effectiveThinking(run.thinking) },
      target,
    );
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
    const target = runTarget(run);
    const startedAt = run.startedAt ? new Date(run.startedAt).getTime() : Date.now();
    const deadline = startedAt + run.timeoutSeconds * 1000 + DEADLINE_GRACE_MS;
    let tokensUsed = run.tokensUsed;
    const spent = async (options?: { final: boolean }) => {
      const total = await sessionTokens(run.sessionKey, options).catch(() => null);
      return total == null ? tokensUsed : runTokens(total, run.usageBaseline);
    };

    while (true) {
      const status = await runStatus(db, run.id);
      // The stop button (or removing the agent tag) ended it, and aborted the session.
      if (status !== "running") {
        // Its task was deleted, and the run with it: nobody else stops the session.
        if (status == null) await abortSession(run);
        return;
      }

      const used = await spent();
      if (used !== tokensUsed) {
        tokensUsed = used;
        await updateRun(db, run.id, { tokensUsed });
      }
      if (run.limitMode === "hard" && tokensUsed >= run.tokenLimit) {
        await abortSession(run);
        await finalizeRun(db, run, {
          status: "budget_exceeded",
          tokensUsed,
          moveTo: settings.statusOnBlocked,
          comment: {
            author: "system",
            body: systemCommentBody("agentRun.systemBudget", { used: tokensUsed, limit: run.tokenLimit }),
          },
        });
        return;
      }
      if (Date.now() > deadline) {
        await abortSession(run);
        await finalizeRun(db, run, {
          status: "timed_out",
          tokensUsed,
          moveTo: settings.statusOnBlocked,
          comment: {
            author: "system",
            body: systemCommentBody("agentRun.systemTimedOut", { minutes: Math.round(run.timeoutSeconds / 60) }),
          },
        });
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
        await failRun(db, run, errorText(error), { tokensUsed, moveTo: settings.statusOnBlocked });
        return;
      }

      const waited = result.status ?? "";
      // "timeout" means only that this wait slice ended; the run goes on.
      if (waited === "timeout" || waited === "pending" || waited === "running" || waited === "") continue;

      tokensUsed = await spent({ final: true });
      if (waited === "cancelled" || waited === "aborted") {
        await finalizeRun(db, run, {
          status: "aborted",
          tokensUsed,
          comment: { author: "system", body: systemCommentBody("agentRun.systemAborted") },
        });
        return;
      }
      if (waited === "error" || waited === "failed") {
        await failRun(db, run, errorText(result.error ?? result.message), {
          tokensUsed,
          moveTo: settings.statusOnBlocked,
        });
        return;
      }
      // The turn is over: the agent's final message is its report. Without one the
      // app says so, so every run leaves a comment behind.
      if ((await runStatus(db, run.id)) !== "running") return;
      const reply = await finalReply(run, result);
      if (target && isFailedTurnNotice(target.method, reply)) {
        await failRun(db, run, reply, { tokensUsed, moveTo: settings.statusOnBlocked });
        return;
      }
      if (reply && target) await noteRunAnswered(db, target);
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
