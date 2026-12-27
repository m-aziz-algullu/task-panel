import { describe, expect, it } from "vitest";
import {
  USERNAME_PATTERN,
  hashPassword,
  newSessionToken,
  normalizeUsername,
  sessionIdFromToken,
  verifyPassword,
} from "@/lib/auth";

describe("password hashing", () => {
  it("verifies the right password and rejects others", async () => {
    const stored = await hashPassword("doğru-şifre-123");
    expect(stored).toMatch(/^scrypt\$16384\$8\$1\$/);
    expect(await verifyPassword("doğru-şifre-123", stored)).toBe(true);
    expect(await verifyPassword("Doğru-şifre-123", stored)).toBe(false);
    expect(await verifyPassword("", stored)).toBe(false);
  });

  it("salts every hash", async () => {
    expect(await hashPassword("same")).not.toBe(await hashPassword("same"));
  });

  it("rejects malformed stored hashes instead of throwing", async () => {
    expect(await verifyPassword("x", "")).toBe(false);
    expect(await verifyPassword("x", "bcrypt$abc")).toBe(false);
  });
});

describe("session tokens", () => {
  it("are random and stored only as a hash", () => {
    const a = newSessionToken();
    expect(a).not.toBe(newSessionToken());
    expect(sessionIdFromToken(a)).toMatch(/^[0-9a-f]{64}$/);
    expect(sessionIdFromToken(a)).toBe(sessionIdFromToken(a));
    expect(sessionIdFromToken(a)).not.toContain(a);
  });
});

describe("usernames", () => {
  it("are compared without surrounding spaces or case", () => {
    expect(normalizeUsername("  Mehmet.Aziz ")).toBe("mehmet.aziz");
  });

  it("allow lowercase letters, digits, dots, dashes and underscores after a letter or digit", () => {
    for (const name of ["aziz", "ayse.kaya", "user_2", "3-d"]) expect(USERNAME_PATTERN.test(name), name).toBe(true);
    for (const name of ["", ".aziz", "ayşe", "a b", "me@example.com", "Aziz"]) {
      expect(USERNAME_PATTERN.test(name), name).toBe(false);
    }
  });
});
