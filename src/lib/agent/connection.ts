import "server-only";

import { inArray } from "drizzle-orm";
import { schema, type Db } from "../db";
import {
  connectionProblem,
  parseConnection,
  refProvider,
  turnTarget,
  type AgentConnection,
  type AgentMethod,
  type ConnectionHealth,
  type TurnTarget,
} from "./connection-shape";
import { errorText } from "./reply";

const { appSettings } = schema;

const CONNECTION_KEY = "agent.connection";
/** The membership's record keeps the name it had when it was the only method. */
const HEALTH_KEY: Record<AgentMethod, string> = {
  subscription: "agent.claudeHealth",
  api_key: "agent.apiKeyHealth",
};

export type ConnectionRecord = {
  connection: AgentConnection;
  health: Record<AgentMethod, ConnectionHealth | null>;
};

/** Both methods as they are set up, and what was last seen of them. */
export async function readConnection(db: Db): Promise<ConnectionRecord> {
  const rows = await db
    .select()
    .from(appSettings)
    .where(inArray(appSettings.key, [CONNECTION_KEY, ...Object.values(HEALTH_KEY)]));
  const values = new Map(rows.map((row) => [row.key, json(row.value)]));
  return {
    connection: parseConnection(values.get(CONNECTION_KEY)),
    health: {
      subscription: parseHealth(values.get(HEALTH_KEY.subscription)),
      api_key: parseHealth(values.get(HEALTH_KEY.api_key)),
    },
  };
}

export async function writeConnection(db: Db, connection: AgentConnection): Promise<void> {
  await put(db, CONNECTION_KEY, connection);
}

/** Remembers what a real turn on `target` just showed; the newest observation wins. */
export async function recordHealth(
  db: Db,
  target: TurnTarget,
  seen: { ok: boolean; source: ConnectionHealth["source"]; error?: string | null },
): Promise<void> {
  const health: ConnectionHealth = {
    ok: seen.ok,
    at: new Date().toISOString(),
    source: seen.source,
    model: target.model,
    error: seen.ok ? null : (seen.error ?? null),
  };
  await put(db, HEALTH_KEY[target.method], health);
}

/** What went wrong last on the target's provider; null when nothing did, or it has worked since. */
export async function lastFailure(db: Db, target: TurnTarget): Promise<string | null> {
  const seen = (await readConnection(db)).health[target.method];
  return seen && !seen.ok && refProvider(seen.model ?? "") === target.provider ? seen.error : null;
}

/**
 * What a run's failure says about the connection. Only failures the connection is to
 * blame for count, and only while it is still the one the run used. Best effort, so
 * bookkeeping never stands in the way of ending a run.
 */
export async function noteRunFailure(db: Db, target: TurnTarget, error: string): Promise<void> {
  const problem = connectionProblem(target.method, error);
  if (problem === "other") return;
  await note(db, target, { ok: false, error }, (current) => problem !== "model" || current.model === target.model);
}

/** The model answered a run, so the connection works. Best effort, like noteRunFailure. */
export async function noteRunAnswered(db: Db, target: TurnTarget): Promise<void> {
  await note(db, target, { ok: true });
}

async function note(
  db: Db,
  target: TurnTarget,
  seen: { ok: boolean; error?: string },
  counts: (current: TurnTarget) => boolean = () => true,
): Promise<void> {
  try {
    const { connection } = await readConnection(db);
    const current = turnTarget(connection, target.method);
    if (current?.provider !== target.provider || !counts(current)) return;
    await recordHealth(db, target, { ...seen, source: "run" });
  } catch (error) {
    console.warn("[agent] Could not record the connection's state:", errorText(error));
  }
}

async function put(db: Db, key: string, content: unknown): Promise<void> {
  const value = JSON.stringify(content);
  await db.insert(appSettings).values({ key, value }).onConflictDoUpdate({ target: appSettings.key, set: { value } });
}

function json(value: string): unknown {
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

function parseHealth(raw: unknown): ConnectionHealth | null {
  const value = raw as Partial<ConnectionHealth> | null | undefined;
  if (typeof value?.ok !== "boolean" || typeof value.at !== "string") return null;
  return {
    ok: value.ok,
    at: value.at,
    source: value.source === "check" ? "check" : "run",
    model: typeof value.model === "string" ? value.model : null,
    error: typeof value.error === "string" ? value.error : null,
  };
}
