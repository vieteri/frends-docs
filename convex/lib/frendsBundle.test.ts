/// <reference types="vite/client" />
import { describe, expect, it } from "vitest";
import fixtureText from "./frendsBundle.fixture.json?raw";
import { buildBundle, buildBundleDetailed, bundleProcessToSingle, ELEMENT_TYPE_NAMES, parseFrendsUpload } from "./frendsBundle";
import { ELEMENT_KEYS, PROCESS_KEYS } from "./frendsTypes";
import { extractGraph } from "./graphExtract";
import type { UploadParse } from "./apiTypes";

type Json = Record<string, unknown>;
type Okay = Extract<UploadParse, { ok: true }>;
type ConvertedElement = { id: string; type: string; name: string; parameters: unknown; [key: string]: unknown };

const SAMPLE_ROUTE = { method: "GET", route: "/api/v1/sample/items" };
const UID_API = "5d0c1a6e-2b7a-4c3d-9e1f-0a1b2c3d4e01";
const UID_HELPER = "5d0c1a6e-2b7a-4c3d-9e1f-0a1b2c3d4e02";

/** The synthetic fixture: "Sample Items API", "Sample Items Helper" (subprocess), and a process with bad ElementParameters. */
const fixture: { LinkedSubProcess: Json; Processes: Json[] } = JSON.parse(fixtureText);
const [apiEntry, helperEntry] = fixture.Processes;
const [apiProcess, helperProcess] = okOf(fixtureText).processes;

function okOf(text: string): Okay {
  const result = parseFrendsUpload(text);
  if (!result.ok) throw new Error(`expected ok, got ${result.reason}`);
  return result;
}

function bundleOf(processes: unknown[], linkedSubProcess: unknown = {}): string {
  return JSON.stringify({ Version: "Acc41", LinkedTasks: {}, LinkedSubProcess: linkedSubProcess, Processes: processes });
}

/** A single-export element: a Start with an HTTP trigger. */
function httpStart(selectedTypeId: string, routeTemplate: string, httpMethod: string): Json {
  return {
    id: "StartEvent_1",
    type: "Start",
    name: "HTTP API trigger",
    selectedTypeId,
    parameters: { routeTemplate, httpMethod, basePath: "/api/v1/sample" },
  };
}

/** A camelCase single export, with extra keys merged in. */
function singleExport(extra: Json = {}): string {
  return JSON.stringify(
    {
      name: "Sample Single",
      description: "Synthetic single export.",
      uniqueIdentifier: "single-guid-1",
      version: 1,
      isSubprocess: false,
      bpmn: "",
      elementParameters: [httpStart("HttpApiTrigger", "api/v1/sample/items", "GET")],
      ...extra,
    },
    null,
    2,
  );
}

/** Converts PascalCase elements (as a bundle entry carries them) through bundleProcessToSingle. */
function convertElements(elements: unknown, bpmn = ""): ConvertedElement[] {
  const single = bundleProcessToSingle({ ElementParameters: JSON.stringify(elements), Bpmn: bpmn }, undefined);
  if (single === null) throw new Error("expected the elements to convert");
  return single.elementParameters as ConvertedElement[];
}

function typesOf(elements: ConvertedElement[]): string[] {
  return elements.map((element) => element.type);
}

function elementsOf(processJson: string): ConvertedElement[] {
  const single: { elementParameters: ConvertedElement[] } = JSON.parse(processJson);
  return single.elementParameters;
}

function singleOf(processJson: string): Json {
  const single: Json = JSON.parse(processJson);
  return single;
}

/** The fields a round trip must keep for each element. */
function keyFields(processJson: string): unknown[] {
  return elementsOf(processJson).map((element) => ({
    id: element.id,
    type: element.type,
    name: element.name,
    parameters: element.parameters,
  }));
}

describe("parseFrendsUpload", () => {
  it("reads the fixture bundle in input order and skips the process with bad ElementParameters", () => {
    const result = okOf(fixtureText);
    expect(result.format).toBe("bundle");
    expect(result.processes.map((p) => p.name)).toEqual(["Sample Items API", "Sample Items Helper"]);
    expect(result.processes.map((p) => p.isSubprocess)).toEqual([false, true]);
    expect(result.processes.map((p) => p.uniqueIdentifier)).toEqual([UID_API, UID_HELPER]);
  });

  it("strips a UTF-8 BOM from bundles and single exports", () => {
    expect(okOf(`﻿${fixtureText}`).processes).toHaveLength(2);
    const single = singleExport();
    const result = okOf(`﻿${single}`);
    expect(result.format).toBe("single");
    expect(result.processes[0].processJson).toBe(single);
  });

  it("returns not_json for text that does not parse", () => {
    for (const text of ["{not json", "", "   ", "﻿{", "<xml/>"]) {
      expect(parseFrendsUpload(text)).toEqual({ ok: false, reason: "not_json" });
    }
  });

  it("returns not_frends for JSON of neither shape", () => {
    const texts = [
      "[]",
      '{"a":1}',
      "null",
      "42",
      '"text"',
      '{"Processes":{}}',
      '{"elementParameters":{}}',
      '{"Bpmn":"x","ElementParameters":5}',
      '{"ElementParameters":[]}',
    ];
    for (const text of texts) {
      expect(parseFrendsUpload(text)).toEqual({ ok: false, reason: "not_frends" });
    }
  });

  it("returns empty for a bundle with no convertible processes", () => {
    expect(parseFrendsUpload(bundleOf([]))).toEqual({ ok: false, reason: "empty" });
    expect(parseFrendsUpload(bundleOf([{ Name: "Broken", ElementParameters: "[bad" }]))).toEqual({
      ok: false,
      reason: "empty",
    });
    expect(parseFrendsUpload(bundleOf([null, 7]))).toEqual({ ok: false, reason: "empty" });
  });

  it("trims name, description and uniqueIdentifier, and uses '' and false when they are missing", () => {
    const [only] = okOf(bundleOf([{ Name: "  Padded  ", UniqueIdentifier: " uid-1 ", ElementParameters: "[]" }])).processes;
    expect(only).toMatchObject({
      name: "Padded",
      description: "",
      uniqueIdentifier: "uid-1",
      isSubprocess: false,
      routes: [],
    });
  });

  describe("single export (camelCase)", () => {
    it("returns format single with the text unchanged, and reads its HttpApiTrigger route", () => {
      const text = singleExport();
      expect(okOf(text)).toEqual({
        ok: true,
        format: "single",
        processes: [
          {
            name: "Sample Single",
            description: "Synthetic single export.",
            uniqueIdentifier: "single-guid-1",
            isSubprocess: false,
            routes: [SAMPLE_ROUTE],
            processJson: text,
          },
        ],
      });
    });

    it("reads an HttpTrigger route with a lower-case method and a trailing slash", () => {
      const text = singleExport({ elementParameters: [httpStart("HttpTrigger", "/api/v1/sample/orders/", "post")] });
      expect(okOf(text).processes[0].routes).toEqual([{ method: "POST", route: "/api/v1/sample/orders" }]);
    });

    it("has no routes when the single export has no HTTP trigger", () => {
      const text = singleExport({
        elementParameters: [{ id: "S1", type: "Start", name: "Daily", selectedTypeId: "ScheduleTrigger", parameters: {} }],
      });
      expect(okOf(text).processes[0].routes).toEqual([]);
    });
  });

  describe("a PascalCase process object without the bundle wrapper", () => {
    it("converts a string ElementParameters like a bundle entry", () => {
      const result = okOf(JSON.stringify(apiEntry));
      expect(result.format).toBe("single");
      expect(result.processes).toHaveLength(1);
      expect(result.processes[0].processJson).toBe(JSON.stringify(bundleProcessToSingle(apiEntry, undefined)));
      expect(result.processes[0].routes).toEqual(apiProcess.routes);
      expect(result.processes[0].routes).toEqual([SAMPLE_ROUTE]);
    });

    it("converts an array ElementParameters the same way, with the same routes", () => {
      const withArray = { ...apiEntry, ElementParameters: JSON.parse(String(apiEntry.ElementParameters)) };
      const result = okOf(JSON.stringify(withArray));
      expect(result.format).toBe("single");
      expect(result.processes[0].processJson).toBe(JSON.stringify(bundleProcessToSingle(apiEntry, undefined)));
      expect(result.processes[0].routes).toEqual(apiProcess.routes);
    });
  });
});

describe("routes", () => {
  it("come from the EXPOSES edges: the API exposes its trigger route, the helper none", () => {
    expect(apiProcess.routes).toEqual([SAMPLE_ROUTE]);
    expect(helperProcess.routes).toEqual([]);
  });

  it("leave processJson readable by extractGraph, with the EXPOSES edge", () => {
    const graph = extractGraph(apiProcess.processJson);
    expect(graph.ok).toBe(true);
    const exposes = graph.ok ? graph.edges.filter((edge) => edge.rel === "EXPOSES") : [];
    expect(exposes.map((edge) => edge.toLabel)).toEqual(["GET /api/v1/sample/items"]);
  });
});

describe("bundleProcessToSingle", () => {
  it.each(Object.entries(ELEMENT_TYPE_NAMES))("maps Type %s to %s", (code, name) => {
    expect(typesOf(convertElements([{ Id: "E1", Type: Number(code) }]))).toEqual([name]);
  });

  it.each([
    ["startEvent", "Start"],
    ["endEvent", "Return"],
    ["task", "Task"],
    ["scriptTask", "Expression"],
    ["exclusiveGateway", "Decision"],
    ["inclusiveGateway", "InclusiveGateway"],
    ["sequenceFlow", "ConditionBranch"],
    ["intermediateThrowEvent", "Throw"],
    ["intermediateCatchEvent", "Catch"],
    ["callActivity", "CallActivity"],
    ["subProcess", "SubProcess"],
  ])("maps a null Type from the BPMN tag %s to %s", (tag, name) => {
    const bpmn = `<bpmn2:${tag} id="E1" name="x" />`;
    expect(typesOf(convertElements([{ Id: "E1", Type: null }], bpmn))).toEqual([name]);
  });

  it("gives Unknown for a null Type with no BPMN tag, and Unknown<n> for an unmapped number", () => {
    expect(typesOf(convertElements([{ Id: "A", Type: null }, { Id: "B", Type: 99 }]))).toEqual(["Unknown", "Unknown99"]);
  });

  it("gives Unknown when the BPMN tag has no mapping", () => {
    expect(typesOf(convertElements([{ Id: "A", Type: null }], `<bpmn2:serviceTask id="A" />`))).toEqual(["Unknown"]);
  });

  it("uses the BPMN tag for an unmapped number, and keeps a string Type", () => {
    const bpmn = `<bpmn2:task id="A" /><bpmn2:scriptTask id="B" />`;
    expect(typesOf(convertElements([{ Id: "A", Type: 99 }, { Id: "B", Type: "Decision" }], bpmn))).toEqual([
      "Task",
      "Decision",
    ]);
  });

  it("matches the BPMN id literally, so a dot does not match another character", () => {
    expect(typesOf(convertElements([{ Id: "Task.1", Type: null }], `<bpmn2:scriptTask id="Task-1" />`))).toEqual(["Unknown"]);
    expect(typesOf(convertElements([{ Id: "Task.1", Type: null }], `<bpmn2:scriptTask id="Task.1" />`))).toEqual([
      "Expression",
    ]);
  });

  it("maps every fixture element of the API process, including the null and 99 cases", () => {
    expect(elementsOf(apiProcess.processJson).map((element) => [element.id, element.type])).toEqual([
      ["StartEvent_1", "Start"],
      ["Expression_1", "Expression"],
      ["ServiceTask_1", "Task"],
      ["EndEvent_1", "Return"],
      ["SequenceFlow_1", "ConditionBranch"],
      ["ScriptTask_1", "Expression"],
      ["Legacy_1", "Unknown99"],
    ]);
  });

  it("copies Parameters unchanged and camel-cases the element keys", () => {
    const sourceElements: Array<{ Parameters: unknown }> = JSON.parse(String(apiEntry.ElementParameters));
    const converted = elementsOf(apiProcess.processJson);
    expect(converted.map((element) => element.parameters)).toEqual(sourceElements.map((element) => element.Parameters));
    expect(converted[0]).toMatchObject({
      id: "StartEvent_1",
      type: "Start",
      selectedTypeId: "HttpApiTrigger",
      isDefault: true,
      shouldNotLogResult: false,
      maxRetryCount: 0,
    });
    expect(
      converted.every((element) => Object.keys(element).every((key) => key.charAt(0) === key.charAt(0).toLowerCase())),
    ).toBe(true);
  });

  it("returns null when ElementParameters is missing, unparseable or not an array", () => {
    expect(bundleProcessToSingle({ Bpmn: "" }, undefined)).toBeNull();
    expect(bundleProcessToSingle({ ElementParameters: "[bad" }, undefined)).toBeNull();
    expect(bundleProcessToSingle({ ElementParameters: "{}" }, undefined)).toBeNull();
    expect(bundleProcessToSingle({ ElementParameters: 5 }, undefined)).toBeNull();
  });

  it("accepts ElementParameters as an array as well as a JSON string", () => {
    const element = { Id: "A", Type: 0, Parameters: {} };
    const fromArray = bundleProcessToSingle({ ElementParameters: [element] }, undefined);
    const fromText = bundleProcessToSingle({ ElementParameters: JSON.stringify([element]) }, undefined);
    expect(fromArray).not.toBeNull();
    expect(fromArray).toEqual(fromText);
  });

  it("drops entries of ElementParameters that are not objects", () => {
    expect(typesOf(convertElements([null, 3, "x", { Id: "A", Type: 1 }]))).toEqual(["Task"]);
  });

  it("converts the top-level fields", () => {
    expect(bundleProcessToSingle(apiEntry, fixture.LinkedSubProcess)).toMatchObject({
      name: "Sample Items API",
      uniqueIdentifier: UID_API,
      version: 3,
      isSubprocess: false,
      tags: ["sample", "api"],
      requiredEnvironmentVariables: ["SAMPLE_API_BASE"],
      bpmn: apiEntry.Bpmn,
    });
  });

  it("defaults version to 1 and the lists and text to empty when they are missing", () => {
    expect(bundleProcessToSingle({ ElementParameters: "[]" }, undefined)).toEqual({
      name: "",
      description: "",
      uniqueIdentifier: "",
      version: 1,
      isSubprocess: false,
      tags: [],
      requiredEnvironmentVariables: [],
      bpmn: "",
      triggers: [],
      linkedSubprocesses: [],
      linkedTasks: [],
      elementParameters: [],
    });
  });

  it("reads triggers from TriggersJson, and gives [] when it is missing or bad", () => {
    expect(bundleProcessToSingle(apiEntry, undefined)?.triggers).toEqual(JSON.parse(String(apiEntry.TriggersJson)));
    expect(bundleProcessToSingle({ ElementParameters: "[]" }, undefined)?.triggers).toEqual([]);
    expect(bundleProcessToSingle({ ElementParameters: "[]", TriggersJson: "[bad" }, undefined)?.triggers).toEqual([]);
    expect(bundleProcessToSingle({ ElementParameters: "[]", TriggersJson: "{}" }, undefined)?.triggers).toEqual([]);
  });

  it("fills linkedSubprocesses from LinkedSubProcess under the process's UniqueIdentifier", () => {
    expect(bundleProcessToSingle(apiEntry, fixture.LinkedSubProcess)?.linkedSubprocesses).toEqual([
      { name: "Sample Items Helper", uniqueIdentifier: UID_HELPER, manualTriggersJson: "[]" },
    ]);
    expect(bundleProcessToSingle(helperEntry, fixture.LinkedSubProcess)?.linkedSubprocesses).toEqual([]);
    expect(bundleProcessToSingle(apiEntry, undefined)?.linkedSubprocesses).toEqual([]);
  });
});

describe("buildBundle", () => {
  it("writes the envelope with one Processes entry per input, in order, pretty-printed", () => {
    const text = buildBundle([apiProcess.processJson, helperProcess.processJson]);
    const bundle: { Version: string; LinkedTasks: unknown; Processes: Json[] } = JSON.parse(text);
    expect(bundle.Version).toBe("Acc41");
    expect(bundle.LinkedTasks).toEqual({});
    expect(bundle.Processes.map((p) => p.Name)).toEqual(["Sample Items API", "Sample Items Helper"]);
    expect(text).toBe(JSON.stringify(bundle, null, 2));
  });

  it("writes LinkedSubProcess only for subprocesses the elements call, and only with a known ManualTriggersJson", () => {
    const text = singleExport({
      uniqueIdentifier: UID_API,
      elementParameters: [
        httpStart("HttpApiTrigger", "api/v1/sample/items", "GET"),
        { id: "C1", type: "CallActivity", name: "Call helper", selectedTypeId: UID_HELPER, parameters: {} },
        { id: "C2", type: "CallActivity", name: "Call other", selectedTypeId: "other-guid", parameters: {} },
      ],
      linkedSubprocesses: [
        { name: "Sample Items Helper", uniqueIdentifier: UID_HELPER, manualTriggersJson: "[]" },
        { name: "Other", uniqueIdentifier: "other-guid" },
        { name: "Not called", uniqueIdentifier: "unused-guid", manualTriggersJson: "[]" },
      ],
    });
    const bundle = JSON.parse(buildBundle([text]));
    expect(bundle.LinkedSubProcess).toEqual({
      [UID_API]: [{ SubProcessName: "Sample Items Helper", SubProcessGuid: UID_HELPER, ManualTriggersJson: "[]" }],
    });
    expect(JSON.parse(bundle.Processes[0].UsedSubprocessesJson)).toEqual({
      [UID_HELPER]: ["__localCall"],
      "other-guid": ["__localCall"],
    });
    // The fixture's API process calls no subprocess, so nothing is linked for it.
    expect(JSON.parse(buildBundle([apiProcess.processJson])).LinkedSubProcess).toEqual({});
  });

  it("skips unparseable inputs and inputs that are not objects", () => {
    const bundle = JSON.parse(buildBundle(["{bad", "[]", apiProcess.processJson]));
    expect(bundle.Processes.map((p: Json) => p.Name)).toEqual(["Sample Items API"]);
  });

  it("writes PascalCase elements with a numeric Type, and keeps an unknown name as a string", () => {
    const bundle = JSON.parse(buildBundle([apiProcess.processJson]));
    const elements: Json[] = JSON.parse(bundle.Processes[0].ElementParameters);
    expect(elements.map((element) => element.Type)).toEqual([0, 12, 1, 5, 4, 12, "Unknown99"]);
    expect(elements[0]).toMatchObject({ Id: "StartEvent_1", SelectedTypeId: "HttpApiTrigger", IsDefault: true });
    expect(elements.some((element) => "type" in element)).toBe(false);
  });

  it("keeps the input triggers when there are any", () => {
    const triggers = [{ $type: "HttpApiTrigger", config: {}, name: "Given", id: "T1", shouldNotLogParameters: false }];
    const bundle = JSON.parse(buildBundle([singleExport({ triggers })]));
    expect(JSON.parse(bundle.Processes[0].TriggersJson)).toEqual(triggers);
  });

  it("generates TriggersJson from the HTTP Start element when there are no triggers", () => {
    const bundle = JSON.parse(buildBundle([singleExport()]));
    expect(JSON.parse(bundle.Processes[0].TriggersJson)).toEqual([
      {
        $type: "HttpApiTrigger",
        config: { routeTemplate: "api/v1/sample/items", httpMethod: "GET", basePath: "/api/v1/sample" },
        name: "HTTP API trigger",
        id: "StartEvent_1",
        shouldNotLogParameters: null,
      },
    ]);
  });

  it("generates triggers for HttpTrigger Starts only, and ignores other elements", () => {
    const text = singleExport({
      elementParameters: [
        httpStart("HttpTrigger", "api/v1/sample/a", "GET"),
        { id: "S2", type: "Start", name: "Schedule", selectedTypeId: "ScheduleTrigger", parameters: {} },
        { id: "T1", type: "Task", name: "Task", selectedTypeId: "HttpApiTrigger", parameters: {} },
      ],
    });
    const bundle = JSON.parse(buildBundle([text]));
    expect(JSON.parse(bundle.Processes[0].TriggersJson).map((t: Json) => t.$type)).toEqual(["HttpTrigger"]);
  });

  it("leaves unknown build fields null instead of inventing them (T078)", () => {
    const bundle = JSON.parse(buildBundle([JSON.stringify({ name: "Bare" })]));
    expect(Object.keys(bundle.Processes[0])).toEqual([...PROCESS_KEYS]);
    expect(bundle.Processes[0]).toMatchObject({
      Name: "Bare",
      Version: 1,
      IsSubprocess: false,
      Tags: [],
      RequiredEnvironmentVariables: [],
      ElementParameters: "[]",
      TriggersJson: "[]",
      ManualTriggerJson: "[]",
      GraphJson: "",
      TagString: null,
      Modified: null,
      Modifier: null,
      AssemblyName: "Frends.ExecutableProcess.frends_bare",
      PackageId: null,
      PackageVersion: null,
      UsedTasksJson: "[]",
      UsedSubprocessesJson: "{}",
      ProcessExecutionVersion: null,
      FrendsVersion: null,
      TargetFramework: null,
      PromotedResultVariablesJson: "[]",
      MajorVersion: null,
      MinorVersion: null,
      IsForMonitoringRule: false,
    });
  });

  it("gives an empty Processes array for no inputs", () => {
    expect(JSON.parse(buildBundle([]))).toEqual({ Version: "Acc41", LinkedTasks: {}, LinkedSubProcess: {}, Processes: [] });
  });
});

describe("round trip (S10)", () => {
  for (const original of [apiProcess, helperProcess]) {
    it(`gives back the same name, uniqueIdentifier, isSubprocess, routes and elements for ${original.name}`, () => {
      const back = okOf(buildBundle([original.processJson]));
      expect(back.format).toBe("bundle");
      expect(back.processes).toHaveLength(1);
      const [again] = back.processes;
      expect(again).toMatchObject({
        name: original.name,
        uniqueIdentifier: original.uniqueIdentifier,
        isSubprocess: original.isSubprocess,
        routes: original.routes,
      });
      expect(keyFields(again.processJson)).toEqual(keyFields(original.processJson));
    });
  }

  it("keeps triggers", () => {
    const [again] = okOf(buildBundle([apiProcess.processJson])).processes;
    expect(singleOf(again.processJson).triggers).toEqual(singleOf(apiProcess.processJson).triggers);
  });

  it("keeps a draft's route, with TriggersJson generated from its Start element", () => {
    const [again] = okOf(buildBundle([singleExport()])).processes;
    expect(again.routes).toEqual([SAMPLE_ROUTE]);
    expect(singleOf(again.processJson).triggers).toEqual([
      {
        $type: "HttpApiTrigger",
        config: { routeTemplate: "api/v1/sample/items", httpMethod: "GET", basePath: "/api/v1/sample" },
        name: "HTTP API trigger",
        id: "StartEvent_1",
        shouldNotLogParameters: null,
      },
    ]);
  });
});

describe("dependencies and build fields (T078, SPEC-frends-export S3/S4)", () => {
  const TASK = "6f1d0c2e-1111-4a2b-8c3d-000000000001";
  const OTHER_TASK = "6f1d0c2e-1111-4a2b-8c3d-000000000002";
  const SUB = "6f1d0c2e-2222-4a2b-8c3d-000000000003";
  const PROCESS = "6f1d0c2e-3333-4a2b-8c3d-000000000004";
  const draft = (extra: Json = {}) =>
    JSON.stringify({
      name: "Sample Draft Items",
      description: "Synthetic.",
      uniqueIdentifier: PROCESS,
      version: 1,
      majorVersion: 0,
      minorVersion: 1,
      isSubprocess: false,
      bpmn: "",
      frendsVersion: "9.9.9.1",
      processExecutionVersion: "9.1.0",
      targetFramework: "net-sample",
      modified: "2026-12-02T10:00:00.000",
      modifier: "frends-docs",
      elementParameters: [
        { ...httpStart("HttpApiTrigger", "api/v1/sample/items", "GET"), extra: "dropped" },
        {
          id: "Activity_1",
          type: "Task",
          name: "Call",
          selectedTypeId: `/ProcessTask/${TASK}/v2`,
          parameters: { input: { Url: { mode: "text", value: "{{#env.Demo.BaseUrl}}/items" } } },
          shouldDispose: null,
        },
        { id: "Activity_2", type: "Expression", name: "Keep", promoteResultAs: "RequestId", parameters: { v: { mode: "csharp", value: "#env.Demo.Key" } } },
        { id: "Activity_3", type: "CallActivity", name: "Sub", selectedTypeId: SUB, parameters: {} },
        { id: "Activity_4", type: "Task", name: "Second", selectedTypeId: `/ProcessTask/${OTHER_TASK}/v1`, parameters: {} },
        { id: "End", type: "Return", selectedTypeId: "HttpResult", parameters: {} },
      ],
      linkedTasks: [
        { id: TASK.toUpperCase(), packageId: "Sample.Http", packageVersion: "1.2.3", name: "Sample.Http.Request(Input)", frameworkIdentifier: ".NETFramework" },
        { id: OTHER_TASK, packageId: "", packageVersion: "1.0.0", name: "Broken", frameworkIdentifier: ".NETFramework" },
      ],
      linkedSubprocesses: [{ name: "Sample Sub", uniqueIdentifier: SUB, manualTriggersJson: "[]" }],
      ...extra,
    });
  const processOf = (text: string): Json => JSON.parse(buildBundle([text])).Processes[0];

  it("derives UsedTasksJson (GUID upper case), UsedSubprocessesJson, env vars and promoted results from the elements", () => {
    const process = processOf(draft());
    expect(JSON.parse(String(process.UsedTasksJson))).toEqual([
      `/ProcessTask/${TASK.toUpperCase()}/v2`,
      `/ProcessTask/${OTHER_TASK.toUpperCase()}/v1`,
    ]);
    expect(JSON.parse(String(process.UsedSubprocessesJson))).toEqual({ [SUB]: ["__localCall"] });
    expect(process.RequiredEnvironmentVariables).toEqual(["Demo.BaseUrl", "Demo.Key"]);
    expect(JSON.parse(String(process.PromotedResultVariablesJson))).toEqual(["RequestId"]);
  });

  it("links only tasks with complete package metadata; a task without it gets no entry (S4)", () => {
    const bundle = JSON.parse(buildBundle([draft()]));
    expect(bundle.LinkedTasks).toEqual({
      [PROCESS]: [
        { Id: TASK, PackageId: "Sample.Http", PackageVersion: "1.2.3", Name: "Sample.Http.Request(Input)", FrameworkIdentifier: ".NETFramework" },
      ],
    });
    expect(bundle.LinkedSubProcess).toEqual({ [PROCESS]: [{ SubProcessName: "Sample Sub", SubProcessGuid: SUB, ManualTriggersJson: "[]" }] });
  });

  it("writes every element with exactly the Frends element keys, absent ones null, unknown ones dropped", () => {
    const elements: Json[] = JSON.parse(String(processOf(draft()).ElementParameters));
    for (const element of elements) expect(Object.keys(element)).toEqual([...ELEMENT_KEYS]);
    expect(elements[1]).toMatchObject({ Id: "Activity_1", Type: 1, IsDefault: null, MaxRetryCount: null });
    expect(elements.some((element) => "ShouldDispose" in element || "Extra" in element)).toBe(false);
  });

  it("copies the target build values and derives package names, reporting which were derived", () => {
    const { text, derived } = buildBundleDetailed([draft()]);
    const process: Json = JSON.parse(text).Processes[0];
    expect(process).toMatchObject({
      FrendsVersion: "9.9.9.1",
      ProcessExecutionVersion: "9.1.0",
      TargetFramework: "net-sample",
      Modified: "2026-12-02T10:00:00.000",
      Modifier: "frends-docs",
      MajorVersion: 0,
      MinorVersion: 1,
      PackageVersion: "0.1.1.0",
      AssemblyName: "Frends.ExecutableProcess.frends_sampledraf",
      PackageId: `sampledraf${PROCESS.replace(/-/g, "")}`,
    });
    expect(derived.map((entry) => entry.field)).toEqual(["AssemblyName", "PackageId", "PackageVersion"]);
  });

  it("keeps a process's own build fields instead of deriving them", () => {
    const { text, derived } = buildBundleDetailed([
      draft({ assemblyName: "Own.Assembly", packageId: "ownpackage", packageVersion: "1.1.17.0" }),
    ]);
    expect(JSON.parse(text).Processes[0]).toMatchObject({ AssemblyName: "Own.Assembly", PackageId: "ownpackage", PackageVersion: "1.1.17.0" });
    expect(derived).toEqual([]);
  });

  it("import keeps LinkedTasks and the build fields, so exporting again gives them back (S2)", () => {
    const original = JSON.parse(buildBundle([draft({ assemblyName: "Own.Assembly", packageId: "ownpackage", packageVersion: "0.1.1.0" })]));
    const [imported] = okOf(JSON.stringify(original)).processes;
    const single = singleOf(imported.processJson);
    expect(single).toMatchObject({
      frendsVersion: "9.9.9.1",
      processExecutionVersion: "9.1.0",
      targetFramework: "net-sample",
      assemblyName: "Own.Assembly",
      packageId: "ownpackage",
      packageVersion: "0.1.1.0",
      majorVersion: 0,
      minorVersion: 1,
      modified: "2026-12-02T10:00:00.000",
      modifier: "frends-docs",
      linkedTasks: [{ id: TASK, packageId: "Sample.Http", packageVersion: "1.2.3", name: "Sample.Http.Request(Input)", frameworkIdentifier: ".NETFramework" }],
    });
    const again = JSON.parse(buildBundle([imported.processJson]));
    expect(again.LinkedTasks).toEqual(original.LinkedTasks);
    expect(again.LinkedSubProcess).toEqual(original.LinkedSubProcess);
    for (const key of PROCESS_KEYS) expect([key, again.Processes[0][key]]).toEqual([key, original.Processes[0][key]]);
  });
});
