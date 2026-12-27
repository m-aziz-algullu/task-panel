import { getDb } from "@/lib/db";
import { readPanelVersion } from "@/lib/live";
import { getCurrentUser } from "@/lib/session";

// Polled by every open page (see components/live-sync.tsx): has anything changed?
export async function GET() {
  const headers = { "Cache-Control": "no-store" };
  if (!(await getCurrentUser())) return Response.json({ error: "errors.unauthorized" }, { status: 401, headers });
  return Response.json({ version: await readPanelVersion(await getDb()) }, { headers });
}
