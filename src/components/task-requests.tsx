"use client";

import { Bot, Check, Hand, Undo2, X } from "lucide-react";
import { useState, useTransition } from "react";
import { decideTaskRequest, requestTask, withdrawTaskRequest } from "@/app/actions";
import { useI18n } from "@/i18n/client";
import type { MessageKey } from "@/i18n/translate";
import { canRequest } from "@/lib/permissions";
import type { PendingRequest, RequestKind, Task } from "@/lib/types";
import { PersonAvatar } from "./person-avatar";
import { useTeam } from "./team-context";

export function RequestKindIcon({ kind, className = "size-4" }: { kind: RequestKind; className?: string }) {
  return kind === "claim" ? <Hand className={className} aria-hidden /> : <Bot className={className} aria-hidden />;
}

function ErrorText({ error }: { error: MessageKey | null }) {
  const { t } = useI18n();
  return error && <p className="text-xs text-red-600 dark:text-red-400">{t(error)}</p>;
}

/** An admin's answer to one waiting request. */
export function DecisionButtons({ requestId }: { requestId: number }) {
  const { t } = useI18n();
  const [error, setError] = useState<MessageKey | null>(null);
  const [pending, startTransition] = useTransition();

  const decide = (approve: boolean) =>
    startTransition(async () => {
      const result = await decideTaskRequest(requestId, approve);
      setError(result.ok ? null : result.error);
    });

  return (
    <div className="flex flex-col items-end gap-1">
      <div className="flex gap-1.5">
        <button type="button" className="btn btn-primary px-2.5 py-1 text-xs" disabled={pending} onClick={() => decide(true)}>
          <Check className="size-3.5" /> {t("requests.approve")}
        </button>
        <button type="button" className="btn btn-outline px-2.5 py-1 text-xs" disabled={pending} onClick={() => decide(false)}>
          <X className="size-3.5" /> {t("requests.reject")}
        </button>
      </div>
      <ErrorText error={error} />
    </div>
  );
}

/** Takes one's own waiting request back. */
export function WithdrawButton({ requestId }: { requestId: number }) {
  const { t } = useI18n();
  const [error, setError] = useState<MessageKey | null>(null);
  const [pending, startTransition] = useTransition();

  return (
    <div className="flex flex-col items-end gap-1">
      <button
        type="button"
        className="btn btn-ghost px-2.5 py-1 text-xs text-muted"
        disabled={pending}
        onClick={() =>
          startTransition(async () => {
            const result = await withdrawTaskRequest(requestId);
            setError(result.ok ? null : result.error);
          })
        }
      >
        <Undo2 className="size-3.5" /> {t("requests.withdraw")}
      </button>
      <ErrorText error={error} />
    </div>
  );
}

/** In the admin's task dialog: who asks for this task, with the answer one click away. */
export function TaskRequestDecisions({ requests }: { requests: PendingRequest[] }) {
  const { t } = useI18n();
  const { personById } = useTeam();
  if (requests.length === 0) return null;
  return (
    <ul className="flex flex-col divide-y divide-amber-500/30 rounded-lg border border-amber-500/50 bg-amber-500/10">
      {requests.map((request) => {
        const name = personById.get(request.userId)?.name ?? "";
        return (
          <li key={request.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2 text-sm">
            <span className="flex min-w-0 flex-1 basis-52 items-center gap-2">
              <PersonAvatar id={request.userId} name={name} />
              <span className="min-w-0">
                {t(request.kind === "claim" ? "requests.wantsTask" : "requests.wantsAgent", { name })}
              </span>
            </span>
            <DecisionButtons requestId={request.id} />
          </li>
        );
      })}
    </ul>
  );
}

const ASK: Record<RequestKind, { button: MessageKey; hint: MessageKey; waiting: MessageKey }> = {
  claim: { button: "requests.askTask", hint: "requests.askTaskHint", waiting: "requests.waitingTask" },
  agent: { button: "requests.askAgent", hint: "requests.askAgentHint", waiting: "requests.waitingAgent" },
};

/** In an employee's task dialog: ask for the task, or for the agent to do it, and see what still waits. */
export function TaskRequestPanel({ task, agent }: { task: Task; agent: boolean }) {
  const { t } = useI18n();
  const { user } = useTeam();
  const [error, setError] = useState<MessageKey | null>(null);
  const [pending, startTransition] = useTransition();

  const waiting = new Map(task.requests.map((request) => [request.kind, request]));
  const kinds = (["claim", "agent"] as const).filter(
    (kind) => waiting.has(kind) || (canRequest(user, task, kind) && (kind === "claim" || agent)),
  );
  if (kinds.length === 0) return null;

  const ask = (kind: RequestKind) =>
    startTransition(async () => {
      const result = await requestTask(task.id, kind);
      setError(result.ok ? null : result.error);
    });

  return (
    <section className="flex flex-col gap-2 rounded-lg border border-border p-3" aria-label={t("requests.title")}>
      {kinds.map((kind) => {
        const request = waiting.get(kind);
        return (
          <div key={kind} className="flex flex-wrap items-center gap-x-3 gap-y-2">
            {request ? (
              <>
                <p className="flex min-w-0 flex-1 basis-52 items-center gap-2 text-sm text-amber-700 dark:text-amber-400">
                  <RequestKindIcon kind={kind} className="size-4 shrink-0" /> {t(ASK[kind].waiting)}
                </p>
                <WithdrawButton requestId={request.id} />
              </>
            ) : (
              <>
                <p className="min-w-0 flex-1 basis-52 text-xs text-muted">{t(ASK[kind].hint)}</p>
                <button
                  type="button"
                  className={`btn ${kind === "claim" ? "btn-primary" : "btn-outline"}`}
                  disabled={pending}
                  onClick={() => ask(kind)}
                >
                  <RequestKindIcon kind={kind} /> {t(ASK[kind].button)}
                </button>
              </>
            )}
          </div>
        );
      })}
      <ErrorText error={error} />
    </section>
  );
}
