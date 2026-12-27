// How the agent reaches a model: through the admin's Claude membership or with an
// API key. Pure: the rules are shared by the server, the worker and the agent page.

import { z } from "zod";
import { agentProvider, serverAddress, type AgentProvider } from "./providers";

export const AGENT_METHODS = ["subscription", "api_key"] as const;
/** `subscription`: Claude Code, signed in with a Claude account. `api_key`: a provider's key, or a server of their own. */
export type AgentMethod = (typeof AGENT_METHODS)[number];

export type ApiKeyConnection = {
  provider: string;
  model: string;
  /** Where the server is, for providers that aren't a fixed cloud service. */
  baseUrl: string | null;
};

export type AgentConnection = {
  /** The one runs use. The other stays set up, ready to switch to. */
  method: AgentMethod;
  subscription: { model: string };
  /** Null until a key has been saved. The key itself is with OpenClaw, never here. */
  apiKey: ApiKeyConnection | null;
};

/** Claude models offered for the membership until OpenClaw's own list is known. */
export const CLAUDE_MODELS = ["claude-sonnet-5-5", "claude-opus-5-5", "claude-haiku-5-5"];

/** "claude-sonnet-5-5" as people know it: "Claude Sonnet 5.5". */
export function claudeName(id: string): string {
  const [, family, version] = id.match(/^claude-([a-z]+)-(\d+(?:-\d+)*)$/) ?? [];
  return family ? `Claude ${family[0].toUpperCase()}${family.slice(1)} ${version.replaceAll("-", ".")}` : id;
}

/** A model's id at its provider. Some have slashes in them; none has spaces. */
export const modelIdSchema = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .regex(/^[^\s\p{Cc}]+$/u);

/** A fresh install starts on the API key method, which needs nothing but a key typed into the agent page. */
const connectionSchema = z.object({
  method: z.enum(AGENT_METHODS).catch("api_key"),
  subscription: z.object({ model: modelIdSchema.catch(CLAUDE_MODELS[0]) }).catch({ model: CLAUDE_MODELS[0] }),
  apiKey: z
    .object({ provider: z.string().min(1), model: modelIdSchema, baseUrl: z.string().nullable().catch(null) })
    .nullable()
    .catch(null),
});

export function parseConnection(raw: unknown): AgentConnection {
  return connectionSchema.parse(raw && typeof raw === "object" ? raw : {});
}

/** What the agent page sends to save a method. A key left empty keeps the saved one. */
export const connectionInputSchema = z.discriminatedUnion("method", [
  z.object({ method: z.literal("subscription"), model: modelIdSchema }),
  z.object({
    method: z.literal("api_key"),
    provider: z.string(),
    model: modelIdSchema,
    baseUrl: z.string().max(500).default(""),
    apiKey: z.string().trim().max(4_000).default(""),
  }),
]);

/** The provider and address of a form, checked; null when either makes no sense. */
export function providerInput(input: {
  provider: string;
  baseUrl: string;
}): { provider: AgentProvider; baseUrl: string | null } | null {
  const provider = agentProvider(input.provider);
  if (!provider) return null;
  if (!provider.server) return { provider, baseUrl: null };
  const baseUrl = serverAddress(provider, input.baseUrl);
  return baseUrl ? { provider, baseUrl } : null;
}

/**
 * The OpenClaw runtime that goes with each method. Turns always name it: left out,
 * OpenClaw picks one itself, and would quietly use a saved Anthropic key once Claude
 * Code is signed out.
 */
const RUNTIME = { subscription: "claude-cli", api_key: "openclaw" } as const satisfies Record<AgentMethod, string>;

/** What a turn runs on, as OpenClaw is told for every run. */
export type TurnTarget = {
  method: AgentMethod;
  provider: string;
  /** OpenClaw's model ref: provider/model. */
  model: string;
  runtime: (typeof RUNTIME)[AgentMethod];
  /** The address of the admin's own server; null for a cloud service, or when it isn't known. */
  baseUrl: string | null;
};

/** The provider part of a model ref. */
export function refProvider(ref: string): string {
  return ref.slice(0, Math.max(0, ref.indexOf("/")));
}

/** A model ref without its provider. */
export function refModel(ref: string): string {
  return ref.slice(ref.indexOf("/") + 1);
}

/**
 * What a turn over `method` runs on; null while no key is set up. A run may name its
 * own model, which counts only if the connection's provider has it: after a switch, a
 * run queued for the other method's model takes the new method's default.
 */
export function turnTarget(
  connection: AgentConnection,
  method: AgentMethod = connection.method,
  wanted: string | null = null,
): TurnTarget | null {
  const provider = method === "subscription" ? "anthropic" : connection.apiKey?.provider;
  const model = method === "subscription" ? connection.subscription.model : connection.apiKey?.model;
  if (!provider || !model) return null;
  return {
    method,
    provider,
    model: wanted && refProvider(wanted) === provider ? wanted : `${provider}/${model}`,
    runtime: RUNTIME[method],
    baseUrl: method === "api_key" ? (connection.apiKey?.baseUrl ?? null) : null,
  };
}

/** What a run that has started runs on; null for one from before runs recorded it. */
export function runTarget(run: { method: string | null; usedModel: string | null }): TurnTarget | null {
  if (!run.usedModel || (run.method !== "subscription" && run.method !== "api_key")) return null;
  return {
    method: run.method,
    provider: refProvider(run.usedModel),
    model: run.usedModel,
    runtime: RUNTIME[run.method],
    baseUrl: null,
  };
}

/** The last time a real turn over a method was seen to work or fail. */
export type ConnectionHealth = {
  ok: boolean;
  /** ISO time of the observation. */
  at: string;
  source: "run" | "check";
  /** The model ref it ran on; null in records from before there were two methods. */
  model: string | null;
  /** What went wrong, in OpenClaw's or the provider's words; only when `ok` is false. */
  error: string | null;
};

/**
 * Why the agent can't work over a connection:
 * - `setup`: Claude Code isn't installed, or was never signed in
 * - `auth`: the sign-in expired, or the key was refused
 * - `credit`: the account has none left
 * - `limit`: too much use for now; it passes on its own
 * - `model`: the provider doesn't have the model
 * - `unreachable`: no answer from the provider or the server
 */
export type ConnectionProblem = "setup" | "auth" | "credit" | "limit" | "model" | "unreachable" | "other";

/** What can keep a method from being set up: the connection, OpenClaw being away, or an address that makes no sense. */
export type ConnectProblem = ConnectionProblem | "gateway" | "address";

/** OpenClaw refuses a turn it can't place: the runtime isn't there, or the model isn't in its catalog. */
export const NOT_AVAILABLE = /runtime "[^"]*" is not available/i;

/**
 * Claude Code's own words when its sign-in is gone (the same patterns OpenClaw uses
 * to classify a claude-cli failure as an auth error): the OAuth session expired and
 * its refresh token was refused, the user signed out, or the credentials were revoked.
 */
const CLAUDE_CODE_AUTH =
  /\bnot logged in\b|please run \/login\b|failed to authenticate|oauth session expired|could not be refreshed|oauth token refresh failed|invalid authentication credentials|authentication_error/i;

/** OpenClaw's sentences for a failed turn, most specific first. */
const PROBLEM_TEXT: [ConnectionProblem, RegExp][] = [
  ["auth", CLAUDE_CODE_AUTH],
  [
    "auth",
    /couldn[’']t sign in to|isn[’']t accepting your (saved )?login|needs a new login|model login (expired|failed)|ai session expired|this ai service isn[’']t set up|needs a different sign-in|openclaw doctor --fix|doesn[’']t have the access openclaw needs|(invalid|incorrect) (x-)?api[ -]key|api key not valid|no api key found/i,
  ],
  ["credit", /billing (problem|issue|error)|insufficient (balance|credit|funds)|credit balance is too low/i],
  [
    "limit",
    /needs a short break|asking us to slow down|can[’']t accept more requests|\bat capacity\b|ai services? (is|are) (temporarily )?(busy|overloaded)|overloaded right now|rate.?limit|usage limit|hit your limit|too many requests|exceeded your current quota/i,
  ],
  [
    "model",
    /model was not found|can[’']t find the model|unknown model|unknown provider|model .{0,200}(does not exist|not found)|model_not_found/i,
  ],
  [
    "unreachable",
    /couldn[’']t (reach|connect)|connect securely|having (trouble|issues)|hasn[’']t been responding|took too long|timed? ?out|econnrefused|enotfound|fetch failed|network error/i,
  ],
];

/** How OpenClaw begins a message that stands in for the model's answer. */
const NOTICE =
  /^\s*(⚠️|your request couldn[’']t be completed\b|your model provider needs a new login\b|couldn[’']t (sign in to|reach) \S+|\S+ (isn[’']t accepting your saved login|is asking us to slow down|is overloaded right now|rejected the request|is having issues right now|hasn[’']t been responding|can[’']t find the model)\b)/i;

/** What a failed turn's error says about the connection. */
export function connectionProblem(method: AgentMethod, error: string | null | undefined): ConnectionProblem {
  if (!error) return "other";
  // For the membership the models are always there, so it can only be Claude Code itself.
  if (NOT_AVAILABLE.test(error)) return method === "subscription" ? "setup" : "model";
  return PROBLEM_TEXT.find(([, pattern]) => pattern.test(error))?.[0] ?? "other";
}

/**
 * OpenClaw's notice for a turn the model never took, given as the agent's final message:
 * a failed run, not a report. Only when it says something about the connection.
 */
export function isFailedTurnNotice(method: AgentMethod, reply: string | null): reply is string {
  if (!reply || !NOTICE.test(reply)) return false;
  return connectionProblem(method, reply) !== "other";
}

/** What the agent page shows about a method. */
export type ConnectionState =
  /** No key saved yet. */
  | { state: "missing" }
  /** Set up, but no turn has shown that it works. */
  | { state: "untested" }
  | { state: "ready"; at: string }
  | { state: "failing"; at: string; source: ConnectionHealth["source"]; problem: ConnectionProblem; error: string | null };

export function connectionState(
  connection: AgentConnection,
  method: AgentMethod,
  health: ConnectionHealth | null,
): ConnectionState {
  const target = turnTarget(connection, method);
  if (!target) return { state: "missing" };
  // What was seen of another provider says nothing about this one.
  if (!health || (health.model && refProvider(health.model) !== target.provider)) return { state: "untested" };
  if (health.ok) return { state: "ready", at: health.at };
  const problem = connectionProblem(method, health.error);
  return { state: "failing", at: health.at, source: health.source, problem, error: health.error };
}

/** How long a turn that went through counts as proof that the connection still works. */
export const HEALTH_MAX_AGE_MS = 12 * 60 * 60 * 1000;

/** A connection seen failing is tried again by the agent page no sooner than this. */
export const HEALTH_RETRY_MS = 60 * 1000;

/**
 * Whether the agent page should test the connection by itself (one tiny real turn):
 * nothing has shown lately that it works, or it was failing a while ago and may have
 * been put right since.
 */
export function needsTest(state: ConnectionState, now: number, maxAgeMs = HEALTH_MAX_AGE_MS): boolean {
  if (state.state === "missing") return false;
  if (state.state === "untested") return true;
  return now - new Date(state.at).getTime() > (state.state === "ready" ? maxAgeMs : HEALTH_RETRY_MS);
}

/** OpenClaw's thinking levels, from the cheapest up. `ultra` is its own multi-agent mode. */
const THINKING_ORDER = ["off", "none", "minimal", "low", "medium", "high", "xhigh", "max"];

/**
 * The level to use when a model doesn't have the wanted one: the next one below, or
 * the lowest it has. Null leaves it to OpenClaw.
 */
export function nearestThinking(wanted: string, supported: string[]): string | null {
  const levels = supported
    .filter((level) => THINKING_ORDER.includes(level))
    .sort((a, b) => THINKING_ORDER.indexOf(a) - THINKING_ORDER.indexOf(b));
  const limit = THINKING_ORDER.indexOf(wanted);
  return levels.findLast((level) => THINKING_ORDER.indexOf(level) <= limit) ?? levels[0] ?? null;
}

/** The levels OpenClaw lists when it refuses one: `… is not supported for x/y (use off|low)`; null for other errors. */
export function supportedThinking(error: string): string[] | null {
  if (!/thinkingLevel "[^"]*" is not supported/i.test(error)) return null;
  return (error.match(/\(use ([^)]*)\)/)?.[1] ?? "").split("|").map((level) => level.trim()).filter(Boolean);
}
