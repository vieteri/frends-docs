# Architecture

Frends Docs is a Next.js front end on a Convex backend. Convex holds the database, server functions, scheduling, full-text search and auth. Every model call is Claude Haiku 5.5, made from Convex actions through one wrapper.

```mermaid
flowchart LR
  subgraph Browser["Next.js (App Router, client components)"]
    UI["Ask · Documents · Generate · APIs · Connections · Evaluate · Usage"]
  end

  subgraph Convex["Convex"]
    Q["Queries & mutations<br/>(reactive, space-scoped)"]
    A["Actions<br/>(generate, index, answer, import, draft)"]
    S[("Tables<br/>documents · chunks · graphEdges<br/>specs · chats · usage · spaces")]
    FT["Full-text index<br/>over chunk search text"]
    W["callClaude()<br/>budget guard · usage log · stream buffer"]
  end

  Claude["Claude Haiku 5.5<br/>(Anthropic API)"]

  UI -- "useQuery (live)" --> Q
  UI -- "useMutation → schedules" --> A
  Q --> S
  A --> S
  S --- FT
  A --> W --> Claude
```

## Ask: retrieval without embeddings

Most of the archive is Finnish, and Finnish inflects heavily: *tilaus*, *tilauksia*, *tilausten* are the same word. Rather than adding an embedding provider, the app has Claude write **base-form keywords**:
- **At indexing time**, for each chunk;
- **At question time**, for each question.

The Convex BM25 full-text index then matches lemma to lemma.

```mermaid
sequenceDiagram
  participant U as User
  participant C as Convex action (answer)
  participant H as Claude
  participant DB as Convex (chunks, graph)
  U->>C: question (+ earlier turns of the chat)
  C->>H: write base-form keywords (FI + EN)
  H-->>C: keywords
  C->>DB: BM25 over chunk search text
  C->>DB: named document? read its first sections
  C->>DB: relational question? read dependency facts from the graph
  C->>H: up to 10 chunks + graph facts as citable document blocks
  H-->>U: streamed answer with citations (buffered writes every 1.5 s)
```

The answer mode was chosen by measurement, not taste. A 62-question eval set (kept private because it is built on real documents) runs the same `answer()` function users get. Results, from `viet/DECISIONS.md`:

| Mode | Mean score | Relational pass rate | Cost / question |
|---|---|---|---|
| pipeline (keywords → BM25 → answer) | 0.88–0.93 | 0.45–0.64 | $0.0011 |
| **pipelinePlus** (+ named-document boost + graph facts) | **0.92–0.94** | **1.0** | $0.0012 |
| agent (tool loop: search, read, graph lookup) | 0.89–0.93 | 1.0 | $0.0011, slower |

`pipelinePlus` is the default. The agent mode stays available behind `ASK_MODE`.

**Answer language is measured too.** With citations on, Haiku tended to copy Finnish source sentences into answers to English questions. The eval now detects each question's language and counts the share of answer sentences written in it, ignoring code, env references and document names. Ten hand-written English questions about error handling stressed this case.

| Variant (4 runs each, the off case 2) | English sentences in English answers | Answers ≥ 90% English |
|---|---|---|
| "Same language as the question" in the system prompt only | 0.88 | 0.70 |
| **+ an explicit "write the whole answer in English" note after the question** | **0.97** | **0.90** |
| + the same rule in the system prompt as well | 0.98 | 0.93 (within noise; not kept) |

The note is the shipped variant. On the generated demo suite it kept the mean score at 0.97, the same as before.

## Knowledge graph from process exports

Each archived document keeps its Frends process export (BPMN plus element parameters). `convex/lib/graphExtract.ts` reads it into edges, with no model call:
- triggers (HTTP route, schedule, manual);
- calls to subprocesses;
- environment variable groups;
- outbound HTTP hosts and whether each call reads or writes.

These edges drive:
- the Connections panel and map (React Flow + dagre);
- Ask's exact answers to "which integrations use X / who calls Y";
- the choice of example documents for Generate (`exampleRanking.ts`).

## Generate: documents modelled on the archive

Generating a document from a process export works in four steps:
1. The export is parsed.
2. Up to three similar archived documents are picked. They come from BM25 hits re-ranked by shared systems and subprocesses, never a copy of the same process.
3. Claude streams a Finnish or English document following the team's template.
4. A post-processing step adds the environment variable table read straight from the export, so it never depends on the model.

## Drafts back into Frends

From an OpenAPI endpoint, or from a description, the app designs a **new Frends process**. It builds an importable export with tasks, subprocesses and environment references copied from processes already in the archive. A validator (`frendsValidate.ts`) checks every draft against the structure of genuine exports before download.

## Cross-cutting concerns

- **Cost control:**
  - `callClaude` refuses calls once the monthly budget (`CLAUDE_MONTHLY_BUDGET_USD`) is reached.
  - It records tokens and cost per call, per user and per client space.
  - The Usage page shows the spend, and every AI call can be inspected.
- **Client spaces:**
  - Every row carries a `spaceId`, and readers filter on the current space.
  - A dedicated leak test calls all 25 public read functions with two spaces and fails if anything crosses over.
  - Work started in one space (a generation, an import) finishes in that space, even if the user switches.
- **Database I/O:**
  - Streaming writes are buffered.
  - Unchanged saves write nothing.
  - Large payloads live apart from the rows that pages subscribe to.
  - Lists read a small `documentSummaries` mirror instead of whole documents.
- **Errors in the user's language:** server errors carry a code and parameters, and the client translates them (Finnish and English). A parity test keeps both languages complete.
- **Auth:** Convex Auth (email and password), limited to an allowlist of emails and domains.

## Testing

- **About 1,430 tests** (Vitest + `convex-test`) run the real Convex functions against an in-memory backend, with Claude replaced by a fake. They need no network and no keys.
- **Pure logic** (export parsing, graph extraction, prompt building, scoring) is tested directly.
- **Fixtures are synthetic.** They copy the structure of genuine Frends exports with invented names.
- **CI** (`.github/workflows/ci.yml`) runs typecheck, lint, tests and a production build on every push.

## How it was built

The app was built in rounds of spec → plan → implementation → review, with AI coding agents doing much of the implementation under a lead that owns the plan, the review gate and verification. Each round's spec, task list, decisions and retro are in `viet/`, and finished rounds are in `viet/archive/`.
