// The model providers the API key method offers, and what OpenClaw needs to reach
// each of them. Pure: shared by the server and the agent page.

export type ProviderGroup = "popular" | "cloud" | "local" | "custom";

export type AgentProvider = {
  /** OpenClaw's provider id: the first part of its model refs (`deepseek/deepseek-v4-pro`). */
  id: string;
  /** Brand name; not translated. */
  name: string;
  group: ProviderGroup;
  /** Official OpenClaw plugin (`@openclaw/<plugin>-provider`) that has to be installed first; the rest come with OpenClaw. */
  plugin?: string;
  /** Models to pick from until the provider's own list is known; the first one is suggested. */
  models: string[];
  /** Where people create a key. */
  keyUrl?: string;
  /** A server the admin runs or knows the address of, instead of a fixed cloud service. */
  server?: { api: "ollama" | "openai-completions"; baseUrl: string; contextTokens?: number };
};

/**
 * Local servers load a model with as much context as they are asked for, and OpenClaw
 * assumes 128k for a model it doesn't know: too much for most computers. 32k is what
 * its own Ollama discovery asks for, and leaves the agent room to work.
 */
const LOCAL_CONTEXT_TOKENS = 32_768;

export const AGENT_PROVIDERS: AgentProvider[] = [
  {
    id: "deepseek",
    name: "DeepSeek",
    group: "popular",
    plugin: "deepseek",
    models: ["deepseek-v4-pro", "deepseek-flash"],
    keyUrl: "https://platform.deepseek.com/api_keys",
  },
  {
    id: "openai",
    name: "OpenAI (ChatGPT)",
    group: "popular",
    models: ["gpt-6-astra", "gpt-6-sol"],
    keyUrl: "https://platform.openai.com/api-keys",
  },
  {
    id: "anthropic",
    name: "Anthropic (Claude)",
    group: "popular",
    models: ["claude-sonnet-5-5", "claude-opus-5-5", "claude-haiku-5-5"],
    keyUrl: "https://platform.claude.com/settings/keys",
  },
  {
    id: "google",
    name: "Google (Gemini)",
    group: "popular",
    models: ["gemini-3.1-pro-preview", "gemini-3.5-flash"],
    keyUrl: "https://aistudio.google.com/apikey",
  },
  { id: "xai", name: "xAI (Grok)", group: "popular", models: ["grok-4.7"], keyUrl: "https://console.x.ai" },
  {
    id: "mistral",
    name: "Mistral",
    group: "popular",
    plugin: "mistral",
    models: ["mistral-large-latest", "codestral-latest"],
    keyUrl: "https://console.mistral.ai/api-keys",
  },
  {
    id: "openrouter",
    name: "OpenRouter",
    group: "popular",
    models: ["deepseek/deepseek-v4-pro", "openrouter/auto"],
    keyUrl: "https://openrouter.ai/keys",
  },

  {
    id: "qwen",
    name: "Alibaba (Qwen)",
    group: "cloud",
    plugin: "qwen",
    models: ["qwen3.5-plus"],
    keyUrl: "https://home.qwencloud.com/api-keys",
  },
  {
    id: "qianfan",
    name: "Baidu Qianfan",
    group: "cloud",
    plugin: "qianfan",
    models: ["deepseek-v4-pro"],
    keyUrl: "https://console.bce.baidu.com/qianfan/ais/console/apiKey",
  },
  {
    id: "baseten",
    name: "Baseten",
    group: "cloud",
    plugin: "baseten",
    models: ["deepseek-ai/DeepSeek-V4.1-Flash"],
    keyUrl: "https://app.baseten.co/settings/api_keys",
  },
  { id: "byteplus", name: "BytePlus ModelArk", group: "cloud", plugin: "byteplus", models: ["ark-code-latest"] },
  {
    id: "cerebras",
    name: "Cerebras",
    group: "cloud",
    plugin: "cerebras",
    models: ["gemma-4-31b", "gpt-oss-120b"],
    keyUrl: "https://cloud.cerebras.ai",
  },
  {
    id: "chutes",
    name: "Chutes",
    group: "cloud",
    plugin: "chutes",
    models: ["zai-org/GLM-5.2-TEE"],
    keyUrl: "https://chutes.ai/app/settings/api-keys",
  },
  {
    id: "cohere",
    name: "Cohere",
    group: "cloud",
    plugin: "cohere",
    models: ["command-a-plus-05-2026"],
    keyUrl: "https://dashboard.cohere.com/api-keys",
  },
  {
    id: "featherless",
    name: "Featherless",
    group: "cloud",
    plugin: "featherless",
    models: ["Qwen/Qwen3-32B"],
    keyUrl: "https://featherless.ai/account/api-keys",
  },
  {
    id: "fireworks",
    name: "Fireworks AI",
    group: "cloud",
    plugin: "fireworks",
    models: ["accounts/fireworks/routers/glm-5p3-fast", "accounts/fireworks/models/kimi-k2p6"],
    keyUrl: "https://app.fireworks.ai/settings/users/api-keys",
  },
  {
    id: "groq",
    name: "Groq",
    group: "cloud",
    plugin: "groq",
    models: ["openai/gpt-oss-120b", "llama-3.3-70b-versatile"],
    keyUrl: "https://console.groq.com/keys",
  },
  {
    id: "huggingface",
    name: "Hugging Face",
    group: "cloud",
    models: ["deepseek-ai/DeepSeek-V3.1", "deepseek-ai/DeepSeek-R1"],
    keyUrl: "https://huggingface.co/settings/tokens",
  },
  {
    id: "longcat",
    name: "LongCat (Meituan)",
    group: "cloud",
    plugin: "longcat",
    models: ["LongCat-2.0"],
    keyUrl: "https://longcat.chat/platform/api_keys",
  },
  { id: "meta", name: "Meta", group: "cloud", plugin: "meta", models: ["muse-spark-1.3"] },
  { id: "minimax", name: "MiniMax", group: "cloud", models: ["MiniMax-M3"] },
  {
    id: "moonshot",
    name: "Moonshot AI (Kimi)",
    group: "cloud",
    plugin: "moonshot",
    models: ["kimi-k3"],
    keyUrl: "https://platform.moonshot.ai/console/api-keys",
  },
  {
    id: "novita",
    name: "Novita AI",
    group: "cloud",
    plugin: "novita",
    models: ["deepseek/deepseek-v4-pro"],
    keyUrl: "https://novita.ai/settings/key-management",
  },
  {
    id: "nvidia",
    name: "NVIDIA",
    group: "cloud",
    models: ["nvidia/nemotron-3-super-120b-a12b", "deepseek-ai/deepseek-v4-pro"],
    keyUrl: "https://build.nvidia.com/settings/api-keys",
  },
  {
    id: "ollama-cloud",
    name: "Ollama Cloud",
    group: "cloud",
    models: ["kimi-k2.6", "glm-5.2"],
    keyUrl: "https://ollama.com/settings/keys",
  },
  {
    id: "opencode-go",
    name: "OpenCode Go",
    group: "cloud",
    models: ["kimi-k3"],
    keyUrl: "https://opencode.ai/auth",
  },
  {
    id: "opencode",
    name: "OpenCode Zen",
    group: "cloud",
    plugin: "opencode",
    models: ["claude-opus-5", "kimi-k3"],
    keyUrl: "https://opencode.ai/auth",
  },
  {
    id: "together",
    name: "Together AI",
    group: "cloud",
    models: ["moonshotai/Kimi-K2.6", "meta-llama/Llama-3.3-70B-Instruct-Turbo"],
    keyUrl: "https://api.together.ai/settings/api-keys",
  },
  {
    id: "venice",
    name: "Venice AI",
    group: "cloud",
    plugin: "venice",
    models: ["zai-org-glm-4.7", "llama-3.3-70b"],
    keyUrl: "https://venice.ai/settings/api",
  },
  {
    id: "vercel-ai-gateway",
    name: "Vercel AI Gateway",
    group: "cloud",
    plugin: "vercel-ai-gateway",
    models: ["openai/gpt-6-astra", "anthropic/claude-opus-4.6"],
  },
  { id: "volcengine", name: "Volcengine (Doubao)", group: "cloud", plugin: "volcengine", models: ["ark-code-latest"] },
  { id: "xiaomi", name: "Xiaomi (MiMo)", group: "cloud", plugin: "xiaomi", models: ["mimo-v2.6-pro"] },
  {
    id: "zai",
    name: "Z.ai (GLM)",
    group: "cloud",
    plugin: "zai",
    models: ["glm-5.2", "glm-5.3"],
    keyUrl: "https://z.ai/manage-apikey/apikey-list",
  },

  {
    id: "ollama",
    name: "Ollama",
    group: "local",
    models: [],
    // The native API: on Ollama's OpenAI-compatible one (/v1) tool calls are unreliable.
    server: { api: "ollama", baseUrl: "http://127.0.0.1:11434", contextTokens: LOCAL_CONTEXT_TOKENS },
  },
  {
    id: "lmstudio",
    name: "LM Studio",
    group: "local",
    models: [],
    server: { api: "openai-completions", baseUrl: "http://127.0.0.1:1234/v1", contextTokens: LOCAL_CONTEXT_TOKENS },
  },
  {
    id: "vllm",
    name: "vLLM",
    group: "local",
    models: [],
    server: { api: "openai-completions", baseUrl: "http://127.0.0.1:8000/v1", contextTokens: LOCAL_CONTEXT_TOKENS },
  },
  {
    id: "sglang",
    name: "SGLang",
    group: "local",
    models: [],
    server: { api: "openai-completions", baseUrl: "http://127.0.0.1:30000/v1", contextTokens: LOCAL_CONTEXT_TOKENS },
  },
  {
    // Anything else that speaks OpenAI's API: llama.cpp, LocalAI, Jan, a company gateway…
    // The page calls it by its address; the name is for messages about a run.
    id: "taskpanel-custom",
    name: "API",
    group: "custom",
    models: [],
    server: { api: "openai-completions", baseUrl: "" },
  },
];

const BY_ID = new Map(AGENT_PROVIDERS.map((provider) => [provider.id, provider]));

export function agentProvider(id: string | null | undefined): AgentProvider | null {
  return (id && BY_ID.get(id)) || null;
}

/** The name people know a provider by; its id when the catalog no longer has it. */
export function providerName(id: string): string {
  return BY_ID.get(id)?.name ?? id;
}

/** Whether a key is what gets people in; servers of their own usually need none. */
export function needsKey(provider: AgentProvider): boolean {
  return !provider.server;
}

/**
 * The address a server is reached at, from what the admin typed: without a trailing
 * slash, and with the part of the path its API needs. Null when it isn't an http(s)
 * address, or carries a password or a query.
 */
export function serverAddress(provider: AgentProvider, typed: string): string | null {
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(typed.trim()) ? typed.trim() : `http://${typed.trim()}`);
  } catch {
    return null;
  }
  if (!/^https?:$/.test(url.protocol) || !url.hostname) return null;
  if (url.username || url.password || url.search || url.hash) return null;
  const path = url.pathname.replace(/\/+$/, "");
  if (provider.server?.api === "ollama") return `${url.origin}${path.replace(/\/v1$/, "")}`;
  return `${url.origin}${path || "/v1"}`;
}

/** Where a server of the admin's own usually is. In the container, 127.0.0.1 would be the container itself. */
export function usualAddress(provider: AgentProvider, container: boolean): string {
  const baseUrl = provider.server?.baseUrl ?? "";
  return container ? baseUrl.replace("127.0.0.1", "host.docker.internal") : baseUrl;
}
