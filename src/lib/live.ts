import "server-only";

import { sql } from "drizzle-orm";
import { cache } from "react";
import { getDb, schema, type Db } from "./db";
import { gatewayStatus } from "./openclaw/client";

const { tasks } = schema;

/**
 * A fingerprint of everything the pages show. Open pages ask for it every few
 * seconds and load themselves again when it differs from the one they were built
 * from, so everyone sees what the others and the agent do without reloading.
 */
export async function readPanelVersion(db: Db): Promise<string> {
  const [row] = await db
    .select({
      version: sql<string>`md5(concat_ws('|',
        count(*), max(${tasks.updatedAt}),
        (SELECT concat_ws(',', count(*), max(id), max(decided_at), count(*) FILTER (WHERE status = 'pending')) FROM task_requests),
        (SELECT concat_ws(',', max(id), count(*) FILTER (WHERE status = 'queued'), count(*) FILTER (WHERE status = 'running')) FROM agent_runs),
        (SELECT concat_ws(',', count(*), count(*) FILTER (WHERE active)) FROM users),
        (SELECT string_agg(concat_ws(':', id, name, color), ',' ORDER BY id) FROM tags),
        (SELECT string_agg(concat_ws(':', key, value), ',' ORDER BY key) FROM app_settings WHERE key LIKE 'agent.%'),
        (SELECT concat_ws(',', count(*), max(updated_at), max(last_run_at)) FROM routines)
      ))`,
    })
    .from(tasks);
  // The agent going away or coming back changes the pages too, and only this process sees it.
  return `${row.version}-${gatewayStatus().state}`;
}

/**
 * The version for the page being rendered. Cached per request: whatever loads the
 * page's data awaits it first, so a change made meanwhile makes the version differ
 * and is picked up instead of missed.
 */
export const panelVersion = cache(async (): Promise<string> => readPanelVersion(await getDb()));
