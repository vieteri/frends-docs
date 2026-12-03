import yaml from "js-yaml";
import { describe, expect, it } from "vitest";
import {
  MAX_DRAFT_STEPS,
  NO_ENDPOINT,
  type DraftInput,
  type DraftStep,
  type DraftTemplates,
  type ScheduleSpec,
  type TriggerSpec,
  type TriggerTemplate,
} from "./apiTypes";
import { buildBundle } from "./frendsBundle";
import { parseProcessInput } from "./frendsPrompt";
import { validateFrendsBundle } from "./frendsValidate";
import { extractGraph } from "./graphExtract";
import { buildDraftExport, draftBpmnXml, operationForDraft } from "./processSkeleton";

/** Synthetic spec: a GET with a 200 example, and a POST that answers 201 with a schema example. */
const SPEC = {
  openapi: "3.0.1",
  info: { title: "Sample API", version: "2.1.0" },
  servers: [{ url: "https://api.example.com/api/v1/sample" }],
  paths: {
    "/items/{id}": {
      get: {
        summary: "  Get an item  ",
        description: "Returns one item by id.",
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "integer" } }],
        responses: {
          "200": { description: "OK", content: { "application/json": { example: { id: 1, name: "Widget" } } } },
          "404": { description: "Not found" },
        },
      },
      post: {
        summary: "Create an item",
        requestBody: { content: { "application/json": { schema: { type: "object" } } } },
        responses: {
          "201": {
            description: "Created",
            content: { "application/json": { schema: { type: "object", example: { id: 2 } } } },
          },
        },
      },
    },
  },
};

const THREE_STEPS: DraftStep[] = [
  { name: "Validate item id", description: "Check that the id is a number." },
  { name: "Read item from backend", description: "Call the item service with the id." },
  { name: "Map response", description: "Return the item as JSON." },
];

/** Real operation data for GET /items/{id} (from SPEC), with the given steps. */
function draftFor(steps: DraftStep[], overrides: Partial<DraftInput> = {}): DraftInput {
  const operation = operationForDraft(SPEC, "GET", "/items/{id}");
  if (!operation) throw new Error("the synthetic spec lost its GET operation");
  return {
    name: "Get an item",
    description: "Reads one item by id.",
    method: "GET",
    basePath: operation.basePath,
    path: "/items/{id}",
    openApiDocument: operation.openApiDocument,
    steps,
    successStatus: operation.successStatus,
    exampleBody: operation.exampleBody,
    uniqueIdentifier: "6f1c2a3e-1111-4222-8333-444455556666",
    ...overrides,
  };
}

type Element = {
  id: string;
  type: string;
  parameters: Record<string, unknown>;
  name: string | null;
  description: string | null;
};
type Exported = {
  name: string;
  bpmn: string;
  elementParameters: Element[];
  manualTrigger: Record<string, unknown>[];
  [key: string]: unknown;
};

function exportOf(input: DraftInput): Exported {
  return JSON.parse(buildDraftExport(input));
}

/** Ids of the start, step and end elements in the BPMN, in document order. */
function bpmnElementIds(bpmn: string): string[] {
  return [...bpmn.matchAll(/<bpmn2:(?:startEvent|task|callActivity|scriptTask|endEvent) id="([^"]+)"/g)].map(
    (m) => m[1]!,
  );
}

describe("operationForDraft", () => {
  it("returns the base path, summary, description and success status of a GET", () => {
    expect(operationForDraft(SPEC, "GET", "/items/{id}")).toMatchObject({
      basePath: "/api/v1/sample",
      successStatus: 200,
      summary: "Get an item",
      description: "Returns one item by id.",
      exampleBody: JSON.stringify({ id: 1, name: "Widget" }, null, 2),
    });
  });

  it("takes the 201 and the schema example for a POST", () => {
    expect(operationForDraft(SPEC, "POST", "/items/{id}")).toMatchObject({
      successStatus: 201,
      summary: "Create an item",
      description: "",
      exampleBody: JSON.stringify({ id: 2 }, null, 2),
    });
  });

  it("writes the OpenAPI document as genuine exports do: JSON with the API's info and servers, this operation and all components (T091)", () => {
    const withComponents = { ...SPEC, components: { schemas: { Item: { type: "object" } } } };
    const operation = operationForDraft(withComponents, "GET", "/items/{id}");
    const text = operation?.openApiDocument ?? "";
    expect(JSON.parse(text)).toEqual({
      openapi: "3.0.1",
      info: SPEC.info,
      servers: SPEC.servers,
      paths: { "/items/{id}": { get: SPEC.paths["/items/{id}"].get } },
      components: { schemas: { Item: { type: "object" } } },
    });
    expect(text).toBe(JSON.stringify(JSON.parse(text), null, 2));
    expect(Object.keys(JSON.parse(text))).toEqual(["openapi", "info", "servers", "paths", "components"]);
  });

  it("returns null for a missing operation, a missing path or a spec that is not an object", () => {
    expect(operationForDraft(SPEC, "DELETE", "/items/{id}")).toBeNull();
    expect(operationForDraft(SPEC, "GET", "/nope")).toBeNull();
    expect(operationForDraft(null, "GET", "/items/{id}")).toBeNull();
  });

  it("falls back to openapi 3.0.1, version 1.0.0, the root base path and a title from the method and path", () => {
    const swagger2Like = { paths: { "/a": { get: { responses: {} } } } };
    const operation = operationForDraft(swagger2Like, "GET", "/a");
    expect(operation?.basePath).toBe("");
    expect(yaml.load(operation?.openApiDocument ?? "")).toMatchObject({
      openapi: "3.0.1",
      info: { title: "GET /a", version: "1.0.0" },
      servers: [{ url: "/" }],
    });
  });

  it("answers 200 with an empty body when the operation has no 2xx response", () => {
    const spec = { paths: { "/a": { get: { responses: { default: { content: { "application/json": { example: { x: 1 } } } } } } } } };
    expect(operationForDraft(spec, "GET", "/a")).toMatchObject({ successStatus: 200, exampleBody: "" });
  });

  it("takes the smallest numeric 2xx key and ignores 2XX and default", () => {
    const responses = {
      "2XX": { description: "range" },
      default: { description: "fallback" },
      "204": { description: "No content" },
      "201": { description: "Created" },
    };
    expect(operationForDraft({ paths: { "/a": { put: { responses } } } }, "PUT", "/a")?.successStatus).toBe(201);
  });

  it.each([
    ["the content example", { example: { a: 1 }, examples: { x: { value: { b: 2 } } } }, { a: 1 }],
    ["the first examples value", { examples: { first: { value: { a: 1 } }, second: { value: { b: 2 } } } }, { a: 1 }],
    ["the schema example", { schema: { type: "object", example: { c: 3 } } }, { c: 3 }],
    ["a falsy example of zero", { example: 0 }, 0],
    ["a falsy example of false", { example: false }, false],
    ["a null example", { example: null }, null],
  ])("takes %s as the example body", (_label, mediaType, expected) => {
    const spec = { paths: { "/a": { get: { responses: { "200": { content: { "application/json": mediaType } } } } } } };
    expect(operationForDraft(spec, "GET", "/a")?.exampleBody).toBe(JSON.stringify(expected, null, 2));
  });

  it("answers an empty example body when the response has no example", () => {
    const spec = { paths: { "/a": { get: { responses: { "200": { content: { "application/json": {} } } } } } } };
    expect(operationForDraft(spec, "GET", "/a")?.exampleBody).toBe("");
  });

  it("trims summary and description, and answers empty strings when they are missing", () => {
    const spec = { paths: { "/a": { get: { summary: "  Hi  ", description: "  there ", responses: {} } } } };
    expect(operationForDraft(spec, "GET", "/a")).toMatchObject({ summary: "Hi", description: "there" });
    expect(operationForDraft({ paths: { "/a": { get: {} } } }, "GET", "/a")).toMatchObject({ summary: "", description: "" });
  });
});

describe("buildDraftExport", () => {
  it("is JSON with the single-export header and the three steps as Expressions", () => {
    const exported = exportOf(draftFor(THREE_STEPS));
    expect(exported).toMatchObject({
      triggers: [],
      majorVersion: 0,
      minorVersion: 1,
      changeDescription: "Draft generated from the API spec",
      targetFramework: null,
      name: "Get an item",
      uniqueIdentifier: "6f1c2a3e-1111-4222-8333-444455556666",
      version: 1,
      isDraft: false,
      isSubprocess: false,
      apiSpecId: null,
      processVariables: [],
    });
    expect(exported.elementParameters.map((element) => element.id)).toEqual([
      "StartEvent_DRAFT",
      "Activity_draft1",
      "Activity_draft2",
      "Activity_draft3",
      "EndEvent_DRAFT",
    ]);
  });

  it("gives the Start the route, the HTTP method and the operation's OpenAPI", () => {
    const [start] = exportOf(draftFor(THREE_STEPS)).elementParameters;
    expect(start).toMatchObject({
      id: "StartEvent_DRAFT",
      type: "Start",
      selectedTypeId: "HttpApiTrigger",
      name: "/api/v1/sample/items/{id}",
      description: "Reads one item by id.",
      promoteResultAs: null,
      isDefault: null,
    });
    expect(start?.parameters).toMatchObject({
      routeTemplate: "api/v1/sample/items/{id}",
      isPrivate: false,
      corsEnabled: false,
      allowedSchemes: "HTTPS",
      httpMethod: "GET",
      basePath: "/api/v1/sample",
      auth: "ApiKey",
      oAuth2Options: null,
      references: ["data", "data.httpBody", "data.query", "data.path", "data.header"],
    });
    expect(yaml.load(String(start?.parameters.openApiDocument))).toMatchObject({ paths: { "/items/{id}": { get: {} } } });
  });

  it("gives each step a placeholder Expression that assigns a TODO string", () => {
    const expressions = exportOf(draftFor(THREE_STEPS)).elementParameters.filter((element) => element.type === "Expression");
    expect(expressions[1]).toMatchObject({
      id: "Activity_draft2",
      name: "Read item from backend",
      description: "Call the item service with the id.",
      parameters: {
        variableName: "step2",
        variableExpression: { mode: "csharp", value: '"TODO"' },
        shouldAssignVariable: { mode: "toggle", value: true },
      },
    });
  });

  it("ends with a Return that carries the first 2xx status, the example body and JSON content", () => {
    const end = exportOf(draftFor(THREE_STEPS)).elementParameters.at(-1);
    expect(end).toMatchObject({ id: "EndEvent_DRAFT", type: "Return", selectedTypeId: "HttpResult", name: "Response" });
    expect(end?.parameters.httpResult).toEqual({
      httpStatusCode: { mode: "integer", value: 200 },
      httpContent: { mode: "text", value: JSON.stringify({ id: 1, name: "Widget" }, null, 2) },
      httpContentType: { mode: "text", value: "application/json" },
      httpContentEncoding: { mode: "text", value: "utf-8" },
      httpHeaders: [],
    });
  });

  it("keeps the graph extractor, the parser and the BPMN in agreement", () => {
    const json = buildDraftExport(draftFor(THREE_STEPS));
    const graph = extractGraph(json);
    expect(graph.ok).toBe(true);
    if (!graph.ok) return;
    expect(graph.edges.filter((edge) => edge.rel === "EXPOSES").map((edge) => edge.toKey)).toEqual([
      "ep:GET /api/v1/sample/items/{id}",
    ]);
    expect(parseProcessInput(json).data).not.toBeNull();

    const { bpmn, elementParameters } = exportOf(draftFor(THREE_STEPS));
    const bpmnIds = bpmnElementIds(bpmn);
    expect(bpmnIds).toHaveLength(elementParameters.length);
    expect(new Set(bpmnIds)).toEqual(new Set(elementParameters.map((element) => element.id)));
  });

  it("makes every sequence flow point at elements that exist, one flow between each pair of neighbours", () => {
    const { bpmn } = exportOf(draftFor(THREE_STEPS));
    const ids = new Set(bpmnElementIds(bpmn));
    const flows = [...bpmn.matchAll(/<bpmn2:sequenceFlow id="([^"]+)" sourceRef="([^"]+)" targetRef="([^"]+)"/g)];
    expect(flows.map((flow) => flow[1])).toEqual(["Flow_draft1", "Flow_draft2", "Flow_draft3", "Flow_draft4"]);
    for (const [, , source, target] of flows) {
      expect(ids.has(source!)).toBe(true);
      expect(ids.has(target!)).toBe(true);
    }
    expect(bpmn).toContain('<bpmn2:outgoing>Flow_draft1</bpmn2:outgoing>');
    expect(bpmn).toContain('<bpmn2:incoming>Flow_draft4</bpmn2:incoming>');
  });

  it("draws a shape per node and an edge per flow, from the right of each source to the left of each target", () => {
    const { bpmn } = exportOf(draftFor(THREE_STEPS));
    expect(bpmn).toContain('<dc:Bounds x="184" y="153" width="36" height="36" />');
    expect(bpmn).toContain('<dc:Bounds x="280" y="131" width="100" height="80" />');
    expect(bpmn).toContain('<dc:Bounds x="600" y="131" width="100" height="80" />');
    // End sits 192 right of the last step (600 + 160 + 32).
    expect(bpmn).toContain('<dc:Bounds x="792" y="153" width="36" height="36" />');
    expect(bpmn).toContain(
      '<bpmndi:BPMNEdge id="Flow_draft1_di" bpmnElement="Flow_draft1"><di:waypoint x="220" y="171" /><di:waypoint x="280" y="171" /></bpmndi:BPMNEdge>',
    );
    expect(bpmn).toContain(
      '<bpmndi:BPMNEdge id="Flow_draft4_di" bpmnElement="Flow_draft4"><di:waypoint x="700" y="171" /><di:waypoint x="792" y="171" /></bpmndi:BPMNEdge>',
    );
  });

  it("escapes the XML special characters in element names", () => {
    const { bpmn, elementParameters } = exportOf(
      draftFor([{ name: 'A & <B> "x" \'y\'', description: "" }]),
    );
    expect(bpmn).toContain('name="A &amp; &lt;B&gt; &quot;x&quot; &apos;y&apos;"');
    expect(bpmn).not.toContain("A & <B>");
    expect(elementParameters[1]?.name).toBe('A & <B> "x" \'y\'');
  });

  it("escapes a step named A & <B> in the BPMN and keeps the raw name in the JSON", () => {
    const { bpmn, elementParameters } = exportOf(draftFor([{ name: "A & <B>", description: "" }]));
    expect(bpmn).toContain('<bpmn2:scriptTask id="Activity_draft1" name="A &amp; &lt;B&gt;">');
    expect(elementParameters[1]?.name).toBe("A & <B>");
  });

  it("is deterministic for the same input", () => {
    const input = draftFor(THREE_STEPS);
    expect(buildDraftExport(input)).toBe(buildDraftExport(input));
  });

  it("keeps the first MAX_DRAFT_STEPS steps and drops the rest", () => {
    const many: DraftStep[] = Array.from({ length: 10 }, (_, index) => ({
      name: `Step ${index + 1}`,
      description: `Does step ${index + 1}.`,
    }));
    const { bpmn, elementParameters } = exportOf(draftFor(many));
    const expressions = elementParameters.filter((element) => element.type === "Expression");
    expect(MAX_DRAFT_STEPS).toBe(8);
    expect(expressions).toHaveLength(8);
    expect(expressions.map((element) => element.name)).toEqual(many.slice(0, 8).map((step) => step.name));
    expect(bpmn.match(/<bpmn2:scriptTask /g)).toHaveLength(8);
    expect(bpmn).not.toContain("Activity_draft9");
  });

  it("with no steps is a Start straight to the Return", () => {
    const { bpmn, elementParameters } = exportOf(draftFor([]));
    expect(elementParameters.map((element) => element.type)).toEqual(["Start", "Return"]);
    expect(bpmn).not.toContain("scriptTask");
    expect(bpmn).toContain(
      '<bpmn2:sequenceFlow id="Flow_draft1" sourceRef="StartEvent_DRAFT" targetRef="EndEvent_DRAFT" />',
    );
    // With no steps the End sits at x = 280.
    expect(bpmn).toContain('<dc:Bounds x="280" y="153" width="36" height="36" />');
    expect(bpmnElementIds(bpmn)).toEqual(["StartEvent_DRAFT", "EndEvent_DRAFT"]);
  });
});

/** Synthetic archive HTTP Task, cleared the way the archive templates are (no URL, no secrets). */
const HTTP_TEMPLATE = {
  id: "Activity_archive",
  type: "Task",
  parameters: {
    input: {
      Method: { mode: "select", value: "GET" },
      Url: { mode: "text", value: "" },
      Message: { mode: "text", value: "" },
      Headers: { mode: "text", value: "" },
    },
    options: {
      Authentication: { mode: "select", value: "None" },
      ConnectionTimeoutSeconds: { mode: "int", value: 30 },
    },
  },
  selectedTypeId: "/ProcessTask/00000000-0000-0000-0000-000000000001/v2",
  promoteResultAs: null,
  name: "Get data",
  description: null,
  isDefault: null,
  shouldRetry: false,
  maxRetryCount: null,
  shouldNotLogResult: null,
};

/** Synthetic archive CallActivity with its parameter cleared, keyed by the lowercased subprocess GUID. */
const SUBPROCESS_GUID = "6f1c2a3e-aaaa-4bbb-8ccc-ddddeeeeffff";
const SUBPROCESS_CALL = {
  id: "Activity_archive",
  type: "CallActivity",
  parameters: { ItemId: { mode: "csharp", value: "" } },
  selectedTypeId: SUBPROCESS_GUID,
  promoteResultAs: null,
  name: "Load item",
  description: null,
  isDefault: null,
  shouldRetry: null,
  maxRetryCount: null,
  shouldNotLogResult: null,
};

const HTTP_TASK_GUID = "00000000-0000-0000-0000-000000000001";
const LINKED_TASK = {
  id: HTTP_TASK_GUID,
  packageId: "Sample.Http",
  packageVersion: "1.0.0",
  name: "Sample.Http.Request(Input, Options)",
  frameworkIdentifier: ".NETFramework",
};
const LINKED_SUBPROCESS = { name: "Load item", uniqueIdentifier: SUBPROCESS_GUID, manualTriggersJson: "[]" };

const TEMPLATES: DraftTemplates = {
  httpTask: { element: HTTP_TEMPLATE, linkedTask: LINKED_TASK },
  subprocessCalls: { [SUBPROCESS_GUID]: { element: SUBPROCESS_CALL, linkedSubprocess: LINKED_SUBPROCESS } },
};

const TARGET = { frendsVersion: "9.9.9.1", processExecutionVersion: "9.1.0", targetFramework: "net-sample" };

const HTTP_STEP: DraftStep = {
  name: "Get items",
  description: "Calls the items API.",
  kind: "http",
  http: { method: "get", url: "{{#env.Sample.BaseUrl}}/items" },
};

/** The GUID in upper case, so the template lookup has to ignore case. */
const SUBPROCESS_STEP: DraftStep = {
  name: "Load item",
  description: "Loads the item.",
  kind: "subprocess",
  subprocess: { name: "Load item", uniqueIdentifier: SUBPROCESS_GUID.toUpperCase() },
};

/** The graph edges of a draft export; fails the test when the extractor rejects the export. */
function edgesOf(json: string) {
  const graph = extractGraph(json);
  if (!graph.ok) throw new Error("extractGraph rejected the export");
  return graph.edges;
}

/** The C# literal in an Expression element's variableExpression, quotes included ("" when absent). */
function expressionValue(element: Element | undefined): string {
  const expression = element?.parameters.variableExpression;
  return typeof expression === "object" && expression !== null && "value" in expression
    ? String(expression.value)
    : "";
}

describe("buildDraftExport step kinds (round 10)", () => {
  it("builds an http step from the archive template as a Task with its URL and method", () => {
    const { bpmn, elementParameters } = exportOf(draftFor([HTTP_STEP], { templates: TEMPLATES }));
    expect(elementParameters[1]).toMatchObject({
      id: "Activity_draft1",
      type: "Task",
      selectedTypeId: "/ProcessTask/00000000-0000-0000-0000-000000000001/v2",
      name: "Get items",
      description: "Calls the items API.",
      shouldRetry: false,
    });
    expect(elementParameters[1]?.parameters).toEqual({
      input: {
        Method: { mode: "select", value: "GET" },
        Url: { mode: "text", value: "{{#env.Sample.BaseUrl}}/items" },
        Message: { mode: "text", value: "" },
        Headers: { mode: "text", value: "" },
      },
      options: {
        Authentication: { mode: "select", value: "None" },
        ConnectionTimeoutSeconds: { mode: "int", value: 30 },
      },
    });
    expect(bpmn).toContain('<bpmn2:task id="Activity_draft1" name="Get items">');
    expect(bpmn).toContain('<dc:Bounds x="280" y="131" width="100" height="80" />');
    expect(parseProcessInput(buildDraftExport(draftFor([HTTP_STEP], { templates: TEMPLATES }))).data).not.toBeNull();
  });

  it("gives the graph a CALLS_HTTP edge and a USES_ENV edge for the env var in the URL", () => {
    const edges = edgesOf(buildDraftExport(draftFor([HTTP_STEP], { templates: TEMPLATES })));
    expect(edges).toContainEqual(expect.objectContaining({ rel: "CALLS_HTTP", toKey: "envg:Sample" }));
    expect(edges).toContainEqual(expect.objectContaining({ rel: "USES_ENV", toKey: "env:Sample.BaseUrl" }));
  });

  it("gives two http steps from one template their own URLs", () => {
    const second: DraftStep = {
      ...HTTP_STEP,
      name: "Get orders",
      http: { method: "post", url: "https://api.example.com/orders" },
    };
    const { elementParameters } = exportOf(draftFor([HTTP_STEP, second], { templates: TEMPLATES }));
    expect(elementParameters[1]?.parameters).toMatchObject({
      input: { Method: { value: "GET" }, Url: { value: "{{#env.Sample.BaseUrl}}/items" } },
    });
    expect(elementParameters[2]?.parameters).toMatchObject({
      input: { Method: { value: "POST" }, Url: { value: "https://api.example.com/orders" } },
    });
  });

  it("without a template, builds the http step as an Expression holding the URL as a C# string", () => {
    const json = buildDraftExport(draftFor([HTTP_STEP]));
    const { bpmn, elementParameters } = exportOf(draftFor([HTTP_STEP]));
    expect(elementParameters[1]).toMatchObject({
      id: "Activity_draft1",
      type: "Expression",
      parameters: {
        variableName: "step1",
        variableExpression: { mode: "csharp", value: '"{{#env.Sample.BaseUrl}}/items"' },
      },
    });
    expect(bpmn).toContain('<bpmn2:scriptTask id="Activity_draft1" name="Get items">');
    expect(edgesOf(json)).toContainEqual(expect.objectContaining({ rel: "USES_ENV", toKey: "env:Sample.BaseUrl" }));
  });

  it("escapes a URL with quotes and backslashes as a C# literal that reads back as the URL", () => {
    const url = '{{#env.Sample.BaseUrl}}/a"b\\c';
    const step: DraftStep = { name: "Odd URL", description: "", kind: "http", http: { method: "GET", url } };
    const { elementParameters } = exportOf(draftFor([step]));
    const value = expressionValue(elementParameters[1]);
    expect(value).toBe('"{{#env.Sample.BaseUrl}}/a\\"b\\\\c"');
    // A C# literal with these escapes is also a JSON string, so JSON.parse reads it back.
    expect(JSON.parse(value)).toBe(url);
  });

  it("builds a subprocess step from the archive call as a CallActivity with its parameters", () => {
    const { bpmn, elementParameters } = exportOf(draftFor([SUBPROCESS_STEP], { templates: TEMPLATES }));
    expect(elementParameters[1]).toMatchObject({
      id: "Activity_draft1",
      type: "CallActivity",
      selectedTypeId: SUBPROCESS_GUID,
      name: "Load item",
      description: "Loads the item.",
      parameters: { ItemId: { mode: "csharp", value: "" } },
    });
    expect(bpmn).toContain('<bpmn2:callActivity id="Activity_draft1" name="Load item">');
  });

  it("gives CALLS_SUBPROCESS to the lowercased GUID of the subprocess", () => {
    const edges = edgesOf(buildDraftExport(draftFor([SUBPROCESS_STEP], { templates: TEMPLATES })));
    expect(edges).toContainEqual(
      expect.objectContaining({ rel: "CALLS_SUBPROCESS", toKey: `process:${SUBPROCESS_GUID}` }),
    );
  });

  it("without a template, builds a CallActivity with the GUID as selectedTypeId and no parameters", () => {
    const json = buildDraftExport(draftFor([SUBPROCESS_STEP]));
    const { bpmn, elementParameters } = exportOf(draftFor([SUBPROCESS_STEP]));
    expect(elementParameters[1]).toMatchObject({
      id: "Activity_draft1",
      type: "CallActivity",
      selectedTypeId: SUBPROCESS_GUID.toUpperCase(),
    });
    expect(elementParameters[1]?.parameters).toEqual({});
    expect(bpmn).toContain('<bpmn2:callActivity id="Activity_draft1"');
    expect(edgesOf(json)).toContainEqual(
      expect.objectContaining({ rel: "CALLS_SUBPROCESS", toKey: `process:${SUBPROCESS_GUID}` }),
    );
  });

  it("does not take an inherited object key such as constructor as a template", () => {
    const step: DraftStep = {
      name: "Odd",
      description: "",
      kind: "subprocess",
      subprocess: { name: "Odd", uniqueIdentifier: "constructor" },
    };
    const { elementParameters } = exportOf(draftFor([step], { templates: TEMPLATES }));
    expect(elementParameters[1]).toMatchObject({ type: "CallActivity", selectedTypeId: "constructor" });
    expect(elementParameters[1]?.parameters).toEqual({});
  });

  it("builds a mapping step as an Expression with the mappings as a C# string and a Mappings line", () => {
    const step: DraftStep = {
      name: "Map fields",
      description: "Copies the fields.",
      kind: "mapping",
      mappings: [
        { from: "a", to: "b" },
        { from: "c", to: "d" },
      ],
    };
    const { bpmn, elementParameters } = exportOf(draftFor([step]));
    expect(elementParameters[1]).toMatchObject({
      id: "Activity_draft1",
      type: "Expression",
      description: "Copies the fields.\nMappings: a -> b, c -> d",
      parameters: {
        variableName: "map1",
        variableExpression: { mode: "csharp", value: '"a -> b; c -> d"' },
        shouldAssignVariable: { mode: "toggle", value: true },
      },
    });
    expect(bpmn).toContain('<bpmn2:scriptTask id="Activity_draft1" name="Map fields">');
  });

  it("has no leading line break in the description of a mapping step with no text of its own", () => {
    const step: DraftStep = { name: "Map", description: "", kind: "mapping", mappings: [{ from: "a", to: "b" }] };
    expect(exportOf(draftFor([step])).elementParameters[1]?.description).toBe("Mappings: a -> b");
  });

  it("escapes quotes, backslashes and line breaks in a mapping's C# string and reads it back", () => {
    const text = 'a"b\\c\r\nd';
    const step: DraftStep = { name: "Escapes", description: "", kind: "mapping", mappings: [{ from: text, to: "x" }] };
    const value = expressionValue(exportOf(draftFor([step])).elementParameters[1]);
    expect(value).toBe('"a\\"b\\\\c\\r\\nd -> x"');
    expect(JSON.parse(value)).toBe(`${text} -> x`);
  });

  it("builds a step with env refs as a TODO that names them, with USES_ENV for each", () => {
    const step: DraftStep = {
      name: "Check balance",
      description: "Checks the balance.",
      kind: "step",
      envRefs: ["#env.Sample.BaseUrl", "#env.Other.Key"],
    };
    const json = buildDraftExport(draftFor([step]));
    const { elementParameters } = exportOf(draftFor([step]));
    expect(elementParameters[1]).toMatchObject({
      type: "Expression",
      description: "Checks the balance.\nEnvironment variables: #env.Sample.BaseUrl, #env.Other.Key",
      parameters: { variableExpression: { mode: "csharp", value: '"TODO: uses #env.Sample.BaseUrl, #env.Other.Key"' } },
    });
    const edges = edgesOf(json);
    expect(edges).toContainEqual(expect.objectContaining({ rel: "USES_ENV", toKey: "env:Sample.BaseUrl" }));
    expect(edges).toContainEqual(expect.objectContaining({ rel: "USES_ENV", toKey: "env:Other.Key" }));
  });

  it("adds a Note line to the description of a step that carries a note", () => {
    const step: DraftStep = {
      name: "Unknown subprocess",
      description: "Calls the billing run.",
      note: "Subprocess 'Billing run' is not in the archive.",
    };
    expect(exportOf(draftFor([step])).elementParameters[1]?.description).toBe(
      "Calls the billing run.\nNote: Subprocess 'Billing run' is not in the archive.",
    );
  });

  it("builds an http step without a URL, and a subprocess step without its data, as plain steps", () => {
    const steps: DraftStep[] = [
      { name: "No URL", description: "", kind: "http", http: { method: "GET", url: "  " } },
      { name: "No data", description: "", kind: "subprocess" },
    ];
    const { bpmn, elementParameters } = exportOf(draftFor(steps, { templates: TEMPLATES }));
    expect(elementParameters.slice(1, 3).map((element) => element.type)).toEqual(["Expression", "Expression"]);
    expect(elementParameters[1]?.parameters).toMatchObject({
      variableName: "step1",
      variableExpression: { mode: "csharp", value: '"TODO"' },
    });
    expect(bpmn).toContain('<bpmn2:scriptTask id="Activity_draft1"');
    expect(bpmn).toContain('<bpmn2:scriptTask id="Activity_draft2"');
  });

  it("keeps the BPMN ids and the element ids in agreement for every kind, with one flow per neighbour pair", () => {
    const plain: DraftStep = { name: "Plain", description: "Plain step." };
    const mapping: DraftStep = { name: "Map", description: "", kind: "mapping", mappings: [{ from: "a", to: "b" }] };
    const { bpmn, elementParameters } = exportOf(
      draftFor([HTTP_STEP, SUBPROCESS_STEP, mapping, plain], { templates: TEMPLATES }),
    );
    expect(bpmnElementIds(bpmn)).toHaveLength(elementParameters.length);
    expect(new Set(bpmnElementIds(bpmn))).toEqual(new Set(elementParameters.map((element) => element.id)));
    expect(bpmn.match(/<bpmn2:sequenceFlow /g)).toHaveLength(5);
  });

  it("never changes the archive templates it copies from", () => {
    // Its own templates and step values, so no earlier test has touched this state.
    const templates: DraftTemplates = {
      httpTask: { element: JSON.parse(JSON.stringify(HTTP_TEMPLATE)), linkedTask: { ...LINKED_TASK } },
      subprocessCalls: {
        [SUBPROCESS_GUID]: { element: JSON.parse(JSON.stringify(SUBPROCESS_CALL)), linkedSubprocess: { ...LINKED_SUBPROCESS } },
      },
    };
    const before = JSON.parse(JSON.stringify(templates));
    const steps: DraftStep[] = [
      {
        name: "Fetch invoice",
        description: "",
        kind: "http",
        http: { method: "patch", url: "https://api.example.com/invoices/{id}" },
      },
      {
        name: "Load invoice",
        description: "",
        kind: "subprocess",
        subprocess: { name: "Load invoice", uniqueIdentifier: SUBPROCESS_GUID },
      },
    ];
    buildDraftExport(draftFor(steps, { templates }));
    expect(templates).toEqual(before);
  });

  it("is deterministic for the same input with templates", () => {
    const input = draftFor([HTTP_STEP, SUBPROCESS_STEP], { templates: TEMPLATES });
    expect(buildDraftExport(input)).toBe(buildDraftExport(input));
  });
});

describe("mapping steps with environment variables", () => {
  it("puts the refs into the expression so the graph and the 2.4 table see them", () => {
    const json = buildDraftExport({
      name: "Sample",
      description: "",
      method: "GET",
      basePath: "/api",
      path: "/items",
      openApiDocument: "",
      steps: [{ name: "Map", description: "", kind: "mapping", mappings: [{ from: "a", to: "b" }], envRefs: ["#env.Sample.Prefix"] }],
      successStatus: 200,
      exampleBody: "",
      uniqueIdentifier: "00000000-0000-0000-0000-00000000000a",
    });
    const graph = extractGraph(json);
    expect(graph.ok && graph.edges.some((e) => e.rel === "USES_ENV" && e.toKey === "env:Sample.Prefix")).toBe(true);
    expect(json).toContain("a -> b (uses #env.Sample.Prefix)");
  });
});

describe("draftBpmnXml (T074)", () => {
  it("returns the BPMN XML a draft export carries", () => {
    const xml = draftBpmnXml(buildDraftExport(draftFor(THREE_STEPS)));
    expect(xml).toContain("<bpmn2:definitions");
    expect(xml).toContain("<bpmndi:BPMNShape");
  });

  it("returns null for missing, non-string, non-BPMN or unreadable input", () => {
    expect(draftBpmnXml(JSON.stringify({ name: "x" }))).toBeNull();
    expect(draftBpmnXml(JSON.stringify({ bpmn: 42 }))).toBeNull();
    expect(draftBpmnXml(JSON.stringify({ bpmn: "not xml" }))).toBeNull();
    expect(draftBpmnXml("null")).toBeNull();
    expect(draftBpmnXml("{not json")).toBeNull();
  });
});

describe("buildDraftExport — target environment and dependencies (T080)", () => {
  it("writes the target's build values, the creation time and the app as modifier", () => {
    const exported = exportOf(draftFor([HTTP_STEP], { templates: TEMPLATES, target: TARGET, modified: "2026-12-02T10:00:00.000" }));
    expect(exported).toMatchObject({
      frendsVersion: "9.9.9.1",
      processExecutionVersion: "9.1.0",
      targetFramework: "net-sample",
      modified: "2026-12-02T10:00:00.000",
      modifier: "frends-docs",
      majorVersion: 0,
      minorVersion: 1,
    });
  });

  it("leaves the build values null without a target, instead of a fixed framework", () => {
    const exported = exportOf(draftFor([HTTP_STEP], { templates: TEMPLATES }));
    expect(exported.targetFramework).toBeNull();
    expect(exported.frendsVersion).toBeNull();
    expect(exported.processExecutionVersion).toBeNull();
  });

  it("records the task package, the called subprocess and the env vars the steps use", () => {
    const exported = exportOf(draftFor([HTTP_STEP, SUBPROCESS_STEP], { templates: TEMPLATES, target: TARGET }));
    expect(exported.linkedTasks).toEqual([LINKED_TASK]);
    expect(exported.linkedSubprocesses).toEqual([LINKED_SUBPROCESS]);
    expect(exported.requiredEnvironmentVariables).toEqual(["Sample.BaseUrl"]);
  });

  it("records no link when the template has none", () => {
    const templates: DraftTemplates = {
      httpTask: { element: HTTP_TEMPLATE, linkedTask: null },
      subprocessCalls: { [SUBPROCESS_GUID]: { element: SUBPROCESS_CALL, linkedSubprocess: null } },
    };
    const exported = exportOf(draftFor([HTTP_STEP, SUBPROCESS_STEP], { templates }));
    expect(exported.linkedTasks).toEqual([]);
    expect(exported.linkedSubprocesses).toEqual([]);
  });
});

describe("mapping steps with C# code (T089)", () => {
  const MAPPING: DraftStep = {
    name: "Map fields",
    description: "Copies the fields.",
    kind: "mapping",
    mappings: [{ from: "a", to: "b" }],
  };
  const LOAN = String.raw`new JObject { ["id"] = #trigger.data.body.loanId, ["note"] = "a \"quoted\" text" }`;

  it("puts the code in the expression exactly as written, not as a C# string", () => {
    const { bpmn, elementParameters } = exportOf(draftFor([{ ...MAPPING, code: LOAN }]));
    expect(elementParameters[1]).toMatchObject({
      id: "Activity_draft1",
      type: "Expression",
      description: "Copies the fields.\nMappings: a -> b",
      parameters: {
        variableName: "map1",
        variableExpression: { mode: "csharp", value: LOAN },
        shouldAssignVariable: { mode: "toggle", value: true },
      },
    });
    expect(expressionValue(elementParameters[1])).toBe(LOAN);
    expect(bpmn).toContain('<bpmn2:scriptTask id="Activity_draft1" name="Map fields">');
  });

  it("keeps the line breaks and backslashes of a multi-line code", () => {
    const multi = 'var s = "a\\n";\nreturn s;';
    const { elementParameters } = exportOf(draftFor([{ ...MAPPING, code: multi }]));
    expect(expressionValue(elementParameters[1])).toBe(multi);
  });

  it("uses the code alone, with no (uses …) suffix, even when the step lists env refs", () => {
    const step: DraftStep = { ...MAPPING, code: LOAN, envRefs: ["#env.Demo.Key"] };
    const { elementParameters } = exportOf(draftFor([step]));
    expect(expressionValue(elementParameters[1])).toBe(LOAN);
  });

  it.each([
    ["no code", {}],
    ["an empty code", { code: "" }],
    ["a blank code", { code: "   " }],
  ])("keeps the text placeholder for %s", (_, extra) => {
    const { elementParameters } = exportOf(draftFor([{ ...MAPPING, ...extra }]));
    expect(expressionValue(elementParameters[1])).toBe('"a -> b"');
  });

  it("finds the env refs in the code, so the export requires them and the graph has USES_ENV", () => {
    const code = 'new JObject { ["key"] = #env.Demo.Key, ["id"] = #trigger.data.body.id }';
    const json = buildDraftExport(draftFor([{ ...MAPPING, code }]));
    expect(exportOf(draftFor([{ ...MAPPING, code }])).requiredEnvironmentVariables).toEqual(["Demo.Key"]);
    const graph = extractGraph(json);
    expect(graph.ok && graph.edges.some((e) => e.rel === "USES_ENV" && e.toKey === "env:Demo.Key")).toBe(true);
  });
});

// ---------------------------------------------------------------------------------------------
// T117 — a draft without an endpoint: a manual or schedule trigger and a plain Return
// ---------------------------------------------------------------------------------------------

/** A fake archived schedule: a distinctive time zone and an extra key that a draft must keep. */
const SCHEDULE_TEMPLATE: TriggerTemplate = {
  start: {
    id: "Archived_start",
    type: "Start",
    parameters: { recurring: true, cycleType: "Daily", timeZone: "Test Zone", extraKey: "kept" },
    selectedTypeId: "ScheduleTrigger",
    promoteResultAs: null,
    name: "Archived",
    description: null,
    isDefault: null,
    shouldRetry: null,
    maxRetryCount: null,
    shouldNotLogResult: null,
    shouldDispose: null,
  },
  manualParameter: null,
};

/** A fake archived manual trigger: its Start and its manual entry both carry an extra key. */
const MANUAL_TEMPLATE: TriggerTemplate = {
  start: {
    id: "Archived_start",
    type: "Start",
    parameters: { extraKey: "kept" },
    selectedTypeId: "ManualTrigger",
    promoteResultAs: null,
    name: "Archived",
    description: null,
    isDefault: null,
    shouldRetry: null,
    maxRetryCount: null,
    shouldNotLogResult: null,
  },
  manualParameter: {
    type: "System.String",
    inputType: "text",
    parameterType: "TextParameter",
    defaultValue: "",
    displayOption: "",
    conditionalDisplayProperty: "",
    conditionalDisplayValues: [],
    isInvalid: false,
    invalidString: "",
    name: "Archived",
    isSecret: false,
    description: "",
    extraKey: "kept",
  },
};

const DAILY: TriggerSpec = { kind: "schedule", schedule: { every: "day", at: "07:30" } };
const EVERY_TWO_HOURS: TriggerSpec = { kind: "schedule", schedule: { every: "hours", interval: 2 } };
const EVERY_FIFTEEN_MINUTES: TriggerSpec = { kind: "schedule", schedule: { every: "minutes", interval: 15 } };
const TWO_PARAMETERS: TriggerSpec = {
  kind: "manual",
  parameters: [
    { name: "Customer", description: "The customer id" },
    { name: "Dry run", description: "Only report what would change" },
  ],
};

function withTemplate(trigger: TriggerSpec, template: TriggerTemplate): TriggerSpec {
  return { ...trigger, template };
}

/** A draft without an endpoint: the endpoint fields are NO_ENDPOINT and `trigger` is set. */
function triggerDraft(trigger: TriggerSpec, overrides: Partial<DraftInput> = {}): DraftInput {
  return {
    name: "Nightly sync",
    description: "Syncs the items every night.",
    ...NO_ENDPOINT,
    steps: THREE_STEPS,
    uniqueIdentifier: "6f1c2a3e-1111-4222-8333-444455556666",
    modified: "2026-12-02T10:00:00.000",
    target: TARGET,
    trigger,
    ...overrides,
  };
}

/** The four trigger shapes, each built from nothing and from a template. */
const TRIGGER_CASES: Array<[string, TriggerSpec]> = [
  ["a daily schedule", DAILY],
  ["a schedule every 2 hours", EVERY_TWO_HOURS],
  ["a schedule every 15 minutes", EVERY_FIFTEEN_MINUTES],
  ["a manual trigger with 2 parameters", TWO_PARAMETERS],
  ["a daily schedule from a template", withTemplate(DAILY, SCHEDULE_TEMPLATE)],
  ["a schedule every 2 hours from a template", withTemplate(EVERY_TWO_HOURS, SCHEDULE_TEMPLATE)],
  ["a schedule every 15 minutes from a template", withTemplate(EVERY_FIFTEEN_MINUTES, SCHEDULE_TEMPLATE)],
  ["a manual trigger with 2 parameters from a template", withTemplate(TWO_PARAMETERS, MANUAL_TEMPLATE)],
];

/** The Start element of an export. */
function startOf(input: DraftInput): Element {
  return exportOf(input).elementParameters[0]!;
}

/** The built-in parameters a daily schedule at midnight has, as the genuine example. */
const BUILT_IN_DAILY_PARAMETERS = {
  startTimeMinute: "00",
  startTimeHour: "00",
  endTimeMinute: "00",
  endTimeHour: "23",
  endTime: "23:00",
  startTime: "00:00",
  recurring: true,
  repeatDelay: 1,
  repeatDelaySeconds: 3600,
  limitToOneConcurrentExecution: true,
  cycleRecurEvery: 1,
  cycleType: "Daily",
  cycleLength: 1,
  seasonStartDate: "2026-12-02",
  seasonEndDate: null,
  cycleDaysOfWeek: "None",
  cycleMonths: "None",
  cycleDaysString: "",
  cycleDayRanks: "None",
  monthlyCycleType: "OnDays",
  repeatDelayType: 3600,
  timeZone: "FLE Standard Time",
};

describe("buildDraftExport for a draft without an endpoint (T117)", () => {
  it.each(TRIGGER_CASES)("%s passes validateFrendsBundle with no errors", (_label, trigger) => {
    const errors = validateFrendsBundle(buildBundle([buildDraftExport(triggerDraft(trigger))])).issues.filter(
      (issue) => issue.severity === "error",
    );
    expect(errors).toEqual([]);
  });

  it("with no steps, still passes validateFrendsBundle, from the Start straight to the Return", () => {
    const json = buildDraftExport(triggerDraft(DAILY, { steps: [] }));
    expect(validateFrendsBundle(buildBundle([json])).issues.filter((issue) => issue.severity === "error")).toEqual([]);
    expect(exportOf(triggerDraft(DAILY, { steps: [] })).bpmn).toMatch(/Flow_draft1" sourceRef="StartEvent_DRAFT" targetRef="EndEvent_DRAFT"/);
  });

  it.each(TRIGGER_CASES)("%s: the BPMN start event is plain, with no event definition, labelled by the trigger", (_label, trigger) => {
    const { bpmn } = exportOf(triggerDraft(trigger));
    const label = trigger.kind === "manual" ? "Manual trigger" : "Schedule";
    expect(bpmn).toMatch(
      new RegExp(`<bpmn2:startEvent id="StartEvent_DRAFT" name="${label}">\\n<bpmn2:outgoing>Flow_draft1</bpmn2:outgoing>\\n</bpmn2:startEvent>`),
    );
    expect(bpmn).not.toContain("eventDefinition");
    expect(draftBpmnXml(buildDraftExport(triggerDraft(trigger)))).toBe(bpmn);
  });

  it.each(TRIGGER_CASES)("%s: ends in a plain Return of null, never an HttpResult", (_label, trigger) => {
    const { elementParameters } = exportOf(triggerDraft(trigger));
    expect(elementParameters.at(-1)).toMatchObject({
      id: "EndEvent_DRAFT",
      type: "Return",
      parameters: { expression: { mode: "csharp", value: "null" } },
      selectedTypeId: null,
      name: null,
    });
    expect(elementParameters.at(-1)!.parameters).not.toHaveProperty("httpResult");
  });

  it("builds a built-in manual Start with the genuine keys, in genuine order, and no parameters", () => {
    const start = startOf(triggerDraft({ kind: "manual", parameters: [] }));
    expect(Object.keys(start)).toEqual([
      "id",
      "type",
      "parameters",
      "selectedTypeId",
      "promoteResultAs",
      "name",
      "description",
      "isDefault",
      "shouldRetry",
      "maxRetryCount",
      "shouldNotLogResult",
    ]);
    expect(start).toEqual({
      id: "StartEvent_DRAFT",
      type: "Start",
      parameters: {},
      selectedTypeId: "ManualTrigger",
      promoteResultAs: null,
      name: "Nightly sync",
      description: null,
      isDefault: null,
      shouldRetry: null,
      maxRetryCount: null,
      shouldNotLogResult: null,
    });
  });

  it("builds a built-in schedule Start with shouldDispose after shouldNotLogResult, as the genuine keys are", () => {
    const start = startOf(triggerDraft(DAILY));
    expect(Object.keys(start).at(-2)).toBe("shouldNotLogResult");
    expect(Object.keys(start).at(-1)).toBe("shouldDispose");
    expect(start).toMatchObject({ selectedTypeId: "ScheduleTrigger", shouldDispose: null, name: "Nightly sync" });
  });

  it("a daily schedule runs once at its time, with the built-in parameters and the creation date", () => {
    expect(startOf(triggerDraft(DAILY)).parameters).toEqual({
      ...BUILT_IN_DAILY_PARAMETERS,
      recurring: false,
      startTime: "07:30",
      startTimeHour: "07",
      startTimeMinute: "30",
    });
  });

  it("a schedule every 2 hours repeats every 7200 seconds across the whole day", () => {
    expect(startOf(triggerDraft(EVERY_TWO_HOURS)).parameters).toMatchObject({
      recurring: true,
      repeatDelay: 2,
      repeatDelayType: 3600,
      repeatDelaySeconds: 7200,
      startTime: "00:00",
      startTimeHour: "00",
      startTimeMinute: "00",
      endTime: "23:59",
      endTimeHour: "23",
      endTimeMinute: "59",
      cycleType: "Daily",
      cycleRecurEvery: 1,
      timeZone: "FLE Standard Time",
    });
  });

  it("a schedule every 15 minutes repeats in minutes: repeatDelayType 60, 900 seconds", () => {
    expect(startOf(triggerDraft(EVERY_FIFTEEN_MINUTES)).parameters).toMatchObject({
      recurring: true,
      repeatDelay: 15,
      repeatDelayType: 60,
      repeatDelaySeconds: 900,
      endTime: "23:59",
    });
  });

  it.each<[ScheduleSpec, number]>([
    [{ every: "hours", interval: 30 }, 23],
    [{ every: "hours", interval: 0 }, 1],
    [{ every: "hours", interval: Number.NaN }, 1],
    [{ every: "minutes", interval: 90 }, 59],
    [{ every: "minutes", interval: 0 }, 1],
    [{ every: "minutes", interval: 2.7 }, 2],
  ])("clamps the interval of %j to %i", (schedule, expected) => {
    const parameters = startOf(triggerDraft({ kind: "schedule", schedule })).parameters;
    expect(parameters.repeatDelay).toBe(expected);
    expect(parameters.repeatDelaySeconds).toBe(expected * (schedule.every === "hours" ? 3600 : 60));
  });

  it.each<[string, string, string, string]>([
    ["23:59", "23:59", "23", "59"],
    ["7:45", "07:45", "07", "45"],
    ["25:00", "00:00", "00", "00"],
    ["12:60", "00:00", "00", "00"],
    ["nope", "00:00", "00", "00"],
    ["", "00:00", "00", "00"],
  ])("reads the daily time %j as %s, a malformed one as midnight", (at, startTime, hour, minute) => {
    expect(startOf(triggerDraft({ kind: "schedule", schedule: { every: "day", at } })).parameters).toMatchObject({
      startTime,
      startTimeHour: hour,
      startTimeMinute: minute,
      recurring: false,
    });
  });

  it("takes the season start from the creation date, and 2026-01-01 when there is none", () => {
    const undated = triggerDraft(DAILY);
    delete undated.modified;
    expect(startOf(undated).parameters).toMatchObject({ seasonStartDate: "2026-01-01" });
    expect(startOf(triggerDraft(DAILY, { modified: "2026-03-09T23:10:00.000" })).parameters).toMatchObject({ seasonStartDate: "2026-03-09" });
  });

  it("keeps every key and parameter of a template's Start, and sets its id, name and schedule", () => {
    const start = startOf(triggerDraft(withTemplate(DAILY, SCHEDULE_TEMPLATE)));
    expect(start).toMatchObject({ id: "StartEvent_DRAFT", type: "Start", selectedTypeId: "ScheduleTrigger", name: "Nightly sync", shouldDispose: null });
    expect(start.parameters).toMatchObject({ timeZone: "Test Zone", extraKey: "kept", recurring: false, startTime: "07:30", startTimeHour: "07" });
  });

  it("keeps a template's manual entries and Start keys, and names each entry from the parameters", () => {
    const exported = exportOf(triggerDraft(withTemplate(TWO_PARAMETERS, MANUAL_TEMPLATE)));
    const entry = MANUAL_TEMPLATE.manualParameter!;
    expect(exported.elementParameters[0]).toMatchObject({ selectedTypeId: "ManualTrigger", parameters: { extraKey: "kept" } });
    expect(exported.manualTrigger).toEqual([
      { ...entry, name: "Customer", description: "The customer id" },
      { ...entry, name: "Dry run", description: "Only report what would change" },
    ]);
  });

  it("writes one manualTrigger entry per parameter, in the built-in shape", () => {
    const exported = exportOf(triggerDraft(TWO_PARAMETERS));
    expect(exported.triggers).toEqual([]);
    expect(exported.manualTrigger).toEqual([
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
        name: "Dry run",
        isSecret: false,
        description: "Only report what would change",
      },
    ]);
  });

  it("writes an empty manualTrigger list for a schedule, and for a manual trigger with no parameters", () => {
    expect(exportOf(triggerDraft(DAILY)).manualTrigger).toEqual([]);
    expect(exportOf(triggerDraft({ kind: "manual", parameters: [] })).manualTrigger).toEqual([]);
  });

  it("skips blank and duplicate names (case-insensitive), trims what it keeps, and holds at most 20", () => {
    const parameters = [
      { name: "  ", description: "blank" },
      { name: "Customer", description: "first" },
      { name: "customer", description: "duplicate" },
      { name: " Dry run ", description: " Only report " },
      ...Array.from({ length: 25 }, (_, index) => ({ name: `Field ${index + 1}`, description: "" })),
    ];
    const names = exportOf(triggerDraft({ kind: "manual", parameters })).manualTrigger.map((entry) => entry.name);
    expect(names).toHaveLength(20);
    expect(names.slice(0, 3)).toEqual(["Customer", "Dry run", "Field 1"]);
    expect(exportOf(triggerDraft({ kind: "manual", parameters })).manualTrigger[1]).toMatchObject({ description: "Only report" });
  });

  it("names the process and says it was generated from a description; the endpoint fields are ignored", () => {
    const exported = exportOf(triggerDraft(DAILY));
    expect(exported).toMatchObject({ name: "Nightly sync", changeDescription: "Draft generated from a description", triggers: [] });
    const withEndpoint = buildDraftExport(
      triggerDraft(DAILY, { method: "POST", basePath: "/api/v1/x", path: "/y/{id}", openApiDocument: "{}", successStatus: 201, exampleBody: '{"a":1}' }),
    );
    expect(withEndpoint).toBe(buildDraftExport(triggerDraft(DAILY)));
  });

  it("an HTTP draft is unchanged: an HttpApiTrigger Start, a route label and an HttpResult Return", () => {
    const exported = exportOf(draftFor(THREE_STEPS));
    expect(exported.changeDescription).toBe("Draft generated from the API spec");
    expect(exported.manualTrigger).toEqual([]);
    expect(exported.elementParameters[0]).toMatchObject({ selectedTypeId: "HttpApiTrigger", name: "/api/v1/sample/items/{id}" });
    expect(exported.elementParameters.at(-1)).toMatchObject({ selectedTypeId: "HttpResult" });
    expect(exported.elementParameters.at(-1)!.parameters).toHaveProperty("httpResult");
    expect(exported.bpmn).toContain('<bpmn2:startEvent id="StartEvent_DRAFT" name="/api/v1/sample/items/{id}">');
  });
});
