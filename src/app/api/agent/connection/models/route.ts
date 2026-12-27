import { z } from "zod";
import { offeredModels } from "@/lib/agent/connect";
import { providerInput } from "@/lib/agent/connection-shape";
import { getDb } from "@/lib/db";
import { agentRequest, answer } from "../request";

const input = z.object({
  provider: z.string(),
  baseUrl: z.string().max(500).default(""),
  apiKey: z.string().trim().max(4_000).default(""),
});

/** The models a provider offers this key, or a server has. A POST, so the key never ends up in a log. */
export async function POST(request: Request) {
  const checked = await agentRequest(request, input);
  if ("refusal" in checked) return checked.refusal;
  const place = providerInput(checked.input);
  if (!place) return answer({ ok: false, problem: "address", detail: null });
  return answer(await offeredModels(await getDb(), place.provider, { baseUrl: place.baseUrl, apiKey: checked.input.apiKey }));
}
