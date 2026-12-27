// Shared by the DB-backed tests. Each test file gets its own in-memory PGlite
// database (PGLITE_DIR=memory://, set by the file before anything connects), with
// every migration applied, exactly as the app's getDb() builds it.
import { sql } from "drizzle-orm";
import { getDb, schema, type Db } from "@/lib/db";
import type { Role } from "@/lib/permissions";
import type { CurrentUser } from "@/lib/session";

export const TABLES = [
  "push_deliveries",
  "push_subscriptions",
  "task_tags",
  "task_comments",
  "task_requests",
  "agent_runs",
  "tasks",
  "tags",
  "routines",
  "sessions",
  "users",
  "app_settings",
  "auth_attempts",
] as const;

export async function testDb(): Promise<Db> {
  return getDb();
}

/** Empties every table (migrations stay applied) so tests don't see each other's rows. */
export async function resetDb(): Promise<Db> {
  const db = await getDb();
  await db.execute(sql.raw(`TRUNCATE ${TABLES.join(", ")} RESTART IDENTITY CASCADE`));
  return db;
}

/** An account, as the session returns it. The username is the name in lower case. */
export async function addPerson(db: Db, name: string, role: Role = "employee"): Promise<CurrentUser> {
  const [row] = await db
    .insert(schema.users)
    .values({ name, username: name.toLowerCase(), passwordHash: "x", role })
    .returning({ id: schema.users.id, name: schema.users.name, username: schema.users.username });
  return { ...row, role };
}

export function rowsOf<T>(result: unknown): T[] {
  return Array.isArray(result) ? result : (result as { rows: T[] }).rows;
}

/** A plain one-paragraph TipTap document. */
export function doc(text: string) {
  return { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text }] }] };
}
