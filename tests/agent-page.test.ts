import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { AgentPage } from "@/components/agent-page";
import { I18nProvider } from "@/i18n/client";
import tr from "@/i18n/dictionaries/tr";
import { parseConnection, type AgentMethod, type ConnectionState } from "@/lib/agent/connection-shape";
import type { AgentStatus } from "@/lib/agent/status";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));

const READY: ConnectionState = { state: "ready", at: new Date().toISOString() };
const MISSING: ConnectionState = { state: "missing" };

function render(method: AgentMethod, states: AgentStatus["states"]) {
  const status: AgentStatus = {
    gateway: { state: "ready", version: "2026.10.4", error: null },
    connection: { ...parseConnection(null), method },
    states,
    claudeModels: [],
    savedKeys: [],
    activity: { running: [], queued: 0 },
  };
  const page = { locale: "tr" as const, dict: tr, children: createElement(AgentPage, { status, container: true, ephemeral: false }) };
  const html = renderToStaticMarkup(createElement(I18nProvider, page));
  const card = (label: string) => html.split("<section").find((part) => part.includes(`aria-label="${label}"`))!;
  return { html, apiKey: card("API key"), membership: card("Claude üyeliği") };
}

describe("agent page", () => {
  it.each(["api_key", "subscription"] as const)("keeps the API key first when %s is active", (method) => {
    const { html } = render(method, { api_key: READY, subscription: READY });
    expect(html.indexOf('aria-label="API key"')).toBeGreaterThan(-1);
    expect(html.indexOf('aria-label="API key"')).toBeLessThan(html.indexOf('aria-label="Claude üyeliği"'));
  });

  it("marks one card active and the other inactive, and only the active one as working", () => {
    const { apiKey, membership } = render("api_key", { api_key: READY, subscription: READY });
    expect(apiKey).toContain('data-active="true"');
    expect(apiKey).toContain(tr.agentPage.activeHint);
    expect(apiKey).toContain(tr.agentPage.stateReady);
    expect(membership).toContain('data-active="false"');
    expect(membership).toContain(tr.agentPage.inactiveHint);
    expect(membership).toContain(tr.agentPage.stateStandby);
    expect(membership).not.toContain(`>${tr.agentPage.stateReady}<`);
  });

  it("warns while the active method isn't set up, and only then", () => {
    expect(render("api_key", { api_key: MISSING, subscription: READY }).html).toContain(tr.agentPage.activityMissing);
    expect(render("api_key", { api_key: READY, subscription: MISSING }).html).not.toContain(tr.agentPage.activityMissing);
  });
});
