import { describe, expect, it } from "vitest";
import { SESSION_KEY_PREFIX as GATEWAY_PREFIX } from "../docker/openclaw-bootstrap.mjs";
import {
  CLAUDE_VERIFY_MAX_AGE_MS,
  claudeAuthFrom,
  claudeCliModels,
  isClaudeAuthError,
  needsVerification,
  type ClaudeHealth,
} from "@/lib/agent/claude-auth";
import {
  commentContinuation,
  continuesAfterRun,
  continuesSession,
  followUpInput,
  MAX_CONTINUED_CONTEXT_TOKENS,
  runTokens,
} from "@/lib/agent/continuation";
import { buildFollowUpPrompt, buildRunPrompt, parseRunReport, type PromptInput } from "@/lib/agent/prompt";
import { DEFAULT_AGENT_SETTINGS, effectiveThinking, parseAgentSettings } from "@/lib/agent/settings-shape";
import { parseSystemComment, systemCommentBody } from "@/lib/agent/system-comments";
import en from "@/i18n/dictionaries/en";
import { AGENT_SESSION_KEY_PREFIX } from "@/lib/types";
import { translate } from "@/i18n/translate";

const base: PromptInput = {
  task: { id: 7, title: "Rakip fiyatlarını araştır", description: "İlk üç rakip yeter.", status: "backlog", day: "2026-10-18", dueDate: "2026-10-20" },
  tagNames: ["Araştırma"],
  comments: [{ author: "user", userName: "Ayşe", body: "Kaynak linki ekle.", createdAt: "2026-10-18T08:00:00.000Z" }],
  instructions: "Always answer in Turkish.",
  tokenLimit: 250_000,
  limitMode: "hard",
  timeoutSeconds: 1800,
};

describe("buildRunPrompt", () => {
  it("carries the task, its comments, the report format and the limits, but no credentials", () => {
    const prompt = buildRunPrompt(base);
    expect(prompt).toContain("task #7");
    expect(prompt).toContain("Title: Rakip fiyatlarını araştır");
    expect(prompt).toContain("Tags: Araştırma");
    expect(prompt).toContain("Due: 2026-10-20");
    expect(prompt).toContain("İlk üç rakip yeter.");
    expect(prompt).toContain("Kaynak linki ekle.");
    expect(prompt).toContain("Always answer in Turkish.");
    expect(prompt).toContain("`RESULT: done`");
    expect(prompt).toContain("`RESULT: blocked`");
    expect(prompt).not.toMatch(/Bearer|token:|\/api\//i);
    expect(prompt).toContain("250,000 tokens");
    expect(prompt).toContain("about 30 minutes");
    expect(prompt).toContain("Task Panel stops the run");
    expect(prompt).not.toContain("create_goal");
  });

  it("steers the agent to web search and fetch instead of the browser", () => {
    for (const prompt of [
      buildRunPrompt(base),
      buildFollowUpPrompt({ ...base, newComments: [] }),
    ]) {
      expect(prompt).toContain("web search");
      expect(prompt).toContain("There is no browser here.");
    }
  });

  it("asks for an OpenClaw goal budget under a soft limit", () => {
    const prompt = buildRunPrompt({ ...base, limitMode: "soft" });
    expect(prompt).toContain("`create_goal`");
    expect(prompt).toContain("`token_budget: 250000`");
  });

  it("leaves out empty sections", () => {
    const prompt = buildRunPrompt({ ...base, comments: [], instructions: " ", tagNames: [] });
    expect(prompt).not.toContain("## Earlier comments");
    expect(prompt).not.toContain("## Standing instructions");
    expect(prompt).not.toContain("Tags:");
  });
});

describe("agent settings", () => {
  it("falls back to the defaults for missing or broken values", () => {
    expect(parseAgentSettings(null)).toEqual(DEFAULT_AGENT_SETTINGS);
    const parsed = parseAgentSettings({ concurrency: 99, limitMode: "soft", tokenPresets: { simple: 5 } });
    expect(parsed.concurrency).toBe(DEFAULT_AGENT_SETTINGS.concurrency);
    expect(parsed.limitMode).toBe("soft");
    expect(parsed.tokenPresets).toEqual(DEFAULT_AGENT_SETTINGS.tokenPresets);
  });

  it("orders the token presets from simple to hard", () => {
    const { simple, medium, hard } = DEFAULT_AGENT_SETTINGS.tokenPresets;
    expect(simple).toBeLessThan(medium);
    expect(medium).toBeLessThan(hard);
  });

  it("thinks at medium unless a level is chosen", () => {
    expect(effectiveThinking(DEFAULT_AGENT_SETTINGS.thinking)).toBe("medium");
    expect(effectiveThinking(null)).toBe("medium");
    expect(effectiveThinking("low")).toBe("low");
  });
});

describe("system comments", () => {
  it("round-trips a message key with its values and renders it per language", () => {
    const body = systemCommentBody("agentRun.systemBudget", { used: 260_000, limit: 250_000 });
    const parsed = parseSystemComment(body);
    expect(parsed).toEqual({ key: "agentRun.systemBudget", vars: { used: 260_000, limit: 250_000 } });
    expect(translate(en, "en-US", parsed!.key, parsed!.vars)).toBe(
      "Token budget spent (260000 / 250000); the run was stopped.",
    );
  });

  it("treats everything else as plain text", () => {
    expect(parseSystemComment("Just a note")).toBeNull();
    expect(parseSystemComment('{"key":"errors.generic"}')).toBeNull();
    expect(parseSystemComment("{not json")).toBeNull();
  });
});

describe("session keys", () => {
  it("use the prefix the Gateway is configured to accept", () => {
    expect(AGENT_SESSION_KEY_PREFIX).toBe(GATEWAY_PREFIX);
  });
});

describe("claudeAuthFrom", () => {
  it("is missing until OpenClaw has a Claude profile", () => {
    expect(claudeAuthFrom(null)).toEqual({ state: "unknown" });
    expect(claudeAuthFrom({ providers: [] })).toEqual({ state: "missing" });
    expect(claudeAuthFrom({ providers: [{ provider: "openai", status: "ok", profiles: [] }] })).toEqual({
      state: "missing",
    });
  });

  it("recognises the subscription sign-in through Claude Code", () => {
    const status = {
      providers: [
        {
          provider: "anthropic",
          status: "ok",
          profiles: [{ type: "oauth", externallyManaged: true, email: "me@example.com" }],
        },
      ],
    };
    expect(claudeAuthFrom(status)).toEqual({
      state: "connected",
      method: "subscription",
      email: "me@example.com",
      verifiedAt: null,
    });
  });

  it("recognises a subscription connected through the Claude Code CLI runtime", () => {
    // What `openclaw models auth login --provider anthropic --method cli` leaves behind:
    // no auth profile, the models marked with the CLI runtime instead.
    const defaults = {
      model: { primary: "anthropic/claude-opus-5-5" },
      models: { "anthropic/claude-opus-5-5": { agentRuntime: { id: "claude-cli" } }, "openai/gpt-6": {} },
    };
    expect(claudeCliModels(defaults)).toEqual(["anthropic/claude-opus-5-5"]);
    const viaCli = { state: "connected", method: "subscription", email: null, verifiedAt: null };
    expect(claudeAuthFrom({ providers: [] }, defaults)).toEqual(viaCli);
    expect(claudeAuthFrom(null, defaults)).toEqual(viaCli);
    expect(claudeAuthFrom({ providers: [] }, { models: { "openai/gpt-6": {} } })).toEqual({ state: "missing" });
  });

  it("tells an API key and an expired sign-in apart", () => {
    expect(
      claudeAuthFrom({ providers: [{ provider: "anthropic", status: "static", profiles: [{ type: "api_key" }] }] }),
    ).toEqual({ state: "connected", method: "api_key", email: null, verifiedAt: null });
    expect(
      claudeAuthFrom({ providers: [{ provider: "anthropic", status: "expired", profiles: [{ type: "oauth" }] }] }),
    ).toEqual({ state: "expired", source: "openclaw", at: null, error: null });
  });

  // The bug this guards against: a CLI sign-in looks connected in OpenClaw's config
  // forever, even after its OAuth session can no longer be refreshed.
  const cliDefaults = { models: { "anthropic/claude-sonnet-5-5": { agentRuntime: { id: "claude-cli" } } } };
  const expiredError = "Failed to authenticate: OAuth session expired and could not be refreshed";

  it("shows a CLI sign-in as expired once a real turn failed to authenticate", () => {
    const health: ClaudeHealth = { ok: false, at: "2026-11-28T10:00:00.000Z", source: "run", error: expiredError };
    expect(claudeAuthFrom({ providers: [] }, cliDefaults, health)).toEqual({
      state: "expired",
      source: "run",
      at: "2026-11-28T10:00:00.000Z",
      error: expiredError,
    });
  });

  it("doesn't keep showing a sign-in as working when a check failed for another reason", () => {
    const health: ClaudeHealth = { ok: false, at: "2026-11-28T10:00:00.000Z", source: "check", error: "boom" };
    expect(claudeAuthFrom({ providers: [] }, cliDefaults, health)).toEqual({
      state: "failing",
      source: "check",
      at: "2026-11-28T10:00:00.000Z",
      error: "boom",
    });
  });

  it("says when a real turn last proved the sign-in", () => {
    const health: ClaudeHealth = { ok: true, at: "2026-11-28T10:00:00.000Z", source: "check", error: null };
    expect(claudeAuthFrom({ providers: [] }, cliDefaults, health)).toEqual({
      state: "connected",
      method: "subscription",
      email: null,
      verifiedAt: "2026-11-28T10:00:00.000Z",
    });
  });

  it("doesn't let an old turn override a missing or unknown sign-in", () => {
    const health: ClaudeHealth = { ok: true, at: "2026-11-28T10:00:00.000Z", source: "run", error: null };
    expect(claudeAuthFrom({ providers: [] }, null, health)).toEqual({ state: "missing" });
    expect(claudeAuthFrom(null, null, { ...health, ok: false })).toEqual({ state: "unknown" });
  });
});

describe("isClaudeAuthError", () => {
  it("recognises Claude Code's sign-in failures", () => {
    expect(isClaudeAuthError("Failed to authenticate: OAuth session expired and could not be refreshed")).toBe(true);
    expect(
      isClaudeAuthError("Your request couldn't be completed: Failed to authenticate: OAuth session expired and could not be refreshed"),
    ).toBe(true);
    expect(isClaudeAuthError("Not logged in · Please run /login")).toBe(true);
    expect(isClaudeAuthError('401 {"type":"error","error":{"type":"authentication_error"}}')).toBe(true);
  });

  it("leaves other errors alone", () => {
    expect(isClaudeAuthError("rate limit reached")).toBe(false);
    expect(isClaudeAuthError("the run did not start")).toBe(false);
    expect(isClaudeAuthError(null)).toBe(false);
  });
});

describe("needsVerification", () => {
  const now = Date.parse("2026-11-28T12:00:00.000Z");
  const connected = { state: "connected", method: "subscription", email: null } as const;

  it("checks a sign-in that nothing has proven lately", () => {
    expect(needsVerification({ ...connected, verifiedAt: null }, now)).toBe(true);
    expect(needsVerification({ ...connected, verifiedAt: new Date(now - CLAUDE_VERIFY_MAX_AGE_MS - 1).toISOString() }, now)).toBe(
      true,
    );
    expect(needsVerification({ ...connected, verifiedAt: new Date(now - 60_000).toISOString() }, now)).toBe(false);
  });

  it("re-checks an expired sign-in, since the user may have signed in again", () => {
    const expired = { state: "expired", source: "run", error: null } as const;
    expect(needsVerification({ ...expired, at: new Date(now - 10 * 60_000).toISOString() }, now)).toBe(true);
    // Not right after a check just failed.
    expect(needsVerification({ ...expired, at: new Date(now - 5_000).toISOString() }, now)).toBe(false);
    expect(needsVerification({ state: "expired", source: "openclaw", at: null, error: null }, now)).toBe(false);
    expect(needsVerification({ state: "missing" }, now)).toBe(false);
  });
});

describe("parseRunReport", () => {
  it("reads the outcome line and keeps the rest as the report", () => {
    expect(parseRunReport("RESULT: done\n\nFound 3 offers.")).toEqual({
      outcome: "done",
      body: "Found 3 offers.",
      missingResult: false,
    });
    expect(parseRunReport("**RESULT: blocked**\nNeed the login.")).toMatchObject({
      outcome: "blocked",
      body: "Need the login.",
    });
    expect(parseRunReport("  `RESULT: Done`  \nok")).toMatchObject({ outcome: "done", body: "ok" });
  });

  it("also reads the outcome line when the model puts it last", () => {
    expect(parseRunReport("Found 3 offers.\n\nRESULT: done.")).toEqual({
      outcome: "done",
      body: "Found 3 offers.",
      missingResult: false,
    });
  });

  it("counts a message without the line as blocked, keeping it as the report", () => {
    expect(parseRunReport("Here is what I found.")).toEqual({
      outcome: "blocked",
      body: "Here is what I found.",
      missingResult: true,
    });
    expect(parseRunReport("The RESULT: done line is not on its own\nmore")).toMatchObject({
      outcome: "blocked",
      missingResult: true,
    });
  });

  it("has no report for an empty message and caps long ones", () => {
    expect(parseRunReport(null)).toBeNull();
    expect(parseRunReport("  ")).toBeNull();
    expect(parseRunReport(`RESULT: done\n${"x".repeat(20_000)}`)!.body).toHaveLength(10_000);
  });
});

describe("buildFollowUpPrompt", () => {
  const followUp = {
    task: { id: 7, title: "Rakip fiyatlarını araştır", description: "İlk üç rakip yeter." },
    tokenLimit: 250_000,
    limitMode: "hard" as const,
    timeoutSeconds: 1800,
  };

  it("brings only what's new, plus the task as it stands and the report rule", () => {
    const prompt = buildFollowUpPrompt({
      ...followUp,
      newComments: [
        { author: "user", userName: "Aziz", body: "Beşinci rakibi de ekle.", createdAt: "2026-10-18T09:00:00.000Z" },
      ],
    });
    expect(prompt).toContain("Continue from where you left off");
    expect(prompt).toContain("## New comments from the user");
    expect(prompt).toContain("Beşinci rakibi de ekle.");
    expect(prompt).toContain("İlk üç rakip yeter.");
    expect(prompt).toContain("`RESULT: done`");
    expect(prompt).toContain("250,000 tokens");
    expect(prompt).not.toContain("## Earlier comments");
  });

  it("still makes sense when the user just asks to carry on", () => {
    expect(buildFollowUpPrompt({ ...followUp, newComments: [] })).toContain("asked you to carry on");
  });

  it("tells the first message that the latest comments from people are instructions", () => {
    expect(buildRunPrompt(base)).toContain("the latest ones from people are instructions for this run");
  });

  it("says who wrote each comment, so the agent can tell people apart", () => {
    const comments = [
      ...base.comments,
      { author: "agent" as const, userName: null, body: "Rapor hazır.", createdAt: "2026-10-18T09:00:00.000Z" },
      { author: "user" as const, userName: null, body: "Teşekkürler.", createdAt: "2026-10-18T10:00:00.000Z" },
    ];
    const prompt = buildRunPrompt({ ...base, comments });
    expect(prompt).toContain("· Ayşe] Kaynak linki ekle.");
    expect(prompt).toContain("· agent] Rapor hazır.");
    // Someone whose account is gone.
    expect(prompt).toContain("· user] Teşekkürler.");
  });

  it("doesn't send the agent to re-read workspace files OpenClaw already puts in its prompt", () => {
    expect(buildRunPrompt(base)).not.toMatch(/USER\.md|MEMORY\.md/);
  });
});

describe("continuing the conversation", () => {
  it("continues on a comment only once the agent has worked on an open task", () => {
    const comment = (latestRunStatus: Parameters<typeof commentContinuation>[0]["latestRunStatus"]) =>
      commentContinuation({ agentEnabled: true, taskStatus: "pending", latestRunStatus });
    expect(comment(null)).toBe("none");
    expect(comment("done")).toBe("now");
    expect(comment("blocked")).toBe("now");
    expect(comment("aborted")).toBe("now");
    expect(comment("queued")).toBe("later");
    expect(comment("running")).toBe("later");
    expect(commentContinuation({ agentEnabled: true, taskStatus: "done", latestRunStatus: "done" })).toBe("none");
    expect(commentContinuation({ agentEnabled: false, taskStatus: "pending", latestRunStatus: "done" })).toBe("none");
  });

  it("picks up comments written while a run worked, unless the user stopped it", () => {
    expect(continuesAfterRun({ runStatus: "done", taskStatus: "pending", adminCommentsSinceStart: 1 })).toBe(true);
    expect(continuesAfterRun({ runStatus: "failed", taskStatus: "pending", adminCommentsSinceStart: 2 })).toBe(true);
    expect(continuesAfterRun({ runStatus: "done", taskStatus: "pending", adminCommentsSinceStart: 0 })).toBe(false);
    expect(continuesAfterRun({ runStatus: "aborted", taskStatus: "pending", adminCommentsSinceStart: 1 })).toBe(false);
    expect(continuesAfterRun({ runStatus: "done", taskStatus: "done", adminCommentsSinceStart: 1 })).toBe(false);
  });

  it("keeps the previous run's settings and counts only this run's tokens", () => {
    const input = {
      agentId: "main",
      model: "anthropic/claude-sonnet-5-5",
      thinking: "low",
      timeoutSeconds: 900,
      tokenLimit: 250_000,
      limitMode: "soft" as const,
    };
    expect(followUpInput({ ...input, extra: "ignored" } as typeof input)).toEqual(input);
    expect(runTokens(1_300_000, 1_000_000)).toBe(300_000);
    expect(runTokens(10, 50)).toBe(0);
  });

  it("starts over instead of carrying a conversation that has grown too big", () => {
    expect(continuesSession({ totalTokens: 12_000, totalTokensFresh: true })).toBe(true);
    expect(continuesSession({ totalTokens: MAX_CONTINUED_CONTEXT_TOKENS + 1, totalTokensFresh: true })).toBe(false);
    expect(continuesSession({ totalTokens: MAX_CONTINUED_CONTEXT_TOKENS + 1 })).toBe(false);
    // Unknown or stale size: keep the conversation.
    expect(continuesSession({ totalTokens: 900_000, totalTokensFresh: false })).toBe(true);
    expect(continuesSession({})).toBe(true);
  });
});

