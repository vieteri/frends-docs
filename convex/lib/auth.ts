import { ConvexError } from "convex/values";
import type { Auth, GenericDataModel, GenericQueryCtx } from "convex/server";
import { getAuthUserId } from "@convex-dev/auth/server";

/**
 * The signed-in user's id, or null. Data tables store only this id, as a
 * plain string.
 *
 * How the id is derived from the caller's identity:
 *  - Convex Auth v2 (real tokens): the token's subject is the *session id*. The
 *    user is whoever owns that session, so we look the session up in the auth
 *    component (`getAuthUserId`). A revoked/expired session yields null even
 *    while its access token is still valid.
 *  - Subjects of the form `userId|sessionId` (the Convex Auth v1 format, and
 *    what tests pass to `t.withIdentity`): the id is the part before `|`, no
 *    lookup. v2 session ids are Convex ids and never contain `|`, and only
 *    tokens signed by this deployment are accepted, so a real token cannot
 *    take this branch.
 *
 * The session lookup needs `ctx.runQuery`; every Convex query, mutation and
 * action ctx has it, so callers keep passing their ctx as before.
 */
export async function getUserId(ctx: { auth: Auth }): Promise<string | null> {
  const identity = await ctx.auth.getUserIdentity();
  if (!identity) return null;
  const sep = identity.subject.indexOf("|");
  if (sep !== -1) return identity.subject.slice(0, sep) || null;
  if (typeof (ctx as { runQuery?: unknown }).runQuery !== "function") {
    throw new Error("getUserId needs a Convex query, mutation or action ctx (it has no runQuery).");
  }
  return await getAuthUserId(ctx as { auth: Auth; runQuery: GenericQueryCtx<GenericDataModel>["runQuery"] });
}

/** The signed-in user's id; throws ConvexError("Not signed in") otherwise. */
export async function requireUserId(ctx: { auth: Auth }): Promise<string> {
  const userId = await getUserId(ctx);
  if (!userId) throw new ConvexError("Not signed in");
  return userId;
}

// ---------------------------------------------------------------------------
// Sign-up rules (pure; used by convex/auth.ts)
// ---------------------------------------------------------------------------

export const MIN_PASSWORD_LENGTH = 8;
export const MAX_PASSWORD_LENGTH = 100;
export const EMAIL_NOT_ALLOWED_MESSAGE = "This email is not allowed to sign up.";

/** Trim, lowercase, NFC: the form in which emails are compared and stored. */
export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase().normalize("NFC");
}

/** One `@`, a non-empty local part, a domain with a dot, no whitespace. Expects a normalized email. */
export function isValidEmailFormat(email: string): boolean {
  return /^[^\s@]+@[^\s@.][^\s@]*\.[^\s@]+$/.test(email);
}

/** Parse AUTH_ALLOWED_EMAILS: comma-separated, trimmed, lowercased, blanks dropped. */
export function parseAllowedEmails(raw: string | undefined): string[] {
  return (raw ?? "")
    .split(",")
    .map((entry) => normalizeEmail(entry))
    .filter((entry) => entry !== "" && entry !== "@");
}

/**
 * Whether `email` may sign up under the allowlist `raw` (the value of
 * AUTH_ALLOWED_EMAILS). An entry starting with "@" allows that exact domain
 * (subdomains are not included); any other entry allows exactly that email.
 * Case-insensitive. Unset or empty means nobody may sign up.
 */
export function isEmailAllowed(email: string, raw: string | undefined): boolean {
  const candidate = normalizeEmail(email);
  if (!isValidEmailFormat(candidate)) return false;
  const domain = candidate.slice(candidate.indexOf("@"));
  return parseAllowedEmails(raw).some((entry) => (entry.startsWith("@") ? entry === domain : entry === candidate));
}

export type PasswordFormatError =
  | { error: "PASSWORD_TOO_SHORT"; minimumLength: number }
  | { error: "PASSWORD_TOO_LONG"; maximumLength: number }
  | { error: "PASSWORD_HAS_SURROUNDING_WHITESPACE" };

/** Format rules of the Convex Auth password component, with our minimum of 8. */
export function checkPasswordFormat(password: string): PasswordFormatError | null {
  const length = [...password].length;
  if (length < MIN_PASSWORD_LENGTH) return { error: "PASSWORD_TOO_SHORT", minimumLength: MIN_PASSWORD_LENGTH };
  if (length > MAX_PASSWORD_LENGTH) return { error: "PASSWORD_TOO_LONG", maximumLength: MAX_PASSWORD_LENGTH };
  if (/^\s|\s$/u.test(password)) return { error: "PASSWORD_HAS_SURROUNDING_WHITESPACE" };
  return null;
}
