/**
 * T049 — shared contract for round 9 (API endpoints ↔ Frends processes). Spec:
 * viet/archive/SPEC-api-processes.md. Pure types and constants: no Convex or Node imports, so the
 * browser bundle can use them too.
 */
import type { FrendsTarget, LinkedSubprocessRef, LinkedTaskRef } from "./frendsTypes";

/** Methods an OpenAPI path item can hold that the app treats as endpoints. */
export const ENDPOINT_METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"] as const;
export type EndpointMethod = (typeof ENDPOINT_METHODS)[number];

/** One operation of a spec. `path` is the spec's own key (e.g. "/items/{id}"), not prefixed by a server. */
export type SpecEndpoint = {
  method: EndpointMethod;
  path: string;
  summary?: string;
  operationId?: string;
};

/** A route a process exposes, from its HTTP / HTTP API trigger ("ANY" allowed). `route` starts with "/". */
export type ExposedRoute = { method: string; route: string };

/** How an endpoint got its process. "route" = computed match, never stored. */
export const LINK_ORIGINS = ["manual", "imported", "generated"] as const;
export type LinkOrigin = (typeof LINK_ORIGINS)[number];
export type EndpointProcessOrigin = LinkOrigin | "route";

/** One endpoint as the APIs page shows it (apiLinks.forSpec). */
export type EndpointRow = {
  method: EndpointMethod;
  path: string;
  summary?: string;
  /** The process shown for the endpoint: a stored link wins over a route match. */
  process: { documentName: string; origin: EndpointProcessOrigin } | null;
  /** All archived processes whose route matches (twins can give several), sorted by name. */
  routeMatches: string[];
};

export type EndpointCoverage = { covered: number; total: number };

/** A draft step: Claude proposes these; the skeleton turns each into a placeholder Expression. */
export const DRAFT_STEP_KINDS = ["step", "http", "subprocess", "mapping"] as const;
export type DraftStepKind = (typeof DRAFT_STEP_KINDS)[number];
export type FieldMapping = { from: string; to: string };

/**
 * A draft step (round 10, viet/archive/SPEC-draft-instructions.md). Claude proposes these; code validates
 * them (lib/draftPlan.ts) and the skeleton builds one element per step. Rows from round 9 have only
 * name + description and count as kind "step".
 */
export type DraftStep = {
  name: string;
  description: string;
  kind?: DraftStepKind;
  /** kind "http": method (GET…) and URL, which may hold `{{#env.Group.Var}}` references. */
  http?: { method: string; url: string };
  /** kind "subprocess": an archived subprocess. */
  subprocess?: { name: string; uniqueIdentifier: string };
  /** kind "mapping": field mappings, source → target. */
  mappings?: FieldMapping[];
  /** `#env.Group.Var` references the step uses. */
  envRefs?: string[];
  /** Set by validation when something the plan named was not found or was changed (shown in the UI). */
  note?: string;
  /** T089 — kind "mapping": the mapping as a C# expression (csharp mode); absent or invalid → text placeholder. */
  code?: string;
};

/** Longest description a user can give for a draft. */
export const MAX_DRAFT_INSTRUCTIONS = 4000;

/** What the archive offers to a draft (pickers + validation), from graphEdges. Sorted, unique. */
export type DraftInventory = {
  /** `#env.Group.Var` */
  envRefs: string[];
  subprocesses: Array<{ name: string; uniqueIdentifier: string }>;
};

/** Archive elements the skeleton copies so real steps match the user's Frends (secrets cleared). */
export type DraftTemplates = {
  /** A cleared HTTP Task element from the target environment and its package, or null when there is none. */
  httpTask: HttpTaskTemplate | null;
  /** Cleared CallActivity elements (with their subprocess links) keyed by lowercased subprocess GUID. */
  subprocessCalls: Record<string, SubprocessCallTemplate>;
};
/** T079 — an HTTP Task template and the package it needs (null when its source export does not say). */
export type HttpTaskTemplate = { element: Record<string, unknown>; linkedTask: LinkedTaskRef | null };
/** T079 — a CallActivity template and its subprocess link (null when its source export does not say). */
export type SubprocessCallTemplate = { element: Record<string, unknown>; linkedSubprocess: LinkedSubprocessRef | null };
/** Most steps a draft may have. */
export const MAX_DRAFT_STEPS = 8;

/** Round 18 — how a draft without an endpoint starts (Frends ManualTrigger / ScheduleTrigger). */
export const DRAFT_TRIGGER_KINDS = ["manual", "schedule"] as const;
export type DraftTriggerKind = (typeof DRAFT_TRIGGER_KINDS)[number];
/**
 * Round 18 — when a scheduled draft runs: once a day at "HH:MM", or every `interval` hours / minutes
 * (hours 1–23, minutes 1–59). Times are in the trigger's time zone (the template's, else Finnish time).
 */
export type ScheduleSpec = { every: "day"; at: string } | { every: "hours" | "minutes"; interval: number };
/** Round 18 — one parameter of a manual trigger (`#trigger.data.<name>`). */
export type ManualParameter = { name: string; description: string };
/**
 * Round 18 — a genuine trigger copied from the newest archived process of that kind in the space:
 * its Start element (parameters included) and, for manual triggers, one `manualTrigger` entry whose shape
 * new parameters copy. Null when the space has no such process (the skeleton then uses its built-in shape).
 */
export type TriggerTemplate = { start: Record<string, unknown>; manualParameter: Record<string, unknown> | null };
/** Round 18 — the trigger of a draft without an endpoint. */
export type TriggerSpec =
  | { kind: "manual"; parameters: ManualParameter[]; template?: TriggerTemplate | null }
  | { kind: "schedule"; schedule: ScheduleSpec; template?: TriggerTemplate | null };
/** Round 18 — endpoint fields for a DraftInput / PortTarget without an endpoint (ignored when `trigger` is set). */
export const NO_ENDPOINT = {
  method: "GET",
  basePath: "",
  path: "",
  openApiDocument: "",
  successStatus: 200,
  exampleBody: "",
} as const;

/** Input for lib/processSkeleton.buildDraftExport. */
export type DraftInput = {
  name: string;
  description: string;
  method: EndpointMethod;
  /** Base path of the API, "" or starting with "/" (e.g. "/api/v1/items"). */
  basePath: string;
  /** The spec path of the operation, starting with "/" (e.g. "/items/{id}"). */
  path: string;
  /** The operation's own OpenAPI document (YAML text), stored in the trigger. */
  openApiDocument: string;
  steps: DraftStep[];
  /** First 2xx status of the operation; 200 when none. */
  successStatus: number;
  /** Example success body as text (JSON), "" when the spec has none. */
  exampleBody: string;
  /** Stable GUID for the process (lowercase, with dashes). */
  uniqueIdentifier: string;
  /** Archive templates for http / subprocess steps; without them those steps fall back to Expressions. */
  templates?: DraftTemplates;
  /** T080 — the Frends environment the draft is written for; null/absent leaves its build values null. */
  target?: FrendsTarget | null;
  /** T080 — creation time as Frends writes `Modified` ("2026-12-02T10:00:00.000", no zone). */
  modified?: string;
  /**
   * Round 18 — set for a draft without an endpoint: the Start element is this trigger, the process ends in a
   * plain Return (no HttpResult), and the endpoint fields above are ignored (pass NO_ENDPOINT).
   */
  trigger?: TriggerSpec;
};

/** One process found in an uploaded file (lib/frendsBundle.parseFrendsUpload). */
export type UploadedProcess = {
  name: string;
  description: string;
  uniqueIdentifier: string;
  isSubprocess: boolean;
  /** HTTP / HTTP API trigger routes the process exposes. */
  routes: ExposedRoute[];
  /** The process in the single-export shape the app stores in documents.bpmn (JSON text). */
  processJson: string;
};

export type UploadParse =
  | { ok: true; format: "bundle" | "single"; processes: UploadedProcess[] }
  | { ok: false; reason: "not_json" | "not_frends" | "empty" };

/** Per-process status of a bulk import (importItems.status). */
export const IMPORT_ITEM_STATUSES = ["queued", "running", "saved", "updated", "skipped", "error"] as const;
export type ImportItemStatus = (typeof IMPORT_ITEM_STATUSES)[number];

/** T085 — fields a port may change, per element kind (SPEC-port-process answer 2). */
export const PORT_EDIT_FIELDS = ["expression", "url", "method", "message", "statusCode", "content", "parameter", "name", "description"] as const;
export type PortEditField = (typeof PORT_EDIT_FIELDS)[number];
/** Most edits applied in one port. */
export const MAX_PORT_EDITS = 40;
/** Longest value an edit may set. */
export const MAX_PORT_EDIT_VALUE = 8000;

/** One change Claude proposes to a copied element. `parameterName` only for field "parameter". */
export type PortEdit = {
  elementId: string;
  field: PortEditField;
  parameterName?: string | null;
  value: string;
  reason: string;
};

/** What Claude is shown about one element of the base process (values truncated for the prompt). */
export type PortOutlineItem = {
  id: string;
  /** Single-export type name, e.g. "Expression", "Task", "CallActivity". */
  type: string;
  name: string;
  /** One line: subprocess name, task reference, decision expression… */
  detail: string;
  /** Fields an edit may target on this element. */
  editable: PortEditField[];
  /** Current values of the editable fields ("parameter:<name>" for arguments), truncated. */
  values: Record<string, string>;
};

/** The endpoint a port is retargeted to. */
export type PortTarget = {
  name: string;
  description: string;
  method: EndpointMethod;
  /** Base path of the API, "" or starting with "/". */
  basePath: string;
  /** Spec path, starting with "/". */
  path: string;
  openApiDocument: string;
  uniqueIdentifier: string;
  /** As Frends writes `Modified` (no zone). */
  modified: string;
  /**
   * Round 18 — true for a copy without an endpoint: the base keeps its own trigger (any kind) and the endpoint
   * fields above are ignored (pass NO_ENDPOINT).
   */
  keepTrigger?: boolean;
};

export type PortChange = { elementId: string; elementName: string; field: PortEditField; reason: string };
export type PortRejection = { elementId: string; field: string; reason: string };

/** The ported export (single-export JSON text) and what happened to each edit. */
export type PortResult = {
  processJson: string;
  applied: PortChange[];
  rejected: PortRejection[];
  /** The copy's steps for the draft row (elements other than start, flows and branches, in element order). */
  steps: DraftStep[];
};
