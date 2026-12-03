import { convexTest } from "convex-test";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import schema from "./schema";
import { modules } from "./test.setup";
import { installFakeClaude, type FakeReply } from "./lib/claude.fake";
import {
  buildGenerationPrompt,
  parseProcessInput,
  postProcessDocument,
  type DocLanguage,
} from "./lib/frendsPrompt";
import fixtureText from "./lib/frendsPrompt.fixture.json?raw";

// Pass-through spies: the real builders run, and the tests can see which language each run asked for.
vi.mock("./lib/frendsPrompt", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./lib/frendsPrompt")>();
  return {
    ...actual,
    buildGenerationPrompt: vi.fn(actual.buildGenerationPrompt),
    postProcessDocument: vi.fn(actual.postProcessDocument),
  };
});

const newTest = () => convexTest(schema, modules);
type Test = ReturnType<typeof newTest>;

const USER = "user1";
const asUser = (t: Test) => t.withIdentity({ subject: `${USER}|session1` });

const PROCESS_JSON = fixtureText;
const OWN_NAME = "Tilausten siirto ERP-järjestelmästä CRM-järjestelmään";
const OTHER_NAMES = ["Tilausten käsittely", "Laskutus", "Asiakasrekisteri", "Toimitusseuranta"];

/** The model's reply: a body, then a stale env section that post-processing must replace. */
const MODEL_TEXT = `# Tilausten siirto

## 2.3.4. Sanomat

**Sisään tuleva:** tilaus JSON.

## 2.4. Ympäristömuuttujat

| vanha | malli |`;

let fake: ReturnType<typeof installFakeClaude> | null = null;
afterEach(() => {
  fake?.restore();
  fake = null;
  vi.useRealTimers();
  vi.clearAllMocks();
});

/**
 * Claude fake for a run: call 0 is the keyword step ("tilaus" matches the seeded chunks), later
 * calls get `reply(index)`.
 */
function installClaude(reply: (index: number) => FakeReply = () => ({ text: MODEL_TEXT })) {
  const installed = installFakeClaude((_params, i) => (i === 0 ? { json: { keywords: ["tilaus"] } } : reply(i)));
  fake = installed;
  return installed;
}

/** The process's own doc plus four others, all matching "tilaus"; "Laskutus" has two chunks. */
async function seedLibrary(t: Test) {
  await t.run(async (ctx) => {
    for (const name of [OWN_NAME, ...OTHER_NAMES]) {
      const docId = await ctx.db.insert("documents", {
        name,
        description: "",
        bpmn: "",
        document: `# ${name}\n\nDokumentti.`,
        rank: 5,
        updatedAt: Date.now(),
        updatedBy: "seed",
        indexStatus: "indexed",
      });
      const chunkCount = name === "Laskutus" ? 2 : 1;
      for (let ordinal = 0; ordinal < chunkCount; ordinal++) {
        await ctx.db.insert("chunks", {
          sourceType: "document",
          sourceId: docId,
          sourceName: name,
          visibility: "shared",
          ordinal,
          heading: `Osa ${ordinal + 1}`,
          text: `${name} tilaus.`,
          summary: "Tilaus.",
          keywords: ["tilaus"],
          searchText: `tilaus ${name} osa ${ordinal + 1}`,
        });
      }
    }
  });
}

/** Creates a run through `start` with timers frozen, so its scheduled `run` never fires. */
async function startRun(
  t: Test,
  processJson: string = PROCESS_JSON,
  language?: DocLanguage,
): Promise<Id<"generations">> {
  vi.useFakeTimers();
  try {
    return await asUser(t).mutation(api.generate.start, {
      processJson,
      ...(language === undefined ? {} : { language }),
    });
  } finally {
    vi.useRealTimers();
  }
}

/** Runs the action directly and returns the row it left behind. */
async function runAndRead(t: Test, generationId: Id<"generations">): Promise<Doc<"generations">> {
  await t.action(internal.generate.run, { generationId });
  const row = await t.run((ctx) => ctx.db.get(generationId));
  if (!row) throw new Error("generation row is missing");
  return row;
}

describe("start", () => {
  it("requires sign-in", async () => {
    const t = newTest();
    await expect(t.mutation(api.generate.start, { processJson: PROCESS_JSON })).rejects.toThrow("Not signed in");
  });

  it.each(["", "   \n\t "])("rejects blank process JSON (%j)", async (processJson) => {
    const t = newTest();
    await expect(asUser(t).mutation(api.generate.start, { processJson })).rejects.toThrow(
      "Process JSON is required",
    );
  });

  it("rejects an export over 900000 characters", async () => {
    const t = newTest();
    await expect(
      asUser(t).mutation(api.generate.start, { processJson: "a".repeat(900_001) }),
    ).rejects.toThrow("at most 900000 characters");
  });

  it("counts surrounding whitespace toward the limit, since the whole text is stored", async () => {
    const t = newTest();
    await expect(
      asUser(t).mutation(api.generate.start, { processJson: ` ${"a".repeat(900_000)}` }),
    ).rejects.toThrow("at most 900000 characters");
  });

  it("accepts exactly 900000 characters", async () => {
    const t = newTest();
    const processJson = "a".repeat(900_000);
    const id = await startRun(t, processJson);
    const row = await t.run((ctx) => ctx.db.get(id));
    expect(row?.input).toHaveLength(900_000);
  });

  it("stores a pending run named after the process", async () => {
    const t = newTest();
    const id = await startRun(t);
    const row = await t.run((ctx) => ctx.db.get(id));
    expect(row).toMatchObject({
      userId: USER,
      processName: parseProcessInput(PROCESS_JSON).name,
      input: PROCESS_JSON,
      status: "pending",
      text: "",
      exampleNames: [],
    });
    expect(row?.document).toBeUndefined();
    expect(row?.error).toBeUndefined();
  });

  it.each([
    ["an export without a name", '{"elementParameters": []}'],
    ["a blank name", '{"name": "   "}'],
    ["raw text that is not JSON", "Tilaus siirretään"],
  ])("falls back to the default process name for %s", async (_label, processJson) => {
    const t = newTest();
    const id = await startRun(t, processJson);
    const row = await t.run((ctx) => ctx.db.get(id));
    expect(row?.processName).toBe("Nimetön prosessi");
    expect(row?.input).toBe(processJson);
  });

  it("schedules exactly one generate:run for the new row, besides its watchdog", async () => {
    const t = newTest();
    const id = await startRun(t);
    const scheduled = await t.run((ctx) => ctx.db.system.query("_scheduled_functions").collect());
    const runs = scheduled.filter((job) => job.name === "generate:run");
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ args: [{ generationId: id }] });
  });
});

describe("get and listMine", () => {
  it("returns the caller's own run", async () => {
    const t = newTest();
    const id = await startRun(t);
    const row = await asUser(t).query(api.generate.get, { id });
    expect(row).toMatchObject({ _id: id, status: "pending", processName: parseProcessInput(PROCESS_JSON).name });
  });

  it("returns null for another user's run", async () => {
    const t = newTest();
    const id = await startRun(t);
    const other = t.withIdentity({ subject: "user2|session2" });
    await expect(other.query(api.generate.get, { id })).resolves.toBeNull();
  });

  it("requires sign-in to read a run", async () => {
    const t = newTest();
    const id = await startRun(t);
    await expect(t.query(api.generate.get, { id })).rejects.toThrow("Not signed in");
  });

  it("requires sign-in to list runs", async () => {
    const t = newTest();
    await expect(t.query(api.generate.listMine, {})).rejects.toThrow("Not signed in");
  });

  it("lists the caller's ten newest runs, newest first, and no one else's", async () => {
    const t = newTest();
    await t.run(async (ctx) => {
      for (let i = 0; i < 12; i++) {
        await ctx.db.insert("generations", {
          userId: USER,
          processName: `Prosessi ${i}`,
          input: "{}",
          status: "done",
          text: "",
          exampleNames: [],
          createdAt: 1_000 + i,
        });
      }
      await ctx.db.insert("generations", {
        userId: "user2",
        processName: "Muu",
        input: "{}",
        status: "done",
        text: "",
        exampleNames: [],
        createdAt: 5_000,
      });
    });
    const rows = await asUser(t).query(api.generate.listMine, {});
    expect(rows.map((row) => row.processName)).toEqual(
      Array.from({ length: 10 }, (_, i) => `Prosessi ${11 - i}`),
    );
    expect(rows.every((row) => row.userId === USER)).toBe(true);
  });
});

describe("run", () => {
  it("retrieves up to three similar docs, streams the document, and stores it post-processed", async () => {
    const t = newTest();
    await seedLibrary(t);
    const claude = installClaude();
    const id = await startRun(t);

    const row = await runAndRead(t, id);

    expect(row.status).toBe("done");
    expect(row.error).toBeUndefined();
    expect(row.text).toBe(MODEL_TEXT);
    expect(row.document).toBe(postProcessDocument(MODEL_TEXT, parseProcessInput(PROCESS_JSON)));
    expect(row.document).not.toContain("vanha");
    expect(row.document).toContain("## 2.4. Ympäristömuuttujat");

    expect(row.exampleNames).toHaveLength(3);
    expect(new Set(row.exampleNames).size).toBe(3);
    expect(row.exampleNames).not.toContain(OWN_NAME);
    for (const name of row.exampleNames) expect(OTHER_NAMES).toContain(name);

    expect(claude.calls).toHaveLength(2);
    const [keywordCall, documentCall] = claude.calls;
    expect(keywordCall!.streamed).toBe(false);
    expect(documentCall!.streamed).toBe(true);
    for (const call of claude.calls) {
      expect(call.params).not.toHaveProperty("temperature");
      expect(call.params).not.toHaveProperty("top_p");
      expect(call.params).not.toHaveProperty("top_k");
    }
    const params = documentCall!.params;
    expect(params).toMatchObject({
      model: "claude-haiku-5-5",
      max_tokens: 64000,
      output_config: { effort: "medium" },
    });
    expect(params.system).toEqual([
      { type: "text", text: expect.any(String), cache_control: { type: "ephemeral" } },
    ]);
    expect(params.messages).toHaveLength(1);
    expect(params.messages[0]).toMatchObject({ role: "user" });
    const user = String(params.messages[0]!.content);
    for (const name of row.exampleNames) expect(user).toContain(`: ${name}\n`);

    const usage = await t.run((ctx) => ctx.db.query("usage").collect());
    expect(usage.map((u) => u.kind).sort()).toEqual(["generate", "keywords"]);
    expect(usage.every((u) => u.userId === USER)).toBe(true);
  });

  it("excludes the process's own doc case-insensitively", async () => {
    const t = newTest();
    await seedLibrary(t);
    installClaude();
    const lowerCaseName = PROCESS_JSON.replace(`"name": "${OWN_NAME}"`, `"name": "${OWN_NAME.toLowerCase()}"`);
    expect(lowerCaseName).not.toBe(PROCESS_JSON);
    const id = await startRun(t, lowerCaseName);

    const row = await runAndRead(t, id);

    expect(row.exampleNames).not.toContain(OWN_NAME);
    expect(row.exampleNames).toHaveLength(3);
  });

  it("still generates the document when no similar doc is found", async () => {
    const t = newTest();
    const claude = installClaude();
    const id = await startRun(t);

    const row = await runAndRead(t, id);

    expect(row.status).toBe("done");
    expect(row.exampleNames).toEqual([]);
    expect(row.document).toBe(postProcessDocument(MODEL_TEXT, parseProcessInput(PROCESS_JSON)));
    expect(claude.calls).toHaveLength(2);
    const user = String(claude.calls[1]!.params.messages[0]!.content);
    expect(user).not.toContain("Esimerkkejä aiemmista dokumenteista");
  });

  it("skips the keyword call when the export has no searchable text", async () => {
    const t = newTest();
    await seedLibrary(t);
    const claude = installFakeClaude(() => ({ text: MODEL_TEXT }));
    fake = claude;
    const id = await startRun(t, "{}");

    const row = await runAndRead(t, id);

    expect(row.status).toBe("done");
    expect(row.exampleNames).toEqual([]);
    expect(claude.calls).toHaveLength(1);
    expect(claude.calls[0]!.streamed).toBe(true);
  });

  it("stores an error when Claude returns only whitespace", async () => {
    const t = newTest();
    installClaude(() => ({ text: "  \n " }));
    const id = await startRun(t);

    const row = await runAndRead(t, id);

    expect(row.status).toBe("error");
    expect(row.error).toBe("Claude returned an empty document");
    expect(row.document).toBeUndefined();
  });

  it("keeps the document but flags it when the output was cut off", async () => {
    const t = newTest();
    installClaude(() => ({ text: MODEL_TEXT, stopReason: "max_tokens" }));
    const id = await startRun(t);

    const row = await runAndRead(t, id);

    expect(row.status).toBe("done");
    expect(row.error).toBe("Document was cut off at the output limit");
    expect(row.text).toBe(MODEL_TEXT);
    expect(row.document).toBe(postProcessDocument(MODEL_TEXT, parseProcessInput(PROCESS_JSON)));
  });

  it("stores Claude's refusal as the error", async () => {
    const t = newTest();
    installClaude(() => ({ text: "", stopReason: "refusal" }));
    const id = await startRun(t);

    const row = await runAndRead(t, id);

    expect(row.status).toBe("error");
    expect(row.error).toBe("Claude declined this request. Try rephrasing it.");
    expect(row.document).toBeUndefined();
  });

  it("stores a plain error's message", async () => {
    const t = newTest();
    fake = installFakeClaude(() => {
      throw new Error("Claude is down");
    });
    const id = await startRun(t);

    const row = await runAndRead(t, id);

    expect(row.status).toBe("error");
    expect(row.error).toBe("Claude is down");
  });

  it("fails before calling Claude when the monthly budget is spent", async () => {
    const t = newTest();
    await t.run((ctx) =>
      ctx.db.insert("spend", { month: new Date().toISOString().slice(0, 7), costUsd: 999, calls: 1 }),
    );
    const claude = installClaude();
    const id = await startRun(t);

    const row = await runAndRead(t, id);

    expect(row.status).toBe("error");
    expect(row.error).toMatch(/^Monthly Claude budget reached/);
    expect(claude.calls).toHaveLength(0);
  });

  it("fails before calling Claude when the caller has used the per-minute limit", async () => {
    const t = newTest();
    const month = new Date().toISOString().slice(0, 7);
    await t.run(async (ctx) => {
      for (let i = 0; i < 10; i++) {
        await ctx.db.insert("usage", {
          userId: USER,
          kind: "answer",
          model: "claude-haiku-5-5",
          inputTokens: 1,
          outputTokens: 1,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
          costUsd: 0,
          month,
          at: Date.now(),
        });
      }
    });
    const claude = installClaude();
    const id = await startRun(t);

    const row = await runAndRead(t, id);

    expect(row.status).toBe("error");
    expect(row.error).toMatch(/^Rate limit: at most 10 Claude calls per minute/);
    expect(claude.calls).toHaveLength(0);
  });

  it("does nothing when the run row is gone", async () => {
    const t = newTest();
    const claude = installClaude();
    const id = await startRun(t);
    await t.run((ctx) => ctx.db.delete(id));

    await expect(t.action(internal.generate.run, { generationId: id })).resolves.toBeNull();
    expect(claude.calls).toHaveLength(0);
  });
});

describe("document language", () => {
  it.each(["en", "fi"] as const)("stores the language %s when one is given", async (language) => {
    const t = newTest();
    const id = await startRun(t, PROCESS_JSON, language);
    const row = await t.run((ctx) => ctx.db.get(id));
    expect(row?.language).toBe(language);
  });

  it("stores no language when none is given", async () => {
    const t = newTest();
    const id = await startRun(t);
    const row = await t.run((ctx) => ctx.db.get(id));
    expect(row).not.toHaveProperty("language");
  });

  it("builds the prompts for the stored language, and the run completes", async () => {
    const t = newTest();
    installClaude();
    const id = await startRun(t, PROCESS_JSON, "en");

    const row = await runAndRead(t, id);

    expect(row.status).toBe("done");
    expect(row.language).toBe("en");
    expect(buildGenerationPrompt).toHaveBeenCalledTimes(1);
    expect(buildGenerationPrompt).toHaveBeenCalledWith(expect.anything(), expect.anything(), "en");
    expect(postProcessDocument).toHaveBeenCalledWith(MODEL_TEXT, expect.anything(), "en");
  });

  it("builds the Finnish prompts for a run with no stored language", async () => {
    const t = newTest();
    installClaude();
    const id = await startRun(t);

    const row = await runAndRead(t, id);

    expect(row.status).toBe("done");
    expect(buildGenerationPrompt).toHaveBeenCalledWith(expect.anything(), expect.anything(), "fi");
    expect(postProcessDocument).toHaveBeenCalledWith(MODEL_TEXT, expect.anything(), "fi");
  });
});

describe("appendText", () => {
  it("appends streamed deltas to the stored text in order", async () => {
    const t = newTest();
    const id = await startRun(t);
    await t.mutation(internal.generate.appendText, { generationId: id, text: "Ensimmäinen " });
    await t.mutation(internal.generate.appendText, { generationId: id, text: "osa." });
    const row = await t.run((ctx) => ctx.db.get(id));
    expect(row?.text).toBe("Ensimmäinen osa.");
  });
});
