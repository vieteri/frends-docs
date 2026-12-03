// @vitest-environment node
/**
 * Opt-in calibration against genuine Frends exports (S1). Set FRENDS_REFERENCE_EXPORT to one or more
 * bundle file paths, colon-separated; without it this file does nothing. The files are customer data:
 * the assertions and logs use issue codes and counts only, never messages, paths or values.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { validateFrendsBundle } from "./frendsValidate";
import type { BundleIssue } from "./frendsTypes";

const paths = (process.env.FRENDS_REFERENCE_EXPORT ?? "").split(":").filter((path) => path !== "");

function countByCode(issues: BundleIssue[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const issue of issues) counts[issue.code] = (counts[issue.code] ?? 0) + 1;
  return counts;
}

describe.skipIf(paths.length === 0)("genuine Frends exports (FRENDS_REFERENCE_EXPORT)", () => {
  paths.forEach((path, index) => {
    it(`export ${index + 1} has no validation errors`, () => {
      const result = validateFrendsBundle(readFileSync(path, "utf8"));
      const errors = result.issues.filter((issue) => issue.severity === "error");
      const warnings = result.issues.filter((issue) => issue.severity === "warning");
      console.log(
        `genuine export ${index + 1}: ${result.processCount} processes, ${errors.length} errors, ${warnings.length} warnings`,
        JSON.stringify(countByCode(warnings)),
      );
      // Counts by code, not the issues: messages name customer ids and keys.
      expect(countByCode(errors)).toEqual({});
      expect(result.ok).toBe(true);
    });
  });
});
