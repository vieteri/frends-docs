import { ConvexError } from "convex/values";

/** Placeholders a translated message may use ({name}, {space}, {max}). */
export type UserErrorParams = Record<string, string | number>;

/**
 * A refusal the user reads. `code` picks the translation in the client's `serverErrors` namespace
 * (src/i18n/messages/serverErrors.ts); `message` is the English text shown when the client has no
 * translation for the code. Keep `message` equal to the English entry so both paths read the same.
 */
export type UserErrorData = { code: string; message: string; params?: UserErrorParams };

export function userError(code: string, message: string, params?: UserErrorParams): ConvexError<UserErrorData> {
  return new ConvexError<UserErrorData>(params ? { code, message, params } : { code, message });
}
