import "server-only";

import { randomUUID } from "node:crypto";
import type { Db } from "../db";
import { GatewayUnavailableError, gatewayRequest } from "../openclaw/client";
import { AGENT_SESSION_KEY_PREFIX } from "../types";
import { recordHealth } from "./connection";
import { connectionProblem, type ConnectionProblem, type TurnTarget } from "./connection-shape";
import { agentProvider } from "./providers";
import { errorText, turnReply } from "./reply";
import { serverModels } from "./server-models";
import { getAgentSettings } from "./settings";
import { createSession, explainFailure } from "./turns";

/** The check's own turn limit; a working connection answers in seconds. */
const CHECK_TIMEOUT_MS = 90_000;
const WAIT_SLICE_MS = 10_000;
const CHECK_PROMPT = "This is an automated connection check. Reply with the single word OK and nothing else.";

export type CheckResult =
  | { ok: true }
  /** `gateway`: OpenClaw itself wasn't there to ask, which says nothing about the connection. */
  | { ok: false; problem: ConnectionProblem | "gateway"; error: string };

type WaitResult = { status?: string; error?: unknown; message?: string };

const globalForCheck = globalThis as unknown as { taskPanelChecks?: Map<string, Promise<CheckResult>> };

/**
 * Proves a connection the only honest way: one tiny real turn, through the same agent
 * as task runs. OpenClaw's config can't tell a dead Claude Code session from a live
 * one, or a key without credit from a good one. (Claude Code refreshes its session on
 * the way, so one that can still be refreshed passes and stays fresh.) Callers that
 * ask for the same thing at once share one turn.
 */
export function checkConnection(db: Db, target: TurnTarget): Promise<CheckResult> {
  const running = (globalForCheck.taskPanelChecks ??= new Map());
  const key = [target.method, target.model, target.baseUrl].join(" ");
  const check = running.get(key) ?? probe(db, target).finally(() => running.delete(key));
  running.set(key, check);
  return check;
}

/** Checks a saved connection and remembers the result for the agent page. */
export async function checkAndRecord(db: Db, target: TurnTarget): Promise<CheckResult> {
  const result = await checkConnection(db, target);
  if (result.ok || result.problem !== "gateway") {
    await recordHealth(db, target, { ok: result.ok, source: "check", error: result.ok ? null : result.error });
  }
  return result;
}

async function probe(db: Db, target: TurnTarget): Promise<CheckResult> {
  const failed = async (text: string): Promise<CheckResult> => {
    const error = await explainFailure(db, target, text);
    return { ok: false, problem: connectionProblem(target.method, error), error };
  };
  // OpenClaw keeps trying a server that isn't there for over a minute, which is right for
  // a run but not for somebody waiting on the page.
  const server = target.baseUrl ? agentProvider(target.provider) : null;
  if (server) {
    const answer = await serverModels(server, target.baseUrl!, "");
    if (!answer.ok && answer.problem === "unreachable") return { ok: false, problem: answer.problem, error: answer.detail };
  }
  const { agentId } = await getAgentSettings(db);
  const agent = agentId ? { agentId } : {};
  const key = `${AGENT_SESSION_KEY_PREFIX}check:${randomUUID()}`;
  let runId: string | undefined;
  let finished = false;
  try {
    const started = await createSession(
      {
        key,
        label: `Connection check · ${key.slice(-8)}`,
        message: CHECK_PROMPT,
        timeoutMs: CHECK_TIMEOUT_MS,
        agentId,
        thinking: "off",
      },
      target,
    );
    if (started.runError || !started.runId) {
      finished = true;
      return await failed(started.runError?.message ?? "the check did not start");
    }
    runId = started.runId;
    const deadline = Date.now() + CHECK_TIMEOUT_MS;
    while (Date.now() < deadline) {
      const result = await gatewayRequest<WaitResult>(
        "agent.wait",
        { runId, timeoutMs: WAIT_SLICE_MS },
        { timeoutMs: WAIT_SLICE_MS + 15_000, connectTimeoutMs: 15_000 },
      );
      const status = result.status ?? "";
      if (status === "timeout" || status === "pending" || status === "running" || status === "") continue;
      finished = true;
      if (status !== "ok") return await failed(errorText(result.error ?? result.message ?? status));
      // OpenClaw can also end the turn with its "couldn't be completed" notice as the reply.
      const reply = await turnReply({ runId, sessionKey: key, agentId, result });
      if (!reply) return await failed("the model did not answer the check");
      return connectionProblem(target.method, reply) === "other" ? { ok: true } : await failed(reply);
    }
    return await failed("the check timed out");
  } catch (error) {
    if (error instanceof GatewayUnavailableError) return { ok: false, problem: "gateway", error: error.message };
    return await failed(errorText(error));
  } finally {
    // The check leaves nothing behind in OpenClaw: no running turn, no session.
    if (runId && !finished) {
      await gatewayRequest("sessions.abort", { key, runId, ...agent, clearQueued: true }).catch(() => {});
    }
    await gatewayRequest("sessions.delete", { key, ...agent, deleteTranscript: true }).catch(() => {});
  }
}
