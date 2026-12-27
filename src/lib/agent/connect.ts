import "server-only";

import type { Db } from "../db";
import { GatewayUnavailableError } from "../openclaw/client";
import { checkAndRecord, checkConnection, type CheckResult } from "./check";
import { readConnection, recordHealth, writeConnection } from "./connection";
import {
  connectionProblem,
  connectionState,
  needsTest,
  turnTarget,
  type AgentMethod,
  type ApiKeyConnection,
  type ConnectProblem,
} from "./connection-shape";
import { dropModel, prepareProvider, removeKey, restoreServer, savedKeys, useByDefault } from "./provider-setup";
import type { AgentProvider } from "./providers";
import { errorText } from "./reply";
import { serverModels } from "./server-models";
import { isResting } from "./turns";

// Setting up, testing and switching the agent's two methods, for the agent page.

export type ConnectOutcome =
  | { ok: true }
  | {
      ok: false;
      problem: ConnectProblem;
      /** OpenClaw's or the provider's own words. */
      detail: string | null;
      /** The new key took the place of one that worked, and OpenClaw doesn't give keys back. */
      replaced?: true;
    };
type Failed = ConnectOutcome & { ok: false };

/** What is wrong with a key whichever model it is used for. */
const ABOUT_THE_ACCOUNT: ConnectProblem[] = ["auth", "credit", "limit"];

/** A connection tested this recently is switched to without another test. */
const FRESH_MS = 10 * 60_000;

const globalForConnect = globalThis as unknown as { taskPanelConnecting?: Promise<unknown> };

/** One change at a time, in the order they came: OpenClaw takes no two at once, and each builds on what is saved. */
function inTurn<T>(method: AgentMethod, work: () => Promise<T>): Promise<T | Failed> {
  const before = globalForConnect.taskPanelConnecting ?? Promise.resolve();
  const mine = before.then(work).catch((error) => failure(method, error));
  globalForConnect.taskPanelConnecting = mine;
  return mine;
}

function failure(method: AgentMethod, error: unknown): Failed {
  const detail = errorText(error);
  if (error instanceof GatewayUnavailableError) return { ok: false, problem: "gateway", detail };
  return { ok: false, problem: connectionProblem(method, detail), detail };
}

function outcome(result: CheckResult): ConnectOutcome {
  return result.ok ? result : { ok: false, problem: result.problem, detail: result.error };
}

/** Picks the membership's model and tests it. */
export function saveSubscription(db: Db, model: string): Promise<ConnectOutcome> {
  return inTurn<ConnectOutcome>("subscription", async () => {
    const { connection } = await readConnection(db);
    const next = { ...connection, subscription: { model } };
    const target = turnTarget(next, "subscription")!;
    const result = await checkConnection(db, target);
    // Without Claude Code no model works, so the choice isn't what failed: keep it.
    if (!result.ok && result.problem === "model") return outcome(result);
    await writeConnection(db, next);
    if (result.ok || result.problem !== "gateway") {
      await recordHealth(db, target, { ok: result.ok, source: "check", error: result.ok ? null : result.error });
    }
    if (result.ok && next.method === "subscription") await useByDefault(target);
    return outcome(result);
  });
}

/**
 * Sets up a provider with a key (or a server's address) and tests it. Only a
 * connection that answers is saved, so one that works is never lost to a typo.
 */
export function saveApiKey(
  db: Db,
  provider: AgentProvider,
  input: { model: string; baseUrl: string | null; apiKey: string },
): Promise<ConnectOutcome> {
  return inTurn<ConnectOutcome>("api_key", async () => {
    const { connection } = await readConnection(db);
    const saved = connection.apiKey?.provider === provider.id ? connection.apiKey : null;
    const wanted: ApiKeyConnection = { provider: provider.id, model: input.model, baseUrl: input.baseUrl };
    const next = { ...connection, apiKey: wanted };
    const target = turnTarget(next, "api_key")!;

    let added = false;
    const result = await (async (): Promise<ConnectOutcome> => {
      try {
        // OpenClaw's error for a server that isn't there says little; asking it here says why.
        if (provider.server && input.baseUrl) {
          const reached = await serverModels(provider, input.baseUrl, input.apiKey);
          if (!reached.ok && reached.problem === "unreachable") return { ...reached };
        }
        ({ added } = await prepareProvider(provider, input));
        return outcome(await checkConnection(db, target));
      } catch (error) {
        return failure("api_key", error);
      }
    })();

    if (!result.ok) {
      if (added) await dropModel(provider.id, input.model).catch(() => {});
      if (saved) {
        // What runs use was overwritten on the way: put back what can be, and test it.
        if (provider.server) await restoreServer(provider, saved);
        if (result.problem === "gateway") return result;
        const old = turnTarget(connection, "api_key")!;
        if (input.apiKey && !provider.server && ABOUT_THE_ACCOUNT.includes(result.problem)) {
          // Runs have the new key too now, so the same goes for the saved model.
          await recordHealth(db, old, { ok: false, source: "check", error: result.detail });
          return { ...result, replaced: true };
        }
        const left = await checkAndRecord(db, old);
        if (!left.ok && input.apiKey) return { ...result, replaced: true };
      } else if (input.apiKey && result.problem === "auth") {
        await removeKey(provider.id).catch(() => {});
      }
      return result;
    }
    await writeConnection(db, next);
    await recordHealth(db, target, { ok: true, source: "check" });
    if (next.method === "api_key") await useByDefault(target);
    return result;
  });
}

type Offered = { ok: true; models: string[] } | Failed;

/** The models a provider or server offers. A new key is saved on the way, so the list is the account's own. */
export async function offeredModels(
  db: Db,
  provider: AgentProvider,
  input: { baseUrl: string | null; apiKey: string },
): Promise<Offered> {
  if (provider.server) {
    const offered = await serverModels(provider, input.baseUrl ?? "", input.apiKey);
    // The key it wants is saved, but only OpenClaw can read that one.
    const saved = !offered.ok && offered.problem === "auth" && !input.apiKey && (await savedKeys())?.includes(provider.id);
    return saved ? { ok: true, models: [] } : offered;
  }
  return inTurn<Offered>("api_key", async () => {
    const { connection, health } = await readConnection(db);
    const inUse = connection.apiKey?.provider === provider.id;
    // Runs go on using the saved key until a new one has proven itself, unless it's no good anyway.
    const keep = inUse && connectionState(connection, "api_key", health.api_key).state !== "failing";
    const list = await prepareProvider(provider, { baseUrl: null, apiKey: keep ? "" : input.apiKey });
    const usable = list.models.filter((model) => model.available || isResting(list));
    if (list.outcome === "auth-rejected" && usable.length === 0) {
      if (input.apiKey && !inUse) await removeKey(provider.id).catch(() => {});
      return { ok: false, problem: "auth", detail: null };
    }
    return { ok: true, models: usable.map((model) => model.id) };
  });
}

/** Makes `method` the one runs use, after making sure that it works. */
export function activate(db: Db, method: AgentMethod): Promise<ConnectOutcome> {
  return inTurn<ConnectOutcome>(method, async () => {
    const { connection, health } = await readConnection(db);
    const target = turnTarget(connection, method);
    if (!target) return { ok: false, problem: "setup", detail: null };
    const state = connectionState(connection, method, health[method]);
    if (state.state !== "ready" || needsTest(state, Date.now(), FRESH_MS)) {
      const result = await checkAndRecord(db, target);
      if (!result.ok) return outcome(result);
    }
    await useByDefault(target);
    await writeConnection(db, { ...connection, method });
    return { ok: true };
  });
}

/** Tests a method that is set up; the result shows on the agent page. */
export async function testConnection(db: Db, method: AgentMethod): Promise<ConnectOutcome> {
  const { connection } = await readConnection(db);
  const target = turnTarget(connection, method);
  if (!target) return { ok: false, problem: "setup", detail: null };
  return outcome(await checkAndRecord(db, target));
}

/** Deletes a provider's key from OpenClaw, and forgets the connection that used it. */
export function removeApiKey(db: Db, provider: AgentProvider): Promise<ConnectOutcome> {
  return inTurn<ConnectOutcome>("api_key", async () => {
    if ((await savedKeys())?.includes(provider.id) !== false) await removeKey(provider.id);
    const { connection } = await readConnection(db);
    if (connection.apiKey?.provider === provider.id) await writeConnection(db, { ...connection, apiKey: null });
    return { ok: true };
  });
}
