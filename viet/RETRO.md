# Retro

## 2026-12-01 — RAG on Convex + Claude (feat/rag-convex)

- **Review failures:** none rejected outright. Lead fixes after review: T003 overwrite reset rank (kept stored rank); T004 exposed that the per-user rate limit would throttle background indexing (indexing exempted); T007 passed `tsc -p convex` but failed the root typecheck (`exactOptionalPropertyTypes`); T010 failed index couldn't be retried without edits.
- **Found in live check, not in tests:** dark-mode markdown was unreadable — a global `.prose *{color:#000 !important}` rule (pre-existing) beat `dark:prose-invert`. Only the browser pass caught it.
- **Cost/time outliers:** T002 (Sonnet, unfamiliar Convex Auth v2) ran ~15 min and was the only task needing live sign-up runs; all Haiku tasks finished in 4–12 min. Whole live verification spent $0.01 of Claude.
- **Delegation misfits:** T013 (import script) was cheaper inline once `convex import` covered the loading — moved to main. T002's broad `pkill -f next-server` killed another session's dev server (port 3100).
- **Lead slip:** the lead also killed processes by name (`pkill -f "convex dev"`, a `pgrep` loop) before switching to port + command-path checks — same failure as T002. And the lead wrote a machine-global Convex dashboard marker (`~/.cache/convex/dashboard/config.json`) as a workaround; removed after verification by running the backend binary directly.
- **Live check found two untested paths:** the first live generation ran on an empty archive (no examples) — RAG-grounded generation was only proven on a second run with a renamed process.
- **Proposed rule change** (for `~/.agents/docs/templates.md`, delegation brief): "The check command must be the repo's full typecheck script (e.g. `bun run typecheck`), never a sub-project `tsc -p`, and process cleanup must kill only PIDs the delegate started (no `pkill -f` by name)."

## 2026-12-01 — UI: Process Notation + FI/EN (feat/ui-process-notation)

- **Review failures:** finish review returned `fix` twice. Round 1 (8 findings): primary action not on the flow, citations not linked to sources, page frames/lane treatment/list styles inconsistent across pages, glyphs used as decoration on Usage, stock Monaco theme, validation not on the field. Round 2: four partials + two regressions from the fixes (raw-markdown citation quotes, gateway diamond as lane icon). A third lead-verified fix (reading column + outline) closed the last regression.
- **Root cause of most findings:** the page delegates worked from a guide that named primitives but not the *cross-page* rules (one page frame, one lane pattern, one list pattern, glyph semantics). Each page was internally coherent and collectively inconsistent — exactly the user's complaint.
- **Found by the browser, not by checks:** FlowSteps' sr-only text escaped scroll containers (phone overflow, found by T026), hydration mismatch from an explicit `<head>`, AA failures on soft-tinted labels (found by T023), and a retrieval gap (doc names missing from searchText) exposed by the live citation check.
- **Delegation misfits:** shared dev server + HMR wiped delegates' in-flight state when the lead edited shared files (lost paid runs in T024). The dev server also hit the 30-min background limit mid-capture.
- **Proposed rule change** (for `~/.agents/docs/templates.md`, UI briefs): "Before fanning out page work, write the cross-page rules (page frame, container/lane pattern, list pattern, icon semantics, where actions go) into the shared guide — not just the component list — and have the lead build one reference page that exercises each rule."

## 2026-12-02 — Best RAG + graph, rounds 6–7 (eval harness, pipelinePlus/agent, system names, maps)

- **Review failures:** T042 first dispatch did nothing — the isolation worktree branched from `origin/main`, which lacked the unpushed T040 contract commit; re-dispatched after pushing. T043 passed its 14 data tests but the map crashed in the browser (dagre needs `setDefaultEdgeLabel`) and then laid every node of a kind on one spot (one shared size object mutated by dagre); fixed by the lead. The lead's own T045 test caught that agent-mode sources were never saved.
- **Found by measurement, not by tests:** the first eval run exposed a production bug (empty chunk summary → empty document `context` → 400 on ~7% of questions). The eval is now the gate for Ask changes.
- **Outliers:** T042 re-dispatch $1.74 (Sonnet) vs T043 $0.17 (Haiku) for similar size; the Sonnet reason (prompt design + UI wiring) held — its output needed no fixes, Haiku's needed three.
- **Delegation misfits:** none parallel-wise (T042/T043/T041 ran together); the stale-base loss cost one Sonnet orientation (~$0.55).
- **Proposed rule** (for `~/.agents/docs/templates.md`, delegation brief + lead checklist): "Push main before dispatching `isolation: worktree` delegates — their worktree branches from origin. For UI tasks built on a client-side layout or charting library, the brief's check must include a render smoke test of the layout function with realistic data (e.g. distinct node positions), because data tests can't see layout bugs."

## 2026-12-02 — Round 9: API endpoints ↔ processes (`feat/api-processes`)

- **Review failures:** none rejected. Lead fixes after review:
  - T052 drafts lowercased the base path, because the matcher's normal form was reused for building routes; added `specServerBasePath`.
  - T054's progress view would read every item's full export, so a big import could pass Convex's per-function read limit; added a 6 MB job cap.
  - T056 counted HEAD in one endpoint list and not the other, and the Finnish term didn't match the page.
- **Found live, not by tests:**
  - Real Frends exports always use the multi-process wrapper, even for one process. "Import process" through Generate would have failed on a real file, and only pasting the user's own export showed it. Fixed by converting on paste.
  - Also from the live run: the import panel touched the list below it, and the glyph sat alone above wrapped names.
- **Outliers:** T056 (Sonnet) $1.55 against $0.09–0.12 for each Haiku task. The Sonnet reason held: its four flows needed only two small lead fixes. Total live Claude spend for the check: about $0.08.
- **Delegation:**
  - Starting T056 against fixed stubs, before the backend landed, cut about 10 min of wall-clock with no rework.
  - T050 moved to the lead (small, on the critical path).
  - Misfit: the metrics hook writes TASKS.md inside each delegate worktree, and force-removing the first two worktrees lost the T051/T058 metrics rows. The rows were copied by hand from then on.
- **Proposed rule** (for `~/.agents/docs/worktrees.md`, cleanup routine): "Before removing a delegate's worktree, copy any lines it added to `viet/TASKS.md` (the metrics hook writes there) into the lead's TASKS.md; `wt-clean` should refuse a worktree whose only change is `viet/TASKS.md` until those lines are copied." And for import features in any repo: verify with a real file from the source system before calling the format handled; synthetic fixtures follow the spec writer's assumptions.

## 2026-12-02 — Round 10: describe a draft process (`feat/draft-instructions`)

- **Review failures:** none rejected. Lead fixes after review:
  - T064: env refs on mapping steps were not visible to the graph or the 2.4 table.
  - T065: the prompt still asked for "3–8 steps" next to "follow the description", which risked padded drafts.
  - T065: template clearing missed nested and non-`{mode, value}` entries. JEV's review flagged high residual risk, and the lead hardened the clearing to blank strings at any depth.
- **Found live, not by tests:** step descriptions came back in English for a Finnish description, because two prompt lines conflicted. The draft footer still said "placeholder steps".
- **Outliers:** all three delegates were Haiku at about $0.13 each. Live Claude spend about $0.03.
- **Delegation:** a clean three-way split by file; the only cross-task gap (T064 waits for T065's templates) was caught by both delegates' reports and closed by the lead's end-to-end test.
- **Proposed rule** (for `~/.agents/docs/templates.md`, delegation brief): "When a task copies data from one tenant record into a new artefact, the contract states the clearing as an allow-list (what may survive), not a deny-list of keys."

## 2026-12-02 — Round 11: English documentation (`feat/english-docs`)

- **Review failures:** none rejected.
  - **Lead slip:** the contract stub did not add the `language` parameter to `buildGenerationPrompt` / `postProcessDocument`. T071 therefore could not typecheck alone and had to wait for T070's merge.
  - **Lead fix after review:** T070's English cleanup reused the Finnish patterns unanchored. A Steps-table Notes cell mentioning "Environment variables" would have cut the table. T070 flagged this itself, and the lead anchored the patterns and added a regression test.
- **Outliers:** none; three Haiku tasks ran 5–11 min each. Live Claude spend about $0.06.
- **Proposed rule** (for `~/.agents/docs/templates.md`, contract step): "When the plan adds a parameter to a shared function, the contract task changes the function's signature (with a default) in the same commit as the stubs. Parallel callers must typecheck against the contract, not against a sibling task."

## 2026-12-02 — Round 13: Frends-compatible draft exports (`feat/frends-export`)

- **Review failures:** none rejected.
  - T077 (Sonnet) got 0 errors on both genuine files without changing a rule. It also added sensible extra checks, all kept.
  - T079 and T081 (Haiku) were clean.
  - Lead fixes after review: step notes for "no template" and "unknown package". The live run showed that an archive process imported in the single-file format has no package list, so a new draft still showed 1 problem without saying why.
- **Found by measurement, not tests:**
  - All three root causes came from diffing a generated file against the user's genuine export, not from our earlier tests. Those tests encoded our own assumptions, e.g. one asserted `ManualTriggersJson: "[]"` and another `shouldNotLogParameters: false`.
  - The advisor corrected my first diagnosis on three points: the miscount of template processes, the cause of the empty toggles, and analysing a dev draft instead of the user's prod draft.
- **Outliers:** T077 ran 19 min, longest this session; the calibration loop on real data is worth it. Live Claude spend about $0.07 (dev re-import of 4 processes plus 2 drafts).
- **Delegation:** the three delegates ran in parallel in one worktree on disjoint files; no conflicts. Discovery for round 14 ran during the wait.
- **Proposed rule** (for `~/.agents/docs/templates.md`, export/serialization features, promoting the round-9 note): "A writer for a third-party file format is not done until a validator calibrated on genuine files from that system passes on them with 0 errors and on our output. The calibration test reads the genuine files from an env var, and the repo keeps only a keys-and-types shape fixture."

## 2026-12-02 — Rounds 13b–15: import refresh, archive links, port from a process

- **Review failures:**
  - Round 13 shipped too strict a rule: no complete target meant no templates. On the user's prod archive, imported before round 13, that silently dropped subprocess parameters.
  - The user found it within minutes, together with a second gap: "copy from X" was impossible.
  - Lesson: simulate a change on the user's *real* archive before calling it done, not only on dev data I re-imported myself. In T084 the offline simulation on prod data caught what tests could not.
- **Outliers:** T086 (Sonnet) took 12 min and needed no lead fixes beyond a display fallback. T088 and T089 (Haiku) needed lead tweaks: matcher ranking and typo tolerance, and the "code alone keeps a mapping" rule. Live Claude spend for the checks was under $0.05.
- **Delegation:** 3 parallel delegates on disjoint files while the lead wrote the port action, with no conflicts.
- **Proposed rule** (for `~/.agents/docs/verification.md`): "When a change depends on stored data, verify it against a copy of production data (read-only, offline) before delivery. Dev data the lead prepared hides migrations the user hasn't run."

## 2026-12-03 — Round 16: Ask as a chat + calmer pages
- **Review failures:** none rejected. Lead fixes after review, each caught by a delegate's own report:
  - T097: the `Disclosure` primitive (lead-written) used an unnamed Tailwind group, so nested disclosures shared their chevron state. The group is now named.
  - T099: the rank input was moved into a collapsed panel, where an invalid value would silently block Generate. The rank is now clamped on change.
  - T097: the call-log kinds lacked import and draft labels (pre-existing).
  - The lead's own visual pass found a banned side bar on the selected Connections row.
- **Found live, not by tests:** T095 was verified only in a harness with fake data. The lead's live run then proved the real wiring: `?q=` → `?c=`, follow-ups, delete. Nothing broke, but the URL flow had never run before that.
- **Outliers:** T095 (Sonnet) took 27 min and 312k tokens, the round's cost centre, though it built and verified a harness. The five Haiku page tasks took 4.5–8 min each. Live Claude spend about $0.03 (2 chats, 5 turns).
- **Delegation:** five Haiku page tasks ran in parallel on disjoint files in one worktree with no conflicts. The lead wrote the backend and did T101 inline while they ran, because the 6-delegate cap was reached.
- **Proposed rule** (for `~/.agents/docs/templates.md`, delegation brief): "A UI task that wires real data (queries, mutations, URL state) must name the live check the lead will run. A harness with fake data proves layout and interaction, not wiring; the task row stays `review` until that live check passes."

## 2026-12-03 — Round 17: client spaces (`feat/spaces`)
- **Review failures:** none rejected. Lead fixes after review, most of them flagged by the delegates themselves:
  - T108 made the eval space args optional to keep old tests green. In the ready state an omitted arg would skip the search filter and read every space. The lead made them required again and updated the test calls.
  - T109 flagged that deleting a space could wipe children still being moved out of it. `spaces.remove` now refuses until they have drained.
  - Six inserts wrote `spaceId: undefined`, which the root `exactOptionalPropertyTypes` typecheck rejects but the brief's convex-only check missed. Fixed with `withSpace()`.
  - T106 and T107 couldn't keep "existing tests unchanged" because the contract made internal args required; the lead added `spaceId: null` to those calls.
- **Found by measurement, not tests:**
  - The first ready-state eval (0.894) overlapped with a live move and was meaningless; the clean rerun matched the none state (0.94).
  - Only the dev deployment proved that the search index's `spaceId` filter and the `eq(undefined)` index reads work on real Convex.
  - A pre-existing flake turned up: `lib/agent.test.ts` failed when run alone.
- **Outliers:** T107 ran 12 min with 84 tool calls (processDrafts has 8+ graph reads); the other Haiku tasks ran 5–11 min. The two evals and the live Ask cost about $0.17 in Claude.
- **Delegation:** six backend delegates on disjoint files in one worktree, then two UI tasks dispatched into the freed slots, with no file conflicts. Interfaces used across task boundaries (searchChunks, answerData, saveDocument, getManyByName) were fixed in the contract with `SPACE_TODO(Txxx)` markers, so every task typechecked against the contract.
- **Proposed rule** (for `~/.agents/docs/templates.md`, delegation brief check): "The brief's typecheck command is the repo's own full typecheck script (filtered to owned files), never a narrower `tsc -p` subset: strict root options such as `exactOptionalPropertyTypes` only show there."

## 2026-12-03 — Round 18: drafts without an endpoint (`feat/standalone-drafts`)
- **Review failures:** none rejected. Lead fixes after the live run:
  - A manual draft without HTTP or subprocess steps had no Frends version (3 null fields). The environment lookup now falls back to any archived process in the space (with a test, mutation-checked).
  - The end node was labelled "Response" on a non-HTTP process.
- **Found by measurement, not tests:**
  - The exporter doesn't know `SequentialForeach`, `While` or `GlobalErrorHandler`, so a copy of a process with loops fails the export check. This predates the round and affects endpoint ports too. Genuine multi-exports contain none of these types, so T121 is blocked on a genuine file.
  - The genuine trigger and end-element shapes were read from the dev archive, because the repo had no fixture with them.
- **Outliers:** T118 (Sonnet) took 11 min and wrote 69 tests. T117 and T119 (Haiku) took 6 and 11 min. Live Claude spend about $0.03.
- **Delegation:** three parallel delegates on disjoint files with no conflicts. A read-only Explore pass mapped the endpoint assumptions before the contract, which kept the lead's context small.
- **Proposed rule** (for `~/.agents/docs/verification.md`, export features): "Run the export check on every live-created artifact kind (each trigger, each create path), not just one. The second and third kinds found both defects this round."

## 2026-12-03 — Round 19: spaces polish (`feat/spaces-polish`)
- **Review failures:** none rejected. Lead fixes: three move tests compared blocked items exactly and needed the new `code`; T124 flagged a not-found flash while the space list loads, which the lead closed in the hook.
- **Found by measurement, not tests:** the Free plan's database I/O ran out mid-round. The audit traced most of it to rows that carry heavy fields (`bpmn`, `document`, generation `input`, import `processJson`) being re-read by list/summary subscriptions and by 400 ms streaming flushes — not to stored data size (prod holds ~1 MB).
- **Outliers:** none; three Haiku tasks ran 2–5 min each in parallel ($0.18 total). Live Claude spend about $0.002.
- **Delegation:** the required `spaceId` on `CallClaudeOptions` made the call-site task self-checking — the typecheck listed every site to fix.
- **Proposed rule** (for `~/.agents/docs/templates.md`, lead rules): "On a metered backend (Convex, Firebase, Supabase), a list or summary query that a page subscribes to never reads tables whose rows carry large fields; keep heavy fields in their own table from the start, and set a streaming flush interval of at least 1 s."

## 2026-12-03 — Round 20: cut database I/O (`feat/io-cut`)
- **Review failures:** none rejected. Lead fixes: the summaries test hard-coded the batch size (100) the lead lowered to 25; T133 hand-typed its function references because the generated API wasn't in its owned files — the lead ran codegen.
- **Flake watch:** two delegates each saw one unexplained failure in a shared tree while another delegate was editing; two full lead runs (1,431 tests) were clean.
- **Outliers:** T133/T134 (Sonnet) ran 8–10 min each; slice 1 Haiku tasks 7–8 min. Live Claude spend about $0.01.
- **Delegation:** five delegates across two slices on disjoint files; the lead fixed schema changes first so no two tasks shared `schema.ts`.
- **Proposed rule** (for `~/.agents/docs/templates.md`, delegation brief): "When a task adds a backend module whose generated bindings live in a file the delegate doesn't own (Convex `_generated/api.d.ts`, Prisma client, GraphQL codegen), the brief says to run the codegen command and lets the delegate commit the generated diff."

## 2026-12-03 — Round 21: portfolio polish (`feat/portfolio`)
- **Review failures:** none. T140 (Haiku) passed its check first time. The lead made its generator repo-relative and kept it.
- **Incident:** a secret went through argv into `npx`, which prints `npm notice run <argv>`, so the dev Anthropic key was printed into the session. The user was told at once and asked to rotate it. Fixed by `scripts/demo-setup.mjs` (it calls the binary directly and takes the value from the environment) and a memory note.
- **Wasted loop:** six live Ask runs trying to stop Finnish sentences in English answers (a prompt rule, then an echo-dropping post-processor). None converged, and the change was unmeasured against the eval, so it was reverted and logged as T145. A prompt or answer change goes through the eval first, not live re-rolls.
- **Lead-side catches:**
  - `git checkout <file>` to revert one edit also reverted the scrub in that file. The private grep caught it.
  - `git grep` skips untracked files, so the private-id gate runs after `git add`.
- **Proposed rule** (for `~/.agents/docs/verification.md`, "Stored data"): "Never pass a secret as a command argument. Use the environment or stdin, call the binary rather than a wrapper (`npx`, `bun x`) that may echo argv, and send the command's output to /dev/null."

## 2026-12-03 — Round 22: answers in the question's language (`feat/answer-language`)
- **What worked:** measuring first. Round 21 spent six live re-rolls without converging. This round made the symptom a number (`languageShare`), took a baseline, and compared candidates across repeated runs. B won clearly, and C was a tie that didn't earn its broader change.
- **Unblocking:** T145 was "blocked on dev I/O". The suite generator works on any archive, so the fictional demo archive on a local deployment removed the blocker. That's worth checking before marking an eval task blocked.
- **Lead slip:** after adding B, I ran only the new tests and not the Ask tests. The UI check then looked like the fix wasn't wired. The two failing Ask tests showed it was. Run the module's neighbours' tests before a live check.
- **Proposed rule** (for `~/.agents/docs/verification.md`): "A fix to model output (prompt, post-processing) ships only with a metric for the symptom, a baseline, and at least two runs per variant. Live re-rolls are for screenshots, not decisions."

## 2026-12-03 — Round 23: runs that stop halfway (`feat/stuck-runs`)
- **Review failures:** none rejected. T149 (Haiku) passed its own tests but broke 15 tests it didn't own. Their drains used `vi.runAllTimers`, which jumps the fake clock past the new 15-minute check while a run is still going. The lead switched those drains to 1 s steps. `advanceTimersToNextTimer` wasn't enough, because convex-test pumps the clock on every real tick while a function runs.
- **Found by review:** a run that finished after its watchdog would have shown "done" with the stuck note still on it. Finishes now clear the note (2 tests, mutation-checked).
- **Outliers:** T149 took 8.5 min and 64 tool calls, mostly on the out-of-scope failures it diagnosed correctly.
- **Delegation:** one delegate in parallel with the lead's indexing work, on disjoint files and fine. The brief should have listed every test file that drains with `runAllTimers` as an integration point.
- **Proposed rule** (for `~/.agents/docs/templates.md`, delegation brief): "When a task adds a delayed scheduled job (a timeout, watchdog or cron-like check), grep the tests for clock jumps (`runAllTimers`, large `advanceTimersByTime`) and name those files as integration points with an owner."
