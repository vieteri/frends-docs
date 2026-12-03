import { describe, expect, it } from "vitest";
import {
  archiveProcesses,
  bm25ExampleNames,
  exampleFit,
  graphTargets,
  rankExamples,
  weightedJaccard,
  type ArchiveProcess,
} from "./exampleRanking";

const A = "envg:A";
const B = "envg:B";
const S = "process:sub-s";
const SCHEDULE = "trigger:schedule";

/** Input that uses env groups A and B and subprocess S. */
const INPUT = [A, B, S];

function doc(name: string, targets: string[] = [], processKey: string | null = null): ArchiveProcess {
  return { name, processKey, targets };
}

function rank(args: Partial<Parameters<typeof rankExamples>[0]> & Pick<Parameters<typeof rankExamples>[0], "bm25Names">) {
  return rankExamples({
    inputKey: "process:input",
    inputTargets: INPUT,
    archive: [],
    ownName: "Own process",
    limit: 3,
    ...args,
  });
}

describe("graphTargets", () => {
  it("keeps the toKey of the five similarity rels", () => {
    const edges = [
      { rel: "USES_ENV_GROUP", toKey: "envg:A" },
      { rel: "CALLS_SUBPROCESS", toKey: "process:s" },
      { rel: "CALLS_HTTP", toKey: "host:api.example.com" },
      { rel: "CALLS_SFTP", toKey: "envg:B" },
      { rel: "TRIGGERED_BY", toKey: "trigger:schedule" },
    ];
    expect(graphTargets(edges)).toEqual(edges.map((edge) => edge.toKey));
  });

  it("ignores ERROR_HANDLER, USES_ENV, EXPOSES and any other rel", () => {
    expect(
      graphTargets([
        { rel: "ERROR_HANDLER", toKey: "process:errors" },
        { rel: "USES_ENV", toKey: "env:A.Key" },
        { rel: "EXPOSES", toKey: "ep:GET /orders" },
      ]),
    ).toEqual([]);
  });

  it("drops dynamic targets under any similarity rel", () => {
    expect(
      graphTargets([
        { rel: "CALLS_HTTP", toKey: "dynamic:http" },
        { rel: "CALLS_SFTP", toKey: "dynamic:sftp" },
        { rel: "CALLS_HTTP", toKey: "host:api.example.com" },
      ]),
    ).toEqual(["host:api.example.com"]);
  });

  it("dedupes keys and keeps first-seen order", () => {
    expect(
      graphTargets([
        { rel: "USES_ENV_GROUP", toKey: "envg:B" },
        { rel: "CALLS_HTTP", toKey: "envg:A" },
        { rel: "USES_ENV_GROUP", toKey: "envg:B" },
        { rel: "TRIGGERED_BY", toKey: "trigger:schedule" },
        { rel: "TRIGGERED_BY", toKey: "trigger:schedule" },
      ]),
    ).toEqual(["envg:B", "envg:A", "trigger:schedule"]);
  });

  it("returns an empty list for no edges", () => {
    expect(graphTargets([])).toEqual([]);
  });
});

describe("weightedJaccard", () => {
  it("is 1 for identical sets and 0 for disjoint ones", () => {
    expect(weightedJaccard(INPUT, [...INPUT])).toBe(1);
    expect(weightedJaccard([A], [B])).toBe(0);
  });

  it("is 0, not NaN, when both sides are empty", () => {
    expect(weightedJaccard([], [])).toBe(0);
  });

  it("is 0 when one side is empty", () => {
    expect(weightedJaccard([], INPUT)).toBe(0);
    expect(weightedJaccard(INPUT, [])).toBe(0);
  });

  it("weighs a shared trigger 0.5 and any other key 1", () => {
    // shared {schedule} = 0.5; union {schedule, A} = 0.5 + 1.
    expect(weightedJaccard([SCHEDULE, A], [SCHEDULE])).toBeCloseTo(0.5 / 1.5);
    // shared {A} = 1; union {schedule, A} = 0.5 + 1.
    expect(weightedJaccard([SCHEDULE, A], [A])).toBeCloseTo(1 / 1.5);
    // a trigger alone against a non-trigger key shares nothing.
    expect(weightedJaccard([SCHEDULE], [A])).toBe(0);
  });

  it("ignores repeated keys within one side", () => {
    expect(weightedJaccard([A, A, B], [A, B])).toBe(1);
  });
});

describe("rankExamples", () => {
  it("R1: ranks a graph-sharing document above a BM25-first one that shares nothing", () => {
    // X: BM25 rank 1, no shared targets. Z: BM25 rank 2, none. Y: BM25 rank 3, shares A, B, S.
    const archive = [doc("X"), doc("Z"), doc("Y", [A, B, S], "process:y")];

    const names = rankExamples({
      bm25Names: ["X", "Z", "Y"],
      inputKey: "process:input",
      inputTargets: INPUT,
      archive,
      ownName: "Own process",
      limit: 3,
    });

    expect(names.indexOf("Y")).toBeGreaterThanOrEqual(0);
    expect(names.indexOf("Y")).toBeLessThan(names.indexOf("X"));
    // Y = 0.5 × 1/3 + 0.5 × 1 = 2/3, X = 0.5 × 1 + 0 = 1/2, Z = 0.5 × 1/2 = 1/4.
    expect(names).toEqual(["Y", "X", "Z"]);
  });

  it("R2: never returns a twin (same processKey as the input), even when it ranks first", () => {
    const archive = [doc("Twin under another name", INPUT, "process:input"), doc("Other", [A])];

    const names = rank({ bm25Names: ["Twin under another name", "Other"], archive });

    expect(names).toEqual(["Other"]);
  });

  it("R2: drops a twin that only the archive knows about (no BM25 hit)", () => {
    const archive = [doc("Twin", INPUT, "process:input"), doc("Other", [A])];

    expect(rank({ bm25Names: [], archive })).toEqual(["Other"]);
  });

  it("excludes the own document case-insensitively and ignoring surrounding spaces", () => {
    const archive = [doc("Own process", INPUT), doc("Other", [A])];

    expect(rank({ bm25Names: ["own PROCESS", "Other"], archive, ownName: "  Own Process " })).toEqual(["Other"]);
  });

  it("does not treat documents without a processKey as twins when the input has a key", () => {
    const archive = [doc("Keyless", INPUT, null)];

    expect(rank({ bm25Names: [], archive, inputKey: "process:input" })).toEqual(["Keyless"]);
  });

  it("applies no twin exclusion when the input has no processKey", () => {
    const archive = [doc("Keyed", INPUT, "process:someone-else")];

    expect(rank({ bm25Names: [], archive, inputKey: null })).toEqual(["Keyed"]);
  });

  it("with no input targets, falls back to BM25 order without NaN", () => {
    const archive = [doc("A1", [A]), doc("B1", [B])];

    expect(rank({ bm25Names: ["B1", "A1"], archive, inputTargets: [], inputKey: null })).toEqual(["B1", "A1"]);
  });

  it("returns a graph-only candidate that is absent from BM25", () => {
    const archive = [doc("Graph only", INPUT)];

    expect(rank({ bm25Names: [], archive })).toEqual(["Graph only"]);
  });

  it("returns only candidates with a score above 0", () => {
    const archive = [doc("Unrelated", [B]), doc("Silent", [])];

    expect(rank({ bm25Names: ["Lonely"], archive, inputTargets: [A], limit: 10 })).toEqual(["Lonely"]);
    expect(rank({ bm25Names: [], archive, inputTargets: [A], limit: 10 })).toEqual([]);
  });

  it("returns at most limit names, and none for a zero or negative limit", () => {
    const bm25Names = ["P1", "P2", "P3", "P4"];
    expect(rank({ bm25Names, limit: 2 })).toEqual(["P1", "P2"]);
    expect(rank({ bm25Names, limit: 0 })).toEqual([]);
    expect(rank({ bm25Names, limit: -1 })).toEqual([]);
  });

  it("returns every scored candidate when limit exceeds the candidate count", () => {
    expect(rank({ bm25Names: ["P1", "P2"], limit: 50 })).toEqual(["P1", "P2"]);
  });

  it("breaks score ties by BM25 order: a BM25 hit beats an equal graph-only candidate", () => {
    // P1 scores 0.5 × 1 = 0.5; G (absent from BM25, full overlap) scores 0.5 × 1 = 0.5.
    const archive = [doc("G", INPUT)];

    expect(rank({ bm25Names: ["P1"], archive, limit: 3 })).toEqual(["P1", "G"]);
  });

  it("breaks score ties by name when neither candidate is in BM25", () => {
    const archive = [doc("Beta", INPUT), doc("Alpha", INPUT)];

    expect(rank({ bm25Names: [], archive, limit: 2 })).toEqual(["Alpha", "Beta"]);
  });

  it("uses the 0-based index as passed, without re-ranking after excluding the own document", () => {
    // Own sits at index 0; Second keeps rank index 1 even though it is now first in the output.
    const names = rank({ bm25Names: ["Own process", "Second", "Third"], archive: [] });

    expect(names).toEqual(["Second", "Third"]);
  });

  it("keeps the first occurrence of a repeated BM25 name", () => {
    expect(rank({ bm25Names: ["P1", "P2", "P1"], archive: [], limit: 5 })).toEqual(["P1", "P2"]);
  });

  it("ranks a triggered document with the same trigger above one that shares nothing", () => {
    const archive = [doc("Scheduled", [SCHEDULE]), doc("Other", [B])];

    expect(rank({ bm25Names: [], archive, inputTargets: [SCHEDULE, A], limit: 2 })).toEqual(["Scheduled"]);
  });

  it("does not let dynamic targets make two documents similar", () => {
    const inputTargets = graphTargets([{ rel: "CALLS_HTTP", toKey: "dynamic:http" }]);
    const archive = [doc("Dynamic twin", graphTargets([{ rel: "CALLS_HTTP", toKey: "dynamic:http" }]))];

    expect(rank({ bm25Names: [], archive, inputTargets })).toEqual([]);
  });
});

describe("archiveProcesses", () => {
  it("gives each document the similarity targets of its processKey, shared with its twins", () => {
    const processes = archiveProcesses({
      docs: [
        { name: "Original", processKey: "process:p" },
        { name: "Twin", processKey: "process:p" },
        { name: "No graph", processKey: null },
        { name: "Keyed, no edges", processKey: "process:empty" },
      ],
      edges: [
        { processKey: "process:p", rel: "USES_ENV_GROUP", toKey: "envg:A" },
        { processKey: "process:p", rel: "USES_ENV_GROUP", toKey: "envg:A" },
        { processKey: "process:p", rel: "ERROR_HANDLER", toKey: "process:errors" },
        { processKey: "process:p", rel: "CALLS_HTTP", toKey: "dynamic:http" },
      ],
    });

    expect(processes).toEqual([
      { name: "Original", processKey: "process:p", targets: ["envg:A"] },
      { name: "Twin", processKey: "process:p", targets: ["envg:A"] },
      { name: "No graph", processKey: null, targets: [] },
      { name: "Keyed, no edges", processKey: "process:empty", targets: [] },
    ]);
  });
});

describe("bm25ExampleNames (today's rule)", () => {
  it("takes the first distinct names in hit order, skipping the own document", () => {
    expect(bm25ExampleNames(["A", "Own", "A", "B", "C", "D"], "own", 3)).toEqual(["A", "B", "C"]);
  });

  it("returns fewer names when the hits run out, and none for a zero limit", () => {
    expect(bm25ExampleNames(["A"], "Own", 3)).toEqual(["A"]);
    expect(bm25ExampleNames(["A", "B"], "Own", 0)).toEqual([]);
  });
});

describe("exampleFit", () => {
  const archive = [doc("Twin", INPUT, "process:input"), doc("Partial", [A]), doc("Plain", [])];

  it("averages the weighted Jaccard over the examples and reports a twin", () => {
    const fit = exampleFit({ inputKey: "process:input", inputTargets: INPUT, names: ["Twin", "Partial"], archive });

    // Twin = 1, Partial = |{A}| / |{A, B, S}| = 1/3; mean = 2/3.
    expect(fit.jaccard).toBeCloseTo(2 / 3);
    expect(fit.hasTwin).toBe(true);
  });

  it("reports no twin when the input has no processKey", () => {
    const fit = exampleFit({ inputKey: null, inputTargets: INPUT, names: ["Twin"], archive });

    expect(fit).toEqual({ jaccard: 1, hasTwin: false });
  });

  it("is zero for an empty example list", () => {
    expect(exampleFit({ inputKey: "process:input", inputTargets: INPUT, names: [], archive })).toEqual({
      jaccard: 0,
      hasTwin: false,
    });
  });

  it("counts a name that is not in the archive as zero", () => {
    const fit = exampleFit({ inputKey: null, inputTargets: INPUT, names: ["Missing", "Twin"], archive });

    expect(fit.jaccard).toBeCloseTo(0.5);
  });
});
