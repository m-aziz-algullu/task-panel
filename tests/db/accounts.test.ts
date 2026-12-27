// Setting the panel up, signing up and signing in, against a real (in-memory
// PGlite) database. Only the request itself (cookies, headers, redirects) is stubbed.
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => {
  process.env.PGLITE_DIR = "memory://";
  process.env.SETUP_TOKEN = "let-me-in";
  return { cookies: new Map<string, string>(), ip: "203.0.113.1" };
});

vi.mock("server-only", () => ({}));
vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react")>()),
  // Per request in the app; every call here is a request of its own.
  cache: <T>(fn: T) => fn,
}));
vi.mock("next/server", () => ({ connection: async () => {} }));
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ "x-real-ip": state.ip }),
  cookies: async () => ({
    get: (name: string) => (state.cookies.has(name) ? { value: state.cookies.get(name) } : undefined),
    set: (name: string, value: string) => void state.cookies.set(name, value),
    delete: (name: string) => void state.cookies.delete(name),
  }),
}));
vi.mock("@/i18n/redirect", () => ({
  localizedRedirect: vi.fn(async (path: string) => {
    throw new Error(`REDIRECT ${path}`);
  }),
}));

import { login, logout, register, signUp } from "@/app/[lang]/(auth)/actions";
import { schema, type Db } from "@/lib/db";
import { signUpLimits } from "@/lib/rate-limit-rules";
import { getCurrentUser, requireAdmin } from "@/lib/session";
import { setAccountActive } from "@/lib/team";
import { resetDb } from "./helpers";

const { users, sessions, authAttempts } = schema;
const idle = { error: null };

let db: Db;

function form(values: Record<string, string>) {
  const data = new FormData();
  for (const [name, value] of Object.entries(values)) data.set(name, value);
  return data;
}

const account = (username: string, password = "correct-horse") => ({
  name: `Name of ${username}`,
  username,
  password,
  confirm: password,
});

const setUp = () => register(idle, form({ setupCode: "let-me-in", ...account("aziz") }));

beforeEach(async () => {
  db = await resetDb();
  state.cookies.clear();
  state.ip = "203.0.113.1";
});

describe("setting up", () => {
  it("makes the first account the admin and signs it in", async () => {
    await expect(setUp()).rejects.toThrow("REDIRECT /");
    expect(await getCurrentUser()).toEqual({ id: 1, name: "Name of aziz", username: "aziz", role: "admin" });
    expect(await requireAdmin()).toMatchObject({ username: "aziz" });
  });

  it("needs the setup code, and works only once", async () => {
    expect(await register(idle, form({ setupCode: "wrong", ...account("aziz") }))).toMatchObject({
      error: "errors.setupCodeInvalid",
      username: "aziz",
    });
    expect(await db.select().from(users)).toHaveLength(0);

    await expect(setUp()).rejects.toThrow("REDIRECT /");
    await expect(register(idle, form({ setupCode: "let-me-in", ...account("second") }))).rejects.toThrow("REDIRECT /login");
    expect(await db.select().from(users)).toHaveLength(1);
  });
});

describe("signing up", () => {
  beforeEach(async () => {
    await expect(setUp()).rejects.toThrow("REDIRECT /");
    state.cookies.clear();
  });

  it("opens an employee account and signs it in", async () => {
    await expect(signUp(idle, form(account(" Ayse.Kaya ")))).rejects.toThrow("REDIRECT /");
    expect(await getCurrentUser()).toMatchObject({ username: "ayse.kaya", role: "employee" });
    await expect(requireAdmin()).rejects.toThrow("REDIRECT /");
    // The password is stored as a hash only.
    const [row] = await db.select().from(users).where(eq(users.username, "ayse.kaya"));
    expect(row.passwordHash).toMatch(/^scrypt\$/);
  });

  it("ignores a role sent along with the form", async () => {
    await expect(signUp(idle, form({ ...account("sneaky"), role: "admin" }))).rejects.toThrow("REDIRECT /");
    expect(await getCurrentUser()).toMatchObject({ role: "employee" });
  });

  it("refuses a taken username in any case, keeping what was typed", async () => {
    await expect(signUp(idle, form(account("ayse")))).rejects.toThrow("REDIRECT /");
    state.cookies.clear();
    expect(await signUp(idle, form(account("AYSE")))).toEqual({
      error: "errors.usernameTaken",
      name: "Name of AYSE",
      username: "ayse",
    });
    expect(state.cookies.size).toBe(0);
  });

  it("gives one name to one of two people who ask at once", async () => {
    const results = await Promise.allSettled([signUp(idle, form(account("ayse"))), signUp(idle, form(account("ayse")))]);
    expect(results.filter((result) => result.status === "rejected")).toHaveLength(1);
    expect(await db.select().from(users).where(eq(users.username, "ayse"))).toHaveLength(1);
  });

  it("explains what is wrong with the form", async () => {
    const error = async (values: Record<string, string>) => (await signUp(idle, form(values))).error;
    expect(await error({ ...account("ab") })).toBe("errors.usernameInvalid");
    expect(await error({ ...account("ayşe") })).toBe("errors.usernameInvalid");
    expect(await error({ ...account("me@example.com") })).toBe("errors.usernameInvalid");
    expect(await error({ ...account("ayse"), name: " " })).toBe("errors.nameRequired");
    expect(await error({ ...account("ayse", "short") })).toBe("errors.passwordTooShort");
    expect(await error({ ...account("ayse"), confirm: "something else" })).toBe("errors.passwordMismatch");
    expect(await db.select().from(users)).toHaveLength(1);
  });

  it("stops a flood of accounts from one address", async () => {
    const [limit] = signUpLimits(state.ip);
    await db.insert(authAttempts).values(Array.from({ length: limit.max }, () => ({ key: limit.key })));
    const blocked = await signUp(idle, form(account("ayse")));
    expect(blocked).toMatchObject({ error: "errors.tooManySignUps", retryMinutes: expect.any(Number) });
    state.ip = "203.0.113.2";
    await expect(signUp(idle, form(account("ayse")))).rejects.toThrow("REDIRECT /");
  });
});

it("sends the first visitor to the setup page instead of opening an employee account", async () => {
  await expect(signUp(idle, form(account("early")))).rejects.toThrow("REDIRECT /register");
  expect(await db.select().from(users)).toHaveLength(0);
});

describe("signing in", () => {
  beforeEach(async () => {
    await expect(setUp()).rejects.toThrow("REDIRECT /");
    await expect(signUp(idle, form(account("ayse", "ayse-password")))).rejects.toThrow("REDIRECT /");
    state.cookies.clear();
  });

  it("takes the username in any case with the right password", async () => {
    await expect(login(idle, form({ username: " AYSE ", password: "ayse-password" }))).rejects.toThrow("REDIRECT /");
    expect(await getCurrentUser()).toMatchObject({ username: "ayse" });
    await expect(logout()).rejects.toThrow("REDIRECT /login");
    expect(await getCurrentUser()).toBeNull();
    expect(await db.select().from(sessions)).toHaveLength(2);
  });

  it("says the same about a wrong password and an unknown username", async () => {
    const wrong = await login(idle, form({ username: "ayse", password: "nope" }));
    const unknown = await login(idle, form({ username: "nobody", password: "nope" }));
    expect([wrong.error, unknown.error]).toEqual(["errors.loginFailed", "errors.loginFailed"]);
    expect(state.cookies.size).toBe(0);
  });

  it("still takes the email of an account from before usernames", async () => {
    await db.update(users).set({ email: "aziz@example.com" }).where(eq(users.username, "aziz"));
    await expect(login(idle, form({ username: "Aziz@Example.com", password: "correct-horse" }))).rejects.toThrow("REDIRECT /");
    expect(await getCurrentUser()).toMatchObject({ username: "aziz", role: "admin" });
  });

  it("blocks guessing after ten wrong passwords, the right one included", async () => {
    await db.insert(authAttempts).values(Array.from({ length: 10 }, () => ({ key: `ip:${state.ip}` })));
    expect(await login(idle, form({ username: "ayse", password: "ayse-password" }))).toMatchObject({
      error: "errors.tooManyAttempts",
    });
  });

  it("keeps a closed account out, telling only someone who knows its password", async () => {
    await expect(login(idle, form({ username: "ayse", password: "ayse-password" }))).rejects.toThrow("REDIRECT /");
    const { id } = (await getCurrentUser())!;
    await setAccountActive(db, id, false);
    // Signed out at once, everywhere.
    expect(await getCurrentUser()).toBeNull();
    expect((await login(idle, form({ username: "ayse", password: "nope" }))).error).toBe("errors.loginFailed");
    expect((await login(idle, form({ username: "ayse", password: "ayse-password" }))).error).toBe("errors.accountClosed");

    await setAccountActive(db, id, true);
    await expect(login(idle, form({ username: "ayse", password: "ayse-password" }))).rejects.toThrow("REDIRECT /");
  });
});
