import type { NextRequest } from "next/server";
import { getClaudeStatus } from "@/lib/agent/claude-status";
import { refuseNonAdmin } from "@/lib/route-auth";

// Whether the bundled agent can reach Claude; `?refresh=1` makes OpenClaw re-check.
export async function GET(request: NextRequest) {
  const refusal = await refuseNonAdmin();
  if (refusal) return refusal;
  const refresh = request.nextUrl.searchParams.get("refresh") === "1";
  return Response.json(await getClaudeStatus({ refresh }), { headers: { "Cache-Control": "no-store" } });
}
