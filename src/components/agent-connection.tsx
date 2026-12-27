"use client";

// How the agent's two methods are named and shown, on the agent page and in the run panel.

import { CircleAlert, KeyRound, Sparkles } from "lucide-react";
import { useSyncExternalStore } from "react";
import { useI18n } from "@/i18n/client";
import type { MessageKey } from "@/i18n/translate";
import {
  claudeName,
  refModel,
  turnTarget,
  type AgentConnection,
  type AgentMethod,
  type ConnectProblem,
  type ConnectionProblem,
  type ConnectionState,
} from "@/lib/agent/connection-shape";
import { agentProvider, providerName } from "@/lib/agent/providers";

/** Everything a change to the connection can fail with; `request` is one that never got an answer. */
export type Problem = ConnectProblem | "request";

export const METHOD_LABEL: Record<AgentMethod, MessageKey> = {
  subscription: "agentPage.methodSubscription",
  api_key: "agentPage.methodApiKey",
};

const PROBLEM_LABEL: Record<ConnectionProblem, MessageKey> = {
  setup: "agentPage.stateSetup",
  auth: "agentPage.stateKeyAuth",
  credit: "agentPage.stateCredit",
  limit: "agentPage.stateLimit",
  model: "agentPage.stateModel",
  unreachable: "agentPage.stateUnreachable",
  other: "agentPage.stateOther",
};

const PROBLEM_TEXT: Record<Problem, MessageKey> = {
  setup: "agentPage.problemOther",
  auth: "agentPage.problemKeyAuth",
  credit: "agentPage.problemKeyCredit",
  limit: "agentPage.problemKeyLimit",
  model: "agentPage.problemKeyModel",
  unreachable: "agentPage.problemKeyUnreachable",
  other: "agentPage.problemOther",
  gateway: "agentPage.problemGateway",
  address: "agentPage.problemAddress",
  request: "agentPage.problemRequest",
};

/** Where the membership has its own words for a problem. */
const CLAUDE_TEXT: Partial<Record<Problem, MessageKey>> = {
  setup: "agentPage.problemClaudeSetup",
  auth: "agentPage.problemClaudeAuth",
  limit: "agentPage.problemClaudeLimit",
};

export function stateLabel(method: AgentMethod, state: ConnectionState): MessageKey {
  switch (state.state) {
    case "missing":
      return "agentPage.stateMissing";
    case "untested":
      return "agentPage.stateUntested";
    case "ready":
      return "agentPage.stateReady";
    case "failing":
      return method === "subscription" && state.problem === "auth" ? "agentPage.stateClaudeAuth" : PROBLEM_LABEL[state.problem];
  }
}

const STATE_CLASS: Record<ConnectionState["state"], string> = {
  missing: "bg-surface-2 text-muted",
  untested: "bg-amber-500/15 text-amber-700 dark:text-amber-400",
  ready: "bg-green-500/15 text-green-700 dark:text-green-400",
  failing: "bg-red-500/15 text-red-700 dark:text-red-400",
};

/** A method that would work but isn't the active one is "ready to switch", so that only the active one says "working". */
export function StateBadge({ method, state, active = true }: { method: AgentMethod; state: ConnectionState; active?: boolean }) {
  const { t } = useI18n();
  const standby = !active && state.state === "ready";
  return (
    <span
      className={`rounded-full px-2 py-0.5 text-xs font-semibold ${standby ? "bg-surface-2 text-fg" : STATE_CLASS[state.state]}`}
    >
      {t(standby ? "agentPage.stateStandby" : stateLabel(method, state))}
    </span>
  );
}

export function MethodIcon({ method, className }: { method: AgentMethod; className?: string }) {
  const Icon = method === "subscription" ? Sparkles : KeyRound;
  return <Icon className={className} aria-hidden />;
}

/** "DeepSeek · deepseek-v4-pro", or the Claude model for the membership; null while nothing is set up. */
export function connectionName(connection: AgentConnection, method: AgentMethod): string | null {
  const target = turnTarget(connection, method);
  if (!target) return null;
  const model = refModel(target.model);
  if (method === "subscription") return claudeName(model);
  const custom = agentProvider(target.provider)?.group === "custom" && connection.apiKey?.baseUrl;
  return `${custom ? new URL(custom).host : providerName(target.provider)} · ${model}`;
}

/** What went wrong and what to do about it, with the original words underneath. */
export function ProblemNote({
  method,
  problem,
  detail,
  lead,
  children,
}: {
  method: AgentMethod;
  problem: Problem;
  detail?: string | null;
  /** Said first, before the problem. */
  lead?: string;
  children?: React.ReactNode;
}) {
  const { t } = useI18n();
  const text = (method === "subscription" && CLAUDE_TEXT[problem]) || PROBLEM_TEXT[problem];
  return (
    <div
      role="alert"
      className="flex items-start gap-2 rounded-lg border border-red-500/40 bg-red-500/10 p-3 text-sm text-red-800 dark:text-red-300"
    >
      <CircleAlert className="mt-0.5 size-4 shrink-0" />
      <div className="flex min-w-0 flex-col gap-1">
        <span>
          {lead && <strong className="font-semibold">{lead} </strong>}
          {t(text)}
        </span>
        {children && <span className="text-xs">{children}</span>}
        {/* What OpenClaw says about a missing Claude Code sends people to a list this page doesn't have. */}
        {detail && problem !== "setup" && <code className="font-mono text-xs break-words opacity-80">{detail}</code>}
      </div>
    </div>
  );
}

const RELATIVE_STEPS: [Intl.RelativeTimeFormatUnit, number][] = [
  ["day", 86_400_000],
  ["hour", 3_600_000],
  ["minute", 60_000],
];

const noSubscribe = () => () => {};
/** The current minute in the browser; null while rendering on the server. */
const currentMinute = () => Math.floor(Date.now() / 60_000) * 60_000;

/** "3 hours ago", worked out in the browser (the server only knows the date). */
export function Ago({ at }: { at: string }) {
  const { intlLocale } = useI18n();
  const now = useSyncExternalStore(noSubscribe, currentMinute, () => null);
  if (now == null) return <time dateTime={at}>{at.slice(0, 10)}</time>;
  // `now` is the start of the minute, which something that just happened comes after.
  const diff = Math.min(0, new Date(at).getTime() - now);
  const format = new Intl.RelativeTimeFormat(intlLocale, { numeric: "auto" });
  const [unit, ms] = RELATIVE_STEPS.find(([, size]) => Math.abs(diff) >= size) ?? ["minute", 60_000];
  return (
    <time dateTime={at} title={new Date(at).toLocaleString(intlLocale)}>
      {format.format(Math.round(diff / ms), unit)}
    </time>
  );
}

/** A message with an element in place of one of its {placeholders}. */
export function Fill({ text, slot, children }: { text: string; slot: string; children: React.ReactNode }) {
  const [before, after = ""] = text.split(`{${slot}}`);
  return (
    <>
      {before}
      {children}
      {after}
    </>
  );
}
