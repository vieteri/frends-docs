/**
 * Tests for the Ask chat's pure helpers. The repo's vitest config only includes convex/ and
 * scripts/, so run these with an include of `src/**\/*.test.ts` (see the T095 report).
 */
import { describe, expect, it } from "vitest";
import {
  cleanQuote,
  conversationHref,
  conversationKey,
  endsInsideFence,
  linkCitations,
  phaseOf,
  progressText,
  shortWhen,
  sourceHref,
  stripCitations,
  type AskT,
  type Source,
  type Turn,
} from "./helpers";

describe("linkCitations", () => {
  it("turns in-range markers into #source-n links", () => {
    expect(linkCitations("Orders go to the ERP [1] and CRM [2].", 2)).toBe("Orders go to the ERP [1](#source-1) and CRM [2](#source-2).");
  });
  it("leaves markers outside 1..sourceCount alone", () => {
    expect(linkCitations("See [0], [3] and [12].", 2)).toBe("See [0], [3] and [12].");
  });
  it("does not touch existing markdown links or code", () => {
    expect(linkCitations("[1](https://x.test) and `a[1]` and\n```\nb[1]\n```", 3)).toBe("[1](https://x.test) and `a[1]` and\n```\nb[1]\n```");
  });
  it("handles adjacent markers", () => {
    expect(linkCitations("Both [1][2].", 2)).toBe("Both [1](#source-1)[2](#source-2).");
  });
});

describe("stripCitations", () => {
  it("drops markers and the space before them", () => {
    expect(stripCitations("Orders go to the ERP [1] and CRM [2].", 2)).toBe("Orders go to the ERP and CRM.");
  });
  it("keeps markers that are not citations and code that looks like one", () => {
    expect(stripCitations("Item [7] and `a[1]`", 2)).toBe("Item [7] and `a[1]`");
  });
  it("keeps newlines", () => {
    expect(stripCitations("One [1]\n\nTwo [2]", 2)).toBe("One\n\nTwo");
  });
});

describe("endsInsideFence", () => {
  it("is true for an open code fence and false once it closes", () => {
    expect(endsInsideFence("text\n```json\n{")).toBe(true);
    expect(endsInsideFence("text\n```json\n{}\n```")).toBe(false);
    expect(endsInsideFence("no code")).toBe(false);
  });
});

describe("cleanQuote", () => {
  it("turns table markdown into plain prose", () => {
    expect(cleanQuote("| Field | Value | |---|---| **Orders** are sent.")).toBe("Field · Value · Orders are sent.");
  });
  it("drops heading marks and collapses whitespace", () => {
    expect(cleanQuote("## Title\n\n  some   text")).toBe("Title some text");
  });
});

describe("sourceHref", () => {
  const base = { sourceId: "x", sourceName: "Order Integration", heading: "" };
  it("links documents by name, specs to APIs and graph facts to Connections", () => {
    expect(sourceHref({ ...base, sourceType: "document" } as Source)).toBe("/documents/Order%20Integration");
    expect(sourceHref({ ...base, sourceType: "spec" } as Source)).toBe("/apis");
    expect(sourceHref({ ...base, sourceType: "document", origin: "graph" } as Source)).toBe("/connections");
  });
});

describe("conversation helpers", () => {
  it("key and href follow the conversation kind", () => {
    const chat = { chatId: "abc", title: "t", updatedAt: 0, running: false } as never;
    const legacy = { questionId: "xyz", title: "t", updatedAt: 0, running: false } as never;
    expect(conversationKey(chat)).toBe("c:abc");
    expect(conversationHref(chat)).toBe("/ask?c=abc");
    expect(conversationKey(legacy)).toBe("q:xyz");
    expect(conversationHref(legacy)).toBe("/ask?q=xyz");
  });
});

describe("shortWhen", () => {
  const now = Date.UTC(2026, 11, 3, 12, 0, 0);
  it("is relative for the first week", () => {
    expect(shortWhen(now - 10_000, now, "en-GB")).toMatch(/now/i);
    expect(shortWhen(now - 5 * 60_000, now, "en-GB")).toMatch(/5/);
    expect(shortWhen(now - 3 * 3600_000, now, "en-GB")).toMatch(/3/);
    expect(shortWhen(now - 86400_000, now, "en-GB")).toMatch(/yesterday/i);
  });
  it("is a short date after that, with the year only when it differs", () => {
    expect(shortWhen(Date.UTC(2026, 10, 1, 12), now, "en-GB")).toBe("1 Nov");
    expect(shortWhen(Date.UTC(2025, 10, 1, 12), now, "en-GB")).toBe("1 Nov 2025");
  });
  it("never goes negative when the clock is behind", () => {
    expect(shortWhen(now + 60_000, now, "en-GB")).toMatch(/now/i);
  });
});

describe("running turns", () => {
  const t = ((key: string, vars?: Record<string, string | number>) => `${key}${vars ? JSON.stringify(vars) : ""}`) as unknown as AskT;
  const turn = (fields: Partial<Turn>) => ({ status: "running", answer: "", sources: [], keywords: [], citations: [], ...fields }) as unknown as Turn;
  it("reports searching, then sources found, then writing, then done", () => {
    expect(phaseOf(turn({}))).toBe("searching");
    expect(phaseOf(turn({ sources: [{}, {}] as never }))).toBe("found:2");
    expect(phaseOf(turn({ answer: "Hi" }))).toBe("writing");
    expect(phaseOf(turn({ status: "done" }))).toBe("done");
    expect(phaseOf(turn({ status: "error" }))).toBe("error");
  });
  it("words the status line", () => {
    expect(progressText(turn({}), t)).toBe("statusSearching");
    expect(progressText(turn({ steps: [{ tool: "search", input: "orders", results: 3 }] }), t)).toBe('stepSearch{"keywords":"orders"}');
    expect(progressText(turn({ sources: [{}] as never }), t)).toContain("sourcesOne");
  });
});
