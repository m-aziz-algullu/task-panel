import { z } from "zod";
import { removeApiKey, saveApiKey, saveSubscription } from "@/lib/agent/connect";
import { connectionInputSchema, providerInput } from "@/lib/agent/connection-shape";
import { agentProvider } from "@/lib/agent/providers";
import { getDb } from "@/lib/db";
import { agentRequest, answer } from "./request";

/** Sets up one of the agent's two methods and tests it. */
export async function POST(request: Request) {
  const checked = await agentRequest(request, connectionInputSchema);
  if ("refusal" in checked) return checked.refusal;
  const { input } = checked;
  const db = await getDb();
  if (input.method === "subscription") return answer(await saveSubscription(db, input.model));
  const place = providerInput(input);
  if (!place) return answer({ ok: false, problem: "address", detail: null });
  return answer(await saveApiKey(db, place.provider, { ...input, baseUrl: place.baseUrl }));
}

/** Deletes a provider's key from OpenClaw, and the connection that uses it. */
export async function DELETE(request: Request) {
  const checked = await agentRequest(request, z.object({ provider: z.string() }));
  if ("refusal" in checked) return checked.refusal;
  const provider = agentProvider(checked.input.provider);
  if (!provider) return answer({ error: "errors.generic" }, 400);
  return answer(await removeApiKey(await getDb(), provider));
}
