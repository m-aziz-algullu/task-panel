"use client";

import { ExternalLink, LoaderCircle } from "lucide-react";
import { useState } from "react";
import { useI18n } from "@/i18n/client";
import { refModel } from "@/lib/agent/connection-shape";
import type { AgentStatus } from "@/lib/agent/status";
import { MethodCard } from "./agent-method-card";
import { CopyButton } from "./copy-button";
import { callAgent, useAgentSetup } from "./use-agent-setup";

const TERMS_URL = "https://code.claude.com/docs/en/legal-and-compliance";

function Command({ value }: { value: string }) {
  return (
    <div className="flex items-start gap-2 rounded-md border border-border bg-surface-2 px-3 py-2">
      <code className="min-w-0 flex-1 font-mono text-xs break-all whitespace-pre-wrap">{value}</code>
      <CopyButton value={value} />
    </div>
  );
}

function Step({ index, text, children }: { index: number; text: string; children?: React.ReactNode }) {
  return (
    <li className="flex gap-3">
      <span className="mt-0.5 inline-flex size-6 shrink-0 items-center justify-center rounded-full bg-surface-2 text-xs font-semibold">
        {index}
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <span className="text-sm">{text}</span>
        {children}
      </div>
    </li>
  );
}

function SignInSteps({ container }: { container: boolean }) {
  const { t } = useI18n();
  if (!container) {
    return (
      <ol className="flex flex-col gap-4">
        <Step index={1} text={t("agentPage.stepLocalCli")}>
          <Command value="claude auth login" />
        </Step>
        <Step index={2} text={t("agentPage.stepCheck")} />
      </ol>
    );
  }
  return (
    <ol className="flex flex-col gap-4">
      <Step index={1} text={t("agentPage.stepShell")}>
        <Command value="docker exec -it -u node <container> /srv/docker/agent-shell.sh" />
        <span className="text-xs text-muted">{t("agentPage.stepShellHint")}</span>
        <Command value="runuser -u node -- /srv/docker/agent-shell.sh" />
      </Step>
      <Step index={2} text={t("agentPage.stepInstall")}>
        <Command value="curl -fsSL https://claude.ai/install.sh | bash" />
      </Step>
      <Step index={3} text={t("agentPage.stepLogin")}>
        <Command value="claude auth login" />
      </Step>
      <Step index={4} text={t("agentPage.stepCheck")} />
    </ol>
  );
}

/** The admin's own Claude account, through Claude Code. */
export function MembershipCard({ status, container }: { status: AgentStatus; container: boolean }) {
  const { t } = useI18n();
  const setup = useAgentSetup("subscription");
  const saved = status.connection.subscription.model;
  // Null while nothing else than the saved model is picked.
  const [picked, setPicked] = useState<string | null>(null);
  const model = picked ?? saved;
  const state = status.states.subscription;
  const signedIn = state.state === "ready" || (state.state === "failing" && state.problem !== "setup" && state.problem !== "auth");
  const models = status.claudeModels.map((option) => ({ id: refModel(option.ref), name: option.name }));
  if (!models.some((option) => option.id === model)) models.unshift({ id: model, name: model });

  return (
    <MethodCard method="subscription" status={status} setup={setup} hint={t("agentPage.subscriptionHint")}>
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          void setup.run(
            "save",
            () => callAgent("", { method: "subscription", model }),
            () => setPicked(null),
          );
        }}
      >
        <label className="flex min-w-0 flex-1 basis-48 flex-col gap-1 text-xs text-muted">
          {t("agentPage.model")}
          <select className="input text-sm" value={model} onChange={(event) => {
              setPicked(event.target.value);
              setup.clear();
            }}>
            {models.map((option) => (
              <option key={option.id} value={option.id}>
                {option.name}
              </option>
            ))}
          </select>
        </label>
        {model !== saved && (
          <button type="submit" className="btn btn-primary" disabled={setup.running != null}>
            {setup.running === "save" && <LoaderCircle className="size-4 animate-spin" />}
            {t(setup.running === "save" ? "agentPage.saving" : "agentPage.save")}
          </button>
        )}
      </form>

      <details className="group" open={!signedIn}>
        <summary className="cursor-pointer text-sm font-semibold">{t("agentPage.howTo")}</summary>
        <div className="mt-3 flex flex-col gap-3">
          <p className="text-xs text-muted">{t("agentPage.howToIntro")}</p>
          <SignInSteps container={container} />
          <a
            href={TERMS_URL}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 self-start text-xs text-muted underline-offset-2 hover:text-fg hover:underline"
          >
            {t("agentPage.terms")} <ExternalLink className="size-3" />
          </a>
        </div>
      </details>
    </MethodCard>
  );
}
