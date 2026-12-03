# SPEC — port a draft from an archived process + mapping code (round 15, M/L)

## Frame
- **User & job:** an integration developer adding a new endpoint that works like an existing one.
- **Problem (evidence, 2026-12-02):** the user's draft description said "Copy from credit/loan get all stuff and port to this. make some different mock mapping". The generator only knew archive *names*, so it produced 6 generic steps with text placeholders: no branches, no real calls, no mapping code.
- **Outcome:** a draft can start from an archived process. The full copy keeps every element, branch, task, subprocess call and BPMN layout; the trigger is retargeted to the new endpoint; and Claude proposes only bounded edits (expressions and mapping code, HTTP URL/method/body, response content, subprocess arguments, names). Mapping steps in ordinary drafts get real C# too.
- **Success signal:** a draft ported from a real process validates with 0 export errors and shows the edits it made.
- **Non-goals:**
  - compiling C#;
  - changing the process structure (adding or removing elements) in a port;
  - ports across Frends environments.

## Answers (lead's calls; JEV route_task: clone & adapt 0.9)
1. **Port = clone & adapt** (`lib/processPort.ts`):
   - deep-copy the base export;
   - new `uniqueIdentifier`, name and description, version 1, Major 0 / Minor 1, `modified` now, modifier "frends-docs";
   - copied build and package fields dropped (they are the base's), `triggers` cleared (rebuilt from the new Start);
   - the HTTP API Start gets the new routeTemplate, httpMethod, basePath and openApiDocument, and the start event name (element and BPMN `name`) = the new route.
2. **Edits** are `{elementId, field, parameterName?, value, reason}`, at most 40.
   - Allowed per element type:
     - Expression: `expression`;
     - Task with Url and Method: `url`, `method`, `message`;
     - Return/Throw with httpResult: `statusCode`, `content`;
     - CallActivity: `parameter` (an existing argument only);
     - any element: `name`, `description`.
   - A value keeps the field's existing `mode`.
   - Anything else is rejected and listed, never applied.
   - A name edit also changes the BPMN `name` attribute.
3. **Dependencies** of the port come from the base's own links plus the archive (T084 `resolveDraftLinks`). The environment is the base's.
4. **The UI:**
   - "Start from an archived process" picker in Describe the process, with a suggestion when the description names an archived process;
   - the draft row shows "Based on <name>" and "What changed";
   - the diagram shows the full copied BPMN.
5. **Mapping code in ordinary drafts:** a mapping step may carry `code` (C#). It is used when it passes a light check (balanced brackets and quotes, non-empty); otherwise the text placeholder stays.

## Scenarios
- **S1:** given an archived process and a new endpoint, when ported, then the draft has every base element, the new route on the trigger and the start event, a new identity, and validates with 0 errors.
- **S2:** given edits from Claude, when applied, then allowed edits change only their field's value (mode kept), disallowed edits are listed as rejected, and unknown element ids are rejected.
- **S3:** given the port, then `LinkedTasks` and `LinkedSubProcess` equal what the base uses, and the env vars and promoted results are re-derived.
- **S4:** given a draft row of a port, then it shows the base name and the list of changes; the diagram shows the full process.
- **S5:** given a mapping step with code, then the Expression holds the code in csharp mode; invalid code falls back to the placeholder.
