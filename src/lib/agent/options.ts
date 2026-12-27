// Shape of GET /api/agent/options, shared with the run panel.

import type { GatewayStatus } from "../openclaw/client";
import type { AgentConnection, ConnectionState } from "./connection-shape";
import type { AgentSettings } from "./settings-shape";
import type { ModelOption } from "./status";

export type AgentOptions = {
  status: GatewayStatus;
  /** The active method, and how it is doing. */
  connection: AgentConnection;
  state: ConnectionState;
  settings: AgentSettings;
  agents: { id: string; name: string }[];
  defaultAgentId: string | null;
  /** What a run can choose from on the active method; its own model comes first. */
  models: ModelOption[];
};
