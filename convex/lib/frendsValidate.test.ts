/// <reference types="vite/client" />
import { describe, expect, it } from "vitest";
import referenceShapeText from "./frendsReference.shape.json?raw";
import { referenceBundle } from "./frendsReferenceFixture";
import { referenceShapeOf, shapeDifferences } from "./frendsShape";
import type { ReferenceShape } from "./frendsShape";
import { ELEMENT_KEYS, PROCESS_KEYS } from "./frendsTypes";
import type { BundleValidation } from "./frendsTypes";
import { ISSUE_CODES, parseBundleDeep, validateFrendsBundle } from "./frendsValidate";
import type { IssueCode } from "./frendsValidate";

type Json = Record<string, unknown>;
type Ctx = { bundle: Json; orders: Json; health: Json };
type Case = { name: string; edit: (ctx: Ctx) => void; codes: IssueCode[] };

const ORDERS_GUID = "00000000-0000-4000-8000-000000000001";
const HEALTH_GUID = "00000000-0000-4000-8000-000000000002";
const LOOKUP_GUID = "00000000-0000-4000-8000-000000000003";
const TASK_GUID = "00000000-0000-4000-8000-000000000004";
const OTHER_GUID = "00000000-0000-4000-8000-0000000000ff";
const CALL_ID = "Activity_{demo}/lookup";

const NESTED_FIELDS = [
  "ElementParameters",
  "TriggersJson",
  "ManualTriggerJson",
  "UsedTasksJson",
  "UsedSubprocessesJson",
  "PromotedResultVariablesJson",
] as const;

// ---------------------------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------------------------

/**
 * Validates a copy of the reference bundle after `edit`. Inside `edit`, the nested JSON fields of
 * both processes are already parsed (arrays/objects); assigning a string keeps it as given, which
 * is how a test writes unparseable JSON. They are re-serialized afterwards.
 */
function validateEdited(edit: (ctx: Ctx) => void): BundleValidation {
  const bundle = referenceBundle();
  const [orders, health] = bundle.Processes as Json[];
  for (const process of [orders!, health!]) {
    for (const field of NESTED_FIELDS) process[field] = JSON.parse(process[field] as string);
  }
  edit({ bundle, orders: orders!, health: health! });
  for (const process of [orders!, health!]) {
    for (const field of NESTED_FIELDS) {
      if (typeof process[field] === "object" && process[field] !== null) process[field] = JSON.stringify(process[field]);
    }
  }
  return validateFrendsBundle(JSON.stringify(bundle));
}

function elementsOf(process: Json): Json[] {
  return process.ElementParameters as Json[];
}

function elementById(process: Json, id: string): Json {
  const found = elementsOf(process).find((element) => element.Id === id);
  if (found === undefined) throw new Error(`no element ${id}`);
  return found;
}

function triggersOf(process: Json): Json[] {
  return process.TriggersJson as Json[];
}

function linkedTasksOf(bundle: Json): Record<string, Json[]> {
  return bundle.LinkedTasks as Record<string, Json[]>;
}

function linkedSubprocessesOf(bundle: Json): Record<string, Json[]> {
  return bundle.LinkedSubProcess as Record<string, Json[]>;
}

function parametersOf(process: Json, id: string): Json {
  return elementById(process, id).Parameters as Json;
}

/** Replaces text in a string field; throws when the text is absent, so an edit can never be a silent no-op. */
function replaceIn(process: Json, field: string, from: string, to: string): void {
  const text = process[field] as string;
  if (!text.includes(from)) throw new Error(`${field} does not contain ${from}`);
  process[field] = text.split(from).join(to);
}

function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function codesOf(result: BundleValidation): string[] {
  return [...new Set(result.issues.map((issue) => issue.code))].sort();
}

function expectCodes(result: BundleValidation, codes: IssueCode[]): void {
  expect(codesOf(result)).toEqual([...codes].sort());
  expect(result.ok).toBe(!codes.some((code) => ISSUE_CODES[code] === "error"));
  for (const issue of result.issues) {
    expect(issue.severity).toBe(ISSUE_CODES[issue.code as IssueCode]);
    expect(issue.path).not.toBe("");
    expect(issue.message).not.toBe("");
  }
}

/** Codes some table case expects, filled while the tests are collected (before any test body runs). */
const TABLE_CODES = new Set<string>();

function runCases(cases: Case[]): void {
  for (const { codes } of cases) codes.forEach((code) => TABLE_CODES.add(code));
  it.each(cases)("$name", ({ edit, codes }) => {
    expectCodes(validateEdited(edit), codes);
  });
}

function validateText(bundle: unknown): BundleValidation {
  return validateFrendsBundle(JSON.stringify(bundle));
}

// ---------------------------------------------------------------------------------------------
// The synthetic reference (S1)
// ---------------------------------------------------------------------------------------------

describe("referenceBundle", () => {
  it("validates with zero errors and zero warnings", () => {
    const result = validateText(referenceBundle());
    expect(result.issues).toEqual([]);
    expect(result.ok).toBe(true);
    expect(result.processCount).toBe(2);
  });

  it("validates when pretty-printed", () => {
    expect(validateFrendsBundle(JSON.stringify(referenceBundle(), null, 2)).issues).toEqual([]);
  });

  it("returns a fresh object on every call", () => {
    const first = referenceBundle();
    (first.Processes as Json[]).pop();
    expect((referenceBundle().Processes as Json[]).length).toBe(2);
  });

  it("covers the element types and constructs the rules are about", () => {
    const [orders, health] = (referenceBundle().Processes as Json[]) as [Json, Json];
    const elements = JSON.parse(orders.ElementParameters as string) as Json[];
    const types = new Set(elements.map((element) => element.Type));
    for (const type of [0, 1, 2, 4, 5, 6, 7, 12, 19]) expect(types.has(type)).toBe(true);

    expect(elements.filter((element) => element.Type === 4)).toHaveLength(2);
    const test = elements.find((element) => element.Type === 19)!;
    expect(test.Id).toBe("FrendsTestElementId");
    expect(orders.Bpmn as string).not.toContain("FrendsTestElementId");
    expect((elements.find((element) => element.Type === 5)!).SelectedTypeId).toBe("HttpResult");
    expect(elements.find((element) => element.Type === 12)!.PromoteResultAs).not.toBeNull();
    expect(JSON.stringify(elements)).toContain("#env.Demo.BaseUrl");
    expect(orders.Bpmn as string).toContain("<bpmn2:process");
    expect(orders.Bpmn as string).toContain("<bpmndi:BPMNDiagram");
    expect(JSON.parse(orders.UsedTasksJson as string)).toEqual([`/ProcessTask/${TASK_GUID.toUpperCase()}/v2`]);
    expect(health.Name).not.toBe(orders.Name);
  });
});

// ---------------------------------------------------------------------------------------------
// S6: serialization
// ---------------------------------------------------------------------------------------------

describe("serialization", () => {
  it.each([undefined, 2])("stringify → validate → parse → stringify is stable (indent %s)", (indent) => {
    const first = JSON.stringify(referenceBundle(), null, indent);
    const result = validateFrendsBundle(first);
    expect(result.ok).toBe(true);
    const second = JSON.stringify(JSON.parse(first), null, indent);
    expect(second).toBe(first);
    expect(validateFrendsBundle(second).issues).toEqual([]);
  });

  it("keeps the bundle's key order", () => {
    const bundle = referenceBundle();
    expect(Object.keys(bundle)).toEqual(["LinkedTasks", "LinkedSubProcess", "Version", "Processes"]);
  });
});

// ---------------------------------------------------------------------------------------------
// S5: structure compared with the committed genuine shape
// ---------------------------------------------------------------------------------------------

describe("shape against frendsReference.shape.json", () => {
  const reference = JSON.parse(referenceShapeText) as ReferenceShape;
  const actual = referenceShapeOf([JSON.stringify(referenceBundle())]);

  it("reads both processes", () => {
    expect(actual.processCount).toBe(2);
  });

  it.each(["bundle", "process", "element", "linkedTask", "linkedSubprocess", "trigger"] as const)(
    "%s has the reference keys and types",
    (level) => {
      expect(shapeDifferences(reference[level], actual[level], level)).toEqual([]);
    },
  );

  it.each(["httpApiTriggerConfig", "httpResult", "expression"] as const)(
    "%s adds no key or type the reference lacks",
    (level) => {
      // A reference key the synthetic file leaves out is fine; an extra key or type is not.
      const lines = shapeDifferences(reference[level], actual[level], level).filter((line) => !line.endsWith(": missing"));
      expect(lines).toEqual([]);
    },
  );

  it("uses only element types and parameter modes the reference has", () => {
    expect(actual.elementTypes.filter((type) => !reference.elementTypes.includes(type))).toEqual([]);
    expect(actual.parameterModes.filter((mode) => !reference.parameterModes.includes(mode))).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------
// Rule 1: container
// ---------------------------------------------------------------------------------------------

describe("rule 1: container", () => {
  it.each(["", "not json", "{", "{'a':1}"])("reports not_json for %j", (text) => {
    const result = validateFrendsBundle(text);
    expectCodes(result, ["not_json"]);
    expect(result.processCount).toBe(0);
  });

  it.each(["null", "[]", "42", '"text"', "true"])("reports container_keys for the top-level value %s", (text) => {
    expectCodes(validateFrendsBundle(text), ["container_keys"]);
  });

  it("reports an empty object as four missing keys", () => {
    const result = validateFrendsBundle("{}");
    expect(result.issues.filter((issue) => issue.code === "container_keys").map((issue) => issue.path).sort()).toEqual([
      "LinkedSubProcess",
      "LinkedTasks",
      "Processes",
      "Version",
    ]);
  });

  runCases([
    { name: "missing LinkedTasks is container_keys", edit: ({ bundle }) => void delete bundle.LinkedTasks, codes: ["container_keys"] },
    { name: "missing Version is container_keys", edit: ({ bundle }) => void delete bundle.Version, codes: ["container_keys"] },
    { name: "missing Processes is container_keys", edit: ({ bundle }) => void delete bundle.Processes, codes: ["container_keys"] },
    { name: "an extra top-level key is container_keys", edit: ({ bundle }) => void (bundle.Extra = 1), codes: ["container_keys"] },
    { name: "Version other than Acc41 is bad_version", edit: ({ bundle }) => void (bundle.Version = "Acc40"), codes: ["bad_version"] },
    { name: "a numeric Version is bad_version", edit: ({ bundle }) => void (bundle.Version = 41), codes: ["bad_version"] },
    { name: "empty Processes is no_processes", edit: ({ bundle }) => void (bundle.Processes = []), codes: ["no_processes"] },
    { name: "non-array Processes is no_processes", edit: ({ bundle }) => void (bundle.Processes = {}), codes: ["no_processes"] },
    { name: "LinkedTasks as an array is field_type", edit: ({ bundle }) => void (bundle.LinkedTasks = []), codes: ["field_type"] },
    { name: "null LinkedSubProcess is field_type", edit: ({ bundle }) => void (bundle.LinkedSubProcess = null), codes: ["field_type"] },
    {
      name: "a LinkedTasks value that is not an array is field_type",
      edit: ({ bundle }) => void (linkedTasksOf(bundle)[ORDERS_GUID] = {} as unknown as Json[]),
      codes: ["field_type"],
    },
    {
      name: "a LinkedSubProcess value that is not an array is field_type",
      edit: ({ bundle }) => void (linkedSubprocessesOf(bundle)[ORDERS_GUID] = "x" as unknown as Json[]),
      codes: ["field_type"],
    },
    {
      name: "a process that is not an object is field_type",
      edit: ({ bundle }) => void ((bundle.Processes as unknown[])[1] = null),
      codes: ["field_type"],
    },
  ]);

  it("counts only the processes it could read", () => {
    const bundle = referenceBundle();
    (bundle.Processes as unknown[]).push(null);
    expect(validateText(bundle).processCount).toBe(2);
  });
});

// ---------------------------------------------------------------------------------------------
// Rule 2: process keys and field types
// ---------------------------------------------------------------------------------------------

describe("rule 2: process fields", () => {
  runCases([
    { name: "a missing process key is process_keys", edit: ({ orders }) => void delete orders.Modifier, codes: ["process_keys"] },
    { name: "an extra process key is process_keys", edit: ({ orders }) => void (orders.Foo = 1), codes: ["process_keys"] },
    { name: "a numeric Name is field_type", edit: ({ orders }) => void (orders.Name = 5), codes: ["field_type"] },
    { name: "an empty Name is field_type", edit: ({ orders }) => void (orders.Name = ""), codes: ["field_type"] },
    { name: "Tags with a non-string is field_type", edit: ({ orders }) => void (orders.Tags = [1]), codes: ["field_type"] },
    { name: "a fractional Version is field_type", edit: ({ orders }) => void (orders.Version = 1.5), codes: ["field_type"] },
    { name: "a string MajorVersion is field_type", edit: ({ orders }) => void (orders.MajorVersion = "1"), codes: ["field_type"] },
    { name: "a string IsSubprocess is field_type", edit: ({ orders }) => void (orders.IsSubprocess = "false"), codes: ["field_type"] },
    { name: "a numeric TagString is field_type", edit: ({ orders }) => void (orders.TagString = 5), codes: ["field_type"] },
    {
      name: "RequiredEnvironmentVariables that is not an array is field_type",
      edit: ({ orders }) => void (orders.RequiredEnvironmentVariables = "Demo.BaseUrl"),
      codes: ["field_type"],
    },
    { name: "a null TargetFramework is null_field", edit: ({ orders }) => void (orders.TargetFramework = null), codes: ["null_field"] },
    { name: "a null FrendsVersion is null_field", edit: ({ orders }) => void (orders.FrendsVersion = null), codes: ["null_field"] },
    { name: "a null PackageId is null_field", edit: ({ orders }) => void (orders.PackageId = null), codes: ["null_field"] },
    { name: "a null Version is null_field", edit: ({ orders }) => void (orders.Version = null), codes: ["null_field"] },
    { name: "a null Tags is null_field", edit: ({ orders }) => void (orders.Tags = null), codes: ["null_field"] },
    { name: "a null ElementParameters is null_field", edit: ({ orders }) => void (orders.ElementParameters = null), codes: ["null_field"] },
    { name: "a null TagString is allowed", edit: ({ orders }) => void (orders.TagString = null), codes: [] },
    { name: "a string TagString is allowed", edit: ({ orders }) => void (orders.TagString = "a;b"), codes: [] },
    { name: "empty Modified, Modifier, Description and GraphJson are allowed", edit: ({ orders }) => Object.assign(orders, { Modified: "", Modifier: "", Description: "", GraphJson: "" }), codes: [] },
    {
      name: "a UniqueIdentifier that is not a GUID is field_type",
      edit: ({ bundle, orders }) => {
        orders.UniqueIdentifier = "not-a-guid";
        linkedTasksOf(bundle)["not-a-guid"] = linkedTasksOf(bundle)[ORDERS_GUID]!;
        linkedSubprocessesOf(bundle)["not-a-guid"] = linkedSubprocessesOf(bundle)[ORDERS_GUID]!;
        delete linkedTasksOf(bundle)[ORDERS_GUID];
        delete linkedSubprocessesOf(bundle)[ORDERS_GUID];
      },
      codes: ["field_type"],
    },
    { name: "an empty UniqueIdentifier is field_type", edit: ({ orders }) => void (orders.UniqueIdentifier = ""), codes: ["field_type", "linked_subprocess_missing", "linked_task_missing"] },
  ]);

  it("reports a null where a string is required as null_field, not field_type", () => {
    const result = validateEdited(({ orders }) => void (orders.TargetFramework = null));
    expect(result.issues).toHaveLength(1);
    expect(result.issues[0]).toMatchObject({ severity: "error", code: "null_field", path: "Processes[0].TargetFramework" });
  });

  it("names the missing key in the message and the key in the path", () => {
    const result = validateEdited(({ orders }) => void delete orders.Modifier);
    expect(result.issues).toEqual([
      { severity: "error", code: "process_keys", path: "Processes[0].Modifier", message: expect.stringContaining("Modifier") as string },
    ]);
  });
});

// ---------------------------------------------------------------------------------------------
// Rule 3: nested JSON
// ---------------------------------------------------------------------------------------------

describe("rule 3: nested JSON strings", () => {
  runCases([
    { name: "unparseable ElementParameters", edit: ({ orders }) => void (orders.ElementParameters = "{oops"), codes: ["nested_json"] },
    { name: "ElementParameters that is an object", edit: ({ orders }) => void (orders.ElementParameters = "{}"), codes: ["nested_json"] },
    { name: "an ElementParameters entry that is not an object", edit: ({ orders }) => void elementsOf(orders).push(5 as unknown as Json), codes: ["nested_json"] },
    { name: "unparseable TriggersJson", edit: ({ orders }) => void (orders.TriggersJson = "nope"), codes: ["nested_json"] },
    { name: "TriggersJson that is an object", edit: ({ orders }) => void (orders.TriggersJson = "{}"), codes: ["nested_json"] },
    { name: "unparseable ManualTriggerJson", edit: ({ orders }) => void (orders.ManualTriggerJson = ""), codes: ["nested_json"] },
    { name: "ManualTriggerJson that is an object", edit: ({ orders }) => void (orders.ManualTriggerJson = "{}"), codes: ["nested_json"] },
    { name: "UsedTasksJson with a non-string", edit: ({ orders }) => void (orders.UsedTasksJson = "[1]"), codes: ["nested_json"] },
    { name: "unparseable UsedTasksJson", edit: ({ orders }) => void (orders.UsedTasksJson = "[/ProcessTask/x/v1]"), codes: ["nested_json"] },
    { name: "UsedSubprocessesJson with a string value", edit: ({ orders }) => void (orders.UsedSubprocessesJson = '{"x":"y"}'), codes: ["nested_json"] },
    { name: "UsedSubprocessesJson that is an array", edit: ({ orders }) => void (orders.UsedSubprocessesJson = "[]"), codes: ["nested_json"] },
    { name: "PromotedResultVariablesJson that is an object", edit: ({ orders }) => void (orders.PromotedResultVariablesJson = "{}"), codes: ["nested_json"] },
    { name: "PromotedResultVariablesJson with a non-string", edit: ({ orders }) => void (orders.PromotedResultVariablesJson = "[1]"), codes: ["nested_json"] },
  ]);

  it("skips the rules that depend on an unreadable field instead of cascading", () => {
    const result = validateEdited(({ orders }) => void (orders.ElementParameters = "{oops"));
    expect(result.issues).toHaveLength(1);
    expect(result.issues[0]).toMatchObject({ code: "nested_json", path: "Processes[0].ElementParameters" });
  });
});

// ---------------------------------------------------------------------------------------------
// Rule 4: elements
// ---------------------------------------------------------------------------------------------

describe("rule 4: elements", () => {
  runCases([
    { name: "an extra element key (ShouldDispose) is element_keys", edit: ({ orders }) => void (elementById(orders, "Task_validate").ShouldDispose = false), codes: ["element_keys"] },
    { name: "a missing element key is element_keys", edit: ({ orders }) => void delete elementById(orders, "Gateway_found").Description, codes: ["element_keys"] },
    {
      name: "a duplicate element Id is element_id",
      edit: ({ orders }) => void elementsOf(orders).push({ ...cloneJson(elementById(orders, "Gateway_found")) }),
      codes: ["element_id"],
    },
    {
      name: "an empty element Id is element_id",
      edit: ({ orders }) => void elementsOf(orders).push({ ...cloneJson(elementById(orders, "FrendsTestElementId")), Id: "" }),
      codes: ["element_id"],
    },
    {
      name: "a numeric element Id is element_id",
      edit: ({ orders }) => void elementsOf(orders).push({ ...cloneJson(elementById(orders, "FrendsTestElementId")), Id: 7 }),
      codes: ["element_id"],
    },
    { name: "an unknown numeric Type is element_type", edit: ({ orders }) => void (elementById(orders, "Gateway_found").Type = 99), codes: ["element_type"] },
    { name: "Type 3 (not in the table) is element_type", edit: ({ orders }) => void (elementById(orders, "Gateway_found").Type = 3), codes: ["element_type"] },
    { name: "a string Type is element_type", edit: ({ orders }) => void (elementById(orders, "Gateway_found").Type = "2"), codes: ["element_type"] },
    { name: "a fractional Type is element_type", edit: ({ orders }) => void (elementById(orders, "Gateway_found").Type = 2.5), codes: ["element_type"] },
    { name: "a null Type is element_type", edit: ({ orders }) => void (elementById(orders, "Gateway_found").Type = null), codes: ["element_type"] },
    { name: "string Parameters is field_type", edit: ({ orders }) => void (elementById(orders, "Task_validate").Parameters = "x"), codes: ["field_type"] },
    { name: "null Parameters is field_type", edit: ({ orders }) => void (elementById(orders, "Task_validate").Parameters = null), codes: ["field_type"] },
    { name: "array Parameters is field_type", edit: ({ orders }) => void (elementById(orders, "Task_validate").Parameters = []), codes: ["field_type"] },
    { name: "a numeric SelectedTypeId is field_type", edit: ({ orders }) => void (elementById(orders, "Gateway_found").SelectedTypeId = 5), codes: ["field_type"] },
    { name: "a string IsDefault is field_type", edit: ({ orders }) => void (elementById(orders, "Flow_found_no").IsDefault = "no"), codes: ["field_type"] },
    { name: "a numeric PromoteResultAs is field_type", edit: ({ orders }) => void (elementById(orders, "Gateway_found").PromoteResultAs = 5), codes: ["field_type", "promoted_mismatch"] },
  ]);

  it("points at the element and key in the path and names the id in the message", () => {
    const result = validateEdited(({ orders }) => void (elementById(orders, "Gateway_found").Type = 99));
    expect(result.issues).toHaveLength(1);
    expect(result.issues[0]).toMatchObject({ code: "element_type", path: "Processes[0].ElementParameters[4].Type" });
    expect(result.issues[0]!.message).toContain("Gateway_found");
  });

  it("names the extra key in the message", () => {
    const result = validateEdited(({ orders }) => void (elementById(orders, "Task_validate").ShouldDispose = false));
    expect(result.issues[0]!.message).toContain("ShouldDispose");
    expect(result.issues[0]!.path).toBe("Processes[0].ElementParameters[2].ShouldDispose");
  });

  it("allows the same Id in different processes", () => {
    // Both processes get a TestTask with the same Id; only a repeat inside one process counts.
    const result = validateEdited(({ bundle, orders, health }) => {
      elementsOf(health).push(cloneJson(elementById(orders, "FrendsTestElementId")));
      (health.UsedTasksJson as string[]).push(`/ProcessTask/${TASK_GUID.toUpperCase()}/v2`);
      linkedTasksOf(bundle)[HEALTH_GUID] = cloneJson(linkedTasksOf(bundle)[ORDERS_GUID]!);
    });
    expect(result.issues).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------
// Rule 5: BPMN
// ---------------------------------------------------------------------------------------------

describe("rule 5: BPMN", () => {
  runCases([
    { name: "an empty Bpmn is bpmn_unreadable", edit: ({ orders }) => void (orders.Bpmn = ""), codes: ["bpmn_unreadable"] },
    { name: "a Bpmn without a process is bpmn_unreadable", edit: ({ orders }) => void (orders.Bpmn = "<bpmn2:definitions></bpmn2:definitions>"), codes: ["bpmn_unreadable"] },
    { name: "a Bpmn that is not XML is bpmn_unreadable", edit: ({ orders }) => void (orders.Bpmn = "hello"), codes: ["bpmn_unreadable"] },
    {
      name: "a BPMN node without an element is bpmn_node_without_element",
      edit: ({ orders }) => void (orders.ElementParameters = elementsOf(orders).filter((element) => element.Id !== "Throw_missing")),
      codes: ["bpmn_node_without_element"],
    },
    {
      name: "an element with no BPMN node is element_not_in_bpmn",
      edit: ({ orders }) =>
        void elementsOf(orders).push({
          Id: "Activity_extra",
          Type: 12,
          Parameters: {},
          SelectedTypeId: null,
          PromoteResultAs: null,
          Name: null,
          Description: null,
          IsDefault: null,
          ShouldRetry: null,
          MaxRetryCount: null,
          ShouldNotLogResult: null,
        }),
      codes: ["element_not_in_bpmn"],
    },
    {
      name: "a renamed element is both element_not_in_bpmn and bpmn_node_without_element",
      edit: ({ orders }) => void (elementById(orders, "Gateway_found").Id = "Gateway_ghost"),
      codes: ["element_not_in_bpmn", "bpmn_node_without_element"],
    },
    { name: "an element of the wrong Type is element_tag_mismatch", edit: ({ orders }) => void (elementById(orders, "Gateway_found").Type = 14), codes: ["element_tag_mismatch"] },
    { name: "a Task whose Type says scriptTask is element_tag_mismatch", edit: ({ orders }) => void (elementById(orders, "Task_validate").Type = 12), codes: ["element_tag_mismatch"] },
    { name: "a branch element whose Id is not a sequenceFlow is element_tag_mismatch", edit: ({ orders }) => void (elementById(orders, "Flow_found_yes").Id = "Process_demo"), codes: ["element_tag_mismatch"] },
    {
      name: "a flow to a missing target is flow_ref",
      edit: ({ orders }) => replaceIn(orders, "Bpmn", 'targetRef="Task_validate"', 'targetRef="Task_nowhere"'),
      codes: ["flow_ref"],
    },
    {
      name: "a flow from a missing source is flow_ref",
      edit: ({ orders }) => replaceIn(orders, "Bpmn", 'sourceRef="Gateway_found" targetRef="EndEvent_ok"', 'sourceRef="Gateway_gone" targetRef="EndEvent_ok"'),
      codes: ["flow_ref"],
    },
    {
      name: "a flow without a sourceRef is flow_ref",
      edit: ({ orders }) => replaceIn(orders, "Bpmn", 'sourceRef="Task_validate" ', ""),
      codes: ["flow_ref"],
    },
  ]);

  it("ignores plain sequence flows that have no element", () => {
    const result = validateEdited(() => undefined);
    expect(result.issues).toEqual([]);
    expect((referenceBundle().Processes as Json[])[0]!.Bpmn as string).toContain("Flow_orders_1");
  });

  it("does not need a BPMN node for the TestTask (Type 19)", () => {
    expect(validateEdited(() => undefined).issues).toEqual([]);
  });

  it("reads a tag whose name attribute holds an unescaped >", () => {
    const result = validateEdited(({ orders }) => replaceIn(orders, "Bpmn", "Order found &gt; 0?", "Order found > 0?"));
    expect(result.issues).toEqual([]);
  });

  it("reads attributes in any order and with single quotes", () => {
    const result = validateEdited(({ orders }) => {
      replaceIn(orders, "Bpmn", '<bpmn2:task id="Task_validate" name="Check order">', "<bpmn2:task name='Check order' id='Task_validate'>");
    });
    expect(result.issues).toEqual([]);
  });

  it("decodes XML entities in ids before comparing", () => {
    const result = validateEdited(({ orders }) => {
      elementById(orders, "Task_validate").Id = "Task_a&b";
      replaceIn(orders, "Bpmn", "Task_validate", "Task_a&amp;b");
    });
    expect(result.issues).toEqual([]);
  });

  it("reads ids with braces and slashes", () => {
    const result = validateEdited(() => undefined);
    expect(result.issues).toEqual([]);
    expect(((referenceBundle().Processes as Json[])[0]!.Bpmn as string)).toContain(`id="${CALL_ID}"`);
  });

  it("ignores tags inside comments and CDATA", () => {
    const result = validateEdited(({ orders }) =>
      replaceIn(orders, "Bpmn", "</bpmn2:process>", '<!-- <bpmn2:task id="Ghost"> --><![CDATA[<bpmn2:task id="Ghost2">]]></bpmn2:process>'),
    );
    expect(result.issues).toEqual([]);
  });

  it("names the node and the tag in the message", () => {
    const result = validateEdited(({ orders }) => void (orders.ElementParameters = elementsOf(orders).filter((element) => element.Id !== "Throw_missing")));
    expect(result.issues).toHaveLength(1);
    expect(result.issues[0]!.message).toContain("Throw_missing");
    expect(result.issues[0]!.message).toContain("intermediateThrowEvent");
    expect(result.issues[0]!.path).toBe("Processes[0].Bpmn");
  });

  it("checks the second process too, with its own path", () => {
    const result = validateEdited(({ health }) => void (health.Bpmn = "<x/>"));
    expect(result.issues).toEqual([expect.objectContaining({ code: "bpmn_unreadable", path: "Processes[1].Bpmn" })]);
  });
});

// ---------------------------------------------------------------------------------------------
// Rule 6: tasks
// ---------------------------------------------------------------------------------------------

describe("rule 6: tasks", () => {
  runCases([
    { name: "a task reference that is not a ProcessTask path is task_ref_format", edit: ({ orders }) => void (elementById(orders, "Task_validate").SelectedTypeId = "/ProcessTask/not-a-guid/v1"), codes: ["task_ref_format"] },
    { name: "a task reference without a version is task_ref_format", edit: ({ orders }) => void (elementById(orders, "Task_validate").SelectedTypeId = `/ProcessTask/${TASK_GUID}/vX`), codes: ["task_ref_format"] },
    { name: "a null task reference on a TestTask is task_ref_format", edit: ({ orders }) => void (elementById(orders, "FrendsTestElementId").SelectedTypeId = null), codes: ["task_ref_format"] },
    { name: "an empty UsedTasksJson is used_task_missing", edit: ({ orders }) => void (orders.UsedTasksJson = []), codes: ["used_task_missing"] },
    { name: "an unreferenced UsedTasksJson entry is used_task_unused", edit: ({ orders }) => void (orders.UsedTasksJson as string[]).push(`/ProcessTask/${OTHER_GUID.toUpperCase()}/v1`), codes: ["used_task_unused"] },
    { name: "a malformed UsedTasksJson entry is task_ref_format", edit: ({ orders }) => void (orders.UsedTasksJson as string[]).push("bogus"), codes: ["task_ref_format"] },
    {
      name: "a different task version is both used_task_missing and used_task_unused",
      edit: ({ orders }) => void (orders.UsedTasksJson = [`/ProcessTask/${TASK_GUID.toUpperCase()}/v3`]),
      codes: ["used_task_missing", "used_task_unused"],
    },
    { name: "a task with no LinkedTasks entry is linked_task_missing", edit: ({ bundle }) => void delete linkedTasksOf(bundle)[ORDERS_GUID], codes: ["linked_task_missing"] },
    { name: "an empty LinkedTasks array is linked_task_missing", edit: ({ bundle }) => void (linkedTasksOf(bundle)[ORDERS_GUID] = []), codes: ["linked_task_missing"] },
    {
      name: "a LinkedTasks entry for another task is a linked_task_unused warning",
      edit: ({ bundle }) => void linkedTasksOf(bundle)[ORDERS_GUID]!.push({ ...cloneJson(linkedTasksOf(bundle)[ORDERS_GUID]![0]!), Id: OTHER_GUID }),
      codes: ["linked_task_unused"],
    },
    { name: "a LinkedTasks entry missing PackageId is linked_task_field", edit: ({ bundle }) => void delete linkedTasksOf(bundle)[ORDERS_GUID]![0]!.PackageId, codes: ["linked_task_field"] },
    { name: "an empty LinkedTasks Name is linked_task_field", edit: ({ bundle }) => void (linkedTasksOf(bundle)[ORDERS_GUID]![0]!.Name = ""), codes: ["linked_task_field"] },
    { name: "a numeric LinkedTasks PackageVersion is linked_task_field", edit: ({ bundle }) => void (linkedTasksOf(bundle)[ORDERS_GUID]![0]!.PackageVersion = 1), codes: ["linked_task_field"] },
    { name: "an extra LinkedTasks key is linked_task_field", edit: ({ bundle }) => void (linkedTasksOf(bundle)[ORDERS_GUID]![0]!.Extra = "x"), codes: ["linked_task_field"] },
    { name: "a LinkedTasks entry that is not an object is linked_task_field", edit: ({ bundle }) => void linkedTasksOf(bundle)[ORDERS_GUID]!.push(5 as unknown as Json), codes: ["linked_task_field"] },
    { name: "an empty LinkedTasks Id is linked_task_field and the task is missing", edit: ({ bundle }) => void (linkedTasksOf(bundle)[ORDERS_GUID]![0]!.Id = ""), codes: ["linked_task_field", "linked_task_missing"] },
    { name: "duplicate LinkedTasks entries are allowed", edit: ({ bundle }) => void linkedTasksOf(bundle)[ORDERS_GUID]!.push(cloneJson(linkedTasksOf(bundle)[ORDERS_GUID]![0]!)), codes: [] },
    { name: "a process with no tasks may have an empty LinkedTasks array", edit: ({ bundle }) => void (linkedTasksOf(bundle)[HEALTH_GUID] = []), codes: [] },
    {
      name: "task GUIDs compare case-insensitively",
      edit: ({ orders }) => {
        elementById(orders, "Task_validate").SelectedTypeId = `/ProcessTask/${TASK_GUID.toUpperCase()}/v2`;
        elementById(orders, "FrendsTestElementId").SelectedTypeId = `/ProcessTask/${TASK_GUID.toUpperCase()}/v2`;
        orders.UsedTasksJson = [`/ProcessTask/${TASK_GUID}/v2`];
      },
      codes: [],
    },
    {
      name: "a TestTask referencing another task needs it listed and linked like any other",
      edit: ({ orders }) => void (elementById(orders, "FrendsTestElementId").SelectedTypeId = `/ProcessTask/${OTHER_GUID}/v1`),
      codes: ["used_task_missing", "linked_task_missing"],
    },
  ]);

  it("does not require LinkedTasks for a process with no tasks", () => {
    const result = validateEdited(({ bundle }) => void delete linkedTasksOf(bundle)[HEALTH_GUID]);
    expect(result.issues).toEqual([]);
  });

  it("makes linked_task_unused a warning, so the result stays ok", () => {
    const result = validateEdited(({ bundle }) => void linkedTasksOf(bundle)[ORDERS_GUID]!.push({ ...cloneJson(linkedTasksOf(bundle)[ORDERS_GUID]![0]!), Id: OTHER_GUID }));
    expect(result.ok).toBe(true);
    expect(result.issues).toEqual([expect.objectContaining({ severity: "warning", code: "linked_task_unused" })]);
    expect(result.issues[0]!.message).toContain(OTHER_GUID);
  });

  it("names the element and the bad reference in task_ref_format", () => {
    const result = validateEdited(({ orders }) => void (elementById(orders, "Task_validate").SelectedTypeId = "/ProcessTask/not-a-guid/v1"));
    expect(result.issues[0]).toMatchObject({ path: "Processes[0].ElementParameters[2].SelectedTypeId" });
    expect(result.issues[0]!.message).toContain("Task_validate");
    expect(result.issues[0]!.message).toContain("not-a-guid");
  });
});

// ---------------------------------------------------------------------------------------------
// Rule 7: subprocess calls
// ---------------------------------------------------------------------------------------------

describe("rule 7: subprocess calls", () => {
  runCases([
    { name: "a call missing from UsedSubprocessesJson is used_subprocess_missing", edit: ({ orders }) => void (orders.UsedSubprocessesJson = {}), codes: ["used_subprocess_missing"] },
    { name: "a value other than __localCall is used_subprocess_value", edit: ({ orders }) => void ((orders.UsedSubprocessesJson as Json)[LOOKUP_GUID] = ["x"]), codes: ["used_subprocess_value"] },
    { name: "an empty list value is used_subprocess_value", edit: ({ orders }) => void ((orders.UsedSubprocessesJson as Json)[LOOKUP_GUID] = []), codes: ["used_subprocess_value"] },
    { name: "a doubled __localCall is used_subprocess_value", edit: ({ orders }) => void ((orders.UsedSubprocessesJson as Json)[LOOKUP_GUID] = ["__localCall", "__localCall"]), codes: ["used_subprocess_value"] },
    { name: "a UsedSubprocessesJson key no call uses is used_subprocess_unused", edit: ({ orders }) => void ((orders.UsedSubprocessesJson as Json)[OTHER_GUID] = ["__localCall"]), codes: ["used_subprocess_unused"] },
    { name: "a call with no LinkedSubProcess entry is linked_subprocess_missing", edit: ({ bundle }) => void delete linkedSubprocessesOf(bundle)[ORDERS_GUID], codes: ["linked_subprocess_missing"] },
    { name: "an empty LinkedSubProcess array is linked_subprocess_missing", edit: ({ bundle }) => void (linkedSubprocessesOf(bundle)[ORDERS_GUID] = []), codes: ["linked_subprocess_missing"] },
    {
      name: "a LinkedSubProcess entry nobody calls is a linked_subprocess_unused warning",
      edit: ({ bundle }) => void linkedSubprocessesOf(bundle)[ORDERS_GUID]!.push({ ...cloneJson(linkedSubprocessesOf(bundle)[ORDERS_GUID]![0]!), SubProcessGuid: OTHER_GUID }),
      codes: ["linked_subprocess_unused"],
    },
    { name: "a missing SubProcessName is linked_subprocess_field", edit: ({ bundle }) => void delete linkedSubprocessesOf(bundle)[ORDERS_GUID]![0]!.SubProcessName, codes: ["linked_subprocess_field"] },
    { name: "an empty SubProcessName is linked_subprocess_field", edit: ({ bundle }) => void (linkedSubprocessesOf(bundle)[ORDERS_GUID]![0]!.SubProcessName = ""), codes: ["linked_subprocess_field"] },
    { name: "a ManualTriggersJson that is a JSON object is linked_subprocess_field", edit: ({ bundle }) => void (linkedSubprocessesOf(bundle)[ORDERS_GUID]![0]!.ManualTriggersJson = "{}"), codes: ["linked_subprocess_field"] },
    { name: "an unparseable ManualTriggersJson is linked_subprocess_field", edit: ({ bundle }) => void (linkedSubprocessesOf(bundle)[ORDERS_GUID]![0]!.ManualTriggersJson = "nope"), codes: ["linked_subprocess_field"] },
    { name: "a non-string ManualTriggersJson is linked_subprocess_field", edit: ({ bundle }) => void (linkedSubprocessesOf(bundle)[ORDERS_GUID]![0]!.ManualTriggersJson = []), codes: ["linked_subprocess_field"] },
    { name: "an extra LinkedSubProcess key is linked_subprocess_field", edit: ({ bundle }) => void (linkedSubprocessesOf(bundle)[ORDERS_GUID]![0]!.Extra = 1), codes: ["linked_subprocess_field"] },
    { name: "a LinkedSubProcess entry that is not an object is linked_subprocess_field", edit: ({ bundle }) => void linkedSubprocessesOf(bundle)[ORDERS_GUID]!.push(null as unknown as Json), codes: ["linked_subprocess_field"] },
    {
      name: "a call whose SelectedTypeId is not a GUID is subprocess_ref_format",
      edit: ({ orders }) => void (elementById(orders, CALL_ID).SelectedTypeId = "not-a-guid"),
      codes: ["subprocess_ref_format", "used_subprocess_unused", "linked_subprocess_unused"],
    },
    {
      name: "subprocess GUIDs compare case-insensitively",
      edit: ({ orders }) => void (elementById(orders, CALL_ID).SelectedTypeId = LOOKUP_GUID.toUpperCase()),
      codes: [],
    },
    { name: "a process with no calls may have no LinkedSubProcess key", edit: ({ bundle }) => void delete linkedSubprocessesOf(bundle)[HEALTH_GUID], codes: [] },
  ]);

  it("names the subprocess in the message", () => {
    const result = validateEdited(({ orders }) => void (orders.UsedSubprocessesJson = {}));
    expect(result.issues[0]!.message).toContain(LOOKUP_GUID);
  });
});

// ---------------------------------------------------------------------------------------------
// Rule 8: environment variables
// ---------------------------------------------------------------------------------------------

describe("rule 8: environment variables", () => {
  runCases([
    { name: "a used variable that is not required is env_not_required", edit: ({ orders }) => void (orders.RequiredEnvironmentVariables = ["Demo.BaseUrl"]), codes: ["env_not_required"] },
    { name: "no required variables at all is env_not_required", edit: ({ orders }) => void (orders.RequiredEnvironmentVariables = []), codes: ["env_not_required"] },
    { name: "a required variable nobody uses is env_required_unused", edit: ({ orders }) => void (orders.RequiredEnvironmentVariables as string[]).push("Demo.Unused"), codes: ["env_required_unused"] },
    {
      name: "a variable used deep inside a header list is found",
      edit: ({ orders }) => {
        const result = parametersOf(orders, "EndEvent_ok").httpResult as Json;
        (result.httpHeaders as Json[]).push({ Key: { mode: "text", value: "X-Other" }, Value: { mode: "csharp", value: '"#env.Demo.Deep"' } });
      },
      codes: ["env_not_required"],
    },
    {
      name: "a variable in a plain string parameter is found",
      edit: ({ orders }) => void (parametersOf(orders, "Activity_baseUrl").variableName = "#env.Demo.Plain"),
      codes: ["env_not_required"],
    },
    {
      name: "two references in one string both count",
      edit: ({ orders }) => {
        parametersOf(orders, "Activity_baseUrl").variableExpression = { mode: "csharp", value: '"#env.Demo.BaseUrl" + "#env.Demo.Token"' };
        parametersOf(orders, CALL_ID).token = { mode: "csharp", value: '""' };
      },
      codes: [],
    },
    {
      name: "a variable in the trigger configuration (the Start's Parameters) counts",
      edit: ({ health }) => {
        parametersOf(health, "StartEvent_health").allowedOrigins = "#env.Demo.Spec";
        triggersOf(health)[0]!.config = cloneJson(parametersOf(health, "StartEvent_health"));
      },
      codes: ["env_not_required"],
    },
    {
      name: "an openApiDocument in YAML is openapi_document (T091)",
      edit: ({ health }) => {
        parametersOf(health, "StartEvent_health").openApiDocument = "openapi: 3.0.1\npaths: {}\n";
        triggersOf(health)[0]!.config = cloneJson(parametersOf(health, "StartEvent_health"));
      },
      codes: ["openapi_document"],
    },
    {
      name: "an openApiDocument without the trigger's route is openapi_document (T091)",
      edit: ({ health }) => {
        parametersOf(health, "StartEvent_health").openApiDocument = JSON.stringify({ openapi: "3.0.1", paths: { "/other": { get: {} } } });
        triggersOf(health)[0]!.config = cloneJson(parametersOf(health, "StartEvent_health"));
      },
      codes: ["openapi_document"],
    },
    {
      name: "text outside Parameters is not scanned",
      edit: ({ orders }) => void (elementById(orders, "Gateway_found").Name = "uses #env.Demo.Elsewhere"),
      codes: [],
    },
  ]);

  it("names the variable in the message", () => {
    const result = validateEdited(({ orders }) => void (orders.RequiredEnvironmentVariables = ["Demo.BaseUrl"]));
    expect(result.issues[0]!.message).toContain("#env.Demo.Token");
    expect(result.issues[0]!.path).toBe("Processes[0].RequiredEnvironmentVariables");
  });

  it("keeps working across many validations (no shared regex state)", () => {
    for (let round = 0; round < 3; round++) expect(validateText(referenceBundle()).issues).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------
// Rule 9: triggers
// ---------------------------------------------------------------------------------------------

describe("rule 9: triggers", () => {
  runCases([
    { name: "no trigger for an HttpApiTrigger Start is trigger_missing", edit: ({ orders }) => void (orders.TriggersJson = []), codes: ["trigger_missing"] },
    { name: "two triggers for one Start is trigger_missing", edit: ({ orders }) => void triggersOf(orders).push(cloneJson(triggersOf(orders)[0]!)), codes: ["trigger_missing"] },
    { name: "a trigger with another id is trigger_missing and an orphan", edit: ({ orders }) => void (triggersOf(orders)[0]!.id = "StartEvent_other"), codes: ["trigger_missing", "trigger_mismatch"] },
    { name: "a trigger missing a key is trigger_keys", edit: ({ orders }) => void delete triggersOf(orders)[0]!.name, codes: ["trigger_keys"] },
    { name: "a trigger missing config is trigger_keys", edit: ({ orders }) => void delete triggersOf(orders)[0]!.config, codes: ["trigger_keys"] },
    { name: "a trigger with an extra key is trigger_keys", edit: ({ orders }) => void (triggersOf(orders)[0]!.extra = true), codes: ["trigger_keys"] },
    { name: "a trigger entry that is not an object is trigger_keys", edit: ({ orders }) => void triggersOf(orders).push(5 as unknown as Json), codes: ["trigger_keys"] },
    { name: "a trigger config that differs is trigger_mismatch", edit: ({ orders }) => void ((triggersOf(orders)[0]!.config as Json).basePath = "/other"), codes: ["trigger_mismatch"] },
    { name: "a trigger config with an extra key is trigger_mismatch", edit: ({ orders }) => void ((triggersOf(orders)[0]!.config as Json).extra = 1), codes: ["trigger_mismatch"] },
    { name: "a trigger name that differs is trigger_mismatch", edit: ({ orders }) => void (triggersOf(orders)[0]!.name = "Renamed"), codes: ["trigger_mismatch"] },
    { name: "shouldNotLogParameters false is trigger_mismatch", edit: ({ orders }) => void (triggersOf(orders)[0]!.shouldNotLogParameters = false), codes: ["trigger_mismatch"] },
    { name: "a different $type is trigger_mismatch and unverified_trigger", edit: ({ orders }) => void (triggersOf(orders)[0]!.$type = "OtherTrigger"), codes: ["trigger_mismatch", "unverified_trigger"] },
    {
      name: "a trigger for an unknown Start type is only an unverified_trigger warning",
      edit: ({ orders }) => {
        elementById(orders, "StartEvent_orders").SelectedTypeId = "TimerTrigger";
        triggersOf(orders)[0]!.$type = "TimerTrigger";
      },
      codes: ["unverified_trigger"],
    },
    {
      name: "an HttpApiTrigger trigger for no Start is trigger_mismatch",
      edit: ({ orders }) => void triggersOf(orders).push({ ...cloneJson(triggersOf(orders)[0]!), id: "StartEvent_nowhere" }),
      codes: ["trigger_mismatch"],
    },
    {
      name: "key order in the trigger config does not matter",
      edit: ({ orders }) => {
        const config = triggersOf(orders)[0]!.config as Json;
        triggersOf(orders)[0]!.config = Object.fromEntries(Object.entries(config).reverse());
      },
      codes: [],
    },
    { name: "a Start that is not an HttpApiTrigger needs no trigger", edit: ({ orders }) => { elementById(orders, "StartEvent_orders").SelectedTypeId = "ManualTrigger"; orders.TriggersJson = []; }, codes: [] },
  ]);

  it("makes unverified_trigger a warning, so the result stays ok", () => {
    const result = validateEdited(({ orders }) => {
      elementById(orders, "StartEvent_orders").SelectedTypeId = "TimerTrigger";
      triggersOf(orders)[0]!.$type = "TimerTrigger";
    });
    expect(result.ok).toBe(true);
    expect(result.issues[0]).toMatchObject({ severity: "warning", path: "Processes[0].TriggersJson[0].$type" });
  });

  it("points at the trigger field in the path", () => {
    const result = validateEdited(({ orders }) => void (triggersOf(orders)[0]!.name = "Renamed"));
    expect(result.issues[0]).toMatchObject({ code: "trigger_mismatch", path: "Processes[0].TriggersJson[0].name" });
    expect(result.issues[0]!.message).toContain("StartEvent_orders");
  });
});

// ---------------------------------------------------------------------------------------------
// Rule 10: promoted results
// ---------------------------------------------------------------------------------------------

describe("rule 10: promoted results", () => {
  runCases([
    { name: "an empty list is promoted_mismatch", edit: ({ orders }) => void (orders.PromotedResultVariablesJson = []), codes: ["promoted_mismatch"] },
    { name: "a wrong order is promoted_mismatch", edit: ({ orders }) => void (orders.PromotedResultVariablesJson = ["lookup", "validation", "baseUrl"]), codes: ["promoted_mismatch"] },
    { name: "an extra name is promoted_mismatch", edit: ({ orders }) => void (orders.PromotedResultVariablesJson as string[]).push("extra"), codes: ["promoted_mismatch"] },
    { name: "a PromoteResultAs missing from the list is promoted_mismatch", edit: ({ orders }) => void (elementById(orders, "Gateway_found").PromoteResultAs = "decision"), codes: ["promoted_mismatch"] },
    { name: "a cleared PromoteResultAs is promoted_mismatch", edit: ({ orders }) => void (elementById(orders, "Task_validate").PromoteResultAs = null), codes: ["promoted_mismatch"] },
    { name: "the health process lists nothing", edit: ({ health }) => void (health.PromotedResultVariablesJson = ["x"]), codes: ["promoted_mismatch"] },
  ]);

  it("compares in element order", () => {
    const result = validateEdited(({ orders }) => void (orders.PromotedResultVariablesJson = ["validation", "baseUrl", "lookup"]));
    expect(result.issues[0]).toMatchObject({ code: "promoted_mismatch", path: "Processes[0].PromotedResultVariablesJson" });
  });
});

// ---------------------------------------------------------------------------------------------
// Rule 11: parameter values
// ---------------------------------------------------------------------------------------------

describe("rule 11: parameter values", () => {
  const toggleOf = (ctx: Ctx) => ((parametersOf(ctx.orders, "Task_validate").options as Json).ThrowOnInvalid as Json);
  const selectOf = (ctx: Ctx) => ((parametersOf(ctx.orders, "Task_validate").options as Json).Mode as Json);
  const integerOf = (ctx: Ctx) => ((parametersOf(ctx.orders, "Task_validate").options as Json).Retries as Json);

  runCases([
    { name: "an empty toggle is param_value", edit: (ctx) => void (toggleOf(ctx).value = ""), codes: ["param_value"] },
    { name: "a toggle of 'yes' is param_value", edit: (ctx) => void (toggleOf(ctx).value = "yes"), codes: ["param_value"] },
    { name: "a numeric toggle is param_value", edit: (ctx) => void (toggleOf(ctx).value = 1), codes: ["param_value"] },
    { name: "a null toggle is param_value", edit: (ctx) => void (toggleOf(ctx).value = null), codes: ["param_value"] },
    { name: "a toggle of 'TRUE' is fine", edit: (ctx) => void (toggleOf(ctx).value = "TRUE"), codes: [] },
    { name: "a toggle of 'False' is fine", edit: (ctx) => void (toggleOf(ctx).value = "False"), codes: [] },
    { name: "a boolean false toggle is fine", edit: (ctx) => void (toggleOf(ctx).value = false), codes: [] },
    { name: "an empty select is param_value", edit: (ctx) => void (selectOf(ctx).value = ""), codes: ["param_value"] },
    { name: "a null select is param_value", edit: (ctx) => void (selectOf(ctx).value = null), codes: ["param_value"] },
    { name: "a numeric select is param_value", edit: (ctx) => void (selectOf(ctx).value = 3), codes: ["param_value"] },
    { name: "text in an integer is param_value", edit: (ctx) => void (integerOf(ctx).value = "abc"), codes: ["param_value"] },
    { name: "an empty integer is param_value", edit: (ctx) => void (integerOf(ctx).value = ""), codes: ["param_value"] },
    { name: "a blank integer is param_value", edit: (ctx) => void (integerOf(ctx).value = "  "), codes: ["param_value"] },
    { name: "a null integer is param_value", edit: (ctx) => void (integerOf(ctx).value = null), codes: ["param_value"] },
    { name: "a boolean integer is param_value", edit: (ctx) => void (integerOf(ctx).value = true), codes: ["param_value"] },
    { name: "an out-of-range integer text is param_value", edit: (ctx) => void (integerOf(ctx).value = "1e999"), codes: ["param_value"] },
    { name: "an integer number is fine", edit: (ctx) => void (integerOf(ctx).value = 12), codes: [] },
    { name: "an integer numeric string is fine", edit: (ctx) => void (integerOf(ctx).value = "-12"), codes: [] },
    {
      name: "empty csharp, text and json values are fine",
      edit: (ctx) => {
        const input = parametersOf(ctx.orders, "Task_validate").input as Json;
        (input.Payload as Json).value = "";
        (input.Schema as Json).value = "";
        ((parametersOf(ctx.orders, "EndEvent_ok").httpResult as Json).httpContentType as Json).value = "";
      },
      codes: [],
    },
    { name: "an unknown mode is an unknown_mode warning", edit: (ctx) => void (toggleOf(ctx).mode = "weird"), codes: ["unknown_mode"] },
    { name: "a non-string mode is an unknown_mode warning", edit: (ctx) => void (toggleOf(ctx).mode = 5), codes: ["unknown_mode"] },
    { name: "an object with an extra key is not a parameter value", edit: (ctx) => { toggleOf(ctx).value = "yes"; toggleOf(ctx).extra = 1; }, codes: [] },
    {
      name: "a parameter value inside a header list is checked",
      edit: ({ orders }) => {
        const headers = (parametersOf(orders, "EndEvent_ok").httpResult as Json).httpHeaders as Json[];
        headers[0]!.Key = { mode: "toggle", value: "maybe" };
      },
      codes: ["param_value"],
    },
  ]);

  it("points at the parameter in the path and names the element", () => {
    const result = validateEdited((ctx) => void (toggleOf(ctx).value = ""));
    expect(result.issues).toHaveLength(1);
    expect(result.issues[0]).toMatchObject({
      code: "param_value",
      path: "Processes[0].ElementParameters[2].Parameters.options.ThrowOnInvalid.value",
    });
    expect(result.issues[0]!.message).toContain("Task_validate");
  });

  it("keeps ok true for an unknown mode", () => {
    expect(validateEdited((ctx) => void (toggleOf(ctx).mode = "weird")).ok).toBe(true);
  });
});

// ---------------------------------------------------------------------------------------------
// Rule 12: round trip
// ---------------------------------------------------------------------------------------------

describe("rule 12: round trip", () => {
  it("flags a number JSON cannot hold at the top level", () => {
    const text = JSON.stringify(referenceBundle()).replace('"MajorVersion":1', '"MajorVersion":1e999');
    expect(text).toContain("1e999");
    const result = validateFrendsBundle(text);
    expect(codesOf(result)).toEqual(["field_type", "roundtrip"]);
    expect(result.issues.find((issue) => issue.code === "roundtrip")).toMatchObject({ path: "Processes[0].MajorVersion" });
  });

  it("flags a number JSON cannot hold inside a nested JSON string", () => {
    const result = validateEdited(({ orders }) => {
      orders.ElementParameters = JSON.stringify(elementsOf(orders)).replace('"returnType":"string"', '"returnType":"string","limit":1e999');
    });
    expectCodes(result, ["roundtrip"]);
    expect(result.issues[0]!.path).toBe("Processes[0].ElementParameters[1].Parameters.limit");
  });

  it("flags it inside a LinkedSubProcess ManualTriggersJson too", () => {
    const result = validateEdited(({ bundle }) => void (linkedSubprocessesOf(bundle)[ORDERS_GUID]![0]!.ManualTriggersJson = "[1e999]"));
    expect(codesOf(result)).toEqual(["roundtrip"]);
    expect(result.issues[0]!.path).toBe(`LinkedSubProcess.${ORDERS_GUID}[0].ManualTriggersJson[0]`);
  });

  it("reports at most a handful of differences", () => {
    const many = Array.from({ length: 12 }, () => "1e999").join(",");
    const result = validateEdited(({ orders }) => void (orders.ManualTriggerJson = `[${many}]`));
    const roundtrips = result.issues.filter((issue) => issue.code === "roundtrip");
    expect(roundtrips.length).toBeGreaterThan(0);
    expect(roundtrips.length).toBeLessThanOrEqual(5);
  });

  it.each(["-0", "0.1", "12345678901234567890", "1e-7", "[]", "{}", '"text"', "null", "true"])("accepts the nested value %s", (literal) => {
    const result = validateEdited(({ orders }) => {
      orders.ElementParameters = JSON.stringify(elementsOf(orders)).replace('"returnType":"string"', `"returnType":"string","limit":${literal}`);
    });
    expect(result.issues).toEqual([]);
  });

  it("holds for nested strings with unicode and escapes", () => {
    const result = validateEdited(({ orders }) => void (orders.Description = 'line\n"quoted" äö 😀'));
    expect(result.issues).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------
// Never throws
// ---------------------------------------------------------------------------------------------

describe("never throws", () => {
  const texts = [
    "",
    "null",
    "[]",
    "42",
    '"x"',
    "{}",
    '{"Processes":[null]}',
    '{"Processes":[1,"a",[]]}',
    '{"Processes":[{}]}',
    '{"Version":"Acc41","LinkedTasks":{"a":[null,1]},"LinkedSubProcess":{"a":[[],{}]},"Processes":[{"ElementParameters":"[null,1,[],{\\"Id\\":5}]"}]}',
    '{"Version":"Acc41","LinkedTasks":{},"LinkedSubProcess":{},"Processes":[{"UniqueIdentifier":5,"ElementParameters":"[{\\"Id\\":\\"a\\",\\"Type\\":0,\\"SelectedTypeId\\":\\"HttpApiTrigger\\",\\"Parameters\\":null}]","TriggersJson":"[null,5,{}]","Bpmn":5}]}',
    "﻿{}",
  ];

  /** The top-level catch turns a crash into internal_error, so an unguarded access shows up as that code. */
  function expectNoCrash(result: BundleValidation): void {
    expect(Array.isArray(result.issues)).toBe(true);
    expect(codesOf(result)).not.toContain("internal_error");
  }

  it.each(texts)("returns a result without crashing for %j", (text) => {
    const result = validateFrendsBundle(text);
    expectNoCrash(result);
    expect(result.ok).toBe(false);
    expect(result.issues.length).toBeGreaterThan(0);
    expect(Number.isInteger(result.processCount)).toBe(true);
  });

  const wrongValues: unknown[] = [null, 42, "x", true, [], {}, [1, null], { a: 1 }, -0, 1.5];

  it("survives every process key holding every kind of wrong value", () => {
    for (const key of PROCESS_KEYS) {
      for (const wrong of wrongValues) {
        expectNoCrash(validateEdited(({ orders }) => void (orders[key] = wrong)));
      }
    }
  });

  it("survives every element key holding every kind of wrong value", () => {
    for (const key of ELEMENT_KEYS) {
      for (const wrong of wrongValues) {
        expectNoCrash(
          validateEdited(({ orders }) => {
            for (const element of elementsOf(orders)) element[key] = wrong;
          }),
        );
      }
    }
  });

  it("survives every trigger, linked task and linked subprocess key holding a wrong value", () => {
    for (const wrong of wrongValues) {
      for (const key of ["$type", "config", "name", "id", "shouldNotLogParameters"]) {
        expectNoCrash(validateEdited(({ orders }) => void (triggersOf(orders)[0]![key] = wrong)));
      }
      for (const key of ["Id", "PackageId", "PackageVersion", "Name", "FrameworkIdentifier"]) {
        expectNoCrash(validateEdited(({ bundle }) => void (linkedTasksOf(bundle)[ORDERS_GUID]![0]![key] = wrong)));
      }
      for (const key of ["SubProcessName", "SubProcessGuid", "ManualTriggersJson"]) {
        expectNoCrash(validateEdited(({ bundle }) => void (linkedSubprocessesOf(bundle)[ORDERS_GUID]![0]![key] = wrong)));
      }
    }
  });

  it("turns a stack overflow on pathologically deep nesting into an internal_error result", () => {
    const depth = 100_000;
    const deep = "[".repeat(depth) + "]".repeat(depth);
    const result = validateEdited(({ orders }) => {
      orders.ElementParameters = JSON.stringify(elementsOf(orders)).replace('"returnType":"string"', `"returnType":"string","limit":${deep}`);
    });
    expect(result.ok).toBe(false);
    expect(result.issues).toEqual([
      expect.objectContaining({ severity: "error", code: "internal_error", path: "$", message: expect.stringContaining("Validator failed") as string }),
    ]);
  });
});

// ---------------------------------------------------------------------------------------------
// parseBundleDeep
// ---------------------------------------------------------------------------------------------

describe("parseBundleDeep", () => {
  it("parses every nested JSON string", () => {
    const deep = parseBundleDeep(JSON.stringify(referenceBundle()))!;
    const [orders] = deep.Processes as Json[];
    expect(Array.isArray(orders!.ElementParameters)).toBe(true);
    expect(Array.isArray(orders!.TriggersJson)).toBe(true);
    expect(Array.isArray(orders!.ManualTriggerJson)).toBe(true);
    expect(Array.isArray(orders!.UsedTasksJson)).toBe(true);
    expect(orders!.UsedSubprocessesJson).toEqual({ [LOOKUP_GUID]: ["__localCall"] });
    expect(orders!.PromotedResultVariablesJson).toEqual(["baseUrl", "validation", "lookup"]);
    expect(typeof orders!.Bpmn).toBe("string");
    expect((deep.LinkedSubProcess as Record<string, Json[]>)[ORDERS_GUID]![0]!.ManualTriggersJson).toEqual([]);
  });

  it("leaves a string that does not parse as it is", () => {
    const bundle = referenceBundle();
    (bundle.Processes as Json[])[0]!.TriggersJson = "nope";
    const deep = parseBundleDeep(JSON.stringify(bundle))!;
    expect(((deep.Processes as Json[])[0]!).TriggersJson).toBe("nope");
  });

  it.each(["", "not json", "[]", "null", "42"])("returns null for %j", (text) => {
    expect(parseBundleDeep(text)).toBeNull();
  });

  it("does not change the input", () => {
    const text = JSON.stringify(referenceBundle());
    parseBundleDeep(text);
    expect(text).toBe(JSON.stringify(referenceBundle()));
  });
});

// ---------------------------------------------------------------------------------------------
// Codes
// ---------------------------------------------------------------------------------------------

describe("ISSUE_CODES", () => {
  it("has the contract's severities", () => {
    const warnings = Object.entries(ISSUE_CODES)
      .filter(([, severity]) => severity === "warning")
      .map(([code]) => code)
      .sort();
    expect(warnings).toEqual(["linked_subprocess_unused", "linked_task_unused", "unknown_mode", "unverified_trigger"]);
    for (const severity of Object.values(ISSUE_CODES)) expect(["error", "warning"]).toContain(severity);
  });

  it("has a test for every code that can be triggered", () => {
    // Codes exercised by the table cases above (collected while the tests were registered), plus the
    // three that have dedicated tests: not_json (rule 1), roundtrip (rule 12), internal_error (never throws).
    const covered = new Set([...TABLE_CODES, "not_json", "roundtrip", "internal_error"]);
    expect(Object.keys(ISSUE_CODES).filter((code) => !covered.has(code))).toEqual([]);
  });
});
