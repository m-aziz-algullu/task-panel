// A stand-in for the parts of OpenClaw that Task Panel sets the agent up through. It
// keeps the quirks of the real one (seen on 2026.10.4) that the setup has to deal with.
import { agentProvider } from "@/lib/agent/providers";

type Params = Record<string, unknown>;
type Entry = { baseUrl?: string; api?: string; apiKey?: string; models?: { id: string; name?: string }[] };
type Config = {
  models: { providers: Record<string, Entry> };
  agents: { defaults: { model?: { primary?: string }; models?: Record<string, { agentRuntime?: { id: string } }> } };
};

const NOTICE = {
  auth: "⚠️ Couldn't sign in to the AI service. Sign in again under Models in the Control UI.",
  credit: "⚠️ The AI service reported a billing problem. Check your account's credit balance.",
  limit: "⚠️ The AI service needs a short break. Please try again in a few minutes.",
  model: "⚠️ This model was not found. Choose another model in the Control UI.",
  unclear: "⚠️ OpenClaw couldn't finish this reply. For details, open Settings → Logs in the Control UI.",
};

export class FakeOpenClaw {
  readonly version = "2026.10.4";
  calls: { method: string; params: Params }[] = [];
  config: Config = { models: { providers: {} }, agents: { defaults: {} } };
  /** Keys saved with OpenClaw, by provider. */
  keys = new Map<string, string>();
  plugins = new Set<string>();
  /** How providers see a key; one that isn't here is refused. */
  accounts: Record<string, "good" | "poor" | "busy"> = { "sk-good": "good", "sk-new": "good", "sk-poor": "poor" };
  /** The models each provider lists for an account. */
  catalog: Record<string, string[]> = { deepseek: ["deepseek-v4-pro", "deepseek-flash"], openai: ["gpt-6-astra"] };
  /** Models that answer without being listed. */
  unlisted = new Set<string>();
  /** Claude Code on the Gateway's machine. */
  claude: "signed in" | "expired" | "not installed" = "signed in";
  /** Thrown by the next call of a method. */
  failNext: Record<string, Error> = {};

  private revision = 1;
  /** Providers left alone for a while: the account had no credit, or was used too much. */
  private resting = new Set<string>();
  /** Providers whose models were asked for since the last change. */
  private fresh = new Set<string>();
  /**
   * Whether OpenClaw has found Claude Code and its sign-in. Unless it is OpenClaw's own
   * default, it only looks for them when `claude-cli` is refreshed; Anthropic's list won't do.
   */
  private foundClaude = false;
  private runs = new Map<string, string | null>();

  called(method: string): Params[] {
    return this.calls.filter((call) => call.method === method).map((call) => call.params);
  }

  /** What the page would find in OpenClaw for a provider. */
  entry(provider: string): Entry | undefined {
    return this.config.models.providers[provider];
  }

  request = async (method: string, params: Params = {}): Promise<unknown> => {
    this.calls.push({ method, params });
    const failure = this.failNext[method];
    if (failure) {
      delete this.failNext[method];
      throw failure;
    }
    switch (method) {
      case "config.get": {
        const sourceConfig = structuredClone(this.config);
        for (const entry of Object.values(sourceConfig.models.providers)) {
          if (entry.apiKey) entry.apiKey = "__OPENCLAW_REDACTED__";
        }
        return { hash: `rev-${this.revision}`, sourceConfig };
      }
      case "config.patch":
        return this.patch(params);
      case "plugins.list":
        return { plugins: ["deepseek", "groq"].map((id) => ({ id, installed: this.plugins.has(id), enabled: this.plugins.has(id) })) };
      case "plugins.install": {
        // "official" may take the newest release from ClawHub, whatever OpenClaw's own version is.
        const id = (params.pluginId ?? params.expectedPluginId) as string;
        const name = `@openclaw/${id}-provider`;
        if (params.spec !== `${name}@${this.version}`) {
          throw new Error(`Plugin "${name}" requires plugin API >=2026.12.21, but this OpenClaw runtime exposes ${this.version}.`);
        }
        this.plugins.add(id);
        return {};
      }
      case "models.authStatus":
        return { providers: [...this.keys.keys()].map((provider) => ({ provider, status: "static", profiles: [{ type: "api_key" }] })) };
      case "models.authSetApiKey": {
        const provider = params.provider as string;
        this.keys.set(provider, params.apiKey as string);
        // Where there is an entry, the saved key's name lands in it as if it were a key.
        const entry = this.entry(provider);
        if (entry) entry.apiKey = `${provider}:manual`;
        this.changed();
        return {};
      }
      case "models.authLogout": {
        const provider = params.provider as string;
        this.keys.delete(provider);
        this.resting.delete(provider);
        delete this.entry(provider)?.apiKey;
        this.changed();
        return { abortedRunIds: [] };
      }
      case "models.list":
        return this.list(params);
      case "sessions.create":
        return this.start(params);
      case "agent.wait": {
        const error = this.runs.get(params.runId as string);
        return error ? { status: "error", error: { message: error } } : { status: "ok" };
      }
      case "sessions.abort":
      case "sessions.delete":
        return {};
      default:
        throw new Error(`unexpected Gateway call ${method}`);
    }
  };

  private changed() {
    this.revision++;
    this.fresh.clear();
  }

  private patch({ raw, baseHash, replacePaths = [] }: Params): unknown {
    if (baseHash !== `rev-${this.revision}`) throw new Error("config changed since last load");
    const merge = (into: Record<string, unknown>, change: Record<string, unknown>, path: string) => {
      for (const [key, value] of Object.entries(change)) {
        const here = path ? `${path}.${key}` : key;
        const before = into[key];
        const lists = [before, (before as Entry | undefined)?.models].filter(Array.isArray);
        const shrinks = value === null ? lists.length > 0 : Array.isArray(before) && Array.isArray(value) && value.length < before.length;
        const replaced = (replacePaths as string[]).some((replace) => replace.startsWith(here));
        if (shrinks && !replaced) throw new Error(`config.patch would remove entries from array path(s): ${here}`);
        if (value === null) delete into[key];
        else if (typeof value === "object" && !Array.isArray(value)) {
          into[key] ??= {};
          merge(into[key] as Record<string, unknown>, value as Record<string, unknown>, here);
        } else into[key] = value;
      }
    };
    merge(this.config, JSON.parse(raw as string), "");
    this.changed();
    return {};
  }

  /** The key OpenClaw would send when it asks a provider for its models. */
  private account(provider: string) {
    return this.accounts[this.entry(provider)?.apiKey ?? this.keys.get(provider) ?? ""];
  }

  private list({ provider, refresh }: Params): unknown {
    if (!provider) return { models: [{ id: "claude-opus-5-5", provider: "claude-cli", name: "Claude Opus 5.5" }, { id: "gpt-6-astra", provider: "openai" }] };
    const id = provider as string;
    if (!this.known(id)) throw new Error(`Unknown model catalog provider "${id}"`);
    if (refresh) this.fresh.add(id);
    if (id === "claude-cli") {
      if (refresh) this.foundClaude = this.claude !== "not installed";
      return { models: this.foundClaude ? [{ id: "claude-opus-5-5", provider: id, available: true }] : [] };
    }
    const listed = this.account(id) ? (this.catalog[id] ?? []) : [];
    const added = (this.entry(id)?.models ?? []).map((model) => model.id);
    const usable = this.keys.has(id) && !this.resting.has(id);
    return {
      models: [...new Set([...listed, ...added])].map((model) => ({
        id: model,
        provider: id,
        available: usable,
        thinkingLevels: [{ id: "off" }, { id: "low" }],
        ...(this.resting.has(id) ? { unavailableReason: "cooldown" } : {}),
      })),
      ...(refresh ? { providerOutcomes: [{ provider: id, status: this.account(id) ? "ready" : "auth-rejected" }] } : {}),
    };
  }

  private known(provider: string) {
    const plugin = agentProvider(provider)?.plugin;
    return !plugin || this.plugins.has(plugin);
  }

  private start({ model: ref, agentRuntime }: Params): unknown {
    const [provider, ...rest] = (ref as string).split("/");
    const model = rest.join("/");
    const refused = new Error(`Runtime "${agentRuntime}" is not available for ${ref}. Refresh the model catalog and choose again.`);
    const runId = `oc-${this.runs.size + 1}`;
    if (agentRuntime === "claude-cli") {
      if (!this.foundClaude) throw refused;
      this.runs.set(runId, this.claude === "expired" ? "Failed to authenticate: OAuth session expired" : null);
      return { runId, runStarted: true };
    }
    const entry = this.entry(provider);
    if (agentProvider(provider)?.server) {
      if (!entry?.baseUrl) throw refused;
      this.runs.set(runId, null);
      return { runId, runStarted: true };
    }
    const added = entry?.models?.some((known) => known.id === model) ?? false;
    const listed = this.account(provider) != null && (this.catalog[provider] ?? []).includes(model);
    if (!this.known(provider) || !this.keys.has(provider) || this.resting.has(provider)) throw refused;
    if (!added && !(listed && this.fresh.has(provider))) throw refused;
    this.runs.set(runId, this.turn(provider, model, added));
    return { runId, runStarted: true };
  }

  /** What becomes of a turn: null when the model answers. */
  private turn(provider: string, model: string, added: boolean): string | null {
    // It knows a model added by name, but not where to find it before a refresh, or while
    // the provider refuses to list its own.
    if (added && (!this.fresh.has(provider) || !this.account(provider))) return NOTICE.unclear;
    const account = this.accounts[this.keys.get(provider) ?? ""];
    if (!account) return NOTICE.auth;
    if (account !== "good") {
      this.resting.add(provider);
      return account === "poor" ? NOTICE.credit : NOTICE.limit;
    }
    const answers = (this.catalog[provider] ?? []).includes(model) || this.unlisted.has(model);
    return answers ? null : NOTICE.model;
  }
}
