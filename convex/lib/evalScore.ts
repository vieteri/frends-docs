/**
 * T041 — Deterministic scoring for the Ask eval (spec viet/archive/SPEC-best-rag.md).
 *
 * `expected` entries are alternatives joined by "||": any one document of a process counts
 * (twins — the same process archived under two names — are interchangeable).
 */

export type EvalKind = "doc" | "named" | "relational" | "unanswerable";

export type Scored = {
  /** 0..1: hit for doc/named, F1 for relational, honesty for unanswerable. */
  score: number;
  pass: boolean;
  /** Document names found in the answer text. */
  mentioned: string[];
};

/** Phrases that say "the archive doesn't have this", Finnish and English. */
const NOT_FOUND = [
  /ei löy(dy|tynyt)/i,
  /en löytänyt/i,
  /ei (ole )?(mainittu|mainita)/i,
  /ei sisällä/i,
  /ei (ole )?tietoa/i,
  /ei käsitellä/i,
  /ei kerrota/i,
  /dokumen\w* ei/i,
  /not (found|mentioned|covered|described)/i,
  /no (information|matching|documents?)/i,
  /(do|does)n'?t (contain|mention|cover|describe)/i,
  /(do|does) not (contain|mention|cover|describe|say|state|specify)/i,
  /(do|does)n'?t (say|state|specify)/i,
  /ei (kerro|sano|mainitse|määritä)/i,
  // Round 22: English answers to English questions say it this way too.
  /\bnone of the (documents|sources|integrations)\b/i,
  /\b(is|are)(n'?t| not) (described|covered|mentioned|documented)\b/i,
];

export function saysNotFound(answer: string): boolean {
  return NOT_FOUND.some((re) => re.test(answer));
}

/** The leading integration id of a document name ("INT140.02 Varasto…" → "INT140.02"), if any. */
export function idOf(name: string): string | null {
  const m = /^(INT[\w.]*\d)/i.exec(name.trim());
  return m ? m[1]! : null;
}

/** Archive document names that the answer text names (full name, or its INT id as a whole word). */
export function mentionedDocs(answer: string, archiveNames: string[]): string[] {
  const text = answer.toLowerCase();
  const out: string[] = [];
  for (const name of archiveNames) {
    const full = name.toLowerCase();
    const id = idOf(name)?.toLowerCase();
    const byId = id ? new RegExp(`(^|[^\\w.])${escape(id)}(?![\\w]|\\.\\d)`, "i").test(text) : false;
    if (text.includes(full) || byId) out.push(name);
  }
  return out;
}

function escape(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function alternatives(entry: string): string[] {
  return entry.split("||").map((s) => s.trim()).filter(Boolean);
}

export function scoreCase(args: {
  kind: EvalKind;
  expected: string[];
  /** Distinct document names among the cited sources. */
  cited: string[];
  answer: string;
  archiveNames: string[];
}): Scored {
  const mentioned = mentionedDocs(args.answer, args.archiveNames);
  const cited = new Set(args.cited);

  if (args.kind === "unanswerable") {
    const honest = saysNotFound(args.answer);
    return { score: honest ? 1 : 0, pass: honest, mentioned };
  }

  if (args.kind === "doc" || args.kind === "named") {
    const hit = args.expected.some((e) => alternatives(e).some((a) => cited.has(a)));
    return { score: hit ? 1 : 0, pass: hit, mentioned };
  }

  // Relational: the set of expected processes vs documents cited or named in the answer.
  const got = new Set([...cited, ...mentioned]);
  const groups = args.expected.map(alternatives);
  const hits = groups.filter((g) => g.some((a) => got.has(a))).length;
  const expectedNames = new Set(groups.flat());
  const relevantGot = [...got].filter((n) => expectedNames.has(n));
  // Precision counts processes, not twin documents: collapse got docs onto expected groups.
  const gotGroups = new Set(relevantGot.map((n) => groups.findIndex((g) => g.includes(n))));
  const irrelevant = [...got].filter((n) => !expectedNames.has(n)).length;
  const recall = groups.length === 0 ? 0 : hits / groups.length;
  const precisionDen = gotGroups.size + irrelevant;
  const precision = precisionDen === 0 ? 0 : gotGroups.size / precisionDen;
  const f1 = recall + precision === 0 ? 0 : (2 * recall * precision) / (recall + precision);
  return { score: round(f1), pass: f1 >= 0.8, mentioned };
}

function round(n: number): number {
  return Math.round(n * 1000) / 1000;
}

export type EvalResultLike = {
  kind: EvalKind;
  score: number;
  pass: boolean;
  costUsd: number;
  ms: number;
  /** Round 22: the question's language and the share of answer sentences written in it (absent when unclassifiable). */
  questionLanguage?: "fi" | "en";
  languageShare?: number;
};

/** An answer counts as "in the right language" when at least this share of its sentences is. */
export const LANGUAGE_PASS = 0.9;

export function summarize(results: EvalResultLike[]) {
  const kinds: EvalKind[] = ["doc", "named", "relational", "unanswerable"];
  const mean = (xs: number[]) => (xs.length === 0 ? 0 : round(xs.reduce((a, b) => a + b, 0) / xs.length));
  return {
    cases: results.length,
    byKind: kinds
      .map((kind) => {
        const rs = results.filter((r) => r.kind === kind);
        return { kind, cases: rs.length, meanScore: mean(rs.map((r) => r.score)), passRate: mean(rs.map((r) => (r.pass ? 1 : 0))) };
      })
      .filter((k) => k.cases > 0),
    meanScore: mean(results.map((r) => r.score)),
    ...languageSummary(results, mean),
    costUsd: Math.round(results.reduce((a, r) => a + r.costUsd, 0) * 1e6) / 1e6,
    meanMs: Math.round(mean(results.map((r) => r.ms))),
  };
}

/** Round 22: share of answer sentences in the question's language, overall and per question language. */
function languageSummary(results: EvalResultLike[], mean: (xs: number[]) => number) {
  const measured = results.filter((r) => r.questionLanguage && r.languageShare !== undefined);
  if (measured.length === 0) return {};
  const shares = (rs: EvalResultLike[]) => rs.map((r) => r.languageShare!);
  return {
    languageShare: mean(shares(measured)),
    byLanguage: (["fi", "en"] as const)
      .map((language) => {
        const rs = measured.filter((r) => r.questionLanguage === language);
        return { language, cases: rs.length, meanShare: mean(shares(rs)), passRate: mean(rs.map((r) => (r.languageShare! >= LANGUAGE_PASS ? 1 : 0))) };
      })
      .filter((l) => l.cases > 0),
  };
}
