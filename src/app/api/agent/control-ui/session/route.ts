import { adminOrRefusal } from "@/lib/route-auth";

// Asked by docker/control-ui-proxy.mjs before it lets a request through to the
// Gateway: 204 for the admin's session, 401 or 403 otherwise. It is the only thing
// between an employee and full control of the agent, so it checks the role too.
export async function GET() {
  const user = await adminOrRefusal();
  return new Response(null, { status: "status" in user ? user.status : 204, headers: { "cache-control": "no-store" } });
}
