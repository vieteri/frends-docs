# SPEC — client spaces (round 17, L)

## Frame
- **User & job:** an integration consultant who documents and drafts Frends processes for several clients in one app.
- **Problem (evidence, 2026-12-02):** the user asked "add spaces so clients' integrations [don't] mix up". Today every signed-in user shares one archive, graph and search. Round 13 showed the cost: draft templates were copied from another client's Frends environment (5.7.4 vs 5.4.3), and Ask, Connections and the draft archive lists mix clients.
- **Outcome:** each client's material lives in its own space: archive documents, API specs, drafts, imports, generations, questions, knowledge graph, system names and evaluations. Every list, search, answer, map and template reads only the current space.
- **Success signal:** with two spaces, nothing from space B appears anywhere while A is current (the leak test passes). The user splits the existing mixed archive with Move to space.
- **Non-goals:**
  - per-space permissions or membership (every signed-in user sees every space);
  - per-space budgets;
  - separate deployments.

## Answers (lead's calls; JEV route_task 0.98 for the strategy)
1. **Current space is server-side:** `userSettings.currentSpaceId` per user.
   - Public functions resolve it once with `requireSpace(ctx)` (`convex/lib/space.ts`).
   - Scheduled and internal functions take `spaceId` from their arguments or job row, never from the setting, so a switch mid-job cannot write into another space.
2. **Default space and states** (revised 2026-12-03, `convex/lib/space.ts`):
   - **none:** no Default yet. Every row has `spaceId` undefined and readers match `spaceId === undefined`, so the app is exactly today's app. The space switcher is hidden.
   - **migrating:** `spaces:backfill` created Default (ready: false) and tags rows in batches of 100. Public writes are refused ("try again in a minute"); reads may briefly miss tagged rows (seconds, at this data size). The backfill refuses to start while answers, generations, imports, eval runs or indexing are in flight.
   - **ready:** every row has a space; readers match the current space, writers set it. Internal writers copy the space from the parent row at write time (`spaceOfParent`), which throws if a parent is untagged after ready. The backfill stays re-runnable to tag strays; "0 untagged" is a delivery check (`spaces:backfillStatus`).
3. **One deploy, then the backfill.** The code ships in one release; prod stays in "none" (unchanged) until the user approves the prod backfill. `spaceId` stays optional for good (undefined is the "none" state), so there is no make-required cleanup.
4. **Tables with `spaceId`:**
   - documents, specs, chunks, questions, chats, generations, importJobs, graphEdges, graphSystems, evalCases, evalRuns;
   - apiLinks and processDrafts too (they inherit it from the spec, but store it for direct queries).
   - Not: users, spend, importItems (via job). `usage` gets an optional `spaceId` for later reporting only.
   - **Chats:** a turn takes its chat's space, never the current setting. Asking into a chat from another space is refused; a `?c=` link to such a chat offers "Open in <space>" like S6.
5. **Names:** a document name is unique per space (`by_space_name`). URLs stay name-based (`/documents/<name>`) and resolve in the current space. If the name isn't there but exists in another space, the page offers "Open in <space>", which switches the space.
6. **Specs stay private to their owner,** now within a space: `by_space_user`.
7. **Search:** the `chunks` search index gains `spaceId` as a filter field. Both passes (shared and mine) filter on it.
8. **Move to space** (documents and specs) is batched through the scheduler. A document carries its chunks and graph edges. A spec carries its chunks, apiLinks and processDrafts.
   - On a name collision in the target space, the move stops for that item and reports it; nothing is overwritten.
   - Graph edges that pointed across spaces simply stop resolving in either space; the leak test asserts that.
9. **Spaces management:**
   - create, rename;
   - delete only when empty;
   - the switcher lives in the header, also in the mobile menu.
10. **Usage:** stays global (budget). Usage rows get an optional `spaceId` for reporting later; not shown this round.

## Scenarios
- **S1:** given existing data, after the deploy and the backfill, then every row has the Default space and every page shows what it showed before.
- **S2:** given spaces A and B, each with documents, specs, drafts, graph edges, chats and questions, when A is current, then no list, search, Ask answer, Connections map, draft template or inventory, apiLinks result, eval, chat list, chat history or retrieval text shows anything from B. The test drives every scanning function from the discovery inventory.
- **S3:** given a switch to B, when the user opens Documents, APIs, Ask or Connections, then they show B's content, and a running generation or import started in A still saves into A; a follow-up in a chat from A answers from A.
- **S4:** given selected documents in A, when moved to B, then they disappear from A everywhere (search, graph, lists) and appear in B with their chunks and edges. A same-named document in B blocks that one move and is reported.
- **S5:** given a spec moved to B, then its chunks, links and drafts move with it.
- **S6:** given `/documents/<name>` for a document in another space, then the page offers to open it there instead of showing "not found".
- **S7:** create, rename and delete a space; deleting a non-empty space is refused with a reason.
- **S8:** before the backfill ("none") the app behaves exactly as before, and the eval scores on dev are unchanged; after the backfill, with only Default, it shows the same content.
