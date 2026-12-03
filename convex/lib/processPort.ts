/**
 * T086 — port an archived process to a new endpoint (SPEC-port-process): clone & adapt. Pure.
 * The copy keeps every element and the BPMN; only the HTTP API trigger is retargeted and the edits
 * Claude proposes are applied, each checked against the element's type (PORT_EDIT_FIELDS rules).
 *
 * One classifier (`classify`) decides what an element is and which fields an edit may change; the
 * outline, the edit checks and the draft steps all read it, so they cannot drift apart.
 */
import {
  MAX_PORT_EDITS,
  MAX_PORT_EDIT_VALUE,
  PORT_EDIT_FIELDS,
  type DraftStep,
  type PortChange,
  type PortEdit,
  type PortEditField,
  type PortOutlineItem,
  type PortRejection,
  type PortResult,
  type PortTarget,
} from "./apiTypes";

type Json = Record<string, unknown>;

/** Elements Claude never sees and no edit may target: flows, the subprocess start node, the test task. */
const HIDDEN_TYPES: readonly string[] = ["ConditionBranch", "SubProcessStartNode", "TestTask"];
/** Start types that expose an HTTP route; the port retargets the first one. */
const HTTP_START_TYPES: readonly string[] = ["HttpApiTrigger", "HttpTrigger"];
const HTTP_METHODS: readonly string[] = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"];
/** Characters kept of a value in the outline (then "…"). */
const VALUE_CHARS = 600;
/** Hard cap of an outline detail line, "…" included. */
const DETAIL_CHARS = 160;
const NO_HTTP_TRIGGER = "The base process has no HTTP trigger to retarget";

/** What an element is, for the port: decides its editable fields, outline lines and draft step kind. */
type Kind = "start" | "expression" | "httpTask" | "task" | "result" | "call" | "decision" | "other";
type Classified = {
  kind: Kind;
  editable: PortEditField[];
  /** CallActivity arguments an edit may change (those holding a `{mode, value}`). */
  parameterNames: string[];
};

// ---------------------------------------------------------------------------------------------
// Outline
// ---------------------------------------------------------------------------------------------

/** What Claude sees of a single export: its elements with their editable fields and current values. */
export function portOutline(single: Record<string, unknown>): PortOutlineItem[] {
  const linked = linkedSubprocessesOf(single);
  const items: PortOutlineItem[] = [];
  for (const element of elementsOf(single)) {
    const classified = classify(element);
    if (classified === null) continue;
    items.push({
      id: textOf(element.id),
      type: typeOf(element),
      name: textOf(element.name),
      detail: detailOf(element, classified, linked),
      editable: classified.editable,
      values: valuesOf(element, classified),
    });
  }
  return items;
}

/** The one-line context of an element. */
function detailOf(element: Json, classified: Classified, linked: Json[]): string {
  const type = typeOf(element);
  const selected = textOf(element.selectedTypeId);
  switch (classified.kind) {
    case "start":
      return oneLine(`${selected} ${valueText(recordOf(element.parameters).routeTemplate)}`);
    case "expression":
      return oneLine(`var ${valueText(recordOf(element.parameters).variableName)}`);
    case "httpTask":
    case "task":
      return oneLine(selected || type);
    case "result":
      return oneLine(`${type} ${selected}`);
    case "call":
      return oneLine(subprocessNameOf(selected, linked));
    case "decision":
      return oneLine(slotValue(recordOf(element.parameters).expression) || type);
    default:
      return oneLine(type);
  }
}

/** The current values of the editable fields, as text, each cut to VALUE_CHARS. */
function valuesOf(element: Json, classified: Classified): Record<string, string> {
  const parameters = recordOf(element.parameters);
  const values: Record<string, string> = {};
  const put = (key: string, value: string) => {
    values[key] = clip(value, VALUE_CHARS);
  };
  if (classified.editable.includes("expression")) put("expression", slotValue(parameters.variableExpression));
  if (classified.kind === "httpTask") {
    const input = recordOf(parameters.input);
    put("url", slotValue(input.Url));
    put("method", slotValue(input.Method));
    if (classified.editable.includes("message")) put("message", slotValue(input.Message));
  }
  if (classified.kind === "result") {
    const result = recordOf(parameters.httpResult);
    put("statusCode", slotValue(result.httpStatusCode));
    put("content", slotValue(result.httpContent));
  }
  for (const name of classified.parameterNames) put(`parameter:${name}`, slotValue(parameters[name]));
  if (classified.editable.includes("name")) put("name", textOf(element.name));
  if (classified.editable.includes("description")) put("description", textOf(element.description));
  return values;
}

// ---------------------------------------------------------------------------------------------
// Port
// ---------------------------------------------------------------------------------------------

/**
 * The base export cloned for the target with the allowed edits applied. Never changes its input.
 * T117: with `keepTrigger` the copy keeps the base's own Start whatever its kind (Manual, Schedule, HTTP),
 * so no HTTP trigger is needed and none is retargeted; the identity and the edits still apply.
 */
export function applyPort(single: Record<string, unknown>, target: PortTarget, edits: PortEdit[]): PortResult {
  const clone: Json = structuredClone(single);
  const elements = elementsOf(clone);
  const start = elements.find(isHttpStart);
  const keepTrigger = target.keepTrigger === true;
  if (start === undefined && !keepTrigger) throw new Error(NO_HTTP_TRIGGER);

  retargetIdentity(clone, target);
  if (start !== undefined && !keepTrigger) retargetStart(clone, start, target, `${target.basePath}${target.path}`);

  const linked = linkedSubprocessesOf(clone);
  const { applied, rejected } = applyEdits(clone, elements, edits);

  const steps = elements.flatMap((element) => {
    const classified = classify(element);
    if (classified === null || classified.kind === "start") return [];
    return [stepOf(element, classified, linked)];
  });
  return { processJson: JSON.stringify(clone, null, 2), applied, rejected, steps };
}

/** New identity; the build and package fields belong to the base, and the triggers are rebuilt on export. */
function retargetIdentity(clone: Json, target: PortTarget): void {
  clone.uniqueIdentifier = target.uniqueIdentifier;
  clone.name = target.name;
  clone.description = target.description;
  clone.version = 1;
  clone.majorVersion = 0;
  clone.minorVersion = 1;
  clone.modified = target.modified;
  clone.modifier = "frends-docs";
  for (const key of ["assemblyName", "packageId", "packageVersion", "graphJson"]) delete clone[key];
  clone.triggers = [];
}

/** The HTTP Start gets the new route, method and API; its name (element and BPMN) is the route. */
function retargetStart(clone: Json, start: Json, target: PortTarget, route: string): void {
  const parameters = ensureRecord(start, "parameters");
  parameters.routeTemplate = route.replace(/^\/+/, "");
  parameters.httpMethod = target.method;
  if (Object.hasOwn(parameters, "basePath")) parameters.basePath = target.basePath || "/";
  if (Object.hasOwn(parameters, "openApiDocument")) parameters.openApiDocument = target.openApiDocument;
  start.name = route;
  setBpmnName(clone, textOf(start.id), route);
}

// ---------------------------------------------------------------------------------------------
// Edits
// ---------------------------------------------------------------------------------------------

function applyEdits(clone: Json, elements: Json[], edits: PortEdit[]): { applied: PortChange[]; rejected: PortRejection[] } {
  const byId = new Map<string, Json>();
  for (const element of elements) {
    const id = textOf(element.id);
    if (id !== "" && !byId.has(id)) byId.set(id, element);
  }
  const applied: { change: PortChange; element: Json }[] = [];
  const rejected: PortRejection[] = [];
  /** Names other elements read as `#result[name]`: renaming one must carry its references along. */
  const referenced = referencedNames(elements);
  /** Element id → its name before the first rename, for the reference rewrite after all edits. */
  const renamed = new Map<string, string>();
  /** element + field (+ parameter) of every applied edit: a second edit for one of them is a duplicate. */
  const claimed = new Set<string>();

  edits.forEach((raw, index) => {
    const edit: Json = isRecord(raw) ? raw : {};
    const elementId = typeof edit.elementId === "string" ? edit.elementId : "";
    const field = typeof edit.field === "string" ? edit.field : "";
    const reject = (reason: string): void => {
      rejected.push({ elementId, field, reason });
    };

    if (index >= MAX_PORT_EDITS) return reject("too many edits");
    const element = byId.get(elementId);
    if (element === undefined) return reject("unknown element id");
    const classified = classify(element);
    if (classified === null) return reject(`an element of type ${typeOf(element)} cannot be edited`);
    if (!isEditField(field) || !classified.editable.includes(field)) {
      return reject(`field "${field}" cannot be edited on an element of type ${typeOf(element)}`);
    }
    const parameterName = typeof edit.parameterName === "string" ? edit.parameterName : "";
    if (field === "parameter" && !classified.parameterNames.includes(parameterName)) {
      return reject(parameterName === "" ? "parameter name is missing" : `unknown parameter "${parameterName}"`);
    }
    if (typeof edit.value !== "string") return reject("value must be text");
    const value = edit.value;
    if (value.length > MAX_PORT_EDIT_VALUE) return reject(`value is longer than ${MAX_PORT_EDIT_VALUE} characters`);
    if (field === "method" && !HTTP_METHODS.includes(value.trim().toUpperCase())) {
      return reject("method must be GET, POST, PUT, PATCH, DELETE, HEAD or OPTIONS");
    }
    const key = [elementId, field, field === "parameter" ? parameterName : ""].join("\u0000");
    const problem = writeProblem(element, field, parameterName, value);
    if (problem !== null) return reject(problem);
    if (claimed.has(key)) return reject("duplicate edit");
    if (field === "name") {
      const renameProblem = renameProblemOf(element, value, elements, referenced);
      if (renameProblem !== null) return reject(renameProblem);
      if (!renamed.has(elementId)) renamed.set(elementId, textOf(element.name));
    }

    write(clone, element, field, parameterName, value);
    claimed.add(key);
    applied.push({
      change: { elementId, elementName: "", field, reason: typeof edit.reason === "string" ? edit.reason : "" },
      element,
    });
  });

  rewriteReferences(elements, renamed, byId);

  // The element's name after all the edits (a name edit may come after another edit of the element).
  return {
    // An unnamed element (e.g. a Return) is shown by its type and id instead of a blank name.
    applied: applied.map(({ change, element }) => ({
      ...change,
      elementName: textOf(element.name).trim() || `${textOf(element.type) || "Element"} ${textOf(element.id)}`.trim(),
    })),
    rejected,
  };
}

/** Frends reads another element's result as `#result[Element name]` (also `#result[Element name].Body…`). */
const RESULT_REFERENCE = /#result\[([^\]\r\n]+)\]/g;

/** Every element name some expression, condition or argument reads as `#result[name]`. */
function referencedNames(elements: Json[]): Set<string> {
  const names = new Set<string>();
  for (const element of elements) {
    forEachText(element.parameters, (text) => {
      for (const match of text.matchAll(RESULT_REFERENCE)) names.add(match[1]!);
    });
  }
  return names;
}

/**
 * Why this rename would break `#result[...]` references, or null. A referenced element keeps a name, and
 * its new name must not be another element's, or the references would read that element instead.
 */
function renameProblemOf(element: Json, value: string, elements: Json[], referenced: Set<string>): string | null {
  const current = textOf(element.name);
  if (value === current) return null;
  // Taking a name others read would make #result[name] ambiguous, whoever is renamed.
  if (referenced.has(value)) return `other elements read #result[${value}], so no other element may take that name`;
  if (!referenced.has(current)) return null;
  if (value.trim() === "") return `other elements read this element as #result[${current}], so it needs a name`;
  if (value.includes("]") || /[\r\n]/.test(value)) return `other elements read this element as #result[${current}], so its name cannot contain "]" or a line break`;
  const taken = elements.some((other) => other !== element && textOf(other.name) === value);
  return taken ? `another element is already named "${value}"` : null;
}

/**
 * After all edits: every `#result[old name]` of a renamed element reads its new name, in every element's
 * parameters (expressions, conditions, arguments, results). One pass, so renames never chain.
 */
function rewriteReferences(elements: Json[], renamed: Map<string, string>, byId: Map<string, Json>): void {
  const renames = new Map<string, string>();
  for (const [id, before] of renamed) {
    const after = textOf(byId.get(id)?.name);
    if (before !== "" && after !== before) renames.set(before, after);
  }
  if (renames.size === 0) return;
  const rewrite = (text: string): string =>
    text.replace(RESULT_REFERENCE, (whole, name: string) => {
      const after = renames.get(name);
      return after === undefined ? whole : `#result[${after}]`;
    });
  for (const element of elements) {
    if (isRecord(element.parameters) || Array.isArray(element.parameters)) element.parameters = mapText(element.parameters, rewrite);
  }
}

/** Calls `visit` with every string inside `value` (objects and arrays, any depth). */
function forEachText(value: unknown, visit: (text: string) => void): void {
  if (typeof value === "string") visit(value);
  else if (Array.isArray(value)) for (const item of value) forEachText(item, visit);
  else if (isRecord(value)) for (const item of Object.values(value)) forEachText(item, visit);
}

/** `value` with every string inside it passed through `change`; keys and other values stay. */
function mapText(value: unknown, change: (text: string) => string): unknown {
  if (typeof value === "string") return change(value);
  if (Array.isArray(value)) return value.map((item) => mapText(item, change));
  if (isRecord(value)) return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, mapText(item, change)]));
  return value;
}

/** Why a value cannot be written to the field's slot (its mode forbids it), or null. */
function writeProblem(element: Json, field: PortEditField, parameterName: string, value: string): string | null {
  const parameters = recordOf(element.parameters);
  if (field === "statusCode") {
    const slot = recordOf(recordOf(parameters.httpResult).httpStatusCode);
    return slot.mode === "integer" && !isIntegerText(value) ? "status code must be a whole number" : null;
  }
  if (field === "parameter") {
    const mode = recordOf(parameters[parameterName]).mode;
    if (mode === "integer" && !isIntegerText(value)) return `parameter "${parameterName}" must be a whole number`;
    if (mode === "toggle" && !/^(true|false)$/i.test(value.trim())) return `parameter "${parameterName}" must be true or false`;
    if (mode === "select" && value.trim() === "") return `parameter "${parameterName}" must not be empty`;
  }
  return null;
}

/** Writes one checked edit. Only the field's `value` changes; its `mode` stays. */
function write(clone: Json, element: Json, field: PortEditField, parameterName: string, value: string): void {
  const parameters = ensureRecord(element, "parameters");
  switch (field) {
    case "expression":
      slotOf(parameters, "variableExpression", "csharp").value = value;
      return;
    case "url":
    case "method":
    case "message": {
      const input = ensureRecord(parameters, "input");
      const name = field === "url" ? "Url" : field === "method" ? "Method" : "Message";
      const slot = slotOf(input, name, "csharp");
      slot.value = field === "method" ? value.trim().toUpperCase() : value;
      return;
    }
    case "statusCode": {
      const slot = slotOf(ensureRecord(parameters, "httpResult"), "httpStatusCode", "integer");
      slot.value = typedLike(slot, value);
      return;
    }
    case "content":
      slotOf(ensureRecord(parameters, "httpResult"), "httpContent", "csharp").value = value;
      return;
    case "parameter": {
      const slot = slotOf(parameters, parameterName, "csharp");
      slot.value = typedLike(slot, value);
      return;
    }
    case "name":
      element.name = value;
      setBpmnName(clone, textOf(element.id), value);
      return;
    case "description":
      element.description = value;
      return;
  }
}

/** The value as the slot types its current value: a number stays a number, a boolean a boolean, else text. */
function typedLike(slot: Json, value: string): unknown {
  const text = value.trim();
  if (typeof slot.value === "number" && isIntegerText(text)) {
    const number = Number(text);
    if (Number.isSafeInteger(number)) return number;
  }
  if (typeof slot.value === "boolean" && /^(true|false)$/i.test(text)) return text.toLowerCase() === "true";
  return slot.mode === "integer" || slot.mode === "toggle" ? text : value;
}

function isIntegerText(value: string): boolean {
  return /^-?\d+$/.test(value.trim());
}

function isEditField(field: string): field is PortEditField {
  return (PORT_EDIT_FIELDS as readonly string[]).includes(field);
}

// ---------------------------------------------------------------------------------------------
// Classification
// ---------------------------------------------------------------------------------------------

/** The element's kind and editable fields, or null for the types Claude never sees. */
function classify(element: Json): Classified | null {
  const type = typeOf(element);
  if (HIDDEN_TYPES.includes(type)) return null;
  const parameters = recordOf(element.parameters);
  const common: PortEditField[] = ["name", "description"];
  switch (type) {
    case "Start":
      return { kind: "start", editable: [], parameterNames: [] };
    case "Expression":
      return { kind: "expression", editable: ["expression", ...common], parameterNames: [] };
    case "Task": {
      const input = recordOf(parameters.input);
      if (isRecord(input.Url) && isRecord(input.Method)) {
        const editable: PortEditField[] = ["url", "method", ...(isRecord(input.Message) ? (["message"] as const) : []), ...common];
        return { kind: "httpTask", editable, parameterNames: [] };
      }
      return { kind: "task", editable: common, parameterNames: [] };
    }
    case "Return":
    case "Throw":
      if (isRecord(parameters.httpResult)) return { kind: "result", editable: ["statusCode", "content", ...common], parameterNames: [] };
      return { kind: "other", editable: common, parameterNames: [] };
    case "CallActivity": {
      const parameterNames = Object.keys(parameters).filter((key) => isModeValue(parameters[key]));
      return { kind: "call", editable: parameterNames.length > 0 ? ["parameter", ...common] : common, parameterNames };
    }
    case "Decision":
      return { kind: "decision", editable: common, parameterNames: [] };
    default:
      return { kind: "other", editable: common, parameterNames: [] };
  }
}

/** A draft step for the copy's row: `kind` and the data that goes with it. */
function stepOf(element: Json, classified: Classified, linked: Json[]): DraftStep {
  const name = textOf(element.name) || typeOf(element);
  const description = textOf(element.description);
  const parameters = recordOf(element.parameters);
  if (classified.kind === "httpTask") {
    const input = recordOf(parameters.input);
    return { name, description, kind: "http", http: { method: slotValue(input.Method), url: slotValue(input.Url) } };
  }
  if (classified.kind === "call") {
    const uniqueIdentifier = textOf(element.selectedTypeId);
    return { name, description, kind: "subprocess", subprocess: { name: subprocessNameOf(uniqueIdentifier, linked), uniqueIdentifier } };
  }
  return { name, description, kind: classified.kind === "expression" ? "mapping" : "step" };
}

function isHttpStart(element: Json): boolean {
  return typeOf(element) === "Start" && HTTP_START_TYPES.includes(textOf(element.selectedTypeId));
}

/** The called subprocess's name from the export's links (GUID match ignores case), else the GUID. */
function subprocessNameOf(guid: string, linked: Json[]): string {
  const wanted = guid.trim().toLowerCase();
  const ref = linked.find((entry) => textOf(entry.uniqueIdentifier).trim().toLowerCase() === wanted);
  return textOf(ref?.name).trim() || guid;
}

// ---------------------------------------------------------------------------------------------
// BPMN
// ---------------------------------------------------------------------------------------------

/** A comment, a CDATA section, or a start tag with quoted attributes (a `>` inside a value is fine). */
const BPMN_TOKEN =
  /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<([A-Za-z_][\w.:-]*)((?:\s+[^\s=<>/"']+\s*=\s*(?:"[^"]*"|'[^']*'))*)(\s*\/?>)/g;
const BPMN_ATTRIBUTE = /([^\s=<>/"']+)(\s*=\s*)(?:"([^"]*)"|'([^']*)')/g;

/**
 * Sets the `name` attribute of the BPMN tag whose `id` is `id` (added when missing); nothing else in
 * the XML changes. A bpmn that is not text, or has no such tag, is left as it is.
 */
function setBpmnName(clone: Json, id: string, name: string): void {
  if (typeof clone.bpmn !== "string" || id === "") return;
  const bpmn = clone.bpmn;
  const escaped = `"${escapeXml(name)}"`;
  for (const match of bpmn.matchAll(BPMN_TOKEN)) {
    const tag = match[1];
    if (tag === undefined) continue; // comment or CDATA
    const attributes = match[2] ?? "";
    let tagId: string | null = null;
    for (const attribute of attributes.matchAll(BPMN_ATTRIBUTE)) {
      if (attribute[1] === "id") tagId = decodeXml(attribute[3] ?? attribute[4] ?? "");
    }
    if (tagId !== id) continue;
    let hasName = false;
    const renamed = attributes.replace(BPMN_ATTRIBUTE, (whole, key: string, equals: string) => {
      if (key !== "name") return whole;
      hasName = true;
      return `${key}${equals}${escaped}`;
    });
    const rewritten = hasName ? renamed : `${attributes} name=${escaped}`;
    const start = match.index;
    // Spliced by index, never through a replacement string: a `$` in a name must stay a `$`.
    clone.bpmn = bpmn.slice(0, start) + `<${tag}${rewritten}${match[3] ?? ""}` + bpmn.slice(start + match[0].length);
    return;
  }
}

const XML_ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;", "\n": "&#10;", "\r": "&#13;", "\t": "&#9;" };

function escapeXml(text: string): string {
  return text.replace(/[&<>"'\n\r\t]/g, (char) => XML_ESCAPES[char]!);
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

// ---------------------------------------------------------------------------------------------
// Small readers
// ---------------------------------------------------------------------------------------------

function elementsOf(single: Json): Json[] {
  return Array.isArray(single.elementParameters) ? single.elementParameters.filter(isRecord) : [];
}

function linkedSubprocessesOf(single: Json): Json[] {
  return Array.isArray(single.linkedSubprocesses) ? single.linkedSubprocesses.filter(isRecord) : [];
}

function typeOf(element: Json): string {
  return typeof element.type === "string" ? element.type : "";
}

function isRecord(value: unknown): value is Json {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A `{mode, value}` parameter value. */
function isModeValue(value: unknown): boolean {
  return isRecord(value) && typeof value.mode === "string" && Object.hasOwn(value, "value");
}

function recordOf(value: unknown): Json {
  return isRecord(value) ? value : {};
}

/** `parent[key]` as a record, created (and stored) when it is missing or not one. */
function ensureRecord(parent: Json, key: string): Json {
  const current = parent[key];
  if (isRecord(current)) return current;
  const created: Json = {};
  parent[key] = created;
  return created;
}

/** `parent[key]` as a `{mode, value}` record, created with `mode` when missing or not a record. */
function slotOf(parent: Json, key: string, mode: string): Json {
  const current = parent[key];
  if (isRecord(current)) return current;
  const created: Json = { mode, value: "" };
  parent[key] = created;
  return created;
}

function textOf(value: unknown): string {
  return typeof value === "string" ? value : "";
}

/** Any parameter value as text: strings as they are, numbers and booleans printed, objects as JSON. */
function valueText(value: unknown): string {
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (value === null || value === undefined) return "";
  return JSON.stringify(value);
}

/** The text of a `{mode, value}` slot's value ("" when it is not one). */
function slotValue(slot: unknown): string {
  return isRecord(slot) ? valueText(slot.value) : "";
}

function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

/** One line of at most DETAIL_CHARS characters, "…" included. */
function oneLine(text: string): string {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length > DETAIL_CHARS ? `${line.slice(0, DETAIL_CHARS - 1)}…` : line;
}
