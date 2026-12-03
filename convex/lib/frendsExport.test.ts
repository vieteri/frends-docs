/**
 * T080/T082 — end-to-end regression tests for draft exports (SPEC-frends-export S2–S6): a genuine-like
 * bundle imported and exported again, and a draft built from that archive's templates, exported and
 * validated. All data is synthetic (frendsReferenceFixture).
 */
/// <reference types="vite/client" />
import { describe, expect, it } from "vitest";
import referenceShapeText from "./frendsReference.shape.json?raw";
import type { DraftInput, DraftStep, DraftTemplates } from "./apiTypes";
import { httpTaskTemplateWithLink, subprocessCallTemplateWithLink } from "./draftPlan";
import { buildBundle, parseFrendsUpload } from "./frendsBundle";
import { referenceBundle } from "./frendsReferenceFixture";
import { referenceShapeOf, shapeDifferences, type ReferenceShape } from "./frendsShape";
import { chooseTarget, inEnvironment } from "./frendsTarget";
import { PROCESS_KEYS } from "./frendsTypes";
import { parseBundleDeep, validateFrendsBundle } from "./frendsValidate";
import { buildDraftExport } from "./processSkeleton";

type Json = Record<string, unknown>;

const reference: ReferenceShape = JSON.parse(referenceShapeText);
const HTTP_TASK_GUID = "00000000-0000-4000-8000-0000000000a1";
const HTTP_LINK = {
  id: HTTP_TASK_GUID,
  packageId: "Sample.Http",
  packageVersion: "1.0.0",
  name: "Sample.Http.Request(Input, Options)",
  frameworkIdentifier: ".NETFramework",
};

/** The reference bundle's processes as the archive stores them (single exports), parsed. */
function archiveFromReference(): Json[] {
  const parsed = parseFrendsUpload(JSON.stringify(referenceBundle()));
  if (!parsed.ok) throw new Error(`reference bundle did not parse: ${parsed.reason}`);
  return parsed.processes.map((process) => JSON.parse(process.processJson) as Json);
}

/** The archive plus one process of the same environment that calls HTTP with a task package. */
function archiveWithHttpTask(): Json[] {
  const archive = archiveFromReference();
  const first = archive[0]!;
  archive.push({
    ...first,
    name: "Sample HTTP caller",
    uniqueIdentifier: "00000000-0000-4000-8000-0000000000b1",
    linkedTasks: [HTTP_LINK],
    elementParameters: [
      {
        id: "Activity_http",
        type: "Task",
        name: "Call",
        selectedTypeId: `/ProcessTask/${HTTP_TASK_GUID}/v3`,
        parameters: {
          input: {
            Url: { mode: "text", value: "https://archive.example/secret" },
            Method: { mode: "select", value: "GET" },
            Message: { mode: "json", value: "{\"a\":1}" },
            Headers: [],
          },
          options: {
            AllowInvalidCertificate: { mode: "toggle", value: false },
            ClientCertificateSource: { mode: "select", value: "CertificateStore" },
            Password: { mode: "text", value: "p@ss" },
            ConnectionTimeoutSeconds: { mode: "integer", value: "30" },
          },
        },
        promoteResultAs: null,
        description: null,
        isDefault: null,
        shouldRetry: false,
        maxRetryCount: null,
        shouldNotLogResult: null,
      },
    ],
  });
  return archive;
}

/** Subprocess GUIDs the reference archive calls (from its CallActivity elements). */
function calledSubprocesses(archive: Json[]): string[] {
  return archive.flatMap((exported) =>
    (exported.elementParameters as Json[])
      .filter((element) => element.type === "CallActivity" && typeof element.selectedTypeId === "string")
      .map((element) => String(element.selectedTypeId).toLowerCase()),
  );
}

function draftInput(archive: Json[], steps: DraftStep[], templates: DraftTemplates): DraftInput {
  return {
    name: "Sample Draft Orders",
    description: "Synthetic draft.",
    method: "GET",
    basePath: "/api/v1/sample",
    path: "/orders",
    openApiDocument: JSON.stringify({ openapi: "3.0.1", info: { title: "Sample", version: "1.0.0" }, servers: [{ url: "https://api.example.com/api/v1/sample" }], paths: { "/orders": { get: { responses: { "200": { description: "OK" } } } } } }, null, 2),
    steps,
    successStatus: 200,
    exampleBody: "{\n  \"ok\": true\n}",
    uniqueIdentifier: "00000000-0000-4000-8000-0000000000c1",
    templates,
    target: chooseTarget(archive, []),
    modified: "2026-12-02T10:00:00.000",
  };
}

function templatesFrom(archive: Json[], subprocess: string): DraftTemplates {
  const target = chooseTarget(archive, []);
  if (target === null) throw new Error("the reference archive lost its build values");
  const same = archive.filter((exported) => inEnvironment(exported, target));
  const call = subprocessCallTemplateWithLink(same, subprocess);
  return { httpTask: httpTaskTemplateWithLink(same), subprocessCalls: call ? { [subprocess]: call } : {} };
}

function errorsOf(text: string): string[] {
  return validateFrendsBundle(text)
    .issues.filter((issue) => issue.severity === "error")
    .map((issue) => `${issue.code} ${issue.path}: ${issue.message}`);
}

describe("import → export round trip of a genuine-like bundle (S2)", () => {
  it("validates with no errors and gives back every process field and the dependency maps", () => {
    const original = referenceBundle();
    const parsed = parseFrendsUpload(JSON.stringify(original));
    if (!parsed.ok) throw new Error(parsed.reason);
    const again = JSON.parse(buildBundle(parsed.processes.map((process) => process.processJson)));

    expect(errorsOf(JSON.stringify(again))).toEqual([]);
    expect(again.LinkedTasks).toEqual(original.LinkedTasks);
    expect(again.LinkedSubProcess).toEqual(original.LinkedSubProcess);
    const originals = original.Processes as Json[];
    (again.Processes as Json[]).forEach((process, index) => {
      for (const key of PROCESS_KEYS) {
        const want = originals[index]![key];
        const got = process[key];
        // Nested JSON text may be re-serialised differently; compare it parsed.
        const parse = (value: unknown) => (typeof value === "string" && /^[[{]/.test(value) ? JSON.parse(value) : value);
        expect([key, parse(got)]).toEqual([key, parse(want)]);
      }
    });
  });
});

describe("a draft built from target-environment templates (S3, S5, S6)", () => {
  const archive = archiveWithHttpTask();
  const subprocess = calledSubprocesses(archive)[0]!;
  const steps: DraftStep[] = [
    { name: "Validate input", description: "Checks the request.", kind: "step" },
    { name: "Look up", description: "Calls the lookup subprocess.", kind: "subprocess", subprocess: { name: "Lookup", uniqueIdentifier: subprocess } },
    { name: "Call orders", description: "Calls the orders API.", kind: "http", http: { method: "get", url: "{{#env.Demo.OrdersUrl}}/orders" } },
    { name: "Map result", description: "Maps the result.", kind: "mapping", mappings: [{ from: "orderId", to: "id" }] },
  ];
  const text = buildBundle([buildDraftExport(draftInput(archive, steps, templatesFrom(archive, subprocess)))]);
  const bundle = JSON.parse(text);
  const process = bundle.Processes[0] as Json;

  it("declares its task package, subprocess and env vars and validates with no errors", () => {
    expect(errorsOf(text)).toEqual([]);
    expect(JSON.parse(String(process.UsedTasksJson))).toEqual([`/ProcessTask/${HTTP_TASK_GUID.toUpperCase()}/v3`]);
    expect(Object.values(bundle.LinkedTasks as Json)[0]).toEqual([
      { Id: HTTP_TASK_GUID, PackageId: "Sample.Http", PackageVersion: "1.0.0", Name: HTTP_LINK.name, FrameworkIdentifier: ".NETFramework" },
    ]);
    expect(Object.keys(JSON.parse(String(process.UsedSubprocessesJson)))).toEqual([subprocess]);
    expect(process.RequiredEnvironmentVariables).toEqual(["Demo.OrdersUrl"]);
    expect(process.TargetFramework).toBe(chooseTarget(archive, [])!.targetFramework);
  });

  it("keeps the certificate settings and clears the secrets it copied", () => {
    expect(text).not.toContain("p@ss");
    expect(text).not.toContain("archive.example");
    const task = (JSON.parse(String(process.ElementParameters)) as Json[]).find((element) => element.Type === 1)!;
    expect(task.Parameters).toMatchObject({
      options: {
        AllowInvalidCertificate: { mode: "toggle", value: false },
        ClientCertificateSource: { mode: "select", value: "CertificateStore" },
        Password: { mode: "text", value: "" },
      },
    });
  });

  it("has the structure of the genuine reference export at every fixed level (S5)", () => {
    const shape = referenceShapeOf([text]);
    const lines = [
      ...shapeDifferences(reference.bundle, shape.bundle, "bundle"),
      ...shapeDifferences(reference.process, shape.process, "process"),
      ...shapeDifferences(reference.element, shape.element, "element"),
      ...shapeDifferences(reference.linkedTask, shape.linkedTask, "linkedTask"),
      ...shapeDifferences(reference.linkedSubprocess, shape.linkedSubprocess, "linkedSubprocess"),
      ...shapeDifferences(reference.trigger, shape.trigger, "trigger"),
      ...shapeDifferences(reference.httpApiTriggerConfig, shape.httpApiTriggerConfig, "httpApiTriggerConfig"),
    ];
    // Types the reference had but this draft doesn't use are fine; anything new or missing is not.
    expect(lines.filter((line) => !(line.startsWith("httpApiTriggerConfig.") && line.endsWith(": missing")))).toEqual([]);
  });

  it("survives serialise → parse with every nested JSON string (S6)", () => {
    const deep = parseBundleDeep(text);
    expect(JSON.parse(JSON.stringify(deep))).toEqual(deep);
    expect(JSON.stringify(JSON.parse(text), null, 2)).toBe(text);
  });
});

describe("what the check reports instead of inventing values (S4)", () => {
  it("keeps a task whose package is unknown and reports linked_task_missing", () => {
    const archive = archiveWithHttpTask();
    const subprocess = calledSubprocesses(archive)[0]!;
    const templates = templatesFrom(archive, subprocess);
    const withoutLink: DraftTemplates = { ...templates, httpTask: { element: templates.httpTask!.element, linkedTask: null } };
    const steps: DraftStep[] = [
      { name: "Call orders", description: "", kind: "http", http: { method: "get", url: "https://example.test/orders" } },
    ];
    const text = buildBundle([buildDraftExport(draftInput(archive, steps, withoutLink))]);
    const codes = validateFrendsBundle(text).issues.map((issue) => issue.code);
    expect(codes).toContain("linked_task_missing");
    expect(JSON.parse(text).Processes[0].UsedTasksJson).toContain(HTTP_TASK_GUID.toUpperCase());
  });

  it("flags a draft with no target environment: build values stay null", () => {
    const archive = archiveFromReference();
    const steps: DraftStep[] = [{ name: "Do it", description: "", kind: "step" }];
    const input = { ...draftInput(archive, steps, { httpTask: null, subprocessCalls: {} }), target: null };
    const codes = validateFrendsBundle(buildBundle([buildDraftExport(input)])).issues.map((issue) => `${issue.code} ${issue.path}`);
    expect(codes).toEqual(
      expect.arrayContaining([
        "null_field Processes[0].TargetFramework",
        "null_field Processes[0].FrendsVersion",
        "null_field Processes[0].ProcessExecutionVersion",
      ]),
    );
  });
});
