/**
 * T035 — pure extractor for the Frends dependency graph. The contract (edge keys, uses, merge and
 * sort rules) lives in ./graphTypes.ts; the spec is viet/archive/SPEC-dependency-graph.md. Deterministic:
 * no LLM, no I/O, no Convex or Node imports. Env references use the same matcher as
 * collectReferences in ./frendsPrompt.ts, so the graph and the generated 2.4 table agree.
 */
import {
  GRAPH_MAX_DETAIL,
  GRAPH_MAX_USES,
  GRAPH_RELS,
  type ExtractedEdge,
  type GraphExtract,
  type GraphNodeType,
  type GraphRel,
  type GraphUse,
} from "./graphTypes";

type Where = { elementId: string; elementName: string };
/** Where an edge points. `uses` is filled per element by addUse. */
type Target = { toKey: string; toType: GraphNodeType; toLabel: string; group?: string };
type Slot = { edge: ExtractedEdge; elementIds: Set<string> };
type Book = Map<string, Slot>;

/** Same matcher as collectReferences in ./frendsPrompt.ts: every reference in a string. */
const ENV_REFERENCES = /#env\.\w+\.\w+/g;
/** The first `#env.Group.Var` in an expression; its group is the target. */
const FIRST_ENV_GROUP = /#env\.(\w+)\.\w+/;
/** A literal `http(s)://host`. The host starts right after `://` and ends at `:`, `/` or a quote. */
const LITERAL_HOST = /https?:\/\/(?:[^\/\s"'@?#]*@)?([a-z0-9][a-z0-9._-]*)/i;
/** `user:secret@` in a literal URL. Redacted from every detail string. */
const USERINFO = /(https?:\/\/)[^\/\s"'@?#]*@/gi;
const PLAIN_METHOD = /^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)$/i;
const ENV_PREFIX = "#env.";

/** Extracts the graph edges of one Frends export. Never throws: malformed elements are skipped. */
export function extractGraph(raw: string): GraphExtract {
  const root = parseRecord(raw);
  if (root === null) return { ok: false, reason: "not_json" };
  const list = root.elementParameters;
  if (!Array.isArray(list)) return { ok: false, reason: "no_elements" };
  const elements: unknown[] = list;

  const labels = subprocessLabels(elements);
  const book: Book = new Map();
  elements.forEach((value, index) => {
    if (!isRecord(value) || value.type === "TestTask") return;
    try {
      visit(value, index, labels, book);
    } catch {
      // One unreadable element contributes nothing; the rest of the export still counts.
    }
  });

  const uid = stringOf(root.uniqueIdentifier).trim();
  const label = stringOf(root.name).trim();
  return {
    ok: true,
    process: {
      key: uid === "" ? `process:name:${label.toLowerCase()}` : `process:${uid.toLowerCase()}`,
      label,
      isSubprocess: root.isSubprocess === true,
    },
    edges: [...book.values()].map((slot) => slot.edge).sort(compareEdges),
  };
}

function visit(element: Record<string, unknown>, index: number, labels: Map<string, string>, book: Book): void {
  const where: Where = { elementId: idOf(element, index), elementName: nameOf(element) };
  addEnvUses(element.parameters, where, book);
  const type = element.type;
  if (type === "Start") addTrigger(element, where, book);
  else if (type === "CallActivity") addSubprocess(element, where, "CALLS_SUBPROCESS", labels, book);
  else if (type === "GlobalErrorHandler") addSubprocess(element, where, "ERROR_HANDLER", labels, book);
  else if (type === "Task") addTask(element, where, book);
}

/** TRIGGERED_BY for every Start element, plus EXPOSES for HTTP and HttpApi triggers with a route. */
function addTrigger(element: Record<string, unknown>, where: Where, book: Book): void {
  const selected = stringOf(element.selectedTypeId).trim();
  const kind = triggerKind(selected);
  const parameters = recordOf(element.parameters);
  let detail: string | undefined;
  if (kind === "schedule") detail = scheduleDetail(parameters);
  if (kind === "http" || kind === "httpapi") {
    const route = routeOf(textOf(parameters.routeTemplate));
    if (route !== "") {
      const method = methodOf(parameters.httpMethod);
      detail = `${method} /${route}`;
      addUse(
        book,
        "EXPOSES",
        { toKey: `ep:${method} /${route.toLowerCase()}`, toType: "endpoint", toLabel: `${method} /${route}` },
        makeUse(where),
      );
    }
  }
  addUse(
    book,
    "TRIGGERED_BY",
    { toKey: `trigger:${kind}`, toType: "trigger", toLabel: selected === "" ? "unknown" : selected },
    makeUse(where, detail),
  );
}

/** CALLS_HTTP when the task has `input.Url`, else CALLS_SFTP when it has `connection.Address`. */
function addTask(element: Record<string, unknown>, where: Where, book: Book): void {
  const parameters = recordOf(element.parameters);
  const input = recordOf(parameters.input);
  if ("Url" in input) {
    const url = textOf(input.Url);
    const detail = `${httpMethodOf(input.Method)} ${url}`;
    addCall(book, "CALLS_HTTP", "dynamic:http", url, detail, where);
    return;
  }
  const connection = recordOf(parameters.connection);
  if ("Address" in connection) {
    const address = textOf(connection.Address);
    addCall(book, "CALLS_SFTP", "dynamic:sftp", address, address, where);
  }
}

/** CALLS_SUBPROCESS (CallActivity) or ERROR_HANDLER (GlobalErrorHandler): the callee's uniqueIdentifier. */
function addSubprocess(
  element: Record<string, unknown>,
  where: Where,
  rel: GraphRel,
  labels: Map<string, string>,
  book: Book,
): void {
  const guid = guidOf(element);
  if (guid === "") return;
  addUse(book, rel, { toKey: `process:${guid}`, toType: "process", toLabel: labels.get(guid) ?? guid }, makeUse(where));
}

/** One CALLS_HTTP / CALLS_SFTP edge: a literal host, else the env group of the first `#env` ref, else dynamic. */
function addCall(
  book: Book,
  rel: GraphRel,
  dynamicKey: string,
  expression: string,
  detail: string,
  where: Where,
): void {
  addUse(book, rel, targetOf(expression, dynamicKey), makeUse(where, detail));
}

/** USES_ENV and USES_ENV_GROUP for each `#env` reference in the element's parameters (refs only, no values). */
function addEnvUses(parameters: unknown, where: Where, book: Book): void {
  if (typeof parameters !== "object" || parameters === null) return;
  const references = new Set<string>();
  collectReferences(parameters, references);
  for (const reference of references) {
    const key = reference.slice(ENV_PREFIX.length);
    const [, group = ""] = reference.split(".");
    addUse(book, "USES_ENV", { toKey: `env:${key}`, toType: "envVar", toLabel: key, group }, makeUse(where));
    addUse(book, "USES_ENV_GROUP", { toKey: `envg:${group}`, toType: "envGroup", toLabel: group, group }, makeUse(where));
  }
}

function collectReferences(value: unknown, found: Set<string>): void {
  if (typeof value === "string") {
    for (const match of value.match(ENV_REFERENCES) ?? []) found.add(match);
  } else if (typeof value === "object" && value !== null) {
    for (const nested of Object.values(value)) collectReferences(nested, found);
  }
}

function targetOf(expression: string, dynamicKey: string): Target {
  const host = LITERAL_HOST.exec(expression);
  if (host !== null) {
    const name = host[1].toLowerCase();
    return { toKey: `host:${name}`, toType: "host", toLabel: name };
  }
  const env = FIRST_ENV_GROUP.exec(expression);
  if (env !== null) {
    const group = env[1];
    return { toKey: `envg:${group}`, toType: "envGroup", toLabel: group, group };
  }
  return { toKey: dynamicKey, toType: "dynamic", toLabel: "dynamic" };
}

/** Most common element name per callee GUID across CallActivity and GlobalErrorHandler; ties go to the name seen first. */
function subprocessLabels(elements: unknown[]): Map<string, string> {
  const counts = new Map<string, Map<string, number>>();
  elements.forEach((value) => {
    if (!isRecord(value) || value.type === "TestTask") return;
    if (value.type !== "CallActivity" && value.type !== "GlobalErrorHandler") return;
    const guid = guidOf(value);
    const name = nameOf(value);
    if (guid === "" || name === "") return;
    const byName = counts.get(guid) ?? new Map<string, number>();
    byName.set(name, (byName.get(name) ?? 0) + 1);
    counts.set(guid, byName);
  });
  const labels = new Map<string, string>();
  for (const [guid, byName] of counts) {
    let best = guid;
    let bestCount = 0;
    for (const [name, count] of byName) {
      if (count > bestCount) {
        best = name;
        bestCount = count;
      }
    }
    labels.set(guid, best);
  }
  return labels;
}

function addUse(book: Book, rel: GraphRel, target: Target, use: GraphUse): void {
  const key = `${rel} ${target.toKey}`;
  let slot = book.get(key);
  if (slot === undefined) {
    const edge: ExtractedEdge = {
      rel,
      toKey: target.toKey,
      toType: target.toType,
      toLabel: target.toLabel,
      uses: [],
    };
    if (target.group !== undefined) edge.group = target.group;
    slot = { edge, elementIds: new Set<string>() };
    book.set(key, slot);
  }
  if (slot.elementIds.has(use.elementId) || slot.edge.uses.length >= GRAPH_MAX_USES) return;
  slot.elementIds.add(use.elementId);
  slot.edge.uses.push(use);
}

/** A use carries `detail` only when there is one; the key is omitted otherwise. */
function makeUse(where: Where, detail?: string): GraphUse {
  const use: GraphUse = { elementId: where.elementId, elementName: where.elementName };
  const text = detail === undefined ? "" : detailText(detail);
  if (text !== "") use.detail = text;
  return use;
}

/** Whitespace collapsed, userinfo redacted, truncated to GRAPH_MAX_DETAIL without splitting a surrogate pair. */
function detailText(text: string): string {
  const flat = text.replace(/\s+/g, " ").trim().replace(USERINFO, "$1***@");
  if (flat.length <= GRAPH_MAX_DETAIL) return flat;
  const head = flat.slice(0, GRAPH_MAX_DETAIL);
  const last = head.charCodeAt(head.length - 1);
  return last >= 0xd800 && last <= 0xdbff ? head.slice(0, -1) : head;
}

function triggerKind(selected: string): string {
  const kind = selected.toLowerCase().replace(/trigger$/, "").trim();
  return kind === "" ? "unknown" : kind;
}

/** "Daily 00:10", plus ", every N" when repeatDelay is above 1. */
function scheduleDetail(parameters: Record<string, unknown>): string {
  const when = [textOf(parameters.cycleType).trim(), textOf(parameters.startTime).trim()]
    .filter((part) => part !== "")
    .join(" ");
  const every = numberOf(parameters.repeatDelay);
  if (every === undefined || every <= 1) return when;
  return when === "" ? `every ${every}` : `${when}, every ${every}`;
}

/** Route without leading or trailing slashes; the caller adds one leading slash. */
function routeOf(template: string): string {
  return template.trim().replace(/^\/+/, "").replace(/\/+$/, "");
}

function methodOf(value: unknown): string {
  const text = textOf(value).trim().toUpperCase();
  return text === "" ? "ANY" : text;
}

/** The plain HTTP verb, uppercased; "?" when the value is missing or an expression. */
function httpMethodOf(value: unknown): string {
  const text = textOf(value).trim();
  return PLAIN_METHOD.test(text) ? text.toUpperCase() : "?";
}

function guidOf(element: Record<string, unknown>): string {
  return stringOf(element.selectedTypeId).trim().toLowerCase();
}

function idOf(element: Record<string, unknown>, index: number): string {
  const id = element.id;
  if (typeof id === "string" && id.trim() !== "") return id;
  if (typeof id === "number" && Number.isFinite(id)) return String(id);
  return `index:${index}`;
}

function nameOf(element: Record<string, unknown>): string {
  return stringOf(element.name).trim();
}

function compareEdges(a: ExtractedEdge, b: ExtractedEdge): number {
  const byRel = GRAPH_RELS.indexOf(a.rel) - GRAPH_RELS.indexOf(b.rel);
  if (byRel !== 0) return byRel;
  return compareText(a.toKey, b.toKey);
}

function parseRecord(raw: string): Record<string, unknown> | null {
  if (typeof raw !== "string") return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  return isRecord(parsed) ? parsed : null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function recordOf(value: unknown): Record<string, unknown> {
  return isRecord(value) ? value : {};
}

/** Parameter values are either plain or `{ mode, value }`. */
function unwrap(value: unknown): unknown {
  return isRecord(value) && "value" in value ? value.value : value;
}

function textOf(value: unknown): string {
  const plain = unwrap(value);
  return typeof plain === "string" ? plain : "";
}

function stringOf(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function numberOf(value: unknown): number | undefined {
  const plain = unwrap(value);
  const parsed =
    typeof plain === "number" ? plain : typeof plain === "string" && plain.trim() !== "" ? Number(plain) : NaN;
  return Number.isFinite(parsed) ? parsed : undefined;
}

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
