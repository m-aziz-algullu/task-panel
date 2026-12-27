// Setting up, testing and switching the agent's two methods, against a real (in-memory
// PGlite) database and a stand-in for OpenClaw with the real one's quirks.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const gateway = vi.hoisted(() => {
  process.env.PGLITE_DIR = "memory://";
  return { openclaw: null as unknown as FakeOpenClaw, reply: "OK" as string | null };
});

vi.mock("server-only", () => ({}));
vi.mock("next/server", () => ({ connection: async () => {} }));
vi.mock("@/lib/openclaw/client", () => {
  class GatewayUnavailableError extends Error {}
  return {
    GatewayUnavailableError,
    gatewayStatus: () => ({ state: "ready", version: gateway.openclaw.version, error: null }),
    gatewayRequest: vi.fn((method: string, params?: Record<string, unknown>) => gateway.openclaw.request(method, params)),
  };
});
vi.mock("@/lib/agent/reply", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/agent/reply")>()),
  turnReply: vi.fn(async () => gateway.reply),
}));

import { checkConnection } from "@/lib/agent/check";
import { activate, offeredModels, removeApiKey, saveApiKey, saveSubscription, testConnection } from "@/lib/agent/connect";
import { noteRunFailure, readConnection, recordHealth, writeConnection } from "@/lib/agent/connection";
import { connectionState, turnTarget, type AgentConnection } from "@/lib/agent/connection-shape";
import { agentProvider } from "@/lib/agent/providers";
import { saveAgentSettings } from "@/lib/agent/settings";
import { DEFAULT_AGENT_SETTINGS } from "@/lib/agent/settings-shape";
import { getAgentStatus, modelOptions } from "@/lib/agent/status";
import type { Db } from "@/lib/db";
import { GatewayUnavailableError } from "@/lib/openclaw/client";
import { FakeOpenClaw } from "./fake-openclaw";
import { resetDb } from "./helpers";

const deepseek = agentProvider("deepseek")!;
const ollama = agentProvider("ollama")!;
const CLAUDE = "claude-sonnet-5-5";

let db: Db;
let openclaw: FakeOpenClaw;

const save = (apiKey: string, model = "deepseek-v4-pro") => saveApiKey(db, deepseek, { model, baseUrl: null, apiKey });

async function saved(): Promise<AgentConnection> {
  return (await readConnection(db)).connection;
}

/** A fresh install starts on the API key; this one has been switched to the membership. */
const membershipActive = () => writeConnection(db, { method: "subscription", subscription: { model: CLAUDE }, apiKey: null });

/** What the agent page shows about both methods. */
async function states() {
  const { connection, health } = await readConnection(db);
  return {
    subscription: connectionState(connection, "subscription", health.subscription),
    api_key: connectionState(connection, "api_key", health.api_key),
  };
}

beforeEach(async () => {
  db = await resetDb();
  gateway.openclaw = openclaw = new FakeOpenClaw();
  gateway.reply = "OK";
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("saving an API key", () => {
  it("installs the provider, hands OpenClaw the key and keeps the connection once the model answers", async () => {
    expect(await save("sk-good")).toEqual({ ok: true });

    expect(openclaw.called("plugins.install")).toEqual([
      { source: "npm", spec: "@openclaw/deepseek-provider@2026.10.4", expectedPluginId: "deepseek" },
    ]);
    expect(openclaw.called("sessions.create")).toMatchObject([
      { model: "deepseek/deepseek-v4-pro", agentRuntime: "openclaw" },
    ]);
    expect(await saved()).toEqual({
      method: "api_key",
      subscription: { model: CLAUDE },
      apiKey: { provider: "deepseek", model: "deepseek-v4-pro", baseUrl: null },
    });
    expect((await states()).api_key.state).toBe("ready");
    // A fresh install is on this method, so runs use it from now on.
    expect(openclaw.config.agents.defaults.model).toEqual({ primary: "deepseek/deepseek-v4-pro" });
    // The key is OpenClaw's to keep: nothing of it is in the database.
    const rows = await db.query.appSettings.findMany();
    expect(JSON.stringify(rows)).not.toContain("sk-good");
  });

  it("doesn't switch: the membership stays active until the admin says so", async () => {
    await membershipActive();
    expect(await save("sk-good")).toEqual({ ok: true });
    expect(await saved()).toMatchObject({ method: "subscription", apiKey: { provider: "deepseek" } });
    expect(openclaw.config.agents.defaults.model).toBeUndefined();
  });

  it("doesn't install a provider twice, and uses the saved key when none is typed", async () => {
    await save("sk-good");
    expect(await save("", "deepseek-flash")).toEqual({ ok: true });
    expect(openclaw.called("plugins.install")).toHaveLength(1);
    expect(openclaw.called("models.authSetApiKey")).toHaveLength(1);
    expect((await saved()).apiKey?.model).toBe("deepseek-flash");
  });

  it("saves nothing with a key the provider refuses, and takes the key back out", async () => {
    expect(await save("sk-wrong")).toMatchObject({ ok: false, problem: "auth" });
    expect((await saved()).apiKey).toBeNull();
    expect(openclaw.keys.has("deepseek")).toBe(false);
  });

  it("tells an empty account from a bad key, and gets going again with a new one", async () => {
    expect(await save("sk-poor")).toMatchObject({ ok: false, problem: "credit" });
    expect((await saved()).apiKey).toBeNull();
    // OpenClaw rests the provider after that; the new key has to lift it.
    expect(await save("sk-good")).toEqual({ ok: true });
  });

  it("says so when a new key that doesn't work took the place of one that did", async () => {
    await save("sk-good");
    expect(await save("sk-wrong")).toMatchObject({ ok: false, problem: "auth", replaced: true });
    expect((await saved()).apiKey?.model).toBe("deepseek-v4-pro");
    expect((await states()).api_key).toMatchObject({ state: "failing", problem: "auth" });
  });

  it("goes on saying that the account is empty while OpenClaw rests the provider", async () => {
    await save("sk-good");
    expect(await save("sk-poor")).toMatchObject({ ok: false, problem: "credit", replaced: true });
    expect((await states()).api_key).toMatchObject({ state: "failing", problem: "credit" });
    // OpenClaw refuses these without asking the provider, and doesn't say why.
    expect(await testConnection(db, "api_key")).toMatchObject({ ok: false, problem: "credit" });
    expect(await save("", "deepseek-flash")).toMatchObject({ ok: false, problem: "credit" });
    expect((await states()).api_key).toMatchObject({ state: "failing", problem: "credit" });
    // The account's models are still what they were.
    expect(await offeredModels(db, deepseek, { baseUrl: null, apiKey: "" })).toEqual({
      ok: true,
      models: ["deepseek-v4-pro", "deepseek-flash"],
    });
    expect(await save("sk-new")).toEqual({ ok: true });
    expect((await states()).api_key.state).toBe("ready");
  });

  it("calls it a limit when OpenClaw rests a provider for a reason nobody saw", async () => {
    await membershipActive();
    await save("sk-good");
    openclaw.accounts["sk-good"] = "busy";
    // A conversation in OpenClaw's own Control UI ran into the limit.
    await openclaw.request("sessions.create", { model: "deepseek/deepseek-v4-pro", agentRuntime: "openclaw" });
    expect(await testConnection(db, "api_key")).toMatchObject({ ok: false, problem: "limit" });
  });

  it("takes a model the provider doesn't list, and forgets one that doesn't exist", async () => {
    openclaw.unlisted.add("deepseek-next");
    await save("sk-good");
    expect(await save("", "deepseek-next")).toEqual({ ok: true });
    expect(openclaw.entry("deepseek")?.models?.map((model) => model.id)).toEqual(["deepseek-next"]);

    expect(await save("", "deepseek-typo")).toMatchObject({ ok: false, problem: "model" });
    expect(openclaw.entry("deepseek")?.models?.map((model) => model.id)).toEqual(["deepseek-next"]);
    expect((await saved()).apiKey?.model).toBe("deepseek-next");
    expect((await states()).api_key.state).toBe("ready");
  });

  it("changes the key of a provider that has a model added by name", async () => {
    openclaw.unlisted.add("deepseek-next");
    await save("sk-good", "deepseek-next");
    // OpenClaw writes the saved key's name into the entry; left there, it would be sent as the key.
    expect(await save("sk-new", "deepseek-next")).toEqual({ ok: true });
    expect(openclaw.entry("deepseek")).not.toHaveProperty("apiKey");
    expect(await save("sk-new")).toEqual({ ok: true });
  });

  it("leaves no empty entry behind in OpenClaw's config", async () => {
    expect(await save("sk-good", "deepseek-typo")).toMatchObject({ ok: false, problem: "model" });
    expect(openclaw.entry("deepseek")).toBeUndefined();
  });

  it("makes a saved change OpenClaw's own default when the method is active", async () => {
    await save("sk-good");
    await activate(db, "api_key");
    await save("", "deepseek-flash");
    expect(openclaw.config.agents.defaults.model).toEqual({ primary: "deepseek/deepseek-flash" });
  });

  it("works on two at a time one after the other", async () => {
    const [first, second] = await Promise.all([save("sk-good"), save("sk-new", "deepseek-flash")]);
    expect([first, second]).toEqual([{ ok: true }, { ok: true }]);
    expect((await saved()).apiKey?.model).toBe("deepseek-flash");
    expect(openclaw.keys.get("deepseek")).toBe("sk-new");
    const order = openclaw.calls.map((call) => call.method);
    expect(order.lastIndexOf("plugins.list")).toBeGreaterThan(order.indexOf("sessions.delete"));
  });

  it("keeps what is saved while OpenClaw is away", async () => {
    await save("sk-good");
    openclaw.failNext["plugins.list"] = new GatewayUnavailableError("not connected");
    expect(await save("", "deepseek-flash")).toMatchObject({ ok: false, problem: "gateway" });
    expect((await saved()).apiKey?.model).toBe("deepseek-v4-pro");
    expect((await states()).api_key.state).toBe("ready");
  });
});

describe("a server of the admin's own", () => {
  const address = "http://10.0.0.5:11434";
  const saveOllama = (baseUrl = address) => saveApiKey(db, ollama, { model: "qwen3:8b", baseUrl, apiKey: "" });
  let up: Set<string>;

  beforeEach(() => {
    up = new Set([address]);
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (![...up].some((base) => url === `${base}/api/tags`)) throw new TypeError("fetch failed", { cause: new Error("connect ECONNREFUSED") });
        return Response.json({ models: [{ name: "qwen3:8b" }, { name: "llama3.3:latest" }] });
      }),
    );
  });

  it("lists its models and works without a key", async () => {
    expect(await offeredModels(db, ollama, { baseUrl: address, apiKey: "" })).toEqual({
      ok: true,
      models: ["qwen3:8b", "llama3.3:latest"],
    });
    expect(await saveOllama()).toEqual({ ok: true });
    expect(openclaw.entry("ollama")).toEqual({
      baseUrl: address,
      api: "ollama",
      apiKey: "ollama-local",
      models: [{ id: "qwen3:8b", name: "qwen3:8b", contextTokens: 32_768 }],
    });
    expect((await saved()).apiKey).toEqual({ provider: "ollama", model: "qwen3:8b", baseUrl: address });
  });

  it("isn't saved when nothing answers there, and the one in use stays as it was", async () => {
    await saveOllama();
    const before = structuredClone(openclaw.config);
    const result = await saveOllama("http://10.0.0.9:11434");
    expect(result).toMatchObject({ ok: false, problem: "unreachable" });
    expect(result).toHaveProperty("detail", expect.stringContaining("connect ECONNREFUSED"));
    expect(openclaw.config).toEqual(before);
    expect((await saved()).apiKey?.baseUrl).toBe(address);
    expect((await states()).api_key.state).toBe("ready");
  });

  it("is found gone without waiting for a turn", async () => {
    await saveOllama();
    up.clear();
    const turns = openclaw.called("sessions.create").length;
    expect(await testConnection(db, "api_key")).toMatchObject({ ok: false, problem: "unreachable" });
    expect(await activate(db, "api_key")).toMatchObject({ ok: false, problem: "unreachable" });
    expect(openclaw.called("sessions.create")).toHaveLength(turns);
    expect((await states()).api_key).toMatchObject({ state: "failing", problem: "unreachable" });
  });

  it("can be moved after the old address is gone", async () => {
    await saveOllama();
    up = new Set(["http://10.0.0.9:11434"]);
    expect(await saveOllama("http://10.0.0.9:11434")).toEqual({ ok: true });
    expect(openclaw.entry("ollama")?.baseUrl).toBe("http://10.0.0.9:11434");
  });

  it("asks for a typed model name when only OpenClaw knows its key", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 401 })));
    expect(await offeredModels(db, ollama, { baseUrl: address, apiKey: "" })).toMatchObject({ ok: false, problem: "auth" });
    openclaw.keys.set("ollama", "sk-good");
    expect(await offeredModels(db, ollama, { baseUrl: address, apiKey: "" })).toEqual({ ok: true, models: [] });
  });
});

describe("the models on offer", () => {
  it("are the account's own", async () => {
    expect(await offeredModels(db, deepseek, { baseUrl: null, apiKey: "sk-good" })).toEqual({
      ok: true,
      models: ["deepseek-v4-pro", "deepseek-flash"],
    });
    expect((await saved()).apiKey).toBeNull();
  });

  it("say when the key is refused, and leave none of it", async () => {
    expect(await offeredModels(db, deepseek, { baseUrl: null, apiKey: "sk-wrong" })).toMatchObject({ problem: "auth" });
    expect(openclaw.keys.has("deepseek")).toBe(false);
  });

  it("don't cost a working connection its key", async () => {
    await save("sk-good");
    expect(await offeredModels(db, deepseek, { baseUrl: null, apiKey: "sk-wrong" })).toMatchObject({ ok: true });
    expect(openclaw.keys.get("deepseek")).toBe("sk-good");
  });
});

describe("switching", () => {
  it("moves to a method that works, and OpenClaw's own default with it", async () => {
    await membershipActive();
    await save("sk-good");
    const turns = openclaw.called("sessions.create").length;
    expect(await activate(db, "api_key")).toEqual({ ok: true });
    expect((await saved()).method).toBe("api_key");
    // Proven a moment ago by saving it.
    expect(openclaw.called("sessions.create")).toHaveLength(turns);
    expect(openclaw.config.agents.defaults).toEqual({
      model: { primary: "deepseek/deepseek-v4-pro" },
      models: { "deepseek/deepseek-v4-pro": { agentRuntime: { id: "openclaw" } } },
    });

    expect(await activate(db, "subscription")).toEqual({ ok: true });
    expect((await saved()).method).toBe("subscription");
    expect(openclaw.config.agents.defaults).toMatchObject({
      model: { primary: `anthropic/${CLAUDE}` },
      models: { [`anthropic/${CLAUDE}`]: { agentRuntime: { id: "claude-cli" } } },
    });
    // The other one is still set up.
    expect((await saved()).apiKey?.provider).toBe("deepseek");
  });

  it("stays where it is when the other method doesn't answer", async () => {
    await save("sk-good");
    await activate(db, "api_key");
    openclaw.claude = "not installed";
    expect(await activate(db, "subscription")).toMatchObject({ ok: false, problem: "setup" });
    expect((await saved()).method).toBe("api_key");
    openclaw.claude = "expired";
    expect(await activate(db, "subscription")).toMatchObject({ ok: false, problem: "auth" });
    expect((await saved()).method).toBe("api_key");
    expect((await states()).subscription).toMatchObject({ state: "failing", problem: "auth" });
  });

  it("tests a key again when the last proof is old", async () => {
    await membershipActive();
    await save("sk-good");
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 11 * 60_000 });
    openclaw.accounts["sk-good"] = "poor";
    expect(await activate(db, "api_key")).toMatchObject({ ok: false, problem: "credit" });
    expect((await saved()).method).toBe("subscription");
  });

  it("needs a key first", async () => {
    await membershipActive();
    expect(await activate(db, "api_key")).toMatchObject({ ok: false });
    expect((await saved()).method).toBe("subscription");
  });
});

describe("the membership's model", () => {
  it("is tested on Claude Code and kept", async () => {
    await membershipActive();
    expect(await saveSubscription(db, "claude-opus-5-5")).toEqual({ ok: true });
    expect(openclaw.called("sessions.create").at(-1)).toMatchObject({
      model: "anthropic/claude-opus-5-5",
      agentRuntime: "claude-cli",
    });
    expect((await saved()).subscription.model).toBe("claude-opus-5-5");
    expect(openclaw.config.agents.defaults.model).toEqual({ primary: "anthropic/claude-opus-5-5" });
  });

  it("is kept while signed out: the choice isn't what failed", async () => {
    openclaw.claude = "expired";
    expect(await saveSubscription(db, "claude-opus-5-5")).toMatchObject({ ok: false, problem: "auth" });
    expect((await saved()).subscription.model).toBe("claude-opus-5-5");
    expect((await states()).subscription).toMatchObject({ state: "failing", problem: "auth" });
  });

  it("isn't kept when Claude doesn't have it", async () => {
    gateway.reply = "⚠️ This model was not found. Choose another model in the Control UI.";
    expect(await saveSubscription(db, "claude-typo-1")).toMatchObject({ ok: false, problem: "model" });
    expect((await saved()).subscription.model).toBe(CLAUDE);
  });
});

describe("removing a key", () => {
  it("deletes it from OpenClaw and forgets the connection", async () => {
    await save("sk-good");
    expect(await removeApiKey(db, deepseek)).toEqual({ ok: true });
    expect(openclaw.keys.has("deepseek")).toBe(false);
    expect((await saved()).apiKey).toBeNull();
    expect((await states()).api_key).toEqual({ state: "missing" });
  });

  it("leaves the connection alone when it uses another provider", async () => {
    await save("sk-good");
    openclaw.keys.set("openai", "sk-good");
    await removeApiKey(db, agentProvider("openai")!);
    expect(openclaw.keys.has("openai")).toBe(false);
    expect((await saved()).apiKey?.provider).toBe("deepseek");
  });
});

describe("the check", () => {
  const target = () => turnTarget({ method: "subscription", subscription: { model: CLAUDE }, apiKey: null })!;

  it("is one tiny turn on the runs' agent that leaves nothing behind", async () => {
    await saveAgentSettings(db, { ...DEFAULT_AGENT_SETTINGS, agentId: "main" });
    expect(await testConnection(db, "subscription")).toEqual({ ok: true });
    const [create] = openclaw.called("sessions.create");
    expect(create).toMatchObject({ agentId: "main", thinkingLevel: "off" });
    expect(openclaw.called("sessions.delete")).toEqual([{ key: create.key, agentId: "main", deleteTranscript: true }]);
    expect(openclaw.called("sessions.abort")).toHaveLength(0);
    expect((await readConnection(db)).health.subscription).toMatchObject({ ok: true, source: "check", error: null });
  });

  it("notices a Claude Code that was signed in while OpenClaw was running", async () => {
    openclaw.claude = "not installed";
    expect(await testConnection(db, "subscription")).toMatchObject({ ok: false, problem: "setup" });
    openclaw.claude = "signed in";
    expect(await testConnection(db, "subscription")).toEqual({ ok: true });
  });

  it("recognises OpenClaw's failed-turn notice as the reply", async () => {
    gateway.reply = "Your request couldn't be completed: Not logged in · Please run /login";
    expect(await testConnection(db, "subscription")).toMatchObject({ ok: false, problem: "auth" });
  });

  it("finds the reason where OpenClaw gives none", async () => {
    openclaw.unlisted.add("deepseek-next");
    await save("sk-good", "deepseek-next");
    // Revoked at the provider: OpenClaw only says that it couldn't finish the reply.
    delete openclaw.accounts["sk-good"];
    expect(await testConnection(db, "api_key")).toMatchObject({ ok: false, problem: "auth" });
  });

  it("aborts its turn when the Gateway call fails midway", async () => {
    openclaw.failNext["agent.wait"] = new Error("connection lost");
    expect(await checkConnection(db, target())).toMatchObject({ ok: false, problem: "other", error: "connection lost" });
    expect(openclaw.called("sessions.abort")).toMatchObject([{ runId: "oc-1" }]);
    expect(openclaw.called("sessions.delete")).toHaveLength(1);
  });

  it("says nothing about the connection while OpenClaw is away", async () => {
    await recordHealth(db, target(), { ok: true, source: "run" });
    openclaw.failNext["sessions.create"] = new GatewayUnavailableError("not connected");
    expect(await testConnection(db, "subscription")).toMatchObject({ ok: false, problem: "gateway" });
    expect((await states()).subscription.state).toBe("ready");
  });

  it("is shared by those who ask at the same time", async () => {
    const [a, b] = await Promise.all([checkConnection(db, target()), checkConnection(db, target())]);
    expect(b).toBe(a);
    // Each check ends with deleting its session.
    expect(openclaw.called("sessions.delete")).toHaveLength(1);
  });
});

describe("what runs show about a connection", () => {
  it("counts only for the provider and model that are still set up", async () => {
    await save("sk-good");
    const old = turnTarget({ ...(await saved()), apiKey: { provider: "openai", model: "gpt-6-astra", baseUrl: null } }, "api_key")!;
    await noteRunFailure(db, old, "⚠️ The AI service reported a billing problem.");
    const other = turnTarget(await saved(), "api_key", "deepseek/deepseek-flash")!;
    await noteRunFailure(db, other, "⚠️ This model was not found.");
    await noteRunFailure(db, turnTarget(await saved(), "api_key")!, "the disk is full");
    expect((await states()).api_key.state).toBe("ready");

    await noteRunFailure(db, other, "⚠️ The AI service reported a billing problem.");
    expect((await states()).api_key).toMatchObject({ state: "failing", source: "run", problem: "credit" });
  });
});

describe("the agent page", () => {
  it("shows both methods, the keys OpenClaw has and the Claude models", async () => {
    await save("sk-good");
    const status = await getAgentStatus(db);
    expect(status).toMatchObject({
      gateway: { state: "ready" },
      connection: { method: "api_key" },
      states: { subscription: { state: "untested" }, api_key: { state: "ready" } },
      savedKeys: ["deepseek"],
      activity: { running: [], queued: 0 },
    });
    expect(status.claudeModels.map((model) => model.name)).toEqual(["Claude Sonnet 5.5", "Claude Opus 5.5", "Claude Haiku 5.5"]);
  });

  it("offers runs the active method's models, its own first", async () => {
    await save("sk-good", "deepseek-flash");
    await writeConnection(db, { ...(await saved()), method: "api_key" });
    expect((await modelOptions(await saved())).map((model) => model.ref)).toEqual([
      "deepseek/deepseek-flash",
      "deepseek/deepseek-v4-pro",
    ]);
  });
});
