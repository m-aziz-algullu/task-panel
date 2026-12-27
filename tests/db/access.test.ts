// Who may call which route handler. Every route under src/app/api has to be listed
// here, so a new one can't ship without deciding who it is for.
import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => {
  process.env.PGLITE_DIR = "memory://";
  return { user: null as CurrentUser | null };
});

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ refresh: vi.fn() }));
vi.mock("next/server", () => ({ connection: async () => {} }));
vi.mock("@/lib/session", () => ({
  getCurrentUser: vi.fn(async () => state.user),
  requireSession: vi.fn(async () => state.user),
}));
vi.mock("@/lib/openclaw/connection", () => ({
  agentEnabled: () => false,
  gatewayConnection: () => ({ url: "ws://127.0.0.1:9", token: "gateway-token" }),
}));
vi.mock("@/lib/agent/worker", () => ({ pokeAgentWorker: vi.fn(), abortSession: vi.fn() }));

import type { CurrentUser } from "@/lib/session";
import { addPerson, resetDb } from "./helpers";

type Handler = (request: Request, context: { params: Promise<{ id: string }> }) => Promise<Response>;

const API = fileURLToPath(new URL("../../src/app/api", import.meta.url));
const routes = readdirSync(API, { recursive: true, encoding: "utf8" })
  .filter((path) => path.endsWith("route.ts"))
  .map((path) => path.replace(/\/route\.ts$/, ""))
  .sort();

/** "admin": 403 for an employee. "everyone": anyone signed in. "public": no session needed. */
const ACCESS: Record<string, "admin" | "everyone" | "public"> = {
  "agent/claude": "admin",
  "agent/claude/check": "admin",
  "agent/control-ui": "admin",
  "agent/control-ui/session": "admin",
  "agent/options": "admin",
  backup: "admin",
  health: "public",
  push: "everyone",
  "push/subscription": "everyone",
  "push/test": "everyone",
  "tasks/[id]/activity": "everyone",
  updates: "everyone",
};

async function handlers(route: string): Promise<[string, Handler][]> {
  const routeModule = (await import(/* @vite-ignore */ `${API}/${route}/route.ts`)) as Record<string, unknown>;
  return ["GET", "POST", "PUT", "PATCH", "DELETE"]
    .filter((method) => typeof routeModule[method] === "function")
    .map((method) => [method, routeModule[method] as Handler]);
}

function call(handler: Handler, method: string, route: string) {
  const headers = { host: "panel.test", origin: "http://panel.test", "content-type": "application/json" };
  const request = new Request(`http://panel.test/api/${route}`, { method, headers, body: method === "GET" ? undefined : "{}" });
  return handler(request, { params: Promise.resolve({ id: "1" }) });
}

function expectRefusal(response: Response, route: string, method: string, status: 401 | 403) {
  // Opened as a page in the browser, so it answers with a way back instead.
  if (route === "agent/control-ui") {
    expect(response.status, method).toBe(302);
    expect(response.headers.get("location"), method).toBe("/");
  } else {
    expect(response.status, method).toBe(status);
  }
}

let admin: CurrentUser;
let employee: CurrentUser;

beforeEach(async () => {
  const db = await resetDb();
  admin = await addPerson(db, "Aziz", "admin");
  employee = await addPerson(db, "Ayse");
  state.user = null;
});

it("knows every route", () => {
  expect(routes).toEqual(Object.keys(ACCESS).sort());
});

it("hands the Gateway's token to the admin only", async () => {
  state.user = admin;
  const [[method, handler]] = await handlers("agent/control-ui");
  const response = await call(handler, method, "agent/control-ui");
  expect(response.headers.get("location")).toBe("http://127.0.0.1:9/#token=gateway-token");
});

describe.each(Object.entries(ACCESS))("/api/%s", (route, access) => {
  it(access === "public" ? "is open" : "refuses strangers", async () => {
    for (const [method, handler] of await handlers(route)) {
      const response = await call(handler, method, route);
      if (access === "public") expect(response.status, method).toBe(200);
      else expectRefusal(response, route, method, 401);
    }
  });

  it(access === "admin" ? "refuses employees" : "lets employees in", async () => {
    state.user = employee;
    for (const [method, handler] of await handlers(route)) {
      const response = await call(handler, method, route);
      if (access === "admin") expectRefusal(response, route, method, 403);
      else expect([401, 403], method).not.toContain(response.status);
    }
  });
});
