"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { ACTIVE_RUN_STATUSES, type AgentRun, type TaskComment } from "@/lib/types";

/** While a run is queued or running, and otherwise (someone may comment while the dialog is open). */
const RUN_POLL_MS = 3_000;
const IDLE_POLL_MS = 10_000;

const isActive = (run: AgentRun | null) =>
  run != null && (ACTIVE_RUN_STATUSES as readonly string[]).includes(run.status);

/**
 * A task's comments and latest agent run, kept up to date while the dialog is
 * open. When a run ends the page refreshes too, since the agent may have moved
 * the task to another column.
 */
export function useTaskActivity(taskId: number) {
  const router = useRouter();
  const [comments, setComments] = useState<TaskComment[] | null>(null);
  const [run, setRun] = useState<AgentRun | null>(null);
  const [failed, setFailed] = useState(false);
  const wasActive = useRef(false);

  const load = useCallback(
    () =>
      fetch(`/api/tasks/${taskId}/activity`, { cache: "no-store" })
        .then((response) => (response.ok ? response.json() : Promise.reject(new Error(String(response.status)))))
        .then((data: { comments: TaskComment[]; run: AgentRun | null }) => {
          setComments(data.comments);
          setRun(data.run);
          setFailed(false);
          const active = isActive(data.run);
          if (wasActive.current && !active) router.refresh();
          wasActive.current = active;
        })
        .catch(() => setFailed(true)),
    [taskId, router],
  );

  useEffect(() => {
    void load();
  }, [load]);

  const active = isActive(run);
  useEffect(() => {
    const poll = () => {
      if (document.visibilityState === "visible") void load();
    };
    const timer = setInterval(poll, active ? RUN_POLL_MS : IDLE_POLL_MS);
    return () => clearInterval(timer);
  }, [active, load]);

  return { comments, setComments, run, failed, reload: load };
}
