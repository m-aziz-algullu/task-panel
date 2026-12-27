import "server-only";

import { gatewayRequest, gatewayStatus } from "../openclaw/client";
import type { ApiKeyConnection, TurnTarget } from "./connection-shape";
import { agentProvider, type AgentProvider } from "./providers";
import { errorText } from "./reply";
import { isResting, listModels, type ModelList } from "./turns";

// Everything Task Panel changes in OpenClaw to reach a provider: its plugin, its
// address, its key and the default model. Keys go straight to OpenClaw, which keeps
// them; nothing here stores or logs one.

const CONFIG_TIMEOUT_MS = 60_000;
/** Downloads a package from npm; about half a minute. */
const INSTALL_TIMEOUT_MS = 5 * 60_000;

/** Sent where a server asks for no key; OpenClaw treats a provider without any as not set up. */
const NO_KEY = "no-key-needed";
/** OpenClaw's own marker for an Ollama that needs no key. */
const NO_KEY_OLLAMA = "ollama-local";

type ProviderEntry = { baseUrl?: string; api?: string; apiKey?: string; models?: { id: string }[] };
type ConfigSnapshot = {
  hash?: string;
  /** The config as written, without the defaults OpenClaw fills in; secrets are blanked out. */
  sourceConfig?: { models?: { providers?: Record<string, ProviderEntry> } };
};

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** OpenClaw changes one plugin or config at a time and turns the next one away meanwhile. */
async function whenFree<T>(work: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await work();
    } catch (error) {
      if (attempt === 5 || !/already running; retry|config changed|hash mismatch|baseHash|superseded/i.test(errorText(error))) throw error;
      await sleep(attempt * 1_000);
    }
  }
}

/** Merges `change` into OpenClaw's config; lists named in `replace` are swapped, not merged. */
async function patchConfig(
  change: (snapshot: ConfigSnapshot) => { patch: unknown; replace?: string[] } | null,
): Promise<void> {
  await whenFree(async () => {
    const snapshot = await gatewayRequest<ConfigSnapshot>("config.get", {}, { timeoutMs: CONFIG_TIMEOUT_MS });
    const wanted = change(snapshot);
    if (!wanted) return;
    await gatewayRequest(
      "config.patch",
      {
        raw: JSON.stringify(wanted.patch),
        baseHash: snapshot.hash,
        ...(wanted.replace ? { replacePaths: wanted.replace } : {}),
      },
      { timeoutMs: CONFIG_TIMEOUT_MS },
    );
  });
}

function authored(snapshot: ConfigSnapshot, provider: string): ProviderEntry | undefined {
  return snapshot.sourceConfig?.models?.providers?.[provider];
}

/**
 * Installs the provider's plugin the first time it is used, in OpenClaw's own version.
 * OpenClaw's "official" install may take it from ClawHub, whose newest release is refused
 * once it needs a newer OpenClaw; npm keeps every version.
 */
async function ensurePlugin(plugin: string): Promise<void> {
  const { plugins = [] } = await gatewayRequest<{ plugins?: { id: string; installed?: boolean; enabled?: boolean }[] }>(
    "plugins.list",
  );
  const known = plugins.find((entry) => entry.id === plugin);
  if (known?.installed && known.enabled) return;
  const spec = `@openclaw/${plugin}-provider@${gatewayStatus().version ?? "latest"}`;
  await whenFree(() =>
    known?.installed
      ? gatewayRequest("plugins.setEnabled", { pluginId: plugin, enabled: true }, { timeoutMs: CONFIG_TIMEOUT_MS })
      : gatewayRequest("plugins.install", { source: "npm", spec, expectedPluginId: plugin }, { timeoutMs: INSTALL_TIMEOUT_MS }),
  );
}

/** Tells OpenClaw where a server is and which model on it to use. */
async function writeServer(provider: AgentProvider, baseUrl: string, model: string, hasKey: boolean): Promise<void> {
  const { api, contextTokens } = provider.server!;
  await patchConfig(() => ({
    patch: {
      models: {
        providers: {
          [provider.id]: {
            baseUrl,
            api,
            // A saved key wins over this one, but writing it again would hide that.
            ...(hasKey ? {} : { apiKey: api === "ollama" ? NO_KEY_OLLAMA : NO_KEY }),
            models: [{ id: model, name: model, ...(contextTokens ? { contextTokens } : {}) }],
          },
        },
      },
    },
    replace: [`models.providers.${provider.id}.models`],
  }));
}

async function changeModels(provider: string, change: (models: { id: string }[]) => { id: string }[]): Promise<void> {
  await patchConfig((snapshot) => {
    const { models = [], ...rest } = authored(snapshot, provider) ?? {};
    const wanted = change(models);
    if (wanted.length === models.length) return null;
    // An entry that was only there for the models goes with the last one.
    const entry = wanted.length === 0 && Object.keys(rest).length === 0 ? null : { models: wanted };
    return {
      patch: { models: { providers: { [provider]: entry } } },
      replace: [`models.providers.${provider}.models`],
    };
  });
}

/** Adds a model the provider's list doesn't have (yet), so it can be used by name. */
const addModel = (provider: string, model: string) =>
  changeModels(provider, (models) =>
    models.some((entry) => entry.id === model) ? models : [...models, { id: model, name: model }],
  );

/** Takes a model added by name out again: it turned out not to exist. */
export const dropModel = (provider: string, model: string) =>
  changeModels(provider, (models) => models.filter((entry) => entry.id !== model));

type AuthStatus = {
  providers?: { provider: string; status?: string; profiles?: { type?: string }[] }[];
};

/** The providers OpenClaw has a key for; null when it can't be asked. */
export async function savedKeys(): Promise<string[] | null> {
  try {
    const status = await gatewayRequest<AuthStatus>("models.authStatus", {}, { timeoutMs: 30_000 });
    return (status.providers ?? [])
      .filter(
        (entry) =>
          (entry.profiles ?? []).some((profile) => profile.type === "api_key") ||
          // A key from the container's environment has no profile. A server without a key
          // looks the same, because of its stand-in.
          (entry.status === "static" && !agentProvider(entry.provider)?.server),
      )
      .map((entry) => entry.provider);
  } catch {
    return null;
  }
}

async function saveKey(provider: AgentProvider, apiKey: string): Promise<void> {
  await gatewayRequest("models.authSetApiKey", { provider: provider.id, apiKey }, { timeoutMs: CONFIG_TIMEOUT_MS });
  if (provider.server) return;
  // Where the config has an entry for the provider (a model added by name), OpenClaw also
  // writes the saved key's name into it, and then sends that name as the key when it asks
  // the provider for its models. The key itself is found without it.
  await patchConfig((snapshot) =>
    authored(snapshot, provider.id)?.apiKey
      ? { patch: { models: { providers: { [provider.id]: { apiKey: null } } } } }
      : null,
  );
}

export async function removeKey(provider: string): Promise<void> {
  await gatewayRequest(
    "models.authLogout",
    { provider, credentialType: "api_key" },
    { timeoutMs: CONFIG_TIMEOUT_MS },
  );
}

/**
 * Makes a provider usable: its plugin, its address, the new key if there is one, and a
 * fresh model list, which it returns. Without a `model` only the list is wanted;
 * `added` says that the model had to be added to it by name.
 */
export async function prepareProvider(
  provider: AgentProvider,
  { baseUrl, apiKey, model }: { baseUrl: string | null; apiKey: string; model?: string },
): Promise<ModelList & { added: boolean }> {
  if (provider.plugin) await ensurePlugin(provider.plugin);
  if (provider.server && baseUrl && model) {
    const hasKey = !apiKey && (await savedKeys())?.includes(provider.id) === true;
    await writeServer(provider, baseUrl, model, hasKey);
  }
  if (apiKey) await saveKey(provider, apiKey);

  let list = await listModels(provider.id, { refresh: true });
  if (apiKey && isResting(list)) {
    // It would go on resting with the new key. Only signing out lifts that.
    await removeKey(provider.id);
    await saveKey(provider, apiKey);
    list = await listModels(provider.id, { refresh: true });
  }
  if (model && !provider.server && list.outcome !== "auth-rejected" && !list.models.some((entry) => entry.id === model)) {
    await addModel(provider.id, model);
    return { ...(await listModels(provider.id, { refresh: true })), added: true };
  }
  return { ...list, added: false };
}

/** Puts a server's saved address and model back after another one didn't work out. */
export async function restoreServer(provider: AgentProvider, saved: ApiKeyConnection): Promise<void> {
  if (!provider.server || !saved.baseUrl) return;
  const hasKey = (await savedKeys())?.includes(provider.id) === true;
  await writeServer(provider, saved.baseUrl, saved.model, hasKey);
}

/**
 * Makes the connection OpenClaw's own default too. Task Panel's runs name their model
 * themselves; this is for conversations started in OpenClaw's Control UI, so the agent
 * runs on the same method everywhere.
 */
export async function useByDefault(target: TurnTarget): Promise<void> {
  await patchConfig(() => ({
    patch: {
      agents: {
        defaults: {
          model: { primary: target.model },
          models: { [target.model]: { agentRuntime: { id: target.runtime } } },
        },
      },
    },
  }));
}
