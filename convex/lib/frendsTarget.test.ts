import { describe, expect, it } from "vitest";
import { chooseTarget, inEnvironment, routeUnderBasePaths, targetOf } from "./frendsTarget";

const A = { frendsVersion: "5.1.0.1", processExecutionVersion: "4.0.0", targetFramework: "net-a" };
const B = { frendsVersion: "5.9.0.1", processExecutionVersion: "4.5.0", targetFramework: "net-b" };

describe("targetOf", () => {
  it("reads the three build values", () => {
    expect(targetOf({ name: "x", ...A })).toEqual(A);
  });
  it("is null when any value is missing, empty or not a string", () => {
    expect(targetOf({ ...A, processExecutionVersion: undefined })).toBeNull();
    expect(targetOf({ ...A, targetFramework: "" })).toBeNull();
    expect(targetOf({ ...A, frendsVersion: 5 })).toBeNull();
    expect(targetOf(null)).toBeNull();
    expect(targetOf([])).toBeNull();
  });
});

describe("chooseTarget", () => {
  it("prefers the processes serving the API over the most common one overall", () => {
    expect(chooseTarget([A], [B, B, B])).toEqual(A);
  });
  it("falls back to the others when no preferred process has complete values", () => {
    expect(chooseTarget([{ name: "old import" }], [B, A, B])).toEqual(B);
  });
  it("takes the most common, ties to the first seen, and null when nothing is complete", () => {
    expect(chooseTarget([A, B, B], [])).toEqual(B);
    expect(chooseTarget([B, A], [])).toEqual(B);
    expect(chooseTarget([{}], [{}])).toBeNull();
  });
});

describe("inEnvironment", () => {
  it("matches on Frends version and target framework only", () => {
    expect(inEnvironment({ frendsVersion: A.frendsVersion, targetFramework: A.targetFramework }, A)).toBe(true);
    expect(inEnvironment({ ...A, targetFramework: "net-b" }, A)).toBe(false);
    expect(inEnvironment({ ...B }, A)).toBe(false);
    expect(inEnvironment(null, A)).toBe(false);
  });
});

describe("routeUnderBasePaths", () => {
  it("matches the base path itself and paths below it, case-insensitively", () => {
    expect(routeUnderBasePaths("/api/v1/Sample/items", ["/api/v1/sample"])).toBe(true);
    expect(routeUnderBasePaths("/api/v1/sample", ["/api/v1/sample/"])).toBe(true);
  });
  it("does not match a sibling prefix or an empty base path", () => {
    expect(routeUnderBasePaths("/api/v1/samples/items", ["/api/v1/sample"])).toBe(false);
    expect(routeUnderBasePaths("/api/v1/sample", [""])).toBe(false);
  });
});
