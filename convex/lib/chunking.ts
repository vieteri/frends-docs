/** T004 — pure chunkers. */
export type RawChunk = { heading: string; text: string };

const INTRO_HEADING = "(intro)";
const UNTITLED_HEADING = "(untitled)";

/** ATX heading: up to 3 spaces, 1–6 "#", then whitespace or end of line. */
const ATX_HEADING = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?[ \t]*$/;
/** Opening code fence (``` or ~~~, 3+ chars). */
const OPEN_FENCE = /^ {0,3}(`{3,}|~{3,})/;

type Section = { heading: string; lines: string[] };

/**
 * Markdown → heading-scoped chunks of ≤ maxChars.
 * - Each chunk's text includes its heading line, so a heading-only section is kept.
 * - Text before the first heading is the "(intro)" chunk; it is dropped when blank.
 * - "#" lines inside ``` or ~~~ fences are not headings.
 * - Sections longer than maxChars split on blank-line paragraphs, then hard-split.
 */
export function chunkMarkdown(markdown: string, maxChars = 3000): RawChunk[] {
  const limit = Math.max(1, Math.floor(maxChars));
  const sections: Section[] = [{ heading: INTRO_HEADING, lines: [] }];
  let current = sections[0]!;
  let fence: string | null = null;

  for (const line of markdown.split(/\r?\n/)) {
    if (fence !== null) {
      if (closesFence(line, fence)) fence = null;
      current.lines.push(line);
      continue;
    }
    const open = OPEN_FENCE.exec(line);
    if (open) {
      fence = open[1]!;
      current.lines.push(line);
      continue;
    }
    const heading = ATX_HEADING.exec(line);
    if (heading) {
      current = { heading: headingText(heading[2]), lines: [line] };
      sections.push(current);
      continue;
    }
    current.lines.push(line);
  }

  const out: RawChunk[] = [];
  for (const section of sections) {
    const text = section.lines.join("\n").trim();
    if (!text) continue;
    for (const piece of splitText(text, limit)) {
      const trimmed = piece.trim();
      if (trimmed) out.push({ heading: section.heading, text: trimmed });
    }
  }
  return out;
}

/** OpenAPI JSON text → one chunk per operation ("GET /orders") plus an info chunk. */
export function chunkOpenApi(specJson: string, maxChars = 3000): RawChunk[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(specJson);
  } catch {
    return chunkMarkdown(specJson, maxChars);
  }
  if (!isObject(parsed)) return chunkMarkdown(specJson, maxChars);
  const doc = parsed;

  const chunks: RawChunk[] = [infoChunk(doc)];
  const paths = isObject(doc.paths) ? doc.paths : {};
  for (const [path, pathItem] of Object.entries(paths)) {
    if (!isObject(pathItem)) continue;
    for (const method of HTTP_METHODS) {
      const operation = pathItem[method];
      if (isObject(operation)) chunks.push(operationChunk(doc, method, path, pathItem, operation));
    }
  }
  return chunks.map((c) => ({ heading: c.heading, text: (c.text || c.heading).slice(0, maxChars) }));
}

// ---------- markdown helpers ----------

function headingText(raw: string | undefined): string {
  // Drop an optional closing sequence ("## Title ##" -> "Title"), keep "C#" intact.
  const text = (raw ?? "").replace(/(^|[ \t]+)#+$/, "").trim();
  return text || UNTITLED_HEADING;
}

function closesFence(line: string, fence: string): boolean {
  const m = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(line);
  return m !== null && m[1]![0] === fence[0] && m[1]!.length >= fence.length;
}

/** Splits on blank lines and packs paragraphs up to `max`; oversize paragraphs are hard-split. */
function splitText(text: string, max: number): string[] {
  if (text.length <= max) return [text];
  const out: string[] = [];
  let buffer = "";
  for (const raw of text.split(/\n\s*\n/)) {
    const para = raw.trim();
    if (!para) continue;
    if (para.length > max) {
      if (buffer) out.push(buffer);
      buffer = "";
      for (let i = 0; i < para.length; i += max) out.push(para.slice(i, i + max));
      continue;
    }
    const joined = buffer ? `${buffer}\n\n${para}` : para;
    if (joined.length > max) {
      out.push(buffer);
      buffer = para;
    } else {
      buffer = joined;
    }
  }
  if (buffer) out.push(buffer);
  return out;
}

// ---------- OpenAPI helpers ----------

const HTTP_METHODS = ["get", "put", "post", "delete", "options", "head", "patch", "trace"] as const;
const MAX_REF_DEPTH = 8;

type Obj = Record<string, unknown>;

function isObject(value: unknown): value is Obj {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function str(value: unknown): string {
  if (typeof value === "string") return value.trim();
  if (typeof value === "number") return String(value);
  return "";
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.map(str).filter(Boolean) : [];
}

function unique(values: string[]): string[] {
  return [...new Set(values)];
}

function infoChunk(doc: Obj): RawChunk {
  const info = isObject(doc.info) ? doc.info : {};
  const title = str(info.title);
  const version = str(info.version);
  const label = [title, version].filter(Boolean).join(" ");
  const heading = label ? `API: ${label}` : "API";
  const lines: string[] = [];
  if (title) lines.push(`Title: ${title}`);
  if (version) lines.push(`Version: ${version}`);
  const description = str(info.description);
  if (description) lines.push(`Description: ${description}`);
  const servers = serverUrls(doc);
  if (servers.length) lines.push(`Servers: ${servers.join(", ")}`);
  return { heading, text: lines.join("\n") };
}

/** OpenAPI 3 `servers`, or OpenAPI 2 `schemes` + `host` + `basePath`. */
function serverUrls(doc: Obj): string[] {
  if (Array.isArray(doc.servers)) {
    return doc.servers.flatMap((server) => {
      if (!isObject(server)) return [];
      const url = str(server.url);
      if (!url) return [];
      const description = str(server.description);
      return [description ? `${url} (${description})` : url];
    });
  }
  const host = str(doc.host);
  const basePath = str(doc.basePath);
  if (!host && !basePath) return [];
  if (!host) return [basePath];
  const schemes = strings(doc.schemes);
  return (schemes.length ? schemes : ["https"]).map((scheme) => `${scheme}://${host}${basePath}`);
}

function operationChunk(
  doc: Obj,
  method: string,
  path: string,
  pathItem: Obj,
  operation: Obj,
): RawChunk {
  const heading = `${method.toUpperCase()} ${path}`;
  const header: string[] = [];
  const summary = str(operation.summary);
  if (summary) header.push(`Summary: ${summary}`);
  const description = str(operation.description);
  if (description) header.push(`Description: ${description}`);
  const operationId = str(operation.operationId);
  if (operationId) header.push(`Operation ID: ${operationId}`);
  const tags = strings(operation.tags);
  if (tags.length) header.push(`Tags: ${tags.join(", ")}`);

  const params = mergeParameters(doc, pathItem.parameters, operation.parameters);
  const paramLines = params
    .filter((p) => str(p.in) !== "body" && str(p.name))
    .map((p) => {
      const required = p.required === true ? "required" : "optional";
      const desc = str(p.description);
      return `- ${str(p.name)} (in ${str(p.in)}, ${required})${desc ? `: ${desc}` : ""}`;
    });

  const bodyLines = requestBodyLines(doc, operation, params);
  const responseLines = responseLinesFor(doc, operation.responses);

  const sections = [...header];
  if (paramLines.length) sections.push("Parameters:", ...paramLines);
  if (bodyLines.length) sections.push(...bodyLines);
  if (responseLines.length) sections.push("Responses:", ...responseLines);
  return { heading, text: sections.join("\n") };
}

/** Path-level parameters, overridden by operation-level ones with the same name and location. */
function mergeParameters(doc: Obj, pathLevel: unknown, operationLevel: unknown): Obj[] {
  const byKey = new Map<string, Obj>();
  for (const list of [pathLevel, operationLevel]) {
    if (!Array.isArray(list)) continue;
    for (const raw of list) {
      const param = deref(doc, raw);
      if (!isObject(param)) continue;
      byKey.set(`${str(param.in)}:${str(param.name)}`, param);
    }
  }
  return [...byKey.values()];
}

function requestBodyLines(doc: Obj, operation: Obj, params: Obj[]): string[] {
  const lines: string[] = [];
  // OpenAPI 3: requestBody.content, one entry per media type.
  const body = deref(doc, operation.requestBody);
  if (isObject(body) && isObject(body.content)) {
    for (const [contentType, media] of Object.entries(body.content)) {
      if (isObject(media)) lines.push(bodyLine(contentType, media.schema));
    }
  }
  // OpenAPI 2: a parameter with in: "body", described for each consumed type.
  const bodyParams = params.filter((p) => str(p.in) === "body");
  if (bodyParams.length) {
    const operationTypes = strings(operation.consumes);
    const types = operationTypes.length ? operationTypes : strings(doc.consumes);
    if (types.length === 0) types.push("unspecified");
    for (const p of bodyParams) for (const ct of types) lines.push(bodyLine(ct, p.schema));
  }
  return lines;
}

function bodyLine(contentType: string, schema: unknown): string {
  const names = schemaRefNames(schema);
  const what = names.length ? names.join(", ") : isObject(schema) ? "inline schema" : "";
  return `Request body (${contentType})${what ? `: ${what}` : ""}`;
}

function responseLinesFor(doc: Obj, responses: unknown): string[] {
  if (!isObject(responses)) return [];
  const lines: string[] = [];
  for (const [code, raw] of Object.entries(responses)) {
    const response = deref(doc, raw);
    if (!isObject(response)) continue;
    const description = str(response.description);
    const schemas: unknown[] = [response.schema];
    if (isObject(response.content)) {
      for (const media of Object.values(response.content)) {
        if (isObject(media)) schemas.push(media.schema);
      }
    }
    const names = unique(schemas.flatMap((s) => schemaRefNames(s)));
    lines.push(
      `- ${code}${description ? `: ${description}` : ""}${names.length ? ` (returns ${names.join(", ")})` : ""}`,
    );
  }
  return lines;
}

/** Component names referenced by a schema ("#/components/schemas/Order" -> "Order"). Does not resolve refs. */
function schemaRefNames(schema: unknown, depth = 0): string[] {
  if (!isObject(schema) || depth > MAX_REF_DEPTH) return [];
  if (typeof schema.$ref === "string") {
    const name = schema.$ref.split("/").pop() ?? "";
    return name ? [name] : [];
  }
  const children: unknown[] = [
    schema.items,
    schema.additionalProperties,
    ...(Array.isArray(schema.allOf) ? schema.allOf : []),
    ...(Array.isArray(schema.oneOf) ? schema.oneOf : []),
    ...(Array.isArray(schema.anyOf) ? schema.anyOf : []),
    ...(isObject(schema.properties) ? Object.values(schema.properties) : []),
  ];
  return unique(children.flatMap((child) => schemaRefNames(child, depth + 1)));
}

/** Follows local "$ref" chains (e.g. "#/components/parameters/X"). Unresolvable refs are returned as-is. */
function deref(doc: Obj, node: unknown): unknown {
  let current = node;
  for (let depth = 0; depth < MAX_REF_DEPTH && isObject(current) && typeof current.$ref === "string"; depth++) {
    const target = resolvePointer(doc, current.$ref);
    if (target === undefined) return current;
    current = target;
  }
  return current;
}

function resolvePointer(doc: Obj, ref: string): unknown {
  if (!ref.startsWith("#/")) return undefined;
  let current: unknown = doc;
  for (const segment of ref.slice(2).split("/")) {
    if (!isObject(current)) return undefined;
    const key = segment.replace(/~1/g, "/").replace(/~0/g, "~");
    if (!Object.hasOwn(current, key)) return undefined;
    current = current[key];
  }
  return current;
}
