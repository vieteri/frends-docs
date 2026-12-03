import { convexTest } from "convex-test";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "./_generated/api";
import schema from "./schema";
import { modules } from "./test.setup";
import {
  checkPasswordFormat,
  EMAIL_NOT_ALLOWED_MESSAGE,
  getUserId,
  isEmailAllowed,
  isValidEmailFormat,
  normalizeEmail,
  parseAllowedEmails,
  requireUserId,
} from "./lib/auth";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("parseAllowedEmails", () => {
  it("splits on commas, trims, lowercases and drops blanks", () => {
    expect(parseAllowedEmails(" @Example.com , A@B.fi,, ,@ ")).toEqual(["@example.com", "a@b.fi"]);
  });
  it("treats unset and empty as no entries", () => {
    expect(parseAllowedEmails(undefined)).toEqual([]);
    expect(parseAllowedEmails("")).toEqual([]);
    expect(parseAllowedEmails(" , ,")).toEqual([]);
  });
});

describe("isEmailAllowed (S1 allowlist)", () => {
  const cases: Array<[string, string | undefined, string, boolean]> = [
    ["domain entry matches a user of that domain", "@example.com", "a@example.com", true],
    ["domain match is case-insensitive (email)", "@example.com", "A@EXAMPLE.COM", true],
    ["domain match is case-insensitive (entry)", "@Example.COM", "a@example.com", true],
    ["surrounding whitespace in the email is ignored", "@example.com", "  a@example.com ", true],
    ["domain entry does not match another domain", "@example.com", "x@other.com", false],
    ["domain entry is not a suffix match", "@example.com", "a@notexample.com", false],
    ["domain entry does not match a longer domain", "@example.com", "a@example.com.evil.com", false],
    ["domain entry does not match a subdomain", "@example.com", "a@sub.example.com", false],
    ["domain entry does not match when the domain is a local part", "@example.com", "example.com@evil.com", false],
    ["exact entry matches that email", "boss@corp.io", "boss@corp.io", true],
    ["exact entry is case-insensitive", "Boss@Corp.io", "BOSS@corp.IO", true],
    ["exact entry does not match another user of the domain", "boss@corp.io", "other@corp.io", false],
    ["exact entry does not match a prefixed local part", "boss@corp.io", "xboss@corp.io", false],
    ["comma-separated list: first entry", "a@x.fi,@example.com", "a@x.fi", true],
    ["comma-separated list: last entry", "a@x.fi,@example.com", "me@example.com", true],
    ["comma-separated list: none match", "a@x.fi,@example.com", "me@other.com", false],
    ["spaces and blank entries in the list are ignored", " a@x.fi , ,  @example.com ,", "me@example.com", true],
    ["unset allows nobody", undefined, "a@example.com", false],
    ["empty allows nobody", "", "a@example.com", false],
    ["only blanks allows nobody", " , ,", "a@example.com", false],
    ["a bare @ entry allows nobody", "@", "a@example.com", false],
    ["an entry without @ is not a domain", "example.com", "a@example.com", false],
    ["two @ in the email is rejected even if the tail matches", "@example.com", "a@b@example.com", false],
    ["no @ at all is rejected", "@example.com", "example.com", false],
    ["empty local part is rejected", "@example.com", "@example.com", false],
    ["empty email is rejected", "@example.com", "", false],
    ["email without a dotted domain is rejected", "@localhost", "a@localhost", false],
  ];
  it.each(cases)("%s", (_name, allowlist, email, expected) => {
    expect(isEmailAllowed(email, allowlist)).toBe(expected);
  });
});

describe("email and password helpers", () => {
  it("normalizes emails to trimmed lowercase", () => {
    expect(normalizeEmail("  A@Example.COM ")).toBe("a@example.com");
  });
  it("validates the email shape", () => {
    expect(isValidEmailFormat("a@example.com")).toBe(true);
    for (const bad of ["", "a", "a@", "@b.fi", "a@b", "a@b@c.fi", "a b@c.fi", "a@.fi"]) {
      expect(isValidEmailFormat(bad), bad).toBe(false);
    }
  });
  it("requires 8 to 100 characters and no surrounding whitespace", () => {
    expect(checkPasswordFormat("12345678")).toBeNull();
    expect(checkPasswordFormat("1234567")).toEqual({ error: "PASSWORD_TOO_SHORT", minimumLength: 8 });
    expect(checkPasswordFormat("a".repeat(100))).toBeNull();
    expect(checkPasswordFormat("a".repeat(101))).toEqual({ error: "PASSWORD_TOO_LONG", maximumLength: 100 });
    expect(checkPasswordFormat(" 12345678")).toEqual({ error: "PASSWORD_HAS_SURROUNDING_WHITESPACE" });
    expect(checkPasswordFormat("12345678 ")).toEqual({ error: "PASSWORD_HAS_SURROUNDING_WHITESPACE" });
    expect(checkPasswordFormat("1234 5678")).toBeNull();
  });
  it("counts characters, not UTF-16 units", () => {
    expect(checkPasswordFormat("😀".repeat(8))).toBeNull();
    expect(checkPasswordFormat("😀".repeat(7))).toEqual({ error: "PASSWORD_TOO_SHORT", minimumLength: 8 });
  });
});

describe("requireUserId / getUserId (S2)", () => {
  it("throws 'Not signed in' when signed out", async () => {
    const t = convexTest(schema, modules);
    await expect(t.run((ctx) => requireUserId(ctx))).rejects.toThrow(/Not signed in/);
    expect(await t.run((ctx) => getUserId(ctx))).toBeNull();
  });

  it("returns the user part of a `userId|sessionId` subject without any lookup", async () => {
    const t = convexTest(schema, modules);
    const user1 = t.withIdentity({ subject: "user1|session1" });
    expect(await user1.run((ctx) => requireUserId(ctx))).toBe("user1");
    expect(await user1.run((ctx) => getUserId(ctx))).toBe("user1");
  });

  it("rejects a subject with an empty user part", async () => {
    const t = convexTest(schema, modules);
    const nobody = t.withIdentity({ subject: "|session1" });
    await expect(nobody.run((ctx) => requireUserId(ctx))).rejects.toThrow(/Not signed in/);
  });

  // Real Convex Auth v2 tokens carry only the session id as subject; the user
  // is looked up through the auth component's `getSession`.
  const asSession = (runQuery: (...args: unknown[]) => unknown) => ({
    auth: { getUserIdentity: async () => ({ subject: "kg2sessionid" }) },
    runQuery,
  });

  it("resolves a bare session-id subject to the session's user", async () => {
    const seen: unknown[] = [];
    const ctx = asSession(async (_ref, args) => {
      seen.push(args);
      return { userId: "kh7user" };
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect(await getUserId(ctx as any)).toBe("kh7user");
    expect(seen).toEqual([{ sessionId: "kg2sessionid" }]);
  });

  it("treats a bare session-id subject whose session is gone as signed out", async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const ctx = asSession(async () => null) as any;
    expect(await getUserId(ctx)).toBeNull();
    await expect(requireUserId(ctx)).rejects.toThrow(/Not signed in/);
  });

  it("fails loudly (not silently signed-out) when a bare session id comes with a ctx that cannot query", async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const ctx = { auth: { getUserIdentity: async () => ({ subject: "kg2sessionid" }) } } as any;
    await expect(getUserId(ctx)).rejects.toThrow(/runQuery/);
  });
});

describe("users.me", () => {
  it("is null when signed out", async () => {
    const t = convexTest(schema, modules);
    expect(await t.query(api.users.me, {})).toBeNull();
  });

  it("is null for an identity that is not a users row", async () => {
    const t = convexTest(schema, modules);
    expect(await t.withIdentity({ subject: "user1|session1" }).query(api.users.me, {})).toBeNull();
  });

  it("returns the email of the signed-in user", async () => {
    const t = convexTest(schema, modules);
    const id = await t.run((ctx) => ctx.db.insert("users", { email: "a@example.com" }));
    const me = await t.withIdentity({ subject: `${id}|session1` }).query(api.users.me, {});
    expect(me).toEqual({ email: "a@example.com" });
  });
});

describe("signUp allowlist gate (S1)", () => {
  const PASSWORD = "q7Lm2xVz";
  const users = (t: ReturnType<typeof convexTest>) => t.run((ctx) => ctx.db.query("users").collect());

  it("rejects an email outside the allowlist with a clear message and creates nothing", async () => {
    vi.stubEnv("AUTH_ALLOWED_EMAILS", "@example.com");
    const t = convexTest(schema, modules);
    const result = await t.mutation(api.auth.signUp, { email: "x@other.com", password: PASSWORD });
    expect(result).toEqual({
      status: "error",
      userError: { error: "EMAIL_NOT_ALLOWED", message: EMAIL_NOT_ALLOWED_MESSAGE },
    });
    expect(EMAIL_NOT_ALLOWED_MESSAGE).toBe("This email is not allowed to sign up.");
    expect(await users(t)).toEqual([]);
  });

  it("rejects everyone when AUTH_ALLOWED_EMAILS is unset or empty", async () => {
    const t = convexTest(schema, modules);
    for (const value of [undefined, ""]) {
      vi.stubEnv("AUTH_ALLOWED_EMAILS", value);
      const result = await t.mutation(api.auth.signUp, { email: "a@example.com", password: PASSWORD });
      expect(result).toMatchObject({ status: "error", userError: { error: "EMAIL_NOT_ALLOWED" } });
    }
    expect(await users(t)).toEqual([]);
  });

  it("rejects a malformed email before checking the allowlist", async () => {
    vi.stubEnv("AUTH_ALLOWED_EMAILS", "@example.com");
    const t = convexTest(schema, modules);
    const result = await t.mutation(api.auth.signUp, { email: "not-an-email", password: PASSWORD });
    expect(result).toEqual({ status: "error", userError: { error: "INVALID_EMAIL" } });
  });

  it("rejects a password shorter than 8 characters for an allowed email, creating nothing", async () => {
    vi.stubEnv("AUTH_ALLOWED_EMAILS", "@example.com");
    const t = convexTest(schema, modules);
    const result = await t.mutation(api.auth.signUp, { email: "a@example.com", password: "q7Lm2xV" });
    expect(result).toEqual({ status: "error", userError: { error: "PASSWORD_TOO_SHORT", minimumLength: 8 } });
    expect(await users(t)).toEqual([]);
  });
});
