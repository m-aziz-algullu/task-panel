import "server-only";

import { and, asc, count, eq } from "drizzle-orm";
import { schema, type Db } from "../db";
import { gatewayRequest, gatewayStatus, type GatewayStatus } from "../openclaw/client";
import { readConnection } from "./connection";
import {
  AGENT_METHODS,
  CLAUDE_MODELS,
  claudeName,
  connectionState,
  refModel,
  turnTarget,
  type AgentConnection,
  type AgentMethod,
  type ConnectionState,
} from "./connection-shape";
import { savedKeys } from "./provider-setup";
import { listModels } from "./turns";

const { agentRuns, tasks } = schema;

export type AgentActivity = {
  running: { taskId: number; title: string; startedAt: string | null; model: string | null }[];
  queued: number;
};

/** Everything the agent page shows: which method is active, how both are, and what the agent is doing. */
export type AgentStatus = {
  gateway: GatewayStatus;
  connection: AgentConnection;
  states: Record<AgentMethod, ConnectionState>;
  claudeModels: ModelOption[];
  /** Providers OpenClaw already has a key for, so it doesn't have to be typed again. */
  savedKeys: string[];
  activity: AgentActivity;
};

export type ModelOption = {
  /** OpenClaw's model ref: provider/model. */
  ref: string;
  name: string;
  thinkingLevels: string[];
};

export async function getAgentStatus(db: Db): Promise<AgentStatus> {
  const enabled = gatewayStatus().state !== "disabled";
  const [{ connection, health }, claudeModels, keys, activity] = await Promise.all([
    readConnection(db),
    enabled ? claudeModelOptions() : [],
    enabled ? savedKeys() : [],
    agentActivity(db),
  ]);
  const states = AGENT_METHODS.map((method) => [method, connectionState(connection, method, health[method])]);
  return {
    gateway: gatewayStatus(),
    connection,
    states: Object.fromEntries(states) as AgentStatus["states"],
    claudeModels,
    savedKeys: keys ?? [],
    activity,
  };
}

async function agentActivity(db: Db): Promise<AgentActivity> {
  const [running, [queued]] = await Promise.all([
    db
      .select({
        taskId: agentRuns.taskId,
        title: tasks.title,
        startedAt: agentRuns.startedAt,
        model: agentRuns.usedModel,
      })
      .from(agentRuns)
      .innerJoin(tasks, eq(tasks.id, agentRuns.taskId))
      .where(eq(agentRuns.status, "running"))
      .orderBy(asc(agentRuns.id)),
    db.select({ value: count() }).from(agentRuns).where(and(eq(agentRuns.status, "queued"))),
  ]);
  return {
    running: running.map((run) => ({ ...run, startedAt: run.startedAt ? new Date(run.startedAt).toISOString() : null })),
    queued: queued?.value ?? 0,
  };
}

/** The models runs can choose from on the active method, its own model first. */
export async function modelOptions(connection: AgentConnection): Promise<ModelOption[]> {
  if (connection.method === "subscription") return claudeModelOptions();
  const target = turnTarget(connection);
  if (!target) return [];
  const { models } = await listModels(target.provider).catch(() => ({ models: [] }));
  const options = models
    .filter((model) => model.available)
    .map((model) => ({
      ref: `${target.provider}/${model.id}`,
      name: model.name || model.id,
      thinkingLevels: (model.thinkingLevels ?? []).map((level) => level.id),
    }));
  const own = options.find((option) => option.ref === target.model);
  return [
    own ?? { ref: target.model, name: refModel(target.model), thinkingLevels: [] },
    ...options.filter((option) => option !== own),
  ];
}

type ClaudeRow = { id: string; provider?: string; name?: string; thinkingLevels?: { id: string }[] };

/**
 * Claude models for the membership. OpenClaw lists what Claude Code runs under
 * `claude-cli` or `anthropic`, depending on its settings, and leaves some out until a
 * refresh, so the ones Task Panel knows are always there.
 */
async function claudeModelOptions(): Promise<ModelOption[]> {
  const list = await gatewayRequest<{ models?: ClaudeRow[] }>(
    "models.list",
    { view: "all" },
    { timeoutMs: 30_000 },
  ).catch(() => null);
  const rows = new Map<string, ClaudeRow>(CLAUDE_MODELS.map((id) => [id, { id }]));
  for (const row of list?.models ?? []) {
    if (!/^claude-/.test(row.id) || (row.provider !== "claude-cli" && row.provider !== "anthropic")) continue;
    const known = rows.get(row.id);
    rows.set(row.id, { ...known, ...row, thinkingLevels: row.thinkingLevels ?? known?.thinkingLevels });
  }
  return [...rows.values()].map((row) => ({
    ref: `anthropic/${row.id}`,
    name: row.name && row.name !== row.id ? row.name : claudeName(row.id),
    thinkingLevels: (row.thinkingLevels ?? []).map((level) => level.id),
  }));
}
