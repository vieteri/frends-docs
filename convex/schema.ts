import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";
import { GRAPH_NODE_TYPES, GRAPH_RELS } from "./lib/graphTypes";
import { DOC_LANGUAGES } from "./lib/frendsPrompt";
import { DRAFT_STEP_KINDS, DRAFT_TRIGGER_KINDS, ENDPOINT_METHODS, IMPORT_ITEM_STATUSES, LINK_ORIGINS } from "./lib/apiTypes";

export const indexStatus = v.union(
  v.literal("pending"),
  v.literal("indexed"),
  v.literal("error"),
);

export const sourceType = v.union(v.literal("document"), v.literal("spec"));

export const usageKind = v.union(
  v.literal("keywords"),
  v.literal("index"),
  v.literal("answer"),
  v.literal("generate"),
  v.literal("evaluate"),
  /** Eval-harness runs (T041): budget-capped, not per-minute limited. */
  v.literal("eval"),
  /** Graph enrichment, e.g. system-name suggestions (T042). */
  v.literal("graph"),
  /** Follow-up turns of an agentic answer (T045): budget-capped, not per-minute limited. */
  v.literal("agent"),
  /** Draft process steps for an endpoint (T052). */
  v.literal("draft"),
  /** Bulk-import document generation (T054): budget-capped, not per-minute limited. */
  v.literal("import"),
);

export const evalCaseKind = v.union(
  v.literal("doc"),
  v.literal("named"),
  v.literal("relational"),
  v.literal("unanswerable"),
);
export const answerLanguage = v.union(v.literal("fi"), v.literal("en"));

export const graphRel = v.union(...GRAPH_RELS.map((r) => v.literal(r)));
export const graphNodeType = v.union(...GRAPH_NODE_TYPES.map((t) => v.literal(t)));

export const endpointMethod = v.union(...ENDPOINT_METHODS.map((m) => v.literal(m)));
export const draftStepKind = v.union(...DRAFT_STEP_KINDS.map((k) => v.literal(k)));
export const docLanguage = v.union(...DOC_LANGUAGES.map((l) => v.literal(l)));
export const linkOrigin = v.union(...LINK_ORIGINS.map((o) => v.literal(o)));
export const importItemStatus = v.union(...IMPORT_ITEM_STATUSES.map((s) => v.literal(s)));
export const draftTriggerKind = v.union(...DRAFT_TRIGGER_KINDS.map((k) => v.literal(k)));
/** Round 18 — ScheduleSpec (lib/apiTypes.ts). */
export const scheduleSpec = v.union(
  v.object({ every: v.literal("day"), at: v.string() }),
  v.object({ every: v.union(v.literal("hours"), v.literal("minutes")), interval: v.number() }),
);

export const runStatus = v.union(
  v.literal("pending"),
  v.literal("running"),
  v.literal("done"),
  v.literal("error"),
);

export default defineSchema({
  /**
   * Client spaces (round 17, viet/SPEC-spaces.md). Every client's material lives in exactly one. Visible to all
   * signed-in users. The Default space is created by the backfill (`isDefault`); until it is `ready`, the app runs
   * unscoped exactly as before spaces (convex/lib/space.ts).
   */
  spaces: defineTable({
    name: v.string(),
    createdAt: v.number(),
    createdBy: v.string(),
    isDefault: v.optional(v.boolean()),
    /** Default only: false while the backfill tags existing rows; true once every row has a space. */
    ready: v.optional(v.boolean()),
  }).index("by_name", ["name"]),

  /** Per-user settings: `currentSpaceId` is the space public functions read and write (round 17). */
  userSettings: defineTable({
    userId: v.string(),
    currentSpaceId: v.optional(v.id("spaces")),
  }).index("by_user", ["userId"]),

  /** Convex Auth v2 users (one row per account; email is lowercased). Auth state itself lives in components. */
  users: defineTable({
    email: v.string(),
  }).index("email", ["email"]),

  /** Frends integration docs (was Supabase `FrendsIntegration`). Shared by all signed-in users; `name` is unique. */
  documents: defineTable({
    name: v.string(),
    description: v.string(),
    /** Raw Frends process export (JSON text: bpmn + elementParameters). */
    bpmn: v.string(),
    /** Markdown document. */
    document: v.string(),
    /** 1–10 quality rank (default 5). */
    rank: v.number(),
    updatedAt: v.number(),
    updatedBy: v.string(),
    indexStatus,
    indexError: v.optional(v.string()),
    /** Round 23: bumped each time indexing is scheduled; a run whose number is no longer current writes nothing. */
    indexRun: v.optional(v.number()),
    /** Client space (round 17). Missing = written before spaces were set up (see convex/lib/space.ts). */
    spaceId: v.optional(v.id("spaces")),
  })
    .index("by_name", ["name"])
    .index("by_updatedAt", ["updatedAt"])
    .index("by_space_name", ["spaceId", "name"])
    .index("by_space_updatedAt", ["spaceId", "updatedAt"]),

  /**
   * Round 20: the small fields of each document, kept in step with every documents write
   * (convex/lib/documentSummary.ts). Lists, Ask context and Connections read these instead of the full
   * rows (bpmn + markdown, ~100 KB each), once the `documentSummaries` migration is done.
   */
  documentSummaries: defineTable({
    documentId: v.id("documents"),
    spaceId: v.optional(v.id("spaces")),
    name: v.string(),
    description: v.string(),
    rank: v.number(),
    updatedAt: v.number(),
    indexStatus,
    /** Round 23: mirrors documents.indexRun, so the stuck-index check reads this small row. */
    indexRun: v.optional(v.number()),
  })
    .index("by_document", ["documentId"])
    .index("by_space_name", ["spaceId", "name"])
    .index("by_space_updatedAt", ["spaceId", "updatedAt"]),

  /** Round 20: one-time data migrations that have finished (readers switch on them). */
  migrations: defineTable({
    name: v.string(),
    doneAt: v.number(),
  }).index("by_name", ["name"]),

  /** OpenAPI specs (was Supabase `openapi_specs`). Per user. */
  specs: defineTable({
    userId: v.string(),
    specName: v.string(),
    specVersion: v.optional(v.string()),
    /** The full OpenAPI document as JSON text. */
    fullSpec: v.string(),
    updatedAt: v.number(),
    indexStatus,
    indexError: v.optional(v.string()),
    /** Round 23: bumped each time indexing is scheduled; a run whose number is no longer current writes nothing. */
    indexRun: v.optional(v.number()),
    /** Client space (round 17). Missing = written before spaces were set up (see convex/lib/space.ts). */
    spaceId: v.optional(v.id("spaces")),
  })
    .index("by_user", ["userId", "updatedAt"])
    .index("by_space_user", ["spaceId", "userId", "updatedAt"]),

  /** Retrieval units. `visibility` is "shared" (documents) or the owner's userId (specs). */
  chunks: defineTable({
    sourceType,
    /** `_id` of the documents/specs row, as a string. */
    sourceId: v.string(),
    sourceName: v.string(),
    visibility: v.string(),
    ordinal: v.number(),
    heading: v.string(),
    text: v.string(),
    summary: v.string(),
    /** Claude-written base-form keywords (Finnish + English), lowercase. */
    keywords: v.array(v.string()),
    /** What the search index sees: keywords + heading + summary + text. */
    searchText: v.string(),
    /** Client space (round 17). Missing = written before spaces were set up (see convex/lib/space.ts). */
    spaceId: v.optional(v.id("spaces")),
  })
    .index("by_source", ["sourceType", "sourceId"])
    .index("by_space", ["spaceId"])
    .searchIndex("search_text", {
      searchField: "searchText",
      filterFields: ["visibility", "sourceType", "spaceId"],
    }),

  /** Q&A: one row per question; the answer streams into `answer`. */
  questions: defineTable({
    userId: v.string(),
    question: v.string(),
    status: runStatus,
    keywords: v.array(v.string()),
    answer: v.string(),
    /** Retrieved chunks shown to Claude, in document-block order. */
    sources: v.array(
      v.object({
        /** Missing for non-chunk sources (graph facts). */
        chunkId: v.optional(v.id("chunks")),
        sourceType,
        sourceId: v.string(),
        sourceName: v.string(),
        heading: v.string(),
        /** "graph": dependency facts from graphEdges (T044), shown as a Connections source. */
        origin: v.optional(v.literal("graph")),
      }),
    ),
    /** Agentic answers (T045): the retrieval steps Claude took. */
    steps: v.optional(v.array(v.object({ tool: v.string(), input: v.string(), results: v.number() }))),
    /** Claude citations: index into `sources` + the cited text. */
    citations: v.array(
      v.object({ sourceIndex: v.number(), citedText: v.string() }),
    ),
    error: v.optional(v.string()),
    createdAt: v.number(),
    /** Round 16: the conversation this turn belongs to. Missing on questions asked before chats. */
    chatId: v.optional(v.id("chats")),
    /** Client space (round 17). Missing = written before spaces were set up (see convex/lib/space.ts). */
    spaceId: v.optional(v.id("spaces")),
  })
    .index("by_user", ["userId", "createdAt"])
    .index("by_chat", ["chatId", "createdAt"])
    .index("by_space_user", ["spaceId", "userId", "createdAt"])
    /** Round 20: older single questions (no chatId) without scanning every chat turn. */
    .index("by_space_user_chat", ["spaceId", "userId", "chatId", "createdAt"]),

  /** Round 16: an Ask conversation; its turns are `questions` rows with this chatId. */
  chats: defineTable({
    userId: v.string(),
    /** The first question, shortened. */
    title: v.string(),
    createdAt: v.number(),
    /** Time of the latest turn: the sidebar sorts by it. */
    updatedAt: v.number(),
    /** Client space (round 17). Missing = written before spaces were set up (see convex/lib/space.ts). */
    spaceId: v.optional(v.id("spaces")),
  })
    .index("by_user", ["userId", "updatedAt"])
    .index("by_space_user", ["spaceId", "userId", "updatedAt"]),

  /** Doc generation runs; model text streams into `text`, final post-processed doc in `document`. */
  generations: defineTable({
    userId: v.string(),
    processName: v.string(),
    /** Raw process export JSON text as submitted. */
    input: v.string(),
    status: runStatus,
    text: v.string(),
    document: v.optional(v.string()),
    exampleNames: v.array(v.string()),
    error: v.optional(v.string()),
    createdAt: v.number(),
    /** Set when the run belongs to a bulk import (T054): kind "import", and processImport is told when it ends. */
    importItemId: v.optional(v.id("importItems")),
    /** Document language (round 11); missing = "fi". */
    language: v.optional(docLanguage),
    /** Client space (round 17). Missing = written before spaces were set up (see convex/lib/space.ts). */
    spaceId: v.optional(v.id("spaces")),
  })
    .index("by_user", ["userId", "createdAt"])
    .index("by_space_user", ["spaceId", "userId", "createdAt"]),

  /** Stored endpoint → archived process links (T053). Route matches are computed, never stored. */
  apiLinks: defineTable({
    userId: v.string(),
    specId: v.id("specs"),
    method: endpointMethod,
    /** The spec's own path key, e.g. "/items/{id}". */
    path: v.string(),
    documentName: v.string(),
    origin: linkOrigin,
    updatedAt: v.number(),
    /** Client space (round 17). Missing = written before spaces were set up (see convex/lib/space.ts). */
    spaceId: v.optional(v.id("spaces")),
  })
    .index("by_spec_endpoint", ["specId", "method", "path"])
    .index("by_space_document", ["spaceId", "documentName"]),

  /** Draft processes generated for an endpoint (T052). Never part of the shared archive. */
  processDrafts: defineTable({
    userId: v.string(),
    /** The endpoint the draft is for; all three are missing on a draft without an endpoint (round 18). */
    specId: v.optional(v.id("specs")),
    method: v.optional(endpointMethod),
    path: v.optional(v.string()),
    /** Round 18 — a draft without an endpoint: how it starts. Missing = HTTP API trigger of its endpoint. */
    trigger: v.optional(draftTriggerKind),
    /** Round 18 — kind "schedule": when it runs. */
    schedule: v.optional(scheduleSpec),
    /** Round 18 — kind "manual": the parameters the process takes (`#trigger.data.<name>`). */
    parameters: v.optional(v.array(v.object({ name: v.string(), description: v.string() }))),
    name: v.string(),
    description: v.string(),
    steps: v.array(
      v.object({
        name: v.string(),
        description: v.string(),
        kind: v.optional(draftStepKind),
        http: v.optional(v.object({ method: v.string(), url: v.string() })),
        subprocess: v.optional(v.object({ name: v.string(), uniqueIdentifier: v.string() })),
        mappings: v.optional(v.array(v.object({ from: v.string(), to: v.string() }))),
        envRefs: v.optional(v.array(v.string())),
        note: v.optional(v.string()),
        /** T089 — mapping steps: C# expression. */
        code: v.optional(v.string()),
      }),
    ),
    /** What the user wrote in "Describe the process" (round 10). */
    instructions: v.optional(v.string()),
    /** T085 — a port: the archived process it was copied from. */
    basedOn: v.optional(v.string()),
    /** T085 — a port: the edits applied to the copy. */
    changes: v.optional(v.array(v.object({ elementName: v.string(), field: v.string(), reason: v.string() }))),
    /** Single-export JSON text (lib/processSkeleton.buildDraftExport). */
    processJson: v.string(),
    createdAt: v.number(),
    /** Client space (round 17). Missing = written before spaces were set up (see convex/lib/space.ts). */
    spaceId: v.optional(v.id("spaces")),
  })
    .index("by_spec", ["specId", "createdAt"])
    .index("by_space", ["spaceId"])
    .index("by_space_user", ["spaceId", "userId", "createdAt"]),

  /** One bulk import of processes (T054). */
  importJobs: defineTable({
    userId: v.string(),
    specId: v.optional(v.id("specs")),
    status: v.union(v.literal("running"), v.literal("done")),
    createdAt: v.number(),
    /** Document language for every item (round 11); missing = "fi". */
    language: v.optional(docLanguage),
    /** Client space (round 17). Missing = written before spaces were set up (see convex/lib/space.ts). */
    spaceId: v.optional(v.id("spaces")),
  })
    .index("by_user", ["userId", "createdAt"])
    .index("by_space_user", ["spaceId", "userId", "createdAt"]),

  /** One process of a bulk import, run in `ordinal` order. */
  importItems: defineTable({
    jobId: v.id("importJobs"),
    userId: v.string(),
    ordinal: v.number(),
    name: v.string(),
    /**
     * Single-export JSON text, on items created before round 20. Newer items keep it in `importPayloads`,
     * so progress views reading items don't read the JSON (database I/O).
     */
    processJson: v.optional(v.string()),
    /** Overwrite an archived document with the same name; otherwise such an item is skipped. */
    replace: v.boolean(),
    /**
     * T083 — for a process already in the archive: update only its stored export and graph, keeping the
     * documentation (wins over `replace`; no Claude call).
     */
    update: v.optional(v.boolean()),
    status: importItemStatus,
    generationId: v.optional(v.id("generations")),
    error: v.optional(v.string()),
  }).index("by_job", ["jobId", "ordinal"]),

  /** Round 20: an import item's single-export JSON, apart from the item row (read only when the item runs). */
  importPayloads: defineTable({
    itemId: v.id("importItems"),
    processJson: v.string(),
  }).index("by_item", ["itemId"]),

  /** One row per Claude call. */
  usage: defineTable({
    userId: v.string(),
    kind: usageKind,
    model: v.string(),
    inputTokens: v.number(),
    outputTokens: v.number(),
    cacheReadTokens: v.number(),
    cacheWriteTokens: v.number(),
    costUsd: v.number(),
    /** "YYYY-MM" (UTC). */
    month: v.string(),
    at: v.number(),
    /** Full request + response JSON in File Storage; only the caller may read it. Cleared by the retention purge. */
    logStorageId: v.optional(v.id("_storage")),
    /** Short plain-text previews (caller-only, like the log). */
    inputPreview: v.optional(v.string()),
    outputPreview: v.optional(v.string()),
    stopReason: v.optional(v.string()),
    durationMs: v.optional(v.number()),
    /** Client space (round 17). Missing = written before spaces were set up (see convex/lib/space.ts). */
    spaceId: v.optional(v.id("spaces")),
  })
    .index("by_month", ["month", "at"])
    .index("by_user", ["userId", "at"])
    .index("by_at", ["at"]),

  /**
   * Dependency graph (T034, spec viet/archive/SPEC-dependency-graph.md): one row per (document, rel, target),
   * built deterministically from the process export on save. Shared like documents.
   */
  graphEdges: defineTable({
    sourceId: v.id("documents"),
    /** `process:<uniqueIdentifier>` of the source document's export. Twins share it. */
    processKey: v.string(),
    processLabel: v.string(),
    rel: graphRel,
    toKey: v.string(),
    toType: graphNodeType,
    toLabel: v.string(),
    group: v.optional(v.string()),
    uses: v.array(
      v.object({ elementId: v.string(), elementName: v.string(), detail: v.optional(v.string()) }),
    ),
    /** Client space (round 17). Missing = written before spaces were set up (see convex/lib/space.ts). */
    spaceId: v.optional(v.id("spaces")),
  })
    .index("by_source", ["sourceId"])
    .index("by_to", ["toKey"])
    .index("by_process", ["processKey"])
    .index("by_space_to", ["spaceId", "toKey"])
    .index("by_space_process", ["spaceId", "processKey"]),

  /**
   * Eval gold set (T041, spec viet/archive/SPEC-best-rag.md). Generated on the dev deployment from the archive;
   * never committed. `expectedDocs` are document names.
   */
  evalCases: defineTable({
    suite: v.string(),
    kind: evalCaseKind,
    question: v.string(),
    expectedDocs: v.array(v.string()),
    /** Relational cases: what the question is about (env group, subprocess, …) for reports. */
    about: v.optional(v.string()),
    createdAt: v.number(),
    /** Client space (round 17). Missing = written before spaces were set up (see convex/lib/space.ts). */
    spaceId: v.optional(v.id("spaces")),
  })
    .index("by_suite", ["suite"])
    .index("by_space_suite", ["spaceId", "suite"]),

  /** One eval run of one Ask mode over a suite. */
  evalRuns: defineTable({
    suite: v.string(),
    mode: v.string(),
    status: runStatus,
    startedAt: v.number(),
    finishedAt: v.optional(v.number()),
    results: v.array(
      v.object({
        caseId: v.id("evalCases"),
        kind: evalCaseKind,
        cited: v.array(v.string()),
        mentioned: v.array(v.string()),
        score: v.number(),
        pass: v.boolean(),
        costUsd: v.number(),
        ms: v.number(),
        answerPreview: v.string(),
        error: v.optional(v.string()),
        /** Round 22: the question's language and the share of answer sentences written in it. */
        questionLanguage: v.optional(answerLanguage),
        languageShare: v.optional(v.number()),
      }),
    ),
    summary: v.optional(
      v.object({
        cases: v.number(),
        byKind: v.array(v.object({ kind: evalCaseKind, cases: v.number(), meanScore: v.number(), passRate: v.number() })),
        meanScore: v.number(),
        languageShare: v.optional(v.number()),
        byLanguage: v.optional(v.array(v.object({ language: answerLanguage, cases: v.number(), meanShare: v.number(), passRate: v.number() }))),
        costUsd: v.number(),
        meanMs: v.number(),
      }),
    ),
    error: v.optional(v.string()),
    /** Client space (round 17). Missing = written before spaces were set up (see convex/lib/space.ts). */
    spaceId: v.optional(v.id("spaces")),
  })
    .index("by_suite", ["suite", "startedAt"])
    .index("by_space_suite", ["spaceId", "suite", "startedAt"]),

  /**
   * Real system behind an environment group (T042). Kept apart from graphEdges so document
   * re-saves never wipe it. `suggested` (Claude) until a person confirms or renames it.
   */
  graphSystems: defineTable({
    group: v.string(),
    name: v.string(),
    status: v.union(v.literal("suggested"), v.literal("confirmed")),
    evidence: v.optional(v.string()),
    updatedAt: v.number(),
    updatedBy: v.string(),
    /** Client space (round 17). Missing = written before spaces were set up (see convex/lib/space.ts). */
    spaceId: v.optional(v.id("spaces")),
  })
    .index("by_group", ["group"])
    .index("by_space_group", ["spaceId", "group"]),

  /** Month-to-date aggregate used by the budget guard. One row per month. */
  spend: defineTable({
    month: v.string(),
    costUsd: v.number(),
    calls: v.number(),
  }).index("by_month", ["month"]),
});
