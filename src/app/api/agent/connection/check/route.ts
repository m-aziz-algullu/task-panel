import { z } from "zod";
import { testConnection } from "@/lib/agent/connect";
import { AGENT_METHODS } from "@/lib/agent/connection-shape";
import { getDb } from "@/lib/db";
import { agentRequest, answer } from "../request";

/** Tests a method with one tiny real turn; the agent page shows what came of it. */
export async function POST(request: Request) {
  const checked = await agentRequest(request, z.object({ method: z.enum(AGENT_METHODS) }));
  if ("refusal" in checked) return checked.refusal;
  return answer(await testConnection(await getDb(), checked.input.method));
}
