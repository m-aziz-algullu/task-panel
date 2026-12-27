"use client";

import { Bot, CircleAlert, ExternalLink } from "lucide-react";
import Link from "next/link";
import { useI18n } from "@/i18n/client";
import type { AgentStatus } from "@/lib/agent/status";
import { ApiKeyCard } from "./agent-api-key";
import { Fill, METHOD_LABEL, MethodIcon, StateBadge, connectionName } from "./agent-connection";
import { MembershipCard } from "./agent-membership";

const GATEWAY_LABEL = {
  ready: "agentPage.gatewayReady",
  connecting: "agentPage.gatewayConnecting",
  error: "agentPage.gatewayError",
  disabled: "agentPage.gatewayError",
} as const;

/** Which method the agent works with and what it is doing. Kept current by <LiveSync>. */
function ActiveNow({ status }: { status: AgentStatus }) {
  const { t, locale } = useI18n();
  const { gateway, connection, states, activity } = status;
  const { method } = connection;
  const state = states[method];
  const waiting = gateway.state !== "ready";
  const stuck = state.state === "failing";
  const working = activity.running.length > 0;
  const missing = !waiting && !working && state.state === "missing";

  return (
    <section
      aria-label={t("agentPage.activeNow")}
      className="flex flex-col gap-4 rounded-lg border border-agent/40 bg-agent/5 p-4"
    >
      <div className="flex flex-wrap items-center gap-3">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-agent/15 text-agent">
          <MethodIcon method={method} className="size-5" />
        </span>
        <div className="flex min-w-0 flex-1 basis-56 flex-col">
          <span className="text-xs text-muted">{t("agentPage.activeNow")}</span>
          <span className="flex flex-wrap items-center gap-2 text-base font-semibold">
            {t(METHOD_LABEL[method])}
            <StateBadge method={method} state={state} />
          </span>
          <span className="text-sm break-words text-muted">{connectionName(connection, method)}</span>
        </div>
        <a href="/api/agent/control-ui" target="_blank" rel="noopener" className="btn btn-outline">
          <ExternalLink className="size-4" /> {t("agentPage.controlUi")}
        </a>
      </div>

      <div className="flex flex-col gap-1 border-t border-agent/20 pt-3 text-sm" aria-live="polite">
        {activity.running.map((run) => (
          <p key={run.taskId} className="flex items-baseline gap-2">
            <span className="size-2 shrink-0 animate-pulse rounded-full bg-agent" aria-hidden />
            <span className="min-w-0 break-words">
              <Fill text={t("agentPage.activityWorking")} slot="task">
                <Link href={`/${locale}?task=${run.taskId}`} className="font-medium underline underline-offset-2">
                  #{run.taskId} {run.title}
                </Link>
              </Fill>
            </span>
          </p>
        ))}
        {missing && (
          <p className="mb-1 flex items-start gap-2 rounded-lg border border-amber-500/60 bg-amber-500/15 p-3 text-base font-semibold text-amber-900 dark:text-amber-200">
            <CircleAlert className="mt-0.5 size-5 shrink-0" aria-hidden />
            {t("agentPage.activityMissing")}
          </p>
        )}
        {!working && !missing && (
          <p className="flex items-baseline gap-2">
            <span
              className={`size-2 shrink-0 rounded-full ${waiting ? "bg-amber-500" : stuck ? "bg-red-500" : "bg-green-500"}`}
              aria-hidden
            />
            {t(waiting ? "agentPage.activityWaiting" : stuck ? "agentPage.activityBlocked" : "agentPage.activityIdle")}
          </p>
        )}
        {activity.queued > 0 && (
          <p className="pl-4 text-muted">{t("agentPage.activityQueued", { count: activity.queued })}</p>
        )}
        <p className="pl-4 text-xs text-muted">
          {t(GATEWAY_LABEL[gateway.state])}
          {gateway.version && ` · ${t("agentPage.version", { version: gateway.version })}`}
          {gateway.state === "error" && gateway.error && ` · ${gateway.error}`}
        </p>
      </div>
    </section>
  );
}

export function AgentPage({
  status,
  container,
  ephemeral,
}: {
  status: AgentStatus;
  /** Running in the Docker image (else `npm run dev` next to `npm run agent:dev`). */
  container: boolean;
  ephemeral: boolean;
}) {
  const { t } = useI18n();
  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-6 px-4 py-6">
      <div>
        <h1 className="flex items-center gap-2 text-lg font-semibold">
          <Bot className="size-5 text-accent" /> {t("agentPage.title")}
        </h1>
        <p className="text-sm text-muted">{t("agentPage.subtitle")}</p>
      </div>

      {status.gateway.state === "disabled" ? (
        <p className="rounded-lg border border-border p-4 text-sm text-muted">{t("agentPage.disabled")}</p>
      ) : (
        <>
          <ActiveNow status={status} />
          {ephemeral && (
            <p className="flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-amber-800 dark:text-amber-300">
              <CircleAlert className="mt-0.5 size-4 shrink-0" /> {t("agentPage.ephemeral")}
            </p>
          )}
          <div className="grid items-start gap-6 lg:grid-cols-2">
            <ApiKeyCard status={status} container={container} />
            <MembershipCard status={status} container={container} />
          </div>
          <p className="text-xs text-muted">{t("agentPage.controlUiHint")}</p>
        </>
      )}
    </div>
  );
}
