/**
 * T077 — structural validator for Frends multi-process exports (bundles). Pure: no Convex or Node
 * imports, so the app (draft rows) and the tests share it. A passing result means "structurally
 * consistent with genuine Frends 5.4 exports", never "confirmed importable in Frends".
 * Rules and codes: see ISSUE_CODES and viet/archive/SPEC-frends-export.md (Calibration).
 */
import {
  BPMN_FLOW_NODE_TAGS,
  BUNDLE_KEYS,
  BUNDLE_VERSION,
  CALL_ACTIVITY_TYPE,
  ELEMENT_KEYS,
  ELEMENT_TYPE_TAGS,
  ENV_REF,
  LINKED_SUBPROCESS_KEYS,
  LINKED_TASK_KEYS,
  LOCAL_CALL,
  PROCESS_KEYS,
  TASK_ELEMENT_TYPES,
  TASK_REF,
  TRIGGER_KEYS,
} from "./frendsTypes";
import type { BundleIssue, BundleValidation } from "./frendsTypes";

/** Every code validateFrendsBundle may report, with its severity. */
export const ISSUE_CODES = {
  not_json: "error",
  container_keys: "error",
  bad_version: "error",
  no_processes: "error",
  process_keys: "error",
  field_type: "error",
  null_field: "error",
  nested_json: "error",
  element_keys: "error",
  element_id: "error",
  element_type: "error",
  bpmn_unreadable: "error",
  bpmn_node_without_element: "error",
  element_not_in_bpmn: "error",
  element_tag_mismatch: "error",
  flow_ref: "error",
  task_ref_format: "error",
  used_task_missing: "error",
  used_task_unused: "error",
  linked_task_missing: "error",
  linked_task_unused: "warning",
  linked_task_field: "error",
  subprocess_ref_format: "error",
  used_subprocess_missing: "error",
  used_subprocess_unused: "error",
  used_subprocess_value: "error",
  linked_subprocess_missing: "error",
  linked_subprocess_unused: "warning",
  linked_subprocess_field: "error",
  env_not_required: "error",
  env_required_unused: "error",
  trigger_keys: "error",
  trigger_missing: "error",
  trigger_mismatch: "error",
  promoted_mismatch: "error",
  param_value: "error",
  unknown_mode: "warning",
  unverified_trigger: "warning",
  openapi_document: "error",
  roundtrip: "error",
  internal_error: "error",
} as const;

export type IssueCode = keyof typeof ISSUE_CODES;

type Json = Record<string, unknown>;
type Report = (code: IssueCode, path: string, message: string) => void;

/** `Parameters` modes seen in genuine exports. */
const KNOWN_MODES: readonly string[] = ["csharp", "integer", "json", "select", "text", "toggle"];
/** The one trigger type with a genuine bundle reference. */
const HTTP_API_TRIGGER = "HttpApiTrigger";
const GUID = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;
const NUMERIC_TEXT = /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/;
/** Most roundtrip differences reported per bundle: one bad number can repeat. */
const MAX_ROUNDTRIP_ISSUES = 5;

type FieldKind = "string" | "stringOrNull" | "stringArray" | "integer" | "boolean";

/** Process field → required value type (every key of PROCESS_KEYS). */
const PROCESS_FIELDS: Readonly<Record<(typeof PROCESS_KEYS)[number], FieldKind>> = {
  Name: "string",
  Modified: "string",
  Modifier: "string",
  TagString: "stringOrNull",
  Tags: "stringArray",
  Description: "string",
  Version: "integer",
  UniqueIdentifier: "string",
  GraphJson: "string",
  Bpmn: "string",
  ElementParameters: "string",
  ManualTriggerJson: "string",
  IsSubprocess: "boolean",
  TriggersJson: "string",
  AssemblyName: "string",
  PackageId: "string",
  PackageVersion: "string",
  UsedTasksJson: "string",
  UsedSubprocessesJson: "string",
  ProcessExecutionVersion: "string",
  FrendsVersion: "string",
  TargetFramework: "string",
  RequiredEnvironmentVariables: "stringArray",
  PromotedResultVariablesJson: "string",
  MajorVersion: "integer",
  MinorVersion: "integer",
  IsForMonitoringRule: "boolean",
};

/** Process fields holding JSON text, which must parse. */
const NESTED_FIELDS = [
  "ElementParameters",
  "TriggersJson",
  "ManualTriggerJson",
  "UsedTasksJson",
  "UsedSubprocessesJson",
  "PromotedResultVariablesJson",
] as const;
type NestedField = (typeof NESTED_FIELDS)[number];

/** What each nested field holds once parsed. */
const NESTED_SHAPES: Readonly<Record<NestedField, string>> = {
  ElementParameters: "an array of objects",
  TriggersJson: "an array",
  ManualTriggerJson: "an array",
  UsedTasksJson: "an array of strings",
  UsedSubprocessesJson: "an object of string arrays",
  PromotedResultVariablesJson: "an array of strings",
};

/** Validates bundle JSON text. Never throws. */
export function validateFrendsBundle(text: string): BundleValidation {
  const issues: BundleIssue[] = [];
  const report: Report = (code, path, message) => {
    issues.push({ severity: ISSUE_CODES[code], code, path, message });
  };
  let processCount = 0;
  try {
    processCount = validateText(text, report);
  } catch (error) {
    report("internal_error", "$", `Validator failed: ${error instanceof Error ? error.message : String(error)}`);
  }
  return { ok: !issues.some((issue) => issue.severity === "error"), issues, processCount };
}

/**
 * The bundle with every nested JSON string parsed in place (process `ElementParameters`,
 * `TriggersJson`, `ManualTriggerJson`, `UsedTasksJson`, `UsedSubprocessesJson`,
 * `PromotedResultVariablesJson`, and `LinkedSubProcess` entries' `ManualTriggersJson`). A string
 * that does not parse stays as it is. Null when the text is not a JSON object. Never throws.
 */
export function parseBundleDeep(text: string): Json | null {
  const root = parseJson(text);
  if (!root.ok || !isRecord(root.value)) return null;
  return deepenBundle(root.value);
}

function validateText(text: string, report: Report): number {
  const parsed = parseJson(text);
  if (!parsed.ok) {
    report("not_json", "$", `Not valid JSON: ${parsed.error}`);
    return 0;
  }
  const root = parsed.value;
  if (!isRecord(root)) {
    report("container_keys", "$", `The top level must be an object with keys ${BUNDLE_KEYS.join(", ")}, got ${kindOf(root)}.`);
    return 0;
  }

  checkKeys(root, BUNDLE_KEYS, "", "container_keys", "Bundle", report);
  if (Object.hasOwn(root, "Version") && root.Version !== BUNDLE_VERSION) {
    report("bad_version", "Version", `Version must be "${BUNDLE_VERSION}", got ${JSON.stringify(root.Version)}.`);
  }
  const linkedTasks = checkLinkedMap(root, "LinkedTasks", report);
  const linkedSubprocesses = checkLinkedMap(root, "LinkedSubProcess", report);

  const processes = root.Processes;
  let processCount = 0;
  if (Object.hasOwn(root, "Processes")) {
    if (!Array.isArray(processes) || processes.length === 0) {
      report("no_processes", "Processes", "Processes must be a non-empty array.");
    } else {
      processes.forEach((process, index) => {
        const base = `Processes[${index}]`;
        if (!isRecord(process)) {
          report("field_type", base, `${base} must be an object, got ${kindOf(process)}.`);
          return;
        }
        processCount += 1;
        checkProcess(process, base, linkedTasks, linkedSubprocesses, report);
      });
    }
  }

  checkRoundtrip(deepenBundle(root), report);
  return processCount;
}

/** `LinkedTasks` / `LinkedSubProcess`: an object whose values are arrays. Null when unusable. */
function checkLinkedMap(root: Json, key: "LinkedTasks" | "LinkedSubProcess", report: Report): Json | null {
  if (!Object.hasOwn(root, key)) return null;
  const value = root[key];
  if (!isRecord(value)) {
    report("field_type", key, `${key} must be an object, got ${kindOf(value)}.`);
    return null;
  }
  for (const [guid, list] of Object.entries(value)) {
    if (!Array.isArray(list)) report("field_type", `${key}.${guid}`, `${key}.${guid} must be an array, got ${kindOf(list)}.`);
  }
  return value;
}

// ---------------------------------------------------------------------------------------------
// One process
// ---------------------------------------------------------------------------------------------

/** The parsed nested JSON fields of a process; null when a field is missing or unusable. */
type Nested = {
  elements: Json[] | null;
  triggers: unknown[] | null;
  usedTasks: string[] | null;
  usedSubprocesses: Json | null;
  promoted: string[] | null;
};

function checkProcess(process: Json, base: string, linkedTasks: Json | null, linkedSubprocesses: Json | null, report: Report): void {
  checkKeys(process, PROCESS_KEYS, base, "process_keys", "Process", report);
  checkProcessFields(process, base, report);
  const nested = parseNested(process, base, report);

  const uniqueIdentifier = typeof process.UniqueIdentifier === "string" ? process.UniqueIdentifier : null;
  const bpmn = typeof process.Bpmn === "string" ? process.Bpmn : null;
  const required = stringList(process.RequiredEnvironmentVariables);

  if (nested.elements !== null) checkElements(nested.elements, base, report);
  if (bpmn !== null) checkBpmn(bpmn, nested.elements, base, report);

  if (nested.elements !== null) {
    const refs = checkTaskRefs(nested.elements, base, report);
    if (nested.usedTasks !== null) checkUsedTasks(refs, nested.usedTasks, base, report);
    if (linkedTasks !== null && uniqueIdentifier !== null) checkLinkedTasks(refs, linkedTasks, uniqueIdentifier, base, report);

    const calls = checkSubprocessCalls(nested.elements, base, report);
    if (nested.usedSubprocesses !== null) checkUsedSubprocesses(calls, nested.usedSubprocesses, base, report);
    if (linkedSubprocesses !== null && uniqueIdentifier !== null) {
      checkLinkedSubprocesses(calls, linkedSubprocesses, uniqueIdentifier, base, report);
    }

    if (required !== null) checkEnvironment(nested.elements, required, base, report);
    if (nested.triggers !== null) checkTriggers(nested.elements, nested.triggers, base, report);
    if (nested.promoted !== null) checkPromoted(nested.elements, nested.promoted, base, report);
    checkParameterValues(nested.elements, base, report);
  }
}

function checkProcessFields(process: Json, base: string, report: Report): void {
  for (const key of PROCESS_KEYS) {
    if (!Object.hasOwn(process, key)) continue;
    checkField(process[key], PROCESS_FIELDS[key], `${base}.${key}`, key, report);
  }
  if (typeof process.Name === "string" && process.Name.trim() === "") {
    report("field_type", `${base}.Name`, "Name must not be empty.");
  }
  if (typeof process.UniqueIdentifier === "string" && !GUID.test(process.UniqueIdentifier)) {
    report("field_type", `${base}.UniqueIdentifier`, `UniqueIdentifier must be a GUID, got "${process.UniqueIdentifier}".`);
  }
}

/** One typed field: null where a value is required is null_field, any other wrong type is field_type. */
function checkField(value: unknown, kind: FieldKind, path: string, label: string, report: Report): void {
  if (value === null && kind !== "stringOrNull") {
    report("null_field", path, `${label} must not be null.`);
    return;
  }
  const ok =
    kind === "string"
      ? typeof value === "string"
      : kind === "stringOrNull"
        ? typeof value === "string" || value === null
        : kind === "stringArray"
          ? Array.isArray(value) && value.every((entry) => typeof entry === "string")
          : kind === "integer"
            ? typeof value === "number" && Number.isInteger(value)
            : typeof value === "boolean";
  if (!ok) report("field_type", path, `${label} must be ${KIND_TEXT[kind]}, got ${kindOf(value)}.`);
}

const KIND_TEXT: Readonly<Record<FieldKind, string>> = {
  string: "a string",
  stringOrNull: "a string or null",
  stringArray: "an array of strings",
  integer: "an integer",
  boolean: "a boolean",
};

function parseNested(process: Json, base: string, report: Report): Nested {
  const parsed: Partial<Record<NestedField, unknown>> = {};
  for (const field of NESTED_FIELDS) {
    const raw = process[field];
    if (typeof raw !== "string") continue; // missing or wrong type: reported by the key and type checks
    const result = parseJson(raw);
    const path = `${base}.${field}`;
    if (!result.ok) {
      report("nested_json", path, `${field} is not valid JSON: ${result.error}`);
      continue;
    }
    if (!nestedShapeOk(field, result.value)) {
      report("nested_json", path, `${field} must hold ${NESTED_SHAPES[field]}, got ${kindOf(result.value)}.`);
      continue;
    }
    parsed[field] = result.value;
  }

  let elements: Json[] | null = null;
  if (Array.isArray(parsed.ElementParameters)) {
    const list: Json[] = [];
    parsed.ElementParameters.forEach((entry, index) => {
      if (isRecord(entry)) list.push(entry);
      else report("nested_json", `${base}.ElementParameters[${index}]`, `Element ${index} must be an object, got ${kindOf(entry)}.`);
    });
    elements = list;
  }
  return {
    elements,
    triggers: Array.isArray(parsed.TriggersJson) ? parsed.TriggersJson : null,
    usedTasks: Array.isArray(parsed.UsedTasksJson) ? (parsed.UsedTasksJson as string[]) : null,
    usedSubprocesses: isRecord(parsed.UsedSubprocessesJson) ? parsed.UsedSubprocessesJson : null,
    promoted: Array.isArray(parsed.PromotedResultVariablesJson) ? (parsed.PromotedResultVariablesJson as string[]) : null,
  };
}

function nestedShapeOk(field: NestedField, value: unknown): boolean {
  switch (field) {
    case "ElementParameters":
    case "TriggersJson":
    case "ManualTriggerJson":
      return Array.isArray(value);
    case "UsedTasksJson":
    case "PromotedResultVariablesJson":
      return isStringArray(value);
    case "UsedSubprocessesJson":
      return isRecord(value) && Object.values(value).every(isStringArray);
  }
}

// ---------------------------------------------------------------------------------------------
// Elements
// ---------------------------------------------------------------------------------------------

/** Element fields that may be a string or null, and fields that may be a boolean or null. */
const ELEMENT_STRING_OR_NULL = ["SelectedTypeId", "PromoteResultAs", "Name", "Description"] as const;
const ELEMENT_BOOLEAN_OR_NULL = ["IsDefault", "ShouldRetry"] as const;

function checkElements(elements: Json[], base: string, report: Report): void {
  const seen = new Set<string>();
  elements.forEach((element, index) => {
    const path = `${base}.ElementParameters[${index}]`;
    checkKeys(element, ELEMENT_KEYS, path, "element_keys", "Element", report);
    const label = elementLabel(element, index);

    if (Object.hasOwn(element, "Id")) {
      const id = element.Id;
      if (typeof id !== "string" || id === "") {
        report("element_id", `${path}.Id`, `${label}: Id must be a non-empty string.`);
      } else if (seen.has(id)) {
        report("element_id", `${path}.Id`, `Element Id "${id}" is used more than once.`);
      } else {
        seen.add(id);
      }
    }
    if (Object.hasOwn(element, "Type") && !isKnownType(element.Type)) {
      report("element_type", `${path}.Type`, `${label}: Type ${JSON.stringify(element.Type)} is not a known element type.`);
    }
    if (Object.hasOwn(element, "Parameters") && !isRecord(element.Parameters)) {
      report("field_type", `${path}.Parameters`, `${label}: Parameters must be an object, got ${kindOf(element.Parameters)}.`);
    }
    for (const key of ELEMENT_STRING_OR_NULL) {
      if (Object.hasOwn(element, key) && element[key] !== null && typeof element[key] !== "string") {
        report("field_type", `${path}.${key}`, `${label}: ${key} must be a string or null, got ${kindOf(element[key])}.`);
      }
    }
    for (const key of ELEMENT_BOOLEAN_OR_NULL) {
      if (Object.hasOwn(element, key) && element[key] !== null && typeof element[key] !== "boolean") {
        report("field_type", `${path}.${key}`, `${label}: ${key} must be a boolean or null, got ${kindOf(element[key])}.`);
      }
    }
  });
}

function isKnownType(type: unknown): type is number {
  return typeof type === "number" && Number.isInteger(type) && Object.hasOwn(ELEMENT_TYPE_TAGS, type);
}

/** `Element 3 ("Task_x")`: names the offending element in messages. */
function elementLabel(element: Json, index: number): string {
  return typeof element.Id === "string" && element.Id !== "" ? `Element "${element.Id}"` : `Element ${index}`;
}

// ---------------------------------------------------------------------------------------------
// BPMN
// ---------------------------------------------------------------------------------------------

type BpmnNode = { tag: string; id: string | null; attributes: Map<string, string> };

/** A `<bpmn2:tag attr="…" …>` tag with quoted attributes (a `>` inside a value is fine). */
const BPMN_TAG = /<bpmn2:([A-Za-z][\w.-]*)((?:\s+[^\s=<>/"']+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*\/?>/g;
const BPMN_ATTRIBUTE = /([^\s=<>/"']+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;

/** Every `bpmn2:` tag in document order. Comments and CDATA are skipped; ids are entity-decoded. */
function readBpmnTags(bpmn: string): BpmnNode[] {
  const stripped = bpmn.replace(/<!--[\s\S]*?-->/g, "").replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, "");
  const nodes: BpmnNode[] = [];
  for (const match of stripped.matchAll(BPMN_TAG)) {
    const attributes = new Map<string, string>();
    for (const attribute of (match[2] ?? "").matchAll(BPMN_ATTRIBUTE)) {
      attributes.set(attribute[1]!, decodeXml(attribute[2] ?? attribute[3] ?? ""));
    }
    nodes.push({ tag: match[1]!, id: attributes.get("id") ?? null, attributes });
  }
  return nodes;
}

function decodeXml(text: string): string {
  return text.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (whole, entity: string) => {
    if (entity === "amp") return "&";
    if (entity === "lt") return "<";
    if (entity === "gt") return ">";
    if (entity === "quot") return '"';
    if (entity === "apos") return "'";
    const code = entity.startsWith("#x") ? parseInt(entity.slice(2), 16) : parseInt(entity.slice(1), 10);
    return Number.isInteger(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
  });
}

function checkBpmn(bpmn: string, elements: Json[] | null, base: string, report: Report): void {
  const path = `${base}.Bpmn`;
  const nodes = readBpmnTags(bpmn);
  if (!nodes.some((node) => node.tag === "process")) {
    report("bpmn_unreadable", path, "Bpmn has no <bpmn2:process>.");
    return;
  }
  const tagById = new Map<string, string>();
  for (const node of nodes) if (node.id !== null && !tagById.has(node.id)) tagById.set(node.id, node.tag);

  for (const node of nodes) {
    if (node.tag !== "sequenceFlow") continue;
    for (const end of ["sourceRef", "targetRef"]) {
      const ref = node.attributes.get(end);
      if (ref === undefined || !tagById.has(ref)) {
        report("flow_ref", path, `Sequence flow "${node.id ?? "?"}" has ${end} ${ref === undefined ? "missing" : `"${ref}", which is not in the diagram`}.`);
      }
    }
  }

  if (elements === null) return;
  const elementIds = new Set<string>();
  for (const element of elements) if (typeof element.Id === "string") elementIds.add(element.Id);
  const flowNodeTags: readonly string[] = BPMN_FLOW_NODE_TAGS;
  for (const [id, tag] of tagById) {
    if (flowNodeTags.includes(tag) && !elementIds.has(id)) {
      report("bpmn_node_without_element", path, `Bpmn ${tag} "${id}" has no element.`);
    }
  }
  elements.forEach((element, index) => {
    if (typeof element.Id !== "string" || element.Id === "" || !isKnownType(element.Type)) return;
    const expected = ELEMENT_TYPE_TAGS[element.Type];
    if (expected === null || expected === undefined) return; // TestTask has no BPMN node
    const found = tagById.get(element.Id);
    const elementPath = `${base}.ElementParameters[${index}]`;
    if (found === undefined) {
      report("element_not_in_bpmn", elementPath, `Element "${element.Id}" (Type ${element.Type}) is not in the Bpmn.`);
    } else if (found !== expected) {
      report("element_tag_mismatch", elementPath, `Element "${element.Id}" (Type ${element.Type}) is a ${found} in the Bpmn, expected ${expected}.`);
    }
  });
}

// ---------------------------------------------------------------------------------------------
// Tasks and subprocess calls
// ---------------------------------------------------------------------------------------------

/** A task an element references: GUID lower-cased, plus the `guid/vN` key used to compare. */
type TaskRef = { guid: string; key: string };

/** The task references of the process's task elements (Task and TestTask); malformed ones are reported. */
function checkTaskRefs(elements: Json[], base: string, report: Report): TaskRef[] {
  const refs: TaskRef[] = [];
  const taskTypes: readonly number[] = TASK_ELEMENT_TYPES;
  elements.forEach((element, index) => {
    if (typeof element.Type !== "number" || !taskTypes.includes(element.Type)) return;
    const ref = parseTaskRef(element.SelectedTypeId);
    if (ref === null) {
      report(
        "task_ref_format",
        `${base}.ElementParameters[${index}].SelectedTypeId`,
        `${elementLabel(element, index)}: SelectedTypeId must look like /ProcessTask/<guid>/v<n>, got ${JSON.stringify(element.SelectedTypeId)}.`,
      );
    } else {
      refs.push(ref);
    }
  });
  return refs;
}

function parseTaskRef(value: unknown): TaskRef | null {
  if (typeof value !== "string") return null;
  const match = TASK_REF.exec(value);
  if (match === null) return null;
  const guid = match[1]!.toLowerCase();
  return { guid, key: `${guid}/v${match[2]}` };
}

function checkUsedTasks(refs: TaskRef[], usedTasks: string[], base: string, report: Report): void {
  const path = `${base}.UsedTasksJson`;
  const referenced = new Set(refs.map((ref) => ref.key));
  const used = new Set<string>();
  usedTasks.forEach((entry, index) => {
    const ref = parseTaskRef(entry);
    if (ref === null) {
      report("task_ref_format", `${path}[${index}]`, `UsedTasksJson entry ${JSON.stringify(entry)} must look like /ProcessTask/<guid>/v<n>.`);
      return;
    }
    used.add(ref.key);
    if (!referenced.has(ref.key)) report("used_task_unused", `${path}[${index}]`, `UsedTasksJson lists ${entry}, which no task element uses.`);
  });
  for (const key of referenced) {
    if (!used.has(key)) report("used_task_missing", path, `Task ${key} is used by an element but not listed in UsedTasksJson.`);
  }
}

function checkLinkedTasks(refs: TaskRef[], linkedTasks: Json, uniqueIdentifier: string, base: string, report: Report): void {
  const path = `LinkedTasks.${uniqueIdentifier}`;
  const raw = Object.hasOwn(linkedTasks, uniqueIdentifier) ? linkedTasks[uniqueIdentifier] : [];
  if (!Array.isArray(raw)) return; // reported by checkLinkedMap
  const linkedGuids = new Set<string>();
  raw.forEach((entry, index) => {
    const entryPath = `${path}[${index}]`;
    if (!isRecord(entry)) {
      report("linked_task_field", entryPath, `LinkedTasks entry ${index} must be an object, got ${kindOf(entry)}.`);
      return;
    }
    checkEntryKeys(entry, LINKED_TASK_KEYS, entryPath, "linked_task_field", "LinkedTasks entry", report);
    for (const key of LINKED_TASK_KEYS) {
      if (Object.hasOwn(entry, key) && (typeof entry[key] !== "string" || entry[key] === "")) {
        report("linked_task_field", `${entryPath}.${key}`, `LinkedTasks entry ${index}: ${key} must be a non-empty string.`);
      }
    }
    if (typeof entry.Id === "string" && entry.Id !== "") linkedGuids.add(entry.Id.toLowerCase());
  });
  const referenced = new Set(refs.map((ref) => ref.guid));
  for (const guid of referenced) {
    if (!linkedGuids.has(guid)) {
      report("linked_task_missing", path, `Task ${guid} is used by ${base} but has no LinkedTasks entry.`);
    }
  }
  for (const guid of linkedGuids) {
    if (!referenced.has(guid)) report("linked_task_unused", path, `LinkedTasks lists task ${guid}, which no element of ${base} uses.`);
  }
}

/** The subprocess GUIDs (lower-cased) the process's call activities name; bad ones are reported. */
function checkSubprocessCalls(elements: Json[], base: string, report: Report): string[] {
  const calls: string[] = [];
  elements.forEach((element, index) => {
    if (element.Type !== CALL_ACTIVITY_TYPE) return;
    const id = element.SelectedTypeId;
    if (typeof id !== "string" || !GUID.test(id)) {
      report(
        "subprocess_ref_format",
        `${base}.ElementParameters[${index}].SelectedTypeId`,
        `${elementLabel(element, index)}: SelectedTypeId must be the subprocess GUID, got ${JSON.stringify(id)}.`,
      );
    } else {
      calls.push(id.toLowerCase());
    }
  });
  return calls;
}

function checkUsedSubprocesses(calls: string[], used: Json, base: string, report: Report): void {
  const path = `${base}.UsedSubprocessesJson`;
  const called = new Set(calls);
  const usedGuids = new Set<string>();
  for (const [guid, value] of Object.entries(used)) {
    const key = guid.toLowerCase();
    usedGuids.add(key);
    if (!called.has(key)) report("used_subprocess_unused", `${path}.${guid}`, `UsedSubprocessesJson lists ${guid}, which no call activity calls.`);
    if (!sameList(value, LOCAL_CALL)) {
      report("used_subprocess_value", `${path}.${guid}`, `UsedSubprocessesJson[${guid}] must be ${JSON.stringify(LOCAL_CALL)}, got ${JSON.stringify(value)}.`);
    }
  }
  for (const guid of called) {
    if (!usedGuids.has(guid)) report("used_subprocess_missing", path, `Subprocess ${guid} is called but not listed in UsedSubprocessesJson.`);
  }
}

function checkLinkedSubprocesses(calls: string[], linkedSubprocesses: Json, uniqueIdentifier: string, base: string, report: Report): void {
  const path = `LinkedSubProcess.${uniqueIdentifier}`;
  const raw = Object.hasOwn(linkedSubprocesses, uniqueIdentifier) ? linkedSubprocesses[uniqueIdentifier] : [];
  if (!Array.isArray(raw)) return; // reported by checkLinkedMap
  const linkedGuids = new Set<string>();
  raw.forEach((entry, index) => {
    const entryPath = `${path}[${index}]`;
    if (!isRecord(entry)) {
      report("linked_subprocess_field", entryPath, `LinkedSubProcess entry ${index} must be an object, got ${kindOf(entry)}.`);
      return;
    }
    checkEntryKeys(entry, LINKED_SUBPROCESS_KEYS, entryPath, "linked_subprocess_field", "LinkedSubProcess entry", report);
    for (const key of ["SubProcessName", "SubProcessGuid"] as const) {
      if (Object.hasOwn(entry, key) && (typeof entry[key] !== "string" || entry[key] === "")) {
        report("linked_subprocess_field", `${entryPath}.${key}`, `LinkedSubProcess entry ${index}: ${key} must be a non-empty string.`);
      }
    }
    if (Object.hasOwn(entry, "ManualTriggersJson") && !isJsonArrayText(entry.ManualTriggersJson)) {
      report("linked_subprocess_field", `${entryPath}.ManualTriggersJson`, `LinkedSubProcess entry ${index}: ManualTriggersJson must be a string holding a JSON array.`);
    }
    if (typeof entry.SubProcessGuid === "string" && entry.SubProcessGuid !== "") linkedGuids.add(entry.SubProcessGuid.toLowerCase());
  });
  const called = new Set(calls);
  for (const guid of called) {
    if (!linkedGuids.has(guid)) report("linked_subprocess_missing", path, `Subprocess ${guid} is called by ${base} but has no LinkedSubProcess entry.`);
  }
  for (const guid of linkedGuids) {
    if (!called.has(guid)) report("linked_subprocess_unused", path, `LinkedSubProcess lists ${guid}, which no call activity of ${base} calls.`);
  }
}

// ---------------------------------------------------------------------------------------------
// Environment variables, triggers, promoted results, parameter values
// ---------------------------------------------------------------------------------------------

function checkEnvironment(elements: Json[], required: string[], base: string, report: Report): void {
  const used = new Set<string>();
  for (const element of elements) {
    forEachString(element.Parameters, (text) => {
      for (const match of text.matchAll(ENV_REF)) used.add(match[1]!);
    });
  }
  const listed = new Set(required);
  const path = `${base}.RequiredEnvironmentVariables`;
  for (const name of used) {
    if (!listed.has(name)) report("env_not_required", path, `#env.${name} is used in a parameter but not in RequiredEnvironmentVariables.`);
  }
  for (const name of listed) {
    if (!used.has(name)) report("env_required_unused", path, `RequiredEnvironmentVariables lists ${name}, which no parameter uses.`);
  }
}

function checkTriggers(elements: Json[], triggers: unknown[], base: string, report: Report): void {
  const path = `${base}.TriggersJson`;
  const startIds = new Set<string>();
  elements.forEach((element, index) => {
    if (element.Type !== 0 || element.SelectedTypeId !== HTTP_API_TRIGGER || typeof element.Id !== "string") return;
    startIds.add(element.Id);
    checkOpenApiDocument(element, `${base}.ElementParameters[${index}].Parameters.openApiDocument`, report);
    const matching = triggers.filter((trigger) => isRecord(trigger) && trigger.id === element.Id);
    if (matching.length !== 1) {
      report(
        "trigger_missing",
        `${base}.ElementParameters[${index}]`,
        `Start "${element.Id}" needs exactly one TriggersJson entry with its id, found ${matching.length}.`,
      );
      return;
    }
    const trigger = matching[0] as Json;
    const at = `${path}[${triggers.indexOf(trigger)}]`;
    // A missing key is a trigger_keys issue already; only present keys are compared.
    if (Object.hasOwn(trigger, "$type") && trigger.$type !== element.SelectedTypeId) {
      report("trigger_mismatch", `${at}.$type`, `Trigger "${element.Id}": $type ${JSON.stringify(trigger.$type)} differs from the Start's ${JSON.stringify(element.SelectedTypeId)}.`);
    }
    if (Object.hasOwn(trigger, "config") && !deepEqual(trigger.config, element.Parameters)) {
      report("trigger_mismatch", `${at}.config`, `Trigger "${element.Id}": config differs from the Start's Parameters.`);
    }
    if (Object.hasOwn(trigger, "name") && trigger.name !== element.Name) {
      report("trigger_mismatch", `${at}.name`, `Trigger "${element.Id}": name ${JSON.stringify(trigger.name)} differs from the Start's ${JSON.stringify(element.Name)}.`);
    }
    if (Object.hasOwn(trigger, "shouldNotLogParameters") && trigger.shouldNotLogParameters !== null) {
      report("trigger_mismatch", `${at}.shouldNotLogParameters`, `Trigger "${element.Id}": shouldNotLogParameters must be null.`);
    }
  });

  triggers.forEach((trigger, index) => {
    const at = `${path}[${index}]`;
    if (!isRecord(trigger)) {
      report("trigger_keys", at, `TriggersJson entry ${index} must be an object, got ${kindOf(trigger)}.`);
      return;
    }
    checkEntryKeys(trigger, TRIGGER_KEYS, at, "trigger_keys", "Trigger", report);
    if (trigger.$type === HTTP_API_TRIGGER && !(typeof trigger.id === "string" && startIds.has(trigger.id))) {
      report("trigger_mismatch", `${at}.id`, `Trigger id ${JSON.stringify(trigger.id)} matches no ${HTTP_API_TRIGGER} Start element.`);
    }
    if (trigger.$type !== HTTP_API_TRIGGER) warnUnverifiedTrigger(trigger, at, report);
  });
}

/**
 * T091 — an HTTP API trigger's `openApiDocument`, as in every genuine export: a JSON object (not YAML)
 * whose `paths` has the trigger's route relative to its `basePath`, with the trigger's method.
 */
function checkOpenApiDocument(element: Json, path: string, report: Report): void {
  const parameters = isRecord(element.Parameters) ? element.Parameters : {};
  const text = parameters.openApiDocument;
  if (typeof text !== "string") {
    report("openapi_document", path, `Start "${String(element.Id)}": openApiDocument must be JSON text.`);
    return;
  }
  const parsed = parseJson(text);
  if (!parsed.ok || !isRecord(parsed.value) || !isRecord(parsed.value.paths)) {
    report("openapi_document", path, `Start "${String(element.Id)}": openApiDocument must be a JSON OpenAPI document with paths.`);
    return;
  }
  const route = `/${String(parameters.routeTemplate ?? "").replace(/^\/+/, "")}`;
  const basePath = String(parameters.basePath ?? "").replace(/\/+$/, "");
  const relative = basePath !== "" && basePath !== "/" && route.toLowerCase().startsWith(basePath.toLowerCase()) ? route.slice(basePath.length) || "/" : route;
  const item = Object.entries(parsed.value.paths).find(([key]) => key.toLowerCase() === relative.toLowerCase())?.[1];
  const method = String(parameters.httpMethod ?? "").toLowerCase();
  if (!isRecord(item) || !isRecord(item[method])) {
    report(
      "openapi_document",
      path,
      `Start "${String(element.Id)}": openApiDocument has no ${method.toUpperCase()} ${relative} for the trigger's route.`,
    );
  }
}

function warnUnverifiedTrigger(trigger: Json, path: string, report: Report): void {
  report(
    "unverified_trigger",
    `${path}.$type`,
    `Trigger type ${JSON.stringify(trigger.$type)} has no genuine bundle reference, so its form is unchecked.`,
  );
}

function checkPromoted(elements: Json[], promoted: string[], base: string, report: Report): void {
  const expected = elements.map((element) => element.PromoteResultAs).filter((value) => value !== null && value !== undefined);
  if (!deepEqual(promoted, expected)) {
    report(
      "promoted_mismatch",
      `${base}.PromotedResultVariablesJson`,
      `PromotedResultVariablesJson ${JSON.stringify(promoted)} differs from the PromoteResultAs values ${JSON.stringify(expected)}.`,
    );
  }
}

function checkParameterValues(elements: Json[], base: string, report: Report): void {
  elements.forEach((element, index) => {
    walkParameters(element.Parameters, `${base}.ElementParameters[${index}].Parameters`, elementLabel(element, index), report);
  });
}

function walkParameters(value: unknown, path: string, label: string, report: Report): void {
  if (Array.isArray(value)) {
    value.forEach((entry, index) => walkParameters(entry, `${path}[${index}]`, label, report));
    return;
  }
  if (!isRecord(value)) return;
  if (isModeValue(value)) {
    checkModeValue(value, path, label, report);
    return;
  }
  for (const [key, entry] of Object.entries(value)) walkParameters(entry, `${path}.${key}`, label, report);
}

/** An object with exactly the keys `mode` and `value`: one parameter value. */
function isModeValue(value: Json): boolean {
  const keys = Object.keys(value);
  return keys.length === 2 && keys.includes("mode") && keys.includes("value");
}

function checkModeValue(parameter: Json, path: string, label: string, report: Report): void {
  const { mode, value } = parameter;
  if (typeof mode !== "string" || !KNOWN_MODES.includes(mode)) {
    report("unknown_mode", `${path}.mode`, `${label}: parameter mode ${JSON.stringify(mode)} is not one of ${KNOWN_MODES.join(", ")}.`);
    return;
  }
  if (mode === "toggle" && !(typeof value === "boolean" || (typeof value === "string" && /^(true|false)$/i.test(value)))) {
    report("param_value", `${path}.value`, `${label}: toggle value must be true or false, got ${JSON.stringify(value)}.`);
  } else if (mode === "select" && !(typeof value === "string" && value !== "")) {
    report("param_value", `${path}.value`, `${label}: select value must be a non-empty string, got ${JSON.stringify(value)}.`);
  } else if (mode === "integer" && !isNumeric(value)) {
    report("param_value", `${path}.value`, `${label}: integer value must be a number or numeric text, got ${JSON.stringify(value)}.`);
  }
}

/** A finite number, or text that is one (blank text is not). */
function isNumeric(value: unknown): boolean {
  if (typeof value === "number") return Number.isFinite(value);
  return typeof value === "string" && NUMERIC_TEXT.test(value.trim()) && Number.isFinite(Number(value));
}

// ---------------------------------------------------------------------------------------------
// Round trip
// ---------------------------------------------------------------------------------------------

/**
 * The deep-parsed bundle must come back unchanged from JSON.stringify → JSON.parse: that catches
 * values JSON cannot hold (NaN, Infinity from 1e999, undefined, functions). Re-parsing each nested
 * string is part of the same walk, because the nested values are inside the deep-parsed bundle.
 */
function checkRoundtrip(deep: Json, report: Report): void {
  let again: unknown;
  try {
    again = JSON.parse(JSON.stringify(deep));
  } catch (error) {
    report("roundtrip", "$", `The bundle cannot be serialized: ${error instanceof Error ? error.message : String(error)}`);
    return;
  }
  const differences: string[] = [];
  collectDifferences(deep, again, "$", differences);
  for (const path of differences.slice(0, MAX_ROUNDTRIP_ISSUES)) {
    report("roundtrip", path, `The value at ${path} does not survive a JSON round trip (number out of range, undefined or similar).`);
  }
}

function collectDifferences(a: unknown, b: unknown, path: string, out: string[]): void {
  if (out.length > MAX_ROUNDTRIP_ISSUES) return;
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) out.push(path);
    for (let index = 0; index < Math.min(a.length, b.length); index++) collectDifferences(a[index], b[index], `${path}[${index}]`, out);
    return;
  }
  if (isRecord(a) && isRecord(b)) {
    const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
    for (const key of keys) {
      const child = path === "$" ? key : `${path}.${key}`;
      if (!(key in a) || !(key in b)) out.push(child);
      else collectDifferences(a[key], b[key], child, out);
    }
    return;
  }
  if (a !== b) out.push(path);
}

function deepenBundle(root: Json): Json {
  const deep: Json = { ...root };
  if (Array.isArray(root.Processes)) {
    deep.Processes = root.Processes.map((process) => (isRecord(process) ? deepenProcess(process) : process));
  }
  if (isRecord(root.LinkedSubProcess)) {
    deep.LinkedSubProcess = Object.fromEntries(
      Object.entries(root.LinkedSubProcess).map(([guid, list]) => [
        guid,
        Array.isArray(list)
          ? list.map((entry) => (isRecord(entry) && typeof entry.ManualTriggersJson === "string" ? { ...entry, ManualTriggersJson: parsedOrSelf(entry.ManualTriggersJson) } : entry))
          : list,
      ]),
    );
  }
  return deep;
}

function deepenProcess(process: Json): Json {
  const deep: Json = { ...process };
  for (const field of NESTED_FIELDS) {
    if (typeof process[field] === "string") deep[field] = parsedOrSelf(process[field]);
  }
  return deep;
}

function parsedOrSelf(text: string): unknown {
  const result = parseJson(text);
  return result.ok ? result.value : text;
}

// ---------------------------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------------------------

/** Missing and extra keys of an object against its exact key list; one issue each, at the key's path. */
function checkKeys(record: Json, keys: readonly string[], base: string, code: IssueCode, what: string, report: Report): void {
  const prefix = base === "" ? "" : `${base}.`;
  for (const key of keys) {
    if (!Object.hasOwn(record, key)) report(code, `${prefix}${key}`, `${what} is missing the key ${key}.`);
  }
  for (const key of Object.keys(record)) {
    if (!keys.includes(key)) report(code, `${prefix}${key}`, `${what} has the unexpected key ${key}.`);
  }
}

/** Like checkKeys, with the entry's own path (`LinkedTasks.x[0]`) in the message. */
function checkEntryKeys(record: Json, keys: readonly string[], path: string, code: IssueCode, what: string, report: Report): void {
  checkKeys(record, keys, path, code, `${what} at ${path}`, report);
}

/** Calls `visit` with every string value inside `value`, however deep. */
function forEachString(value: unknown, visit: (text: string) => void): void {
  if (typeof value === "string") visit(value);
  else if (Array.isArray(value)) value.forEach((entry) => forEachString(entry, visit));
  else if (isRecord(value)) Object.values(value).forEach((entry) => forEachString(entry, visit));
}

/** JSON-style deep equality: key order does not matter; numbers compare with ===. */
function deepEqual(a: unknown, b: unknown): boolean {
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((entry, index) => deepEqual(entry, b[index]));
  if (isRecord(a)) {
    if (!isRecord(b)) return false;
    const keys = Object.keys(a);
    return keys.length === Object.keys(b).length && keys.every((key) => Object.hasOwn(b, key) && deepEqual(a[key], b[key]));
  }
  return a === b;
}

function sameList(value: unknown, expected: readonly string[]): boolean {
  return Array.isArray(value) && value.length === expected.length && value.every((entry, index) => entry === expected[index]);
}

function isJsonArrayText(value: unknown): boolean {
  if (typeof value !== "string") return false;
  const parsed = parseJson(value);
  return parsed.ok && Array.isArray(parsed.value);
}

function stringList(value: unknown): string[] | null {
  return isStringArray(value) ? value : null;
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((entry) => typeof entry === "string");
}

function isRecord(value: unknown): value is Json {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseJson(text: string): { ok: true; value: unknown } | { ok: false; error: string } {
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}

/** A short name of a value's kind for messages: "null", "an array", "a number", … */
function kindOf(value: unknown): string {
  if (value === null) return "null";
  if (Array.isArray(value)) return "an array";
  if (typeof value === "object") return "an object";
  return `a ${typeof value}`;
}
