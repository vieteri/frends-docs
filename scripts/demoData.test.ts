import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { extractGraph } from "../convex/lib/graphExtract";
import { toConvexDocuments, type SupabaseDocRow } from "./supabaseImport.lib";

// The demo archive (T140): fictional Tuuli Retail Oy, loaded by `bun run demo:seed`.
const RAW = readFileSync(new URL("../demo/documents.json", import.meta.url), "utf8");
const rows = JSON.parse(RAW) as SupabaseDocRow[];

/** Every string in the dataset, including the bpmn export text. */
function allStrings(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.flatMap(allStrings);
  if (value !== null && typeof value === "object") return Object.values(value).flatMap(allStrings);
  return [];
}

/** Hosts of every `scheme://host` in a text. The host ends at the first path, port, query, fragment or quote. */
function hostsIn(text: string): string[] {
  return [...text.matchAll(/https?:\/\/([^/\s"'\\?#]+)/gi)].map((m) => m[1].replace(/:\d+$/, "").toLowerCase());
}

/** example.com itself or one of its subdomains. A lookalike such as notexample.com does not pass. */
const isExampleHost = (host: string) => host === "example.com" || host.endsWith(".example.com");

/** An integration id outside the INT901.01 to INT908.01 range of this dataset. */
const OUTSIDE_RANGE = /INT[0-8]\d\d/;

function graphOf(row: SupabaseDocRow) {
  const graph = extractGraph(row.bpmn ?? "");
  if (!graph.ok) throw new Error(`${row.name}: ${graph.reason}`);
  return graph;
}

describe("demo dataset helpers", () => {
  it("accepts example.com and its subdomains and rejects lookalike hosts", () => {
    expect(isExampleHost("example.com")).toBe(true);
    expect(isExampleHost("payroll.example.com")).toBe(true);
    expect(isExampleHost("notexample.com")).toBe(false);
    expect(isExampleHost("example.com.evil.test")).toBe(false);
  });

  it("reads hosts with a port and a path, and ignores text without a scheme", () => {
    expect(hostsIn('"https://api.example.com:8443/v2?key=1"')).toEqual(["api.example.com"]);
    expect(hostsIn("payroll.example.com")).toEqual([]);
  });

  it("flags integration ids outside INT9xx", () => {
    expect(OUTSIDE_RANGE.test("INT901.01")).toBe(false);
    expect(OUTSIDE_RANGE.test("INT812.01")).toBe(true);
  });
});

describe("demo/documents.json", () => {
  it("has 8 rows with unique INT9xx names", () => {
    expect(rows).toHaveLength(8);
    const names = rows.map((row) => row.name);
    expect(new Set(names).size).toBe(8);
    for (const name of names) expect(name).toMatch(/^INT9\d\d\.\d\d /);
  });

  it("converts to 8 Convex documents with the same names", () => {
    const docs = toConvexDocuments(rows);
    expect(docs).toHaveLength(8);
    expect(docs.map((doc) => doc.name).sort()).toEqual(rows.map((row) => row.name).sort());
  });

  it("gives every document the 2.4 environment section, #env references and 60 to 150 lines", () => {
    for (const row of rows) {
      const doc = row.document ?? "";
      expect(doc, row.name).toContain("## 2.4. Ympäristömuuttujat");
      expect(doc, row.name).toMatch(/#env\.\w+\.\w+/);
      const lines = doc.replace(/\n+$/, "").split("\n").length;
      expect(lines, row.name).toBeGreaterThanOrEqual(60);
      expect(lines, row.name).toBeLessThanOrEqual(150);
    }
  });

  it("parses every bpmn export into at least two graph edges", () => {
    for (const row of rows) {
      expect(() => JSON.parse(row.bpmn ?? ""), row.name).not.toThrow();
      expect(graphOf(row).edges.length, row.name).toBeGreaterThanOrEqual(2);
    }
  });

  it("shares at least three env groups, each used by two or more processes", () => {
    const processesByGroup = new Map<string, Set<string>>();
    for (const row of rows) {
      for (const edge of graphOf(row).edges) {
        if (edge.rel !== "USES_ENV_GROUP" || edge.group === undefined) continue;
        const names = processesByGroup.get(edge.group) ?? new Set<string>();
        names.add(row.name);
        processesByGroup.set(edge.group, names);
      }
    }
    const shared = [...processesByGroup].filter(([, names]) => names.size >= 2).map(([group]) => group);
    expect(shared.length, shared.join(", ")).toBeGreaterThanOrEqual(3);
  });

  it("has a subprocess call, and every subprocess or error-handler target is a row in the dataset", () => {
    const keys = new Set(rows.map((row) => graphOf(row).process.key));
    const targets = rows.flatMap((row) =>
      graphOf(row).edges.filter((edge) => edge.rel === "CALLS_SUBPROCESS" || edge.rel === "ERROR_HANDLER"),
    );
    expect(targets.some((edge) => edge.rel === "CALLS_SUBPROCESS")).toBe(true);
    for (const edge of targets) expect(keys.has(edge.toKey), edge.toKey).toBe(true);
  });

  it("gives every process its own uniqueIdentifier", () => {
    const guids = rows.map((row) => JSON.parse(row.bpmn ?? "{}").uniqueIdentifier);
    expect(new Set(guids).size).toBe(8);
  });

  it("keeps every string inside the INT9xx range and every URL host under example.com", () => {
    expect(RAW).not.toMatch(OUTSIDE_RANGE);
    const strings = allStrings(rows);
    for (const text of strings) expect(text).not.toMatch(OUTSIDE_RANGE);
    const hosts = strings.flatMap(hostsIn);
    expect(hosts).toContain("payroll.example.com");
    for (const host of hosts) expect(isExampleHost(host), host).toBe(true);
  });

  it("fills rank, updated_at and description in the documented form", () => {
    for (const row of rows) {
      expect(Number.isInteger(row.rank) && (row.rank ?? 0) >= 6 && (row.rank ?? 0) <= 9, row.name).toBe(true);
      expect(row.updated_at, row.name).toMatch(/^2026-11-\d\dT\d\d:\d\d:\d\dZ$/);
      expect(Number.isNaN(Date.parse(row.updated_at ?? "")), row.name).toBe(false);
      expect(row.description, row.name).toMatch(/\.$/);
      expect((row.description ?? "").match(/[.!?](\s|$)/g) ?? [], row.name).toHaveLength(1);
    }
  });
});
