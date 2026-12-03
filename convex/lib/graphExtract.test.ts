/// <reference types="vite/client" />
import { describe, expect, it } from "vitest";
import fixtureText from "./graphExtract.fixture.json?raw";
import { extractGraph } from "./graphExtract";
import { extractEnvVariables, parseProcessInput } from "./frendsPrompt";
import { GRAPH_MAX_DETAIL, GRAPH_MAX_USES, GRAPH_RELS, type GraphExtract } from "./graphTypes";

type Extracted = Extract<GraphExtract, { ok: true }>;
type Edge = Extracted["edges"][number];

function extractOk(raw: string): Extracted {
  const result = extractGraph(raw);
  if (!result.ok) throw new Error(`expected ok, got ${result.reason}`);
  return result;
}

/** A minimal export with the given elements under a fixed process id. */
function exportOf(elements: unknown[], extra: Record<string, unknown> = {}): string {
  return JSON.stringify({ name: "Doc", uniqueIdentifier: "doc-guid", elementParameters: elements, ...extra });
}

/** An HTTP task (input.Url / input.Method) with the given values. */
function httpTask(id: string, url: unknown, method: unknown = "GET"): Record<string, unknown> {
  return { id, type: "Task", name: id, selectedTypeId: "/ProcessTask/x/v4", parameters: { input: { Url: url, Method: method } } };
}

function edgeKeys(result: Extracted): string[] {
  return result.edges.map((edge) => `${edge.rel} ${edge.toKey}`);
}

/** The edge for (rel, toKey), asserted present so a missing edge fails with its name. */
function must(result: Extracted, rel: string, toKey: string): Edge {
  const found = result.edges.find((edge) => edge.rel === rel && edge.toKey === toKey);
  if (found === undefined) throw new Error(`missing ${rel} ${toKey}`);
  return found;
}

function envLabels(result: Extracted): string[] {
  return result.edges
    .filter((edge) => edge.rel === "USES_ENV")
    .map((edge) => edge.toLabel)
    .sort();
}

function expectedEnvLabels(raw: string): string[] {
  return extractEnvVariables(parseProcessInput(raw))
    .map((variable) => variable.reference.slice(5))
    .sort();
}

const FIXTURE_EDGES = [
  "TRIGGERED_BY trigger:http",
  "TRIGGERED_BY trigger:httpapi",
  "TRIGGERED_BY trigger:manual",
  "TRIGGERED_BY trigger:schedule",
  "EXPOSES ep:ANY /proxy/v1/x/{*path}",
  "EXPOSES ep:POST /api/sample/v1/items",
  "USES_ENV env:Api_A.Token",
  "USES_ENV env:Api_A.Url",
  "USES_ENV env:Files_Store.Host",
  "USES_ENV env:Files_Store.Passphrase",
  "USES_ENV env:Files_Store.Password",
  "USES_ENV env:Partner.Key",
  "USES_ENV env:Proc_1.workspaceID",
  "USES_ENV_GROUP envg:Api_A",
  "USES_ENV_GROUP envg:Files_Store",
  "USES_ENV_GROUP envg:Partner",
  "USES_ENV_GROUP envg:Proc_1",
  "CALLS_SUBPROCESS process:3c4d5e6f-aaaa-4bbb-8ccc-ddddeeeeffff",
  "ERROR_HANDLER process:9f8e7d6c-1111-4222-8333-444455556666",
  "CALLS_HTTP dynamic:http",
  "CALLS_HTTP envg:Api_A",
  "CALLS_HTTP host:api.partner.example.test",
  "CALLS_SFTP envg:Files_Store",
];

const fixture = extractOk(fixtureText);

describe("extractGraph — synthetic fixture (S1)", () => {
  it("returns exactly the expected edge keys, in rel order then toKey order", () => {
    expect(edgeKeys(fixture)).toEqual(FIXTURE_EDGES);
  });

  it("reads the process identity from uniqueIdentifier, name and isSubprocess", () => {
    expect(fixture.process).toEqual({
      key: "process:7a1f0c2e-3b4d-4e5f-8a6b-1c2d3e4f5a6b",
      label: "Sample Orders Sync",
      isSubprocess: false,
    });
  });

  it("builds trigger details and endpoints", () => {
    expect(must(fixture, "TRIGGERED_BY", "trigger:schedule")).toMatchObject({
      toType: "trigger",
      toLabel: "ScheduleTrigger",
      uses: [{ elementId: "start-schedule", elementName: "Nightly", detail: "Daily 00:10" }],
    });
    expect(must(fixture, "TRIGGERED_BY", "trigger:httpapi").uses[0]?.detail).toBe("POST /api/sample/v1/items");
    expect(must(fixture, "TRIGGERED_BY", "trigger:http").uses[0]?.detail).toBe("ANY /proxy/v1/x/{*path}");
    expect(must(fixture, "TRIGGERED_BY", "trigger:manual").uses[0]).not.toHaveProperty("detail");
    expect(must(fixture, "EXPOSES", "ep:POST /api/sample/v1/items")).toMatchObject({
      toType: "endpoint",
      toLabel: "POST /api/sample/v1/items",
    });
  });

  it("classifies HTTP targets: env group, literal host and dynamic", () => {
    const envGroup = must(fixture, "CALLS_HTTP", "envg:Api_A");
    expect(envGroup).toMatchObject({ toType: "envGroup", toLabel: "Api_A", group: "Api_A" });
    expect(envGroup.uses[0]).toEqual({
      elementId: "task-get-workspace",
      elementName: "Get workspace",
      detail: 'GET #env.Api_A.Url + @"/workspaces/" + #env.Proc_1.workspaceID',
    });

    const host = must(fixture, "CALLS_HTTP", "host:api.partner.example.test");
    expect(host).toMatchObject({ toType: "host", toLabel: "api.partner.example.test" });
    expect(host).not.toHaveProperty("group");
    expect(host.uses[0]?.detail).toBe("POST https://Api.Partner.Example.test:8443/v2/orders?key={{#env.Partner.Key}}");

    const dynamic = must(fixture, "CALLS_HTTP", "dynamic:http");
    expect(dynamic).toMatchObject({ toType: "dynamic", toLabel: "dynamic" });
    expect(dynamic).not.toHaveProperty("group");
    expect(dynamic.uses[0]?.detail).toBe("? #var.uri");
  });

  it("classifies the SFTP task by its env address", () => {
    const sftp = must(fixture, "CALLS_SFTP", "envg:Files_Store");
    expect(sftp).toMatchObject({ toType: "envGroup", toLabel: "Files_Store", group: "Files_Store" });
    expect(sftp.uses).toEqual([{ elementId: "task-upload-sftp", elementName: "Upload file", detail: "#env.Files_Store.Host" }]);
  });

  it("merges two CallActivity elements with one GUID into one edge, labelled by the first name seen", () => {
    const call = must(fixture, "CALLS_SUBPROCESS", "process:3c4d5e6f-aaaa-4bbb-8ccc-ddddeeeeffff");
    expect(call).toMatchObject({ toType: "process", toLabel: "Calculate invoice" });
    expect(call.uses.map((use) => use.elementId)).toEqual(["call-invoice", "call-invoice-old"]);
    expect(call.uses.map((use) => use.elementName)).toEqual(["Calculate invoice", "Invoice calc (old)"]);
  });

  it("emits ERROR_HANDLER for a GlobalErrorHandler", () => {
    expect(must(fixture, "ERROR_HANDLER", "process:9f8e7d6c-1111-4222-8333-444455556666")).toMatchObject({
      toLabel: "Global error handler",
      uses: [{ elementId: "error-handler", elementName: "Global error handler" }],
    });
  });

  it("ignores TestTask elements and Expression elements completely", () => {
    const ids = fixture.edges.flatMap((edge) => edge.uses.map((use) => use.elementId));
    expect(ids).not.toContain("smoke");
    expect(ids).not.toContain("compute");
    expect(fixture.edges.map((edge) => edge.toKey)).not.toContain("host:test-only.example.test");
  });

  it("finds env refs inside options (refs only), not in details", () => {
    const token = must(fixture, "USES_ENV", "env:Api_A.Token");
    expect(token).toMatchObject({ toType: "envVar", toLabel: "Api_A.Token", group: "Api_A" });
    expect(token.uses).toEqual([{ elementId: "task-get-workspace", elementName: "Get workspace" }]);
    expect(must(fixture, "USES_ENV", "env:Files_Store.Passphrase").uses[0]?.elementId).toBe("task-upload-sftp");
  });
});

describe("extractGraph — S2: env variables match extractEnvVariables", () => {
  it("USES_ENV labels equal the extractEnvVariables references on the fixture", () => {
    expect(envLabels(fixture)).toEqual(expectedEnvLabels(fixtureText));
  });

  it("USES_ENV_GROUP labels equal the distinct groups of extractEnvVariables", () => {
    const groups = [...new Set(extractEnvVariables(parseProcessInput(fixtureText)).map((v) => v.group))].sort();
    const actual = fixture.edges
      .filter((edge) => edge.rel === "USES_ENV_GROUP")
      .map((edge) => edge.toLabel)
      .sort();
    expect(actual).toEqual(groups);
  });

  it("matches on refs nested in arrays, options and Start elements", () => {
    const raw = exportOf([
      {
        id: "s",
        type: "Start",
        name: "S",
        selectedTypeId: "ManualTrigger",
        parameters: { list: [{ deep: "#env.Arr.One" }], options: { y: "#env.Opt.Two" } },
      },
      httpTask("t", "#env.Arr.One"),
    ]);
    const result = extractOk(raw);
    expect(envLabels(result)).toEqual(["Arr.One", "Opt.Two"]);
    expect(envLabels(result)).toEqual(expectedEnvLabels(raw));
  });

  it("documents the TestTask divergence: its env refs are not graph edges", () => {
    const raw = exportOf([{ id: "t", type: "TestTask", name: "T", parameters: { input: { Url: "#env.OnlyTest.Key" } } }]);
    expect(edgeKeys(extractOk(raw))).toEqual([]);
    expect(extractEnvVariables(parseProcessInput(raw)).map((v) => v.reference)).toEqual(["#env.OnlyTest.Key"]);
  });
});

describe("extractGraph — S6: failure shapes never throw", () => {
  it.each([
    ["empty text", ""],
    ["plain text", "not json"],
    ["truncated JSON", "{"],
    ["JSON array", JSON.stringify([{ elementParameters: [] }])],
    ["JSON string", '"text"'],
    ["JSON number", "42"],
    ["JSON null", "null"],
  ])("%s is not_json", (_label, raw) => {
    expect(extractGraph(raw)).toEqual({ ok: false, reason: "not_json" });
  });

  it.each([
    ["empty object", "{}"],
    ["elementParameters is null", '{"elementParameters": null}'],
    ["elementParameters is an object", '{"elementParameters": {}}'],
    ["elementParameters is a string", '{"elementParameters": "x"}'],
    ["no elementParameters", '{"name": "x"}'],
  ])("%s is no_elements", (_label, raw) => {
    expect(extractGraph(raw)).toEqual({ ok: false, reason: "no_elements" });
  });

  it("an empty elementParameters array is ok with no edges and an empty name key", () => {
    expect(extractGraph('{"elementParameters": []}')).toEqual({
      ok: true,
      process: { key: "process:name:", label: "", isSubprocess: false },
      edges: [],
    });
  });

  it("skips garbage element shapes and keeps the rest of the export", () => {
    const result = extractOk(
      exportOf([
        null,
        5,
        "x",
        [],
        [{ type: "Start" }],
        { type: "Start", selectedTypeId: 7, parameters: null },
        { type: "Task", name: 3, parameters: { input: "str", connection: 9 } },
        { type: "Task", parameters: { input: { Url: 42 } } },
        { type: "CallActivity", selectedTypeId: null },
        { type: "GlobalErrorHandler", selectedTypeId: "   " },
        { type: "Start", selectedTypeId: "HttpTrigger", parameters: { routeTemplate: 5, httpMethod: {} } },
        { type: "Task", parameters: { connection: { Address: null } } },
        { id: 1, type: "Expression", parameters: "#env.Odd.Ref" },
        { type: "Task", parameters: { input: { Url: { mode: "csharp", value: { nested: true } } } } },
      ]),
    );
    expect(edgeKeys(result)).toEqual([
      "TRIGGERED_BY trigger:http",
      "TRIGGERED_BY trigger:unknown",
      "CALLS_HTTP dynamic:http",
      "CALLS_SFTP dynamic:sftp",
    ]);
    expect(envLabels(result)).toEqual([]);
    expect(must(result, "TRIGGERED_BY", "trigger:http").uses[0]).not.toHaveProperty("detail");
  });

  it("does not throw on very deep nesting inside parameters", () => {
    const depth = 5000;
    const raw = `{"elementParameters":[{"id":"d","type":"Task","parameters":{"input":{"Url":"#env.Deep.Ref"},"x":${"[".repeat(depth)}${"]".repeat(depth)}}}]}`;
    expect(() => extractGraph(raw)).not.toThrow();
    expect(extractGraph(raw).ok).toBe(true);
  });

  it("is deterministic for the same input", () => {
    expect(extractGraph(fixtureText)).toEqual(extractGraph(fixtureText));
  });
});

describe("extractGraph — no option or credential values leak", () => {
  it("never copies option or connection-password values into any output string", () => {
    const serialised = JSON.stringify(fixture);
    expect(serialised).not.toContain("OPTION-SENTINEL-DO-NOT-COPY");
    expect(serialised).not.toContain("CONNECTION-SENTINEL-DO-NOT-COPY");
    expect(serialised).not.toContain("Bearer");
  });

  it("redacts userinfo from a literal URL detail and keeps the host", () => {
    const result = extractOk(exportOf([httpTask("t", "https://svc:Hunter2@api.example.test/x")]));
    const host = must(result, "CALLS_HTTP", "host:api.example.test");
    expect(host.uses[0]?.detail).toBe("GET https://***@api.example.test/x");
    expect(JSON.stringify(result)).not.toContain("Hunter2");
  });
});

describe("extractGraph — edge shape", () => {
  it("omits optional keys rather than setting them to undefined", () => {
    for (const edge of fixture.edges) {
      const envTarget = edge.toType === "envVar" || edge.toType === "envGroup";
      expect(Object.keys(edge).includes("group")).toBe(envTarget);
      for (const use of edge.uses) {
        if (edge.rel === "USES_ENV" || edge.rel === "USES_ENV_GROUP") {
          expect(Object.keys(use)).toEqual(["elementId", "elementName"]);
        }
      }
    }
  });

  it("sorts edges by GRAPH_RELS order, then toKey", () => {
    for (let i = 1; i < fixture.edges.length; i += 1) {
      const prev = fixture.edges[i - 1];
      const next = fixture.edges[i];
      if (prev === undefined || next === undefined) throw new Error("unreachable");
      const byRel = GRAPH_RELS.indexOf(prev.rel) - GRAPH_RELS.indexOf(next.rel);
      expect(byRel <= 0).toBe(true);
      if (byRel === 0) expect(prev.toKey < next.toKey).toBe(true);
    }
  });
});

describe("extractGraph — process identity", () => {
  it("trims the uniqueIdentifier and lowercases it", () => {
    const result = extractOk(exportOf([], { uniqueIdentifier: "  ABC-def  ", name: "  Named  " }));
    expect(result.process).toEqual({ key: "process:abc-def", label: "Named", isSubprocess: false });
  });

  it("falls back to the trimmed, lowercased name when there is no identifier", () => {
    const result = extractOk(JSON.stringify({ name: "  Sample Name ", uniqueIdentifier: "  ", elementParameters: [] }));
    expect(result.process).toEqual({ key: "process:name:sample name", label: "Sample Name", isSubprocess: false });
  });

  it("treats only a boolean true as a subprocess", () => {
    expect(extractOk(exportOf([], { isSubprocess: true })).process.isSubprocess).toBe(true);
    expect(extractOk(exportOf([], { isSubprocess: "true" })).process.isSubprocess).toBe(false);
  });
});

describe("extractGraph — triggers", () => {
  it.each([
    ["one-off repeat", { cycleType: "Daily", startTime: "00:10", repeatDelay: 1 }, "Daily 00:10"],
    ["repeat above one", { cycleType: "Daily", startTime: "00:10", repeatDelay: 2 }, "Daily 00:10, every 2"],
    ["repeat as a string", { cycleType: "Daily", startTime: "00:10", repeatDelay: "3" }, "Daily 00:10, every 3"],
    ["repeat wrapped in mode and value", { cycleType: "Daily", startTime: "00:10", repeatDelay: { mode: "text", value: 2 } }, "Daily 00:10, every 2"],
    ["repeat missing", { cycleType: "Daily", startTime: "00:10" }, "Daily 00:10"],
    ["no cycle, repeat above one", { repeatDelay: 4 }, "every 4"],
  ])("schedule detail with %s", (_label, parameters, detail) => {
    const result = extractOk(exportOf([{ id: "s", type: "Start", name: "S", selectedTypeId: "ScheduleTrigger", parameters }]));
    expect(must(result, "TRIGGERED_BY", "trigger:schedule").uses[0]?.detail).toBe(detail);
  });

  it("gives a ServiceBus trigger no detail", () => {
    const result = extractOk(exportOf([{ id: "s", type: "Start", name: "S", selectedTypeId: "ServiceBusTrigger" }]));
    expect(must(result, "TRIGGERED_BY", "trigger:servicebus")).toMatchObject({ toLabel: "ServiceBusTrigger" });
    expect(must(result, "TRIGGERED_BY", "trigger:servicebus").uses[0]).not.toHaveProperty("detail");
  });

  it("merges several Start elements of one kind into one edge", () => {
    const result = extractOk(
      exportOf([
        { id: "m1", type: "Start", name: "First", selectedTypeId: "ManualTrigger" },
        { id: "m2", type: "Start", name: "Second", selectedTypeId: "ManualTrigger" },
      ]),
    );
    expect(must(result, "TRIGGERED_BY", "trigger:manual").uses.map((use) => use.elementId)).toEqual(["m1", "m2"]);
  });

  it("normalises the route for the key and the label, and defaults the method to ANY", () => {
    const result = extractOk(
      exportOf([
        {
          id: "h",
          type: "Start",
          name: "H",
          selectedTypeId: "HttpApiTrigger",
          parameters: { routeTemplate: "/API/Foo/Items/", httpMethod: "get" },
        },
        { id: "h2", type: "Start", name: "H2", selectedTypeId: "HttpApiTrigger", parameters: { routeTemplate: "items/" } },
      ]),
    );
    expect(must(result, "EXPOSES", "ep:GET /api/foo/items")).toMatchObject({ toLabel: "GET /API/Foo/Items" });
    expect(must(result, "TRIGGERED_BY", "trigger:httpapi").uses[0]?.detail).toBe("GET /API/Foo/Items");
    expect(must(result, "EXPOSES", "ep:ANY /items")).toMatchObject({ toLabel: "ANY /items" });
  });

  it("emits no EXPOSES and no detail when the HTTP trigger has no route", () => {
    const result = extractOk(exportOf([{ id: "h", type: "Start", name: "H", selectedTypeId: "HttpApiTrigger", parameters: {} }]));
    expect(edgeKeys(result)).toEqual(["TRIGGERED_BY trigger:httpapi"]);
    expect(must(result, "TRIGGERED_BY", "trigger:httpapi").uses[0]).not.toHaveProperty("detail");
  });

  it("does not use basePath in the endpoint", () => {
    const result = extractOk(
      exportOf([{ id: "h", type: "Start", name: "H", selectedTypeId: "HttpApiTrigger", parameters: { routeTemplate: "items", basePath: "/api/x" } }]),
    );
    expect(edgeKeys(result)).toContain("EXPOSES ep:ANY /items");
    expect(edgeKeys(result).join(" ")).not.toContain("/api/x");
  });

  it("keeps the trigger label as selectedTypeId and classifies it by kind", () => {
    const result = extractOk(exportOf([{ id: "h", type: "Start", name: "H", selectedTypeId: "HttpTrigger", parameters: { routeTemplate: "a" } }]));
    expect(must(result, "TRIGGERED_BY", "trigger:http")).toMatchObject({ toType: "trigger", toLabel: "HttpTrigger" });
  });
});

describe("extractGraph — HTTP and SFTP targets", () => {
  const targetOf = (url: string) => {
    const result = extractOk(exportOf([httpTask("t", url)]));
    return result.edges.find((edge) => edge.rel === "CALLS_HTTP");
  };

  it.each([
    ["a C# string concatenation with an env ref", 'string.Concat(#env.Acc_API.baseURL, "accounts")', "envg:Acc_API"],
    ["an interpolated string with an env ref", '$"{#env.Blob.Storage_URL}/c?restype=container"', "envg:Blob"],
    ["a template with an env ref", "{{#env.Crm.BaseURL}}api/token", "envg:Crm"],
    ["a concatenated scheme with an env host", '"https://" + #env.X.Host', "envg:X"],
    ["an interpolated scheme with an env host", '$"https://{#env.X.Host}/"', "envg:X"],
  ])("%s targets an env group", (_label, url, toKey) => {
    expect(targetOf(url)?.toKey).toBe(toKey);
  });

  it("targets the group of the first env ref in the expression", () => {
    expect(targetOf("#env.Second.A + #env.First.B")?.toKey).toBe("envg:Second");
  });

  it("prefers a literal host over an env ref", () => {
    const edge = targetOf("https://api.example.test/ + #env.Crm.Key");
    expect(edge?.toKey).toBe("host:api.example.test");
    expect(edge).not.toHaveProperty("group");
  });

  it("lowercases the host, drops the port and accepts plain http", () => {
    expect(targetOf("http://API.Example.TEST:8080/x")).toMatchObject({ toKey: "host:api.example.test", toLabel: "api.example.test" });
  });

  it.each([
    ["a #var reference", "#var.uri"],
    ["a #result reference", "#result[Get url].url"],
    ["a #trigger reference", "#trigger.data.endpoint"],
    ["a bare https scheme", "https://"],
    ["an empty url", ""],
  ])("%s is a dynamic target", (_label, url) => {
    expect(targetOf(url)).toMatchObject({ toKey: "dynamic:http", toType: "dynamic", toLabel: "dynamic" });
  });

  it("classifies an SFTP task by connection.Address and marks a dynamic address dynamic:sftp", () => {
    const result = extractOk(
      exportOf([{ id: "f", type: "Task", name: "F", parameters: { connection: { Address: "#var.addr" } } }]),
    );
    expect(must(result, "CALLS_SFTP", "dynamic:sftp")).toMatchObject({ toType: "dynamic", toLabel: "dynamic" });
    expect(must(result, "CALLS_SFTP", "dynamic:sftp").uses[0]?.detail).toBe("#var.addr");
  });

  it("classifies only Task elements, not other element types with the same parameter shape", () => {
    const result = extractOk(
      exportOf([{ id: "e", type: "Expression", name: "E", parameters: { input: { Url: "https://a.example.test/" } } }]),
    );
    expect(edgeKeys(result)).toEqual([]);
  });

  it.each([
    ["post", "POST"],
    [" GET ", "GET"],
    ["patch", "PATCH"],
    [{ mode: "text", value: "delete" }, "DELETE"],
    ["CONNECT", "?"],
    ["#var.verb", "?"],
    [null, "?"],
  ])("method %j becomes %s", (method, expected) => {
    const result = extractOk(exportOf([httpTask("t", "https://m.example.test/", method)]));
    const use = must(result, "CALLS_HTTP", "host:m.example.test").uses[0];
    expect(use?.detail?.split(" ")[0]).toBe(expected);
  });
});

describe("extractGraph — subprocess labels", () => {
  function calls(names: string[]): Extracted {
    return extractOk(
      exportOf(
        names.map((name, index) => ({
          id: `c${index}`,
          type: "CallActivity",
          name,
          selectedTypeId: "AAAAAAAA-0000-4000-8000-000000000001",
          parameters: {},
        })),
      ),
    );
  }

  it("labels with the most common name", () => {
    expect(must(calls(["A", "B", "A"]), "CALLS_SUBPROCESS", "process:aaaaaaaa-0000-4000-8000-000000000001").toLabel).toBe("A");
  });

  it("breaks a tie in favour of the name seen first", () => {
    expect(must(calls(["A", "B"]), "CALLS_SUBPROCESS", "process:aaaaaaaa-0000-4000-8000-000000000001").toLabel).toBe("A");
    expect(must(calls(["B", "A"]), "CALLS_SUBPROCESS", "process:aaaaaaaa-0000-4000-8000-000000000001").toLabel).toBe("B");
  });

  it("counts GlobalErrorHandler names together with CallActivity names", () => {
    const result = extractOk(
      exportOf([
        { id: "c", type: "CallActivity", name: "X", selectedTypeId: "BBBBBBBB-0000-4000-8000-000000000002", parameters: {} },
        { id: "g1", type: "GlobalErrorHandler", name: "Y", selectedTypeId: "BBBBBBBB-0000-4000-8000-000000000002", parameters: {} },
        { id: "g2", type: "GlobalErrorHandler", name: "Y", selectedTypeId: "BBBBBBBB-0000-4000-8000-000000000002", parameters: {} },
      ]),
    );
    expect(must(result, "CALLS_SUBPROCESS", "process:bbbbbbbb-0000-4000-8000-000000000002").toLabel).toBe("Y");
    expect(must(result, "ERROR_HANDLER", "process:bbbbbbbb-0000-4000-8000-000000000002").toLabel).toBe("Y");
  });

  it("falls back to the GUID when no element has a name, and lowercases the key", () => {
    const result = extractOk(
      exportOf([{ id: "c", type: "CallActivity", name: "", selectedTypeId: "CCCCCCCC-0000-4000-8000-000000000003", parameters: {} }]),
    );
    expect(must(result, "CALLS_SUBPROCESS", "process:cccccccc-0000-4000-8000-000000000003").toLabel).toBe(
      "cccccccc-0000-4000-8000-000000000003",
    );
  });
});

describe("extractGraph — uses and detail limits", () => {
  it("keeps one use per element when it references the same var twice", () => {
    const result = extractOk(
      exportOf([{ id: "t", type: "Task", name: "T", parameters: { input: { Url: "#env.A.B" }, options: { x: "#env.A.B" } } }]),
    );
    expect(must(result, "USES_ENV", "env:A.B").uses).toHaveLength(1);
  });

  it("dedupes by elementId and caps uses at GRAPH_MAX_USES in element order", () => {
    const elements = Array.from({ length: GRAPH_MAX_USES + 10 }, (_, index) => ({
      id: `e${index}`,
      type: "Task",
      name: `T${index}`,
      parameters: { input: { Url: "#env.Shared.Key" } },
    }));
    const result = extractOk(exportOf([...elements, { id: "e0", type: "Task", name: "again", parameters: { input: { Url: "#env.Shared.Key" } } }]));
    const uses = must(result, "USES_ENV", "env:Shared.Key").uses;
    expect(uses).toHaveLength(GRAPH_MAX_USES);
    expect(uses[0]?.elementId).toBe("e0");
    expect(uses[GRAPH_MAX_USES - 1]?.elementId).toBe(`e${GRAPH_MAX_USES - 1}`);
  });

  it("truncates a long detail to GRAPH_MAX_DETAIL characters", () => {
    const result = extractOk(exportOf([httpTask("t", "a".repeat(400))]));
    expect(must(result, "CALLS_HTTP", "dynamic:http").uses[0]?.detail).toHaveLength(GRAPH_MAX_DETAIL);
  });

  it("does not leave a lone high surrogate at the truncation point", () => {
    const result = extractOk(exportOf([httpTask("t", `${"x".repeat(295)}\u{1F600}tail`)]));
    const detail = must(result, "CALLS_HTTP", "dynamic:http").uses[0]?.detail ?? "";
    expect(detail).toHaveLength(GRAPH_MAX_DETAIL - 1);
    expect(/[\uD800-\uDBFF]$/.test(detail)).toBe(false);
  });

  it("collapses whitespace inside a detail", () => {
    const result = extractOk(exportOf([httpTask("t", "https://api.example.test/a\n\t  b")]));
    expect(must(result, "CALLS_HTTP", "host:api.example.test").uses[0]?.detail).toBe("GET https://api.example.test/a b");
  });

  it("gives an element with no id its index as elementId", () => {
    const result = extractOk(exportOf([{ type: "Task", name: "T", parameters: { input: { Url: "#env.A.B" } } }]));
    expect(must(result, "USES_ENV", "env:A.B").uses[0]?.elementId).toBe("index:0");
  });
});
