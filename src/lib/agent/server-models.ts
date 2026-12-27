import "server-only";

import type { ConnectionProblem } from "./connection-shape";
import type { AgentProvider } from "./providers";
import { errorText } from "./reply";

const TIMEOUT_MS = 8_000;
const MAX_MODELS = 500;

type Listed = { data?: { id?: unknown }[]; models?: { name?: unknown }[] };

/**
 * The models a server of the admin's own offers, asked directly: OpenClaw needs to be
 * told which one to use before it can talk to the server at all. Only the names are
 * read from the answer.
 */
export async function serverModels(
  provider: AgentProvider,
  baseUrl: string,
  apiKey: string,
): Promise<{ ok: true; models: string[] } | { ok: false; problem: ConnectionProblem; detail: string }> {
  const ollama = provider.server?.api === "ollama";
  const url = `${baseUrl}${ollama ? "/api/tags" : "/models"}`;
  try {
    const response = await fetch(url, {
      headers: { accept: "application/json", ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}) },
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (response.status === 401 || response.status === 403) {
      return { ok: false, problem: "auth", detail: `${url}: ${response.status}` };
    }
    // Reached, but it doesn't list its models: the name has to be typed.
    if (!response.ok) return { ok: true, models: [] };
    const list = (await response.json().catch(() => ({}))) as Listed;
    const names = ollama ? (list.models ?? []).map((model) => model.name) : (list.data ?? []).map((model) => model.id);
    return { ok: true, models: names.filter((name): name is string => typeof name === "string").slice(0, MAX_MODELS) };
  } catch (error) {
    const cause = error instanceof Error && error.cause ? errorText(error.cause) : errorText(error);
    return { ok: false, problem: "unreachable", detail: `${url}: ${cause}` };
  }
}
