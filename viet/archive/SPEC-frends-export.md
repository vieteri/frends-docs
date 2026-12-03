# SPEC — Frends-compatible draft exports (round 13, L)

## Frame
- **User & job:** an integration developer who downloads a generated draft process and imports it into their Frends environment.
- **Problem (evidence, 2026-12-02):** the user reports that the generated exports are not like the genuine ones, and asked for a root-cause fix with validation and regression tests. A field-by-field comparison of a generated bundle with two genuine Frends 5.4 exports (5 processes) shows:
  1. Dependency metadata is written empty although the elements use tasks, subprocesses and env vars: `LinkedTasks`, `UsedTasksJson`, `LinkedSubProcess`, `UsedSubprocessesJson`, `RequiredEnvironmentVariables`. Bundle import drops `LinkedTasks` and the process build fields, the draft builder records no dependencies, and `buildBundle` hard-codes empty values.
  2. Task templates are copied from archive processes of a different Frends environment (5.7.4 vs 5.4.3, other target frameworks, no shared GUIDs or env groups). They carry an element key the target does not have (`ShouldDispose`) and a task the target may not have installed.
  3. Six build fields are `null`, but they are strings in every genuine process: `AssemblyName`, `PackageId`, `PackageVersion`, `ProcessExecutionVersion`, `FrendsVersion`, `TargetFramework`.
  4. The secret-clearing pattern matches "certificate", so toggle and select options are emptied (`""`). Genuine exports never have empty toggles or selects.
  5. Trigger `shouldNotLogParameters` is `false`; genuine exports have `null`.
- **Outcome:** a draft download is structurally consistent with genuine exports from the user's environment, with its dependencies declared. Anything the app cannot know is reported, not filled with empty values.
- **Success signal:** the user imports a regenerated draft into Frends without errors (T060, the user's check). Until then: zero validator errors on the regenerated drafts and on both genuine exports.
- **Non-goals:**
  - copying a genuine export and swapping its BPMN;
  - compiling C#;
  - standalone processes and mapping code (round 14);
  - schedule/manual triggers in bundles (no genuine bundle reference yet).

## Calibration (measured on the genuine exports; the validator enforces these)
- **Container:** keys exactly `LinkedTasks, LinkedSubProcess, Version, Processes`, with `Version` = "Acc41".
- **Processes:** the 27 keys in `frendsTypes.PROCESS_KEYS`. `TagString` is null; every other string field is a string.
- **Elements:** exactly the 11 `ELEMENT_KEYS`. Absent values are `null`.
- **Element Type ↔ BPMN tag** is fixed (`ELEMENT_TYPE_TAGS`):
  - only TestTask (19) has no BPMN node;
  - every BPMN flow node has an element;
  - only branch flows (Type 4) have elements; other sequence flows don't.
- **Tasks:** every task reference `/ProcessTask/<guid>/vN` is in `UsedTasksJson` (GUID upper case there, lower case in `SelectedTypeId`) and in `LinkedTasks[processGuid]`. A `LinkedTasks` entry has the 5 `LINKED_TASK_KEYS`.
- **Subprocesses:** every CallActivity GUID is a key of `UsedSubprocessesJson` with the value `["__localCall"]`, and an entry of `LinkedSubProcess[processGuid]` (3 keys, `ManualTriggersJson` = the subprocess's manual parameter list).
- **Env vars:** `RequiredEnvironmentVariables` equals the set of `#env.Group.Name` references in the element parameters, both ways.
- **Triggers:** `TriggersJson` has one entry per HttpApiTrigger Start. Its `config` equals the Start parameters, `name` equals the Start name, `id` equals the Start id, and `shouldNotLogParameters` is null.
- **Promoted results:** `PromotedResultVariablesJson` equals the elements' non-null `PromoteResultAs`, in element order.
- **Parameter values:** toggles are a boolean or "true"/"false", and integers a number or a numeric string. An empty csharp value is legitimate.
- **Derived build fields (unverified):**
  - `PackageVersion` = `Major.Minor.Version.0` (holds for 5 of 5 processes, 5 different versions);
  - `PackageId` = first 10 lowercase letters/digits of the name + GUID without dashes;
  - `AssemblyName` = `Frends.ExecutableProcess.frends_<prefix>` (one prefix seen).

## Answers (lead's calls)
- **Target environment:** the build values (`frendsVersion`, `processExecutionVersion`, `targetFramework`) of the archive processes that serve the endpoint's API. If there are none, the most common values among archive processes imported from bundles. Templates (HTTP task, subprocess calls) come only from that environment.
- **No template from the target environment:** the HTTP step stays an Expression placeholder with a note saying so (existing behaviour, now explained).
- **Template without package metadata** (archive imported before this round): keep the task and let the validator report `linked_task_missing`. The remedy is re-importing the genuine export (Import processes → Replace).
- **Unknown target values stay `null`,** and the validator reports them. Derived build fields are written and listed as derived.
- **Validation in the app:** each draft row shows "Matches the Frends export structure" or the issues. The download stays available.
- **Frends-side validation:** no documented import-validation API was found. The opt-in calibration test reads genuine exports from `FRENDS_REFERENCE_EXPORT` and skips without it.

## Scenarios
- **S1:** given a genuine bundle, when it is validated, then there are no errors.
- **S2:** given a genuine bundle, when it is imported into the archive and exported again with `buildBundle`, then the result validates with no errors and its dependency fields equal the original's.
- **S3:** given a draft with an HTTP task and a subprocess call built from target-environment templates, when downloaded, then `LinkedTasks`, `UsedTasksJson`, `LinkedSubProcess`, `UsedSubprocessesJson` and `RequiredEnvironmentVariables` are filled and consistent, and validation has no errors.
- **S4:** given a template whose package metadata is unknown, when the draft is exported, then the task is kept and validation reports `linked_task_missing`.
- **S5:** given generated output, when its shape is compared with the reference shape fixture, then there are no missing keys, extra keys or unseen types at the container, process, element, linked-task, linked-subprocess and trigger levels.
- **S6:** given a draft bundle, when it is serialised and parsed again (including every nested JSON string), then it is unchanged.
- **S7:** given toggle/select options in an HTTP task template, when the template is cleared, then their values are kept, and secret text values are still cleared.
- **S8:** given a draft row in the app, when it is shown, then its validation status is visible.
