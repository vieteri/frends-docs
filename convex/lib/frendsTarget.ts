/**
 * T080 — the Frends environment a draft is written for (SPEC-frends-export, answer "Target
 * environment"). Pure: reads archive single-export objects (documents.bpmn parsed).
 */
import type { FrendsTarget } from "./frendsTypes";

/** The complete build values of an archive export, or null when any of the three is missing. */
export function targetOf(exported: unknown): FrendsTarget | null {
  if (typeof exported !== "object" || exported === null || Array.isArray(exported)) return null;
  const record = exported as Record<string, unknown>;
  const { frendsVersion, processExecutionVersion, targetFramework } = record;
  if (typeof frendsVersion !== "string" || frendsVersion.trim() === "") return null;
  if (typeof processExecutionVersion !== "string" || processExecutionVersion.trim() === "") return null;
  if (typeof targetFramework !== "string" || targetFramework.trim() === "") return null;
  return { frendsVersion, processExecutionVersion, targetFramework };
}

function keyOf(target: FrendsTarget): string {
  return `${target.frendsVersion}|${target.processExecutionVersion}|${target.targetFramework}`;
}

/**
 * The most common complete target among the preferred exports (processes serving the API); when
 * none of them has one, the most common among the others. Ties go to the first seen. Null when none.
 */
export function chooseTarget(preferred: unknown[], others: unknown[]): FrendsTarget | null {
  for (const group of [preferred, others]) {
    const counts = new Map<string, { target: FrendsTarget; count: number }>();
    for (const exported of group) {
      const target = targetOf(exported);
      if (target === null) continue;
      const entry = counts.get(keyOf(target));
      if (entry) entry.count += 1;
      else counts.set(keyOf(target), { target, count: 1 });
    }
    let best: { target: FrendsTarget; count: number } | null = null;
    for (const entry of counts.values()) if (best === null || entry.count > best.count) best = entry;
    if (best !== null) return best.target;
  }
  return null;
}

/**
 * True when an archive export was made in the target environment: same Frends version and target
 * framework. (Exports in the single-file format carry no ProcessExecutionVersion, so it is not compared.)
 */
export function inEnvironment(exported: unknown, target: FrendsTarget): boolean {
  if (typeof exported !== "object" || exported === null || Array.isArray(exported)) return false;
  const record = exported as Record<string, unknown>;
  return record.frendsVersion === target.frendsVersion && record.targetFramework === target.targetFramework;
}

/** True when an exposed route ("/api/v1/x/y") lies under one of the API's base paths (normalised, lower case). */
export function routeUnderBasePaths(route: string, basePaths: string[]): boolean {
  const path = route.trim().toLowerCase().replace(/\/+$/, "");
  return basePaths.some((base) => {
    const prefix = base.trim().toLowerCase().replace(/\/+$/, "");
    return prefix !== "" && (path === prefix || path.startsWith(`${prefix}/`));
  });
}

/**
 * T084 — the best-known target when no export has all three build values: the most common
 * (FrendsVersion, TargetFramework) pair among the exports, with the most common
 * ProcessExecutionVersion seen alongside it (null when none). Null when no export has both.
 * Values stay as the archive wrote them; anything unknown stays null and the export check reports it.
 */
export function partialTarget(exports: unknown[]): FrendsTarget | null {
  const pairs = new Map<string, { frendsVersion: string; targetFramework: string; count: number; pev: Map<string, number> }>();
  for (const exported of exports) {
    if (typeof exported !== "object" || exported === null || Array.isArray(exported)) continue;
    const record = exported as Record<string, unknown>;
    const { frendsVersion, targetFramework, processExecutionVersion } = record;
    if (typeof frendsVersion !== "string" || frendsVersion === "" || typeof targetFramework !== "string" || targetFramework === "") continue;
    const key = `${frendsVersion}|${targetFramework}`;
    const entry = pairs.get(key) ?? { frendsVersion, targetFramework, count: 0, pev: new Map<string, number>() };
    entry.count += 1;
    if (typeof processExecutionVersion === "string" && processExecutionVersion !== "") {
      entry.pev.set(processExecutionVersion, (entry.pev.get(processExecutionVersion) ?? 0) + 1);
    }
    pairs.set(key, entry);
  }
  let best: { frendsVersion: string; targetFramework: string; count: number; pev: Map<string, number> } | null = null;
  for (const entry of pairs.values()) if (best === null || entry.count > best.count) best = entry;
  if (best === null) return null;
  let pev: string | null = null;
  let pevCount = 0;
  for (const [value, count] of best.pev) if (count > pevCount) [pev, pevCount] = [value, count];
  return { frendsVersion: best.frendsVersion, processExecutionVersion: pev, targetFramework: best.targetFramework };
}
