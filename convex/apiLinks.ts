/**
 * T053 — endpoint → process links for the APIs page (SPEC-api-processes answers 1–2). Route
 * matches are computed from graphEdges (rel EXPOSES) on every read; only manual / imported /
 * generated links are stored (apiLinks). A stored link wins over a route match. Links to deleted
 * documents and to endpoints no longer in the spec are ignored on read.
 * Round 17 (client spaces): a link copies its spec's space. Route matches and document names are read in the
 * spec's space only, so a spec never links to or matches a process from another client's space.
 */
import { ConvexError, v } from "convex/values";
import { mutation, query, type QueryCtx } from "./_generated/server";
import type { Doc, Id } from "./_generated/dataModel";
import { readDocHead } from "./graph";
import { summariesReady } from "./lib/documentSummary";
import type { EndpointCoverage, EndpointMethod, EndpointRow, ExposedRoute } from "./lib/apiTypes";
import { matchingProcesses, parseExposedRoute, specBasePaths, specEndpoints } from "./lib/endpointMatch";
import { inSpace, requireSpace, requireSpaceForWrite, spaceOfParent, type SpaceScope, withSpace } from "./lib/space";
import { endpointMethod, linkOrigin } from "./schema";

/** The spec, when it is the caller's and in their current space; "Spec not found" otherwise. */
function ownSpecInSpace(spec: Doc<"specs"> | null, userId: string, spaceId: SpaceScope): Doc<"specs"> {
  if (!spec || spec.userId !== userId || !inSpace(spec, spaceId)) throw new ConvexError("Spec not found");
  return spec;
}

function parseSpec(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** Archived processes of the space with their exposed routes: every EXPOSES edge (toKey "ep:…"), grouped by document. */
async function exposedProcesses(
  ctx: QueryCtx,
  scope: SpaceScope,
  fromSummaries: boolean,
): Promise<Array<{ documentName: string; routes: ExposedRoute[] }>> {
  // ":" < ";" in code-point order, so this range is exactly the keys starting with "ep:".
  const edges = await ctx.db
    .query("graphEdges")
    .withIndex("by_space_to", (q) => q.eq("spaceId", scope).gte("toKey", "ep:").lt("toKey", "ep;"))
    .collect();
  const byDocument = new Map<Id<"documents">, ExposedRoute[]>();
  for (const edge of edges) {
    if (edge.rel !== "EXPOSES") continue;
    const route = parseExposedRoute(edge.toLabel) ?? parseExposedRoute(edge.toKey);
    if (!route) continue;
    byDocument.set(edge.sourceId, [...(byDocument.get(edge.sourceId) ?? []), route]);
  }
  const processes: Array<{ documentName: string; routes: ExposedRoute[] }> = [];
  for (const [documentId, routes] of byDocument) {
    const doc = await readDocHead(ctx, documentId, fromSummaries);
    if (doc) processes.push({ documentName: doc.name, routes });
  }
  return processes;
}

/** A document of the space with this exact name exists (read from the slim summaries once they are ready). */
async function documentExists(ctx: QueryCtx, scope: SpaceScope, name: string, fromSummaries: boolean): Promise<boolean> {
  if (fromSummaries) {
    const summary = await ctx.db
      .query("documentSummaries")
      .withIndex("by_space_name", (q) => q.eq("spaceId", scope).eq("name", name))
      .unique();
    return summary !== null;
  }
  const doc = await ctx.db
    .query("documents")
    .withIndex("by_space_name", (q) => q.eq("spaceId", scope).eq("name", name))
    .unique();
  return doc !== null;
}

const endpointId = (method: string, path: string) => `${method} ${path}`;

/** Own spec in the current space only; "Spec not found" otherwise. */
export const forSpec = query({
  args: { specId: v.id("specs") },
  handler: async (ctx, { specId }): Promise<{ endpoints: EndpointRow[]; coverage: EndpointCoverage }> => {
    const { userId, spaceId } = await requireSpace(ctx);
    const spec = ownSpecInSpace(await ctx.db.get(specId), userId, spaceId);
    const parsed = parseSpec(spec.fullSpec);
    const endpoints = specEndpoints(parsed);
    const basePaths = specBasePaths(parsed);
    const fromSummaries = await summariesReady(ctx);
    const processes = endpoints.length === 0 ? [] : await exposedProcesses(ctx, spec.spaceId, fromSummaries);

    const stored = new Map<string, Doc<"apiLinks">>();
    const links = await ctx.db
      .query("apiLinks")
      .withIndex("by_spec_endpoint", (q) => q.eq("specId", specId))
      .collect();
    for (const link of links) {
      if (link.userId === userId && (await documentExists(ctx, spec.spaceId, link.documentName, fromSummaries))) {
        stored.set(endpointId(link.method, link.path), link);
      }
    }

    const rows: EndpointRow[] = endpoints.map((endpoint) => {
      const routeMatches = matchingProcesses(processes, endpoint, basePaths);
      const link = stored.get(endpointId(endpoint.method, endpoint.path));
      const process: EndpointRow["process"] = link
        ? { documentName: link.documentName, origin: link.origin }
        : routeMatches[0] !== undefined
          ? { documentName: routeMatches[0], origin: "route" }
          : null;
      return {
        method: endpoint.method,
        path: endpoint.path,
        ...(endpoint.summary === undefined ? {} : { summary: endpoint.summary }),
        process,
        routeMatches,
      };
    });
    return {
      endpoints: rows,
      coverage: { covered: rows.filter((row) => row.process !== null).length, total: rows.length },
    };
  },
});

async function findLink(
  ctx: QueryCtx,
  specId: Id<"specs">,
  method: EndpointMethod,
  path: string,
): Promise<Doc<"apiLinks"> | null> {
  return ctx.db
    .query("apiLinks")
    .withIndex("by_spec_endpoint", (q) => q.eq("specId", specId).eq("method", method).eq("path", path))
    .first();
}

/** Links (or relinks) an endpoint of the caller's spec to an archived document of the spec's space. */
export const link = mutation({
  args: { specId: v.id("specs"), method: endpointMethod, path: v.string(), documentName: v.string(), origin: linkOrigin },
  handler: async (ctx, { specId, method, path, documentName, origin }): Promise<null> => {
    const { userId, spaceId } = await requireSpaceForWrite(ctx);
    const spec = ownSpecInSpace(await ctx.db.get(specId), userId, spaceId);
    if (!specEndpoints(parseSpec(spec.fullSpec)).some((e) => e.method === method && e.path === path)) {
      throw new ConvexError("Endpoint not found in the spec");
    }
    const name = documentName.trim();
    if (!(await documentExists(ctx, spec.spaceId, name, await summariesReady(ctx)))) throw new ConvexError("Document not found");

    const existing = await findLink(ctx, specId, method, path);
    const scope = await spaceOfParent(ctx, spec);
    const fields = { userId, specId, method, path, documentName: name, origin, updatedAt: Date.now(), ...withSpace(scope) };
    if (existing) await ctx.db.patch(existing._id, fields);
    else await ctx.db.insert("apiLinks", fields);
    return null;
  },
});

/** Removes the stored link; a route match (if any) shows again. No-op when none is stored. */
export const unlink = mutation({
  args: { specId: v.id("specs"), method: endpointMethod, path: v.string() },
  handler: async (ctx, { specId, method, path }): Promise<null> => {
    const { userId, spaceId } = await requireSpaceForWrite(ctx);
    ownSpecInSpace(await ctx.db.get(specId), userId, spaceId);
    const existing = await findLink(ctx, specId, method, path);
    if (existing) await ctx.db.delete(existing._id);
    return null;
  },
});
