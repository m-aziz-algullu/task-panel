"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef } from "react";

const POLL_MS = 5_000;

/** How many components are in the middle of something a refresh would disturb. */
let holds = 0;

/** Puts live updates off while `active`: a refresh mid-drag would reset the order being dragged. */
export function useHoldLiveSync(active: boolean) {
  useEffect(() => {
    if (!active) return;
    holds += 1;
    return () => {
      holds -= 1;
    };
  }, [active]);
}

/**
 * Loads the page again whenever something on the panel changed: a task someone
 * moved, a request, the agent starting or finishing. `version` is the state the
 * page was rendered from. Only asks while the tab is visible, and right away when
 * it is shown again.
 */
export function LiveSync({ version }: { version: string }) {
  const router = useRouter();
  const seen = useRef(version);

  useEffect(() => {
    seen.current = version;
  }, [version]);

  useEffect(() => {
    const check = async () => {
      if (document.visibilityState !== "visible" || holds > 0) return;
      const response = await fetch("/api/updates", { cache: "no-store" }).catch(() => null);
      // Signed out elsewhere, or the account was closed: the refreshed page leads to the login page.
      if (response?.status === 401) return router.refresh();
      if (!response?.ok) return;
      const latest = ((await response.json()) as { version: string }).version;
      if (latest === seen.current || holds > 0) return;
      seen.current = latest;
      router.refresh();
    };
    const timer = setInterval(() => void check(), POLL_MS);
    const onVisible = () => void check();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [router]);

  return null;
}
