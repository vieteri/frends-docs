/**
 * T042 — System names for environment groups (spec viet/archive/SPEC-best-rag.md, G1/G2).
 *
 * A Frends environment group (`ErpApi`) usually stands for one real system ("SAP ERP"). Claude suggests
 * the name from group, variable and document names (never document bodies); a person confirms or renames
 * it. The names live in `graphSystems`, apart from `graphEdges`, so re-saving a document never wipes them.
 *
 * Client spaces (round 17): names are per space. The same group can be "SAP ERP" in one space and
 * "Billing system" in another, so every read and write here is limited to the caller's current space.
 */
import { z } from "zod";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { ConvexError, v } from "convex/values";
import {
  action,
  internalMutation,
  internalQuery,
  mutation,
  query,
  type MutationCtx,
} from "./_generated/server";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { argOf, inSpace, requireSpace, requireSpaceForWrite, requireSpaceInAction, scopeOf, spaceArg, type SpaceScope } from "./lib/space";
import { callClaude, messageText } from "./lib/claude";

export type SystemStatus = "suggested" | "confirmed";

/** One stored system name. `name` "" means "process settings, no external system". */
export type GraphSystem = { group: string; name: string; status: SystemStatus; evidence?: string };

/** What Claude is told about one group. */
export type GroupContext = {
  group: string;
  variables: string[];
  documents: Array<{ name: string; description: string }>;
};

export const MAX_NAME_CHARS = 80;
export const MAX_EVIDENCE_CHARS = 120;
/** One Claude call covers at most this many groups; the next run continues with the ones left. */
export const MAX_GROUPS_PER_CALL = 120;
const MAX_VARIABLES_PER_GROUP = 30;
const MAX_DOCS_PER_GROUP = 5;
const MAX_DESCRIPTION_CHARS = 200;
/** Same cap as `graph.overview`: the archive's edges are read in one go. */
const EDGE_LIMIT = 8000;
const SYSTEM_LIMIT = 5000;

/** Marker phrase of the prompt below; tests find the graph call by it. */
export const SYSTEM_PROMPT_TITLE = "You name the real system behind Frends environment variable groups.";

const SYSTEM_PROMPT = `${SYSTEM_PROMPT_TITLE}
A Frends environment variable group holds the connection settings of integration processes. Most groups belong to one external system (an ERP, a SaaS product, cloud storage), some hold settings of a single process, and some are generic settings.

For each group you get its name, its variable names, and the names and descriptions of the integration documents that use it. Use only this information. Never invent a system and never guess from general knowledge alone.

Return one entry per group, with "group" exactly as given:
- name: the real product or system the group connects to, as its vendor writes it, e.g. "SAP ERP", "Anaplan", "Microsoft Dynamics 365", "Azure Blob Storage". Use "" when the group holds process-specific settings (for example a group named like INT140_02), when it is a generic settings group that connects to no external system (for example Reporting), or when you are unsure.
- evidence: at most 120 characters that say what in the given names, descriptions or variable names points to that system, in the language of the descriptions. "" when name is "".`;

const Suggestions = z.object({
  systems: z.array(z.object({ group: z.string(), name: z.string(), evidence: z.string() })),
});

/** Single-line, trimmed, capped. */
function cleanText(text: string, max: number): string {
  const t = text.replace(/\s+/g, " ").trim();
  return t.length > max ? t.slice(0, max).trimEnd() : t;
}

function toSystem(row: Doc<"graphSystems">): GraphSystem {
  return {
    group: row.group,
    name: row.name,
    status: row.status,
    ...(row.evidence === undefined ? {} : { evidence: row.evidence }),
  };
}

/** All system names of the current space, sorted by group. The table holds one row per environment group and space. */
export const list = query({
  args: {},
  handler: async (ctx): Promise<GraphSystem[]> => {
    const { spaceId } = await requireSpace(ctx);
    const rows = await ctx.db
      .query("graphSystems")
      .withIndex("by_space_group", (q) => q.eq("spaceId", spaceId))
      .take(SYSTEM_LIMIT);
    return rows.map(toSystem);
  },
});

/**
 * The environment groups of one space that still need a suggestion: their variables and the documents
 * using them. Confirmed groups are left out and counted in `skipped`, as are groups over the per-call cap.
 * Groups never suggested come first, then the most used ones.
 */
export const groupsToSuggest = internalQuery({
  args: { spaceId: spaceArg },
  handler: async (ctx, { spaceId }): Promise<{ groups: GroupContext[]; skipped: number }> => {
    const scope = scopeOf(spaceId);
    const groupEdges = await ctx.db
      .query("graphEdges")
      .withIndex("by_space_to", (q) => q.eq("spaceId", scope).gte("toKey", "envg:").lt("toKey", "envg;"))
      .take(EDGE_LIMIT);
    const varEdges = await ctx.db
      .query("graphEdges")
      .withIndex("by_space_to", (q) => q.eq("spaceId", scope).gte("toKey", "env:").lt("toKey", "env;"))
      .take(EDGE_LIMIT);

    const docsByGroup = new Map<string, Set<Id<"documents">>>();
    for (const e of groupEdges) {
      if (e.rel !== "USES_ENV_GROUP") continue;
      const group = (e.group ?? e.toLabel).trim();
      if (!group) continue;
      const set = docsByGroup.get(group) ?? new Set<Id<"documents">>();
      set.add(e.sourceId);
      docsByGroup.set(group, set);
    }

    const variablesByGroup = new Map<string, Set<string>>();
    for (const e of varEdges) {
      if (e.rel !== "USES_ENV" || !e.group) continue;
      const set = variablesByGroup.get(e.group) ?? new Set<string>();
      set.add(e.toLabel.startsWith(`${e.group}.`) ? e.toLabel.slice(e.group.length + 1) : e.toLabel);
      variablesByGroup.set(e.group, set);
    }

    const stored = new Map<string, Doc<"graphSystems">>();
    for (const row of await ctx.db
      .query("graphSystems")
      .withIndex("by_space_group", (q) => q.eq("spaceId", scope))
      .take(SYSTEM_LIMIT)) {
      stored.set(row.group, row);
    }

    const open = [...docsByGroup.keys()].filter((g) => stored.get(g)?.status !== "confirmed");
    open.sort(
      (a, b) =>
        Number(stored.has(a)) - Number(stored.has(b)) ||
        (docsByGroup.get(b)?.size ?? 0) - (docsByGroup.get(a)?.size ?? 0) ||
        a.localeCompare(b),
    );
    const chosen = open.slice(0, MAX_GROUPS_PER_CALL);

    const docCache = new Map<Id<"documents">, Doc<"documents"> | null>();
    const groups: GroupContext[] = [];
    for (const group of chosen) {
      const documents: GroupContext["documents"] = [];
      for (const id of docsByGroup.get(group) ?? []) {
        if (!docCache.has(id)) {
          const fetched = await ctx.db.get(id);
          docCache.set(id, inSpace(fetched, scope) ? fetched : null);
        }
        const d = docCache.get(id);
        if (d) documents.push({ name: d.name, description: cleanText(d.description, MAX_DESCRIPTION_CHARS) });
      }
      documents.sort((a, b) => a.name.localeCompare(b.name));
      groups.push({
        group,
        variables: [...(variablesByGroup.get(group) ?? [])].sort().slice(0, MAX_VARIABLES_PER_GROUP),
        documents: documents.slice(0, MAX_DOCS_PER_GROUP),
      });
    }
    return { groups, skipped: docsByGroup.size - groups.length };
  },
});

/** Stores suggestions into one space. Re-checks each row inside the transaction: a confirmed name is never overwritten. */
export const storeSuggestions = internalMutation({
  args: {
    userId: v.string(),
    /** The space the groups were read from (null = unscoped). Names are stored there and nowhere else. */
    spaceId: spaceArg,
    /** The groups that were sent to Claude; anything else in `suggestions` is dropped. */
    sent: v.array(v.string()),
    suggestions: v.array(v.object({ group: v.string(), name: v.string(), evidence: v.string() })),
  },
  handler: async (ctx, { userId, spaceId, sent, suggestions }): Promise<number> => {
    const scope = scopeOf(spaceId);
    const allowed = new Set(sent);
    const done = new Set<string>();
    let stored = 0;
    for (const s of suggestions) {
      if (!allowed.has(s.group) || done.has(s.group)) continue;
      done.add(s.group);
      const existing = await findRow(ctx, s.group, scope);
      if (existing?.status === "confirmed") continue;
      const evidence = cleanText(s.evidence, MAX_EVIDENCE_CHARS);
      // `replace` drops every field it is not given, so the space goes into the row itself.
      const row = {
        group: s.group,
        name: cleanText(s.name, MAX_NAME_CHARS),
        status: "suggested" as const,
        ...(evidence ? { evidence } : {}),
        ...(scope === undefined ? {} : { spaceId: scope }),
        updatedAt: Date.now(),
        updatedBy: userId,
      };
      if (existing) await ctx.db.replace(existing._id, row);
      else await ctx.db.insert("graphSystems", row);
      stored++;
    }
    return stored;
  },
});

/** The row of one group in one space (`scope` undefined = the unscoped rows). */
async function findRow(ctx: MutationCtx, group: string, scope: SpaceScope): Promise<Doc<"graphSystems"> | null> {
  return await ctx.db
    .query("graphSystems")
    .withIndex("by_space_group", (q) => q.eq("spaceId", scope).eq("group", group))
    .first();
}

/**
 * Asks Claude for the system behind every environment group of the current space that has no confirmed name
 * (one call, kind "graph"). Sends group, variable and document names and descriptions, never document bodies.
 * `suggested` = suggestions stored; `skipped` = groups not asked about (confirmed, or over the per-call cap).
 */
export const suggest = action({
  args: {},
  handler: async (ctx): Promise<{ suggested: number; skipped: number }> => {
    const { userId, spaceId } = await requireSpaceInAction(ctx);
    const { groups, skipped } = await ctx.runQuery(internal.graphSystems.groupsToSuggest, { spaceId: argOf(spaceId) });
    if (groups.length === 0) return { suggested: 0, skipped };

    const message = await callClaude(ctx, {
      userId,
      kind: "graph",
      spaceId: argOf(spaceId),
      params: {
        max_tokens: 16000,
        output_config: { effort: "low", format: zodOutputFormat(Suggestions) },
        system: SYSTEM_PROMPT,
        messages: [{ role: "user", content: JSON.stringify({ groups }) }],
      },
    });

    const parsed = Suggestions.safeParse(safeJson(messageText(message)));
    // An unreadable reply stores nothing; the groups stay open for the next run.
    if (!parsed.success) return { suggested: 0, skipped };
    const suggested = await ctx.runMutation(internal.graphSystems.storeSuggestions, {
      userId,
      spaceId: argOf(spaceId),
      sent: groups.map((g) => g.group),
      suggestions: parsed.data.systems,
    });
    return { suggested, skipped };
  },
});

/** A person confirms the suggestion or sets their own name, in the current space. "" = process-specific settings. */
export const confirm = mutation({
  args: { group: v.string(), name: v.string() },
  handler: async (ctx, { group, name }): Promise<null> => {
    const { userId, spaceId } = await requireSpaceForWrite(ctx);
    const g = group.trim();
    if (!g) throw new ConvexError("Environment group is required");
    const clean = name.replace(/\s+/g, " ").trim();
    if (clean.length > MAX_NAME_CHARS) throw new ConvexError(`System name is too long (at most ${MAX_NAME_CHARS} characters)`);

    const existing = await findRow(ctx, g, spaceId);
    // The evidence belongs to Claude's name: keep it only while the name is unchanged.
    const evidence = existing?.evidence !== undefined && existing.name === clean ? existing.evidence : undefined;
    const row = {
      group: g,
      name: clean,
      status: "confirmed" as const,
      ...(evidence === undefined ? {} : { evidence }),
      ...(spaceId === undefined ? {} : { spaceId }),
      updatedAt: Date.now(),
      updatedBy: userId,
    };
    if (existing) await ctx.db.replace(existing._id, row);
    else await ctx.db.insert("graphSystems", row);
    return null;
  },
});

/** Resets a group in the current space: forgets its suggestion or confirmed name. Other spaces keep theirs. */
export const reject = mutation({
  args: { group: v.string() },
  handler: async (ctx, { group }): Promise<null> => {
    const { spaceId } = await requireSpaceForWrite(ctx);
    const rows = await ctx.db
      .query("graphSystems")
      .withIndex("by_space_group", (q) => q.eq("spaceId", spaceId).eq("group", group.trim()))
      .collect();
    for (const row of rows) await ctx.db.delete(row._id);
    return null;
  },
});

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}
