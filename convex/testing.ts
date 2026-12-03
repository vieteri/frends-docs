/** Internal helpers used by tests (callable only server-side). */
import { v } from "convex/values";
import { internalAction } from "./_generated/server";
import { extractQueryKeywords } from "./lib/keywords";

export const keywordsForTest = internalAction({
  args: { userId: v.string(), text: v.string() },
  // A test helper with no space of its own: it runs unscoped, as before spaces are set up.
  handler: async (ctx, { userId, text }): Promise<string[]> => extractQueryKeywords(ctx, { userId, spaceId: null, text }),
});
