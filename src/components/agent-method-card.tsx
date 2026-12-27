"use client";

import { ArrowRightLeft, Check, CircleCheck, CirclePause, FlaskConical, LoaderCircle } from "lucide-react";
import { useEffect, useRef } from "react";
import { useI18n } from "@/i18n/client";
import type { MessageKey } from "@/i18n/translate";
import { needsTest, type AgentMethod } from "@/lib/agent/connection-shape";
import type { AgentStatus } from "@/lib/agent/status";
import { Ago, Fill, METHOD_LABEL, MethodIcon, ProblemNote, StateBadge, connectionName } from "./agent-connection";
import type { AgentSetup, SetupAction } from "./use-agent-setup";

/**
 * What a failed action still has to say. A test's finding is saved, so the method's
 * state shows it (and goes on showing the latest); so is what came of saving the
 * membership, whose choice of model stays unless the model was the problem.
 */
function leftToSay(method: AgentMethod, done: AgentSetup["done"]) {
  if (!done || done.result.ok) return null;
  const { action, result } = done;
  const { problem, detail } = result;
  const shown = action === "test" || (action === "save" && method === "subscription" && problem !== "model");
  if (shown && problem !== "gateway" && problem !== "request") return null;
  const lead = result.replaced ? "agentPage.keyReplaced" : LEAD[action];
  return { problem, detail, lead };
}

const LEAD: Partial<Record<SetupAction, MessageKey>> = {
  save: "agentPage.notSaved",
  switch: "agentPage.notSwitched",
};

/** What both methods show the same way: whether they are active and working, testing and switching. */
export function MethodCard({
  method,
  status,
  setup,
  hint,
  children,
}: {
  method: AgentMethod;
  status: AgentStatus;
  setup: AgentSetup;
  hint: string;
  children: React.ReactNode;
}) {
  const { t } = useI18n();
  const { connection, gateway } = status;
  const { running, done, test, activate } = setup;
  const state = status.states[method];
  const active = connection.method === method;
  const name = connectionName(connection, method);
  const ready = gateway.state === "ready";

  // Nothing in OpenClaw's settings tells a dead sign-in or an empty account from a good
  // one, so the active method is tried when the page opens and nothing has shown lately
  // that it works.
  const tried = useRef(false);
  useEffect(() => {
    if (tried.current || !active || !ready || !needsTest(state, Date.now())) return;
    tried.current = true;
    void test();
  }, [active, ready, state, test]);

  const failed = leftToSay(method, done);

  return (
    <section
      aria-label={t(METHOD_LABEL[method])}
      data-active={active}
      className={`flex min-w-0 flex-col gap-4 overflow-hidden rounded-lg border px-4 pb-4 ${active ? "border-agent bg-surface ring-2 ring-agent/30" : "border-dashed border-border"}`}
    >
      <p
        className={`-mx-4 flex flex-wrap items-center gap-x-2 px-4 py-2 text-sm ${active ? "bg-agent text-white dark:text-gray-950" : "bg-surface-2 text-muted"}`}
      >
        {active ? <CircleCheck className="size-4 shrink-0" /> : <CirclePause className="size-4 shrink-0" />}
        <span className="font-semibold">{t(active ? "agentPage.active" : "agentPage.inactive")}</span>
        <span>{t(active ? "agentPage.activeHint" : "agentPage.inactiveHint")}</span>
      </p>
      <div className="flex flex-col gap-1">
        <div className="flex flex-wrap items-center gap-2">
          <MethodIcon method={method} className={`size-4 ${active ? "text-agent" : "text-muted"}`} />
          <h2 className="text-base font-semibold">{t(METHOD_LABEL[method])}</h2>
        </div>
        <p className="text-xs text-muted">{hint}</p>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="flex min-w-0 flex-1 basis-40 flex-col gap-1">
          {name && <span className="text-sm font-medium break-words">{name}</span>}
          <span className="flex flex-wrap items-center gap-2 text-xs text-muted">
            <StateBadge method={method} state={state} active={active} />
            {state.state === "ready" && (
              <span>
                <Fill text={t("agentPage.stateReadyAt")} slot="when">
                  <Ago at={state.at} />
                </Fill>
              </span>
            )}
          </span>
        </div>
        {state.state !== "missing" && (
          <button type="button" className="btn btn-outline" disabled={running != null || !ready} onClick={() => void test()}>
            {running === "test" ? <LoaderCircle className="size-4 animate-spin" /> : <FlaskConical className="size-4" />}
            {t(running === "test" ? "agentPage.testing" : "agentPage.test")}
          </button>
        )}
        {!active && state.state !== "missing" && (
          <button type="button" className="btn btn-primary" disabled={running != null || !ready} onClick={() => void activate()}>
            {running === "switch" ? <LoaderCircle className="size-4 animate-spin" /> : <ArrowRightLeft className="size-4" />}
            {t(running === "switch" ? "agentPage.switching" : "agentPage.switchTo")}
          </button>
        )}
      </div>

      {failed ? (
        <ProblemNote
          method={method}
          problem={failed.problem}
          detail={failed.detail}
          lead={failed.lead && t(failed.lead)}
        />
      ) : (
        state.state === "failing" &&
        running == null && (
          <ProblemNote method={method} problem={state.problem} detail={state.error}>
            <Fill text={t(state.source === "run" ? "agentPage.seenByRun" : "agentPage.seenByCheck")} slot="when">
              <Ago at={state.at} />
            </Fill>
          </ProblemNote>
        )
      )}
      {done?.action === "save" && done.result.ok && (
        <p role="status" className="flex items-center gap-2 text-sm text-green-700 dark:text-green-400">
          <Check className="size-4 shrink-0" /> {t("agentPage.saved")}
        </p>
      )}

      {children}
    </section>
  );
}
