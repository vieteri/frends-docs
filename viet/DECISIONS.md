# Decisions

## 2026-12-01 — RAG on Convex + Claude (feat/rag-convex)

- **All AI spend is Claude** (user: "make all claude as i can use it freely within 200€/month budget"). Gemini is removed. Billing: Claude Max 20x API credit grant (US$200/month) in a linked Console org; the app calls `@anthropic-ai/sdk` directly with that org's key. Vercel AI Gateway is **not** used — it would need purchased gateway credit for BYOK and adds nothing we need. Rejected: AI Gateway BYOK (extra credit balance, fallback-to-Vercel-keys billing trap).
- **Model:** `claude-haiku-5-5` for Q&A, ingest keyword extraction and doc generation.
- **Retrieval = Convex full-text search, no embeddings** (JEV route_task picked A, 0.54; hybrid D 0.32). At ingest Haiku writes base-form Finnish+English keywords + a summary per chunk into a `searchText` field with a `searchIndex`; at query Haiku rewrites the question into base-form keywords; top-k chunks go to Haiku for a cited answer. Rejected: embeddings via OpenAI/Voyage (breaks all-Claude), catalog-in-prompt only (C; kept as a later fallback if recall is poor — becomes hybrid D).
- **Convex replaces Supabase entirely** (user, 2026-12-01): auth (Convex Auth), data, API routes. Rejected: Convex beside Supabase.
- **Execution strategy A** (JEV 0.97): lead lands a contract commit (deps, full schema, stub modules for every Convex file so `_generated` stays stable, Claude wrapper with budget guard + usage recording, `requireUserId`, provider wiring), then parallel delegates in the same worktree own distinct files; Supabase/Gemini removal last. Rejected: big-bang single implementer; strangler via Next API facades (keeps two layers); per-delegate worktrees (codegen merge churn).
- **Sign-up allowlist** `AUTH_ALLOWED_EMAILS` instead of email verification: paid Claude actions must not be open to the internet, and verification needs an email vendor account. Rejected: open sign-up; Resend OTP (later, IDEAS).
- **Budget guard server-side:** every Claude call goes through `convex/lib/claude.ts`, which checks a per-month `spend` doc against `CLAUDE_MONTHLY_BUDGET_USD` (default 180) and records cost from `response.usage` (tiered price above 100K prompt tokens). Plus 10 calls/min/user. Rejected: relying on the Console spend limit alone (an exhausted grant can roll onto a paid balance).
- **Streaming via Convex rows**, not SSE: actions append text to a `generations` / `questions` row; pages subscribe with `useQuery`. Replaces the SSE route, in-memory cache and file-based rate limiter.
- **No continuation logic:** Haiku 5.5 allows 128K output; stream with `max_tokens` 64000. The Gemini continuation module is deleted.
- **User ids stored as strings** (`identity.subject` before `|`), so data tables don't couple to the auth component's users table.
- **Lockfile:** bun (`bun.lock`); `package-lock.json` removed.
- **Convex Auth v2 in SPA mode** (T002): session in localStorage via `ConvexAuthProvider`; `src/proxy.ts` deleted (all data access is client-side hooks, SSR adds nothing). Rejected: SSR mode (needs signin/refresh/signout route handlers + proxy).
- **Custom email+password method** built with `auth.bindMethod` over the package's password/username components (T002). `emailPassword` needs Resend + email links; `usernamePassword` has a 10-char minimum, drops the email and its public sign-up can't be gated by the allowlist. Risk: `bindMethod` is `@internal` — `@convex-dev/auth` stays pinned at 2.1.0; re-check on upgrade.
- **userId derivation** (`convex/lib/auth.ts`): real v2 token subject = session id → `getAuthUserId` via the auth component; a subject with `|` (test identities) uses the part before it. Safe because Convex verifies the JWT.
- **Production config** (2026-12-01): Convex prod `fine-koala-420` (EU West). `NEXT_PUBLIC_CONVEX_URL` committed in `.env.production` (public URL, not a secret) because the Vercel connector had no team access; a Vercel env var overrides it if set. Preview builds also point at prod Convex — accepted for now.
- **Imported specs** go to the single allowlisted email as `pending:<email>` owner and are claimed + indexed by `users.createUser` on sign-up. The original Supabase owner isn't on the allowlist. Supabase `prompt_suggestions` (10 rows) not imported — no feature uses it.
- **Domain** (2026-12-01): `rag.viet.fi` on Vercel project `rag-documentation` (viet.fi is on Vercel DNS; A records, Let's Encrypt wildcard cert).
- **UI identity: Process Notation (BPMN)** (2026-12-01, user picked IMPECCABLE'S PICK over the rolled Waybill direction). App drawn in the notation Frends users build in: dotted canvas, 1.5px task boxes, flow blue for actions/selection only, gateway diamonds for status, data object/store glyphs for documents/specs, FlowSteps token simulation as the signature. Geist + Geist Mono. Tokens as RGB CSS variables (light + dark), `@tailwindcss/typography` dropped for an own `.doc-prose`. Rejected: Waybill (rolled), Tabbed Manual, Ticket Wallet, category-standard dashboard.
- **Bilingual UI FI/EN** (user, 2026-12-01): small typed i18n (`src/i18n`), one namespace per surface, Finnish must define every English key (type-checked), browser-language default, choice in localStorage.
- **Citations as numbered links, not drawn connectors** (2026-12-01, finish review fix 2): Ask answers carry inline numbered markers that link to the numbered source rows; hover/focus highlights the row and the MessageFlow glyph marks each quote. A dashed line drawn from marker to row was rejected: it breaks when the answer reflows at narrow widths and is invisible to keyboard and screen-reader users, while the numbered links carry the same association accessibly.
- **Light flow blue #2A62D6, not the contract's #3A7BFF** (2026-12-01): #3A7BFF is 3.85:1 on white and fails AA for button/label text; #2A62D6 is 5.5:1 (and 4.95:1 on flow-soft). ok/err light tones were darkened the same way. Dark mode keeps #7FA4FF.
- **AI call log** (2026-12-01, JEV A 0.8): full request/response JSON per Claude call in Convex File Storage, linked from the usage row; readable only by the caller (prompts can contain private specs); team table stays metadata-only; 90-day retention (`AI_LOG_RETENTION_DAYS`) via daily cron. Rejected: logs in a table (1 MiB row limit), external observability tool (new vendor), team-wide visibility (leaks private specs).

## 2026-12-02 — Dependency graph phase 1: deterministic, one edge table, real-export keys

- **Decision:** build the knowledge graph deterministically from the Frends process export (no Claude, $0), stored as one `graphEdges` table: a star per document (process node → target) with `by_source`, `by_to`, `by_process` indexes. Nodes are derived from edges. Written in `documents.upsert` (same mutation, so a budget stop can't skip it), deleted in `remove`, backfilled with `internal.graph.rebuildAll`.
- **Why:** Phase 0 on the 18 production exports showed the research schema assumed fixture fields that don't exist: task types are GUIDs (`/ProcessTask/<guid>/vN`, no names), URLs are C# expressions, and there are no SQL tasks. What *is* reliable: `#env.Group.Var` refs (101), Start elements (Manual/Schedule/Http/HttpApi/ServiceBus), `CallActivity`/`GlobalErrorHandler` `selectedTypeId` = callee `uniqueIdentifier`, HTTP `input.Url`/`Method`, SFTP `connection.Address`. JEV route_task picked the single-table design.
- **Keys:** process identity is `process:<uniqueIdentifier>` — 3 processes are archived twice under different document names, so twins share a node and are shown as "also documented as", never as dependents. HTTP/SFTP targets are the env group of the first `#env` ref, a literal host, or "dynamic". Env groups are labelled *environment groups*, not systems (some are per-process config). `TestTask` elements are skipped. Env refs use the same regex as `extractEnvVariables` so the panel and the 2.4 table agree.
- **Rejected:** graphNodes + graphEdges with refCounts and endpoint-path parsing (research §3; paths can't be parsed reliably from C# expressions, and refCounts add failure modes for no gain at this size); computing the graph on every query (parses up to 330 KB exports × all docs per read); a graph DB (far below the size where it pays).
- **Deferred (IDEAS):** graph-aware Ask, Claude enrichment (env group → system name), OpenAPI spec join, visual node-link view, SQL tables.

## 2026-12-02 — Ask eval harness and baseline (T041)

- **Decision:** one Ask core (`convex/lib/answer.ts` `answerQuestion`) used by both Ask and the eval; gold set `v1` (62 cases: 30 paraphrased doc questions that never name the document, 15 questions naming a document, 11 relational questions with truth from `graphEdges`, 6 unanswerable) generated on the **dev deployment only** (`evals:generateSuite`), scored deterministically (`convex/lib/evalScore.ts`). Eval calls use usage kind `eval` (budget-capped, not per-minute limited) and never write `questions` rows.
- **Bug found by the first run:** ~7% of real Ask questions failed with a 400 because chunks with an empty summary were sent as an empty document `context`. Fixed (context omitted when empty) with a regression test.
- **Baseline (pipeline, 3 runs after the fix):** mean 0.875 / 0.877 / 0.930 (noise band ≈ ±0.03). doc 0.87–0.97, named 0.93–1.0, relational F1 0.75–0.85 (pass 0.45–0.64), unanswerable 0.83. ≈ $0.0011 and 5.5 s per question. Weakest: relational questions with many processes (an env group used by 9 processes gets 2–3 named) and one unanswerable question answered from loosely related chunks.
- **Rule for round 7:** a candidate ships only if its mean over 3 runs beats 0.89 (baseline mean) by more than the noise band, relational F1 improves, and unanswerable stays ≥ 0.83.

## 2026-12-02 — Ask mode winner: pipelinePlus (T044–T046)

| Mode (suite v1, 62 cases, 3 runs) | Mean | doc | named | relational F1 / pass | unanswerable | $/question | s/question |
|---|---|---|---|---|---|---|---|
| pipeline (baseline) | 0.875 / 0.877 / 0.930 | 0.87–0.97 | 0.93–1.0 | 0.75–0.85 / 0.45–0.64 | 0.83 | 0.0011 | 5.5 |
| **pipelinePlus** | **0.924 / 0.924 / 0.924** (0.94 after prompt tweak) | 0.90–0.97 | 1.0 | 0.84 / **1.0** | 0.67–1.0 | 0.0012 | 5.6 |
| agent (tool loop) | 0.926 / 0.899 / 0.893 | 0.87–0.93 | 1.0 | 0.85–0.88 / 1.0 | 0.67–0.83 | 0.0011 | 7.2 |

- **Decision:** `pipelinePlus` is the default Ask mode (`ASK_MODE` env overrides: `pipeline`, `pipelinePlus`, `agent`). It beats the baseline mean beyond the ±0.03 noise band, fixes relational questions (pass 0.45–0.64 → 1.0) and named-document questions, at the same cost and latency.
- **Rejected as default:** `agent` — equal quality on average but less stable run to run and 30% slower; kept selectable for future tuning (it needs no keyword call and reads whole documents, which may pay off as the archive grows).
- **What pipelinePlus does:** a question naming a document reads that document's first sections before full-text hits; a "Connections graph" source with exact dependency facts (env groups with their users and variables, subprocess callers, host users, a named process's connections) is added when the question points at them — no extra Claude call.
- **Map fixes found in the browser (T043 integration):** dagre needs `setDefaultEdgeLabel` and a separate size object per node (shared objects put every node of a kind on one spot); the archive map leaves out env groups used by one integration and opens at a readable zoom instead of fitting a 3,000px column.

## 2026-12-02 — Round 8: graph-aware Generate examples, data direction (T047, T048)

- **Generate examples:** ranked by 0.5 × full-text rank + 0.5 × weighted Jaccard of shared graph targets (env groups, subprocesses, hosts; trigger kind at half weight); documents of the same process ("twins") are never examples. Dev comparison over the 18 archived exports: twin picks 17% → 0%; where picks changed otherwise, shared-system similarity rose (e.g. 0.37 → 0.47) and never fell. Rejected: graph-only ranking (loses wording similarity), keeping twins (an "example" that is the same process just copies itself).
- **Data direction:** deterministic from HTTP methods (GET reads; POST/PUT/PATCH/DELETE write; token/auth calls ignored) and SFTP step names (download/upload). Shown in the panel, as arrow direction on maps, and as "reads from / writes to" lines in Ask graph facts. Ask eval after the change: 0.926 (within noise of 0.924–0.94). Rejected: Claude-inferred direction (not needed: the exports say it).

## 2026-12-02 — Round 9: API endpoints ↔ processes (`feat/api-processes`)

- **Strategy (JEV route_task, A 0.94):**
  - Route matches between spec endpoints and archived processes are computed on read from `graphEdges` EXPOSES. Only manual, imported and generated links are stored (`apiLinks`).
  - Rejected:
    - (B) a pure skeleton with no Claude: the step names are the useful part of a draft;
    - (C) Claude writes the full export including Task elements: task ids are tenant-specific GUIDs, and the result would be unverifiable;
    - (D) storing all links and recomputing on save: it goes stale, and has more triggers to keep right.
- **Normalise at compare time; stored `ep:` keys are unchanged.** Changing the keys would force a graph rebuild and would change the Ask facts.
- **Drafts never enter the archive** (`processDrafts` table). The archive feeds Ask and the Generate examples, and a draft would be cited as if it were a real integration. A draft reaches the archive only when the user saves its documentation.
- **Bulk import** (user ask: a Frends multi-process export file):
  - The PascalCase bundle is converted to the single-export shape the app already stores, so graph, matching and prompt code stay unchanged.
  - The element `Type` numbers were mapped from the BPMN tags in a real export (0 Start … 19 TestTask); unknown numbers fall back to the BPMN tag.
  - Existing names are skipped unless "replace" is ticked, so a bulk run can't silently overwrite hand-edited documents.
  - Bulk runs use usage kind `import`: budget-capped, but outside the 10 calls per minute limit, the same as indexing.
- **Drafts download in the bundle format too.** It is the format Frends exports multiple processes in, so it is the best guess for import. It is unverified until the user tries it (T060).
- **Prod evidence:** 0 of 16 spec endpoints matched an existing process route. The user's bundle has 4 HTTP API processes under the base path of the "credit" spec, so bulk import is what makes route matching pay off.
- **Live check addition (T059):** Frends wraps even a single-process export in the multi-process file (seen in the user's own one-process export). The Generate page therefore converts a pasted export with one process to the single-export shape in place, and refuses an export with several (pointing to Import processes). Without this, "Import process" on an endpoint would fail on a real Frends file.
- **Imported document names are the Frends process names as exported.** For API processes these are route-like ("/api/v1/… GET"), because Frends names API processes after their route. They are not renamed, so re-importing finds the same document (skip or replace).

## 2026-12-02 — Round 10: describe a draft process (`feat/draft-instructions`)

- **Input: one free-text box plus pickers** (JEV route_task: A, 1.0). The pickers insert exact `#env.Group.Var` and subprocess references from the archive into the text. Claude turns the description into a typed plan, and code validates it before building anything.
  - Rejected (B), a structured form only: the user asked to *explain* in their own words, and the form would need many rows.
  - Rejected (C), placeholders only: the archive already holds this tenant's real HTTP task and subprocess elements, so copying them gives drafts Frends can actually run.
- **Copied HTTP templates are cleared.** URL, message, headers, username, password, token and certificate are emptied, and authentication is set to None. A template comes from another integration, and none of its endpoints or secrets may leak into a new draft.
- **Unknown environment variables are kept and marked "new";** unknown subprocesses are turned into plain steps. A new endpoint often needs a new environment variable, but a CallActivity needs a real subprocess GUID.
- **Template clearing is strict (lead, after the JEV review):**
  - **HTTP tasks:** every string at any depth is blanked, except `mode` fields, `select` values (enum choices) and bare number or true/false strings (settings such as timeouts).
  - **Subprocess call arguments:** fully blanked, numbers included, because they are data passed in.
  - **Why:** the brief's per-key rules could have let a secret through in an entry that is not `{mode, value}`.
- **Environment refs on subprocess steps stay in the description only.** A CallActivity's parameters must match the subprocess's own inputs, so no extra parameter is added. Mapping steps carry their refs in the expression too, because the graph and the documentation's 2.4 table read parameters only.

## 2026-12-02 — Round 11: English documentation (`feat/english-docs`)

- **A language parameter and a parallel English prompt** (JEV: A, 0.99). The Finnish prompt and output stay byte-identical, so the golden tests stand.
  - Rejected (B), "write in English" added to the Finnish prompt: it fights the prompt's many Finnish-only rules, and the generated 2.4 table would still be Finnish.
  - Rejected (C), generate Finnish then translate: two calls cost double, and translation drifts.
- **No language field on documents:** Evaluate detects the language from the headings. The archive mixes languages from now on, and RAG keywords are already Finnish + English.

## 2026-12-02 — Round 12: draft BPMN diagram (feat/draft-diagram)

- **Renderer = bpmn-js `Viewer` 18.31.1** (bpmn.io, the library Frends' process editor is built on), exact pin, loaded with a dynamic import only when a diagram opens. JEV route_task picked it at 0.87. Rejected: an own SVG renderer from the BPMN DI (0.10; only the element types we write, and a second notation to maintain); drawing from the structured steps with FlowSteps (0.03; not driven by the XML Frends imports).
- **Plain Viewer, not NavigatedViewer:** wheel zoom would capture page scroll in a long list. The diagram is drawn 1:1 from its own bounds and scrolls sideways; fit-to-width would make 8 steps unreadable.
- **Licence:** MIT plus the bpmn.io clause: the watermark must stay fully visible and not overlapped. We don't touch it; bpmn-js's container is made `position: static` so the mark anchors to the non-scrolling frame's bottom-right corner, in a 28px strip kept free under the diagram.
- **Theme:** renderer colours are `rgb(var(--token))` strings. tiny-svg writes fill/stroke as inline style, so CSS variables resolve and the theme toggle needs no re-render.
- **Wording:** shown as "the draft's own BPMN, as the download gives it to Frends", never as the Frends editor view (Frends adds its own task icons, and importing a draft into Frends, T060, is still unverified).
- **Install:** the repo's lockfile is `bun.lock`. `npm install` in a worktree deletes the node_modules symlink and fails on the vitest/@types/node peer conflict. Use `bun install --lockfile-only` in the worktree and `bun add --no-save` in the main checkout.

## 2026-12-02 — Round 13: Frends-compatible draft exports (feat/frends-export)

- **Root cause first, by field diff** against two genuine exports (5 processes). Generated bundles had their dependency fields written empty, six build fields null, task templates from another Frends environment, blanked toggles and selects, and `shouldNotLogParameters: false`. Details are in `viet/archive/SPEC-frends-export.md`.
- **Profile-driven exporter** (JEV route_task 0.97). Import keeps `LinkedTasks` and the build fields, and `buildBundle` derives every dependency field from the elements. Drafts use templates only from the target environment. Rejected:
  - hard-coding the target build values in `buildBundle` (0.03);
  - cloning a genuine process as a skeleton (the user forbade it).
- **Target environment** = the most common complete build values (FrendsVersion, ProcessExecutionVersion, TargetFramework) among the processes serving the API's base path, else among the HTTP callers. Same environment = same FrendsVersion and TargetFramework; single-file exports have no ProcessExecutionVersion. With no target there are no templates: HTTP steps stay noted placeholders and the build values stay null (reported).
- **Never invent:**
  - A dependency without known metadata gets no `LinkedTasks` or `LinkedSubProcess` entry, and the validator reports it.
  - A task template without a package is kept, with a step note (advisor: don't silently swap a task for a placeholder).
  - `ManualTriggersJson` is no longer defaulted to "[]".
- **Derived build fields** (`PackageVersion` = Major.Minor.Version.0; `PackageId`/`AssemblyName` from the 10-character name prefix) are written only when the process has none, and `buildBundleDetailed` lists them as derived. The prefix rule rests on one observed prefix.
- **Validator calibrated on real data, without customer values in the repo.** The opt-in test reads `FRENDS_REFERENCE_EXPORT`. The committed shape fixture holds keys and types only, and the regression fixtures are invented.
- **No Frends-side validation:** no documented import-validation API was found. Confirmation stays the user's import (T060).
- **Secret clearing:** applies only to text-like modes. Toggle, select and integer options are settings and keep their values.
- **Order of the next rounds:** client spaces (round 14) before the standalone process and mapping code (round 15). Spaces change every query those features would add, and they remove the cross-environment mixing at its source.
- **T083 — refreshing an export must not rewrite documentation.** Replace re-ran generation and overwrote edited documents and their rank, so it was the wrong remedy for "the archive lacks environment metadata". The import now offers Update the file only (the default for archived names), Replace or Skip per process. An update patches `documents.bpmn` and rewrites the graph edges; chunks don't depend on the export, so no reindex is needed.

## 2026-12-02 — T084: dependency links from the archive (feat/draft-links)

- **User:** "use the same linked tasks and subprocesses which have been used in the imported processes". Links now resolve from any archived export that lists the task GUID or subprocess GUID. Task and subprocess GUIDs belong to one Frends tenant, so this cannot mix environments.
- **`ManualTriggersJson` from the subprocess's own export:** `JSON.stringify(manualTrigger)` is byte-equal to the genuine `LinkedSubProcess` value (checked on both real exports). Without either source, the entry is still left out and reported.
- **The round-13 "no target → no templates" rule was too strict.** It dropped subprocess parameters for every user whose archive predates round 13. The environment is now the processes connected to the API through subprocess GUIDs; a partial target (version and framework without execution version) is allowed and the gap is reported; templates come from that pool. Fallback: the most common complete environment among HTTP callers.
- **Downloads and checks re-resolve** through `processDrafts.exportsForSpec`, so a stored draft improves when the archive does. Rejected: rewriting stored drafts with a migration (it would hide when and from what a link was resolved).

## 2026-12-02 — Round 15: port from an archived process + mapping code (feat/port-process)

- **Clone & adapt** (JEV 0.9). The base export is copied whole, with a new identity and the trigger retargeted, and Claude proposes bounded edits only: expression, HTTP url/method/message, response status/content, subprocess arguments, names. Rejected: a linear re-plan that mirrors the base (it loses branches and error paths); a hybrid (more surface, same result for ports).
- **Edits are validated per element type and per parameter mode.** A rejected edit is listed, never applied. The per-mode check on parameters (T086) is stricter than briefed and kept: it stops a "yes" in a toggle from breaking the export.
- **The user's prompt drove the suggestion matcher.** It tolerates one trailing typo ("loand" → "loans") and ranks exact matches plus a method word ("get") first.
- **Mapping code:** Claude writes C#, which gets a lexical check only (brackets, literals, comments, Frends references); an invalid code falls back to the placeholder. A mapping step with usable code stays a mapping even without field pairs.
- **Diagram:** activities under 60px (Frends' icon layout) get their label below the shape, so real processes stay readable.

## 2026-12-02 — T091: Frends import "Sequence contains no matching element"

- **User evidence:** Frends' import preview passed (no missing tasks, subprocesses or env vars, no conflict), but the import failed while parsing the file. A diff of the ported download against its genuine base showed three differences:
  1. the trigger's `openApiDocument` was YAML, where all 5 genuine ones are JSON (one operation plus all components);
  2. `LinkedTasks` and `LinkedSubProcess` lacked entries Frends looks up with `.First()`;
  3. `ProcessExecutionVersion` was null.
- **Fixed in code:** (1), with a validator rule and a download-time rebuild for older drafts.
- **(2) and (3) are data:** the prod archive was imported before round 13 and needs the user's "Update the file only" refresh. The validator already reported them on the draft row.
- **Lesson:** the validator compared the shape of `openApiDocument` (a string), not its content format. Any field holding embedded documents now needs a content rule calibrated on genuine files.

## 2026-12-03 — T093: prompts after the first successful Frends import
- **Why the import worked:** the ported draft was a full copy of a genuine export. Its tasks, subprocess links, versions, env vars and Frends's own BPMN were all original. The only generated parts were the retargeted trigger (route plus JSON openApiDocument, T091) and a single AI rename.
- **What the success hid:**
  - **Dangling references.** That rename left 7 `#result[old name]` references dangling. Import still passed; presumably Frends resolves references only when the process is saved or activated (inferred, not observed).
  - **Unmet request.** The user's "custom mapping" was never made. "Fewer edits are better" made Haiku edit almost nothing.
  - **False reason.** The edit's reason claimed the call now fetched other data.
- **Decision:**
  - **References are fixed in code, not only in the prompt.** A rename rewrites `#result[old]` in every element's parameters, hidden branches included, in one pass with no chaining. A referenced element can't be renamed to empty, to a name with `]`, or to another element's name.
  - **The port prompt** turns every user request into an edit (a mapping request edits the success Return content). It adapts the old operation's inputs and endpoint when known, and otherwise keeps the call and says so in the description. Reasons must describe the value they set.
  - **The draft prompt** prefers archive subprocesses to new http steps.
- **Rejected:**
  - **Forbidding renames:** the names would mislead in Frends.
  - **A prompt rule alone for references:** Haiku at low effort doesn't reliably follow it.
  - **Raising the port effort to medium:** the sharper prompt was enough in the live run, at the same cost.

## 2026-12-03 — Round 16: Ask as a chat, calmer pages
- **The user's diagnosis decided the scope:**
  - **Picked:** "too much at once" and "too many boxes".
  - **Not picked:** the diagram decoration.
  - So the Process Notation world stays, and this is a distill pass, not a redesign. A replacement world (impeccable concept roll) was rejected as unasked scope.
- **Chats:**
  - A new `chats` table plus an optional `questions.chatId`; each turn is a `questions` row.
  - Rejected:
    - one doc holding a turns array (streaming patches a nested array, and the doc grows without bound);
    - a `parentId` chain (listing a conversation becomes a walk).
  - Legacy questions show as one-turn chats. A follow-up attaches them to a new chat, so no prod migration is needed.
- **Follow-up memory:**
  - Retrieval reads the question plus the last 2 earlier questions.
  - The answer call gets the last 6 finished turns, with markers stripped and each cut at 1,500 characters, plus a system note: earlier turns only resolve references, and facts come from the documents.
  - The eval passes no history, so its requests are byte-identical and the scores stay comparable.
  - Rejected: a separate Claude "rewrite as a standalone question" call. It adds latency and cost to every follow-up, and the keyword call already reads the combined text.
- **No flag:** the user asked for the change directly. Rollback: revert the squash commit; the data is additive.
- **Ask is the start page;** nav order: Ask, Documents, APIs, Connections, Generate, Evaluate, Usage.
- **Page rule:**
  - A TaskBox frames only the input or document being worked on.
  - Lists, logs, sources and explanations sit on the canvas (`Section`, `rowListClass`).
  - Secondary detail sits behind a `Disclosure` (native `<details>`).

## 2026-12-03 — Round 17: client spaces (`feat/spaces`, `viet/SPEC-spaces.md`)

- **Rollout: one deploy with three space states, not expand/contract** (overrides JEV route_task's pick, 0.61 for two deploys around a backfill). `spaceId` stays optional for good. Before the Default space exists ("none"), every row is untagged, and readers query `eq("spaceId", undefined)` on the same space indexes, so the app is exactly today's app. Then `spaces:backfill` creates Default (not ready), tags rows in batches of 100, and flips it to ready. Why: one release, and prod stays unchanged until the user approves the prod backfill (a bulk data change). Rejected:
  - two deploys around a backfill: the frontend auto-deploys from main, which makes a Convex-first ordering fragile, and it needs a later make-required step;
  - "Default = undefined forever": moves into Default and the search filter get awkward;
  - readers that merge tagged and untagged rows: double queries everywhere.
- **The migrating window** (advisor): the backfill refuses to start while answers, generations, imports, eval runs or indexing are in flight. Public writes refuse with "try again in a minute"; reads may briefly miss tagged rows, which takes seconds at our data size. After ready, a write helper (`spaceOfParent`) throws on an untagged parent, so no row can become invisible. The backfill stays re-runnable; "0 untagged" (`spaces:backfillStatus`) is a delivery check.
- **Internal functions take `spaceId: spaceArg` (required, null = unscoped)**, not an optional arg. A forgotten optional arg would search every space in the ready state.
- **Internal writers copy the space from the parent row at write time:** a chunk or edge from its document, a link or draft from its spec, a turn from its chat, an import item's document from its job. They never use the user's current setting, so a space switch mid-run can't redirect a run.
- **Chats:** a turn takes its chat's space. Asking into another space's chat is refused, and a `?c=` link to it offers "Open in <space>".
- **Usage stays global** (one budget). `usage.spaceId` is optional and kept for later reporting.
- **Pre-existing flake fixed:** `lib/agent.test.ts` failed when run alone. Background indexing of the upserted document could replace the hand-made chunk and take the fake Claude's first slot. The test now lets indexing settle first.

## 2026-12-03 — Round 18: drafts without an endpoint (`feat/standalone-drafts`, `viet/SPEC-standalone-drafts.md`)

- **The trigger is copied from the space's archive** (JEV route_task 0.98). The Start element comes from the newest archived process with that trigger type (found through its `TRIGGERED_BY trigger:<kind>` graph edge), and only the schedule fields are set on it. A built-in shape taken from genuine exports is used only when the space has none. Rejected:
  - fixed built-in triggers for every draft: they drift from the client's Frends;
  - the copy path only: there would be no from-scratch drafts;
  - a new nav page for drafts: the nav already has seven entries, and drafts already live on APIs.
- **Genuine facts used** (dev archive, 34 processes):
  - every trigger kind uses a plain BPMN start event with no event definition;
  - manual and schedule processes end in `Return` with an `expression`, never `HttpResult`;
  - ScheduleTrigger elements carry `shouldDispose: null`;
  - manual parameters live in the top-level `manualTrigger` list.
  - The repo had no fixture with these, so the shapes were read from the archive, locally.
- **Schedule is deliberately simple:** every day at HH:MM, or every N hours or minutes. Season dates, weekdays and months stay as the template has them. Rejected: a full schedule editor (non-goal; it can be edited in Frends).
- **`DraftInput` keeps its endpoint fields**, and an optional `trigger` marks a draft without an endpoint (callers pass `NO_ENDPOINT`). Rejected: a union refactor of `DraftInput` across every caller for this round.
- **Drafts without an endpoint belong to the space:** a space holding one isn't empty. They don't move with documents or specs (Move to space covers documents and APIs only, for now).

## 2026-12-03 — Round 19: spaces polish
- **Server refusals carry a code** (`convex/lib/userError.ts`: `{code, message, params}`); the client translates known codes through the `serverErrors` namespace and shows `message` otherwise. A test keeps each English entry equal to the server text. Rejected: a client regex table over English sentences (breaks on any wording change); result objects instead of throws (changes every caller).
- **Usage records the space the work belongs to**, passed explicitly at every `callClaude` site (`spaceId` is required, so the typecheck finds new sites). Rejected: the user's current space at record time (wrong when a run finishes after a switch). Exception: Evaluate has no stored row and uses the current space, which is the space its page shows.
- **Old usage rows are not backfilled**; they show as "Before spaces".
- **A missing document waits for the space list** before showing not-found, so "Open in" doesn't flash after a not-found screen.

## 2026-12-03 — Round 20: cut database I/O
- **Two slices** (JEV route_task): code-only fixes ship directly; the `documentSummaries` mirror ships dark and readers switch only after its backfill (`migrations` row). Rejected: splitting heavy fields out of `documents` with a full prod migration (bigger rewrite, risky); waiting for the monthly reset (the waste repeats every month).
- **Stay on Convex.** The data is ~1 MB; the problem is I/O, not storage. Rejected: moving to a free Postgres (Aiven) — a backend rewrite (functions, search, scheduler, live queries, auth). If ownership matters, self-hosting the open-source Convex backend keeps the code.
- **Streaming flush 1.5 s**, and bulk-import runs don't stream. Rejected: no streaming at all (Generate and Ask feel dead without it).
- **Draft exports are fetched, not subscribed**, keyed on the drafts. Accepted trade-off: a change to the archive while the APIs page is open shows in the exports on the next drafts change or page load.
- **An unchanged save writes nothing**: no re-index, no edge rewrite, no new `updatedAt` (the list order stays put). `bpmn` stays in the comparison because edges come from it.
- **Import exports live in `importPayloads`**, deleted when the item finishes; items from before round 20 keep theirs on the row (finished jobs, not migrated).
- **Summaries are synced in the same mutation as each documents write** (9 sites, each covered by a test that fails without it). Rejected: convex-helpers triggers (a new dependency for one table). The backfill re-runs safely and repairs drift, e.g. after `convex import`.

## 2026-12-03 — Round 21: portfolio polish (`viet/SPEC-portfolio.md`)

- **The ask:** make the app ready to show as a portfolio piece, doing every suggestion. No earlier list existed (searched `viet/`, the transcript and other threads), so the lead audited the repo as a reviewer would and wrote the list itself.
- **Strategy A** (JEV route_task 0.96): polish in place. Make the tree safe, then the user publishes a clean single-commit copy when they decide. Rejected:
  - B: a hosted demo on a second Convex project (cost, the account is over the Free I/O limits, more surface).
  - C: filter-repo history and flip this repo public (destructive, and it relies on scrubbing being complete).
  - D: README only (no proof).
- **No reviewer login on prod.** Spaces don't isolate users, and prod and dev hold customer documents (dev has copies of 22 prod documents). Screenshots come from a local anonymous Convex deployment seeded with the fictional `demo/` archive.
- **What counts as customer data:**
  - Integration ids, process names and the customer's env-group name are replaced by invented ones (INT1xx in tests, INT9xx in the demo).
  - Vendor product names alone (SAP, Dynamics 365, Anaplan in a list of examples) are generic and stay.
  - Older commits still carry the real ids. That is why publishing means a fresh repo, not flipping this one.
- **Root cleanup:**
  - Removed the SwaggerEditor plan (it was loaded as `CLAUDE.md`), `API_VIEWER_DOCS.md`, `PWA_SETUP.md`, both prompt drafts, and unused default SVGs plus an unrelated logo.
  - Moved the 2025 Supabase/Gemini plans to `viet/archive/`.
  - `CLAUDE.md` now imports a real `AGENTS.md`.
  - Package renamed `frends-docs`.
- **Lint:** `_`-prefixed values are allowed unused (`varsIgnorePattern: "^_"`, `ignoreRestSiblings`). This is the common convention for dropping a field by rest destructuring.
- **Left to the user:**
  - going public (T144);
  - a LICENSE (ownership is theirs to state);
  - whether `docs/template.md` (the team's document template) may be shown;
  - how to present AI-assisted authorship (`viet/` stays as process evidence).

## 2026-12-03 — Round 22: answers in the question's language (`viet/archive/SPEC-answer-language.md`)

- **Measured locally.** The eval ran on a local anonymous Convex deployment seeded with `demo/`. Dev is over the Free I/O limit, and the private suite stays private. The suite generator writes its questions from whatever archive it runs on, so `generateSuite` on the demo archive gave 36 cases (20–21 Finnish, 14–15 English). A hand-written "lang-en" suite of 10 English error-handling questions stressed the quoting case.
- **New eval measure:**
  - `languageShare` per case: the share of answer sentences in the question's language, by `lib/language.ts` word evidence, ignoring code, env references and archive names.
  - The summary adds `languageShare` and `byLanguage`.
  - "Passes" means 90% or more of sentences in the right language.
- **Results:**

  | Suite | Variant | English share | Finnish share | Mean score |
  |---|---|---|---|---|
  | Demo | Baseline, 2 runs | 0.91 / 0.82 (pass 0.86 / 0.53) | 0.96 / 0.98 | 0.977 / 0.972 |
  | Demo | **B**, 4 runs | 0.99–1.0 | 0.99–1.0 | 0.969–0.972 (one run 0.945 from the scorer gap below) |
  | Hard English | Off, 2 runs | 0.84 / 0.92 | — | — |
  | Hard English | B, 4 runs | 0.98 / 0.99 / 1.0 / 0.91 (mean 0.97) | — | — |
  | Hard English | C, 4 runs | 1.0 / 0.91 / 1.0 / 1.0 (mean 0.98) | — | — |

  The B → C difference is within noise.
- **Decision: B.** The detected language is named in a text block after the question, in Finnish or English, for both pipeline and agent. Rejected:
  - **A or C (the rule in the system prompt):** no measurable gain over B, and it changes the prompt every question sees.
  - **A translation call:** cost and latency.
  - **Citations off for cross-language questions:** loses exact citations.
  - **Dropping echoed blocks (round 21):** broke half-sentences.
- **Scorer fix:** English refusals phrased "None of the documents describe…" now count as not-found. B produced them, and they are correct answers.
- **Residual:** a quote-heavy English question can still carry a Finnish sentence now and then (hard-suite pass rate 0.9). The README hero screenshot is unaffected.
- **Cost and latency:** about +8% cost ($0.032 → $0.035 per 36 cases) and about +0.5 s per answer. English answers translate instead of quoting.

## 2026-12-03 — Round 23: runs that stop halfway
- **Index staleness:** a per-run counter `indexRun` on documents/specs, passed to the indexing action. Rejected: `updatedAt` (rank-only saves change it without reindexing), a content hash (rereads the heavy document body on every write).
- **Stuck runs:** each starting mutation schedules a one-row `expireIfStuck` check at 15 min (Convex caps actions at 10). Rejected: a cron sweeper over new status indexes, which would spend database I/O every few minutes on the Free plan where I/O is what ran out. JEV route_task picked the same option with confidence 1.0.
- **Not in scope:** automatic retry (a deterministic failure would loop), a one-off sweep of rows already stuck in prod (a prod data change), pausing imports when the budget runs out.
