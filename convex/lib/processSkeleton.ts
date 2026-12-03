/**
 * T052 — pure builder for a draft Frends process (SPEC-api-processes answer 4): an HttpApiTrigger
 * Start, one element per step, a Return with HttpResult, and BPMN XML with a matching diagram, all in
 * the single-export shape. T064 (SPEC-draft-instructions answer 4): a step's kind picks its element;
 * http and subprocess steps copy the archive templates when there are some. T117 (round 18): a draft
 * with `trigger` has a ManualTrigger or ScheduleTrigger Start and a plain Return instead. No Convex or Node imports.
 */
import {
  MAX_DRAFT_STEPS,
  type DraftInput,
  type DraftStep,
  type DraftTemplates,
  type EndpointMethod,
  type FieldMapping,
  type ScheduleSpec,
  type TriggerSpec,
} from "./apiTypes";
import { specServerBasePath } from "./endpointMatch";
import { ENV_REF, type LinkedSubprocessRef, type LinkedTaskRef } from "./frendsTypes";

type JsonRecord = Record<string, unknown>;

/** Fixed ids: the processDrafts tests and the BPMN both rely on them. */
const START_ID = "StartEvent_DRAFT";
const END_ID = "EndEvent_DRAFT";
const DEFAULT_OPENAPI = "3.0.1";
const DEFAULT_VERSION = "1.0.0";

/** Diagram geometry (BPMN DI). Events are 36 square; steps are 100 x 80 and 160 apart. */
const EVENT_SIZE = 36;
const EVENT_Y = 153;
const START_X = 184;
const FIRST_STEP_X = 280;
const STEP_STRIDE = 160;
const STEP_Y = 131;
const STEP_W = 100;
const STEP_H = 80;
const END_GAP = 32;

const XML_ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" };

type Box = { x: number; y: number; w: number; h: number };
/** The BPMN shape of a step: a Task (http from a template), a CallActivity (subprocess) or a script task. */
type StepTag = "task" | "callActivity" | "scriptTask";
type Node = { id: string; tag: "startEvent" | StepTag | "endEvent"; name: string; box: Box };
/** A step as built: its Frends element and the BPMN tag that draws it. */
type BuiltStep = {
  element: JsonRecord;
  tag: StepTag;
  name: string;
  /** The task package this step's element needs (T080). */
  linkedTask?: LinkedTaskRef;
  /** The subprocess this step's element calls (T080). */
  linkedSubprocess?: LinkedSubprocessRef;
};

/** `Modifier` of a generated draft: the app, not a person. */
const DRAFT_MODIFIER = "frends-docs";

/** T117 — the BPMN label of a draft's start node: a draft without an endpoint has no route to show. */
const TRIGGER_LABEL: Record<TriggerSpec["kind"], string> = { manual: "Manual trigger", schedule: "Schedule" };
/** T117 — the season start of a built-in schedule when the draft has no creation time. */
const DEFAULT_SEASON_START = "2026-01-01";
/** T117 — most `manualTrigger` entries a draft's trigger holds. */
const MAX_MANUAL_PARAMETERS = 20;

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function trimmedString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/** What a draft needs from the spec for one operation; null when the spec has no such operation. */
export function operationForDraft(
  spec: unknown,
  method: EndpointMethod,
  path: string,
): {
  basePath: string;
  openApiDocument: string;
  successStatus: number;
  exampleBody: string;
  summary: string;
  description: string;
} | null {
  if (!isRecord(spec) || !isRecord(spec.paths)) return null;
  const item = spec.paths[path];
  if (!isRecord(item)) return null;
  const methodKey = method.toLowerCase();
  const operation = item[methodKey];
  if (!isRecord(operation)) return null;

  const basePath = specServerBasePath(spec);
  const info = isRecord(spec.info) ? spec.info : {};
  const version = typeof info.version === "string" && info.version !== "" ? info.version : DEFAULT_VERSION;
  const summary = trimmedString(operation.summary);
  const description = trimmedString(operation.description);

  const responses = isRecord(operation.responses) ? operation.responses : {};
  const successStatus = successStatusOf(responses);
  // T091: as genuine Frends exports carry it (5 of 5 measured): JSON, two-space indent, the API's own
  // info and servers, only this operation under paths, and all components.
  const openApiDocument = JSON.stringify(
    {
      openapi: spec.openapi ?? DEFAULT_OPENAPI,
      info: isRecord(spec.info) && Object.keys(spec.info).length > 0 ? spec.info : { title: summary || `${method} ${path}`, version },
      servers: Array.isArray(spec.servers) && spec.servers.length > 0 ? spec.servers : [{ url: basePath || "/" }],
      paths: { [path]: { [methodKey]: operation } },
      ...(spec.components ? { components: spec.components } : {}),
    },
    null,
    2,
  );

  return {
    basePath,
    openApiDocument,
    successStatus,
    exampleBody: exampleBodyOf(responses[String(successStatus)]),
    summary,
    description,
  };
}

/** The smallest numeric 2xx response key ("2XX" and "default" do not count); 200 when there is none. */
function successStatusOf(responses: JsonRecord): number {
  const codes = Object.keys(responses)
    .filter((key) => /^2\d\d$/.test(key))
    .map(Number);
  return codes.length === 0 ? 200 : Math.min(...codes);
}

/**
 * The example body of a response, as JSON text: application/json `example`, else the first
 * `examples[*].value`, else the schema's `example`. "" when there is none. Only `undefined` counts
 * as missing, so a `null`, `0` or `false` example is kept.
 */
function exampleBodyOf(response: unknown): string {
  if (!isRecord(response) || !isRecord(response.content)) return "";
  const media = response.content["application/json"];
  if (!isRecord(media)) return "";
  const candidates = [media.example, firstExampleValue(media.examples), isRecord(media.schema) ? media.schema.example : undefined];
  const example = candidates.find((candidate) => candidate !== undefined);
  return example === undefined ? "" : JSON.stringify(example, null, 2);
}

function firstExampleValue(examples: unknown): unknown {
  if (!isRecord(examples)) return undefined;
  for (const entry of Object.values(examples)) {
    if (isRecord(entry) && entry.value !== undefined) return entry.value;
  }
  return undefined;
}

/** The draft as single-export JSON text. Deterministic for the same input. */
export function buildDraftExport(input: DraftInput): string {
  const built = input.steps.slice(0, MAX_DRAFT_STEPS).map((step, index) => buildStep(index + 1, step, input.templates));
  const route = `${input.basePath}${input.path}`;
  const trigger = input.trigger;
  const nodes = layoutNodes(trigger ? TRIGGER_LABEL[trigger.kind] : route, built, trigger ? "End" : "Response");
  const start = trigger ? triggerStartElement(input, trigger) : startElement(input, route);
  const end = trigger ? triggerReturnElement() : returnElement(input);
  const elementParameters = [start, ...built.map((item) => item.element), end];
  const target = input.target ?? null;
  const exported = {
    triggers: [],
    majorVersion: 0,
    minorVersion: 1,
    changeDescription: trigger ? "Draft generated from a description" : "Draft generated from the API spec",
    manualTrigger: trigger ? manualTriggerOf(trigger) : [],
    // T080: the build values of the environment the templates came from; null when unknown (reported
    // by validateFrendsBundle), never a fixed guess.
    targetFramework: target?.targetFramework ?? null,
    frendsVersion: target?.frendsVersion ?? null,
    processExecutionVersion: target?.processExecutionVersion ?? null,
    modified: input.modified ?? null,
    modifier: DRAFT_MODIFIER,
    linkedTasks: uniqueBy(
      built.flatMap((item) => (item.linkedTask ? [item.linkedTask] : [])),
      (ref) => ref.id,
    ),
    linkedSubprocesses: uniqueBy(
      built.flatMap((item) => (item.linkedSubprocess ? [item.linkedSubprocess] : [])),
      (ref) => ref.uniqueIdentifier.toLowerCase(),
    ),
    requiredEnvironmentVariables: envRefsIn(elementParameters),
    name: input.name,
    description: input.description,
    uniqueIdentifier: input.uniqueIdentifier,
    version: 1,
    isDraft: false,
    isSubprocess: false,
    hasGlobalErrorHandler: false,
    apiSpecId: null,
    processVariables: [],
    bpmn: buildBpmn(nodes),
    elementParameters,
  };
  return JSON.stringify(exported, null, 2);
}

/** Element keys in the fixed order; keys a kind does not use are null. */
function element(
  id: string,
  type: string,
  parameters: JsonRecord,
  extra: { selectedTypeId?: string; name?: string; description?: string } = {},
): JsonRecord {
  return {
    id,
    type,
    parameters,
    selectedTypeId: extra.selectedTypeId ?? null,
    promoteResultAs: null,
    name: extra.name ?? null,
    description: extra.description ?? null,
    isDefault: null,
    shouldRetry: null,
    maxRetryCount: null,
    shouldNotLogResult: null,
  };
}

function startElement(input: DraftInput, route: string): JsonRecord {
  const parameters = {
    routeTemplate: route.replace(/^\/+/, ""),
    isPrivate: false,
    corsEnabled: false,
    allowedOrigins: "",
    allowedSchemes: "HTTPS",
    httpMethod: input.method,
    references: ["data", "data.httpBody", "data.query", "data.path", "data.header"],
    openApiDocument: input.openApiDocument,
    basePath: input.basePath || "/",
    auth: "ApiKey",
    oAuth2Options: null,
  };
  return element(START_ID, "Start", parameters, {
    selectedTypeId: "HttpApiTrigger",
    name: route,
    description: input.description,
  });
}

/** A step's element and BPMN tag, by its kind. A kind without its data (no URL, no subprocess) is a plain step. */
function buildStep(index: number, step: DraftStep, templates: DraftTemplates | undefined): BuiltStep {
  const description = descriptionOf(step);
  const http = step.kind === "http" ? step.http : undefined;
  const subprocess = step.kind === "subprocess" ? step.subprocess : undefined;
  if (http && http.url.trim() !== "") {
    const template = templates?.httpTask;
    if (template) {
      return {
        element: httpTaskElement(index, step, http, description, template.element),
        tag: "task",
        name: step.name,
        ...(template.linkedTask ? { linkedTask: template.linkedTask } : {}),
      };
    }
    return expressionStep(index, step, `step${index}`, http.url, description);
  }
  if (subprocess) {
    const call = templates?.subprocessCalls[subprocess.uniqueIdentifier.toLowerCase()];
    return {
      element: subprocessElement(index, step, subprocess.uniqueIdentifier, description, call?.element),
      tag: "callActivity",
      name: step.name,
      ...(call?.linkedSubprocess ? { linkedSubprocess: call.linkedSubprocess } : {}),
    };
  }
  if (step.kind === "mapping") {
    // T089: Claude's C# is the expression, used as written; a step without it keeps the text placeholder.
    if (typeof step.code === "string" && step.code.trim() !== "") {
      const element = expressionElement(index, step, `map${index}`, step.code, description);
      return { element, tag: "scriptTask", name: step.name };
    }
    // Env refs go into the expression too: graph extraction and the doc's 2.4 table read parameters only.
    const mapped = (step.mappings ?? []).map(mappingText).join("; ");
    const value = step.envRefs && step.envRefs.length > 0 ? `${mapped} (uses ${step.envRefs.join(", ")})` : mapped;
    return expressionStep(index, step, `map${index}`, value, description);
  }
  return expressionStep(index, step, `step${index}`, plainStepText(step), description);
}

/** A step drawn as a script task: a csharp Expression assigning `value`. */
function expressionStep(
  index: number,
  step: DraftStep,
  variableName: string,
  value: string,
  description: string,
): BuiltStep {
  const element = expressionElement(index, step, variableName, csharpString(value), description);
  return { element, tag: "scriptTask", name: step.name };
}

/** The step's own text, then a line each for its mappings, env refs and note; only the lines that apply. */
function descriptionOf(step: DraftStep): string {
  const mappings = step.mappings ?? [];
  const refs = step.envRefs ?? [];
  const lines = [
    mappings.length > 0 ? `Mappings: ${mappings.map(mappingText).join(", ")}` : "",
    refs.length > 0 ? `Environment variables: ${refs.join(", ")}` : "",
    step.note ? `Note: ${step.note}` : "",
  ];
  return [step.description, ...lines].filter((line) => line !== "").join("\n");
}

function mappingText(mapping: FieldMapping): string {
  return `${mapping.from} -> ${mapping.to}`;
}

/** The TODO of a plain step, naming the env refs it uses so the graph and the 2.4 table see them. */
function plainStepText(step: DraftStep): string {
  const refs = step.envRefs ?? [];
  return refs.length > 0 ? `TODO: uses ${refs.join(", ")}` : "TODO";
}

/** An HTTP Task copied from the archive template: Method in select mode, Url in text mode, the rest kept. */
function httpTaskElement(
  index: number,
  step: DraftStep,
  http: { method: string; url: string },
  description: string,
  template: JsonRecord,
): JsonRecord {
  const copy = copyJson(template);
  copy.id = `Activity_draft${index}`;
  copy.type = "Task";
  copy.name = step.name;
  copy.description = description;
  const parameters = childRecord(copy, "parameters");
  const input = childRecord(parameters, "input");
  input.Method = { mode: "select", value: http.method.toUpperCase() };
  input.Url = { mode: "text", value: http.url };
  return copy;
}

/** A CallActivity copied from the archive call of this subprocess (parameters kept), else one with no parameters. */
function subprocessElement(
  index: number,
  step: DraftStep,
  uid: string,
  description: string,
  template: JsonRecord | undefined,
): JsonRecord {
  if (template) {
    const copy = copyJson(template);
    copy.id = `Activity_draft${index}`;
    copy.type = "CallActivity";
    copy.name = step.name;
    copy.description = description;
    return copy;
  }
  return element(`Activity_draft${index}`, "CallActivity", {}, { selectedTypeId: uid, name: step.name, description });
}

/** A csharp Expression that assigns `source` (C# source, used as written) to `variableName`. */
function expressionElement(
  index: number,
  step: DraftStep,
  variableName: string,
  source: string,
  description: string,
): JsonRecord {
  return element(
    `Activity_draft${index}`,
    "Expression",
    {
      variableName,
      variableExpression: { mode: "csharp", value: source },
      shouldAssignVariable: { mode: "toggle", value: true },
    },
    { name: step.name, description },
  );
}

/** The record under `key`, created empty when the object has none or holds something that is not a record. */
function childRecord(parent: JsonRecord, key: string): JsonRecord {
  const existing = parent[key];
  if (isRecord(existing)) return existing;
  const created: JsonRecord = {};
  parent[key] = created;
  return created;
}

/** A deep copy of JSON-shaped data, so an archive template is never changed by the copy. */
function copyJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

const CS_ESCAPES: Record<string, string> = { "\\": "\\\\", '"': '\\"', "\r": "\\r", "\n": "\\n" };

/** A C# string literal: the text in double quotes, with backslash, quote, CR and LF escaped in one pass. */
function csharpString(text: string): string {
  return `"${text.replace(/[\\"\r\n]/g, (char) => CS_ESCAPES[char]!)}"`;
}

function returnElement(input: DraftInput): JsonRecord {
  return element(END_ID, "Return", {
    httpResult: {
      httpStatusCode: { mode: "integer", value: input.successStatus },
      httpContent: { mode: "text", value: input.exampleBody },
      httpContentType: { mode: "text", value: "application/json" },
      httpContentEncoding: { mode: "text", value: "utf-8" },
      httpHeaders: [],
    },
  }, { selectedTypeId: "HttpResult", name: "Response" });
}

// ---------------------------------------------------------------------------------------------
// T117 — a draft without an endpoint: a ManualTrigger or ScheduleTrigger Start and a plain Return
// ---------------------------------------------------------------------------------------------

/** The template's Start and manual entry, each only when it is a record (a stored template may be partial). */
function templatePartsOf(trigger: TriggerSpec): { start: JsonRecord | null; manualParameter: JsonRecord | null } {
  const template = trigger.template ?? null;
  return {
    start: template && isRecord(template.start) ? template.start : null,
    manualParameter: template && isRecord(template.manualParameter) ? template.manualParameter : null,
  };
}

/** The Start of a draft without an endpoint: the template's Start with all its keys, else the genuine built-in one. */
function triggerStartElement(input: DraftInput, trigger: TriggerSpec): JsonRecord {
  const templateStart = templatePartsOf(trigger).start;
  if (templateStart) {
    const copy = copyJson(templateStart);
    copy.id = START_ID;
    copy.name = input.name;
    if (trigger.kind === "schedule") scheduleParameters(childRecord(copy, "parameters"), trigger.schedule);
    return copy;
  }
  if (trigger.kind === "manual") {
    return element(START_ID, "Start", {}, { selectedTypeId: "ManualTrigger", name: input.name });
  }
  const parameters = builtInScheduleParameters(input.modified);
  scheduleParameters(parameters, trigger.schedule);
  const start = element(START_ID, "Start", parameters, { selectedTypeId: "ScheduleTrigger", name: input.name });
  return { ...start, shouldDispose: null };
}

/** The genuine built-in schedule parameters: a daily run at midnight in the FLE time zone. */
function builtInScheduleParameters(modified: string | undefined): JsonRecord {
  return {
    startTimeMinute: "00",
    startTimeHour: "00",
    endTimeMinute: "00",
    endTimeHour: "23",
    endTime: "23:00",
    startTime: "00:00",
    recurring: true,
    repeatDelay: 1,
    repeatDelaySeconds: 3600,
    limitToOneConcurrentExecution: true,
    cycleRecurEvery: 1,
    cycleType: "Daily",
    cycleLength: 1,
    seasonStartDate: seasonStartOf(modified),
    seasonEndDate: null,
    cycleDaysOfWeek: "None",
    cycleMonths: "None",
    cycleDaysString: "",
    cycleDayRanks: "None",
    monthlyCycleType: "OnDays",
    repeatDelayType: 3600,
    timeZone: "FLE Standard Time",
  };
}

/** The date part of the creation time ("2026-12-02T10:00:00.000" gives "2026-12-02"), else DEFAULT_SEASON_START. */
function seasonStartOf(modified: string | undefined): string {
  const match = /^\d{4}-\d{2}-\d{2}/.exec(modified ?? "");
  return match ? match[0] : DEFAULT_SEASON_START;
}

/**
 * Applies a schedule to Start parameters: once a day at a time, or a repeat every N hours / minutes over
 * the whole day. Recurrence keys are set; every other parameter (time zone, season) is kept.
 */
function scheduleParameters(parameters: JsonRecord, schedule: ScheduleSpec): void {
  parameters.cycleType = "Daily";
  parameters.cycleRecurEvery = 1;
  if (schedule.every === "day") {
    const [hour, minute] = clockOf(schedule.at);
    parameters.recurring = false;
    parameters.startTime = `${hour}:${minute}`;
    parameters.startTimeHour = hour;
    parameters.startTimeMinute = minute;
    return;
  }
  const hours = schedule.every === "hours";
  const unitSeconds = hours ? 3600 : 60;
  const interval = clampInterval(schedule.interval, hours ? 23 : 59);
  parameters.recurring = true;
  parameters.repeatDelay = interval;
  parameters.repeatDelayType = unitSeconds;
  parameters.repeatDelaySeconds = interval * unitSeconds;
  parameters.startTime = "00:00";
  parameters.startTimeHour = "00";
  parameters.startTimeMinute = "00";
  parameters.endTime = "23:59";
  parameters.endTimeHour = "23";
  parameters.endTimeMinute = "59";
}

/** "HH:MM" as zero-padded [hour, minute]; a malformed or out-of-range time is midnight. */
function clockOf(at: string): [string, string] {
  const match = /^(\d{1,2}):(\d{2})$/.exec(trimmedString(at));
  const hour = match ? Number(match[1]) : NaN;
  const minute = match ? Number(match[2]) : NaN;
  return hour <= 23 && minute <= 59 ? [padTwo(hour), padTwo(minute)] : ["00", "00"];
}

function padTwo(value: number): string {
  return String(value).padStart(2, "0");
}

/** A whole interval from 1 to `max`; a value that is not a finite number counts as 1. */
function clampInterval(value: number, max: number): number {
  return Number.isFinite(value) ? Math.min(max, Math.max(1, Math.trunc(value))) : 1;
}

/** The `manualTrigger` entries of a manual trigger: one per named parameter, the template's entry or the built-in one. */
function manualTriggerOf(trigger: TriggerSpec): JsonRecord[] {
  if (trigger.kind !== "manual") return [];
  const templateEntry = templatePartsOf(trigger).manualParameter;
  const seen = new Set<string>();
  const entries: JsonRecord[] = [];
  for (const parameter of trigger.parameters) {
    const name = trimmedString(parameter.name);
    if (name === "" || seen.has(name.toLowerCase())) continue;
    seen.add(name.toLowerCase());
    const entry = templateEntry ? copyJson(templateEntry) : builtInManualParameter();
    entry.name = name;
    entry.description = trimmedString(parameter.description);
    entries.push(entry);
    if (entries.length === MAX_MANUAL_PARAMETERS) break;
  }
  return entries;
}

/** The genuine built-in `manualTrigger` entry of a text parameter; the caller sets its name and description. */
function builtInManualParameter(): JsonRecord {
  return {
    type: "System.String",
    inputType: "text",
    parameterType: "TextParameter",
    defaultValue: "",
    displayOption: "",
    conditionalDisplayProperty: "",
    conditionalDisplayValues: [],
    isInvalid: false,
    invalidString: "",
    name: "",
    isSecret: false,
    description: "",
  };
}

/** The End of a draft without an endpoint: a plain Return of null, with no HTTP result. */
function triggerReturnElement(): JsonRecord {
  return element(END_ID, "Return", { expression: { mode: "csharp", value: "null" } });
}

function stepBox(index: number): Box {
  return { x: FIRST_STEP_X + index * STEP_STRIDE, y: STEP_Y, w: STEP_W, h: STEP_H };
}

/** Start (labelled `startLabel`), the steps in order, then End; each with its diagram box. */
/** `endLabel`: "Response" for an HTTP API draft (it answers the call), "End" for a manual or scheduled one. */
function layoutNodes(startLabel: string, built: BuiltStep[], endLabel: string): Node[] {
  const lastStep = built.length - 1;
  const endX = built.length === 0 ? FIRST_STEP_X : stepBox(lastStep).x + STEP_STRIDE + END_GAP;
  return [
    { id: START_ID, tag: "startEvent", name: startLabel, box: { x: START_X, y: EVENT_Y, w: EVENT_SIZE, h: EVENT_SIZE } },
    ...built.map((step, index) => ({
      id: `Activity_draft${index + 1}`,
      tag: step.tag,
      name: step.name,
      box: stepBox(index),
    })),
    { id: END_ID, tag: "endEvent", name: endLabel, box: { x: endX, y: EVENT_Y, w: EVENT_SIZE, h: EVENT_SIZE } },
  ];
}

/** A straight sequence: Flow_draft{k} joins node k-1 to node k (1-based flows). */
function buildBpmn(nodes: Node[]): string {
  const last = nodes.length - 1;
  const processLines = nodes.flatMap((node, index) => {
    const incoming = index > 0 ? [`<bpmn2:incoming>Flow_draft${index}</bpmn2:incoming>`] : [];
    const outgoing = index < last ? [`<bpmn2:outgoing>Flow_draft${index + 1}</bpmn2:outgoing>`] : [];
    return [`<bpmn2:${node.tag} id="${node.id}" name="${escapeXml(node.name)}">`, ...incoming, ...outgoing, `</bpmn2:${node.tag}>`];
  });
  for (let k = 1; k <= last; k++) {
    processLines.push(
      `<bpmn2:sequenceFlow id="Flow_draft${k}" sourceRef="${nodes[k - 1]!.id}" targetRef="${nodes[k]!.id}" />`,
    );
  }

  const shapes = nodes.map(
    (node) =>
      `<bpmndi:BPMNShape id="${node.id}_di" bpmnElement="${node.id}"><dc:Bounds x="${node.box.x}" y="${node.box.y}" width="${node.box.w}" height="${node.box.h}" /></bpmndi:BPMNShape>`,
  );
  const edges: string[] = [];
  for (let k = 1; k <= last; k++) {
    const source = nodes[k - 1]!.box;
    const target = nodes[k]!.box;
    const from = { x: source.x + source.w, y: source.y + source.h / 2 };
    const to = { x: target.x, y: target.y + target.h / 2 };
    edges.push(
      `<bpmndi:BPMNEdge id="Flow_draft${k}_di" bpmnElement="Flow_draft${k}"><di:waypoint x="${from.x}" y="${from.y}" /><di:waypoint x="${to.x}" y="${to.y}" /></bpmndi:BPMNEdge>`,
    );
  }

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<bpmn2:definitions xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:bpmn2="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI" xmlns:dc="http://www.omg.org/spec/DD/20100524/DC" xmlns:di="http://www.omg.org/spec/DD/20100524/DI" id="sample-diagram" targetNamespace="http://bpmn.io/schema/bpmn" xsi:schemaLocation="http://www.omg.org/spec/BPMN/20100524/MODEL BPMN20.xsd">',
    '<bpmn2:process id="Process_1" isExecutable="false">',
    ...processLines,
    "</bpmn2:process>",
    '<bpmndi:BPMNDiagram id="BPMNDiagram_1"><bpmndi:BPMNPlane id="BPMNPlane_1" bpmnElement="Process_1">',
    ...shapes,
    ...edges,
    "</bpmndi:BPMNPlane></bpmndi:BPMNDiagram></bpmn2:definitions>",
  ].join("\n");
}

function escapeXml(text: string): string {
  return text.replace(/[&<>"']/g, (char) => XML_ESCAPES[char]!);
}

/** The `bpmn` XML of a single-export JSON text (a draft's processJson), or null when it has none (T074). */
export function draftBpmnXml(processJson: string): string | null {
  try {
    const parsed: unknown = JSON.parse(processJson);
    if (typeof parsed !== "object" || parsed === null) return null;
    const bpmn = (parsed as { bpmn?: unknown }).bpmn;
    return typeof bpmn === "string" && bpmn.includes("<bpmn") ? bpmn : null;
  } catch {
    return null;
  }
}

/** `Group.Name` of every `#env.Group.Name` in the elements' parameters, in order of appearance (T080). */
function envRefsIn(elements: JsonRecord[]): string[] {
  const refs: string[] = [];
  for (const element of elements) {
    for (const match of JSON.stringify(element.parameters ?? null).matchAll(ENV_REF)) {
      if (!refs.includes(match[1]!)) refs.push(match[1]!);
    }
  }
  return refs;
}

function uniqueBy<T>(items: T[], key: (item: T) => string): T[] {
  const seen = new Set<string>();
  return items.filter((item) => {
    const k = key(item);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}
