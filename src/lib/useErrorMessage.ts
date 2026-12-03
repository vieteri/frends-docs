"use client";

import { ConvexError } from "convex/values";
import { useCallback } from "react";
import { useT } from "@/i18n/I18nProvider";
import { messages } from "@/i18n/messages";
import { STUCK_ANSWER, STUCK_GENERATION, STUCK_INDEX } from "../../convex/lib/watchdog";

/** Round 23: notes the server stores on a run that stopped halfway, and their translations. */
const STUCK_NOTES = { [STUCK_ANSWER]: "stuckAnswer", [STUCK_GENERATION]: "stuckGeneration", [STUCK_INDEX]: "stuckIndex" } as const;

type ServerErrorCode = keyof typeof messages.serverErrors.en;
type Params = Record<string, string | number>;

function isKnownCode(code: unknown): code is ServerErrorCode {
  return typeof code === "string" && Object.prototype.hasOwnProperty.call(messages.serverErrors.en, code);
}

/**
 * Translates a coded server text (convex/lib/userError.ts, or a move's blocked reason): the `serverErrors`
 * entry for a known code, else the server's English `fallback`.
 */
export function useServerText() {
  const t = useT("serverErrors");
  return useCallback(
    (code: string | undefined, params: Params | undefined, fallback: string): string =>
      isKnownCode(code) ? t(code, params) : fallback,
    [t],
  );
}

/** Turns any thrown value into a user-facing, localized message. One mapping for the whole app. */
export function useErrorMessage() {
  const t = useT("common");
  const serverText = useServerText();
  return useCallback(
    (e: unknown): string => {
      let raw = "";
      if (e instanceof ConvexError) {
        const data: unknown = e.data;
        if (typeof data === "string") raw = data;
        else if (data && typeof data === "object") {
          const { code, message, params } = data as { code?: unknown; message?: unknown; params?: Params };
          const fallback = typeof message === "string" ? message : "";
          if (isKnownCode(code)) return serverText(code, params, fallback);
          raw = fallback;
        }
      } else if (e instanceof Error) raw = e.message;
      else if (typeof e === "string") raw = e;
      if (/Monthly Claude budget reached/i.test(raw)) return t("budgetReached");
      if (Object.prototype.hasOwnProperty.call(STUCK_NOTES, raw)) return t(STUCK_NOTES[raw as keyof typeof STUCK_NOTES]);
      if (/Not signed in/i.test(raw)) return t("errorNotSignedIn");
      // Strip Convex's "[Request ID: …] Server Error Uncaught ConvexError:" wrapper.
      const cleaned = raw.replace(/^\[Request ID:[^\]]*\]\s*/, "").replace(/^Server Error\s*/, "").replace(/^Uncaught (Convex)?Error:\s*/, "").trim();
      return cleaned || t("errorGeneric");
    },
    [t, serverText],
  );
}
