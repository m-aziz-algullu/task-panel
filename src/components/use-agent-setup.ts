"use client";

import { useRouter } from "next/navigation";
import { useCallback, useState, useTransition } from "react";
import type { AgentMethod } from "@/lib/agent/connection-shape";
import type { Problem } from "./agent-connection";

export type SetupResult<T = object> =
  | ({ ok: true } & T)
  | { ok: false; problem: Problem; detail: string | null; replaced?: true };

/** Calls one of the routes under /api/agent/connection; a request that fails altogether is a problem like any other. */
export async function callAgent<T = object>(
  path: string,
  body: unknown,
  method: "POST" | "DELETE" = "POST",
): Promise<SetupResult<T>> {
  try {
    const response = await fetch(`/api/agent/connection${path}`, {
      method,
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      cache: "no-store",
    });
    if (!response.ok) return { ok: false, problem: "request", detail: null };
    return (await response.json()) as SetupResult<T>;
  } catch {
    return { ok: false, problem: "request", detail: null };
  }
}

export type SetupAction = "save" | "test" | "switch" | "remove";

/**
 * One change to a method at a time, with its outcome. What a test found and what is
 * saved both come from the server, so an action isn't over until the page has them.
 */
export function useAgentSetup(method: AgentMethod) {
  const router = useRouter();
  const [refreshing, startTransition] = useTransition();
  const [last, setLast] = useState<{ action: SetupAction; result: SetupResult | null } | null>(null);

  const run = useCallback(
    async (action: SetupAction, call: () => Promise<SetupResult>, onSuccess?: () => void) => {
      setLast({ action, result: null });
      const result = await call();
      setLast({ action, result });
      startTransition(() => {
        if (result.ok) onSuccess?.();
        router.refresh();
      });
    },
    [router],
  );

  const test = useCallback(() => run("test", () => callAgent("/check", { method })), [run, method]);
  const activate = useCallback(() => run("switch", () => callAgent("/activate", { method })), [run, method]);

  /** Takes the outcome away once it's no longer about what is in the form. */
  const clear = useCallback(() => setLast(null), []);

  const busy = last != null && (last.result == null || refreshing);
  return {
    /** The action under way. */
    running: busy ? last.action : null,
    /** The latest one that is over, and what came of it. */
    done: !busy && last?.result ? { action: last.action, result: last.result } : null,
    run,
    test,
    activate,
    clear,
  };
}

export type AgentSetup = ReturnType<typeof useAgentSetup>;
