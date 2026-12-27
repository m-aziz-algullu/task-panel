import { z } from "zod";
import { activate } from "@/lib/agent/connect";
import { AGENT_METHODS } from "@/lib/agent/connection-shape";
import { getDb } from "@/lib/db";
import { agentRequest, answer } from "../request";

/** Switches the agent to the other method, once that one has answered. */
export async function POST(request: Request) {
  const checked = await agentRequest(request, z.object({ method: z.enum(AGENT_METHODS) }));
  if ("refusal" in checked) return checked.refusal;
  return answer(await activate(await getDb(), checked.input.method));
}
