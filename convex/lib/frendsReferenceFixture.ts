/**
 * T077 — a SYNTHETIC Frends 5.4 multi-process bundle ("Acc41") for the validator's tests. Every name,
 * GUID, route and environment variable here is invented; the structure copies what genuine exports
 * look like (key lists, nested JSON strings, BPMN with a diagram, lower-case GUIDs in references and
 * upper-case ones in UsedTasksJson). It satisfies every rule of validateFrendsBundle with no issue.
 * Each call returns a fresh object, so tests may mutate it.
 */

type Json = Record<string, unknown>;

const ORDERS_PROCESS_GUID = "00000000-0000-4000-8000-000000000001";
const HEALTH_PROCESS_GUID = "00000000-0000-4000-8000-000000000002";
const LOOKUP_SUBPROCESS_GUID = "00000000-0000-4000-8000-000000000003";
const CHECK_TASK_GUID = "00000000-0000-4000-8000-000000000004";
const CHECK_TASK_REF = `/ProcessTask/${CHECK_TASK_GUID}/v2`;

/** One parameter value: `{mode, value}`. */
function param(mode: string, value: unknown): Json {
  return { mode, value };
}

type ElementInit = {
  id: string;
  type: number;
  parameters?: Json;
  selectedTypeId?: string | null;
  promoteResultAs?: string | null;
  name?: string | null;
  isDefault?: boolean | null;
  shouldRetry?: boolean | null;
};

/** An element with every key Frends writes, in its order; absent values are null. */
function element(init: ElementInit): Json {
  return {
    Id: init.id,
    Type: init.type,
    Parameters: init.parameters ?? {},
    SelectedTypeId: init.selectedTypeId ?? null,
    PromoteResultAs: init.promoteResultAs ?? null,
    Name: init.name ?? null,
    Description: null,
    IsDefault: init.isDefault ?? null,
    ShouldRetry: init.shouldRetry ?? null,
    MaxRetryCount: null,
    ShouldNotLogResult: null,
  };
}

function triggerConfig(routeTemplate: string, basePath: string): Json {
  return {
    routeTemplate,
    isPrivate: false,
    corsEnabled: false,
    allowedOrigins: "",
    allowedSchemes: "",
    httpMethod: "GET",
    references: ["Demo.Reference"],
    // As genuine exports carry it: JSON with the trigger's route (relative to basePath) and method.
    openApiDocument: JSON.stringify(
      {
        openapi: "3.0.1",
        info: { title: "Demo API", version: "1.0.0" },
        servers: [{ url: `https://demo.example${basePath}` }],
        paths: { [`/${routeTemplate.replace(/^\/+/, "")}`.slice(basePath.length) || "/"]: { get: { responses: { "200": { description: "OK" } } } } },
      },
      null,
      2,
    ),
    basePath,
    auth: "None",
    oAuth2Options: null,
  };
}

function httpResult(status: string, content: string): Json {
  return {
    httpResult: {
      httpStatusCode: param("integer", status),
      httpContentType: param("text", "application/json"),
      httpContent: param("csharp", content),
      httpBytes: param("csharp", ""),
      httpContentEncoding: param("text", ""),
      httpHeaders: [{ Key: param("text", "X-Demo"), Value: param("csharp", '"on"') }],
    },
  };
}

function checkTaskParameters(payload: string): Json {
  return {
    input: { Payload: param("csharp", payload), Schema: param("json", '{"type":"object"}') },
    options: { ThrowOnInvalid: param("toggle", true), Mode: param("select", "Strict"), Retries: param("integer", "3") },
  };
}

// ---------------------------------------------------------------------------------------------
// BPMN
// ---------------------------------------------------------------------------------------------

type BpmnNode = { id: string; tag: string; name: string; lane?: number };
type BpmnFlow = { id: string; source: string; target: string; name?: string; refsFirst?: boolean };

function escapeXml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** BPMN 2.0 XML with the `bpmn2:` prefix and a diagram (a shape per node, an edge per flow). */
function buildBpmn(nodes: BpmnNode[], flows: BpmnFlow[]): string {
  const processLines = nodes.flatMap((node) => {
    const incoming = flows.filter((flow) => flow.target === node.id).map((flow) => `<bpmn2:incoming>${escapeXml(flow.id)}</bpmn2:incoming>`);
    const outgoing = flows.filter((flow) => flow.source === node.id).map((flow) => `<bpmn2:outgoing>${escapeXml(flow.id)}</bpmn2:outgoing>`);
    return [`<bpmn2:${node.tag} id="${escapeXml(node.id)}" name="${escapeXml(node.name)}">`, ...incoming, ...outgoing, `</bpmn2:${node.tag}>`];
  });
  for (const flow of flows) {
    const refs = `sourceRef="${escapeXml(flow.source)}" targetRef="${escapeXml(flow.target)}"`;
    const name = flow.name === undefined ? "" : ` name="${escapeXml(flow.name)}"`;
    processLines.push(
      flow.refsFirst === true
        ? `<bpmn2:sequenceFlow ${refs} id="${escapeXml(flow.id)}"${name} />`
        : `<bpmn2:sequenceFlow id="${escapeXml(flow.id)}"${name} ${refs} />`,
    );
  }

  const box = (node: BpmnNode, index: number) => ({ x: 100 + index * 150, y: 80 + (node.lane ?? 0) * 160, w: 36, h: 36 });
  const boxes = new Map(nodes.map((node, index) => [node.id, box(node, index)]));
  const shapes = nodes.map((node) => {
    const b = boxes.get(node.id)!;
    return `<bpmndi:BPMNShape id="${escapeXml(node.id)}_di" bpmnElement="${escapeXml(node.id)}"><dc:Bounds x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" /></bpmndi:BPMNShape>`;
  });
  const edges = flows.map((flow) => {
    const from = boxes.get(flow.source)!;
    const to = boxes.get(flow.target)!;
    return `<bpmndi:BPMNEdge id="${escapeXml(flow.id)}_di" bpmnElement="${escapeXml(flow.id)}"><di:waypoint x="${from.x + from.w}" y="${from.y + from.h / 2}" /><di:waypoint x="${to.x}" y="${to.y + to.h / 2}" /></bpmndi:BPMNEdge>`;
  });

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<bpmn2:definitions xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:bpmn2="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI" xmlns:dc="http://www.omg.org/spec/DD/20100524/DC" xmlns:di="http://www.omg.org/spec/DD/20100524/DI" id="demo-diagram" targetNamespace="http://bpmn.io/schema/bpmn" xsi:schemaLocation="http://www.omg.org/spec/BPMN/20100524/MODEL BPMN20.xsd">',
    '<bpmn2:process id="Process_demo" isExecutable="false">',
    ...processLines,
    "</bpmn2:process>",
    '<bpmndi:BPMNDiagram id="BPMNDiagram_demo"><bpmndi:BPMNPlane id="BPMNPlane_demo" bpmnElement="Process_demo">',
    ...shapes,
    ...edges,
    "</bpmndi:BPMNPlane></bpmndi:BPMNDiagram></bpmn2:definitions>",
  ].join("\n");
}

// ---------------------------------------------------------------------------------------------
// Processes
// ---------------------------------------------------------------------------------------------

type ProcessInit = {
  name: string;
  description: string;
  uniqueIdentifier: string;
  assemblyName: string;
  bpmn: string;
  elements: Json[];
  usedTasks: string[];
  usedSubprocesses: Record<string, string[]>;
  requiredEnvironmentVariables: string[];
  tags: string[];
};

/** A bundle process with every PROCESS_KEYS key, in Frends's order; nested values are JSON strings. */
function bundleProcess(init: ProcessInit): Json {
  const triggers = init.elements
    .filter((el) => el.Type === 0 && el.SelectedTypeId === "HttpApiTrigger")
    .map((el) => ({
      $type: el.SelectedTypeId,
      config: JSON.parse(JSON.stringify(el.Parameters)) as unknown,
      name: el.Name,
      id: el.Id,
      shouldNotLogParameters: null,
    }));
  const promoted = init.elements.map((el) => el.PromoteResultAs).filter((value) => value !== null);
  return {
    Name: init.name,
    Modified: "2025-01-15T10:00:00.0000000Z",
    Modifier: "Demo User",
    TagString: null,
    Tags: init.tags,
    Description: init.description,
    Version: 1,
    UniqueIdentifier: init.uniqueIdentifier,
    GraphJson: "",
    Bpmn: init.bpmn,
    ElementParameters: JSON.stringify(init.elements),
    ManualTriggerJson: "[]",
    IsSubprocess: false,
    TriggersJson: JSON.stringify(triggers),
    AssemblyName: init.assemblyName,
    PackageId: init.assemblyName.replace(/_/g, "."),
    PackageVersion: "1.0.0",
    UsedTasksJson: JSON.stringify(init.usedTasks),
    UsedSubprocessesJson: JSON.stringify(init.usedSubprocesses),
    ProcessExecutionVersion: "1.0.0",
    FrendsVersion: "5.4.0.0",
    TargetFramework: "net8.0",
    RequiredEnvironmentVariables: init.requiredEnvironmentVariables,
    PromotedResultVariablesJson: JSON.stringify(promoted),
    MajorVersion: 1,
    MinorVersion: 0,
    IsForMonitoringRule: false,
  };
}

/** "Demo Orders API": every element type the validator knows, a task, a subprocess call, two env variables. */
function ordersProcess(): Json {
  const call = "Activity_{demo}/lookup";
  const elements = [
    element({
      id: "StartEvent_orders",
      type: 0,
      parameters: triggerConfig("/api/v1/demo/orders/{id}", "/api/v1/demo"),
      selectedTypeId: "HttpApiTrigger",
      name: "HTTP API trigger",
    }),
    element({
      id: "Activity_baseUrl",
      type: 12,
      parameters: {
        variableName: "baseUrl",
        variableExpression: param("csharp", '"#env.Demo.BaseUrl" + "/orders"'),
        shouldAssignVariable: param("toggle", true),
        useStatementMode: param("toggle", "false"),
        returnType: "string",
      },
      promoteResultAs: "baseUrl",
      name: "Build base URL",
      shouldRetry: false,
    }),
    element({
      id: "Task_validate",
      type: 1,
      parameters: checkTaskParameters("(string)#var.baseUrl"),
      selectedTypeId: CHECK_TASK_REF,
      promoteResultAs: "validation",
      name: "Check order",
      shouldRetry: false,
    }),
    element({
      id: call,
      type: 7,
      parameters: { orderId: param("csharp", "#var.baseUrl"), token: param("csharp", '"#env.Demo.Token"') },
      selectedTypeId: LOOKUP_SUBPROCESS_GUID,
      promoteResultAs: "lookup",
      name: "Look up order",
      shouldRetry: false,
    }),
    element({
      id: "Gateway_found",
      type: 2,
      parameters: { expression: param("csharp", "(bool)#result.lookup.Found") },
      name: "Order found > 0?",
    }),
    element({ id: "Flow_found_yes", type: 4, name: "Yes", isDefault: false }),
    element({ id: "Flow_found_no", type: 4, name: "No", isDefault: true }),
    element({
      id: "EndEvent_ok",
      type: 5,
      parameters: httpResult("200", "#result.lookup"),
      selectedTypeId: "HttpResult",
      name: "Return order",
    }),
    element({
      id: "Throw_missing",
      type: 6,
      parameters: httpResult("404", '"not found"'),
      selectedTypeId: "HttpResult",
      name: "Order not found",
    }),
    element({
      id: "EndEvent_failed",
      type: 5,
      parameters: httpResult("500", '"failed"'),
      selectedTypeId: "HttpResult",
      name: "Return error",
    }),
    element({
      id: "FrendsTestElementId",
      type: 19,
      parameters: checkTaskParameters('""'),
      selectedTypeId: CHECK_TASK_REF,
    }),
  ];
  const bpmn = buildBpmn(
    [
      { id: "StartEvent_orders", tag: "startEvent", name: "HTTP API trigger" },
      { id: "Activity_baseUrl", tag: "scriptTask", name: "Build base URL" },
      { id: "Task_validate", tag: "task", name: "Check order" },
      { id: call, tag: "callActivity", name: "Look up order" },
      { id: "Gateway_found", tag: "exclusiveGateway", name: "Order found > 0?" },
      { id: "EndEvent_ok", tag: "endEvent", name: "Return order" },
      { id: "Throw_missing", tag: "intermediateThrowEvent", name: "Order not found", lane: 1 },
      { id: "EndEvent_failed", tag: "endEvent", name: "Return error", lane: 1 },
    ],
    [
      { id: "Flow_orders_1", source: "StartEvent_orders", target: "Activity_baseUrl" },
      { id: "Flow_orders_2", source: "Activity_baseUrl", target: "Task_validate", refsFirst: true },
      { id: "Flow_orders_3", source: "Task_validate", target: call },
      { id: "Flow_orders_4", source: call, target: "Gateway_found" },
      { id: "Flow_found_yes", source: "Gateway_found", target: "EndEvent_ok", name: "Yes" },
      { id: "Flow_found_no", source: "Gateway_found", target: "Throw_missing", name: "No" },
      { id: "Flow_orders_5", source: "Throw_missing", target: "EndEvent_failed" },
    ],
  );
  return bundleProcess({
    name: "Demo Orders API",
    description: "Synthetic orders API used by the validator tests.",
    uniqueIdentifier: ORDERS_PROCESS_GUID,
    assemblyName: "Demo_Orders_Api_v1",
    bpmn,
    elements,
    usedTasks: [`/ProcessTask/${CHECK_TASK_GUID.toUpperCase()}/v2`],
    usedSubprocesses: { [LOOKUP_SUBPROCESS_GUID]: ["__localCall"] },
    requiredEnvironmentVariables: ["Demo.BaseUrl", "Demo.Token"],
    tags: ["demo-orders", "demo-sample"],
  });
}

/** "Demo Health API": a Start and a Return, no tasks, no calls, no environment variables. */
function healthProcess(): Json {
  const elements = [
    element({
      id: "StartEvent_health",
      type: 0,
      parameters: triggerConfig("/api/v1/demo/health", "/api/v1/demo"),
      selectedTypeId: "HttpApiTrigger",
      name: "Health trigger",
    }),
    element({
      id: "EndEvent_health",
      type: 5,
      parameters: httpResult("200", '"ok"'),
      selectedTypeId: "HttpResult",
      name: "Return ok",
    }),
  ];
  const bpmn = buildBpmn(
    [
      { id: "StartEvent_health", tag: "startEvent", name: "Health trigger" },
      { id: "EndEvent_health", tag: "endEvent", name: "Return ok" },
    ],
    [{ id: "Flow_health_1", source: "StartEvent_health", target: "EndEvent_health" }],
  );
  return bundleProcess({
    name: "Demo Health API",
    description: "Synthetic health check used by the validator tests.",
    uniqueIdentifier: HEALTH_PROCESS_GUID,
    assemblyName: "Demo_Health_Api_v1",
    bpmn,
    elements,
    usedTasks: [],
    usedSubprocesses: {},
    requiredEnvironmentVariables: [],
    tags: ["demo-health"],
  });
}

/** The synthetic reference bundle: a fresh object on every call. */
export function referenceBundle(): Record<string, unknown> {
  return {
    LinkedTasks: {
      [ORDERS_PROCESS_GUID]: [
        {
          Id: CHECK_TASK_GUID,
          PackageId: "Demo.Tasks.Check",
          PackageVersion: "1.2.3",
          Name: "Demo.Tasks.Check.Validate(CheckInput, CheckOptions)",
          FrameworkIdentifier: ".NETStandard",
        },
      ],
    },
    LinkedSubProcess: {
      [ORDERS_PROCESS_GUID]: [
        { SubProcessName: "Demo Lookup Helper", SubProcessGuid: LOOKUP_SUBPROCESS_GUID, ManualTriggersJson: "[]" },
      ],
    },
    Version: "Acc41",
    Processes: [ordersProcess(), healthProcess()],
  };
}
