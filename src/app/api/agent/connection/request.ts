import type { z } from "zod";
import { readCapped, sameOrigin } from "@/lib/http";
import { refuseNonAdmin } from "@/lib/route-auth";

/** Keys are short; the rest is a provider, a model and an address. */
const MAX_BODY_BYTES = 16 * 1024;

const noStore = { "Cache-Control": "no-store" };

export function answer(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: noStore });
}

/**
 * The checked body of a request that sets the agent up, or the refusal to send back.
 * These are route handlers, not Server Actions: installing a provider or waiting on
 * its first answer can take a minute, and Server Actions run one at a time.
 */
export async function agentRequest<T>(
  request: Request,
  schema: z.ZodType<T>,
): Promise<{ input: T } | { refusal: Response }> {
  const refusal = await refuseNonAdmin();
  if (refusal) return { refusal };
  if (!sameOrigin(request)) return { refusal: answer({ error: "errors.forbidden" }, 403) };
  const text = await readCapped(request, MAX_BODY_BYTES);
  let body: unknown;
  try {
    body = JSON.parse(text ?? "");
  } catch {
    return { refusal: answer({ error: "errors.generic" }, 400) };
  }
  const parsed = schema.safeParse(body);
  return parsed.success ? { input: parsed.data } : { refusal: answer({ error: "errors.generic" }, 400) };
}
