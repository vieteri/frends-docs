# SPEC — drafts without an endpoint (round 18, M)

## Frame
- **User & job:** an integration consultant drafting Frends processes for a client.
- **Problem (evidence, 2026-12-03):** drafts can only be made for an API endpoint (HttpApiTrigger). In the dev archive, 24 of 34 processes start manually (14) or on a schedule (10), and only 9 come from HTTP. A new scheduled or manual integration can't be drafted at all. Roadmap line from the user, 2026-12-02: "new process without an endpoint".
- **Outcome:** create a draft that starts manually or on a schedule, from a description or as a copy of an archived process, and download it as a Frends export.
- **Success signal:** such a draft passes our export check with 0 errors and imports in Frends (user check); the user makes one.
- **Non-goals:**
  - other triggers (Service Bus, plain HTTP, file);
  - deploying to Frends;
  - a full schedule editor (season dates, weekdays, months).

## Answers (lead's calls; JEV route_task 0.98 for the trigger strategy)
1. **The trigger is copied from the space's archive.**
   - The Start element (with its parameters) comes from the newest archived process in the current space with that trigger type. For a manual trigger, one `manualTrigger` entry is the shape new parameters copy.
   - Only the user's schedule fields are set on the copy.
   - With no such process in the space, the skeleton uses a built-in shape taken from genuine exports.
   - Genuine facts (dev archive, 2026-12-03):
     - Every trigger kind uses a plain `<bpmn2:startEvent>` with no event definition.
     - Manual and schedule processes end in `Return` elements with `parameters: { expression: { mode: "csharp", value } }`, `selectedTypeId: null`, never `HttpResult`.
     - A ScheduleTrigger Start has an extra key `shouldDispose: null`.
2. **Schedule** (`ScheduleSpec`):
   - "every day at HH:MM": `recurring: false`, `startTime` = HH:MM.
   - "every N hours / minutes": `recurring: true`, `repeatDelay: N`, `repeatDelayType` 3600 or 60, `repeatDelaySeconds: N × type`, `startTime: "00:00"`, `endTime: "23:59"`.
   - Always `cycleType: "Daily"` and `cycleRecurEvery: 1`.
   - The time zone is the template's, else `"FLE Standard Time"`.
3. **Manual parameters** become `manualTrigger` entries (the TextParameter shape, `type: "System.String"`). The steps read them as `#trigger.data.<name>`.
4. **Copy path:**
   - `applyPort` with `keepTrigger: true` keeps the base's own Start element, whatever its trigger kind, and does no endpoint retargeting.
   - The Claude port prompt describes the trigger instead of an API operation.
5. **Data:**
   - `processDrafts.specId/method/path` become optional, and new `trigger`, `schedule` and `parameters` fields are added.
   - Drafts without an endpoint belong to the space; a space holding one isn't empty.
   - Listed with `by_space_user`, filtering out rows that have a spec.
6. **UI:**
   - A "New process" button on the APIs page header opens a panel: name, how it starts (Manual / Schedule) with the schedule fields or the parameter list, a description, and an optional "Copy from an archived process".
   - Drafts without an endpoint get their own list on the APIs page, using the same draft row as endpoint drafts: diagram, export check, generate documentation, download, delete.
   - Everything is hidden when `PROCESS_DRAFTS=off`.
7. **Generate documentation from such a draft** works as today, without the endpoint link.

## Scenarios
- **S1:** given a description and "every day at 02:00", when I create a schedule draft, then it has a ScheduleTrigger Start with startTime 02:00 and recurring false, steps planned from the description, a Return end, and 0 errors in the export check; it downloads.
- **S2:** given a manual draft with parameters `customerId` and `since`, then the export has a ManualTrigger Start, two `manualTrigger` entries, and steps that may read `#trigger.data.customerId`.
- **S3:** given "Copy from" an archived schedule or manual process plus instructions, then the copy keeps that trigger, applies the edits, and checks with 0 errors.
- **S4:** given the space has an archived ScheduleTrigger process, then the new draft's Start element is a copy of it (its time zone and keys) with only the schedule fields changed; with none in the space, the built-in shape is used.
- **S5:** drafts without an endpoint show in their own list on the APIs page with diagram, check, generate docs, download and delete, and only in their own space.
- **S6:** endpoint drafts behave exactly as before (all existing tests pass).
