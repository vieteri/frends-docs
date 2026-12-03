# SPEC — API endpoints ↔ Frends processes (round 9, `feat/api-processes`)

## Frame

- **User & job:** an integration developer keeps the OpenAPI specs of their Frends APIs on the APIs page. For each endpoint they want to know which Frends process implements it, bring that process in, start a process for an endpoint that has none, and get the Finnish technical documentation for it.
- **Problem (evidence):**
  - The APIs page shows specs only. Archived processes show their own HTTP routes on Connections, but nothing joins the two.
  - On prod, 0 of the 16 spec endpoints match a process route today, so the user has no way to record which process serves which endpoint.
  - New endpoints start from an empty Frends designer.
- **Outcome:**
  - Every endpoint shows its process, matched by route or linked by hand.
  - Endpoints without a process have three next steps: link an archived process, import a process (the documentation is generated on the way in), or generate a draft process to start from.
- **Success signal:** the coverage line "N of M endpoints have a process" rises on the user's specs; drafts generated and documents saved with an endpoint link (usage kind `draft`, `apiLinks` rows).
- **Non-goals:**
  - Full Frends process generation with real Task elements (task ids are tenant-specific). Drafts are a starting skeleton.
  - Pushing anything to Frends.
  - Creating specs from a process's embedded OpenAPI.
  - Showing endpoint links on the document pages.

## Answers (lead's calls; the user delegates judgement calls)

1. **Matching is computed when the page is read, not stored.** An endpoint `METHOD base+path` matches an archived process whose HTTP or HTTP API trigger exposes the same route. Matching rules:
   - case-insensitive, and parameter names ignored (`{id}` = `{itemId}`);
   - the base path comes from `servers[].url`: its path part, even when the URL is absolute; Swagger 2 uses `basePath`;
   - a route with method `ANY` matches every method;
   - a route ending in `{*x}` matches by prefix.

   Stored `ep:` keys are not changed.
2. **Manual links are stored** in `apiLinks` (per user, spec, method and path, pointing to a document name). A manual link wins over a route match. Links to deleted documents, and links for endpoints no longer in the spec, are dropped when the page is read.
3. **Import process** sends the user to the Generate page with the endpoint in the URL (`?specId=&method=&path=`). When the document is saved to the archive, the endpoint is linked to it (`origin: "imported"`).
4. **Generate process:**
   - Claude only proposes the process name, the description and up to 8 step names and descriptions (structured output, usage kind `draft`).
   - Code builds the Frends export: an HttpApiTrigger Start with the route, method, base path and the operation's OpenAPI (YAML); one placeholder Expression per step; a Return with HttpResult (first 2xx status, example body as text); and BPMN XML with a matching diagram.
   - The draft lives in its own `processDrafts` table, so it never reaches the shared archive, Ask or Generate examples. It can be downloaded as JSON.
5. **Generate documentation for a draft** opens the Generate page prefilled with the draft (`?draft=<id>` plus the endpoint). Saving to the archive is the user's explicit step, and it links the endpoint (`origin: "generated"`).
6. **Importability into Frends is unverified.** The output is labelled "draft". A user-only task checks a real import.
7. **Bulk import of a Frends multi-process export** (user ask, 2026-12-02, "export multiple processes at the same time … like this", with a real bundle file attached).
   - **Format:**
     - top-level `{ Version, Processes[], LinkedTasks{}, LinkedSubProcess{} }`;
     - each process has PascalCase fields: `Name`, `Description`, `UniqueIdentifier`, `Bpmn`, and `ElementParameters` as a JSON string;
     - elements have PascalCase keys with a numeric `Type`;
     - triggers are in `TriggersJson`.
   - **Conversion:** a pure converter turns each process into the single-export shape the app already uses (camelCase, string `type`).
     - The numeric types are mapped from the BPMN tag of each element: 0 Start, 1 Task, 2 Decision, 4 ConditionBranch, 5 Return, 6 Throw, 7 CallActivity, 8 SubProcess, 12 Expression, 13 SubProcessStartNode, 14 Catch, 19 TestTask.
     - Unknown types fall back to their BPMN tag.
     - Subprocess names from `LinkedSubProcess` are kept as `linkedSubprocesses`.
     - So graph extraction, matching and the Generate prompt work unchanged.
   - **Import flow:** on the APIs page the user drops a bundle (or a single export).
     - The app lists each process with its route and the endpoint it matches in the selected spec.
     - The user starts the import. The server generates the documentation for each process in turn and saves it to the archive (rank 5).
     - A process whose name already exists in the archive is skipped unless the user ticks "replace". An unreviewed overwrite of a hand-edited document is the riskier default.
     - Progress is shown per process. Endpoints match by route as soon as each document is saved.
   - Bulk generations use usage kind `import`: they count toward the monthly budget but not toward the 10 calls per minute limit, the same as indexing.
8. **Draft export in the same format:** drafts download as a multi-process bundle, one or all drafts of a spec. This is the format Frends exports and imports, so it is the best bet for import, but it is still unverified (scenario S6 note, user task).
9. **Flag:** the Convex env var `PROCESS_DRAFTS=off` turns off Generate process (the action refuses and the UI hides the button). Linking and import have no flag; they only add rows.

## Scenarios

- **S1 Route match:**
  - **Given** a spec endpoint whose method, base path and path equal an archived process's HTTP API route,
  - **when** the user opens that spec on APIs,
  - **then** the endpoint shows the process as "matched by route", with a link to the document.
- **S2 Manual link:**
  - **Given** an endpoint without a process,
  - **when** the user chooses Link process and picks an archived document,
  - **then** the endpoint shows it as "linked". Unlink removes it, and a route match (if any) shows again.
- **S3 Coverage:** the spec detail shows "N of M endpoints have a process", and it updates live after a link or unlink.
- **S4 Import:**
  - **Given** an endpoint without a process,
  - **when** the user chooses Import process, pastes an export on the Generate page, generates and saves to the archive,
  - **then** the Generate page names the endpoint throughout, and after the save the endpoint shows the saved document.
- **S5 Generate process:**
  - **When** the user chooses Generate process,
  - **then** a draft appears under the endpoint: name, steps, download.
  - Running the draft JSON through the app's graph extractor gives `EXPOSES` equal to the endpoint; every BPMN element id appears in `elementParameters` and every element in `elementParameters` appears in the BPMN; nothing is added to the archive.
- **S6 Document a draft:**
  - **When** the user chooses Generate documentation on a draft,
  - **then** the Generate page opens with the draft as input, names the endpoint, and saving links the endpoint to the new document.
- **S7 Failures:**
  - Claude errors or the budget is exhausted → an error notice on the endpoint, and no draft is stored.
  - A linked document is deleted → the endpoint shows no process.
  - An endpoint is removed from the spec → its link is ignored.
  - Another user's spec or draft → "not found".
- **S9 Bulk import:**
  - **Given** a Frends multi-process export with N processes,
  - **when** the user drops it on the APIs page,
  - **then** the app lists N processes with their routes and matched endpoints (or "no matching endpoint").
  - Starting the import generates and saves each document with live per-process progress, skips existing names unless "replace" is ticked, and the matched endpoints then show the processes (S1).
  - A malformed file → an error on the drop zone. A failed process → an error on its row while the rest continue.
- **S10 Draft bundle:** a spec's drafts download as one multi-process export. Converting it back with the bulk converter gives the same processes (round trip).
- **S8 Flag:** with `PROCESS_DRAFTS=off`, the Generate process button is hidden and the action refuses.

## Rollback

Set `PROCESS_DRAFTS=off` (drafts only), or revert the squash commit. The new tables are additive.
