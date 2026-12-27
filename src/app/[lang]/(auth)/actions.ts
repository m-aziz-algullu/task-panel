"use server";

import { eq, sql } from "drizzle-orm";
import { localizedRedirect } from "@/i18n/redirect";
import { z } from "zod";
import type { MessageKey } from "@/i18n/translate";
import {
  MAX_USERNAME_LENGTH,
  MIN_PASSWORD_LENGTH,
  MIN_USERNAME_LENGTH,
  USERNAME_PATTERN,
  hashPassword,
  normalizeUsername,
  timingDummyHash,
  verifyPassword,
} from "@/lib/auth";
import { getDb, schema } from "@/lib/db";
import { clearAttempts, clientIp, recordAttempt } from "@/lib/rate-limit";
import { setupLimits, signInLimits, signUpLimits } from "@/lib/rate-limit-rules";
import { endSession, hasUsers, startSession } from "@/lib/session";
import { clearSetupCode, getOrCreateSetupCode } from "@/lib/setup";
import { setupCodeMatches } from "@/lib/setup-code";

const { users } = schema;

/** `error` is a message key; the form translates it. */
export type AuthFormState = {
  error: MessageKey | null;
  /** With errors.tooManyAttempts. */
  retryMinutes?: number;
  name?: string;
  username?: string;
  setupCode?: string;
};

const msg = (key: MessageKey) => key;

const accountInput = z
  .object({
    name: z.string().trim().min(1, msg("errors.nameRequired")).max(80, msg("errors.nameTooLong")),
    username: z
      .string()
      .min(MIN_USERNAME_LENGTH, msg("errors.usernameInvalid"))
      .max(MAX_USERNAME_LENGTH, msg("errors.usernameInvalid"))
      .regex(USERNAME_PATTERN, msg("errors.usernameInvalid")),
    password: z
      .string()
      .min(MIN_PASSWORD_LENGTH, msg("errors.passwordTooShort"))
      .max(200, msg("errors.passwordTooLong")),
    confirm: z.string(),
  })
  .refine((v) => v.password === v.confirm, { message: msg("errors.passwordMismatch"), path: ["confirm"] });

const field = (formData: FormData, name: string) => String(formData.get(name) ?? "");

/** Small delay on each wrong guess; the hard cap is recordAttempt() in lib/rate-limit.ts. */
const penalty = () => new Promise((resolve) => setTimeout(resolve, 600));

/** The new account's fields: what the form gets back to show again, and what they parse to. */
function readAccount(formData: FormData) {
  const typed = { name: field(formData, "name"), username: normalizeUsername(field(formData, "username")) };
  const parsed = accountInput.safeParse({
    ...typed,
    password: field(formData, "password"),
    confirm: field(formData, "confirm"),
  });
  if (parsed.success) return { typed, account: parsed.data };
  return { typed, error: (parsed.error.issues[0]?.message as MessageKey | undefined) ?? "errors.invalid" };
}

/**
 * Creates the first account, the admin's. Needs the setup code from the server
 * logs, and is refused once any account exists; everyone else signs up (signUp).
 */
export async function register(_prev: AuthFormState, formData: FormData): Promise<AuthFormState> {
  const setupCode = field(formData, "setupCode");
  const { typed, account, error } = readAccount(formData);
  if (!account) return { error, ...typed, setupCode };

  const db = await getDb();
  const limits = setupLimits(await clientIp());
  const retryMinutes = await recordAttempt(db, limits);
  if (retryMinutes !== null) return { error: "errors.tooManyAttempts", retryMinutes, ...typed };

  const passwordHash = await hashPassword(account.password);
  const outcome = await db.transaction(async (tx) => {
    // Two simultaneous sign-ups must not both see an empty users table.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(727275)`);
    if (await hasUsers(tx)) return "closed" as const;
    if (!setupCodeMatches(setupCode, await getOrCreateSetupCode(tx))) return "badCode" as const;
    const [user] = await tx
      .insert(users)
      .values({ name: account.name, username: account.username, passwordHash, role: "admin" })
      .returning({ id: users.id });
    await clearSetupCode(tx);
    return user.id;
  });
  if (outcome === "closed") return localizedRedirect("/login");
  if (outcome === "badCode") {
    await penalty();
    return { error: "errors.setupCodeInvalid", ...typed };
  }

  await clearAttempts(db, limits);
  await startSession(db, outcome);
  return localizedRedirect("/");
}

/** Opens an employee account for anyone, once the admin has set the panel up. */
export async function signUp(_prev: AuthFormState, formData: FormData): Promise<AuthFormState> {
  const { typed, account, error } = readAccount(formData);
  if (!account) return { error, ...typed };

  const db = await getDb();
  if (!(await hasUsers(db))) return localizedRedirect("/register");
  const retryMinutes = await recordAttempt(db, signUpLimits(await clientIp()));
  if (retryMinutes !== null) return { error: "errors.tooManySignUps", retryMinutes, ...typed };

  const [user] = await db
    .insert(users)
    .values({
      name: account.name,
      username: account.username,
      passwordHash: await hashPassword(account.password),
      role: "employee",
    })
    // The unique constraint decides, so two people asking for one name at once can't both get it.
    .onConflictDoNothing({ target: users.username })
    .returning({ id: users.id });
  if (!user) return { error: "errors.usernameTaken", ...typed };

  await startSession(db, user.id);
  return localizedRedirect("/");
}

export async function login(_prev: AuthFormState, formData: FormData): Promise<AuthFormState> {
  const username = normalizeUsername(field(formData, "username"));
  const password = field(formData, "password");
  const db = await getDb();

  // Counted before the password is checked, so blocked guesses learn nothing.
  const limits = signInLimits(await clientIp(), username);
  const retryMinutes = await recordAttempt(db, limits);
  if (retryMinutes !== null) return { error: "errors.tooManyAttempts", retryMinutes, username };

  const [user] = await db
    .select({ id: users.id, passwordHash: users.passwordHash, active: users.active })
    .from(users)
    // A username has no @: an account from before usernames can still sign in with its email.
    .where(eq(username.includes("@") ? users.email : users.username, username));
  // Verify against a dummy hash for unknown usernames so timing doesn't reveal which accounts exist.
  const valid = await verifyPassword(password, user?.passwordHash ?? (await timingDummyHash()));
  if (!user || !valid) {
    if (!(await hasUsers(db))) return localizedRedirect("/register");
    await penalty();
    return { error: "errors.loginFailed", username };
  }
  // Said only to someone who knows the password, so it doesn't reveal which accounts exist.
  if (!user.active) return { error: "errors.accountClosed", username };

  await clearAttempts(db, limits);
  await startSession(db, user.id);
  return localizedRedirect("/");
}

export async function logout(): Promise<void> {
  await endSession();
  return localizedRedirect("/login");
}
