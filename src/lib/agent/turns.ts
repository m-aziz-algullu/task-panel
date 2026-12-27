import "server-only";

import type { Db } from "../db";
import { gatewayRequest } from "../openclaw/client";
import { lastFailure } from "./connection";
import {
  NOT_AVAILABLE,
  connectionProblem,
  nearestThinking,
  supportedThinking,
  type TurnTarget,
} from "./connection-shape";
import { agentProvider } from "./providers";
import { errorText } from "./reply";

export type TurnStarted = { runId?: string; runStarted?: boolean; runError?: { message?: string } };

export type NewSession = {
  key: string;
  /** Unique in OpenClaw; it names the session in its Control UI. */
  label: string;
  message: string;
  timeoutMs: number;
  agentId: string | null;
  thinking: string;
};

type ModelRow = {
  id: string;
  provider?: string;
  name?: string;
  available?: boolean;
  unavailableReason?: string;
  thinkingLevels?: { id: string }[];
};
export type ModelList = {
  models: ModelRow[];
  /** How asking the provider for its models went, after a refresh. */
  outcome: "ready" | "auth-rejected" | "unavailable" | null;
};

/** A provider's models as OpenClaw knows them; `refresh` makes it ask the provider again. */
export async function listModels(provider: string, { refresh = false } = {}): Promise<ModelList> {
  const ask = () =>
    gatewayRequest<{
      models?: ModelRow[];
      providerOutcomes?: { provider: string; status: NonNullable<ModelList["outcome"]> }[];
    }>("models.list", { view: "all", provider, ...(refresh ? { refresh: true } : {}) }, { timeoutMs: 60_000 });
  const list = await ask().catch((error: unknown) => {
    // A change to OpenClaw's config came in between; it asks for another try itself.
    if (/retry the request/i.test(errorText(error))) return ask();
    throw error;
  });
  return {
    models: (list.models ?? []).filter((model) => !model.provider || model.provider === provider),
    outcome: list.providerOutcomes?.find((entry) => entry.provider === provider)?.status ?? null,
  };
}

/**
 * OpenClaw leaves a provider alone for a while (ten minutes after a billing problem) once
 * a turn has shown that the account can't be used, and refuses every turn on it meanwhile.
 */
export const isResting = (list: ModelList) => list.models.some((model) => model.unavailableReason === "cooldown");

/** A new OpenClaw session with its first message, on `target`. */
export function createSession(session: NewSession, target: TurnTarget): Promise<TurnStarted> {
  return onTarget(target, session.thinking, (settings) =>
    gatewayRequest<TurnStarted>(
      "sessions.create",
      {
        // No idempotency key: the Gateway only takes one from device-paired clients.
        // The unique session key (renewed on requeue) keeps a run from starting twice.
        key: session.key,
        label: session.label,
        message: session.message,
        timeoutMs: session.timeoutMs,
        ...(session.agentId ? { agentId: session.agentId } : {}),
        ...settings,
      },
      { timeoutMs: 60_000, connectTimeoutMs: 15_000 },
    ),
  );
}

/** Points an existing session at `target` before its next message. */
export async function retargetSession(
  session: Pick<NewSession, "key" | "agentId" | "thinking">,
  target: TurnTarget,
): Promise<void> {
  await onTarget(target, session.thinking, (settings) =>
    gatewayRequest("sessions.patch", {
      key: session.key,
      ...(session.agentId ? { agentId: session.agentId } : {}),
      ...settings,
    }),
  );
}

/**
 * Sends a session request for `target`, putting right the two things OpenClaw may
 * refuse it for:
 * - after a restart, an install, a sign-in or a new key it doesn't know what the provider
 *   and its runtime offer until the model list is refreshed
 * - not every model has every thinking level; the nearest one it has is used instead
 *
 * A cloud provider's list is refreshed first in any case: a restart or a change to
 * OpenClaw's config also makes it forget where a model added by name is to be found.
 * It takes the request then, and the turn fails without saying why.
 */
async function onTarget<T>(
  target: TurnTarget,
  thinking: string,
  send: (settings: { model: string; agentRuntime: string; thinkingLevel?: string }) => Promise<T>,
): Promise<T> {
  let level: string | null = thinking;
  const cloud = target.method === "api_key" && !agentProvider(target.provider)?.server;
  let refreshed: ModelList | null = cloud
    ? await listModels(target.provider, { refresh: true }).catch(() => null)
    : null;
  for (let attempt = 1; ; attempt++) {
    try {
      return await send({
        model: target.model,
        agentRuntime: target.runtime,
        ...(level ? { thinkingLevel: level } : {}),
      });
    } catch (error) {
      const text = errorText(error);
      const levels = supportedThinking(text);
      if (levels && level && attempt < 4) {
        const next = nearestThinking(level, levels);
        level = next === level ? null : next;
        continue;
      }
      if (NOT_AVAILABLE.test(text) && !refreshed) {
        // Only `claude-cli`'s own list makes it look for Claude Code and its sign-in again.
        const listed = target.method === "subscription" ? target.runtime : target.provider;
        refreshed = await listModels(listed, { refresh: true });
        continue;
      }
      // The refresh has just asked the provider, so it knows why the model isn't there.
      const reason = target.method === "api_key" ? outcomeError(refreshed) : null;
      throw reason ? new Error(reason) : error;
    }
  }
}

// Worded so that `connectionProblem` reads them as what they are.
const KEY_REFUSED = "Invalid API key: the provider refused it";
const NO_ANSWER = "Couldn't reach the provider";
const RESTING = "The provider needs a short break after its last failure";

/** What a provider's model list says about why a turn on it can't work; null when nothing. */
function outcomeError(list: ModelList | null): string | null {
  if (list?.outcome === "auth-rejected") return KEY_REFUSED;
  if (list?.outcome === "unavailable") return NO_ANSWER;
  return list && isResting(list) ? RESTING : null;
}

/**
 * Why a turn failed, where OpenClaw doesn't say: some of what goes wrong with a key only
 * gets a "couldn't finish this reply". Asking the provider for its models shows whether
 * the connection is to blame. Returns the error to go by.
 */
export async function explainFailure(db: Db, target: TurnTarget, error: string): Promise<string> {
  // What it is resting from is still what's wrong: an empty account, most of the time.
  if (error === RESTING) return (await lastFailure(db, target)) ?? error;
  const cloud = target.method === "api_key" && !agentProvider(target.provider)?.server;
  if (!cloud || connectionProblem(target.method, error) !== "other") return error;
  return outcomeError(await listModels(target.provider, { refresh: true }).catch(() => null)) ?? error;
}
