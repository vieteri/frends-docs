/* eslint-disable @typescript-eslint/no-explicit-any -- exports are read as loose JSON, as the archive stores them */
import { describe, expect, it } from "vitest";
import { MAX_PORT_EDITS, MAX_PORT_EDIT_VALUE, NO_ENDPOINT, PORT_EDIT_FIELDS, type PortEdit, type PortTarget } from "./apiTypes";
import { buildBundle, parseFrendsUpload } from "./frendsBundle";
import { referenceBundle } from "./frendsReferenceFixture";
import { validateFrendsBundle } from "./frendsValidate";
import { applyPort, portOutline } from "./processPort";

type Json = Record<string, any>;

const NEW_GUID = "11111111-2222-4333-8444-555555555555";
/** A genuine-shaped OpenAPI document (JSON) with the target operation (T091). */
const OPENAPI = JSON.stringify({ openapi: "3.0.1", info: { title: "Sample", version: "1.0.0" }, servers: [{ url: "https://api.example.com/api/v1/sample" }], paths: { "/ported/{id}": { post: { responses: { "200": { description: "OK" } } } } } }, null, 2);

const target: PortTarget = {
  name: "Sample Port",
  description: "Ported sample endpoint.",
  method: "POST",
  basePath: "/api/v1/sample",
  path: "/ported/{id}",
  openApiDocument: OPENAPI,
  uniqueIdentifier: NEW_GUID,
  modified: "2026-12-02T10:00:00.000",
};
const ROUTE = "/api/v1/sample/ported/{id}";

// ---------------------------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------------------------

function deepFreeze<T>(value: T): T {
  if (typeof value === "object" && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}

/** The synthetic reference bundle read the way the archive stores it: one single export per process. */
function referenceSingles(): { bundle: Json; orders: Json; health: Json } {
  const bundle = referenceBundle() as Json;
  const parsed = parseFrendsUpload(JSON.stringify(bundle));
  if (!parsed.ok) throw new Error("fixture does not parse");
  const [orders, health] = parsed.processes.map((process) => JSON.parse(process.processJson) as Json);
  return { bundle, orders: orders!, health: health! };
}

function errorsOf(processJson: string) {
  return validateFrendsBundle(buildBundle([processJson])).issues.filter((issue) => issue.severity === "error");
}

function edit(elementId: string, field: PortEdit["field"], value: string, extra: Partial<PortEdit> = {}): PortEdit {
  return { elementId, field, value, reason: `because ${field}`, ...extra };
}

function elementOf(single: Json, id: string): Json {
  const found = (single.elementParameters as Json[]).find((element) => element.id === id);
  if (found === undefined) throw new Error(`no element ${id}`);
  return found;
}

/** A hand-built single export with what the reference bundle lacks: an HTTP task, a numeric status code, odd BPMN tags. */
function syntheticSingle(overrides: Json = {}): Json {
  const slot = (mode: string, value: unknown) => ({ mode, value });
  const bpmn = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<bpmn2:definitions xmlns:bpmn2="http://www.omg.org/spec/BPMN/20100524/MODEL" id="d">',
    '<!-- <bpmn2:task id="Task_call" name="commented out"> -->',
    '<bpmn2:process id="Process_1">',
    "<bpmn2:startEvent id='Start_1' name='old route'><bpmn2:outgoing>f1</bpmn2:outgoing></bpmn2:startEvent>",
    '<bpmn2:scriptTask id="Expr_noexpr" name="Map"><bpmn2:incoming>f1</bpmn2:incoming></bpmn2:scriptTask>',
    '<bpmn2:task id="Task_call"><bpmn2:incoming>f2</bpmn2:incoming></bpmn2:task>',
    '<bpmn2:callActivity\n  id="Activity_{x}/a.b+c"\n  name="Old call"\n  isForCompensation="false">',
    "</bpmn2:callActivity>",
    '<bpmn2:exclusiveGateway id="Decision_1" name="Big &gt; small" />',
    '<bpmn2:endEvent id="Return_num" name="Done" />',
    '<bpmn2:sequenceFlow id="f1" sourceRef="Start_1" targetRef="Expr_noexpr" />',
    "</bpmn2:process>",
    '<bpmndi:BPMNDiagram id="dg"><bpmndi:BPMNPlane id="pl" bpmnElement="Process_1">',
    '<bpmndi:BPMNShape id="Task_call_di" bpmnElement="Task_call" />',
    "</bpmndi:BPMNPlane></bpmndi:BPMNDiagram></bpmn2:definitions>",
  ].join("\n");
  const element = (id: string, type: string, extra: Json = {}): Json => ({
    id,
    type,
    parameters: {},
    selectedTypeId: null,
    promoteResultAs: null,
    name: null,
    description: null,
    ...extra,
  });
  return {
    name: "Base process",
    description: "The base.",
    uniqueIdentifier: "99999999-8888-4777-8666-555555555555",
    version: 7,
    majorVersion: 3,
    minorVersion: 4,
    assemblyName: "Base_Assembly",
    packageId: "base.package",
    packageVersion: "3.4.7.0",
    graphJson: "{}",
    modifier: "someone",
    frendsVersion: "5.4.0.0",
    targetFramework: "net8.0",
    tags: ["keep"],
    triggers: [{ $type: "HttpTrigger", id: "Start_1" }],
    linkedSubprocesses: [{ name: "Helper process", uniqueIdentifier: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee", manualTriggersJson: "[]" }],
    bpmn,
    elementParameters: [
      element("Start_1", "Start", {
        parameters: { routeTemplate: "old", httpMethod: "GET", references: ["data"] },
        selectedTypeId: "HttpTrigger",
        name: "old route",
      }),
      element("Expr_noexpr", "Expression", { parameters: { variableName: "v1" }, name: "Map" }),
      element("Task_call", "Task", {
        parameters: {
          input: { Url: slot("csharp", '"https://example.test/a"'), Method: slot("select", "GET"), Message: slot("csharp", "null") },
        },
        selectedTypeId: "/ProcessTask/00000000-0000-4000-8000-0000000000aa/v1",
      }),
      element("Task_plain", "Task", {
        parameters: { input: { Payload: slot("csharp", "1") } },
        selectedTypeId: "/ProcessTask/00000000-0000-4000-8000-0000000000bb/v1",
        name: "Plain task",
      }),
      element("Task_nomsg", "Task", {
        parameters: { input: { Url: slot("csharp", '"https://example.test/b"'), Method: slot("select", "POST") } },
        selectedTypeId: "/ProcessTask/00000000-0000-4000-8000-0000000000aa/v1",
        name: "No message",
      }),
      element("Decision_1", "Decision", {
        parameters: { expression: slot("csharp", "first line\n   second   line") },
        name: "Big > small",
      }),
      element("Return_num", "Return", {
        parameters: {
          httpResult: { httpStatusCode: slot("integer", 200), httpContent: slot("csharp", '"ok"'), httpContentType: slot("text", "application/json") },
        },
        selectedTypeId: "HttpResult",
        name: "Done",
      }),
      element("Throw_expr", "Throw", {
        parameters: { httpResult: { httpStatusCode: slot("csharp", "#var.code"), httpContent: slot("csharp", '"x"') } },
        selectedTypeId: "HttpResult",
      }),
      element("Return_bare", "Return", { name: "Bare end" }),
      element("Activity_{x}/a.b+c", "CallActivity", {
        parameters: {
          a: slot("csharp", "1"),
          flag: slot("toggle", true),
          count: slot("integer", 3),
          mode: slot("select", "fast"),
          plain: "not a slot",
        },
        selectedTypeId: "AAAAAAAA-BBBB-4CCC-8DDD-EEEEEEEEEEEE",
        name: "Old call",
      }),
      element("Call_noargs", "CallActivity", { selectedTypeId: "ffffffff-0000-4000-8000-000000000000" }),
      element("Sub_1", "SubProcess", { name: "A scope" }),
      element("Flow_1", "ConditionBranch", { name: "Yes" }),
      element("SubStart", "SubProcessStartNode"),
      element("FrendsTestElementId", "TestTask"),
    ],
    ...overrides,
  };
}

// ---------------------------------------------------------------------------------------------
// S1 — the port itself
// ---------------------------------------------------------------------------------------------

describe("applyPort with no edits (S1)", () => {
  const { orders } = referenceSingles();
  const before = JSON.stringify(orders);
  const result = applyPort(deepFreeze(structuredClone(orders)), target, []);
  const ported = JSON.parse(result.processJson) as Json;

  it("validates with zero errors", () => {
    expect(errorsOf(result.processJson)).toEqual([]);
    expect(result.applied).toEqual([]);
    expect(result.rejected).toEqual([]);
  });

  it("gives the copy a new identity and drops the base's build and package fields", () => {
    expect(ported.uniqueIdentifier).toBe(NEW_GUID);
    expect(ported.name).toBe("Sample Port");
    expect(ported.description).toBe("Ported sample endpoint.");
    expect([ported.version, ported.majorVersion, ported.minorVersion]).toEqual([1, 0, 1]);
    expect(ported.modified).toBe("2026-12-02T10:00:00.000");
    expect(ported.modifier).toBe("frends-docs");
    for (const key of ["assemblyName", "packageId", "packageVersion", "graphJson"]) expect(ported).not.toHaveProperty(key);
    expect(ported.triggers).toEqual([]);
    expect(ported.frendsVersion).toBe(orders.frendsVersion);
    expect(ported.processExecutionVersion).toBe(orders.processExecutionVersion);
    expect(ported.targetFramework).toBe(orders.targetFramework);
    expect(ported.tags).toEqual(orders.tags);
    expect(ported.linkedTasks).toEqual(orders.linkedTasks);
    expect(ported.linkedSubprocesses).toEqual(orders.linkedSubprocesses);
  });

  it("retargets the HTTP API Start: route, method, base path, OpenAPI document and name", () => {
    const start = elementOf(ported, "StartEvent_orders");
    expect(start.parameters.routeTemplate).toBe("api/v1/sample/ported/{id}");
    expect(start.parameters.httpMethod).toBe("POST");
    expect(start.parameters.basePath).toBe("/api/v1/sample");
    expect(start.parameters.openApiDocument).toBe(OPENAPI);
    expect(start.name).toBe(ROUTE);
    // The rest of the trigger config is the base's.
    const baseStart = elementOf(orders, "StartEvent_orders");
    expect({ ...start.parameters, routeTemplate: 0, httpMethod: 0, basePath: 0, openApiDocument: 0 }).toEqual({
      ...baseStart.parameters,
      routeTemplate: 0,
      httpMethod: 0,
      basePath: 0,
      openApiDocument: 0,
    });
  });

  it("writes the route into the BPMN start event and changes nothing else in the BPMN", () => {
    const oldTag = '<bpmn2:startEvent id="StartEvent_orders" name="HTTP API trigger">';
    expect(orders.bpmn).toContain(oldTag);
    expect(ported.bpmn).toBe((orders.bpmn as string).replace(oldTag, `<bpmn2:startEvent id="StartEvent_orders" name="${ROUTE}">`));
  });

  it("keeps every element id, in the same order, and leaves every element but the Start unchanged", () => {
    const ids = (single: Json) => (single.elementParameters as Json[]).map((element) => element.id);
    expect(ids(ported)).toEqual(ids(orders));
    for (const element of ported.elementParameters as Json[]) {
      if (element.id !== "StartEvent_orders") expect(element).toEqual(elementOf(orders, element.id));
    }
  });

  it("never changes its input", () => {
    expect(JSON.stringify(orders)).toBe(before);
    expect(result.processJson).not.toBe(before);
  });

  it("lists the copy's steps: not the Start, flows, or the test task", () => {
    expect(result.steps.map((step) => step.name)).toEqual([
      "Build base URL",
      "Check order",
      "Look up order",
      "Order found > 0?",
      "Return order",
      "Order not found",
      "Return error",
    ]);
    expect(result.steps.map((step) => step.kind)).toEqual(["mapping", "step", "subprocess", "step", "step", "step", "step"]);
    expect(result.steps[2]!.subprocess).toEqual({ name: "Demo Lookup Helper", uniqueIdentifier: "00000000-0000-4000-8000-000000000003" });
    expect(result.steps[0]).not.toHaveProperty("mappings");
    expect(result.steps[0]).not.toHaveProperty("http");
  });

  it("ports the health process too", () => {
    const { health } = referenceSingles();
    const out = applyPort(health, target, []);
    expect(errorsOf(out.processJson)).toEqual([]);
    expect(out.steps.map((step) => step.name)).toEqual(["Return ok"]);
  });
});

describe("applyPort retargeting details", () => {
  it("sets only the Start parameters that exist, plus the route and method which are always set", () => {
    const out = JSON.parse(applyPort(syntheticSingle(), { ...target, basePath: "", path: "/x/y" }, []).processJson) as Json;
    expect(elementOf(out, "Start_1").parameters).toEqual({ routeTemplate: "x/y", httpMethod: "POST", references: ["data"] });
    expect(elementOf(out, "Start_1").name).toBe("/x/y");
  });

  it("uses '/' for an empty base path where the Start has one", () => {
    const base = syntheticSingle();
    elementOf(base, "Start_1").parameters.basePath = "/old";
    const out = JSON.parse(applyPort(base, { ...target, basePath: "" }, []).processJson) as Json;
    expect(elementOf(out, "Start_1").parameters.basePath).toBe("/");
  });

  it("accepts an HttpTrigger Start and rewrites a single-quoted start tag", () => {
    const out = JSON.parse(applyPort(syntheticSingle(), target, []).processJson) as Json;
    expect(out.bpmn).toContain(`<bpmn2:startEvent id='Start_1' name="${ROUTE}">`);
    expect(out.bpmn).toContain('<!-- <bpmn2:task id="Task_call" name="commented out"> -->');
  });

  it("applies the identity to a base that has none of the build fields", () => {
    const out = JSON.parse(applyPort(syntheticSingle({ assemblyName: undefined }), target, []).processJson) as Json;
    expect(out).not.toHaveProperty("assemblyName");
    expect(out.tags).toEqual(["keep"]);
  });

  it("throws when the base has no HTTP trigger", () => {
    const message = "The base process has no HTTP trigger to retarget";
    const manual = syntheticSingle();
    elementOf(manual, "Start_1").selectedTypeId = "ManualTrigger";
    expect(() => applyPort(manual, target, [])).toThrow(message);
    expect(() => applyPort(syntheticSingle({ elementParameters: [] }), target, [])).toThrow(message);
    expect(() => applyPort({ name: "x" }, target, [])).toThrow(message);
    const noStart = syntheticSingle();
    noStart.elementParameters = (noStart.elementParameters as Json[]).filter((element) => element.type !== "Start");
    expect(() => applyPort(noStart, target, [])).toThrow(message);
  });
});

// ---------------------------------------------------------------------------------------------
// S3 — dependencies and derived fields
// ---------------------------------------------------------------------------------------------

describe("the port's bundle (S3)", () => {
  it("links the same tasks and subprocesses as the base, under the new GUID", () => {
    const { bundle, orders } = referenceSingles();
    const baseGuid = (bundle.Processes as Json[])[0]!.UniqueIdentifier as string;
    const out = applyPort(orders, target, []);
    const built = JSON.parse(buildBundle([out.processJson])) as Json;
    expect(built.LinkedTasks[NEW_GUID]).toEqual(bundle.LinkedTasks[baseGuid]);
    expect(built.LinkedSubProcess[NEW_GUID]).toEqual(bundle.LinkedSubProcess[baseGuid]);
    const entry = built.Processes[0] as Json;
    expect(entry.UsedTasksJson).toBe((bundle.Processes as Json[])[0]!.UsedTasksJson);
    expect(entry.UsedSubprocessesJson).toBe((bundle.Processes as Json[])[0]!.UsedSubprocessesJson);
  });

  it("re-derives the environment variables when an expression edit adds one", () => {
    const { orders } = referenceSingles();
    const out = applyPort(orders, target, [edit("Activity_baseUrl", "expression", '"#env.Demo.BaseUrl" + "#env.Demo.Extra"')]);
    expect(out.rejected).toEqual([]);
    const built = JSON.parse(buildBundle([out.processJson])) as Json;
    expect(built.Processes[0].RequiredEnvironmentVariables).toEqual(expect.arrayContaining(["Demo.BaseUrl", "Demo.Extra", "Demo.Token"]));
    expect(errorsOf(out.processJson)).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------
// S2 — edits
// ---------------------------------------------------------------------------------------------

describe("applyPort edits (S2)", () => {
  const { orders } = referenceSingles();

  /** Every key of `after` equals `before` except the changed paths, which hold the new values. */
  function onlyChanged(before: Json, after: Json, changes: Record<string, unknown>): void {
    const expected = structuredClone(before);
    for (const [path, value] of Object.entries(changes)) {
      const keys = path.split(".");
      let node: Json = expected;
      for (const key of keys.slice(0, -1)) node = node[key];
      node[keys[keys.length - 1]!] = value;
    }
    expect(after).toEqual(expected);
  }

  function applyOne(single: Json, change: PortEdit) {
    const out = applyPort(single, target, [change]);
    return { out, ported: JSON.parse(out.processJson) as Json };
  }

  it("changes an Expression's code only, keeping its mode", () => {
    const { out, ported } = applyOne(orders, edit("Activity_baseUrl", "expression", "1 + 1"));
    expect(out.applied).toEqual([{ elementId: "Activity_baseUrl", elementName: "Build base URL", field: "expression", reason: "because expression" }]);
    onlyChanged(elementOf(orders, "Activity_baseUrl"), elementOf(ported, "Activity_baseUrl"), {
      "parameters.variableExpression.value": "1 + 1",
    });
    expect(elementOf(ported, "Activity_baseUrl").parameters.variableExpression.mode).toBe("csharp");
    expect(errorsOf(out.processJson)).toEqual([]);
  });

  it("creates the expression when the element has none, in csharp mode", () => {
    const { ported } = applyOne(syntheticSingle(), edit("Expr_noexpr", "expression", "42"));
    expect(elementOf(ported, "Expr_noexpr").parameters.variableExpression).toEqual({ mode: "csharp", value: "42" });
  });

  it("changes an HTTP task's url, method and message only", () => {
    const base = syntheticSingle();
    const out = applyPort(base, target, [
      edit("Task_call", "url", '"https://example.test/new"'),
      edit("Task_call", "method", "post"),
      edit("Task_call", "message", '"hello"'),
    ]);
    expect(out.rejected).toEqual([]);
    const ported = JSON.parse(out.processJson) as Json;
    onlyChanged(elementOf(base, "Task_call"), elementOf(ported, "Task_call"), {
      "parameters.input.Url.value": '"https://example.test/new"',
      "parameters.input.Method.value": "POST",
      "parameters.input.Message.value": '"hello"',
    });
    expect(elementOf(ported, "Task_call").parameters.input.Method.mode).toBe("select");
    expect(out.steps[1]!.http).toEqual({ method: "POST", url: '"https://example.test/new"' });
  });

  it("changes a Return's status code and content, keeping a number a number and the mode", () => {
    const base = syntheticSingle();
    const out = applyPort(base, target, [edit("Return_num", "statusCode", "404"), edit("Return_num", "content", '"gone"')]);
    expect(out.rejected).toEqual([]);
    const ported = JSON.parse(out.processJson) as Json;
    onlyChanged(elementOf(base, "Return_num"), elementOf(ported, "Return_num"), {
      "parameters.httpResult.httpStatusCode.value": 404,
      "parameters.httpResult.httpContent.value": '"gone"',
    });
    expect(elementOf(ported, "Return_num").parameters.httpResult.httpStatusCode.mode).toBe("integer");
  });

  it("keeps a string status code a string, and takes any text in a non-integer mode", () => {
    const { ported } = applyOne(referenceSingles().orders, edit("EndEvent_ok", "statusCode", "201"));
    expect(elementOf(ported, "EndEvent_ok").parameters.httpResult.httpStatusCode).toEqual({ mode: "integer", value: "201" });
    const free = applyOne(syntheticSingle(), edit("Throw_expr", "statusCode", "#var.other"));
    expect(elementOf(free.ported, "Throw_expr").parameters.httpResult.httpStatusCode).toEqual({ mode: "csharp", value: "#var.other" });
  });

  it("changes a subprocess call's argument, keeping its mode", () => {
    const { out, ported } = applyOne(orders, edit("Activity_{demo}/lookup", "parameter", '"abc"', { parameterName: "orderId" }));
    expect(out.applied).toHaveLength(1);
    onlyChanged(elementOf(orders, "Activity_{demo}/lookup"), elementOf(ported, "Activity_{demo}/lookup"), {
      "parameters.orderId.value": '"abc"',
    });
    expect(elementOf(ported, "Activity_{demo}/lookup").parameters.orderId.mode).toBe("csharp");
  });

  it("keeps toggle booleans and integer numbers typed", () => {
    const id = "Activity_{x}/a.b+c";
    const out = applyPort(syntheticSingle(), target, [
      edit(id, "parameter", "false", { parameterName: "flag" }),
      edit(id, "parameter", "8", { parameterName: "count" }),
      edit(id, "parameter", "slow", { parameterName: "mode" }),
    ]);
    expect(out.rejected).toEqual([]);
    const params = elementOf(JSON.parse(out.processJson) as Json, id).parameters;
    expect(params.flag).toEqual({ mode: "toggle", value: false });
    expect(params.count).toEqual({ mode: "integer", value: 8 });
    expect(params.mode).toEqual({ mode: "select", value: "slow" });
    expect(params.plain).toBe("not a slot");
  });

  it("changes names and descriptions on any listed element", () => {
    const out = applyPort(orders, target, [edit("Gateway_found", "description", "Branch on the lookup"), edit("EndEvent_ok", "name", "Return the order")]);
    expect(out.rejected).toEqual([]);
    const ported = JSON.parse(out.processJson) as Json;
    onlyChanged(elementOf(orders, "Gateway_found"), elementOf(ported, "Gateway_found"), { description: "Branch on the lookup" });
    onlyChanged(elementOf(orders, "EndEvent_ok"), elementOf(ported, "EndEvent_ok"), { name: "Return the order" });
    expect(out.steps.find((step) => step.description === "Branch on the lookup")?.name).toBe("Order found > 0?");
    expect(out.steps.map((step) => step.name)).toContain("Return the order");
  });

  it("writes a name edit into the BPMN, escaped, and nowhere else", () => {
    const name = 'Tom & "Jerry" <x> \'y\' $& $1';
    const out = applyPort(orders, target, [edit("Task_validate", "name", name)]);
    expect(out.rejected).toEqual([]);
    const ported = JSON.parse(out.processJson) as Json;
    expect(elementOf(ported, "Task_validate").name).toBe(name);
    const oldTag = '<bpmn2:task id="Task_validate" name="Check order">';
    const newTag = '<bpmn2:task id="Task_validate" name="Tom &amp; &quot;Jerry&quot; &lt;x&gt; &apos;y&apos; $&amp; $1">';
    expect(orders.bpmn).toContain(oldTag);
    expect(ported.bpmn).toBe((orders.bpmn as string).replace(oldTag, () => newTag).replace(`name="HTTP API trigger"`, `name="${ROUTE}"`));
    expect(errorsOf(out.processJson)).toEqual([]);
  });

  it("adds a missing name attribute, finds ids that need regex escaping, and skips comments and diagram shapes", () => {
    const out = applyPort(syntheticSingle(), target, [
      edit("Task_call", "name", "Called"),
      edit("Activity_{x}/a.b+c", "name", "New call"),
      edit("Decision_1", "name", "Which way?"),
    ]);
    expect(out.rejected).toEqual([]);
    const bpmn = (JSON.parse(out.processJson) as Json).bpmn as string;
    expect(bpmn).toContain('<bpmn2:task id="Task_call" name="Called">');
    expect(bpmn).toContain('<bpmn2:callActivity\n  id="Activity_{x}/a.b+c"\n  name="New call"\n  isForCompensation="false">');
    expect(bpmn).toContain('<bpmn2:exclusiveGateway id="Decision_1" name="Which way?" />');
    expect(bpmn).toContain('<!-- <bpmn2:task id="Task_call" name="commented out"> -->');
    expect(bpmn).toContain('<bpmndi:BPMNShape id="Task_call_di" bpmnElement="Task_call" />');
  });

  it("leaves the BPMN alone when the element's tag is not in it", () => {
    const base = syntheticSingle();
    const out = applyPort(base, target, [edit("Sub_1", "name", "Renamed scope")]);
    expect(out.applied).toHaveLength(1);
    const bpmn = (JSON.parse(out.processJson) as Json).bpmn as string;
    expect(bpmn).toBe((base.bpmn as string).replace("name='old route'", `name="${ROUTE}"`));
  });

  it("reports the element's name after all edits, even when the name edit comes later", () => {
    const out = applyPort(orders, target, [edit("Gateway_found", "description", "d"), edit("Gateway_found", "name", "Renamed")]);
    expect(out.applied.map((change) => change.elementName)).toEqual(["Renamed", "Renamed"]);
  });

  describe("renaming an element other elements read as #result[name]", () => {
    const slot = (mode: string, value: unknown) => ({ mode, value });
    /** The synthetic base where a decision, a result, a hidden branch and a call read "Old call". */
    function referencing(): Json {
      const base = syntheticSingle();
      const set = (id: string, parameters: Json) => {
        elementOf(base, id).parameters = parameters;
      };
      set("Decision_1", { expression: slot("csharp", "(bool)#result[Old call].Success && #result[Plain task] != null") });
      set("Return_num", {
        httpResult: { httpStatusCode: slot("integer", 200), httpContent: slot("csharp", "JsonConvert.SerializeObject(#result[Old call].Body)") },
      });
      set("Flow_1", { condition: slot("csharp", "#result[Old call].StatusCode == 404 || #result[Old call extra] == null") });
      set("Call_noargs", { input: slot("csharp", "#result[Old call].Body.items") });
      return base;
    }
    const CALL = "Activity_{x}/a.b+c";

    it("rewrites every reference, hidden branches included, and leaves other names alone", () => {
      const base = referencing();
      const out = applyPort(base, target, [edit(CALL, "name", "Fetch offers $& $1")]);
      expect(out.rejected).toEqual([]);
      const ported = JSON.parse(out.processJson) as Json;
      expect(elementOf(ported, "Decision_1").parameters.expression.value).toBe("(bool)#result[Fetch offers $& $1].Success && #result[Plain task] != null");
      expect(elementOf(ported, "Return_num").parameters.httpResult.httpContent.value).toBe("JsonConvert.SerializeObject(#result[Fetch offers $& $1].Body)");
      expect(elementOf(ported, "Return_num").parameters.httpResult.httpStatusCode).toEqual({ mode: "integer", value: 200 });
      expect(elementOf(ported, "Flow_1").parameters.condition.value).toBe("#result[Fetch offers $& $1].StatusCode == 404 || #result[Old call extra] == null");
      expect(elementOf(ported, "Call_noargs").parameters.input.value).toBe("#result[Fetch offers $& $1].Body.items");
      expect(out.processJson).not.toContain("#result[Old call]");
    });

    it("also rewrites a reference to the old name that an edit in the same port writes", () => {
      const out = applyPort(referencing(), target, [
        edit("Expr_noexpr", "expression", "#result[Old call].Body.offers"),
        edit(CALL, "name", "Fetch offers"),
      ]);
      expect(out.rejected).toEqual([]);
      expect(elementOf(JSON.parse(out.processJson) as Json, "Expr_noexpr").parameters.variableExpression.value).toBe("#result[Fetch offers].Body.offers");
    });

    it("renames two referenced elements in one port, and a freed name stays out of reach, so renames never chain", () => {
      const out = applyPort(referencing(), target, [
        edit("Task_plain", "name", "Renamed plain"),
        edit(CALL, "name", "Plain task"),
        edit(CALL, "name", "Fetch offers"),
      ]);
      expect(out.rejected.map((rejection) => rejection.reason)).toEqual(["other elements read #result[Plain task], so no other element may take that name"]);
      expect(elementOf(JSON.parse(out.processJson) as Json, "Decision_1").parameters.expression.value).toBe(
        "(bool)#result[Fetch offers].Success && #result[Renamed plain] != null",
      );
    });

    it("rejects an empty name, a name with ] and another element's name for a referenced element", () => {
      const rejected = applyPort(referencing(), target, [
        edit(CALL, "name", " "),
        edit(CALL, "name", "a]b"),
        edit(CALL, "name", "Bare end"),
      ]).rejected.map((rejection) => rejection.reason);
      expect(rejected).toEqual([
        "other elements read this element as #result[Old call], so it needs a name",
        'other elements read this element as #result[Old call], so its name cannot contain "]" or a line break',
        'another element is already named "Bare end"',
      ]);
    });

    it("never lets any element take a name others read, so #result[name] stays unambiguous", () => {
      const rejected = applyPort(referencing(), target, [edit("Return_bare", "name", "Plain task"), edit("Return_bare", "name", "Old call extra")]).rejected;
      expect(rejected.map((rejection) => rejection.reason)).toEqual([
        "other elements read #result[Plain task], so no other element may take that name",
        "other elements read #result[Old call extra], so no other element may take that name",
      ]);
    });

    it("lets an element no one references take a free name, as before", () => {
      const out = applyPort(referencing(), target, [edit("Return_bare", "name", "Send the offers")]);
      expect(out.rejected).toEqual([]);
    });
  });

  describe("rejections", () => {
    const reasonsOf = (single: Json, edits: PortEdit[]) => applyPort(single, target, edits).rejected;

    it("rejects an unknown element id", () => {
      expect(reasonsOf(orders, [edit("Nope", "name", "x")])).toEqual([{ elementId: "Nope", field: "name", reason: "unknown element id" }]);
    });

    it("rejects the elements the outline hides, and the Start", () => {
      const rejected = reasonsOf(orders, [
        edit("Flow_found_yes", "name", "x"),
        edit("FrendsTestElementId", "description", "x"),
        edit("StartEvent_orders", "name", "x"),
      ]);
      expect(rejected).toEqual([
        { elementId: "Flow_found_yes", field: "name", reason: "an element of type ConditionBranch cannot be edited" },
        { elementId: "FrendsTestElementId", field: "description", reason: "an element of type TestTask cannot be edited" },
        { elementId: "StartEvent_orders", field: "name", reason: 'field "name" cannot be edited on an element of type Start' },
      ]);
    });

    it("rejects a field the element's kind does not allow", () => {
      const rejected = reasonsOf(orders, [
        edit("Activity_baseUrl", "url", "x"),
        edit("Task_validate", "expression", "x"),
        edit("Gateway_found", "statusCode", "200"),
        edit("EndEvent_ok", "parameter", "x", { parameterName: "a" }),
        edit("Task_validate", "method", "GET"),
      ]);
      expect(rejected).toEqual([
        { elementId: "Activity_baseUrl", field: "url", reason: 'field "url" cannot be edited on an element of type Expression' },
        { elementId: "Task_validate", field: "expression", reason: 'field "expression" cannot be edited on an element of type Task' },
        { elementId: "Gateway_found", field: "statusCode", reason: 'field "statusCode" cannot be edited on an element of type Decision' },
        { elementId: "EndEvent_ok", field: "parameter", reason: 'field "parameter" cannot be edited on an element of type Return' },
        { elementId: "Task_validate", field: "method", reason: 'field "method" cannot be edited on an element of type Task' },
      ]);
    });

    it("rejects an unknown field name, a missing parameter name and an unknown parameter", () => {
      const call = "Activity_{demo}/lookup";
      const rejected = reasonsOf(orders, [
        { elementId: "EndEvent_ok", field: "color" as never, value: "x", reason: "r" },
        edit(call, "parameter", "x"),
        edit(call, "parameter", "x", { parameterName: null }),
        edit(call, "parameter", "x", { parameterName: "nope" }),
        edit(call, "parameter", "x", { parameterName: "__proto__" }),
        edit(call, "parameter", "x", { parameterName: "toString" }),
      ]);
      expect(rejected.map((entry) => entry.reason)).toEqual([
        'field "color" cannot be edited on an element of type Return',
        "parameter name is missing",
        "parameter name is missing",
        'unknown parameter "nope"',
        'unknown parameter "__proto__"',
        'unknown parameter "toString"',
      ]);
    });

    it("rejects a value longer than MAX_PORT_EDIT_VALUE, and accepts one of exactly that length", () => {
      expect(reasonsOf(orders, [edit("Activity_baseUrl", "expression", "x".repeat(MAX_PORT_EDIT_VALUE + 1))])).toEqual([
        { elementId: "Activity_baseUrl", field: "expression", reason: `value is longer than ${MAX_PORT_EDIT_VALUE} characters` },
      ]);
      expect(applyPort(orders, target, [edit("Activity_baseUrl", "expression", "x".repeat(MAX_PORT_EDIT_VALUE))]).applied).toHaveLength(1);
    });

    it("rejects a method outside the HTTP methods, and stores an accepted one upper-case", () => {
      const base = syntheticSingle();
      const reason = "method must be GET, POST, PUT, PATCH, DELETE, HEAD or OPTIONS";
      expect(reasonsOf(base, [edit("Task_call", "method", "TRACE"), edit("Task_call", "method", "")])).toEqual([
        { elementId: "Task_call", field: "method", reason },
        { elementId: "Task_call", field: "method", reason },
      ]);
      for (const method of ["get", "Post", "PUT", "patch", "delete", "head", "options"]) {
        const ported = JSON.parse(applyPort(base, target, [edit("Task_call", "method", method)]).processJson) as Json;
        expect(elementOf(ported, "Task_call").parameters.input.Method.value).toBe(method.toUpperCase());
      }
    });

    it("rejects a non-integer status code in integer mode, in both the string and number forms", () => {
      for (const bad of ["abc", "", "20x", "2.5", "#var.code"]) {
        const reason = "status code must be a whole number";
        expect(reasonsOf(orders, [edit("EndEvent_ok", "statusCode", bad)])).toEqual([{ elementId: "EndEvent_ok", field: "statusCode", reason }]);
        expect(reasonsOf(syntheticSingle(), [edit("Return_num", "statusCode", bad)])).toEqual([
          { elementId: "Return_num", field: "statusCode", reason },
        ]);
      }
      const ported = JSON.parse(applyPort(syntheticSingle(), target, [edit("Return_num", "statusCode", "abc")]).processJson) as Json;
      expect(elementOf(ported, "Return_num").parameters.httpResult.httpStatusCode.value).toBe(200);
    });

    it("rejects an argument value its mode forbids", () => {
      const id = "Activity_{x}/a.b+c";
      const rejected = reasonsOf(syntheticSingle(), [
        edit(id, "parameter", "maybe", { parameterName: "flag" }),
        edit(id, "parameter", "many", { parameterName: "count" }),
        edit(id, "parameter", " ", { parameterName: "mode" }),
      ]);
      expect(rejected.map((entry) => entry.reason)).toEqual([
        'parameter "flag" must be true or false',
        'parameter "count" must be a whole number',
        'parameter "mode" must not be empty',
      ]);
    });

    it("rejects a second edit for the same element and field, but each argument counts on its own", () => {
      const out = applyPort(orders, target, [
        edit("Activity_baseUrl", "expression", "1"),
        edit("Activity_baseUrl", "expression", "2"),
        edit("Activity_baseUrl", "name", "n"),
        edit("Activity_{demo}/lookup", "parameter", "1", { parameterName: "orderId" }),
        edit("Activity_{demo}/lookup", "parameter", "2", { parameterName: "token" }),
        edit("Activity_{demo}/lookup", "parameter", "3", { parameterName: "orderId" }),
      ]);
      expect(out.rejected).toEqual([
        { elementId: "Activity_baseUrl", field: "expression", reason: "duplicate edit" },
        { elementId: "Activity_{demo}/lookup", field: "parameter", reason: "duplicate edit" },
      ]);
      expect(out.applied).toHaveLength(4);
      expect(elementOf(JSON.parse(out.processJson) as Json, "Activity_baseUrl").parameters.variableExpression.value).toBe("1");
    });

    it("lets a valid edit follow a rejected one for the same field", () => {
      const out = applyPort(orders, target, [edit("EndEvent_ok", "statusCode", "abc"), edit("EndEvent_ok", "statusCode", "202")]);
      expect(out.rejected).toEqual([{ elementId: "EndEvent_ok", field: "statusCode", reason: "status code must be a whole number" }]);
      expect(out.applied).toHaveLength(1);
    });

    it("rejects every edit from index MAX_PORT_EDITS on", () => {
      const filler = Array.from({ length: MAX_PORT_EDITS }, () => edit("Nope", "name", "x"));
      const out = applyPort(orders, target, [...filler, edit("Activity_baseUrl", "expression", "1")]);
      expect(out.applied).toEqual([]);
      expect(out.rejected).toHaveLength(MAX_PORT_EDITS + 1);
      expect(out.rejected.at(-1)).toEqual({ elementId: "Activity_baseUrl", field: "expression", reason: "too many edits" });
      // The edit just inside the limit is still applied.
      const inside = applyPort(orders, target, [...filler.slice(1), edit("Activity_baseUrl", "expression", "1")]);
      expect(inside.applied).toHaveLength(1);
    });

    it("rejects malformed edits without throwing", () => {
      const rejected = reasonsOf(orders, [
        null as never,
        "x" as never,
        { elementId: "Activity_baseUrl", field: "expression", value: 5, reason: "r" } as never,
        { elementId: 7, field: "expression", value: "x", reason: "r" } as never,
      ]);
      expect(rejected).toEqual([
        { elementId: "", field: "", reason: "unknown element id" },
        { elementId: "", field: "", reason: "unknown element id" },
        { elementId: "Activity_baseUrl", field: "expression", reason: "value must be text" },
        { elementId: "", field: "expression", reason: "unknown element id" },
      ]);
    });

    it("leaves a rejected edit out of the copy and keeps the copy valid", () => {
      const out = applyPort(orders, target, [edit("Nope", "name", "x"), edit("Activity_baseUrl", "url", "x")]);
      expect(out.processJson).toBe(applyPort(orders, target, []).processJson);
      expect(errorsOf(out.processJson)).toEqual([]);
    });
  });
});

// ---------------------------------------------------------------------------------------------
// Outline
// ---------------------------------------------------------------------------------------------

describe("portOutline", () => {
  const { orders } = referenceSingles();
  const outline = portOutline(orders);
  const item = (id: string) => outline.find((entry) => entry.id === id)!;

  it("lists the elements in order, without flows, subprocess start nodes and test tasks", () => {
    expect(outline.map((entry) => entry.id)).toEqual([
      "StartEvent_orders",
      "Activity_baseUrl",
      "Task_validate",
      "Activity_{demo}/lookup",
      "Gateway_found",
      "EndEvent_ok",
      "Throw_missing",
      "EndEvent_failed",
    ]);
  });

  it("describes the Start: its trigger and route, nothing editable", () => {
    expect(item("StartEvent_orders")).toEqual({
      id: "StartEvent_orders",
      type: "Start",
      name: "HTTP API trigger",
      detail: "HttpApiTrigger /api/v1/demo/orders/{id}",
      editable: [],
      values: {},
    });
  });

  it("describes an Expression", () => {
    expect(item("Activity_baseUrl")).toEqual({
      id: "Activity_baseUrl",
      type: "Expression",
      name: "Build base URL",
      detail: "var baseUrl",
      editable: ["expression", "name", "description"],
      values: { expression: '"#env.Demo.BaseUrl" + "/orders"', name: "Build base URL", description: "" },
    });
  });

  it("describes a task that is not an HTTP call by its reference", () => {
    expect(item("Task_validate")).toMatchObject({
      type: "Task",
      detail: "/ProcessTask/00000000-0000-4000-8000-000000000004/v2",
      editable: ["name", "description"],
      values: { name: "Check order", description: "" },
    });
  });

  it("describes a subprocess call by the subprocess's name, with its arguments", () => {
    expect(item("Activity_{demo}/lookup")).toEqual({
      id: "Activity_{demo}/lookup",
      type: "CallActivity",
      name: "Look up order",
      detail: "Demo Lookup Helper",
      editable: ["parameter", "name", "description"],
      values: { "parameter:orderId": "#var.baseUrl", "parameter:token": '"#env.Demo.Token"', name: "Look up order", description: "" },
    });
  });

  it("describes a Decision's expression as read-only context", () => {
    expect(item("Gateway_found")).toMatchObject({ type: "Decision", detail: "(bool)#result.lookup.Found", editable: ["name", "description"] });
  });

  it("describes Return and Throw elements by their HTTP result", () => {
    expect(item("EndEvent_ok")).toEqual({
      id: "EndEvent_ok",
      type: "Return",
      name: "Return order",
      detail: "Return HttpResult",
      editable: ["statusCode", "content", "name", "description"],
      values: { statusCode: "200", content: "#result.lookup", name: "Return order", description: "" },
    });
    expect(item("Throw_missing")).toMatchObject({ type: "Throw", detail: "Throw HttpResult", values: { statusCode: "404", content: '"not found"' } });
  });

  it("describes the shapes of a hand-built export: HTTP task, numbers, missing pieces, other types", () => {
    const rows = portOutline(syntheticSingle());
    const row = (id: string) => rows.find((entry) => entry.id === id)!;
    expect(rows.map((entry) => entry.id)).not.toEqual(expect.arrayContaining(["Flow_1", "SubStart", "FrendsTestElementId"]));
    expect(row("Task_call")).toEqual({
      id: "Task_call",
      type: "Task",
      name: "",
      detail: "/ProcessTask/00000000-0000-4000-8000-0000000000aa/v1",
      editable: ["url", "method", "message", "name", "description"],
      values: { url: '"https://example.test/a"', method: "GET", message: "null", name: "", description: "" },
    });
    expect(row("Task_nomsg").editable).toEqual(["url", "method", "name", "description"]);
    expect(row("Task_nomsg").values).not.toHaveProperty("message");
    expect(row("Task_plain").editable).toEqual(["name", "description"]);
    expect(row("Expr_noexpr")).toMatchObject({ detail: "var v1", values: { expression: "" } });
    expect(row("Return_num").values).toMatchObject({ statusCode: "200" });
    expect(row("Return_bare")).toMatchObject({ detail: "Return", editable: ["name", "description"] });
    expect(row("Sub_1")).toMatchObject({ type: "SubProcess", detail: "SubProcess", editable: ["name", "description"] });
    expect(row("Decision_1").detail).toBe("first line second line");
    expect(row("Start_1").detail).toBe("HttpTrigger old");
  });

  it("matches a subprocess's GUID to its link without regard to case, falls back to the GUID, and lists numeric and boolean arguments", () => {
    const rows = portOutline(syntheticSingle());
    const call = rows.find((entry) => entry.id === "Activity_{x}/a.b+c")!;
    expect(call.detail).toBe("Helper process");
    expect(call.values).toMatchObject({ "parameter:a": "1", "parameter:flag": "true", "parameter:count": "3", "parameter:mode": "fast" });
    expect(call.values).not.toHaveProperty("parameter:plain");
    const bare = rows.find((entry) => entry.id === "Call_noargs")!;
    expect(bare.detail).toBe("ffffffff-0000-4000-8000-000000000000");
    expect(bare.editable).toEqual(["name", "description"]);
  });

  it("cuts a value at 600 characters with an ellipsis, and a detail line at 160", () => {
    const base = syntheticSingle();
    const long = "abcdefghij".repeat(100);
    elementOf(base, "Expr_noexpr").parameters.variableExpression = { mode: "csharp", value: long };
    elementOf(base, "Decision_1").parameters.expression.value = `${"line one\n".repeat(60)}end`;
    const rows = portOutline(base);
    const expression = rows.find((entry) => entry.id === "Expr_noexpr")!.values.expression!;
    expect(expression).toBe(`${long.slice(0, 600)}…`);
    const detail = rows.find((entry) => entry.id === "Decision_1")!.detail;
    expect(detail).toHaveLength(160);
    expect(detail.endsWith("…")).toBe(true);
    expect(detail).not.toMatch(/\s{2}|\n/);
    elementOf(base, "Expr_noexpr").parameters.variableExpression.value = "x".repeat(600);
    expect(portOutline(base).find((entry) => entry.id === "Expr_noexpr")!.values.expression).toBe("x".repeat(600));
  });

  it("never offers a field outside PORT_EDIT_FIELDS, and every offered field is accepted by applyPort", () => {
    for (const single of [orders, syntheticSingle()]) {
      for (const row of portOutline(single)) {
        for (const field of row.editable) {
          expect(PORT_EDIT_FIELDS).toContain(field);
          if (field === "parameter") continue;
          const out = applyPort(single, target, [edit(row.id, field, field === "method" ? "GET" : field === "statusCode" ? "200" : "text")]);
          expect(out.rejected).toEqual([]);
        }
        const offered = Object.keys(row.values).filter((key) => key.startsWith("parameter:"));
        for (const key of offered) {
          const parameterName = key.slice("parameter:".length);
          const out = applyPort(single, target, [edit(row.id, "parameter", parameterName === "flag" ? "true" : "1", { parameterName })]);
          expect(out.rejected).toEqual([]);
        }
      }
    }
  });

  it("returns an empty list for an export with no elements", () => {
    expect(portOutline({})).toEqual([]);
    expect(portOutline({ elementParameters: "nope" })).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------
// Steps
// ---------------------------------------------------------------------------------------------

describe("applyPort steps", () => {
  it("builds one step per element but the Start, flows, subprocess start nodes and test tasks", () => {
    const { steps } = applyPort(syntheticSingle(), target, []);
    expect(steps.map((step) => [step.name, step.kind])).toEqual([
      ["Map", "mapping"],
      ["Task", "http"],
      ["Plain task", "step"],
      ["No message", "http"],
      ["Big > small", "step"],
      ["Done", "step"],
      ["Throw", "step"],
      ["Bare end", "step"],
      ["Old call", "subprocess"],
      ["CallActivity", "subprocess"],
      ["A scope", "step"],
    ]);
    expect(steps[1]).toEqual({
      name: "Task",
      description: "",
      kind: "http",
      http: { method: "GET", url: '"https://example.test/a"' },
    });
    expect(steps[8]).toEqual({
      name: "Old call",
      description: "",
      kind: "subprocess",
      subprocess: { name: "Helper process", uniqueIdentifier: "AAAAAAAA-BBBB-4CCC-8DDD-EEEEEEEEEEEE" },
    });
    expect(steps[9]!.subprocess).toEqual({
      name: "ffffffff-0000-4000-8000-000000000000",
      uniqueIdentifier: "ffffffff-0000-4000-8000-000000000000",
    });
    expect(steps[4]).not.toHaveProperty("http");
    expect(steps[4]).not.toHaveProperty("subprocess");
  });
});

// ---------------------------------------------------------------------------------------------
// T117 — a copy without an endpoint keeps the base's own trigger
// ---------------------------------------------------------------------------------------------

/** A copy without an endpoint: the endpoint fields are NO_ENDPOINT and the base keeps its Start. */
const KEEP: PortTarget = { ...target, ...NO_ENDPOINT, keepTrigger: true };

/** The reference orders process as a manual one: a ManualTrigger Start and one manual parameter. */
function manualBase(): Json {
  const single = referenceSingles().orders;
  const start = elementOf(single, "StartEvent_orders");
  start.selectedTypeId = "ManualTrigger";
  start.parameters = {};
  single.manualTrigger = [
    {
      type: "System.String",
      inputType: "text",
      parameterType: "TextParameter",
      defaultValue: "",
      displayOption: "",
      conditionalDisplayProperty: "",
      conditionalDisplayValues: [],
      isInvalid: false,
      invalidString: "",
      name: "Customer",
      isSecret: false,
      description: "The customer id",
    },
  ];
  return single;
}

/** The reference orders process as a schedule: a ScheduleTrigger Start, daily at 07:30. */
function scheduleBase(): Json {
  const single = referenceSingles().orders;
  const start = elementOf(single, "StartEvent_orders");
  start.selectedTypeId = "ScheduleTrigger";
  start.parameters = {
    recurring: false,
    startTime: "07:30",
    startTimeHour: "07",
    startTimeMinute: "30",
    cycleType: "Daily",
    cycleRecurEvery: 1,
    timeZone: "FLE Standard Time",
  };
  start.shouldDispose = null;
  single.manualTrigger = [];
  return single;
}

/** The three kinds of base a copy may keep: manual, schedule, and the HTTP trigger the reference has. */
const KEPT_BASES: Array<[string, () => Json]> = [
  ["a ManualTrigger", manualBase],
  ["a ScheduleTrigger", scheduleBase],
  ["an HTTP trigger", () => referenceSingles().orders],
];

describe("applyPort with keepTrigger (T117)", () => {
  it.each(KEPT_BASES)("keeps the Start of %s exactly as the base has it, and gives the copy its new identity", (_label, makeBase) => {
    const base = makeBase();
    const out = JSON.parse(applyPort(base, KEEP, []).processJson) as Json;
    expect(elementOf(out, "StartEvent_orders")).toEqual(elementOf(makeBase(), "StartEvent_orders"));
    expect(out).toMatchObject({
      name: "Sample Port",
      description: "Ported sample endpoint.",
      uniqueIdentifier: NEW_GUID,
      modified: target.modified,
      triggers: [],
    });
    expect(out.manualTrigger).toEqual(base.manualTrigger);
  });

  it.each(KEPT_BASES)("leaves the BPMN start event of %s as it is", (_label, makeBase) => {
    const base = makeBase();
    const startTag = /<bpmn2:startEvent id=["']StartEvent_orders["'][^>]*>/;
    const before = (base.bpmn as string).match(startTag)?.[0];
    expect(before).toBeDefined();
    const out = JSON.parse(applyPort(makeBase(), KEEP, []).processJson) as Json;
    expect((out.bpmn as string).match(startTag)?.[0]).toBe(before);
  });

  it.each(KEPT_BASES)("validates a copy of %s with zero errors", (_label, makeBase) => {
    expect(errorsOf(applyPort(makeBase(), KEEP, []).processJson)).toEqual([]);
  });

  it("applies the edits on top of a kept trigger, and still rejects an edit to the Start", () => {
    const { applied, rejected, processJson } = applyPort(manualBase(), KEEP, [
      edit("Activity_baseUrl", "expression", "1 + 1"),
      edit("StartEvent_orders", "name", "Renamed start"),
    ]);
    expect(applied).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(elementOf(JSON.parse(processJson) as Json, "Activity_baseUrl").parameters.variableExpression.value).toBe("1 + 1");
  });

  it("still throws for a base with no HTTP trigger when keepTrigger is not set", () => {
    const message = "The base process has no HTTP trigger to retarget";
    expect(() => applyPort(manualBase(), target, [])).toThrow(message);
    expect(() => applyPort(manualBase(), { ...KEEP, keepTrigger: false }, [])).toThrow(message);
  });

  it("does not need a Start at all when keepTrigger is set", () => {
    expect(() => applyPort({ name: "x", elementParameters: [] }, KEEP, [])).not.toThrow();
  });
});
