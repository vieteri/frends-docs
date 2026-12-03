/**
 * T065 — pure parts of a described draft (viet/archive/SPEC-draft-instructions.md answers 3–4): validating
 * Claude's plan against the archive inventory, and finding + clearing the archive elements the
 * skeleton copies. No Convex or Node imports.
 */
import {
  DRAFT_STEP_KINDS,
  ENDPOINT_METHODS,
  MAX_DRAFT_STEPS,
  type DraftInventory,
  type DraftStep,
  type DraftStepKind,
  type DraftTemplates,
  type EndpointMethod,
  type FieldMapping,
  type HttpTaskTemplate,
  type SubprocessCallTemplate,
} from "./apiTypes";
import { TASK_REF, type LinkedSubprocessRef, type LinkedTaskRef } from "./frendsTypes";

/** `#env.Group.Var`, whole string. */
export const ENV_REF = /^#env\.\w+\.\w+$/;

/** `#env.Group.Var` anywhere in a text. */
const ENV_IN_TEXT = /#env\.\w+\.\w+/g;

/** A `{{ … }}` block, or a bare `#env.Group.Var`, in a URL. */
const BRACED_OR_BARE_ENV = /\{\{[^}]*\}\}|#env\.\w+\.\w+/g;

/** Option keys whose values must never be copied from an archive process. */
const SECRET_OPTION = /user|pass|secret|token|key|thumbprint|certificate/i;

/** Option modes that are settings, not secrets, even when the key names one (T079, S7). */
const SETTING_MODES: readonly string[] = ["toggle", "select", "integer"];

/** A step as Claude returns it (all optional fields may be missing or junk). */
export type PlannedStep = {
  name: string;
  description: string;
  kind: string;
  method?: string | null;
  url?: string | null;
  subprocess?: string | null;
  mappings?: Array<{ from: string; to: string }> | null;
  envRefs?: string[] | null;
  /** T089: Claude's C# for a mapping step; kept only when isUsableCSharp accepts it. */
  code?: string | null;
};

type Element = Record<string, unknown>;

/** An element and the export object it was read from (T079: the link lives on the export). */
type Sourced = { element: Element; exported: Element };

/** Validated, capped steps (SPEC answer 3). Never throws. */
export function validatePlan(steps: PlannedStep[], inventory: DraftInventory): DraftStep[] {
  return (Array.isArray(steps) ? steps : [])
    .filter((step) => isRecord(step) && textOf(step.name) !== "")
    .slice(0, MAX_DRAFT_STEPS)
    .map((step) => validateStep(step, inventory));
}

/** Most common HTTP Task across the given exports' elementParameters, deep-copied and cleared; null if none. */
export function httpTaskTemplate(exports: unknown[]): Record<string, unknown> | null {
  const chosen = pickHttpTask(exports);
  return chosen === null ? null : clearHttpTask(structuredClone(chosen.element));
}

/**
 * The same template as httpTaskTemplate, plus the task package it needs (T079). The link is the entry of
 * the chosen element's own export; failing that, of another export holding an element with the same
 * selectedTypeId. `linkedTask` is null when neither lists it.
 */
export function httpTaskTemplateWithLink(exports: unknown[]): HttpTaskTemplate | null {
  const chosen = pickHttpTask(exports);
  if (chosen === null) return null;
  const selectedTypeId = chosen.element.selectedTypeId;
  const taskId = taskGuidOf(selectedTypeId);
  const sameType = sourcedElementsOf(exports)
    .filter((item) => item.element.selectedTypeId === selectedTypeId)
    .map((item) => item.exported);
  return {
    element: clearHttpTask(structuredClone(chosen.element)),
    linkedTask: taskId === null ? null : linkedTaskFrom(taskId, [chosen.exported, ...sameType]),
  };
}

/** First CallActivity calling `uniqueIdentifier` in the given exports, deep-copied with parameter values cleared; null if none. */
export function subprocessCallTemplate(exports: unknown[], uniqueIdentifier: string): Record<string, unknown> | null {
  const chosen = pickCall(exports, uniqueIdentifier);
  return chosen === null ? null : clearCall(structuredClone(chosen.element));
}

/**
 * The same template as subprocessCallTemplate, plus the subprocess link (T079): the matching
 * `linkedSubprocesses` entry of the call's own export first, then of any export. Null when none matches.
 */
export function subprocessCallTemplateWithLink(exports: unknown[], uniqueIdentifier: string): SubprocessCallTemplate | null {
  const chosen = pickCall(exports, uniqueIdentifier);
  if (chosen === null) return null;
  const wanted = uniqueIdentifier.trim().toLowerCase();
  return {
    element: clearCall(structuredClone(chosen.element)),
    linkedSubprocess: linkedSubprocessFrom(wanted, [chosen.exported, ...exports]),
  };
}

/** The most common HTTP Task across the exports, with its export; the choice both HTTP functions share. */
function pickHttpTask(exports: unknown[]): Sourced | null {
  return mostCommonFirst(sourcedElementsOf(exports).filter((item) => isHttpTask(item.element)));
}

/** The first CallActivity calling `uniqueIdentifier` (case and spaces ignored), with its export; null if none. */
function pickCall(exports: unknown[], uniqueIdentifier: string): Sourced | null {
  const wanted = uniqueIdentifier.trim().toLowerCase();
  if (wanted === "") return null;
  const call = sourcedElementsOf(exports).find(
    (item) =>
      item.element.type === "CallActivity" &&
      typeof item.element.selectedTypeId === "string" &&
      item.element.selectedTypeId.trim().toLowerCase() === wanted,
  );
  return call ?? null;
}

/** Clears a copied CallActivity in place: identity removed, every parameter value emptied, modes kept. */
function clearCall(copy: Element): Element {
  copy.id = "";
  copy.name = "";
  copy.description = null;
  copy.promoteResultAs = null;
  const parameters = recordOf(copy.parameters);
  copy.parameters = parameters;
  for (const [key, entry] of Object.entries(parameters)) {
    // Subprocess arguments are data passed in, so every value is emptied (numbers too).
    parameters[key] = isModeValue(entry) ? { ...entry, value: "" } : "";
  }
  return copy;
}

export type { DraftTemplates };

function validateStep(step: PlannedStep, inventory: DraftInventory): DraftStep {
  const mappings = keptMappings(step.mappings);
  const envRefs = envRefsOf(step, mappings);
  const notes = envRefs
    .filter((ref) => !inventory.envRefs.includes(ref))
    .map((ref) => `New environment variable: ${ref}`);

  let kind: DraftStepKind = kindOf(step.kind);
  let http: DraftStep["http"];
  let subprocess: DraftStep["subprocess"];
  if (kind === "http") {
    const url = wrapEnvRefs(textOf(step.url));
    if (url === "") {
      kind = "step";
      notes.push("No URL given");
    } else {
      http = { method: methodOf(step.method), url };
    }
  } else if (kind === "subprocess") {
    const name = textOf(step.subprocess);
    const found = findSubprocess(name, inventory);
    if (found === undefined) {
      kind = "step";
      notes.push(`Subprocess not found in the archive: ${name}`);
    } else {
      subprocess = found;
    }
  } else if (kind === "mapping" && mappings.length === 0 && !isUsableCSharp(textOf(step.code))) {
    // A mapping needs pairs or usable code; code alone is enough (lead, T089 review).
    kind = "step";
  }

  const validated: DraftStep = { name: textOf(step.name), description: textOf(step.description), kind };
  if (http !== undefined) validated.http = http;
  if (subprocess !== undefined) validated.subprocess = subprocess;
  if (kind === "mapping") validated.mappings = mappings;
  // Decided after the kind is final: a mapping demoted to a step (no pairs, no usable code) has no code.
  const code = textOf(step.code);
  if (kind === "mapping" && code !== "" && isUsableCSharp(code)) validated.code = code;
  if (envRefs.length > 0) validated.envRefs = envRefs;
  if (notes.length > 0) validated.note = notes.join("; ");
  return validated;
}

/** A trimmed string, or "" for anything that is not a string. */
function textOf(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function isRecord(value: unknown): value is Element {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function recordOf(value: unknown): Element {
  return isRecord(value) ? value : {};
}

function kindOf(value: unknown): DraftStepKind {
  return typeof value === "string" && (DRAFT_STEP_KINDS as readonly string[]).includes(value)
    ? (value as DraftStepKind)
    : "step";
}

/** The method uppercased when it is an endpoint method, otherwise GET. */
function methodOf(value: unknown): EndpointMethod {
  const upper = textOf(value).toUpperCase();
  return (ENDPOINT_METHODS as readonly string[]).includes(upper) ? (upper as EndpointMethod) : "GET";
}

/** Mapping pairs with both sides non-empty after trimming. */
function keptMappings(mappings: PlannedStep["mappings"]): FieldMapping[] {
  if (!Array.isArray(mappings)) return [];
  return mappings.flatMap((pair) => {
    if (!isRecord(pair)) return [];
    const from = textOf(pair.from);
    const to = textOf(pair.to);
    return from !== "" && to !== "" ? [{ from, to }] : [];
  });
}

/** The step's own env refs plus those in its URL, description and mapping texts; valid, unique, in order. */
function envRefsOf(step: PlannedStep, mappings: FieldMapping[]): string[] {
  const texts = [textOf(step.url), textOf(step.description), ...mappings.flatMap((pair) => [pair.from, pair.to])];
  const found = texts.flatMap((text) => text.match(ENV_IN_TEXT) ?? []);
  const declared = Array.isArray(step.envRefs) ? step.envRefs.map(textOf) : [];
  return [...new Set([...declared, ...found])].filter((ref) => ENV_REF.test(ref));
}

/** Wraps bare `#env.Group.Var` references in `{{ }}`, leaving those already inside braces alone. */
function wrapEnvRefs(url: string): string {
  return url.replace(BRACED_OR_BARE_ENV, (match: string, offset: number, whole: string) => {
    if (match.startsWith("{{") || whole.slice(Math.max(0, offset - 2), offset) === "{{") return match;
    return `{{${match}}}`;
  });
}

/** The archive subprocess with this name (case ignored) or this uniqueIdentifier. */
function findSubprocess(name: string, inventory: DraftInventory): DraftStep["subprocess"] {
  const wanted = name.toLowerCase();
  if (wanted === "") return undefined;
  const found =
    inventory.subprocesses.find((item) => item.name.trim().toLowerCase() === wanted) ??
    inventory.subprocesses.find((item) => item.uniqueIdentifier.toLowerCase() === wanted);
  return found === undefined ? undefined : { name: found.name, uniqueIdentifier: found.uniqueIdentifier };
}

/** Elements of every export that has an elementParameters array, each with its export; anything else is ignored. */
function sourcedElementsOf(exports: unknown[]): Sourced[] {
  return exports.flatMap((exported) => {
    if (!isRecord(exported) || !Array.isArray(exported.elementParameters)) return [];
    return exported.elementParameters.filter(isRecord).map((element) => ({ element, exported }));
  });
}

function isHttpTask(element: Element): boolean {
  if (element.type !== "Task") return false;
  const input = recordOf(recordOf(element.parameters).input);
  return "Url" in input && "Method" in input;
}

/** `{ mode, value }`: the shape of a Frends parameter. */
function isModeValue(value: unknown): value is Element {
  return isRecord(value) && "mode" in value && "value" in value;
}

/** The first candidate of the most common selectedTypeId; a tie goes to the type seen first. */
function mostCommonFirst(candidates: Sourced[]): Sourced | null {
  const groups = new Map<unknown, { count: number; first: Sourced }>();
  for (const candidate of candidates) {
    const group = groups.get(candidate.element.selectedTypeId);
    if (group === undefined) groups.set(candidate.element.selectedTypeId, { count: 1, first: candidate });
    else group.count += 1;
  }
  let best: { count: number; first: Sourced } | null = null;
  for (const group of groups.values()) {
    if (best === null || group.count > best.count) best = group;
  }
  return best === null ? null : best.first;
}

/** Clears a copied HTTP task in place (SPEC answer 4, S6). */
function clearHttpTask(task: Element): Element {
  task.id = "";
  task.name = "";
  task.description = null;
  task.promoteResultAs = null;
  const parameters = recordOf(task.parameters);
  const input = recordOf(parameters.input);
  input.Url = { mode: "text", value: "" };
  if ("Message" in input) input.Message = { mode: modeOf(input.Message), value: "" };
  if ("Headers" in input) input.Headers = [];
  for (const [key, entry] of Object.entries(input)) {
    if (key !== "Url" && key !== "Message" && key !== "Headers") input[key] = blankStrings(entry);
  }
  const options = recordOf(parameters.options);
  for (const [key, entry] of Object.entries(options)) {
    options[key] = clearedOption(key, entry);
  }
  if ("Authentication" in options) options.Authentication = { mode: "select", value: "None" };
  return task;
}

/**
 * Every string at any depth becomes "", so nothing an archived integration typed (URLs, bodies,
 * names, secrets) survives in a copied template. Kept: numbers, booleans, null, numeric or true/false
 * strings, `mode` fields, and
 * the value of a `mode: "select"` entry (an enum choice such as a method, not data).
 */
function blankStrings(value: unknown): unknown {
  // A bare number or true/false (e.g. a timeout typed as text) is a setting, not data.
  if (typeof value === "string") return /^\s*(-?\d+(\.\d+)?|true|false)\s*$/i.test(value) ? value : "";
  if (Array.isArray(value)) return value.map(blankStrings);
  if (!isRecord(value)) return value;
  const out: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (key === "mode") out[key] = entry;
    else if (key === "value" && value.mode === "select") out[key] = entry;
    else out[key] = blankStrings(entry);
  }
  return out;
}

/**
 * One archived option. A secret-named option is emptied, except a setting (toggle, select, integer), which
 * keeps its value (S7); any other option is blanked at every depth.
 */
function clearedOption(key: string, entry: unknown): unknown {
  if (!SECRET_OPTION.test(key)) return blankStrings(entry);
  if (isRecord(entry) && SETTING_MODES.includes(modeOf(entry))) return entry;
  return isRecord(entry) ? { ...entry, value: "" } : "";
}

/** The mode of a parameter, or "text" when it has none. */
function modeOf(entry: unknown): string {
  return isRecord(entry) && typeof entry.mode === "string" ? entry.mode : "text";
}

/** The GUID of a `/ProcessTask/<guid>/v<n>` reference, lower-cased; null for anything else. */
function taskGuidOf(selectedTypeId: unknown): string | null {
  const match = typeof selectedTypeId === "string" ? TASK_REF.exec(selectedTypeId) : null;
  return match?.[1]?.toLowerCase() ?? null;
}

/** The first valid `linkedTasks` entry for this GUID, searching the exports in order; null if none. */
function linkedTaskFrom(taskId: string, exports: unknown[]): LinkedTaskRef | null {
  for (const exported of exports) {
    for (const entry of listOf(exported, "linkedTasks")) {
      const link = linkedTaskOf(entry);
      if (link !== null && link.id === taskId) return link;
    }
  }
  return null;
}

/** The first valid `linkedSubprocesses` entry for this uniqueIdentifier (case ignored), searching the exports in order; null if none. */
function linkedSubprocessFrom(wanted: string, exports: unknown[]): LinkedSubprocessRef | null {
  for (const exported of exports) {
    for (const entry of listOf(exported, "linkedSubprocesses")) {
      const link = linkedSubprocessOf(entry);
      if (link !== null && link.uniqueIdentifier.trim().toLowerCase() === wanted) return link;
    }
  }
  return null;
}

/** The array under `key` of an export; [] when the export or the array is missing or not an array. */
function listOf(exported: unknown, key: string): unknown[] {
  if (!isRecord(exported)) return [];
  const list = exported[key];
  return Array.isArray(list) ? list : [];
}

/** A `linkedTasks` entry, id lower-cased, only when all five fields are non-empty strings. */
function linkedTaskOf(value: unknown): LinkedTaskRef | null {
  if (!isRecord(value)) return null;
  const { id, packageId, packageVersion, name, frameworkIdentifier } = value;
  if (!isText(id) || !isText(packageId) || !isText(packageVersion) || !isText(name) || !isText(frameworkIdentifier)) {
    return null;
  }
  return { id: id.trim().toLowerCase(), packageId, packageVersion, name, frameworkIdentifier };
}

/** A `linkedSubprocesses` entry with a name and a uniqueIdentifier; manualTriggersJson kept only when it is text. */
function linkedSubprocessOf(value: unknown): LinkedSubprocessRef | null {
  if (!isRecord(value)) return null;
  const { name, uniqueIdentifier, manualTriggersJson } = value;
  if (!isText(name) || !isText(uniqueIdentifier)) return null;
  return typeof manualTriggersJson === "string"
    ? { name, uniqueIdentifier, manualTriggersJson }
    : { name, uniqueIdentifier };
}

/** A string with something besides spaces in it. */
function isText(value: unknown): value is string {
  return typeof value === "string" && value.trim() !== "";
}

/** Longest C# text a mapping step may carry (T089). */
const MAX_CODE_LENGTH = 4000;
const TODO_CODE = /^(TODO|"TODO")$/i;
const CLOSER = new Map([
  ["(", ")"],
  ["[", "]"],
  ["{", "}"],
]);
const CLOSERS = new Set(CLOSER.values());

/**
 * A light check of Claude's C# for a mapping step (T089, SPEC-port-process answer 5). It is not a compiler:
 * the text is non-empty, at most 4000 characters and not a TODO; its brackets nest outside literals and
 * comments; every string and char literal closes. A Frends reference such as `#result[Call orders].Body`
 * is plain text, its brackets counted like any other.
 */
export function isUsableCSharp(code: string): boolean {
  const text = code.trim();
  if (text === "" || text.length > MAX_CODE_LENGTH || TODO_CODE.test(text)) return false;
  const expected: string[] = [];
  let i = 0;
  while (i < text.length) {
    if (text.startsWith("//", i)) {
      const eol = text.indexOf("\n", i);
      i = eol === -1 ? text.length : eol + 1;
      continue;
    }
    if (text.startsWith("/*", i)) {
      const end = text.indexOf("*/", i + 2);
      if (end === -1) return false;
      i = end + 2;
      continue;
    }
    const literal = literalEnd(text, i);
    if (literal === -1) return false;
    if (literal !== null) {
      i = literal;
      continue;
    }
    const char = text[i]!;
    const closer = CLOSER.get(char);
    if (closer !== undefined) expected.push(closer);
    else if (CLOSERS.has(char) && expected.pop() !== char) return false;
    i += 1;
  }
  return expected.length === 0;
}

/**
 * Where the literal starting at `start` ends (just past it); -1 when it never closes; null when no literal
 * starts there. Covers "…", $"…" (a backslash escapes), @"…" and $@"…" / @$"… (verbatim: no escapes, "" is
 * one quote), """…""" raw strings, and '…' char literals. Braces inside $"…" count as text (lenient).
 */
function literalEnd(text: string, start: number): number | null {
  let i = start;
  let verbatim = false;
  let dollar = false;
  for (; text[i] === "@" || text[i] === "$"; i++) {
    if (text[i] === "@") verbatim = true;
    else dollar = true;
  }
  const quote = text[i];
  if (quote === "'") return verbatim || dollar ? null : escapedEnd(text, i, "'");
  if (quote !== '"') return null;
  if (!verbatim && text.startsWith('"""', i)) return rawEnd(text, i);
  return verbatim ? verbatimEnd(text, i) : escapedEnd(text, i, '"');
}

/** End of a literal closed by `quote` on the same line, where a backslash escapes the next character; -1 if not closed. */
function escapedEnd(text: string, start: number, quote: string): number {
  for (let j = start + 1; j < text.length; j++) {
    const char = text[j];
    if (char === "\\") j++;
    else if (char === quote) return j + 1;
    else if (char === "\n") return -1;
  }
  return -1;
}

/** End of a verbatim string: no escapes, `""` is one quote, a lone quote closes it; -1 if not closed. */
function verbatimEnd(text: string, start: number): number {
  for (let j = start + 1; j < text.length; j++) {
    if (text[j] !== '"') continue;
    if (text[j + 1] === '"') j++;
    else return j + 1;
  }
  return -1;
}

/** End of a """…""" raw string: it closes at the next run of at least as many quotes as opened it; -1 if not closed. */
function rawEnd(text: string, start: number): number {
  let open = start;
  while (text[open] === '"') open++;
  const width = open - start;
  let j = open;
  while (j < text.length) {
    if (text[j] !== '"') {
      j++;
      continue;
    }
    let run = j;
    while (text[run] === '"') run++;
    if (run - j >= width) return run;
    j = run;
  }
  return -1;
}
