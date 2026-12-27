// The rules of the agent's two methods: what a turn runs on, what a failure means and
// what the agent page says about a connection.
import { describe, expect, it } from "vitest";
import {
  CLAUDE_MODELS,
  HEALTH_MAX_AGE_MS,
  HEALTH_RETRY_MS,
  claudeName,
  connectionInputSchema,
  connectionProblem,
  connectionState,
  isFailedTurnNotice,
  nearestThinking,
  needsTest,
  parseConnection,
  providerInput,
  runTarget,
  supportedThinking,
  turnTarget,
  type AgentConnection,
  type ConnectionHealth,
  type ConnectionProblem,
} from "@/lib/agent/connection-shape";

const both: AgentConnection = {
  method: "api_key",
  subscription: { model: "claude-opus-5-5" },
  apiKey: { provider: "deepseek", model: "deepseek-v4-pro", baseUrl: null },
};
const at = "2026-12-27T12:00:00.000Z";
const health = (change: Partial<ConnectionHealth> = {}): ConnectionHealth => ({
  ok: true,
  at,
  source: "check",
  model: "deepseek/deepseek-v4-pro",
  error: null,
  ...change,
});

describe("the saved connection", () => {
  it("starts on the Claude membership with no key", () => {
    const fresh = { method: "subscription", subscription: { model: CLAUDE_MODELS[0] }, apiKey: null };
    expect(parseConnection(null)).toEqual(fresh);
    expect(parseConnection("nonsense")).toEqual(fresh);
    expect(parseConnection({ method: "magic", subscription: 5, apiKey: { provider: "deepseek" } })).toEqual(fresh);
  });

  it("keeps both methods, whichever is active", () => {
    expect(parseConnection(JSON.parse(JSON.stringify(both)))).toEqual(both);
  });

  it("takes a model name with slashes but none with spaces, and trims a pasted key", () => {
    const input = { method: "api_key", provider: "openrouter", model: " deepseek/deepseek-v4-pro ", apiKey: " sk-1\n" };
    expect(connectionInputSchema.parse(input)).toEqual({
      method: "api_key",
      provider: "openrouter",
      model: "deepseek/deepseek-v4-pro",
      apiKey: "sk-1",
      baseUrl: "",
    });
    expect(connectionInputSchema.safeParse({ ...input, model: "two words" }).success).toBe(false);
    expect(connectionInputSchema.safeParse({ ...input, model: "" }).success).toBe(false);
    expect(connectionInputSchema.safeParse({ method: "subscription", model: "claude-opus-5-5" }).success).toBe(true);
  });

  it("asks for an address only where the provider is a server", () => {
    expect(providerInput({ provider: "deepseek", baseUrl: "http://evil.example" })).toMatchObject({ baseUrl: null });
    expect(providerInput({ provider: "ollama", baseUrl: "192.168.1.20:11434" })).toMatchObject({
      provider: { id: "ollama" },
      baseUrl: "http://192.168.1.20:11434",
    });
    expect(providerInput({ provider: "ollama", baseUrl: "" })).toBeNull();
    expect(providerInput({ provider: "nobody", baseUrl: "" })).toBeNull();
  });
});

describe("what a turn runs on", () => {
  it("names the model and the runtime of the active method", () => {
    expect(turnTarget(both)).toEqual({
      method: "api_key",
      provider: "deepseek",
      model: "deepseek/deepseek-v4-pro",
      runtime: "openclaw",
      baseUrl: null,
    });
    expect(turnTarget(both, "subscription")).toEqual({
      method: "subscription",
      provider: "anthropic",
      model: "anthropic/claude-opus-5-5",
      runtime: "claude-cli",
      baseUrl: null,
    });
  });

  it("carries the address of the admin's own server", () => {
    const local = { ...both, apiKey: { provider: "ollama", model: "qwen3:8b", baseUrl: "http://127.0.0.1:11434" } };
    expect(turnTarget(local)).toMatchObject({ model: "ollama/qwen3:8b", baseUrl: "http://127.0.0.1:11434" });
  });

  it("has nothing to run on while no key is set up", () => {
    expect(turnTarget({ ...both, apiKey: null })).toBeNull();
    expect(turnTarget({ ...both, apiKey: null }, "subscription")).not.toBeNull();
  });

  it("honours a run's own model only on the provider that has it", () => {
    expect(turnTarget(both, "api_key", "deepseek/deepseek-flash")?.model).toBe("deepseek/deepseek-flash");
    // Queued for a Claude model, then the admin switched to DeepSeek.
    expect(turnTarget(both, "api_key", "anthropic/claude-opus-5-5")?.model).toBe("deepseek/deepseek-v4-pro");
    const router = { ...both, apiKey: { provider: "openrouter", model: "openrouter/auto", baseUrl: null } };
    expect(turnTarget(router)?.model).toBe("openrouter/openrouter/auto");
    expect(turnTarget(router, "api_key", "openrouter/deepseek/deepseek-v4-pro")?.model).toBe(
      "openrouter/deepseek/deepseek-v4-pro",
    );
  });

  it("reads it back from a run that has started", () => {
    expect(runTarget({ method: "api_key", usedModel: "openrouter/deepseek/deepseek-v4-pro" })).toMatchObject({
      provider: "openrouter",
      runtime: "openclaw",
    });
    expect(runTarget({ method: "subscription", usedModel: "anthropic/claude-opus-5-5" })?.runtime).toBe("claude-cli");
    expect(runTarget({ method: null, usedModel: null })).toBeNull();
  });
});

// What OpenClaw 2026.10.4 says about a failed turn, in its own words.
const SENTENCES: [ConnectionProblem, string][] = [
  ["auth", "⚠️ Couldn't sign in to the AI service. Sign in again under Models in the Control UI or run `openclaw configure`."],
  ["auth", "⚠️ The AI service isn't accepting your login. Sign in again under Models in the Control UI or run `openclaw configure`."],
  ["auth", "⚠️ Your model provider needs a new login. Send `/login` from a private chat or Control UI session."],
  ["auth", "⚠️ Model login expired on the gateway for anthropic. Re-auth with `claude auth login` in a terminal, then try again."],
  ["auth", "⚠️ Your AI session expired. Start a new conversation with /new."],
  ["auth", "⚠️ This AI service isn't set up yet. Sign in under Models in the Control UI or run `openclaw configure`."],
  ["auth", "⚠️ Couldn't connect to OpenAI. Run `openclaw doctor --fix`, then try again."],
  ["auth", "Couldn't sign in to deepseek. Your saved login looks expired or no longer works."],
  ["auth", "deepseek isn't accepting your saved login anymore."],
  ["auth", "Failed to authenticate: OAuth session expired and could not be refreshed"],
  ["auth", "Not logged in · Please run /login"],
  ["credit", "⚠️ The AI service reported a billing problem. Check your account's credit balance and usage limits before trying again."],
  ["credit", "deepseek rejected the request — looks like a billing issue on the account."],
  ["limit", "⚠️ The AI service needs a short break. Please try again in a few minutes."],
  ["limit", "⚠️ The AI service is busy. Please try again in a moment, or choose another model."],
  ["limit", "deepseek is asking us to slow down. Please wait a moment before trying again."],
  ["limit", "deepseek is overloaded right now. Please wait a moment before trying again."],
  ["limit", "You've hit your limit · resets 3pm"],
  ["model", "⚠️ This model was not found. Choose another model in the Control UI or run `openclaw configure`."],
  ["model", "deepseek can't find the model you're using right now."],
  ["model", 'Unknown model catalog provider "groq"'],
  ["unreachable", "⚠️ Couldn't connect to the AI service. Check your connection, then try again."],
  ["unreachable", "⚠️ The AI service is having trouble. Please try again in a moment."],
  ["unreachable", "deepseek hasn't been responding. Please wait a moment before trying again."],
  ["unreachable", "http://127.0.0.1:11434/api/tags: connect ECONNREFUSED 127.0.0.1:11434"],
  ["other", "⚠️ OpenClaw couldn't finish this reply. For details, open Settings → Logs in the Control UI."],
  ["other", "the run did not start"],
];

describe("why a turn failed", () => {
  it.each(SENTENCES)("%s: %s", (problem, sentence) => {
    expect(connectionProblem("api_key", sentence)).toBe(problem);
  });

  it("knows that a missing runtime means Claude Code itself for the membership", () => {
    const refusal = 'Runtime "claude-cli" is not available for anthropic/claude-opus-5-5. Refresh the model catalog.';
    expect(connectionProblem("subscription", refusal)).toBe("setup");
    expect(connectionProblem("api_key", 'Runtime "openclaw" is not available for deepseek/x.')).toBe("model");
  });

  it("makes nothing of an empty error", () => {
    expect(connectionProblem("api_key", null)).toBe("other");
  });

  it("tells OpenClaw's notice from the agent's report", () => {
    for (const [problem, sentence] of SENTENCES.filter(([, text]) => /^⚠️|^deepseek|^Couldn't/.test(text))) {
      expect(isFailedTurnNotice("api_key", sentence), sentence).toBe(problem !== "other");
    }
    expect(isFailedTurnNotice("subscription", "Your request couldn't be completed: Not logged in")).toBe(true);
    expect(isFailedTurnNotice("api_key", "RESULT: done\nThe API answers 'rate limit reached' too early.")).toBe(false);
    expect(isFailedTurnNotice("api_key", "The shop couldn't connect to its bank, so I wrote to them.")).toBe(false);
    expect(isFailedTurnNotice("api_key", null)).toBe(false);
  });
});

describe("what the page says about a method", () => {
  it("follows the last real turn", () => {
    expect(connectionState(both, "api_key", null)).toEqual({ state: "untested" });
    expect(connectionState(both, "api_key", health())).toEqual({ state: "ready", at });
    const error = "⚠️ The AI service reported a billing problem.";
    expect(connectionState(both, "api_key", health({ ok: false, source: "run", error }))).toEqual({
      state: "failing",
      at,
      source: "run",
      problem: "credit",
      error,
    });
    expect(connectionState({ ...both, apiKey: null }, "api_key", health())).toEqual({ state: "missing" });
  });

  it("doesn't take what was seen of one provider for another", () => {
    const groq = { ...both, apiKey: { provider: "groq", model: "openai/gpt-oss-120b", baseUrl: null } };
    expect(connectionState(groq, "api_key", health())).toEqual({ state: "untested" });
    // From before there were two methods: only the membership could have written it.
    expect(connectionState(both, "subscription", health({ model: null }))).toEqual({ state: "ready", at });
  });

  it("tests a connection again when nothing has shown lately that it works", () => {
    const now = new Date(at).getTime();
    const failing = connectionState(both, "api_key", health({ ok: false }));
    const ready = connectionState(both, "api_key", health());
    expect(needsTest({ state: "missing" }, now)).toBe(false);
    expect(needsTest({ state: "untested" }, now)).toBe(true);
    expect(needsTest(ready, now + HEALTH_MAX_AGE_MS)).toBe(false);
    expect(needsTest(ready, now + HEALTH_MAX_AGE_MS + 1)).toBe(true);
    expect(needsTest(failing, now + HEALTH_RETRY_MS)).toBe(false);
    expect(needsTest(failing, now + HEALTH_RETRY_MS + 1)).toBe(true);
  });
});

describe("thinking levels", () => {
  it("takes the nearest one a model has, below the wanted one first", () => {
    expect(nearestThinking("medium", ["off", "low", "high"])).toBe("low");
    expect(nearestThinking("medium", ["high", "max"])).toBe("high");
    expect(nearestThinking("medium", ["off", "ultra"])).toBe("off");
    // Ultra starts a team of agents, so it's never picked for anybody.
    expect(nearestThinking("medium", ["max", "ultra"])).toBe("max");
    expect(nearestThinking("medium", ["ultra"])).toBeNull();
  });

  it("reads them from OpenClaw's refusal", () => {
    expect(supportedThinking('thinkingLevel "medium" is not supported for x/y (use off|ultra)')).toEqual(["off", "ultra"]);
    expect(supportedThinking("something else (use off|low)")).toBeNull();
  });
});

it("names Claude models the way people do", () => {
  expect(claudeName("claude-sonnet-5-5")).toBe("Claude Sonnet 5.5");
  expect(claudeName("claude-opus-5")).toBe("Claude Opus 5");
  expect(claudeName("claude-something-new-20270101")).toBe("claude-something-new-20270101");
});
