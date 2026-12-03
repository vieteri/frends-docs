/**
 * T041 — Ask eval harness (spec viet/archive/SPEC-best-rag.md, scenarios E1, E2).
 *
 * Run on the dev deployment only; the gold set holds archive names and never leaves Convex:
 *   npx convex run evals:generateSuite '{"suite":"v1"}'
 *   npx convex run evals:run '{"suite":"v1","mode":"pipeline"}'
 *   npx convex run evals:report '{"suite":"v1"}'
 *
 * Spaces (round 17): a suite belongs to one client space. Pass `"spaceId"` (a spaces id, or null) to choose
 * it; leaving it out means the unscoped suite that exists before spaces are set up. Once spaces are ready,
 * generateSuite and replaceSuite refuse to write without it, since such cases would be in no space.
 *
 * Every Claude call uses usage kind "eval" (budget-capped, not per-minute limited) and a
 * per-case user id `eval:<runId>:<n>`, so per-case cost is read back from the usage table.
 * Eval never writes `questions` rows: it calls the same core as Ask (lib/answer).
 */
import { z } from "zod";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { v, type Infer } from "convex/values";
import { internalAction, internalMutation, internalQuery } from "./_generated/server";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { answerLanguage, evalCaseKind } from "./schema";
import { callClaude, messageText } from "./lib/claude";
import { ASK_MODES, answerQuestion, type AskMode } from "./lib/answer";
import { idOf, scoreCase, summarize, type EvalKind } from "./lib/evalScore";
import { argOf, scopeOf, spaceArg, spaceState } from "./lib/space";
import { detectLanguage, languageShare } from "./lib/language";
import { STUCK_AFTER_MS, STUCK_EVAL } from "./lib/watchdog";

const DOC_CHARS = 8000;
const GEN_USER = "eval:generate";
/** Oldest first: the archive and the graph are read in creation order, as before spaces (case order depends on it). */
const byCreation = (a: { _creationTime: number }, b: { _creationTime: number }) => a._creationTime - b._creationTime;

type ArchiveDoc = { name: string; description: string; document: string; processKey: string | null };
type Archive = {
  docs: ArchiveDoc[];
  /** env group → process keys using it */
  envGroups: Array<{ group: string; processes: string[] }>;
  /** subprocess key → label + caller process keys */
  subprocesses: Array<{ key: string; label: string; callers: string[] }>;
};

/** Documents plus the graph facts needed for relational questions. */
export const archive = internalQuery({
  args: { spaceId: spaceArg },
  handler: async (ctx, { spaceId }): Promise<Archive> => {
    const scope = scopeOf(spaceId);
    const documents = (
      await ctx.db.query("documents").withIndex("by_space_name", (q) => q.eq("spaceId", scope)).take(2000)
    ).sort(byCreation);
    const edges = (
      await ctx.db.query("graphEdges").withIndex("by_space_process", (q) => q.eq("spaceId", scope)).take(20000)
    ).sort(byCreation);
    const processOf = new Map<Id<"documents">, string>();
    for (const e of edges) processOf.set(e.sourceId, e.processKey);

    const groupUsers = new Map<string, Set<string>>();
    const subCallers = new Map<string, { labels: string[]; callers: Set<string> }>();
    for (const e of edges) {
      if (e.rel === "USES_ENV_GROUP") {
        const set = groupUsers.get(e.toLabel) ?? new Set<string>();
        set.add(e.processKey);
        groupUsers.set(e.toLabel, set);
      }
      if (e.rel === "CALLS_SUBPROCESS" && e.toKey !== e.processKey) {
        const entry = subCallers.get(e.toKey) ?? { labels: [], callers: new Set<string>() };
        entry.labels.push(e.toLabel);
        entry.callers.add(e.processKey);
        subCallers.set(e.toKey, entry);
      }
    }
    return {
      docs: documents.map((d) => ({
        name: d.name,
        description: d.description,
        document: d.document.slice(0, DOC_CHARS),
        processKey: processOf.get(d._id) ?? null,
      })),
      envGroups: [...groupUsers].map(([group, set]) => ({ group, processes: [...set].sort() })),
      subprocesses: [...subCallers].map(([key, e]) => ({ key, label: mostCommon(e.labels), callers: [...e.callers].sort() })),
    };
  },
});

const Questions = z.object({ questions: z.array(z.object({ question: z.string() })) });

/** E1: (re)generates the suite from the current archive. */
export const generateSuite = internalAction({
  args: { suite: v.string(), spaceId: spaceArg },
  handler: async (ctx, { suite, spaceId }): Promise<{ cases: number; byKind: Record<string, number> }> => {
    const space = argOf(scopeOf(spaceId));
    const a: Archive = await ctx.runQuery(internal.evals.archive, { spaceId: space });
    // One entry per process; twins (same process, several documents) are interchangeable answers.
    const byProcess = new Map<string, ArchiveDoc[]>();
    for (const d of a.docs) {
      const key = d.processKey ?? `doc:${d.name}`;
      byProcess.set(key, [...(byProcess.get(key) ?? []), d]);
    }
    const expectedFor = (processKey: string) => (byProcess.get(processKey) ?? []).map((d) => d.name).join("||");
    const cases: Array<{ kind: EvalKind; question: string; expectedDocs: string[]; about?: string }> = [];

    // doc: paraphrased questions that must not name the document.
    for (const [processKey, docs] of byProcess) {
      const doc = docs.reduce((best, d) => (d.document.length > best.document.length ? d : best));
      const qs = await generate(
        ctx,
        space,
        `Write 2 questions a colleague might ask about the integration described below: one in Finnish, one in English.
Each must be answerable from this document only (its specific systems, schedule, data, error handling or settings).
Never use the document's name, its integration id (anything like "INT123"), or the word "INT". Paraphrase; don't copy headings.
Return JSON {"questions":[{"question":"..."}]}.

Document "${doc.name}":
${doc.document}`,
      );
      for (const q of qs.slice(0, 2)) {
        if (namesDoc(q, docs)) continue;
        cases.push({ kind: "doc", question: q, expectedDocs: [expectedFor(processKey)] });
      }
    }

    // named: the known failure — a question that names the document.
    let i = 0;
    for (const [processKey, docs] of byProcess) {
      const name = docs[0]!.name;
      const q =
        i % 2 === 0
          ? `Miten integraatio ${name} käynnistyy ja mitä se tekee?`
          : `What does the integration ${name} do, and which systems does it connect?`;
      cases.push({ kind: "named", question: q, expectedDocs: [expectedFor(processKey)] });
      i++;
    }

    // relational: truth from the graph.
    for (const g of a.envGroups.filter((g) => g.processes.length >= 2)) {
      cases.push({
        kind: "relational",
        question: `Mitkä integraatiot käyttävät ympäristömuuttujaryhmää ${g.group}?`,
        expectedDocs: g.processes.map(expectedFor).filter(Boolean),
        about: `envg:${g.group}`,
      });
    }
    for (const s of a.subprocesses.filter((s) => s.callers.length >= 2 && s.label !== "GlobalErrorHandler")) {
      cases.push({
        kind: "relational",
        question: `Which integrations call the subprocess "${s.label}"?`,
        expectedDocs: s.callers.map(expectedFor).filter(Boolean),
        about: s.key,
      });
    }

    // unanswerable: plausible questions the archive can't answer.
    const catalog = [...byProcess.values()].map((docs) => `- ${docs[0]!.name}: ${docs[0]!.description}`).join("\n");
    const unanswerable = await generate(
      ctx,
      space,
      `The archive documents only these integrations:
${catalog}

Write 6 realistic questions (3 in Finnish, 3 in English) about integrations, systems or behaviours that are NOT covered by any of them
(for example a payroll interface, a CRM sync with a system not listed, an SLA or a team owner). Don't mention any listed integration.
Return JSON {"questions":[{"question":"..."}]}.`,
    );
    for (const q of unanswerable.slice(0, 6)) cases.push({ kind: "unanswerable", question: q, expectedDocs: [] });

    await ctx.runMutation(internal.evals.replaceSuite, { suite, spaceId: space, cases });
    const byKind: Record<string, number> = {};
    for (const c of cases) byKind[c.kind] = (byKind[c.kind] ?? 0) + 1;
    return { cases: cases.length, byKind };
  },
});

/** `spaceId` is the suite's space (null = unscoped), recorded on the usage row. */
async function generate(ctx: Parameters<typeof callClaude>[0], spaceId: Id<"spaces"> | null, prompt: string): Promise<string[]> {
  const message = await callClaude(ctx, {
    userId: GEN_USER,
    kind: "eval",
    spaceId,
    params: {
      max_tokens: 2048,
      output_config: { effort: "low", format: zodOutputFormat(Questions) },
      messages: [{ role: "user", content: prompt }],
    },
  });
  try {
    const parsed = Questions.safeParse(JSON.parse(messageText(message)));
    return parsed.success ? parsed.data.questions.map((q) => q.question.trim()).filter(Boolean) : [];
  } catch {
    return [];
  }
}

function namesDoc(question: string, docs: ArchiveDoc[]): boolean {
  const q = question.toLowerCase();
  if (/\bint[\s_.-]?\d/i.test(question)) return true;
  return docs.some((d) => q.includes(d.name.toLowerCase()) || (idOf(d.name) && q.includes(idOf(d.name)!.toLowerCase())));
}

/** Replaces one space's cases of a suite; other spaces' cases of the same suite name stay. */
export const replaceSuite = internalMutation({
  args: {
    suite: v.string(),
    spaceId: spaceArg,
    cases: v.array(v.object({ kind: evalCaseKind, question: v.string(), expectedDocs: v.array(v.string()), about: v.optional(v.string()) })),
  },
  handler: async (ctx, { suite, spaceId, cases }): Promise<null> => {
    const scope = scopeOf(spaceId);
    if (scope === undefined && (await spaceState(ctx)) === "ready") {
      throw new Error("Spaces are ready: pass spaceId, the space this suite belongs to.");
    }
    for (const old of await ctx.db
      .query("evalCases")
      .withIndex("by_space_suite", (q) => q.eq("spaceId", scope).eq("suite", suite))
      .collect()) {
      await ctx.db.delete(old._id);
    }
    const now = Date.now();
    for (const c of cases) {
      await ctx.db.insert("evalCases", { ...(scope === undefined ? {} : { spaceId: scope }), suite, ...c, createdAt: now });
    }
    return null;
  },
});

export const cases = internalQuery({
  args: { suite: v.string(), spaceId: spaceArg },
  handler: async (ctx, { suite, spaceId }): Promise<Doc<"evalCases">[]> =>
    ctx.db
      .query("evalCases")
      .withIndex("by_space_suite", (q) => q.eq("spaceId", scopeOf(spaceId)).eq("suite", suite))
      .collect(),
});

export const startRun = internalMutation({
  args: { suite: v.string(), mode: v.string(), spaceId: spaceArg },
  handler: async (ctx, { suite, mode, spaceId }): Promise<Id<"evalRuns">> => {
    const scope = scopeOf(spaceId);
    const runId = await ctx.db.insert("evalRuns", {
      ...(scope === undefined ? {} : { spaceId: scope }),
      suite,
      mode,
      status: "running",
      startedAt: Date.now(),
      results: [],
    });
    // Round 23: a run cut off (deploy, the 10-minute action limit) is marked an error instead of running for ever.
    await ctx.scheduler.runAfter(STUCK_AFTER_MS, internal.evals.expireIfStuck, { runId });
    return runId;
  },
});

/** Round 23: scheduled by startRun. A run still "running" by then was cut off. */
export const expireIfStuck = internalMutation({
  args: { runId: v.id("evalRuns") },
  handler: async (ctx, { runId }): Promise<null> => {
    const row = await ctx.db.get(runId);
    if (row?.status === "running") await ctx.db.patch(runId, { status: "error", error: STUCK_EVAL });
    return null;
  },
});

const resultValidator = v.object({
  caseId: v.id("evalCases"),
  kind: evalCaseKind,
  cited: v.array(v.string()),
  mentioned: v.array(v.string()),
  score: v.number(),
  pass: v.boolean(),
  costUsd: v.number(),
  ms: v.number(),
  answerPreview: v.string(),
  error: v.optional(v.string()),
  questionLanguage: v.optional(answerLanguage),
  languageShare: v.optional(v.number()),
});

export const finishRun = internalMutation({
  args: { runId: v.id("evalRuns"), results: v.array(resultValidator), error: v.optional(v.string()) },
  handler: async (ctx, { runId, results, error }): Promise<null> => {
    await ctx.db.patch(runId, {
      status: error ? "error" : "done",
      finishedAt: Date.now(),
      results,
      summary: summarize(results),
      // No error clears an earlier one (a stuck-run note written while this run was still going).
      error: error || undefined,
    });
    return null;
  },
});

/** Sum of recorded Claude cost for one eval user id. */
export const costOf = internalQuery({
  args: { userId: v.string() },
  handler: async (ctx, { userId }): Promise<number> => {
    const rows = await ctx.db.query("usage").withIndex("by_user", (q) => q.eq("userId", userId)).take(100);
    return rows.reduce((a, r) => a + r.costUsd, 0);
  },
});

/** E2: runs one Ask mode over the suite; returns the summary. */
export const run = internalAction({
  args: { suite: v.string(), mode: v.string(), concurrency: v.optional(v.number()), spaceId: spaceArg },
  handler: async (ctx, { suite, mode, concurrency, spaceId }) => {
    if (!(ASK_MODES as readonly string[]).includes(mode)) throw new Error(`Unknown mode "${mode}". Known: ${ASK_MODES.join(", ")}`);
    // The space is stored on the run row; the cases, the archive and every answer read only that space.
    const space = argOf(scopeOf(spaceId));
    const all: Doc<"evalCases">[] = await ctx.runQuery(internal.evals.cases, { suite, spaceId: space });
    if (all.length === 0) throw new Error(`Suite "${suite}" is empty; run evals:generateSuite first.`);
    const a: Archive = await ctx.runQuery(internal.evals.archive, { spaceId: space });
    const archiveNames = a.docs.map((d) => d.name);
    const runId: Id<"evalRuns"> = await ctx.runMutation(internal.evals.startRun, { suite, mode, spaceId: space });

    const results: Array<Infer<typeof resultValidator>> = new Array(all.length);
    let next = 0;
    const worker = async () => {
      while (next < all.length) {
        const index = next++;
        const c = all[index]!;
        const userId = `eval:${runId}:${index}`;
        const t0 = Date.now();
        let cited: string[] = [];
        let answer = "";
        let error: string | undefined;
        try {
          const r = await answerQuestion(ctx, { userId, spaceId: space, question: c.question, mode: mode as AskMode, kinds: { keywords: "eval", answer: "eval" } });
          cited = [...new Set(r.citations.map((x) => r.sources[x.sourceIndex]?.sourceName).filter((n): n is string => Boolean(n)))];
          answer = r.answer;
        } catch (e) {
          error = e instanceof Error ? e.message : String(e);
        }
        const ms = Date.now() - t0;
        const s = scoreCase({ kind: c.kind, expected: c.expectedDocs, cited, answer, archiveNames });
        const costUsd: number = await ctx.runQuery(internal.evals.costOf, { userId });
        const questionLanguage = detectLanguage(c.question);
        const share = questionLanguage && !error ? languageShare(answer, questionLanguage, archiveNames) : null;
        results[index] = {
          caseId: c._id,
          kind: c.kind,
          cited,
          mentioned: s.mentioned,
          score: error ? 0 : s.score,
          pass: error ? false : s.pass,
          costUsd,
          ms,
          answerPreview: answer.slice(0, 400),
          ...(error ? { error } : {}),
          ...(questionLanguage ? { questionLanguage } : {}),
          ...(share !== null ? { languageShare: share } : {}),
        };
      }
    };
    await Promise.all(Array.from({ length: Math.max(1, Math.min(concurrency ?? 3, 6)) }, worker));
    await ctx.runMutation(internal.evals.finishRun, { runId, results });
    return { runId, ...summarize(results) };
  },
});

/** Latest runs of a suite, newest first, summaries only. */
export const report = internalQuery({
  args: { suite: v.string(), limit: v.optional(v.number()), spaceId: spaceArg },
  handler: async (ctx, { suite, limit, spaceId }) => {
    const runs = await ctx.db
      .query("evalRuns")
      .withIndex("by_space_suite", (q) => q.eq("spaceId", scopeOf(spaceId)).eq("suite", suite))
      .order("desc")
      .take(limit ?? 10);
    return runs.map((r) => ({ runId: r._id, mode: r.mode, status: r.status, startedAt: r.startedAt, summary: r.summary, error: r.error }));
  },
});

/** Failed cases of one run, for reading what went wrong. */
export const failures = internalQuery({
  args: { runId: v.id("evalRuns") },
  handler: async (ctx, { runId }) => {
    const run = await ctx.db.get(runId);
    if (!run) return [];
    const out = [];
    for (const r of run.results.filter((x) => !x.pass)) {
      const c = await ctx.db.get(r.caseId);
      out.push({ kind: r.kind, question: c?.question, expected: c?.expectedDocs, cited: r.cited, mentioned: r.mentioned, score: r.score, answer: r.answerPreview, error: r.error });
    }
    return out;
  },
});

function mostCommon(values: string[]): string {
  const counts = new Map<string, number>();
  for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1);
  let best = values[0] ?? "";
  for (const [v, c] of counts) if (c > (counts.get(best) ?? 0)) best = v;
  return best;
}
