import "server-only";

import type { MessageKey } from "@/i18n/translate";
import { isAdmin } from "./permissions";
import { getCurrentUser, type CurrentUser } from "./session";

/** Why a route handler refuses this request, or the admin it is for. The caller answers in its own format. */
export async function adminOrRefusal(): Promise<CurrentUser | { status: 401 | 403; error: MessageKey }> {
  const user = await getCurrentUser();
  if (!user) return { status: 401, error: "errors.unauthorized" };
  return isAdmin(user) ? user : { status: 403, error: "errors.forbidden" };
}

/** For JSON routes only the admin may use: the refusal to send back, or null to go on. */
export async function refuseNonAdmin(): Promise<Response | null> {
  const user = await adminOrRefusal();
  if (!("status" in user)) return null;
  return Response.json({ error: user.error }, { status: user.status, headers: { "Cache-Control": "no-store" } });
}
