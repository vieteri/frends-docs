// @vitest-environment node
/**
 * Opt-in calibration of the port against genuine Frends exports (S1). Set FRENDS_REFERENCE_EXPORT to one
 * or more bundle file paths, colon-separated; without it this file does nothing. The files are customer
 * data: assertions and logs use counts and issue codes only, never messages, names, ids or paths, and a
 * caught exception's text is never printed (it can embed source text).
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { MAX_PORT_EDITS, type PortEdit, type PortTarget } from "./apiTypes";
import { buildBundle, parseFrendsUpload } from "./frendsBundle";
import { validateFrendsBundle } from "./frendsValidate";
import { applyPort, portOutline } from "./processPort";

const paths = (process.env.FRENDS_REFERENCE_EXPORT ?? "").split(":").filter((path) => path !== "");

const NO_HTTP_TRIGGER = "The base process has no HTTP trigger to retarget";
const sampleTarget: PortTarget = {
  name: "Sample Port",
  description: "A sample endpoint ported from an archived process.",
  method: "POST",
  basePath: "/api/v1/sample",
  path: "/ported/{id}",
  openApiDocument: JSON.stringify({ openapi: "3.0.1", info: { title: "Sample", version: "1.0.0" }, servers: [{ url: "https://api.example.com/api/v1/sample" }], paths: { "/ported/{id}": { post: { responses: { "200": { description: "OK" } } } } } }, null, 2),
  uniqueIdentifier: "11111111-2222-4333-8444-555555555555",
  modified: "2026-12-02T10:00:00.000",
};

type Json = Record<string, unknown>;

function errorCodes(processJson: string): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const issue of validateFrendsBundle(buildBundle([processJson])).issues) {
    if (issue.severity === "error") counts[issue.code] = (counts[issue.code] ?? 0) + 1;
  }
  return counts;
}

function singlesOf(path: string): Json[] {
  const parsed = parseFrendsUpload(readFileSync(path, "utf8"));
  if (!parsed.ok) throw new Error("export does not parse");
  return parsed.processes.map((process) => JSON.parse(process.processJson) as Json);
}

/** Edits that set every editable, untruncated, non-empty value of the outline to what it already is (never a name: the BPMN is rewritten). */
function identityEdits(single: Json): PortEdit[] {
  const edits: PortEdit[] = [];
  for (const item of portOutline(single)) {
    for (const field of item.editable) {
      if (field === "name" || field === "parameter") continue;
      const value = item.values[field];
      if (value === undefined || value === "" || value.endsWith("…")) continue;
      edits.push({ elementId: item.id, field, value, reason: "identity" });
    }
    for (const [key, value] of Object.entries(item.values)) {
      if (!key.startsWith("parameter:") || value === "" || value.endsWith("…")) continue;
      edits.push({ elementId: item.id, field: "parameter", parameterName: key.slice("parameter:".length), value, reason: "identity" });
    }
  }
  return edits;
}

function batches<T>(list: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let at = 0; at < list.length; at += size) out.push(list.slice(at, at + size));
  return out;
}

/** The base ported with no edits, or null when it has no HTTP trigger (the one expected throw; any other error propagates). */
function portedOrNull(single: Json): ReturnType<typeof applyPort> | null {
  try {
    return applyPort(single, sampleTarget, []);
  } catch (error) {
    if (error instanceof Error && error.message === NO_HTTP_TRIGGER) return null;
    throw new Error("applyPort failed with an unexpected error");
  }
}

describe.skipIf(paths.length === 0)("port against genuine Frends exports (FRENDS_REFERENCE_EXPORT)", () => {
  paths.forEach((path, index) => {
    it(`export ${index + 1}: every process ports with no edits and 0 validation errors`, () => {
      const singles = singlesOf(path);
      let ported = 0;
      let withoutHttpTrigger = 0;
      let crashed = 0;
      let outlined = 0;
      const codes: Record<string, number> = {};
      for (const single of singles) {
        try {
          outlined += portOutline(single).length;
          const result = portedOrNull(single);
          if (result === null) {
            withoutHttpTrigger += 1;
            continue;
          }
          ported += 1;
          for (const [code, count] of Object.entries(errorCodes(result.processJson))) codes[code] = (codes[code] ?? 0) + count;
        } catch {
          crashed += 1; // the text of the error is never printed: it can embed source text
        }
      }
      console.log(
        `genuine port ${index + 1}: ${singles.length} processes, ${ported} ported, ${withoutHttpTrigger} without an HTTP trigger, ${crashed} crashed, ${outlined} outline items, errors by code`,
        JSON.stringify(codes),
      );
      expect(crashed).toBe(0);
      expect(ported).toBeGreaterThan(0);
      expect(ported + withoutHttpTrigger).toBe(singles.length);
      expect(codes).toEqual({});
    });

    it(`export ${index + 1}: setting each editable value to itself changes nothing and every such edit is accepted`, () => {
      let checked = 0;
      let edited = 0;
      let rejected = 0;
      let changed = 0;
      const rejectedByField: Record<string, number> = {};
      for (const single of singlesOf(path)) {
        const plain = portedOrNull(single);
        if (plain === null) continue; // no HTTP trigger: counted by the test above
        checked += 1;
        // Every element, in batches of the most edits one port takes.
        for (const batch of batches(identityEdits(single), MAX_PORT_EDITS)) {
          const result = applyPort(single, sampleTarget, batch);
          edited += result.applied.length;
          rejected += result.rejected.length;
          for (const entry of result.rejected) rejectedByField[entry.field] = (rejectedByField[entry.field] ?? 0) + 1;
          if (result.processJson !== plain.processJson) changed += 1;
        }
      }
      console.log(
        `genuine identity edits ${index + 1}: ${checked} processes, ${edited} applied, ${rejected} rejected by field`,
        JSON.stringify(rejectedByField),
        `${changed} batches changed the copy`,
      );
      expect(checked).toBeGreaterThan(0);
      expect(rejected).toBe(0);
      expect(changed).toBe(0);
    });

    it(`export ${index + 1}: renaming every element to its own name keeps 0 validation errors`, () => {
      let renamed = 0;
      let rejected = 0;
      const codes: Record<string, number> = {};
      for (const single of singlesOf(path)) {
        if (portedOrNull(single) === null) continue;
        const edits: PortEdit[] = portOutline(single)
          .filter((item) => item.editable.includes("name") && item.values.name !== undefined && !item.values.name.endsWith("…"))
          .map((item) => ({ elementId: item.id, field: "name", value: item.values.name!, reason: "identity" }));
        // One port per batch: every batch's copy must validate on its own.
        for (const batch of batches(edits, MAX_PORT_EDITS)) {
          const result = applyPort(single, sampleTarget, batch);
          renamed += result.applied.length;
          rejected += result.rejected.length;
          for (const [code, count] of Object.entries(errorCodes(result.processJson))) codes[code] = (codes[code] ?? 0) + count;
        }
      }
      console.log(`genuine renames ${index + 1}: ${renamed} names set, ${rejected} rejected, errors by code`, JSON.stringify(codes));
      expect(renamed).toBeGreaterThan(0);
      expect(rejected).toBe(0);
      expect(codes).toEqual({});
    });
  });
});
