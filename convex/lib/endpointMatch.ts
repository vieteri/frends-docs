/**
 * T050 — pure endpoint ↔ process route matching (SPEC-api-processes answer 1). No Convex or Node
 * imports: the browser uses it too (bulk import preview).
 *
 * Normal form of a route (normaliseRoute): lowercase, one leading "/", no trailing "/", no
 * query string, duplicate slashes collapsed, every `{name}` → `{}`, a catch-all `{*name}` → `{*}`.
 */
import { ENDPOINT_METHODS, type EndpointMethod, type ExposedRoute, type SpecEndpoint } from "./apiTypes";

const METHOD_SET: ReadonlySet<string> = new Set(ENDPOINT_METHODS);
const CATCH_ALL = "{*}";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Every operation of an OpenAPI 3 / Swagger 2 document, in path order then method order. Never throws. */
export function specEndpoints(spec: unknown): SpecEndpoint[] {
  if (!isRecord(spec) || !isRecord(spec.paths)) return [];
  const endpoints: SpecEndpoint[] = [];
  for (const [path, item] of Object.entries(spec.paths)) {
    if (!isRecord(item)) continue;
    for (const method of ENDPOINT_METHODS) {
      const operation = item[method.toLowerCase()];
      if (!isRecord(operation)) continue;
      const endpoint: SpecEndpoint = { method, path };
      if (typeof operation.summary === "string" && operation.summary.trim() !== "") endpoint.summary = operation.summary.trim();
      if (typeof operation.operationId === "string" && operation.operationId !== "") endpoint.operationId = operation.operationId;
      endpoints.push(endpoint);
    }
  }
  return endpoints;
}

/**
 * The spec's base paths, normalised: the path part of each `servers[].url` (absolute URLs too;
 * server variables `{x}` left as `{}`), else Swagger 2 `basePath`. `[""]` when there is none.
 * Duplicates removed, order kept.
 */
export function specBasePaths(spec: unknown): string[] {
  const raw: string[] = [];
  if (isRecord(spec)) {
    if (Array.isArray(spec.servers)) {
      for (const server of spec.servers) {
        if (isRecord(server) && typeof server.url === "string") raw.push(urlPath(server.url));
      }
    }
    if (raw.length === 0 && typeof spec.basePath === "string") raw.push(spec.basePath);
  }
  const bases = [...new Set(raw.map(normaliseBase))];
  return bases.length === 0 ? [""] : bases;
}

/**
 * The spec's first base path as written (case and parameter names kept), for building routes:
 * "/api/V1/Sample", or "" for the root. Matching uses specBasePaths instead.
 */
export function specServerBasePath(spec: unknown): string {
  let raw = "";
  if (isRecord(spec)) {
    const first = Array.isArray(spec.servers) ? spec.servers.find((s) => isRecord(s) && typeof s.url === "string") : undefined;
    if (isRecord(first)) raw = urlPath(first.url as string);
    else if (typeof spec.basePath === "string") raw = spec.basePath;
  }
  const segments = raw.trim().split(/[?#]/)[0]!.split("/").filter((segment) => segment !== "");
  return segments.length === 0 ? "" : `/${segments.join("/")}`;
}

/** The path part of a server URL: "https://h/x/y" → "/x/y", "//h/x" → "/x", "/x" → "/x", "{scheme}://h" → "". */
function urlPath(url: string): string {
  const trimmed = url.trim();
  const scheme = trimmed.match(/^[a-z{][a-z0-9+.{}-]*:\/\/[^/]*/i) ?? trimmed.match(/^\/\/[^/]*/);
  return scheme ? trimmed.slice(scheme[0].length) : trimmed;
}

/** A base path in normal form, "" for the root. */
function normaliseBase(base: string): string {
  const route = normaliseRoute(base);
  return route === "/" ? "" : route;
}

export function normaliseRoute(route: string): string {
  const path = route.trim().split(/[?#]/)[0] ?? "";
  const segments = path
    .split("/")
    .filter((segment) => segment !== "")
    .map((segment) => {
      if (/^\{\*[^}]*\}$/.test(segment)) return CATCH_ALL;
      return segment.toLowerCase().replace(/\{[^}]*\}/g, "{}");
    });
  return `/${segments.join("/")}`;
}

/** Parses a graph endpoint label or key ("POST /api/x" or "ep:POST /api/x"); null if it is not one. */
export function parseExposedRoute(labelOrKey: string): ExposedRoute | null {
  const text = labelOrKey.trim().replace(/^ep:/, "");
  const match = text.match(/^([A-Za-z]+)\s+(\/\S*)$/);
  if (!match) return null;
  const method = match[1]!.toUpperCase();
  if (method !== "ANY" && !METHOD_SET.has(method)) return null;
  return { method, route: match[2]! };
}

/**
 * True when a process route serves the endpoint `method` + (some base path + `path`).
 * Method: equal ignoring case, or the route's method is "ANY". Path: equal in normal form, or the
 * route ends in `{*}` and the endpoint's full path starts with the part before it.
 */
export function routeServesEndpoint(
  route: ExposedRoute,
  endpoint: { method: EndpointMethod; path: string },
  basePaths: string[],
): boolean {
  const method = route.method.toUpperCase();
  if (method !== "ANY" && method !== endpoint.method) return false;
  const routePath = normaliseRoute(route.route);
  const catchAll = routePath === `/${CATCH_ALL}` || routePath.endsWith(`/${CATCH_ALL}`);
  const prefix = catchAll ? routePath.slice(0, routePath.length - CATCH_ALL.length - 1) : "";
  const bases = basePaths.length === 0 ? [""] : basePaths;
  return bases.some((base) => {
    const full = normaliseRoute(`${base}/${endpoint.path}`);
    if (!catchAll) return full === routePath;
    return prefix === "" || full === prefix || full.startsWith(`${prefix}/`);
  });
}

/** Names of the processes whose routes serve the endpoint; unique, sorted (localeCompare). */
export function matchingProcesses(
  processes: Array<{ documentName: string; routes: ExposedRoute[] }>,
  endpoint: { method: EndpointMethod; path: string },
  basePaths: string[],
): string[] {
  const names = new Set<string>();
  for (const process of processes) {
    if (process.routes.some((route) => routeServesEndpoint(route, endpoint, basePaths))) names.add(process.documentName);
  }
  return [...names].sort((a, b) => a.localeCompare(b));
}
