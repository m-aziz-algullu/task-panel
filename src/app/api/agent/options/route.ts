import { readConnection } from "@/lib/agent/connection";
import { connectionState } from "@/lib/agent/connection-shape";
import type { AgentOptions } from "@/lib/agent/options";
import { getAgentSettings } from "@/lib/agent/settings";
import { modelOptions } from "@/lib/agent/status";
import { getDb } from "@/lib/db";
import { gatewayRequest, gatewayStatus } from "@/lib/openclaw/client";
import { refuseNonAdmin } from "@/lib/route-auth";

type AgentsList = { defaultId?: string; agents?: { id: string; name?: string; identity?: { name?: string } }[] };

// What the run panel offers: the Gateway's agents, the active method's models, and the defaults.
export async function GET() {
  const refusal = await refuseNonAdmin();
  if (refusal) return refusal;
  const db = await getDb();
  const [settings, { connection, health }] = await Promise.all([getAgentSettings(db), readConnection(db)]);
  const [models, agents] = await Promise.all([
    modelOptions(connection),
    gatewayRequest<AgentsList>("agents.list", {}).catch(() => null),
  ]);
  const options: AgentOptions = {
    status: gatewayStatus(),
    connection,
    state: connectionState(connection, connection.method, health[connection.method]),
    settings,
    agents: (agents?.agents ?? []).map((agent) => ({
      id: agent.id,
      name: agent.identity?.name || agent.name || agent.id,
    })),
    defaultAgentId: agents?.defaultId ?? null,
    models,
  };
  return Response.json(options, { headers: { "Cache-Control": "no-store" } });
}
