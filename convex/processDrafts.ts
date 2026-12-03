/**
 * T052 — draft processes for an endpoint (SPEC-api-processes answer 4, S5, S8, S10). `generate`
 * asks Claude (kind "draft", structured output) for a process name, description and up to
 * MAX_DRAFT_STEPS steps, then builds the export with lib/processSkeleton and stores it in
 * processDrafts (never in the archive). Off when the Convex env var PROCESS_DRAFTS is "off".
 *
 * T065 — the user may describe the process ("Describe the process"). Claude then returns typed
 * steps (kind http / subprocess / mapping / step), lib/draftPlan validates them against the archive
 * inventory, and `templatesFor` supplies the archive elements the skeleton copies.
 *
 * Round 17 (client spaces): a draft copies its spec's space. Everything a draft or a port reads from the
 * archive (documents, graph edges, search chunks, the inventory) is read in the SPEC's space, so templates
 * and inventories never come from another client's space.
 *
 * Round 18 (viet/SPEC-standalone-drafts.md): drafts without an endpoint start manually or on a schedule.
 * `create` plans one from a description or copies an archived process; the draft belongs to the caller's
 * space (no spec to copy it from). `triggerTemplate` finds the trigger to copy in that space's archive.
 */
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { ConvexError, v } from "convex/values";
import { z } from "zod";
import { action, internalMutation, internalQuery, mutation, query, type ActionCtx, type QueryCtx } from "./_generated/server";
import type { Doc, Id } from "./_generated/dataModel";
import { internal } from "./_generated/api";
import { draftStepKind, endpointMethod, draftTriggerKind, scheduleSpec } from "./schema";
import {
  MIGRATING_MESSAGE,
  argOf,
  inSpace,
  requireSpace,
  requireSpaceForWrite,
  requireSpaceInAction,
  scopeOf,
  spaceArg,
  spaceOfParent,
  spaceState,
  type SpaceScope,
  withSpace,
} from "./lib/space";
import { callClaude, messageText } from "./lib/claude";
import {
  DRAFT_STEP_KINDS,
  DRAFT_TRIGGER_KINDS,
  MAX_DRAFT_INSTRUCTIONS,
  MAX_PORT_EDITS,
  NO_ENDPOINT,
  PORT_EDIT_FIELDS,
  type DraftStep,
  type DraftTriggerKind,
  type ManualParameter,
  type PortEdit,
  type DraftInventory,
  type DraftTemplates,
  type EndpointMethod,
  type ScheduleSpec,
  type TriggerSpec,
  type TriggerTemplate,
} from "./lib/apiTypes";
import { httpTaskTemplateWithLink, subprocessCallTemplateWithLink, validatePlan } from "./lib/draftPlan";
import { parseExposedRoute, specBasePaths } from "./lib/endpointMatch";
import { chooseTarget, inEnvironment, partialTarget, routeUnderBasePaths } from "./lib/frendsTarget";
import { dependenciesOfSingle, resolveDraftLinks } from "./lib/draftLinks";
import type { FrendsTarget } from "./lib/frendsTypes";
import { buildDraftExport, operationForDraft } from "./lib/processSkeleton";
import { applyPort, portOutline } from "./lib/processPort";

const SEARCH_LIMIT = 12;
const KEYWORD_LIMIT = 12;
const KEYWORD_MIN_LENGTH = 4;
const SIMILAR_LIMIT = 3;
const OPERATION_JSON_LIMIT = 8000;
/** Archived HTTP tasks read as templates: the first distinct source documents of the target environment (T065, T080). */
const HTTP_TEMPLATE_SOURCES = 6;
/** Most archive documents read to find the target environment or a template (T080). */
const ENVIRONMENT_SCAN = 20;
/** Most archive documents in one API's environment pool (T084). */
const ENVIRONMENT_POOL = 40;
/** Note on an HTTP step whose task package is unknown: the template's export did not list it (T082). */
const UNKNOWN_PACKAGE_NOTE =
  "The HTTP task was copied from an archived process whose file did not list its task package, so Frends may not resolve it. Export that process from Frends, import it here (Import processes, choose “Update the file only”) and generate the draft again.";
/** Note on an HTTP step that stays a placeholder because the target environment has no HTTP task (T080). */
const NO_HTTP_TEMPLATE_NOTE =
  "No HTTP task from your Frends environment is in the archive, so this step is a placeholder. Add the HTTP task in Frends, or import a process that uses it.";
/** Names listed in the Claude request for the "Describe the process" pickers (T065). */
const INVENTORY_ENV_LIMIT = 200;
const INVENTORY_SUBPROCESS_LIMIT = 100;

/**
 * What Claude proposes; code turns it into the export (SPEC-api-processes answer 4, SPEC-draft-instructions
 * answer 2). `DraftPlan` is the schema sent to Claude (structured output): every field required.
 */
const DraftStepPlan = z.object({
  name: z.string(),
  description: z.string(),
  kind: z.enum(DRAFT_STEP_KINDS),
  method: z.string().nullable(),
  url: z.string().nullable(),
  subprocess: z.string().nullable(),
  mappings: z.array(z.object({ from: z.string(), to: z.string() })),
  envRefs: z.array(z.string()),
  /** T089 — kind mapping: the mapping as a C# expression, or null. */
  code: z.string().nullable(),
});
const DraftPlan = z.object({ name: z.string(), description: z.string(), steps: z.array(DraftStepPlan) });

/**
 * The same plan read leniently: a reply in the round 9 shape (no kind, method, url…) still parses, with
 * kind "step" and empty values. Only the reply is read with this; the schema sent to Claude is DraftPlan.
 */
const DraftPlanReply = z.object({
  name: z.string(),
  description: z.string(),
  steps: z.array(
    DraftStepPlan.extend({
      kind: DraftStepPlan.shape.kind.catch("step"),
      method: DraftStepPlan.shape.method.catch(null),
      url: DraftStepPlan.shape.url.catch(null),
      subprocess: DraftStepPlan.shape.subprocess.catch(null),
      mappings: DraftStepPlan.shape.mappings.catch([]),
      envRefs: DraftStepPlan.shape.envRefs.catch([]),
      code: DraftStepPlan.shape.code.catch(null),
    }),
  ),
});

const DRAFT_SYSTEM = [
  "You design Frends integration processes. For the API operation below, propose a process name (short, English, like the operation's purpose), a one-sentence description, and the ordered steps a Frends developer would build (without a user description: 3–8 steps) (validate input, call the backend system, map the response, handle errors…). Step names are short imperative English (≤ 6 words); descriptions are one sentence. Use the similar archived integrations only as inspiration for naming and typical steps. Do not invent credentials or URLs.",
  "If the user describes the process, follow the description exactly: one step per call, subprocess or mapping they mention, in their order; add only the steps needed around them (e.g. validate input, return the response), at most 8 in total. Use kind http for calls to backend endpoints or services (method + URL; write environment variables as {{#env.Group.Var}} inside the URL), kind subprocess for subprocess calls (use the exact name from the archive list), kind mapping for field mappings (each from → to), kind step otherwise.",
  "Never invent URLs, environment variables or subprocesses that are neither in the description nor in the archive lists.",
  "Prefer the archive's own building blocks: when the archive lists a subprocess that does a step's job (checking access, getting a key or token, calling a backend through a proxy, logging), use kind subprocess with its exact name instead of an http step. Those calls import into Frends with the same task packages and subprocess links as the imported processes; a new http step is the less certain choice.",
  "Language: the process name and step names are short imperative English. The process description and every step description are written in the same language as the user's description: if the user wrote Finnish, write them in Finnish. Without a user description, write them in English.",
  "Without a description, use kind step only.",
  "For kind mapping, also write code: one C# expression that builds the mapped value with Newtonsoft JObject/JArray, reading Frends references such as #trigger.data.body.field, #trigger.data.path.id, #trigger.data.query.q, #var.name, #result[Step name].Body.field or #env.Group.Var, e.g. new JObject { [\"noteText\"] = #trigger.data.body.text }. Use null when you cannot write it; never write prose there. For other kinds, code is null.",
].join(" ");

/** T087 — system prompt for porting an archived process (SPEC-port-process). */
const PORT_SYSTEM = [
  "You adapt an existing Frends integration process to a new API operation. The whole process is copied (every element, branch, task and subprocess call) and imports into Frends because its tasks, subprocesses, versions and structure stay the original's; you propose edits to its element values only.",
  "Edit only elements listed in the outline, and only their listed editable fields; use the exact element ids.",
  "Make every change the user's description asks for: each request becomes at least one edit. A request for a (custom, different or mock) mapping means editing the content of the success Return so it builds the new operation's response (the fields of its response schema or example) from the backend result, e.g. JsonConvert.SerializeObject(new { responseField = #result[Element name].Body.sourceField }).",
  "Then adapt what belongs to the old operation: reads of inputs the new operation does not have or names differently (#trigger.data.path…, .query…, .header[…], .body…), the backend call's URL, endpoint or query when the user's description or the new operation tells you the new one, and response or error content that names the old operation. Keep everything else as it is: tasks, subprocess calls, error handling, and checks of headers the new operation also has.",
  "When the new backend endpoint is not known, keep the old call unchanged and end the process description with a short note that its backend call still needs to be pointed at the new endpoint.",
  "Rename an element only when its old name would mislead; #result[…] references to it are updated for you. Never give an element the name of another element.",
  "Each reason states exactly what that edit's value does. Never claim a change that no edit makes: renaming a call does not change what it calls.",
  "Values must stay valid Frends values: a C# value stays C# using Frends references such as #trigger.data.body.field, #trigger.data.path.id, #trigger.data.query.q, #var.name, #result[Element name].Body.field and #env.Group.Var; a text value with {{…}} placeholders stays text with {{…}} placeholders.",
  "Never invent environment variables or subprocesses that are not in the outline or the archive lists.",
  "The process name is short imperative English. The process description and every edit reason are one short sentence in the same language as the user's description (English without one).",
].join(" ");

/** Claude's port: the copy's name and description and its edits (T087). */
const PortPlan = z.object({
  name: z.string(),
  description: z.string(),
  edits: z.array(
    z.object({
      elementId: z.string(),
      field: z.enum(PORT_EDIT_FIELDS),
      parameterName: z.string().nullable(),
      value: z.string(),
      reason: z.string(),
    }),
  ),
});
/** Longest outline sent to Claude, in characters (T087). */
const PORT_OUTLINE_LIMIT = 60000;

/** False when PROCESS_DRAFTS=off. */
function draftsEnabled(): boolean {
  return process.env.PROCESS_DRAFTS !== "off";
}

/** False when PROCESS_DRAFTS=off. */
export const enabled = query({
  args: {},
  handler: async (): Promise<boolean> => draftsEnabled(),
});

/** Env vars and subprocesses in the archive, for the "Describe the process" pickers (T065). */
export const inventory = query({
  args: {},
  handler: async (ctx): Promise<DraftInventory> => {
    const { spaceId } = await requireSpace(ctx);
    return loadInventory(ctx, spaceId);
  },
});

/** The archive inventory of a space, for the action's Claude request and validation (T065). */
export const inventoryInternal = internalQuery({
  args: { spaceId: spaceArg },
  handler: async (ctx, { spaceId }): Promise<DraftInventory> => loadInventory(ctx, scopeOf(spaceId)),
});

/**
 * T080 — the Frends environment a draft is written for, and the cleared archive elements the
 * skeleton copies (SPEC-frends-export, answer "Target environment"). The target is the most common
 * build values among the processes serving the API (routes under its base paths), else among the
 * processes that call HTTP. Templates come only from processes of that environment: the most common
 * HTTP Task with its package, and a CallActivity of each requested subprocess with its link. No
 * target → no templates (they could belong to another environment); HTTP steps stay placeholders.
 */
export const templatesFor = internalQuery({
  args: { subprocessIds: v.array(v.string()), basePaths: v.array(v.string()), spaceId: spaceArg },
  handler: async (ctx, { subprocessIds, basePaths, spaceId }): Promise<{ templates: DraftTemplates; target: FrendsTarget | null }> => {
    const scope = scopeOf(spaceId);
    const read = new Map<Id<"documents">, unknown>();
    const environment = await loadEnvironment(ctx, scope, basePaths, subprocessIds, read);
    const { target } = environment;

    // The HTTP task: from the API's own environment first; else from HTTP callers of the same
    // Frends version and framework. With nothing known about the environment, none (placeholder).
    let httpTask = httpTaskTemplateWithLink(environment.pool.slice(0, ENVIRONMENT_SCAN));
    if (httpTask === null && target !== null) {
      const httpEdges = await ctx.db
        .query("graphEdges")
        .withIndex("by_space_to", (q) => q.eq("spaceId", scope))
        .filter((q) => q.eq(q.field("rel"), "CALLS_HTTP"))
        .collect();
      const httpExports = await exportsOf(ctx, uniqueIds(httpEdges.map((edge) => edge.sourceId)).slice(0, ENVIRONMENT_SCAN), read);
      httpTask = httpTaskTemplateWithLink(httpExports.filter((exported) => inEnvironment(exported, target)).slice(0, HTTP_TEMPLATE_SOURCES));
    }

    // Subprocess calls: from any archived caller. A subprocess GUID belongs to one Frends tenant, so
    // its callers are in the same environment by definition.
    const subprocessCalls: DraftTemplates["subprocessCalls"] = {};
    for (const id of subprocessIds) {
      const key = id.toLowerCase();
      const call = subprocessCallTemplateWithLink(await exportsOf(ctx, await callerIds(ctx, scope, key), read), key);
      if (call !== null) subprocessCalls[key] = call;
    }
    return { templates: { httpTask, subprocessCalls }, target };
  },
});

/**
 * T084 — the archived processes of the API's Frends environment: those serving its base paths, the
 * subprocesses they call (their own exports) and the other callers of those subprocesses, plus the
 * requested subprocesses and their callers. Connected through subprocess GUIDs, which belong to one
 * tenant. Target = complete build values among them, else the best partial ones (unknown stays null).
 */
async function loadEnvironment(
  ctx: QueryCtx,
  scope: SpaceScope,
  basePaths: string[],
  subprocessIds: string[],
  read: Map<Id<"documents">, unknown>,
): Promise<{ pool: unknown[]; target: FrendsTarget | null }> {
  const exposes = await ctx.db
    .query("graphEdges")
    .withIndex("by_space_to", (q) => q.eq("spaceId", scope).gte("toKey", "ep:").lt("toKey", "ep;"))
    .filter((q) => q.eq(q.field("rel"), "EXPOSES"))
    .collect();
  const ids: Array<Id<"documents">> = uniqueIds(
    exposes
      .filter((edge) => {
        const route = parseExposedRoute(edge.toKey);
        return route !== null && routeUnderBasePaths(route.route, basePaths);
      })
      .map((edge) => edge.sourceId),
  ).slice(0, ENVIRONMENT_SCAN);

  const subprocessKeys = new Set(subprocessIds.map((id) => `process:${id.toLowerCase()}`));
  for (const servingId of [...ids]) {
    const calls = await ctx.db
      .query("graphEdges")
      .withIndex("by_source", (q) => q.eq("sourceId", servingId))
      .filter((q) => q.eq(q.field("rel"), "CALLS_SUBPROCESS"))
      .collect();
    for (const call of calls) subprocessKeys.add(call.toKey.toLowerCase());
  }
  for (const key of subprocessKeys) {
    if (ids.length >= ENVIRONMENT_POOL) break;
    // The subprocess's own export (its rows carry its processKey) …
    const own = await ctx.db
      .query("graphEdges")
      .withIndex("by_space_process", (q) => q.eq("spaceId", scope).eq("processKey", key))
      .first();
    if (own) ids.push(own.sourceId);
    // … and the other processes that call it.
    ids.push(...(await callerIds(ctx, scope, key.slice("process:".length))));
  }
  const pool = await exportsOf(ctx, uniqueIds(ids).slice(0, ENVIRONMENT_POOL), read);
  let target = chooseTarget(pool, []) ?? partialTarget(pool);
  if (target === null) {
    // Nothing connected to this API knows its environment: the most common complete one among the
    // processes that call HTTP, as before T084.
    const httpEdges = await ctx.db
      .query("graphEdges")
      .withIndex("by_space_to", (q) => q.eq("spaceId", scope))
      .filter((q) => q.eq(q.field("rel"), "CALLS_HTTP"))
      .collect();
    target = chooseTarget([], await exportsOf(ctx, uniqueIds(httpEdges.map((edge) => edge.sourceId)).slice(0, ENVIRONMENT_SCAN), read));
  }
  if (target === null) {
    // Round 18: a draft with no HTTP or subprocess link (e.g. a manual one) still targets the space's Frends:
    // the most common complete environment among its archived processes (every process has a trigger edge).
    const triggered = await ctx.db
      .query("graphEdges")
      .withIndex("by_space_to", (q) => q.eq("spaceId", scope).gte("toKey", "trigger:").lt("toKey", "trigger;"))
      .take(ENVIRONMENT_SCAN * 4);
    target = chooseTarget([], await exportsOf(ctx, uniqueIds(triggered.map((edge) => edge.sourceId)).slice(0, ENVIRONMENT_SCAN), read));
  }
  return { pool, target };
}

/** Documents that call the subprocess with this (lower-case) GUID, first ENVIRONMENT_SCAN. */
async function callerIds(ctx: QueryCtx, scope: SpaceScope, guid: string): Promise<Array<Id<"documents">>> {
  const callers = await ctx.db
    .query("graphEdges")
    .withIndex("by_space_to", (q) => q.eq("spaceId", scope).eq("toKey", `process:${guid}`))
    .filter((q) => q.eq(q.field("rel"), "CALLS_SUBPROCESS"))
    .collect();
  return uniqueIds(callers.map((edge) => edge.sourceId)).slice(0, ENVIRONMENT_SCAN);
}

/** T084 — a draft export with its links and missing build values filled from its environment. */
async function enrichExport(
  ctx: QueryCtx,
  scope: SpaceScope,
  processJson: string,
  basePaths: string[],
  read: Map<Id<"documents">, unknown>,
): Promise<string> {
  let single: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(processJson);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return processJson;
    single = parsed as Record<string, unknown>;
  } catch {
    return processJson;
  }
  const { subprocessGuids } = dependenciesOfSingle(single);
  const environment = await loadEnvironment(ctx, scope, basePaths, subprocessGuids, read);
  return JSON.stringify(resolveDraftLinks(single, environment.pool, environment.target), null, 2);
}

/**
 * T091 — drafts made before T091 carry the trigger's OpenAPI document as YAML; Frends expects the JSON
 * form every genuine export has. On download, an HTTP API Start whose document is not JSON gets the
 * document rebuilt from the spec for its endpoint (operationForDraft). Anything else is unchanged.
 */
function withJsonOpenApi(processJson: string, spec: unknown, method: EndpointMethod, path: string): string {
  if (spec === null) return processJson;
  let single: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(processJson);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return processJson;
    single = parsed as Record<string, unknown>;
  } catch {
    return processJson;
  }
  const elements = Array.isArray(single.elementParameters) ? (single.elementParameters as Array<Record<string, unknown>>) : [];
  const start = elements.find((element) => element.type === "Start" && element.selectedTypeId === "HttpApiTrigger");
  const parameters = start && typeof start.parameters === "object" && start.parameters !== null ? (start.parameters as Record<string, unknown>) : null;
  if (!parameters || typeof parameters.openApiDocument !== "string") return processJson;
  try {
    JSON.parse(parameters.openApiDocument);
    return processJson;
  } catch {
    const operation = operationForDraft(spec, method, path);
    if (!operation) return processJson;
    parameters.openApiDocument = operation.openApiDocument;
    return JSON.stringify(single, null, 2);
  }
}

/** T084 — used by generate after the skeleton is built. */
export const resolveExport = internalQuery({
  args: { processJson: v.string(), basePaths: v.array(v.string()), spaceId: spaceArg },
  handler: async (ctx, { processJson, basePaths, spaceId }): Promise<string> =>
    enrichExport(ctx, scopeOf(spaceId), processJson, basePaths, new Map()),
});

/**
 * T084 — the caller's drafts for a spec as they download: each export with its links re-resolved from
 * the current archive, so drafts made before an import or a fix get them too. Newest first.
 */
export const exportsForSpec = query({
  args: { specId: v.id("specs") },
  handler: async (ctx, { specId }): Promise<Array<{ id: Id<"processDrafts">; processJson: string }>> => {
    const { userId, spaceId } = await requireSpace(ctx);
    const spec = await ctx.db.get(specId);
    if (!spec || spec.userId !== userId || !inSpace(spec, spaceId)) return [];
    let basePaths: string[] = [];
    try {
      basePaths = specBasePaths(JSON.parse(spec.fullSpec));
    } catch {
      // A spec that no longer parses still has drafts; they resolve without the API's own processes.
    }
    const drafts = await ctx.db
      .query("processDrafts")
      .withIndex("by_spec", (q) => q.eq("specId", specId))
      .order("desc")
      .filter((q) => q.eq(q.field("userId"), userId))
      .collect();
    const read = new Map<Id<"documents">, unknown>();
    let parsedSpec: unknown = null;
    try {
      parsedSpec = JSON.parse(spec.fullSpec);
    } catch {
      // Without a readable spec the stored OpenAPI document is kept.
    }
    const out: Array<{ id: Id<"processDrafts">; processJson: string }> = [];
    for (const draft of drafts) {
      const current =
        draft.method !== undefined && draft.path !== undefined
          ? withJsonOpenApi(draft.processJson, parsedSpec, draft.method, draft.path)
          : draft.processJson;
      out.push({ id: draft._id, processJson: await enrichExport(ctx, spec.spaceId, current, basePaths, read) });
    }
    return out;
  },
});

function uniqueIds(ids: Array<Id<"documents">>): Array<Id<"documents">> {
  return [...new Set(ids)];
}

export const generate = action({
  args: { specId: v.id("specs"), method: endpointMethod, path: v.string(), instructions: v.optional(v.string()) },
  handler: async (ctx, { specId, method, path, instructions }): Promise<Id<"processDrafts">> => {
    const { userId, spaceId } = await requireSpaceInAction(ctx);
    if (!draftsEnabled()) throw new ConvexError("Draft processes are turned off");
    const userDescription = (instructions ?? "").trim();
    if (userDescription.length > MAX_DRAFT_INSTRUCTIONS) {
      throw new ConvexError("Description must be at most 4000 characters");
    }

    const spec: Doc<"specs"> | null = await ctx.runQuery(internal.processDrafts.specForUser, {
      userId,
      specId,
      spaceId: argOf(spaceId),
    });
    if (!spec) throw new ConvexError("Spec not found");
    // Everything the draft reads from the archive is in the spec's space (the draft copies it too).
    const archiveSpace = argOf(spec.spaceId);
    const fullSpec = parseSpec(spec.fullSpec);
    const operation = operationForDraft(fullSpec, method, path);
    if (!operation) throw new ConvexError("Endpoint not found in the spec");
    const archive: DraftInventory = await ctx.runQuery(internal.processDrafts.inventoryInternal, { spaceId: archiveSpace });

    const keywords = searchKeywords(operation.summary, operation.description, path);
    const hits: Array<{ sourceName: string; summary: string }> =
      keywords.length === 0
        ? []
        : await ctx.runQuery(internal.retrieval.searchChunks, {
            userId,
            spaceId: archiveSpace,
            keywords,
            limit: SEARCH_LIMIT,
            sourceType: "document",
          });
    const similar = similarIntegrations(hits);

    const message = await callClaude(ctx, {
      userId,
      kind: "draft",
      spaceId: archiveSpace,
      params: {
        max_tokens: 4000,
        output_config: { effort: "low", format: zodOutputFormat(DraftPlan) },
        system: DRAFT_SYSTEM,
        messages: [
          {
            role: "user",
            content: draftUserMessage(
              userDescription,
              draftRequest(
                method,
                `${operation.basePath}${path}`,
                operation.summary,
                operation.description,
                operationJson(fullSpec, method, path),
                similar,
              ),
              archive,
            ),
          },
        ],
      },
    });

    const parsed = DraftPlanReply.safeParse(parseJson(messageText(message)));
    if (!parsed.success) throw new ConvexError("Claude returned an unreadable draft");
    const name = parsed.data.name.trim() || `${method} ${path}`;
    const description = parsed.data.description.trim();
    const steps = validatePlan(parsed.data.steps, archive);

    const subprocessIds = [
      ...new Set(
        steps.flatMap((step) => (step.kind === "subprocess" && step.subprocess ? [step.subprocess.uniqueIdentifier] : [])),
      ),
    ];
    const { templates, target }: { templates: DraftTemplates; target: FrendsTarget | null } = await ctx.runQuery(
      internal.processDrafts.templatesFor,
      { subprocessIds, basePaths: specBasePaths(fullSpec), spaceId: archiveSpace },
    );
    noteHttpSteps(steps, templates);
    const now = Date.now();

    const skeleton = buildDraftExport({
      name,
      description,
      method,
      basePath: operation.basePath,
      path,
      openApiDocument: operation.openApiDocument,
      steps,
      successStatus: operation.successStatus,
      exampleBody: operation.exampleBody,
      uniqueIdentifier: crypto.randomUUID(),
      templates,
      target,
      modified: new Date(now).toISOString().replace(/Z$/, ""),
    });
    // T084: task packages and subprocess links from the archived processes that use them.
    const processJson: string = await ctx.runQuery(internal.processDrafts.resolveExport, {
      processJson: skeleton,
      basePaths: specBasePaths(fullSpec),
      spaceId: archiveSpace,
    });

    // The only write, and it comes last: any failure above stores nothing (S7).
    return await ctx.runMutation(internal.processDrafts.insert, {
      userId,
      spaceId: archiveSpace,
      specId,
      method,
      path,
      name,
      description,
      steps,
      ...(userDescription === "" ? {} : { instructions: userDescription }),
      processJson,
      createdAt: now,
    });
  },
});

/** Adds the "HTTP task is a placeholder / package unknown" note to the HTTP steps the templates cannot back (T080, T082). */
function noteHttpSteps(steps: DraftStep[], templates: DraftTemplates): void {
  const httpNote =
    templates.httpTask === null ? NO_HTTP_TEMPLATE_NOTE : templates.httpTask.linkedTask === null ? UNKNOWN_PACKAGE_NOTE : null;
  if (httpNote === null) return;
  for (const step of steps) {
    if (step.kind === "http" && step.http && step.http.url.trim() !== "") {
      step.note = step.note ? `${step.note} ${httpNote}` : httpNote;
    }
  }
}

/** Own draft only; null otherwise. */
export const get = query({
  args: { id: v.id("processDrafts") },
  handler: async (ctx, { id }): Promise<Doc<"processDrafts"> | null> => {
    const { userId, spaceId } = await requireSpace(ctx);
    const draft = await ctx.db.get(id);
    return draft && draft.userId === userId && inSpace(draft, spaceId) ? draft : null;
  },
});

/** The caller's drafts for a spec in their current space, newest first; none when the spec is not there. */
export const listForSpec = query({
  args: { specId: v.id("specs") },
  handler: async (ctx, { specId }): Promise<Doc<"processDrafts">[]> => {
    const { userId, spaceId } = await requireSpace(ctx);
    const spec = await ctx.db.get(specId);
    if (!spec || spec.userId !== userId || !inSpace(spec, spaceId)) return [];
    return ctx.db
      .query("processDrafts")
      .withIndex("by_spec", (q) => q.eq("specId", specId))
      .order("desc")
      .filter((q) => q.eq(q.field("userId"), userId))
      .collect();
  },
});

export const remove = mutation({
  args: { id: v.id("processDrafts") },
  handler: async (ctx, { id }): Promise<null> => {
    const { userId, spaceId } = await requireSpaceForWrite(ctx);
    const draft = await ctx.db.get(id);
    if (!draft || draft.userId !== userId || !inSpace(draft, spaceId)) throw new ConvexError("Draft not found");
    await ctx.db.delete(id);
    return null;
  },
});

/** The user's spec in their space (the one `spaceId` names), or null when it is missing, someone else's or elsewhere. */
export const specForUser = internalQuery({
  args: { userId: v.string(), specId: v.id("specs"), spaceId: spaceArg },
  handler: async (ctx, { userId, specId, spaceId }): Promise<Doc<"specs"> | null> => {
    const spec = await ctx.db.get(specId);
    return spec && spec.userId === userId && inSpace(spec, scopeOf(spaceId)) ? spec : null;
  },
});

/** One stored step: the processDrafts.steps shape in schema.ts. */
const draftStepValidator = v.object({
  name: v.string(),
  description: v.string(),
  kind: v.optional(draftStepKind),
  http: v.optional(v.object({ method: v.string(), url: v.string() })),
  subprocess: v.optional(v.object({ name: v.string(), uniqueIdentifier: v.string() })),
  mappings: v.optional(v.array(v.object({ from: v.string(), to: v.string() }))),
  envRefs: v.optional(v.array(v.string())),
  note: v.optional(v.string()),
  code: v.optional(v.string()),
});

export const insert = internalMutation({
  args: {
    userId: v.string(),
    /** Round 18: the space of a draft without a spec; a draft with a spec takes its spec's space. */
    spaceId: spaceArg,
    /** Missing on a draft without an endpoint (round 18); then `trigger` says how it starts. */
    specId: v.optional(v.id("specs")),
    method: v.optional(endpointMethod),
    path: v.optional(v.string()),
    trigger: v.optional(draftTriggerKind),
    schedule: v.optional(scheduleSpec),
    parameters: v.optional(v.array(v.object({ name: v.string(), description: v.string() }))),
    name: v.string(),
    description: v.string(),
    steps: v.array(draftStepValidator),
    instructions: v.optional(v.string()),
    processJson: v.string(),
    createdAt: v.number(),
    basedOn: v.optional(v.string()),
    changes: v.optional(v.array(v.object({ elementName: v.string(), field: v.string(), reason: v.string() }))),
  },
  handler: async (ctx, { spaceId, ...draft }): Promise<Id<"processDrafts">> => {
    if (draft.specId === undefined) {
      // A draft without an endpoint belongs to the space it was made in. It has no parent row to copy the
      // space from, so the backfill window is refused here, as public writes are (requireSpaceForWrite).
      if (draft.trigger === undefined) throw new ConvexError("A draft without a spec needs a trigger");
      if ((await spaceState(ctx)) === "migrating") throw new ConvexError(MIGRATING_MESSAGE);
      const scope = scopeOf(spaceId);
      await spaceOfParent(ctx, withSpace(scope));
      return ctx.db.insert("processDrafts", { ...draft, ...withSpace(scope) });
    }
    // A draft copies its spec's space at write time. A spec deleted meanwhile leaves no draft behind.
    const spec = await ctx.db.get(draft.specId);
    if (!spec) throw new ConvexError("Spec not found");
    return ctx.db.insert("processDrafts", { ...draft, ...withSpace(await spaceOfParent(ctx, spec)) });
  },
});

function parseSpec(fullSpec: string): unknown {
  try {
    return JSON.parse(fullSpec);
  } catch {
    throw new ConvexError("Spec must be valid JSON");
  }
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function recordOf(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

/**
 * Lowercase words of at least four letters or digits from the summary, the description and the
 * literal path segments (segments with `{}` parameters are skipped). Unique, first-seen order,
 * at most KEYWORD_LIMIT.
 */
function searchKeywords(summary: string, description: string, path: string): string[] {
  const segments = path.split("/").filter((segment) => segment !== "" && !segment.includes("{"));
  const words = `${summary} ${description} ${segments.join(" ")}`.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  const long = words.filter((word) => word.length >= KEYWORD_MIN_LENGTH);
  return [...new Set(long)].slice(0, KEYWORD_LIMIT);
}

/** Up to SIMILAR_LIMIT distinct document names from the hits, each with its first hit's summary. */
function similarIntegrations(hits: Array<{ sourceName: string; summary: string }>): Array<{ name: string; summary: string }> {
  const similar: Array<{ name: string; summary: string }> = [];
  for (const hit of hits) {
    if (similar.length === SIMILAR_LIMIT) break;
    if (similar.some((item) => item.name === hit.sourceName)) continue;
    similar.push({ name: hit.sourceName, summary: hit.summary.trim() });
  }
  return similar;
}

/** The operation's parameters, requestBody and responses as JSON text, cut to OPERATION_JSON_LIMIT characters. */
function operationJson(spec: unknown, method: EndpointMethod, path: string): string {
  const item = recordOf(recordOf(spec).paths)[path];
  const operation = recordOf(recordOf(item)[method.toLowerCase()]);
  const text = JSON.stringify(
    { parameters: operation.parameters, requestBody: operation.requestBody, responses: operation.responses },
    null,
    2,
  );
  return text.slice(0, OPERATION_JSON_LIMIT);
}

function draftRequest(
  method: EndpointMethod,
  route: string,
  summary: string,
  description: string,
  operation: string,
  similar: Array<{ name: string; summary: string }>,
): string {
  const others =
    similar.length === 0
      ? ["(none)"]
      : similar.map((item) => (item.summary === "" ? `- ${item.name}` : `- ${item.name}: ${item.summary}`));
  return [
    `Method: ${method}`,
    `Route: ${route}`,
    `Summary: ${summary || "(none)"}`,
    `Description: ${description || "(none)"}`,
    "Operation JSON:",
    operation,
    "",
    "Similar archived integrations:",
    ...others,
  ].join("\n");
}

/**
 * The user's description first (when given), then the endpoint request, then the archive's env vars
 * and subprocess names the description may refer to (T065).
 */
function draftUserMessage(description: string, request: string, archive: DraftInventory): string {
  const envRefs = archive.envRefs.slice(0, INVENTORY_ENV_LIMIT);
  const subprocessNames = archive.subprocesses.slice(0, INVENTORY_SUBPROCESS_LIMIT).map((item) => item.name);
  return [
    ...(description === "" ? [] : ["User's description:", description, ""]),
    request,
    "",
    `Environment variables in the archive: ${envRefs.length === 0 ? "(none)" : envRefs.join(", ")}`,
    `Subprocesses in the archive: ${subprocessNames.length === 0 ? "(none)" : subprocessNames.join(", ")}`,
  ].join("\n");
}

/**
 * Env vars the archive's graph uses (`env:Group.Var` → `#env.Group.Var`) and the subprocesses it calls,
 * one per GUID with the first label seen, sorted by name (T065).
 */
async function loadInventory(ctx: QueryCtx, scope: SpaceScope): Promise<DraftInventory> {
  const envEdges = await ctx.db
    .query("graphEdges")
    .withIndex("by_space_to", (q) => q.eq("spaceId", scope).gte("toKey", "env:").lt("toKey", "env;"))
    .filter((q) => q.eq(q.field("rel"), "USES_ENV"))
    .collect();
  const envRefs = [...new Set(envEdges.map((edge) => `#env.${edge.toKey.slice(4)}`))].sort();

  const callEdges = await ctx.db
    .query("graphEdges")
    .withIndex("by_space_to", (q) => q.eq("spaceId", scope).gte("toKey", "process:").lt("toKey", "process;"))
    .filter((q) => q.eq(q.field("rel"), "CALLS_SUBPROCESS"))
    .collect();
  const byId = new Map<string, { name: string; uniqueIdentifier: string }>();
  for (const edge of callEdges) {
    const uniqueIdentifier = edge.toKey.slice(8);
    if (!byId.has(uniqueIdentifier)) byId.set(uniqueIdentifier, { name: edge.toLabel, uniqueIdentifier });
  }
  const subprocesses = [...byId.values()].sort((a, b) => a.name.localeCompare(b.name));
  return { envRefs, subprocesses };
}

/** The parsed exports of the given documents; unreadable ones are skipped. */
async function exportsOf(
  ctx: QueryCtx,
  ids: Array<Id<"documents">>,
  cache: Map<Id<"documents">, unknown> = new Map(),
): Promise<unknown[]> {
  const exports: unknown[] = [];
  for (const id of ids) {
    // T083: one read and parse per document per call, however many lists it is in.
    if (!cache.has(id)) {
      const document = await ctx.db.get(id);
      let parsed: unknown = null;
      if (document !== null) {
        try {
          parsed = JSON.parse(document.bpmn);
        } catch {
          // An unreadable export contributes no template.
        }
      }
      cache.set(id, parsed);
    }
    const parsed = cache.get(id);
    if (parsed !== null) exports.push(parsed);
  }
  return exports;
}

/**
 * T087 — a draft ported from an archived process (SPEC-port-process): the base export is cloned for this
 * endpoint and Claude's bounded edits are applied (lib/processPort). Its dependencies come from the base
 * and the archive (T084). Returns the new draft's id.
 */
export const port = action({
  args: {
    specId: v.id("specs"),
    method: endpointMethod,
    path: v.string(),
    /** Name of the archived document to start from. */
    baseName: v.string(),
    instructions: v.optional(v.string()),
  },
  handler: async (ctx, { specId, method, path, baseName, instructions }): Promise<Id<"processDrafts">> => {
    const { userId, spaceId } = await requireSpaceInAction(ctx);
    if (!draftsEnabled()) throw new ConvexError("Draft processes are turned off");
    const userDescription = (instructions ?? "").trim();
    if (userDescription.length > MAX_DRAFT_INSTRUCTIONS) {
      throw new ConvexError("Description must be at most 4000 characters");
    }
    const spec: Doc<"specs"> | null = await ctx.runQuery(internal.processDrafts.specForUser, {
      userId,
      specId,
      spaceId: argOf(spaceId),
    });
    if (!spec) throw new ConvexError("Spec not found");
    // Everything the port reads from the archive is in the spec's space (the draft copies it too).
    const archiveSpace = argOf(spec.spaceId);
    const fullSpec = parseSpec(spec.fullSpec);
    const operation = operationForDraft(fullSpec, method, path);
    if (!operation) throw new ConvexError("Endpoint not found in the spec");

    const baseJson: string | null = await ctx.runQuery(internal.processDrafts.archivedExport, {
      name: baseName.trim(),
      spaceId: archiveSpace,
    });
    const single = readBase(baseJson);
    const outline = portOutline(single);
    const archive: DraftInventory = await ctx.runQuery(internal.processDrafts.inventoryInternal, { spaceId: archiveSpace });

    const message = await callClaude(ctx, {
      userId,
      kind: "draft",
      spaceId: archiveSpace,
      params: {
        max_tokens: 16000,
        output_config: { effort: "low", format: zodOutputFormat(PortPlan) },
        system: PORT_SYSTEM,
        messages: [
          {
            role: "user",
            content: [
              ...(userDescription === "" ? [] : ["User's description (each request in it must become an edit):", userDescription, ""]),
              draftRequest(
                method,
                `${operation.basePath}${path}`,
                operation.summary,
                operation.description,
                operationJson(fullSpec, method, path),
                [],
              ),
              "",
              `Process to port: ${baseName.trim()}`,
              "Outline (one JSON object per element):",
              outlineText(outline),
              "",
              `Environment variables in the archive: ${archive.envRefs.slice(0, INVENTORY_ENV_LIMIT).join(", ") || "(none)"}`,
              `Subprocesses in the archive: ${archive.subprocesses.slice(0, INVENTORY_SUBPROCESS_LIMIT).map((item) => item.name).join(", ") || "(none)"}`,
            ].join("\n"),
          },
        ],
      },
    });
    const parsed = PortPlan.safeParse(parseJson(messageText(message)));
    if (!parsed.success) throw new ConvexError("Claude returned an unreadable port");
    const name = parsed.data.name.trim() || `${method} ${path}`;
    const description = parsed.data.description.trim();
    const edits: PortEdit[] = parsed.data.edits.slice(0, MAX_PORT_EDITS * 2);

    const now = Date.now();
    let result: ReturnType<typeof applyPort>;
    try {
      result = applyPort(
        single,
        {
          name,
          description,
          method,
          basePath: operation.basePath,
          path,
          openApiDocument: operation.openApiDocument,
          uniqueIdentifier: crypto.randomUUID(),
          modified: new Date(now).toISOString().replace(/Z$/, ""),
        },
        edits,
      );
    } catch (error) {
      throw new ConvexError(error instanceof Error ? error.message : "The process could not be ported");
    }
    const processJson: string = await ctx.runQuery(internal.processDrafts.resolveExport, {
      processJson: result.processJson,
      basePaths: specBasePaths(fullSpec),
      spaceId: archiveSpace,
    });
    const changes = changesOf(result);

    return await ctx.runMutation(internal.processDrafts.insert, {
      userId,
      spaceId: archiveSpace,
      specId,
      method,
      path,
      name,
      description,
      steps: result.steps.map(storedStep),
      ...(userDescription === "" ? {} : { instructions: userDescription }),
      processJson,
      createdAt: now,
      basedOn: baseName.trim(),
      changes,
    });
  },
});

/** The archived document's export (documents.bpmn) by exact name; null when there is none (T087). */
export const archivedExport = internalQuery({
  args: { name: v.string(), spaceId: spaceArg },
  handler: async (ctx, { name, spaceId }): Promise<string | null> => {
    const document = await ctx.db
      .query("documents")
      .withIndex("by_space_name", (q) => q.eq("spaceId", scopeOf(spaceId)).eq("name", name))
      .first();
    return document?.bpmn ?? null;
  },
});

/** The archived export a port starts from, as an object; throws when there is none or it is unreadable (T087). */
function readBase(baseJson: string | null): Record<string, unknown> {
  if (baseJson === null) throw new ConvexError("Archived process not found");
  const base = parseJson(baseJson);
  if (typeof base !== "object" || base === null || Array.isArray(base)) {
    throw new ConvexError("The archived process has no readable Frends export");
  }
  return base as Record<string, unknown>;
}

/** A port's stored change list: what was applied, then what was not (T085). */
function changesOf(result: ReturnType<typeof applyPort>): Array<{ elementName: string; field: string; reason: string }> {
  return [
    ...result.applied.map((change) => ({ elementName: change.elementName, field: change.field, reason: change.reason })),
    ...result.rejected.map((rejection) => ({
      elementName: rejection.elementId,
      field: `${rejection.field} (not applied)`,
      reason: rejection.reason,
    })),
  ];
}

/** The outline as JSON lines, capped at PORT_OUTLINE_LIMIT characters (T087). */
function outlineText(outline: ReturnType<typeof portOutline>): string {
  const lines: string[] = [];
  let size = 0;
  for (const item of outline) {
    const line = JSON.stringify(item);
    if (size + line.length > PORT_OUTLINE_LIMIT) {
      lines.push(`(… ${outline.length - lines.length} more elements not shown)`);
      break;
    }
    lines.push(line);
    size += line.length;
  }
  return lines.join("\n");
}

/** A port step in the stored shape (only the fields the validator allows). */
function storedStep(step: DraftStep): DraftStep {
  return {
    name: step.name,
    description: step.description,
    ...(step.kind ? { kind: step.kind } : {}),
    ...(step.http ? { http: { method: step.http.method, url: step.http.url } } : {}),
    ...(step.subprocess ? { subprocess: { name: step.subprocess.name, uniqueIdentifier: step.subprocess.uniqueIdentifier } } : {}),
  };
}

// ---------------------------------------------------------------------------
// Round 18 — drafts without an endpoint (viet/SPEC-standalone-drafts.md): a manual or schedule trigger,
// from a description or as a copy of an archived process. They belong to the space they are made in.
// ---------------------------------------------------------------------------

/** Longest process name a user can give. */
const MAX_DRAFT_NAME = 120;
/** Most parameters of a manual trigger. */
const MAX_MANUAL_PARAMETERS = 20;
/** A manual parameter is read as `#trigger.data.<name>`, so it must be a C#-style identifier. */
const PARAMETER_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
/** "HH:MM", 00:00–23:59. */
const SCHEDULE_TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const SCHEDULE_REQUIRED = "Choose when the process runs";
/** Graph edges read to find the archived processes of a trigger kind (newest first). */
const TRIGGER_EDGE_SCAN = 60;
/** Archived processes read as candidates for a trigger template. */
const TRIGGER_CANDIDATES = 20;

/** Claude's system prompt for a draft without an endpoint; the sentences about the steps are DRAFT_SYSTEM's. */
const DRAFT_SYSTEM_STANDALONE = [
  "You design Frends integration processes. The process below has no API endpoint: it starts manually or on a schedule (the request says how) and ends with a plain Return; no HTTP response is built. The user has named it: return that name unchanged as the process name. Propose a one-sentence description and the ordered steps a Frends developer would build (without a user description: 3–8 steps) (read the input, call the source system, map the data, write to the target system, handle errors, log the result…). Step names are short imperative English (≤ 6 words); descriptions are one sentence. Use the similar archived integrations only as inspiration for naming and typical steps. Do not invent credentials or URLs.",
  "If the user describes the process, follow the description exactly: one step per call, subprocess or mapping they mention, in their order; add only the steps needed around them (e.g. read the input, log the result), at most 8 in total. Use kind http for calls to backend endpoints or services (method + URL; write environment variables as {{#env.Group.Var}} inside the URL), kind subprocess for subprocess calls (use the exact name from the archive list), kind mapping for field mappings (each from → to), kind step otherwise.",
  "Never invent URLs, environment variables or subprocesses that are neither in the description nor in the archive lists.",
  "Prefer the archive's own building blocks: when the archive lists a subprocess that does a step's job (checking access, getting a key or token, calling a backend through a proxy, logging), use kind subprocess with its exact name instead of an http step. Those calls import into Frends with the same task packages and subprocess links as the imported processes; a new http step is the less certain choice.",
  "Language: the step names are short imperative English. The process description and every step description are written in the same language as the user's description: if the user wrote Finnish, write them in Finnish. Without a user description, write them in English.",
  "Without a description, use kind step only.",
  "A manual process reads its parameters as #trigger.data.<name>, with the names the request lists; a scheduled process has no trigger data. Never read a parameter the request does not list.",
  "For kind mapping, also write code: one C# expression that builds the mapped value with Newtonsoft JObject/JArray, reading Frends references such as #trigger.data.<parameter> (manual processes only), #var.name, #result[Step name].Body.field or #env.Group.Var, e.g. new JObject { [\"customerId\"] = #trigger.data.customerId }. Use null when you cannot write it; never write prose there. For other kinds, code is null.",
].join(" ");

/** Claude's system prompt for copying an archived process into a draft without an endpoint. */
const PORT_SYSTEM_STANDALONE = [
  "You adapt an existing Frends integration process to a new purpose, given by the user. The new process has no API endpoint: it keeps the original's own trigger (manual or schedule) and is copied whole (every element, branch, task and subprocess call). It imports into Frends because its trigger, tasks, subprocesses, versions and structure stay the original's; you propose edits to its element values only. The trigger itself is never edited.",
  "Edit only elements listed in the outline, and only their listed editable fields; use the exact element ids.",
  "Make every change the user's description asks for: each request becomes at least one edit, on the element whose editable field does that job (an Expression element's expression for a mapping or a calculation, an HTTP task's url, method or message for a call, an element's name or description for what it is called).",
  "Then adapt what belongs to the old purpose: names, descriptions, URLs, queries, expressions and messages that mention the old purpose or the data the user's description changes. Keep everything else as it is: the trigger, tasks, subprocess calls, error handling and logging.",
  "When the new backend or target is not known, keep the old call unchanged and end the process description with a short note that its call still needs to be pointed at the new target.",
  "Rename an element only when its old name would mislead; #result[…] references to it are updated for you. Never give an element the name of another element.",
  "Each reason states exactly what that edit's value does. Never claim a change that no edit makes: renaming a call does not change what it calls.",
  "Values must stay valid Frends values: a C# value stays C# using Frends references such as #trigger.data.<parameter>, #var.name, #result[Element name].Body.field and #env.Group.Var; a text value with {{…}} placeholders stays text with {{…}} placeholders.",
  "Never invent environment variables or subprocesses that are not in the outline or the archive lists.",
  "The user has named the new process: return that name unchanged. The process description and every edit reason are one short sentence in the same language as the user's description (English without one).",
].join(" ");

/** What `create` takes once validated. `schedule` / `parameters` only for the trigger kind they belong to. */
type StandaloneInput = {
  name: string;
  instructions: string;
  trigger: DraftTriggerKind;
  schedule: ScheduleSpec | undefined;
  parameters: ManualParameter[];
};

/** What the plan or copy path hands to the common end of `create`. */
type StandaloneBuild = {
  trigger: DraftTriggerKind;
  schedule?: ScheduleSpec;
  parameters?: ManualParameter[];
  description: string;
  steps: DraftStep[];
  processJson: string;
  basedOn?: string;
  changes?: Array<{ elementName: string; field: string; reason: string }>;
};

function checkSchedule(schedule: ScheduleSpec): void {
  if (schedule.every === "day") {
    if (!SCHEDULE_TIME.test(schedule.at)) throw new ConvexError("The time must be HH:MM, from 00:00 to 23:59");
    return;
  }
  const [label, max] = schedule.every === "hours" ? (["Hours", 23] as const) : (["Minutes", 59] as const);
  if (!Number.isInteger(schedule.interval) || schedule.interval < 1 || schedule.interval > max) {
    throw new ConvexError(`${label} must be a whole number from 1 to ${max}`);
  }
}

function checkParameters(parameters: ManualParameter[]): ManualParameter[] {
  if (parameters.length > MAX_MANUAL_PARAMETERS) throw new ConvexError(`A process takes at most ${MAX_MANUAL_PARAMETERS} parameters`);
  const seen = new Set<string>();
  return parameters.map((parameter) => {
    const name = parameter.name.trim();
    if (!PARAMETER_NAME.test(name)) {
      throw new ConvexError(
        `Parameter name "${name.slice(0, 40)}" must start with a letter or underscore and use only letters, digits and underscores`,
      );
    }
    if (seen.has(name)) throw new ConvexError(`Parameter name "${name}" is used twice`);
    seen.add(name);
    return { name, description: parameter.description.trim() };
  });
}

/**
 * The name, the description and the trigger fields of the kind chosen (the other kind's are ignored and never
 * stored). A schedule is required for a new process (`requireSchedule`); a copy keeps the base's own trigger,
 * so the fields are checked only when given.
 */
function checkStandaloneInput(
  args: { name: string; instructions: string; trigger: DraftTriggerKind; schedule?: ScheduleSpec; parameters?: ManualParameter[] },
  requireSchedule: boolean,
): StandaloneInput {
  const name = args.name.trim();
  if (name === "") throw new ConvexError("Give the process a name");
  if (name.length > MAX_DRAFT_NAME) throw new ConvexError(`Process name must be at most ${MAX_DRAFT_NAME} characters`);
  const instructions = args.instructions.trim();
  if (instructions.length > MAX_DRAFT_INSTRUCTIONS) throw new ConvexError("Description must be at most 4000 characters");

  let schedule: ScheduleSpec | undefined;
  let parameters: ManualParameter[] = [];
  if (args.trigger === "schedule") {
    if (args.schedule === undefined && requireSchedule) throw new ConvexError(SCHEDULE_REQUIRED);
    if (args.schedule !== undefined) {
      checkSchedule(args.schedule);
      schedule = args.schedule;
    }
  } else {
    parameters = checkParameters(args.parameters ?? []);
  }
  return { name, instructions, trigger: args.trigger, schedule, parameters };
}

/** "every day at 02:00", "every 2 hours", "every minute". */
function scheduleText(schedule: ScheduleSpec): string {
  if (schedule.every === "day") return `every day at ${schedule.at}`;
  const unit = schedule.every === "hours" ? "hour" : "minute";
  return schedule.interval === 1 ? `every ${unit}` : `every ${schedule.interval} ${schedule.every}`;
}

/** The request's "Starts:" line for a new process. */
function startsLine(input: StandaloneInput): string {
  if (input.trigger === "schedule") {
    return `Starts: on a schedule, ${input.schedule === undefined ? "at times the user has not set" : scheduleText(input.schedule)}`;
  }
  if (input.parameters.length === 0) return "Starts: manually, without parameters";
  const listed = input.parameters.map((p) => (p.description === "" ? p.name : `${p.name} (${p.description})`)).join(", ");
  return `Starts: manually, with parameters ${listed} — read them as #trigger.data.<name>`;
}

/** The request for a new process: its name, how it starts and the similar archived integrations. */
function standaloneRequest(input: StandaloneInput, similar: Array<{ name: string; summary: string }>): string {
  const others =
    similar.length === 0
      ? ["(none)"]
      : similar.map((item) => (item.summary === "" ? `- ${item.name}` : `- ${item.name}: ${item.summary}`));
  return [`Process name: ${input.name}`, startsLine(input), "", "Similar archived integrations:", ...others].join("\n");
}

function triggerSpecOf(input: StandaloneInput, template: TriggerTemplate | null): TriggerSpec {
  if (input.trigger === "manual") return { kind: "manual", parameters: input.parameters, template };
  if (input.schedule === undefined) throw new ConvexError(SCHEDULE_REQUIRED);
  return { kind: "schedule", schedule: input.schedule, template };
}

/** The trigger kind of the base's first Start element when it is one drafts start with; null otherwise. */
function baseTriggerKind(single: Record<string, unknown>): DraftTriggerKind | null {
  const elements = Array.isArray(single.elementParameters) ? single.elementParameters : [];
  for (const element of elements) {
    const item = recordOf(element);
    if (item.type !== "Start") continue;
    const kind = triggerKindOf(item);
    return (DRAFT_TRIGGER_KINDS as readonly string[]).includes(kind) ? (kind as DraftTriggerKind) : null;
  }
  return null;
}

/** "ManualTrigger" → "manual", the way the graph names triggers (graphExtract). */
function triggerKindOf(start: Record<string, unknown>): string {
  const selected = typeof start.selectedTypeId === "string" ? start.selectedTypeId : "";
  return selected.toLowerCase().replace(/trigger$/, "").trim();
}

/** A manual parameter entry with the values a new parameter replaces cleared. */
function clearedManualEntry(entry: Record<string, unknown>): Record<string, unknown> {
  const cleared: Record<string, unknown> = { ...entry };
  for (const key of ["name", "description", "defaultValue"]) {
    if (key in cleared) cleared[key] = typeof cleared[key] === "string" ? "" : null;
  }
  return cleared;
}

/**
 * Round 18 — the trigger of the newest archived process of that kind in the space (SPEC answer 1): its Start
 * element and, for manual triggers, the first `manualTrigger` entry with name, description and default
 * cleared. Found through the graph's TRIGGERED_BY edge to `trigger:<kind>`; reads at most TRIGGER_CANDIDATES
 * documents, never the table. Null when the space has none (the skeleton then uses its built-in shape).
 */
export const triggerTemplate = internalQuery({
  args: { spaceId: spaceArg, kind: draftTriggerKind },
  handler: async (ctx, { spaceId, kind }): Promise<TriggerTemplate | null> => {
    const scope = scopeOf(spaceId);
    // Newest edges first: an edge is written again whenever its document is saved.
    const edges = await ctx.db
      .query("graphEdges")
      .withIndex("by_space_to", (q) => q.eq("spaceId", scope).eq("toKey", `trigger:${kind}`))
      .order("desc")
      .take(TRIGGER_EDGE_SCAN);
    const ids = uniqueIds(edges.filter((edge) => edge.rel === "TRIGGERED_BY").map((edge) => edge.sourceId)).slice(0, TRIGGER_CANDIDATES);
    const documents: Array<Doc<"documents">> = [];
    for (const id of ids) {
      const document = await ctx.db.get(id);
      if (document !== null && inSpace(document, scope)) documents.push(document);
    }
    documents.sort((a, b) => b.updatedAt - a.updatedAt);
    for (const document of documents) {
      const single = parseJson(document.bpmn);
      const elements = Array.isArray(recordOf(single).elementParameters) ? (recordOf(single).elementParameters as unknown[]) : [];
      const start = elements.map(recordOf).find((element) => element.type === "Start" && triggerKindOf(element) === kind);
      if (start === undefined) continue;
      const entries = Array.isArray(recordOf(single).manualTrigger) ? (recordOf(single).manualTrigger as unknown[]) : [];
      const first = kind === "manual" ? entries.find((entry) => typeof entry === "object" && entry !== null && !Array.isArray(entry)) : undefined;
      return { start, manualParameter: first === undefined ? null : clearedManualEntry(recordOf(first)) };
    }
    return null;
  },
});

/** A new process: Claude plans the steps from the description, then the skeleton builds the export. */
async function planStandalone(
  ctx: ActionCtx,
  { userId, archiveSpace, archive, input, now }: { userId: string; archiveSpace: Id<"spaces"> | null; archive: DraftInventory; input: StandaloneInput; now: number },
): Promise<StandaloneBuild> {
  const keywords = searchKeywords(input.name, input.instructions, "");
  const hits: Array<{ sourceName: string; summary: string }> =
    keywords.length === 0
      ? []
      : await ctx.runQuery(internal.retrieval.searchChunks, {
          userId,
          spaceId: archiveSpace,
          keywords,
          limit: SEARCH_LIMIT,
          sourceType: "document",
        });

  const message = await callClaude(ctx, {
    userId,
    kind: "draft",
    spaceId: archiveSpace,
    params: {
      max_tokens: 4000,
      output_config: { effort: "low", format: zodOutputFormat(DraftPlan) },
      system: DRAFT_SYSTEM_STANDALONE,
      messages: [
        { role: "user", content: draftUserMessage(input.instructions, standaloneRequest(input, similarIntegrations(hits)), archive) },
      ],
    },
  });
  const parsed = DraftPlanReply.safeParse(parseJson(messageText(message)));
  if (!parsed.success) throw new ConvexError("Claude returned an unreadable draft");
  const description = parsed.data.description.trim();
  const steps = validatePlan(parsed.data.steps, archive);

  const subprocessIds = [
    ...new Set(steps.flatMap((step) => (step.kind === "subprocess" && step.subprocess ? [step.subprocess.uniqueIdentifier] : []))),
  ];
  const { templates, target }: { templates: DraftTemplates; target: FrendsTarget | null } = await ctx.runQuery(
    internal.processDrafts.templatesFor,
    { subprocessIds, basePaths: [], spaceId: archiveSpace },
  );
  noteHttpSteps(steps, templates);
  const template: TriggerTemplate | null = await ctx.runQuery(internal.processDrafts.triggerTemplate, {
    spaceId: archiveSpace,
    kind: input.trigger,
  });

  const trigger = triggerSpecOf(input, template);
  const processJson = buildDraftExport({
    ...NO_ENDPOINT,
    name: input.name,
    description,
    steps,
    uniqueIdentifier: crypto.randomUUID(),
    templates,
    target,
    modified: new Date(now).toISOString().replace(/Z$/, ""),
    trigger,
  });
  return {
    trigger: trigger.kind,
    ...(trigger.kind === "schedule" ? { schedule: trigger.schedule } : { parameters: trigger.parameters }),
    description,
    steps,
    processJson,
  };
}

/** A copy of an archived process: Claude proposes edits to its values; its own trigger stays. */
async function copyStandalone(
  ctx: ActionCtx,
  {
    userId,
    archiveSpace,
    archive,
    input,
    baseName,
    now,
  }: { userId: string; archiveSpace: Id<"spaces"> | null; archive: DraftInventory; input: StandaloneInput; baseName: string; now: number },
): Promise<StandaloneBuild> {
  const baseJson: string | null = await ctx.runQuery(internal.processDrafts.archivedExport, { name: baseName, spaceId: archiveSpace });
  const single = readBase(baseJson);
  const outline = portOutline(single);
  const baseKind = baseTriggerKind(single);

  const message = await callClaude(ctx, {
    userId,
    kind: "draft",
    spaceId: archiveSpace,
    params: {
      max_tokens: 16000,
      output_config: { effort: "low", format: zodOutputFormat(PortPlan) },
      system: PORT_SYSTEM_STANDALONE,
      messages: [
        {
          role: "user",
          content: [
            ...(input.instructions === "" ? [] : ["User's description (each request in it must become an edit):", input.instructions, ""]),
            `New process name: ${input.name}`,
            baseKind === null
              ? "Starts: like the process to port (its trigger stays as it is)"
              : `Starts: ${baseKind === "manual" ? "manually" : "on a schedule"}, like the process to port (its trigger stays as it is)`,
            "",
            `Process to port: ${baseName}`,
            "Outline (one JSON object per element):",
            outlineText(outline),
            "",
            `Environment variables in the archive: ${archive.envRefs.slice(0, INVENTORY_ENV_LIMIT).join(", ") || "(none)"}`,
            `Subprocesses in the archive: ${archive.subprocesses.slice(0, INVENTORY_SUBPROCESS_LIMIT).map((item) => item.name).join(", ") || "(none)"}`,
          ].join("\n"),
        },
      ],
    },
  });
  const parsed = PortPlan.safeParse(parseJson(messageText(message)));
  if (!parsed.success) throw new ConvexError("Claude returned an unreadable port");
  const baseDescription = typeof single.description === "string" ? single.description : "";
  const description = parsed.data.description.trim() || baseDescription;
  const edits: PortEdit[] = parsed.data.edits.slice(0, MAX_PORT_EDITS * 2);

  let result: ReturnType<typeof applyPort>;
  try {
    result = applyPort(
      single,
      {
        ...NO_ENDPOINT,
        name: input.name,
        description,
        uniqueIdentifier: crypto.randomUUID(),
        modified: new Date(now).toISOString().replace(/Z$/, ""),
        keepTrigger: true,
      },
      edits,
    );
  } catch (error) {
    throw new ConvexError(error instanceof Error ? error.message : "The process could not be ported");
  }
  // The copy keeps the base's trigger; the user's schedule and parameters are not applied, so they are not stored.
  return {
    trigger: baseKind ?? input.trigger,
    description,
    steps: result.steps.map(storedStep),
    processJson: result.processJson,
    basedOn: baseName,
    changes: changesOf(result),
  };
}

/**
 * Create a draft that starts manually or on a schedule, in the caller's current space. From `instructions`
 * (Claude plans the steps, as `generate` does without an operation) or, with `baseName`, as a copy of that
 * archived process adapted by the instructions (it keeps the base's own trigger). Returns the new draft's id.
 */
export const create = action({
  args: {
    name: v.string(),
    instructions: v.string(),
    trigger: draftTriggerKind,
    schedule: v.optional(scheduleSpec),
    parameters: v.optional(v.array(v.object({ name: v.string(), description: v.string() }))),
    baseName: v.optional(v.string()),
  },
  handler: async (ctx, args): Promise<Id<"processDrafts">> => {
    const { userId, spaceId } = await requireSpaceInAction(ctx);
    if (!draftsEnabled()) throw new ConvexError("Draft processes are turned off");
    const baseName = (args.baseName ?? "").trim();
    const input = checkStandaloneInput(args, baseName === "");

    // Everything the draft reads from the archive is in the caller's space, which is also the draft's.
    const archiveSpace = argOf(spaceId);
    const archive: DraftInventory = await ctx.runQuery(internal.processDrafts.inventoryInternal, { spaceId: archiveSpace });
    const now = Date.now();
    const built =
      baseName === ""
        ? await planStandalone(ctx, { userId, archiveSpace, archive, input, now })
        : await copyStandalone(ctx, { userId, archiveSpace, archive, input, baseName, now });
    // T084: task packages and subprocess links from the archived processes that use them.
    const processJson: string = await ctx.runQuery(internal.processDrafts.resolveExport, {
      processJson: built.processJson,
      basePaths: [],
      spaceId: archiveSpace,
    });

    // The only write, and it comes last: any failure above stores nothing.
    return await ctx.runMutation(internal.processDrafts.insert, {
      userId,
      spaceId: archiveSpace,
      trigger: built.trigger,
      ...(built.schedule === undefined ? {} : { schedule: built.schedule }),
      ...(built.parameters === undefined ? {} : { parameters: built.parameters }),
      name: input.name,
      description: built.description,
      steps: built.steps,
      ...(input.instructions === "" ? {} : { instructions: input.instructions }),
      processJson,
      createdAt: now,
      ...(built.basedOn === undefined ? {} : { basedOn: built.basedOn }),
      ...(built.changes === undefined ? {} : { changes: built.changes }),
    });
  },
});

/** The caller's drafts without an endpoint in a space, newest first. */
async function standaloneDrafts(ctx: QueryCtx, userId: string, scope: SpaceScope): Promise<Doc<"processDrafts">[]> {
  return ctx.db
    .query("processDrafts")
    .withIndex("by_space_user", (q) => q.eq("spaceId", scope).eq("userId", userId))
    .order("desc")
    .filter((q) => q.eq(q.field("specId"), undefined))
    .collect();
}

/** The caller's drafts without an endpoint in the current space, newest first. */
export const listStandalone = query({
  args: {},
  handler: async (ctx): Promise<Doc<"processDrafts">[]> => {
    const { userId, spaceId } = await requireSpace(ctx);
    return standaloneDrafts(ctx, userId, spaceId);
  },
});

/** Like `exportsForSpec`, for the caller's drafts without an endpoint (links re-resolved), newest first. */
export const exportsStandalone = query({
  args: {},
  handler: async (ctx): Promise<Array<{ id: Id<"processDrafts">; processJson: string }>> => {
    const { userId, spaceId } = await requireSpace(ctx);
    const read = new Map<Id<"documents">, unknown>();
    const out: Array<{ id: Id<"processDrafts">; processJson: string }> = [];
    for (const draft of await standaloneDrafts(ctx, userId, spaceId)) {
      out.push({ id: draft._id, processJson: await enrichExport(ctx, spaceId, draft.processJson, [], read) });
    }
    return out;
  },
});
