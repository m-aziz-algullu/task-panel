"use client";

import { ExternalLink, LoaderCircle, RefreshCw, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { useI18n } from "@/i18n/client";
import type { MessageKey } from "@/i18n/translate";
import type { AgentConnection } from "@/lib/agent/connection-shape";
import {
  AGENT_PROVIDERS,
  agentProvider,
  needsKey,
  usualAddress,
  type AgentProvider,
  type ProviderGroup,
} from "@/lib/agent/providers";
import type { AgentStatus } from "@/lib/agent/status";
import { ProblemNote } from "./agent-connection";
import { MethodCard } from "./agent-method-card";
import { callAgent, useAgentSetup, type SetupResult } from "./use-agent-setup";

const GROUPS: [ProviderGroup, MessageKey][] = [
  ["popular", "agentPage.groupPopular"],
  ["cloud", "agentPage.groupCloud"],
  ["local", "agentPage.groupLocal"],
  ["custom", "agentPage.groupCustom"],
];

type Form = {
  provider: AgentProvider;
  baseUrl: string;
  apiKey: string;
  model: string;
  /** The model's name is being typed, not picked. */
  typed: boolean;
};

/** What a provider's form starts with: how it is set up, else what usually works. */
function formFor(provider: AgentProvider, connection: AgentConnection, container: boolean): Form {
  const saved = connection.apiKey?.provider === provider.id ? connection.apiKey : null;
  return {
    provider,
    baseUrl: saved?.baseUrl ?? usualAddress(provider, container),
    apiKey: "",
    model: saved?.model ?? provider.models[0] ?? "",
    typed: false,
  };
}

/** The live list of the provider or server it was asked for. */
type Offer = { provider: string; result: SetupResult<{ models: string[] }> };

/** A provider's API key, or a server of the admin's own. */
export function ApiKeyCard({ status, container }: { status: AgentStatus; container: boolean }) {
  const { t } = useI18n();
  const setup = useAgentSetup("api_key");
  const { connection, savedKeys, gateway } = status;
  // Null until something is changed, so the form follows what is saved.
  const [draft, setDraft] = useState<Form | null>(null);
  const form = draft ?? formFor(agentProvider(connection.apiKey?.provider) ?? AGENT_PROVIDERS[0], connection, container);
  const { provider } = form;
  const [offer, setOffer] = useState<Offer | null>(null);
  const change = (next: Partial<Form>) => {
    setDraft({ ...form, ...next });
    setup.clear();
    // A list, or the reason there is none, is about the address it was asked at.
    if (next.baseUrl != null || (offer && !offer.result.ok)) setOffer(null);
  };
  const [loading, setLoading] = useState(false);
  const live = offer?.provider === provider.id ? offer.result : null;
  const models = live?.ok && live.models.length > 0 ? live.models : provider.models;
  // A saved model stays on the list even when the provider leaves it out.
  const choices = form.model && !form.typed && !models.includes(form.model) ? [form.model, ...models] : models;
  const typing = form.typed || choices.length === 0;

  const hasKey = savedKeys.includes(provider.id);
  const inUse = connection.apiKey?.provider === provider.id;
  const savedUrl = inUse ? (connection.apiKey?.baseUrl ?? "") : "";
  const ready = gateway.state === "ready";
  const running = setup.running;

  // The account's own models, as soon as there is a key (or a server) to ask with.
  const known = ready && (provider.server ? inUse : hasKey);
  useEffect(() => {
    if (!known) return;
    let cancelled = false;
    void callAgent<{ models: string[] }>("/models", { provider: provider.id, baseUrl: savedUrl }).then((result) => {
      // Not asked for by the admin, so a list that doesn't come is no news.
      if (!cancelled && result.ok) setOffer({ provider: provider.id, result });
    });
    return () => {
      cancelled = true;
    };
  }, [known, provider.id, savedUrl]);

  const loadModels = async () => {
    setLoading(true);
    setup.clear();
    const { baseUrl, apiKey } = form;
    const result = await callAgent<{ models: string[] }>("/models", { provider: provider.id, baseUrl, apiKey });
    setOffer({ provider: provider.id, result });
    setLoading(false);
    if (!result.ok || result.models.length === 0) return;
    setDraft((current) => {
      const now = current ?? form;
      if (now.provider !== provider || now.model) return now;
      return { ...now, model: result.models[0], typed: false };
    });
  };

  const save = () => {
    if (offer && !offer.result.ok) setOffer(null);
    const { baseUrl, apiKey, model } = form;
    void setup.run(
      "save",
      () => callAgent("", { method: "api_key", provider: provider.id, model, baseUrl, apiKey }),
      () => setDraft(null),
    );
  };

  const remove = () => {
    const active = inUse && connection.method === "api_key";
    if (!confirm(t(active ? "agentPage.removeActiveConfirm" : "agentPage.removeConfirm", { provider: provider.name }))) return;
    void setup.run(
      "remove",
      () => callAgent("", { provider: provider.id }, "DELETE"),
      () => setDraft(null),
    );
  };

  const optionName = (entry: AgentProvider) => {
    const name = entry.group === "custom" ? t("agentPage.customServer") : entry.name;
    return savedKeys.includes(entry.id) ? t("agentPage.keySavedMark", { provider: name }) : name;
  };
  const keyHint = hasKey ? "agentPage.keyKept" : needsKey(provider) ? "agentPage.keyPaste" : "agentPage.keyOptional";
  const canLoad = provider.server ? form.baseUrl.trim() !== "" : hasKey || form.apiKey.trim() !== "";

  return (
    <MethodCard method="api_key" status={status} setup={setup} hint={t("agentPage.apiKeyHint")}>
      <form
        className="flex flex-col gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          save();
        }}
      >
        <label className="flex flex-col gap-1 text-xs text-muted">
          {t("agentPage.provider")}
          <select
            className="input text-sm"
            value={provider.id}
            onChange={(event) => change(formFor(agentProvider(event.target.value)!, connection, container))}
          >
            {GROUPS.map(([group, label]) => (
              <optgroup key={group} label={t(label)}>
                {AGENT_PROVIDERS.filter((entry) => entry.group === group).map((entry) => (
                  <option key={entry.id} value={entry.id}>
                    {optionName(entry)}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </label>

        {provider.server && (
          <label className="flex flex-col gap-1 text-xs text-muted">
            {t("agentPage.address")}
            <input
              className="input text-sm"
              required
              inputMode="url"
              autoCapitalize="none"
              spellCheck={false}
              placeholder="http://192.168.1.20:8080/v1"
              value={form.baseUrl}
              onChange={(event) => change({ baseUrl: event.target.value })}
            />
            {container && <span>{t("agentPage.addressHint")}</span>}
          </label>
        )}

        <div className="flex flex-col gap-1 text-xs text-muted">
          <div className="flex items-center justify-between gap-2">
            <label htmlFor="agent-api-key">{t("agentPage.methodApiKey")}</label>
            {provider.keyUrl && (
              <a
                href={provider.keyUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 underline-offset-2 hover:text-fg hover:underline"
              >
                {t("agentPage.getKey")} <ExternalLink className="size-3" />
              </a>
            )}
          </div>
          <input
            id="agent-api-key"
            type="password"
            className="input text-sm"
            required={needsKey(provider) && !hasKey}
            autoComplete="new-password"
            spellCheck={false}
            placeholder={t(keyHint)}
            value={form.apiKey}
            onChange={(event) => change({ apiKey: event.target.value })}
          />
          <span>{t("agentPage.keyPrivacy")}</span>
        </div>

        <div className="flex flex-col gap-1 text-xs text-muted">
          <label htmlFor="agent-model">{t("agentPage.model")}</label>
          <div className="flex flex-wrap items-center gap-2">
            {choices.length > 0 && (
              <select
                id="agent-model"
                className="input min-w-0 flex-1 basis-48 text-sm"
                value={typing ? "" : form.model}
                onChange={(event) => {
                  const model = event.target.value;
                  change(model ? { model, typed: false } : { model: "", typed: true });
                }}
              >
                {choices.map((model) => (
                  <option key={model} value={model}>
                    {model}
                  </option>
                ))}
                <option value="">{t("agentPage.otherModel")}</option>
              </select>
            )}
            {typing && (
              <input
                id={choices.length > 0 ? undefined : "agent-model"}
                className="input min-w-0 flex-1 basis-48 text-sm"
                required
                autoCapitalize="none"
                spellCheck={false}
                aria-label={t("agentPage.modelName")}
                placeholder={t("agentPage.modelName")}
                value={form.model}
                onChange={(event) => change({ model: event.target.value, typed: choices.length > 0 })}
              />
            )}
            {canLoad && (
              <button
                type="button"
                className="btn btn-outline"
                disabled={!ready || loading || running != null}
                onClick={() => void loadModels()}
              >
                {loading ? <LoaderCircle className="size-4 animate-spin" /> : <RefreshCw className="size-4" />}
                {t(loading ? "agentPage.loadingModels" : "agentPage.loadModels")}
              </button>
            )}
          </div>
          {live?.ok && !loading && (
            <span role="status">
              {live.models.length > 0
                ? t("agentPage.modelsLoaded", { count: live.models.length })
                : t("agentPage.noModels")}
            </span>
          )}
        </div>

        {live && !live.ok && !loading && <ProblemNote method="api_key" problem={live.problem} detail={live.detail} />}

        <div className="flex flex-wrap items-center gap-2">
          <button type="submit" className="btn btn-primary" disabled={!ready || loading || running != null}>
            {running === "save" && <LoaderCircle className="size-4 animate-spin" />}
            {t(running === "save" ? "agentPage.saving" : "agentPage.save")}
          </button>
          {hasKey && (
            <button type="button" className="btn btn-ghost text-red-600 dark:text-red-400" disabled={!ready || running != null} onClick={remove}>
              {running === "remove" ? <LoaderCircle className="size-4 animate-spin" /> : <Trash2 className="size-4" />}
              {t("agentPage.remove")}
            </button>
          )}
        </div>
        {running === "save" && provider.plugin && (
          <p className="text-xs text-muted">{t("agentPage.savingInstall")}</p>
        )}
      </form>
    </MethodCard>
  );
}
