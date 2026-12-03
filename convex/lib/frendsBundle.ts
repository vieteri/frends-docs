/**
 * T051 — pure reader for Frends process files (SPEC-api-processes answers 7–8). Accepts a
 * single-process export (camelCase: name, bpmn, elementParameters[] with string `type`), a
 * multi-process export ("bundle": { Version, Processes[], LinkedTasks, LinkedSubProcess } with
 * PascalCase fields, `ElementParameters` as a JSON string and numeric element `Type`), or one
 * PascalCase process object without the bundle wrapper, and turns every process into the
 * single-export shape the app stores. No Convex or Node imports.
 */
import { parseExposedRoute } from "./endpointMatch";
import type { ExposedRoute, UploadParse, UploadedProcess } from "./apiTypes";
import { extractGraph } from "./graphExtract";
import {
  BUNDLE_VERSION,
  CALL_ACTIVITY_TYPE,
  ELEMENT_KEYS,
  ENV_REF,
  LOCAL_CALL,
  TASK_ELEMENT_TYPES,
  TASK_REF,
  type LinkedSubprocessRef,
  type LinkedTaskRef,
} from "./frendsTypes";

/** Bundle element `Type` numbers → single-export type names (seen in real exports). */
export const ELEMENT_TYPE_NAMES: Readonly<Record<number, string>> = {
  0: "Start",
  1: "Task",
  2: "Decision",
  4: "ConditionBranch",
  5: "Return",
  6: "Throw",
  7: "CallActivity",
  8: "SubProcess",
  12: "Expression",
  13: "SubProcessStartNode",
  14: "Catch",
  19: "TestTask",
};

/** Type name → bundle `Type` number: the reverse of ELEMENT_TYPE_NAMES. */
const ELEMENT_TYPE_CODES: ReadonlyMap<string, number> = new Map(
  Object.entries(ELEMENT_TYPE_NAMES).map(([code, name]) => [name, Number(code)]),
);

/** BPMN tag (local name, after `bpmn2:`) → single-export type name, used when `Type` gives no name. */
const BPMN_TYPE_NAMES: ReadonlyMap<string, string> = new Map([
  ["startEvent", "Start"],
  ["endEvent", "Return"],
  ["task", "Task"],
  ["scriptTask", "Expression"],
  ["exclusiveGateway", "Decision"],
  ["inclusiveGateway", "InclusiveGateway"],
  ["sequenceFlow", "ConditionBranch"],
  ["intermediateThrowEvent", "Throw"],
  ["intermediateCatchEvent", "Catch"],
  ["callActivity", "CallActivity"],
  ["subProcess", "SubProcess"],
]);

/** Start types that expose an HTTP route; their triggers are generated for drafts without `triggers`. */
const HTTP_TRIGGER_TYPES: readonly string[] = ["HttpApiTrigger", "HttpTrigger"];

type Json = Record<string, unknown>;

/** Reads an uploaded file's text. Never throws. */
export function parseFrendsUpload(text: string): UploadParse {
  const parsed = readJson(text);
  if (!parsed.ok) return { ok: false, reason: "not_json" };
  const root = parsed.value;
  if (!isRecord(root)) return { ok: false, reason: "not_frends" };

  if (Array.isArray(root.elementParameters)) {
    return { ok: true, format: "single", processes: [uploadedFrom(root, stripBom(text))] };
  }
  if (Array.isArray(root.Processes)) return parseBundle(root, root.Processes);
  if (isPascalProcess(root)) {
    const single = bundleProcessToSingle(root, undefined);
    if (single === null) return { ok: false, reason: "empty" };
    return { ok: true, format: "single", processes: [uploadedFrom(single, JSON.stringify(single))] };
  }
  return { ok: false, reason: "not_frends" };
}

/**
 * One bundle process → single-export object (see the module comment); null if it has no elements.
 * T078 — also keeps what Frends needs to export it again: the build fields (`frendsVersion`,
 * `processExecutionVersion`, `targetFramework`, assembly and package names, versions, `modified`) and
 * the dependency metadata (`linkedTasks`, `linkedSubprocesses` with their manual-trigger lists).
 */
export function bundleProcessToSingle(
  process: Record<string, unknown>,
  linkedSubProcess: unknown,
  linkedTasks?: unknown,
): Record<string, unknown> | null {
  const elements = pascalElementsOf(process.ElementParameters);
  if (elements === null) return null;
  const bpmn = textOf(process.Bpmn);
  const uniqueIdentifier = textOf(process.UniqueIdentifier).trim();
  return {
    name: textOf(process.Name).trim(),
    description: textOf(process.Description).trim(),
    uniqueIdentifier,
    version: typeof process.Version === "number" ? process.Version : 1,
    isSubprocess: process.IsSubprocess === true,
    tags: listOf(process.Tags),
    requiredEnvironmentVariables: listOf(process.RequiredEnvironmentVariables),
    bpmn,
    triggers: arrayOrEmpty(process.TriggersJson),
    linkedSubprocesses: linkedSubprocessesOf(linkedSubProcess, uniqueIdentifier),
    linkedTasks: linkedTasksOf(linkedTasks, uniqueIdentifier),
    ...buildFieldsOf(process),
    elementParameters: elements.map((element) => convertElement(element, bpmn)),
  };
}

/** The bundle's process-level build fields, camelCased; only those present with their genuine type. */
function buildFieldsOf(process: Json): Json {
  const out: Json = {};
  for (const key of ["Modified", "Modifier", "AssemblyName", "PackageId", "PackageVersion", "ProcessExecutionVersion", "FrendsVersion", "TargetFramework", "GraphJson"]) {
    if (typeof process[key] === "string") out[lowerFirst(key)] = process[key];
  }
  for (const key of ["MajorVersion", "MinorVersion"]) {
    if (typeof process[key] === "number") out[lowerFirst(key)] = process[key];
  }
  if (typeof process.TagString === "string") out.tagString = process.TagString;
  if (typeof process.IsForMonitoringRule === "boolean") out.isForMonitoringRule = process.IsForMonitoringRule;
  const manual = typeof process.ManualTriggerJson === "string" ? parseJsonOrNull(process.ManualTriggerJson) : null;
  if (Array.isArray(manual)) out.manualTrigger = manual;
  return out;
}

/** Single-export JSON texts → one bundle JSON text (inverse of the reader; used for draft download, S10). */
export function buildBundle(singleExports: string[]): string {
  return buildBundleDetailed(singleExports).text;
}

/** A build field buildBundle wrote by the derivation rule, not from the process itself (unverified). */
export type DerivedField = { uniqueIdentifier: string; field: "AssemblyName" | "PackageId" | "PackageVersion" };

/**
 * T078 — the bundle, plus which build fields were derived. Dependency fields are always computed from
 * the elements (SPEC-frends-export, Calibration): UsedTasksJson, UsedSubprocessesJson,
 * RequiredEnvironmentVariables, PromotedResultVariablesJson. LinkedTasks / LinkedSubProcess entries
 * come from the process's own `linkedTasks` / `linkedSubprocesses`; a dependency without known
 * metadata gets no entry (never an empty one), so validateFrendsBundle reports it.
 */
export function buildBundleDetailed(singleExports: string[]): { text: string; derived: DerivedField[] } {
  const processes: Json[] = [];
  const linkedTasks: Record<string, Json[]> = {};
  const linkedSubProcess: Record<string, Json[]> = {};
  const derived: DerivedField[] = [];
  for (const text of singleExports) {
    const single = readRecord(text);
    if (single === null) continue;
    const uniqueIdentifier = textOf(single.uniqueIdentifier).trim();
    const elements = listOf(single.elementParameters).filter(isRecord).map(toPascalElement);
    const deps = dependenciesOf(elements);

    const tasks = linkedTaskEntries(deps.taskGuids, listOf(single.linkedTasks));
    if (tasks.length > 0) linkedTasks[uniqueIdentifier] = tasks;
    const subprocesses = linkedSubprocessEntries(deps.subprocessGuids, listOf(single.linkedSubprocesses));
    if (subprocesses.length > 0) linkedSubProcess[uniqueIdentifier] = subprocesses;

    const entry = bundleEntry(single, uniqueIdentifier, elements, deps);
    for (const field of ["AssemblyName", "PackageId", "PackageVersion"] as const) {
      if (typeof single[lowerFirst(field)] !== "string" && entry[field] !== null) derived.push({ uniqueIdentifier, field });
    }
    processes.push(entry);
  }
  const text = JSON.stringify(
    { LinkedTasks: linkedTasks, LinkedSubProcess: linkedSubProcess, Version: BUNDLE_VERSION, Processes: processes },
    null,
    2,
  );
  return { text, derived };
}

type Dependencies = {
  /** `/ProcessTask/<GUID>/v<n>` in element order, GUID upper-cased, unique. */
  usedTasks: string[];
  /** Task GUIDs (lower case) in element order, unique. */
  taskGuids: string[];
  /** Subprocess GUIDs as written in SelectedTypeId, in element order, unique. */
  subprocessGuids: string[];
  /** `Group.Name` of every #env reference in the parameters, in order of appearance, unique. */
  envRefs: string[];
  /** Non-null PromoteResultAs values, in element order. */
  promoted: string[];
};

/** What the elements use: tasks, subprocesses, env vars, promoted results. */
function dependenciesOf(elements: Json[]): Dependencies {
  const usedTasks: string[] = [];
  const taskGuids: string[] = [];
  const subprocessGuids: string[] = [];
  const envRefs: string[] = [];
  const promoted: string[] = [];
  const add = (list: string[], value: string) => {
    if (!list.includes(value)) list.push(value);
  };
  for (const element of elements) {
    const selected = textOf(element.SelectedTypeId).trim();
    if ((TASK_ELEMENT_TYPES as readonly unknown[]).includes(element.Type)) {
      const match = selected.match(TASK_REF);
      if (match) {
        add(usedTasks, `/ProcessTask/${match[1]!.toUpperCase()}/v${match[2]}`);
        add(taskGuids, match[1]!.toLowerCase());
      }
    }
    if (element.Type === CALL_ACTIVITY_TYPE && selected !== "") add(subprocessGuids, selected);
    for (const ref of JSON.stringify(element.Parameters ?? null).matchAll(ENV_REF)) add(envRefs, ref[1]!);
    if (typeof element.PromoteResultAs === "string" && element.PromoteResultAs !== "") promoted.push(element.PromoteResultAs);
  }
  return { usedTasks, taskGuids, subprocessGuids, envRefs, promoted };
}

/** `LinkedTasks` entries for the used task GUIDs that have complete metadata; others are left out. */
function linkedTaskEntries(taskGuids: string[], known: unknown[]): Json[] {
  const refs = known.filter(isRecord);
  const entries: Json[] = [];
  for (const guid of taskGuids) {
    const ref = refs.find((candidate) => textOf(candidate.id).trim().toLowerCase() === guid);
    if (!ref) continue;
    const entry = {
      Id: textOf(ref.id).trim().toLowerCase(),
      PackageId: textOf(ref.packageId),
      PackageVersion: textOf(ref.packageVersion),
      Name: textOf(ref.name),
      FrameworkIdentifier: textOf(ref.frameworkIdentifier),
    };
    if (Object.values(entry).every((value) => value !== "")) entries.push(entry);
  }
  return entries;
}

/** `LinkedSubProcess` entries for the called subprocesses whose name and manual-trigger list are known. */
function linkedSubprocessEntries(subprocessGuids: string[], known: unknown[]): Json[] {
  const refs = known.filter(isRecord);
  const entries: Json[] = [];
  for (const guid of subprocessGuids) {
    const ref = refs.find((candidate) => textOf(candidate.uniqueIdentifier).trim().toLowerCase() === guid.toLowerCase());
    if (!ref || textOf(ref.name).trim() === "" || typeof ref.manualTriggersJson !== "string") continue;
    entries.push({ SubProcessName: textOf(ref.name), SubProcessGuid: guid, ManualTriggersJson: ref.manualTriggersJson });
  }
  return entries;
}

/** One bundle process object, keys in Frends' order (frendsTypes.PROCESS_KEYS). */
function bundleEntry(single: Json, uniqueIdentifier: string, elements: Json[], deps: Dependencies): Json {
  const name = textOf(single.name).trim();
  const version = typeof single.version === "number" ? single.version : 1;
  const major = typeof single.majorVersion === "number" ? single.majorVersion : null;
  const minor = typeof single.minorVersion === "number" ? single.minorVersion : null;
  return {
    Name: name,
    Modified: stringOrNull(single.modified),
    Modifier: stringOrNull(single.modifier),
    TagString: stringOrNull(single.tagString),
    Tags: listOf(single.tags),
    Description: textOf(single.description).trim(),
    Version: version,
    UniqueIdentifier: uniqueIdentifier,
    GraphJson: typeof single.graphJson === "string" ? single.graphJson : "",
    Bpmn: textOf(single.bpmn),
    ElementParameters: JSON.stringify(elements),
    ManualTriggerJson: JSON.stringify(listOf(single.manualTrigger)),
    IsSubprocess: single.isSubprocess === true,
    TriggersJson: JSON.stringify(triggersForExport(single, elements)),
    AssemblyName: stringOrNull(single.assemblyName) ?? derivedAssemblyName(name),
    PackageId: stringOrNull(single.packageId) ?? derivedPackageId(name, uniqueIdentifier),
    PackageVersion:
      stringOrNull(single.packageVersion) ?? (major !== null && minor !== null ? `${major}.${minor}.${version}.0` : null),
    UsedTasksJson: JSON.stringify(deps.usedTasks),
    UsedSubprocessesJson: JSON.stringify(Object.fromEntries(deps.subprocessGuids.map((guid) => [guid, [...LOCAL_CALL]]))),
    ProcessExecutionVersion: stringOrNull(single.processExecutionVersion),
    FrendsVersion: stringOrNull(single.frendsVersion),
    TargetFramework: stringOrNull(single.targetFramework),
    RequiredEnvironmentVariables: deps.envRefs,
    PromotedResultVariablesJson: JSON.stringify(deps.promoted),
    MajorVersion: major,
    MinorVersion: minor,
    IsForMonitoringRule: single.isForMonitoringRule === true,
  };
}

/** Derived (unverified): the first 10 lower-case letters/digits of the name; "" when it has none. */
function packagePrefix(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 10);
}

function derivedAssemblyName(name: string): string | null {
  const prefix = packagePrefix(name);
  return prefix === "" ? null : `Frends.ExecutableProcess.frends_${prefix}`;
}

function derivedPackageId(name: string, uniqueIdentifier: string): string | null {
  const prefix = packagePrefix(name);
  const guid = uniqueIdentifier.toLowerCase().replace(/-/g, "");
  return prefix === "" || !/^[0-9a-f]{32}$/.test(guid) ? null : `${prefix}${guid}`;
}

function stringOrNull(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

/** The triggers a bundle carries: the single's own `triggers`, else one per HTTP Start element. */
function triggersForExport(single: Json, elements: Json[]): unknown[] {
  const given = listOf(single.triggers);
  if (given.length > 0) return given;
  return elements
    .filter((element) => element.Type === 0 && HTTP_TRIGGER_TYPES.includes(textOf(element.SelectedTypeId)))
    .map((element) => ({
      $type: textOf(element.SelectedTypeId),
      config: isRecord(element.Parameters) ? element.Parameters : {},
      name: textOf(element.Name),
      id: textOf(element.Id),
      shouldNotLogParameters: null,
    }));
}

/**
 * A single-export element → bundle element: exactly the ELEMENT_KEYS in Frends' order (absent values
 * null, keys the target format does not have dropped), numeric `Type` where the name is known.
 */
function toPascalElement(element: Json): Json {
  const byKey = new Map(Object.entries(element).map(([key, value]) => [upperFirst(key), value]));
  return Object.fromEntries(
    ELEMENT_KEYS.map((key) => [key, key === "Type" ? typeCodeOf(element.type) : (byKey.get(key) ?? null)]),
  );
}

function parseBundle(root: Json, entries: unknown[]): UploadParse {
  const processes: UploadedProcess[] = [];
  for (const entry of entries) {
    if (!isRecord(entry)) continue;
    const single = bundleProcessToSingle(entry, root.LinkedSubProcess, root.LinkedTasks);
    if (single !== null) processes.push(uploadedFrom(single, JSON.stringify(single)));
  }
  if (processes.length === 0) return { ok: false, reason: "empty" };
  return { ok: true, format: "bundle", processes };
}

/** A PascalCase process without the bundle wrapper: `ElementParameters` (string or array) and `Bpmn` present. */
function isPascalProcess(root: Json): boolean {
  return (typeof root.ElementParameters === "string" || Array.isArray(root.ElementParameters)) && "Bpmn" in root;
}

function uploadedFrom(single: Json, processJson: string): UploadedProcess {
  return {
    name: textOf(single.name).trim(),
    description: textOf(single.description).trim(),
    uniqueIdentifier: textOf(single.uniqueIdentifier).trim(),
    isSubprocess: single.isSubprocess === true,
    routes: routesOf(processJson),
    processJson,
  };
}

/** HTTP / HTTP API routes of a process, from its EXPOSES edges. Empty when the graph cannot be read. */
function routesOf(processJson: string): ExposedRoute[] {
  const graph = extractGraph(processJson);
  if (!graph.ok) return [];
  const routes: ExposedRoute[] = [];
  for (const edge of graph.edges) {
    if (edge.rel !== "EXPOSES") continue;
    const route = parseExposedRoute(edge.toLabel);
    if (route !== null) routes.push(route);
  }
  return routes;
}

/** Type name → bundle `Type` number; a name with no number stays a string, a missing type is null. */
function typeCodeOf(type: unknown): unknown {
  if (typeof type !== "string") return type ?? null;
  return ELEMENT_TYPE_CODES.get(type) ?? type;
}

/** A bundle element → single-export element: camelCase keys (values unchanged) and a string `type`. */
function convertElement(element: Json, bpmn: string): Json {
  const converted = Object.fromEntries(
    Object.entries(element).map(([key, value]) => [lowerFirst(key), value]),
  );
  return { ...converted, type: elementTypeOf(element.Type, textOf(element.Id), bpmn) };
}

/**
 * The single-export type of a bundle element: its number's name; else its own string; else the
 * BPMN tag of its id; else "Unknown" plus the number (or "Unknown" alone).
 */
function elementTypeOf(rawType: unknown, id: string, bpmn: string): string {
  if (typeof rawType === "number" && Object.hasOwn(ELEMENT_TYPE_NAMES, rawType)) return ELEMENT_TYPE_NAMES[rawType];
  if (typeof rawType === "string" && rawType !== "") return rawType;
  const mapped = BPMN_TYPE_NAMES.get(bpmnTagOf(bpmn, id));
  if (mapped !== undefined) return mapped;
  return typeof rawType === "number" ? `Unknown${rawType}` : "Unknown";
}

/** The BPMN tag (local name, e.g. "scriptTask") of the element with this id, or "" when none. */
function bpmnTagOf(bpmn: string, id: string): string {
  if (bpmn === "" || id === "") return "";
  const match = bpmn.match(new RegExp(`<bpmn2:(\\w+)[^>]*?\\sid="${escapeRegExp(id)}"`));
  return match?.[1] ?? "";
}

/** `LinkedSubProcess[uniqueIdentifier]` as camelCase refs; [] when the map has no entry. */
function linkedSubprocessesOf(linkedSubProcess: unknown, uniqueIdentifier: string): LinkedSubprocessRef[] {
  if (!isRecord(linkedSubProcess) || !Object.hasOwn(linkedSubProcess, uniqueIdentifier)) return [];
  return listOf(linkedSubProcess[uniqueIdentifier])
    .filter(isRecord)
    .map((entry) => ({
      name: textOf(entry.SubProcessName).trim(),
      uniqueIdentifier: textOf(entry.SubProcessGuid).trim(),
      ...(typeof entry.ManualTriggersJson === "string" ? { manualTriggersJson: entry.ManualTriggersJson } : {}),
    }));
}

/** `LinkedTasks[uniqueIdentifier]` as camelCase refs (GUID lower case); [] when the map has no entry. */
function linkedTasksOf(linkedTasks: unknown, uniqueIdentifier: string): LinkedTaskRef[] {
  if (!isRecord(linkedTasks) || !Object.hasOwn(linkedTasks, uniqueIdentifier)) return [];
  return listOf(linkedTasks[uniqueIdentifier])
    .filter(isRecord)
    .map((entry) => ({
      id: textOf(entry.Id).trim().toLowerCase(),
      packageId: textOf(entry.PackageId),
      packageVersion: textOf(entry.PackageVersion),
      name: textOf(entry.Name),
      frameworkIdentifier: textOf(entry.FrameworkIdentifier),
    }));
}

/** ElementParameters as an array of objects: an array as is, or a JSON string of one. Null when neither. */
function pascalElementsOf(raw: unknown): Json[] | null {
  const list = typeof raw === "string" ? parseJsonOrNull(raw) : raw;
  return Array.isArray(list) ? list.filter(isRecord) : null;
}

function arrayOrEmpty(raw: unknown): unknown[] {
  const value = typeof raw === "string" ? parseJsonOrNull(raw) : raw;
  return Array.isArray(value) ? value : [];
}

/** A single-export JSON text as a plain object, or null when it is not one. */
function readRecord(text: string): Json | null {
  const parsed = readJson(text);
  return parsed.ok && isRecord(parsed.value) ? parsed.value : null;
}

function readJson(text: string): { ok: true; value: unknown } | { ok: false } {
  try {
    return { ok: true, value: JSON.parse(stripBom(text)) };
  } catch {
    return { ok: false };
  }
}

function parseJsonOrNull(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function stripBom(text: string): string {
  return text.replace(/^﻿/, "");
}

function isRecord(value: unknown): value is Json {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function listOf(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function textOf(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function lowerFirst(key: string): string {
  return key.charAt(0).toLowerCase() + key.slice(1);
}

function upperFirst(key: string): string {
  return key.charAt(0).toUpperCase() + key.slice(1);
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
