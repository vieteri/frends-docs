/**
 * Convex Auth v2: email + password, sign-up gated by AUTH_ALLOWED_EMAILS.
 *
 * Why a custom method instead of `setupEmailPassword` / `setupUsernamePassword`:
 *  - `emailPassword` needs a Resend component and an emailed link; we have no
 *    email confirmation.
 *  - `usernamePassword` hardcodes a 10-char minimum (we want 8), never passes
 *    the email to `createUser`, and its public sign-up mutation could not be
 *    gated by an allowlist.
 * So this binds our own method to the core (`bindMethod`, which the package
 * marks @internal and strips from its public typings, hence the local type
 * below), reusing the same password and username components. The email is the
 * "username" (lowercased); only `signUp` and `signIn` are exported, so the
 * allowlist cannot be bypassed.
 *
 * v2 has no `signIn("password", ...)` action: the client calls these two
 * mutations and hands the returned tokens to `useAuthActions().setSession`.
 */
import { ConvexError, v } from "convex/values";
import type { Infer, ObjectType, PropertyValidators, Validator } from "convex/values";
import type {
  FunctionReference,
  GenericDataModel,
  GenericMutationCtx,
  RegisteredMutation,
} from "convex/server";
import { setupConvexAuth } from "@convex-dev/auth/server";
import { components, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import {
  EMAIL_NOT_ALLOWED_MESSAGE,
  MIN_PASSWORD_LENGTH,
  checkPasswordFormat,
  isEmailAllowed,
  isValidEmailFormat,
  normalizeEmail,
} from "./lib/auth";

const auth = setupConvexAuth({ component: components.auth });
export const { signOut, refreshSession, isAuthenticated } = auth;

// ---- local typing of the internal `bindMethod` -----------------------------

const vTokens = v.object({
  accessToken: v.string(),
  refreshToken: v.string(),
  refreshTokenExpiresAt: v.number(),
  userId: v.string(),
});
type Tokens = Infer<typeof vTokens>;
type Profile = { email: string };

type MethodCtx = GenericMutationCtx<GenericDataModel> & {
  convexAuth: {
    completeSignUp(args: { profile: Profile; authenticatedBy: object }): Promise<Tokens>;
    completeSignIn(args: { userId: string; profile: Profile; authenticatedBy: object }): Promise<Tokens>;
  };
};

type BindMethod = (options: {
  name: string;
  createUser: FunctionReference<
    "mutation",
    "internal",
    { method: { name: string; profile: Profile } },
    Id<"users">
  >;
}) => {
  authMutation: <Args extends PropertyValidators, Returns extends Validator<unknown, "required", string>>(fn: {
    args: Args;
    returns: Returns;
    handler: (ctx: MethodCtx, args: ObjectType<Args>) => Promise<Infer<Returns>>;
  }) => RegisteredMutation<"public", ObjectType<Args>, Promise<Infer<Returns>>>;
};

const { authMutation } = (auth as unknown as { bindMethod: BindMethod }).bindMethod({
  name: "emailPassword",
  createUser: internal.users.createUser,
});

// ---- results ---------------------------------------------------------------

const passwordFormatError = v.union(
  v.object({ error: v.literal("PASSWORD_TOO_SHORT"), minimumLength: v.number() }),
  v.object({ error: v.literal("PASSWORD_TOO_LONG"), maximumLength: v.number() }),
  v.object({ error: v.literal("PASSWORD_HAS_SURROUNDING_WHITESPACE") }),
);

const signUpResult = v.union(
  v.object({ status: v.literal("complete"), tokens: vTokens }),
  v.object({
    status: v.literal("error"),
    userError: v.union(
      v.object({ error: v.literal("INVALID_EMAIL") }),
      v.object({ error: v.literal("EMAIL_NOT_ALLOWED"), message: v.string() }),
      v.object({ error: v.literal("EMAIL_TAKEN") }),
      passwordFormatError,
    ),
  }),
);

const signInResult = v.union(
  v.object({ status: v.literal("complete"), tokens: vTokens }),
  v.object({
    status: v.literal("error"),
    userError: v.union(
      v.object({ error: v.literal("USER_NOT_FOUND") }),
      v.object({ error: v.literal("INVALID_CREDENTIALS") }),
      v.object({ error: v.literal("RATE_LIMITED"), retryAfterMs: v.number() }),
      passwordFormatError,
    ),
  }),
);

// ---- functions -------------------------------------------------------------

/** Create an account (allowlisted emails only) and sign it in. */
export const signUp = authMutation({
  args: { email: v.string(), password: v.string() },
  returns: signUpResult,
  handler: async (ctx, { email: rawEmail, password }): Promise<Infer<typeof signUpResult>> => {
    const email = normalizeEmail(rawEmail);
    if (!isValidEmailFormat(email)) return { status: "error", userError: { error: "INVALID_EMAIL" } };
    // Read at call time so the allowlist can change without a redeploy.
    if (!isEmailAllowed(email, process.env.AUTH_ALLOWED_EMAILS)) {
      return { status: "error", userError: { error: "EMAIL_NOT_ALLOWED", message: EMAIL_NOT_ALLOWED_MESSAGE } };
    }
    const formatError = checkPasswordFormat(password);
    if (formatError) return { status: "error", userError: formatError };

    const existing = await ctx.runQuery(components.authUsername.public.getUserIdByUsername, { username: email });
    if (existing !== null) return { status: "error", userError: { error: "EMAIL_TAKEN" } };

    // From here on everything is one transaction: a throw rolls back the user,
    // the session and the username, so a rejected password leaves nothing behind.
    const tokens = await ctx.convexAuth.completeSignUp({
      profile: { email },
      authenticatedBy: components.authPassword,
    });
    const named = await ctx.runMutation(components.authUsername.public.setUsername, {
      userId: tokens.userId,
      username: email,
    });
    if (!named.success) {
      throw new Error("Unexpected error when setting the username: " + named.userError.error);
    }
    const set = await ctx.runMutation(components.authPassword.public._internal_dangerous_setPassword, {
      userId: tokens.userId,
      password,
      minimumLength: MIN_PASSWORD_LENGTH,
    });
    if (!set.success) {
      // Only PASSWORD_TOO_COMMON can get here (format was checked above). It has
      // to be a throw so the half-created account is rolled back.
      throw new ConvexError({ error: set.userError.error });
    }
    return { status: "complete", tokens };
  },
});

/** Sign in an existing account. Unaffected by the allowlist. */
export const signIn = authMutation({
  args: { email: v.string(), password: v.string() },
  returns: signInResult,
  handler: async (ctx, { email: rawEmail, password }): Promise<Infer<typeof signInResult>> => {
    const email = normalizeEmail(rawEmail);
    const userId = await ctx.runQuery(components.authUsername.public.getUserIdByUsername, { username: email });
    if (userId === null) return { status: "error", userError: { error: "USER_NOT_FOUND" } };
    // Returned (not thrown) failures, so the component's rate-limit counter commits.
    const verified = await ctx.runMutation(components.authPassword.public.verifyPassword, { userId, password });
    if (!verified.success) return { status: "error", userError: verified.userError };
    const tokens = await ctx.convexAuth.completeSignIn({
      userId,
      profile: { email },
      authenticatedBy: components.authPassword,
    });
    return { status: "complete", tokens };
  },
});
