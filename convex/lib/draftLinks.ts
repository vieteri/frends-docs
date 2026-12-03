/**
 * T084 — fills a draft's dependency metadata from the archive (user, 2026-12-02: "use the same linked
 * tasks and subprocesses which have been used in the imported processes"). Pure.
 *
 * - Task packages (`linkedTasks`): an entry for each task the draft uses, from any archived export
 *   that lists that task GUID (task GUIDs belong to one Frends tenant).
 * - Subprocess links (`linkedSubprocesses`): name and `manualTriggersJson` for each subprocess the
 *   draft calls, from any archived export that links it; failing that, the parameter list comes from
 *   the subprocess's own archived export: `ManualTriggersJson` is its `manualTrigger` array as compact
 *   JSON (measured byte-equal on genuine exports).
 * - Build values: only those the draft lacks, from the given target; null stays null.
 * Nothing is invented: what no export knows is left out, and validateFrendsBundle reports it.
 */
import { TASK_REF, type FrendsTarget, type LinkedSubprocessRef, type LinkedTaskRef } from "./frendsTypes";

type Json = Record<string, unknown>;

function isRecord(value: unknown): value is Json {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function elementsOf(exported: Json): Json[] {
  return Array.isArray(exported.elementParameters) ? exported.elementParameters.filter(isRecord) : [];
}

/** Task GUIDs (lower case) and subprocess GUIDs a single export uses, in element order. */
export function dependenciesOfSingle(single: Json): { taskGuids: string[]; subprocessGuids: string[] } {
  const taskGuids: string[] = [];
  const subprocessGuids: string[] = [];
  for (const element of elementsOf(single)) {
    const selected = text(element.selectedTypeId);
    if (element.type === "Task" || element.type === "TestTask") {
      const match = selected.match(TASK_REF);
      if (match && !taskGuids.includes(match[1]!.toLowerCase())) taskGuids.push(match[1]!.toLowerCase());
    }
    if (element.type === "CallActivity" && selected !== "" && !subprocessGuids.some((g) => g.toLowerCase() === selected.toLowerCase())) {
      subprocessGuids.push(selected);
    }
  }
  return { taskGuids, subprocessGuids };
}

function completeTask(ref: unknown): LinkedTaskRef | null {
  if (!isRecord(ref)) return null;
  const out = {
    id: text(ref.id).toLowerCase(),
    packageId: text(ref.packageId),
    packageVersion: text(ref.packageVersion),
    name: text(ref.name),
    frameworkIdentifier: text(ref.frameworkIdentifier),
  };
  return Object.values(out).every((value) => value !== "") ? out : null;
}

/** The first complete `linkedTasks` entry for this GUID among the exports (the draft's own first). */
function findTask(guid: string, sources: Json[]): LinkedTaskRef | null {
  for (const source of sources) {
    for (const ref of Array.isArray(source.linkedTasks) ? source.linkedTasks : []) {
      const task = completeTask(ref);
      if (task && task.id === guid) return task;
    }
  }
  return null;
}

/** Name and manual-trigger list of a subprocess, from link entries first, then from its own export. */
function findSubprocess(guid: string, sources: Json[]): LinkedSubprocessRef | null {
  const wanted = guid.toLowerCase();
  let name = "";
  let manualTriggersJson: string | undefined;
  for (const source of sources) {
    for (const ref of Array.isArray(source.linkedSubprocesses) ? source.linkedSubprocesses : []) {
      if (!isRecord(ref) || text(ref.uniqueIdentifier).toLowerCase() !== wanted) continue;
      if (name === "") name = text(ref.name);
      if (manualTriggersJson === undefined && typeof ref.manualTriggersJson === "string") manualTriggersJson = ref.manualTriggersJson;
    }
  }
  if (manualTriggersJson === undefined || name === "") {
    const own = sources.find((source) => text(source.uniqueIdentifier).toLowerCase() === wanted);
    if (own) {
      if (name === "") name = text(own.name);
      if (manualTriggersJson === undefined && Array.isArray(own.manualTrigger)) manualTriggersJson = JSON.stringify(own.manualTrigger);
    }
  }
  if (name === "") return null;
  return { name, uniqueIdentifier: guid, ...(manualTriggersJson === undefined ? {} : { manualTriggersJson }) };
}

/**
 * The draft single export with its links and missing build values filled from the archive exports.
 * Returns a new object; the input is not changed.
 */
export function resolveDraftLinks(single: Json, archive: unknown[], target: FrendsTarget | null): Json {
  const sources = [single, ...archive.filter(isRecord)];
  const { taskGuids, subprocessGuids } = dependenciesOfSingle(single);
  const linkedTasks = taskGuids.flatMap((guid) => {
    const task = findTask(guid, sources);
    return task ? [task] : [];
  });
  const linkedSubprocesses = subprocessGuids.flatMap((guid) => {
    const link = findSubprocess(guid, sources);
    return link ? [link] : [];
  });
  const out: Json = { ...single, linkedTasks, linkedSubprocesses };
  if (target) {
    for (const key of ["frendsVersion", "processExecutionVersion", "targetFramework"] as const) {
      if (typeof out[key] !== "string" || out[key] === "") out[key] = target[key];
    }
  }
  return out;
}
