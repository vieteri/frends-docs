/** Round 23: the stopped-run notes the server stores read the same in English and are translated to Finnish. */
import { describe, expect, it } from "vitest";
import { messages } from "../i18n/messages";
import { STUCK_ANSWER, STUCK_GENERATION, STUCK_INDEX } from "../../convex/lib/watchdog";

describe("stopped-run notes", () => {
  it.each([
    ["stuckAnswer", STUCK_ANSWER],
    ["stuckGeneration", STUCK_GENERATION],
    ["stuckIndex", STUCK_INDEX],
  ] as const)("%s: English equals the stored note, Finnish is its own text", (key, stored) => {
    expect(messages.common.en[key]).toBe(stored);
    expect(messages.common.fi[key]).toBeTruthy();
    expect(messages.common.fi[key]).not.toBe(stored);
  });
});
