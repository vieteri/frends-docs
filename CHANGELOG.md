# Changelog

## Unreleased — Nothing stays stuck

- **Search uses your latest save.** Saving a document twice in quick succession could leave search answering from the first version, if its indexing happened to finish last. The older run now notices it's out of date and stops before it spends any AI calls.
- **Answers, generated documents and indexing always end.** If a run was cut off midway, for example by an update to the app, it used to show as running forever, and a bulk import waiting on it never moved on. After 15 minutes it now shows as stopped, with a note to try again, and the import continues with the next process.

## Unreleased — Answers in the language you asked in

- **English questions get English answers.** The archive is mostly Finnish, and answers to English questions used to switch to Finnish mid-sentence when they quoted a document, and sometimes came back wholly in Finnish. Ask now tells Claude the language of each question explicitly. In tests, English answers went from about 88% to 97% English sentences, with no loss in answer quality.
- **Finnish answers stay Finnish**, including the dependency facts, which are written in English internally.

## Unreleased — Imports keep their connections

- **Imported documents get their Connections right away.** Loading documents with the import script now rebuilds the dependency graph too. Before, imported documents showed no connections until each one was saved again.
- **A demo archive anyone can run.** A fictional company's eight integrations (`demo/`) load into a local setup with two commands, for trying the app without real data.

## Unreleased — Lighter on the database

- The app reads and writes much less data for the same work, so the Convex Free plan's monthly database allowance lasts longer. Nothing you see changes.
  - Generated and answered text appears in steps of about 1.5 seconds instead of 0.4.
  - Bulk imports no longer save partial text that nobody watches, and their progress no longer re-reads every process file.
  - Saving a document that hasn't changed no longer re-indexes it or rebuilds its connections.
  - Draft downloads on the APIs page are prepared once instead of after every change anywhere in the archive.
  - After a one-time setup step, the documents list, Ask and Connections read a small summary of each document instead of the whole file.

## Unreleased — Spaces in Finnish, links that always lead somewhere, cost per space

- **Spaces speak Finnish.** Refusals such as "a space with that name already exists", "this space isn't empty — move its documents first" and blocked move reasons now show in Finnish when the UI is in Finnish.
- **"Open in <space>" everywhere a document is linked.** The raw Markdown view and Generate's edit link now offer to open the space that holds the document, like the document page already did.
- **Cost per client.** Every Claude call records the space it worked in, and the usage page shows this month's calls and cost per space. Calls made before spaces show as "Before spaces".

## Unreleased — New processes without an API endpoint

- **New process** on the APIs page drafts a Frends process that starts **manually** (with parameters you name) or **on a schedule** (every day at a time, or every N hours or minutes). Describe what it does; Claude plans the steps from your archive's own building blocks.
- **Copy from an archived process:** start from any process in your archive and describe what to change. The copy keeps that process's own start (manual, schedule or HTTP).
- **Your Frends, not a guess:** the trigger is copied from an archived process with the same kind of start in the current space (its time zone and settings), and the Frends version comes from your archive.
- These drafts get their own list on the APIs page, with the diagram, the export check, Generate documentation, Download and Delete.

## Unreleased — Client spaces

- **Each client gets its own space.** Documents, APIs, drafts, imports, chats, generations, Connections and system names belong to one space. Every list, search, answer, map and draft template reads only the space you're in.
- **Switch from the header.** The space name sits next to the language toggle (on a phone, at the top of the menu). Manage spaces lets you create, rename and delete them. A space can only be deleted once it's empty.
- **Move to space.** Tick documents on the Documents page, or pick an API, and move them to another space. Their search text, connections and drafts go with them. A document whose name already exists there is skipped and named, never overwritten.
- **Links still work.** A document or chat link that points into another space offers "Open in <space>".
- **Work in progress stays put.** A generation, import or answer started in one space finishes there, even if you switch meanwhile.
- **Turning it on:** everything you have today becomes the "Default" space in a one-time setup step. Until then, the app works exactly as before.

## Unreleased — Ask is a chat, and every page is calmer

- **Ask works like a chat.**
  - It opens first after you sign in.
  - Ask a follow-up such as "and which variables does it use?": it remembers what you were talking about.
  - Answers stream in, with small numbered citations; click one to open that source.
- **Your conversations stay.** They are on the left; on a phone, under "Conversations". Start a new chat, go back to an old one, or delete it. Questions asked before today open as one-message conversations, and you can continue them.
- **Less on screen at once.**
  - Lists sit on the page instead of in boxes, and the Documents list is compact.
  - Behind one click:
    - Usage: the call log and recent calls;
    - Evaluate: the scoring help and the original input;
    - Generate: the quality rank;
    - APIs: the API description and servers.
  - Evaluate starts with an empty document (a sample is one click away), and the developer code snippet is gone.

## Unreleased — Ported processes do what you ask and keep working in Frends

- **Renaming keeps references intact.** When a port renames a step, every expression that reads its result (`#result[...]`) is updated too, so the process still compiles in Frends. A rename that would break or confuse those references is skipped and listed under What changed.
- **Your requests become changes.** Asking for a custom or mock mapping now changes the response the process returns. Inputs the new endpoint doesn't have, or names differently, are adapted.
- **Honest notes.** If the right backend endpoint isn't known, the copy keeps the old call, and its description says it still needs pointing at the new endpoint.
- **New drafts lean on your subprocesses.** Drafts written from scratch are told to prefer subprocesses your imported processes already call (for example for an API key). A backend call may still come out as a plain HTTP step; for the closest match to what Frends expects, start from an archived process.

## Unreleased — Fix for "Sequence contains no matching element" on Frends import

- **The trigger's API description now matches Frends' own format.** Draft and ported processes carry the endpoint's OpenAPI document as JSON, with your API's info and servers and all component schemas, like a process exported from Frends. Drafts you already have get it fixed when downloaded.
- **The export check catches it.** A trigger whose API description doesn't contain its own route and method is reported as a problem.

## Unreleased — Start a draft from an existing process

- **Port an archived process.** In "Describe the process", choose **Start from an archived process**, or click a suggestion when your description names one, e.g. "copy from credit/loans". The draft copies that process completely (every step, branch, task, subprocess call and response), points its trigger at this endpoint, and changes only what you ask for.
- **See what changed.** A ported draft shows which process it is based on and lists each change with the reason, for example a new route or different mock mappings.
- **Real mapping code.** Mapping steps in new drafts carry C# that builds the mapped object, instead of a text placeholder.
- **Readable diagrams of real processes.** Small task icons show their names underneath, like in Frends.

## Unreleased — Drafts reuse your imported processes' dependencies

- **Linked tasks and subprocesses come from your archive.** A draft's task packages and subprocess links are taken from the imported processes that use the same tasks and subprocesses. A subprocess's parameter list comes from its own imported export when it's in the archive.
- **Existing drafts benefit too.** The download and the check fill these in from the current archive, so you don't have to regenerate.
- **Your environment is found through the processes behind the API** and the subprocesses they call, even when some details are missing.

## Unreleased — Draft downloads Frends can resolve

- **Drafts now say what they depend on.** A downloaded draft lists the task packages, subprocesses and environment variables it uses, the way Frends' own export does. Before, these were left empty.
- **Drafts match your Frends environment.** Drafts copy tasks only from processes in the same Frends environment as the processes behind the API, and they carry that environment's version and target framework.
- **A check on every draft.** Each draft on the APIs page says whether its file matches the structure of a real Frends export, and lists the problems if not. It is checked against genuine exports; importing into Frends is still the final test.
- **Settings stay intact.** Certificate on/off settings and choices copied from your archive are no longer emptied; passwords and tokens still are.
- **To fix older drafts:** import your Frends export again and choose **Update the file only**, then generate a new draft.
- **Update the file only.** When an imported process is already in the archive, you can now refresh just its Frends file. The documentation and its edits stay, and it costs no AI. Replace (new documentation) and Skip are still there.

## Unreleased — Draft diagrams

- **See a draft as a diagram.** Each draft process on the APIs page has a "Show diagram" button. It draws the draft's own BPMN: the trigger with its route, every step in order (subprocess calls with the call marker, mappings with the script marker) and the response. This is the same diagram and layout the download gives Frends. The newest draft opens with its diagram shown.
- Wide drafts scroll sideways inside the row, and the diagram follows the light or dark theme. Frends draws its own task icons, so the shapes look the same there but the icons differ.

## Unreleased — Documentation in English

- **Pick the document language.** Generate and Import processes have a "Document language" switch: Suomi or English. English documents have the same sections (1 Functional description … 2.3.3 Transformations, 2.4 Environment variables) and English tables. Your choice is remembered in this browser; Finnish stays the default.
- **Evaluate understands English.** An English document is scored as English: language quality is judged in English, with no penalties for not being Finnish.

## Unreleased — Describe a draft process

- **Tell the draft what to do.** "Generate draft process" now opens a "Describe the process" box. Write, in Finnish or English, which backend endpoints or services it calls, which subprocesses it uses, how fields map and which environment variables hold the URLs. Two pickers insert exact environment variables and subprocess names from your archive.
- **Real Frends steps.** HTTP calls become HTTP Request tasks copied from your own archived processes (same task as your Frends uses), with the method and URL filled in and nothing else copied. Subprocess calls use the real subprocess and its parameters. Mappings are listed step by step. Environment variables show up in the documentation's environment table and on Connections.
- **Honest drafts.** Anything not found in the archive is marked: a new environment variable is kept and noted, an unknown subprocess becomes a plain step with a note.

## Unreleased — APIs and their processes

- **See which process serves each endpoint.** On the APIs page every endpoint shows its Frends process. Archived processes whose HTTP API route matches the endpoint are found automatically; you can also link one by hand, change it or unlink it. Each spec shows how many of its endpoints have a process.
- **Import many processes at once.** "Import processes" takes a Frends export file, with one process or many, lists what is inside and which endpoint each one serves, then writes the documentation for each, saves it to the archive and links the endpoints. Processes already in the archive are skipped unless you tick Replace.
- **Import one process for an endpoint.** "Import process" on an endpoint opens Generate for that endpoint; saving the document links it. Generate now also accepts a Frends export file as is.
- **Start a process for a new endpoint.** "Generate draft process" designs the steps for an endpoint that has no process yet and builds a starting Frends process (trigger, placeholder steps, response). Generate its documentation, or download one or all drafts as a Frends export file. Drafts are not in the archive and have not yet been tested by importing into Frends.

## Unreleased — Better answers, real system names, and a map

- **Ask answers relational questions exactly.** "Which integrations use SAP?" or "who calls subprocess X?" now gets every matching integration, cited from the Connections graph. Questions that name an integration read that document first.
- **Measured, not guessed.** A 62-question test suite scores every change to Ask; answers improved from 0.88 to 0.92–0.94, and relational questions from about half right to all right.
- **Fixed:** about 1 in 14 questions failed with an error when a matching section had no summary.
- **System names.** On Connections, "Suggest system names" lets Claude propose the real system behind each environment group (D365 → Microsoft Dynamics 365); anyone can confirm, rename or reset them. Confirmed names show everywhere.
- **Which way data flows.** Outbound calls now say whether the integration reads from or writes to each system, in the panel, on the map and in Ask answers.
- **Better examples for Generate.** New documents are modelled on archived integrations that use the same systems and subprocesses, never on a copy of the same process.
- **Maps.** Each document's Connections panel draws the process with its triggers, subprocesses, environment groups and callers. Connections has a Map view of the whole archive.

## Unreleased — Connections between integrations

- **Connections on every document.** A new panel under each document shows how the process connects: what starts it (schedule, HTTP route, manual), the subprocesses it calls and who calls it, its outbound HTTP and SFTP calls, and the environment groups and variables it uses, each with links to the other documents that use the same thing.
- **Connections page.** Pick an environment group, a shared subprocess, an external host or an exposed endpoint, and see every process that uses it directly or through a subprocess. That is what a change to it would affect.
- Built straight from the Frends process export, so it costs nothing and needs no AI. Documents that describe the same process are shown as the same process.
- The top navigation now collapses into the menu below 1280px wide, so all seven pages fit in Finnish too.

## Unreleased — See every AI call

- **Cost per call, split.** Every call now shows what its input cost and what its output cost (Usage: team table columns, your calls, and the call viewer).
- **Your AI calls** on the Usage page: open any Claude call you made to see exactly what it received (system prompt, your question, the documents that were sent) and what it answered, with model, tokens, cost and duration. Copy or download any call as JSON.
- Logs are private to the person who made the call and are kept for 90 days.

## Unreleased — New look: Process Notation

- **A new look built from the notation you design in.** The whole app now speaks BPMN: pages start with a start event, work runs as a visible flow of tasks, documents are data objects and statuses are gateway diamonds. Light and dark themes are both tuned for readability.
- **Finnish or English.** Switch the interface language from the header (FI / EN). Your choice is remembered.
- **See the process run.** Generating, asking and evaluating show each step live; a token travels the flow while Claude writes.
- **Answers you can check.** Answers carry numbered citation markers that jump to the exact source and quote.
- **Ask by name.** Questions that mention an integration by its ID or name ("INT140.01") now find it.
- **Easier reading.** Documents open in a comfortable reading column with an "On this page" outline; tables scroll instead of squeezing on phones.
- **The whole archive.** The Documents list shows every document, not just the top five.
- Clearer errors next to the field that needs fixing; consistent buttons, lists and empty states on every page.

## Unreleased — Claude + Convex

- **Ask the docs:** a new Ask page answers questions about your integrations and APIs, in Finnish or English, with citations to the exact documents and API specs it used.
- **Better generated docs:** documentation is now written by Claude and modelled on the most similar documents already in the archive. It streams in as it's written.
- **Budget you can see:** a Usage page shows this month's Claude spend against the monthly cap. When the cap is reached, AI features pause until the 1st.
- **Saving edited API specs works again** (it used to fail with an error).
- **New sign-in:** accounts now live in the new backend. Sign up again with your work email; only approved emails or domains can create accounts.
- Removed the internal test/debug pages.
