# SPEC — Describe a draft process (round 10, `feat/draft-instructions`)

## Frame
- **User & job:** an integration developer starts a Frends process for a new API endpoint. They already know which backend endpoints and services it calls, which subprocesses it uses, how fields map and which environment variables hold the URLs. They want the draft to contain all of that, not generic placeholder steps.
- **Problem:** "Generate draft process" (round 9) takes no input. Claude guesses the steps from the spec alone, so every step is a placeholder Expression, and the documentation describes generic steps. The user asked for this directly: "can I explain which endpoints or services it uses and what mappings and env variables?" (2026-12-02).
- **Outcome:** the user describes the process in their own words, Finnish or English. The draft then holds real elements:
  - HTTP calls: method, URL, environment variable;
  - subprocess calls;
  - mapping steps that list their field mappings;
  - environment-variable references.

  The generated documentation names them.
- **Success signal:**
  - drafts made with a description;
  - the generated documentation's 2.4 environment-variable table is not empty;
  - drafts contain HTTP Task and CallActivity elements (kind counts in the `processDrafts.steps` rows).
- **Non-goals:**
  - non-linear flows (decisions, loops, error branches);
  - editing a draft's steps after generation (generate again with a changed description instead);
  - task types other than the HTTP request.

## Answers (lead's calls; JEV route_task: A, 1.0)
1. **Input:**
   - One optional textarea, "Describe the process", at most 4000 characters.
   - Two helper pickers insert exact references into the text at the cursor: an environment variable (`#env.Group.Var`) and a subprocess (inserted by name). Both list the archive inventory taken from `graphEdges`.
   - Without a description, generation works as before.
2. **Claude returns a typed plan.** Each step has `kind`: `http` | `subprocess` | `mapping` | `step`. Depending on the kind it also carries:
   - `http`: `{method, url}`;
   - `subprocess`: a name;
   - `mapping`: `mappings[{from, to}]`;
   - any kind: `envRefs[]`.

   The description is the authority, and the spec plus similar archive processes support it. Nothing is invented: no URLs, environment variables or subprocesses the user did not give, or that are not in the inventory.
3. **Code validates the plan before building it:**
   - An environment reference must match `#env.<Group>.<Var>`. One not in the archive is kept, since it may be new, and flagged as `new` in the UI.
   - A subprocess must exist in the inventory, matched by name with case ignored. Otherwise the step becomes a plain `step` with a note.
   - An `http` step without a URL becomes a plain `step`.
4. **Real elements:**
   - **`http`:** a Task copied from the archive's most common HTTP task template (the tenant's own `/ProcessTask/<guid>/vN`). Before use it is cleared:
     - Url, Message and Headers are emptied;
     - Username, Password, Token and CertificateThumbprint are blanked;
     - Authentication is set to None;
     - other options keep their default values.

     Url is written in text mode, e.g. `{{#env.G.V}}/path`; Method in select mode. With no template in the archive, the step falls back to an Expression whose value is the URL as a C# string.
   - **`subprocess`:** a CallActivity copied from an archive call of that subprocess, with each parameter's value cleared and its mode kept. With no call to copy, the parameters are `{}`.
   - **`mapping`:** an Expression. Its variable is named after the step, and its value is a C# string listing the mappings (`"loanId -> id; balance.amount -> balance"`). The element description lists them too.
   - **`step`:** a placeholder Expression, as in round 9.
   - **Environment references** on any non-HTTP step are kept in the element description and in the expression string, so graph extraction and the documentation's environment table pick them up.
5. **BPMN tag per kind:**
   - `http` → `task`;
   - `subprocess` → `callActivity`;
   - `mapping` and `step` → `scriptTask`.

   The flow stays linear.
6. **Stored:**
   - `processDrafts.instructions` holds the description.
   - Steps keep `kind`, `http`, `subprocess`, `mappings` and `envRefs`.
   - Old rows without `kind` render as `step`.

## Scenarios
- **S1 Describe:**
  - **Given** an endpoint without a process,
  - **when** the user opens Generate draft process, writes a description naming an HTTP call with an environment variable, a subprocess from the archive and two field mappings, and generates,
  - **then:**
    - the draft shows those steps with their kind, method and URL, subprocess name, mappings and environment references;
    - the draft export contains a Task with the archive's HTTP `selectedTypeId` and the URL in text mode, a CallActivity whose `selectedTypeId` is that subprocess's GUID, and a mapping Expression;
    - `extractGraph` on the export gives USES_ENV for the environment variable and CALLS_SUBPROCESS for the subprocess.
- **S2 Pickers:** the environment-variable and subprocess pickers list the archive inventory and insert the exact reference into the description.
- **S3 No description:** with no description, generation works as in round 9.
- **S4 Unknown references:**
  - a subprocess not in the archive becomes a plain step with a note;
  - an environment variable not in the archive is kept and marked new;
  - an HTTP step without a URL becomes a plain step.
- **S5 Documentation:** Generate documentation on such a draft lists the environment variables in 2.4, names the subprocess and the HTTP call, and lists the mappings in the transformations section (2.3.3). Checked live.
- **S6 Safety:** the copied HTTP template carries no URL, header, message, username, password, token or certificate value from the archive process it came from.

## Rollback
Revert the squash commit. The new fields are optional and additive, and `PROCESS_DRAFTS=off` still turns drafts off.
