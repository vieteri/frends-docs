import { describe, expect, it } from "vitest";
import type { DraftInventory } from "./apiTypes";
import {
  httpTaskTemplate,
  httpTaskTemplateWithLink,
  isUsableCSharp,
  subprocessCallTemplate,
  subprocessCallTemplateWithLink,
  validatePlan,
  type PlannedStep,
} from "./draftPlan";

const CALC = "aaaaaaaa-0000-4000-8000-000000000001";
const ACCOUNT = "bbbbbbbb-0000-4000-8000-000000000002";
const HTTP_TYPE = "/ProcessTask/11111111-2222-4333-8444-555555555555/v4";
const OTHER_HTTP_TYPE = "/ProcessTask/66666666-7777-4888-8999-000000000000/v1";

const INVENTORY: DraftInventory = {
  envRefs: ["#env.Sample.BaseUrl"],
  subprocesses: [
    { name: "Calculate invoice", uniqueIdentifier: CALC },
    { name: "Account lookup", uniqueIdentifier: ACCOUNT },
  ],
};

/** A planned step with every optional field empty, overridden per test. */
function planned(overrides: Partial<PlannedStep> = {}): PlannedStep {
  return {
    name: "Read backend",
    description: "Reads the backend.",
    kind: "step",
    method: null,
    url: null,
    subprocess: null,
    mappings: null,
    envRefs: null,
    ...overrides,
  };
}

describe("validatePlan", () => {
  it("keeps a known env ref without a note and notes a new one, in the step's envRefs order", () => {
    const [step] = validatePlan(
      [planned({ description: "Uses #env.Sample.NewVar.", envRefs: ["#env.Sample.BaseUrl"] })],
      INVENTORY,
    );

    expect(step).toStrictEqual({
      name: "Read backend",
      description: "Uses #env.Sample.NewVar.",
      kind: "step",
      envRefs: ["#env.Sample.BaseUrl", "#env.Sample.NewVar"],
      note: "New environment variable: #env.Sample.NewVar",
    });
  });

  it("joins several new env notes with '; '", () => {
    const [step] = validatePlan([planned({ description: "#env.A.One and #env.B.Two" })], INVENTORY);

    expect(step?.envRefs).toEqual(["#env.A.One", "#env.B.Two"]);
    expect(step?.note).toBe("New environment variable: #env.A.One; New environment variable: #env.B.Two");
  });

  it("keeps only whole #env.Group.Var refs, once each, and trims them", () => {
    const [step] = validatePlan(
      [planned({ description: "#env.Bad and #env.Sample.BaseUrl again", envRefs: [" #env.Sample.BaseUrl ", "#env.Sample.BaseUrl", "not-a-ref"] })],
      INVENTORY,
    );

    expect(step?.envRefs).toEqual(["#env.Sample.BaseUrl"]);
    expect(step?.note).toBeUndefined();
  });

  it("omits envRefs and note when there are none", () => {
    const [step] = validatePlan([planned({ description: "Plain text." })], INVENTORY);

    expect(step).toStrictEqual({ name: "Read backend", description: "Plain text.", kind: "step" });
  });

  it("wraps bare env refs in the URL, uppercases the method and trims the URL", () => {
    const [step] = validatePlan(
      [planned({ kind: "http", method: "post", url: "  #env.Sample.BaseUrl/items  " })],
      INVENTORY,
    );

    expect(step).toStrictEqual({
      name: "Read backend",
      description: "Reads the backend.",
      kind: "http",
      http: { method: "POST", url: "{{#env.Sample.BaseUrl}}/items" },
      envRefs: ["#env.Sample.BaseUrl"],
    });
  });

  it("does not wrap a ref that is already inside braces, and wraps only the bare one", () => {
    const [kept] = validatePlan([planned({ kind: "http", url: "{{#env.Sample.BaseUrl}}/items/{id}" })], INVENTORY);
    const [spaced] = validatePlan([planned({ kind: "http", url: "{{ #env.Sample.BaseUrl }}/x" })], INVENTORY);
    const [mixed] = validatePlan(
      [planned({ kind: "http", url: "{{#env.Sample.BaseUrl}}/a/#env.Sample.BaseUrl" })],
      INVENTORY,
    );

    expect(kept?.http?.url).toBe("{{#env.Sample.BaseUrl}}/items/{id}");
    expect(spaced?.http?.url).toBe("{{ #env.Sample.BaseUrl }}/x");
    expect(mixed?.http?.url).toBe("{{#env.Sample.BaseUrl}}/a/{{#env.Sample.BaseUrl}}");
  });

  it.each([
    ["FETCH", "GET"],
    [null, "GET"],
    ["get", "GET"],
    [" patch ", "PATCH"],
  ])("method %s becomes %s", (method, expected) => {
    const [step] = validatePlan([planned({ kind: "http", method, url: "https://api.example.com/x" })], INVENTORY);

    expect(step?.http).toEqual({ method: expected, url: "https://api.example.com/x" });
  });

  it("turns an http step without a URL into a step with the note 'No URL given'", () => {
    const [step] = validatePlan([planned({ kind: "http", url: "   " })], INVENTORY);

    expect(step).toStrictEqual({
      name: "Read backend",
      description: "Reads the backend.",
      kind: "step",
      note: "No URL given",
    });
  });

  it("matches a subprocess by name with case and surrounding spaces ignored", () => {
    const [step] = validatePlan([planned({ kind: "subprocess", subprocess: "  calculate INVOICE " })], INVENTORY);

    expect(step).toStrictEqual({
      name: "Read backend",
      description: "Reads the backend.",
      kind: "subprocess",
      subprocess: { name: "Calculate invoice", uniqueIdentifier: CALC },
    });
  });

  it("matches a subprocess by its GUID, ignoring case", () => {
    const [step] = validatePlan([planned({ kind: "subprocess", subprocess: ACCOUNT.toUpperCase() })], INVENTORY);

    expect(step?.kind).toBe("subprocess");
    expect(step?.subprocess).toEqual({ name: "Account lookup", uniqueIdentifier: ACCOUNT });
  });

  it("turns an unknown subprocess into a step with a note", () => {
    const [step] = validatePlan([planned({ kind: "subprocess", subprocess: "Mystery calc" })], INVENTORY);

    expect(step).toStrictEqual({
      name: "Read backend",
      description: "Reads the backend.",
      kind: "step",
      note: "Subprocess not found in the archive: Mystery calc",
    });
  });

  it("keeps trimmed mapping pairs with both sides and drops the rest", () => {
    const [step] = validatePlan(
      [
        planned({
          kind: "mapping",
          mappings: [
            { from: " loanId ", to: "id" },
            { from: "", to: "x" },
            { from: "balance.amount", to: "   " },
          ],
        }),
      ],
      INVENTORY,
    );

    expect(step).toStrictEqual({
      name: "Read backend",
      description: "Reads the backend.",
      kind: "mapping",
      mappings: [{ from: "loanId", to: "id" }],
    });
  });

  it("turns a mapping with no usable pairs into a step, without a mappings key", () => {
    const [step] = validatePlan([planned({ kind: "mapping", mappings: [{ from: "", to: "" }] })], INVENTORY);

    expect(step).toStrictEqual({ name: "Read backend", description: "Reads the backend.", kind: "step" });
  });

  it("drops mappings from a step that is not a mapping", () => {
    const [step] = validatePlan([planned({ kind: "step", mappings: [{ from: "a", to: "b" }] })], INVENTORY);

    expect(step).toStrictEqual({ name: "Read backend", description: "Reads the backend.", kind: "step" });
  });

  it("treats an unknown kind as a step", () => {
    const [step] = validatePlan([planned({ kind: "loop" })], INVENTORY);

    expect(step?.kind).toBe("step");
  });

  it("drops steps with a blank name before the cap of eight, keeps the first eight, and trims names", () => {
    const steps = [
      planned({ name: "   " }),
      ...Array.from({ length: 9 }, (_, index) => planned({ name: ` Step ${index + 1} ` })),
    ];

    const validated = validatePlan(steps, INVENTORY);

    expect(validated).toHaveLength(8);
    expect(validated.map((step) => step.name)).toEqual(["Step 1", "Step 2", "Step 3", "Step 4", "Step 5", "Step 6", "Step 7", "Step 8"]);
  });

  it("never sets a key to undefined", () => {
    const validated = validatePlan(
      [
        planned({ kind: "http", url: "https://api.example.com/x", envRefs: ["#env.Sample.BaseUrl"] }),
        planned({ kind: "subprocess", subprocess: "Missing" }),
        planned({ kind: "mapping", mappings: [{ from: "a", to: "b" }] }),
      ],
      INVENTORY,
    );

    for (const step of validated) {
      for (const [key, value] of Object.entries(step)) {
        expect(value, `${step.name}.${key}`).not.toBeUndefined();
      }
    }
    expect(Object.keys(validated[0] ?? {}).sort()).toEqual(["description", "envRefs", "http", "kind", "name"]);
  });

  it("returns no steps for an empty plan", () => {
    expect(validatePlan([], INVENTORY)).toEqual([]);
  });

  it("never throws on junk the types do not allow, and keeps what it can read", () => {
    const junk = [
      null,
      "text",
      { name: "Ok", description: "d", kind: "http", url: 5, method: {}, envRefs: "#env.Sample.BaseUrl", mappings: "nope" },
      { name: "Mapping", description: "", kind: "mapping", mappings: [null, { from: "a" }, { from: "a", to: "b" }] },
    ] as unknown as PlannedStep[];

    expect(() => validatePlan(junk, INVENTORY)).not.toThrow();
    expect(validatePlan(junk, INVENTORY)).toStrictEqual([
      { name: "Ok", description: "d", kind: "step", note: "No URL given" },
      { name: "Mapping", description: "", kind: "mapping", mappings: [{ from: "a", to: "b" }] },
    ]);
    expect(validatePlan(null as unknown as PlannedStep[], INVENTORY)).toEqual([]);
  });
});

/** An archived HTTP task whose values look like secrets. Input and options follow the Frends export shape. */
function archivedHttpTask(selectedTypeId: string = HTTP_TYPE, id = "task-1"): Record<string, unknown> {
  return {
    id,
    type: "Task",
    name: "Call backend",
    description: "Calls the backend",
    selectedTypeId,
    promoteResultAs: "result",
    isDefault: null,
    parameters: {
      input: {
        Url: { mode: "text", value: "https://secret.example.com" },
        Method: { mode: "select", value: "POST" },
        Message: { mode: "csharp", value: "body" },
        Headers: [{ Name: "Authorization", Value: { mode: "text", value: "Bearer abc" } }],
      },
      options: {
        ConnectionTimeoutSeconds: { mode: "text", value: "30" },
        Authentication: { mode: "select", value: "Basic" },
        Username: { mode: "text", value: "user" },
        Password: { mode: "text", value: "p@ss" },
        Token: { mode: "text", value: "tok" },
      },
    },
  };
}

describe("httpTaskTemplate", () => {
  it("clears every value that could leak from the archive process (S6)", () => {
    const template = httpTaskTemplate([{ elementParameters: [archivedHttpTask()] }]);
    const json = JSON.stringify(template);

    for (const secret of ["https://secret.example.com", "Bearer abc", "p@ss", "tok", "user", "body"]) {
      expect(json).not.toContain(secret);
    }
    expect(template).toMatchObject({
      selectedTypeId: HTTP_TYPE,
      parameters: { options: { ConnectionTimeoutSeconds: { mode: "text", value: "30" } } },
    });
  });

  it("returns the cleared template in the shape the skeleton expects", () => {
    const template = httpTaskTemplate([{ elementParameters: [archivedHttpTask()] }]);

    expect(template).toEqual({
      id: "",
      type: "Task",
      name: "",
      description: null,
      selectedTypeId: HTTP_TYPE,
      promoteResultAs: null,
      isDefault: null,
      parameters: {
        input: {
          Url: { mode: "text", value: "" },
          // The mode stays; the skeleton writes the method when it builds the element.
          Method: { mode: "select", value: "POST" }, // a select is an enum choice; the skeleton overwrites it
          Message: { mode: "csharp", value: "" },
          Headers: [],
        },
        options: {
          ConnectionTimeoutSeconds: { mode: "text", value: "30" },
          Authentication: { mode: "select", value: "None" },
          Username: { mode: "text", value: "" },
          Password: { mode: "text", value: "" },
          Token: { mode: "text", value: "" },
        },
      },
    });
  });

  it("takes the most common selectedTypeId, and the first element of it", () => {
    const first = archivedHttpTask(HTTP_TYPE, "a1");
    const second = archivedHttpTask(HTTP_TYPE, "a2");
    (second.parameters as { options: Record<string, unknown> }).options.ConnectionTimeoutSeconds = { mode: "text", value: "45" };
    const other = archivedHttpTask(OTHER_HTTP_TYPE, "b1");

    const template = httpTaskTemplate([{ elementParameters: [first, other, second] }]);

    expect(template?.selectedTypeId).toBe(HTTP_TYPE);
    expect(template?.parameters).toMatchObject({ options: { ConnectionTimeoutSeconds: { value: "30" } } });
  });

  it("breaks a tie for the most common selectedTypeId in favour of the type seen first", () => {
    const template = httpTaskTemplate([
      { elementParameters: [archivedHttpTask(OTHER_HTTP_TYPE, "b1"), archivedHttpTask(HTTP_TYPE, "a1")] },
    ]);

    expect(template?.selectedTypeId).toBe(OTHER_HTTP_TYPE);
  });

  it("does not mutate the archive exports it reads", () => {
    const exports = [{ elementParameters: [archivedHttpTask()] }];
    const before = JSON.stringify(exports);

    httpTaskTemplate(exports);

    expect(JSON.stringify(exports)).toBe(before);
    expect(exports[0]?.elementParameters[0]).toMatchObject({
      parameters: { input: { Url: { value: "https://secret.example.com" } } },
    });
  });

  it("ignores anything that is not an export with an elementParameters array", () => {
    const exports = [
      null,
      "text",
      42,
      {},
      { elementParameters: "nope" },
      { elementParameters: [null, "x", { type: "Task", parameters: { input: { Url: { mode: "text", value: "x" } } } }] },
    ];

    expect(httpTaskTemplate(exports)).toBeNull();
  });

  it("ignores a CallActivity or a Task without both Url and Method", () => {
    const callActivity = { type: "CallActivity", selectedTypeId: HTTP_TYPE, parameters: { input: { Url: {}, Method: {} } } };

    expect(httpTaskTemplate([{ elementParameters: [callActivity] }])).toBeNull();
  });

  it("returns null when the exports hold no HTTP task", () => {
    expect(httpTaskTemplate([])).toBeNull();
  });
});

/** An archived call of the subprocess CALC, with values to clear and one non-parameter value. */
function archivedCall(selectedTypeId: string = CALC): Record<string, unknown> {
  return {
    id: "call-1",
    type: "CallActivity",
    name: "Calculate invoice",
    description: "Calls the invoice",
    selectedTypeId,
    promoteResultAs: "out",
    isDefault: null,
    parameters: {
      loanId: { mode: "csharp", value: "#loan.id" },
      amount: { mode: "text", value: "1200" },
      flag: true,
    },
  };
}

describe("subprocessCallTemplate", () => {
  it("copies the call with its identity cleared and its parameter values emptied, keeping modes", () => {
    const template = subprocessCallTemplate([{ elementParameters: [archivedCall()] }], CALC);

    expect(template).toEqual({
      id: "",
      type: "CallActivity",
      name: "",
      description: null,
      selectedTypeId: CALC,
      promoteResultAs: null,
      isDefault: null,
      parameters: {
        loanId: { mode: "csharp", value: "" },
        amount: { mode: "text", value: "" },
        flag: "",
      },
    });
  });

  it("finds the call by GUID ignoring case", () => {
    expect(subprocessCallTemplate([{ elementParameters: [archivedCall()] }], CALC.toUpperCase())?.selectedTypeId).toBe(CALC);
  });

  it("returns null when no call of that subprocess exists, or the GUID is empty", () => {
    const exports = [{ elementParameters: [archivedCall()] }];

    expect(subprocessCallTemplate(exports, ACCOUNT)).toBeNull();
    expect(subprocessCallTemplate(exports, "  ")).toBeNull();
    expect(subprocessCallTemplate([{ elementParameters: [archivedHttpTask()] }], CALC)).toBeNull();
  });

  it("does not mutate the archive export it reads", () => {
    const exports = [{ elementParameters: [archivedCall()] }];
    const before = JSON.stringify(exports);

    subprocessCallTemplate(exports, CALC);

    expect(JSON.stringify(exports)).toBe(before);
  });
});

describe("template clearing at any depth", () => {
  it("blanks strings nested in non {mode,value} entries but keeps selects, numbers and booleans", () => {
    const task = {
      id: "t1",
      type: "Task",
      selectedTypeId: "/ProcessTask/00000000-0000-0000-0000-000000000009/v2",
      parameters: {
        input: {
          Method: { mode: "select", value: "POST" },
          Url: { mode: "text", value: "https://hidden.example.com" },
          Extra: { nested: { deep: "s3cr3t-nested" }, list: ["s3cr3t-list"] },
          Raw: "s3cr3t-raw",
        },
        options: {
          ConnectionTimeoutSeconds: { mode: "int", value: 30 },
          FollowRedirects: { mode: "toggle", value: true },
          Proxy: { mode: "text", value: "proxy.s3cr3t.example.com" },
          Store: { mode: "select", value: "CurrentUser" },
        },
      },
    };
    const template = httpTaskTemplate([{ elementParameters: [task] }])!;
    const text = JSON.stringify(template);
    expect(text).not.toMatch(/s3cr3t|hidden\.example/);
    const options = (template.parameters as { options: Record<string, { value: unknown }> }).options;
    expect(options.ConnectionTimeoutSeconds!.value).toBe(30);
    expect(options.FollowRedirects!.value).toBe(true);
    expect(options.Store!.value).toBe("CurrentUser");
  });

  it("blanks nested strings in subprocess call parameters", () => {
    const call = {
      id: "c1",
      type: "CallActivity",
      selectedTypeId: "aaaaaaaa-0000-4000-8000-000000000001",
      parameters: { a: { mode: "csharp", value: "#var.s3cr3t" }, b: { x: "s3cr3t-b" }, c: 5 },
    };
    const template = subprocessCallTemplate([{ elementParameters: [call] }], "AAAAAAAA-0000-4000-8000-000000000001")!;
    expect(JSON.stringify(template)).not.toContain("s3cr3t");
    expect((template.parameters as Record<string, unknown>).c).toBe("");
  });
});

/** Invented task package GUID and the three selectedTypeIds that refer to it. */
const LINK_GUID = "cafef00d-1234-4abc-8def-0123456789ab";
const LINKED_TYPE = `/ProcessTask/${LINK_GUID}/v2`;
const UPPER_GUID_TYPE = `/ProcessTask/${LINK_GUID.toUpperCase()}/v2`;
const OTHER_VERSION_TYPE = `/ProcessTask/${LINK_GUID}/v1`;
const TASK_LINK = {
  id: LINK_GUID,
  packageId: "Sample.Tasks",
  packageVersion: "1.2.3",
  name: "Sample.Tasks.Fetch(FetchInput)",
  frameworkIdentifier: ".NETStandard",
};

describe("secret-named options keep settings (S7)", () => {
  /** An archived HTTP task whose options are replaced by the given ones. */
  function taskWithOptions(options: Record<string, unknown>): Record<string, unknown> {
    const task = archivedHttpTask(HTTP_TYPE);
    (task.parameters as { options: Record<string, unknown> }).options = options;
    return task;
  }

  it("keeps the values of toggles, selects and integers whose keys name a secret, and clears the text-like ones", () => {
    const task = taskWithOptions({
      AllowInvalidCertificate: { mode: "toggle", value: false },
      ClientCertificateSource: { mode: "select", value: "CertificateStore" },
      LoadEntireChainForCertificate: { mode: "toggle", value: true },
      PinnedTokenLimit: { mode: "integer", value: 5 },
      Password: { mode: "text", value: "x" },
      Token: { mode: "csharp", value: "#env.A.B" },
    });

    const template = httpTaskTemplate([{ elementParameters: [task] }]);

    expect(template?.parameters).toEqual({
      input: expect.any(Object),
      options: {
        AllowInvalidCertificate: { mode: "toggle", value: false },
        ClientCertificateSource: { mode: "select", value: "CertificateStore" },
        LoadEntireChainForCertificate: { mode: "toggle", value: true },
        PinnedTokenLimit: { mode: "integer", value: 5 },
        Password: { mode: "text", value: "" },
        Token: { mode: "csharp", value: "" },
      },
    });
  });

  it("clears a secret-named option with no mode, a bare secret value, and one with an unlisted mode", () => {
    const task = taskWithOptions({
      ClientSecret: { value: "s3cret" },
      ApiKey: "k3y",
      Passcode: { mode: "int", value: 1234 },
    });

    const template = httpTaskTemplate([{ elementParameters: [task] }]);

    expect(template?.parameters).toMatchObject({
      options: {
        ClientSecret: { value: "" },
        ApiKey: "",
        Passcode: { mode: "int", value: "" },
      },
    });
  });

  it("gives httpTaskTemplateWithLink the same cleared options", () => {
    const task = taskWithOptions({ AllowInvalidCertificate: { mode: "toggle", value: false }, Password: { mode: "text", value: "x" } });
    const exports = [{ elementParameters: [task] }];

    expect(httpTaskTemplateWithLink(exports)?.element).toEqual(httpTaskTemplate(exports));
    expect(httpTaskTemplateWithLink(exports)?.element.parameters).toMatchObject({
      options: { AllowInvalidCertificate: { mode: "toggle", value: false }, Password: { mode: "text", value: "" } },
    });
  });
});

describe("httpTaskTemplateWithLink", () => {
  it("returns the same cleared element as httpTaskTemplate, with the task link from the same export", () => {
    const exports = [{ elementParameters: [archivedHttpTask(LINKED_TYPE)], linkedTasks: [TASK_LINK] }];

    const template = httpTaskTemplateWithLink(exports);

    expect(template?.element).toEqual(httpTaskTemplate(exports));
    expect(template?.linkedTask).toEqual(TASK_LINK);
  });

  it("prefers the chosen element's own export link over another export's link for the same task", () => {
    const exports = [
      { elementParameters: [archivedHttpTask(LINKED_TYPE, "a1")], linkedTasks: [{ ...TASK_LINK, name: "Own.Name(In)" }] },
      { elementParameters: [archivedHttpTask(LINKED_TYPE, "a2")], linkedTasks: [TASK_LINK] },
    ];

    expect(httpTaskTemplateWithLink(exports)?.linkedTask?.name).toBe("Own.Name(In)");
  });

  it("falls back to another export holding an element with the same selectedTypeId when the chosen export lists no link", () => {
    const exports = [
      { elementParameters: [archivedHttpTask(LINKED_TYPE, "a1")] },
      { elementParameters: [archivedHttpTask(LINKED_TYPE, "a2")], linkedTasks: [TASK_LINK] },
    ];

    expect(httpTaskTemplateWithLink(exports)?.linkedTask).toEqual(TASK_LINK);
  });

  it("does not take a link from an export whose elements have another version of the task", () => {
    const exports = [
      { elementParameters: [archivedHttpTask(LINKED_TYPE, "a1")] },
      { elementParameters: [archivedHttpTask(OTHER_VERSION_TYPE, "b1")], linkedTasks: [TASK_LINK] },
    ];

    expect(httpTaskTemplateWithLink(exports)?.linkedTask).toBeNull();
  });

  it("returns a null link, and the element, when no export lists the task", () => {
    const template = httpTaskTemplateWithLink([{ elementParameters: [archivedHttpTask(LINKED_TYPE)] }]);

    expect(template?.linkedTask).toBeNull();
    expect(template?.element.selectedTypeId).toBe(LINKED_TYPE);
  });

  it("returns null when the exports hold no HTTP task", () => {
    expect(httpTaskTemplateWithLink([{ elementParameters: [archivedCall()], linkedTasks: [TASK_LINK] }])).toBeNull();
  });

  it("ignores an entry with an empty or non-string field and takes a later valid entry", () => {
    const onlyBroken = [
      {
        elementParameters: [archivedHttpTask(LINKED_TYPE)],
        linkedTasks: [{ ...TASK_LINK, packageVersion: "" }, { ...TASK_LINK, name: "   " }, { ...TASK_LINK, packageId: 7 }],
      },
    ];
    const withValid = [
      {
        elementParameters: [archivedHttpTask(LINKED_TYPE)],
        linkedTasks: [{ ...TASK_LINK, frameworkIdentifier: "" }, TASK_LINK],
      },
    ];

    expect(httpTaskTemplateWithLink(onlyBroken)?.linkedTask).toBeNull();
    expect(httpTaskTemplateWithLink(withValid)?.linkedTask).toEqual(TASK_LINK);
  });

  it("matches the GUID ignoring case in the selectedTypeId and in the entry, and returns the id lower-cased", () => {
    const exports = [
      { elementParameters: [archivedHttpTask(UPPER_GUID_TYPE)], linkedTasks: [{ ...TASK_LINK, id: LINK_GUID.toUpperCase() }] },
    ];

    expect(httpTaskTemplateWithLink(exports)?.linkedTask).toEqual(TASK_LINK);
  });

  it("ignores junk linkedTasks lists and entries without throwing", () => {
    const exports = [
      { elementParameters: [archivedHttpTask(LINKED_TYPE, "a1")], linkedTasks: "nope" },
      { elementParameters: [archivedHttpTask(LINKED_TYPE, "a2")], linkedTasks: [null, "x", 3, TASK_LINK] },
    ];

    expect(() => httpTaskTemplateWithLink(exports)).not.toThrow();
    expect(httpTaskTemplateWithLink(exports)?.linkedTask).toEqual(TASK_LINK);
  });

  it("returns a fresh link object and leaves the exports unchanged", () => {
    const exports = [{ elementParameters: [archivedHttpTask(UPPER_GUID_TYPE)], linkedTasks: [{ ...TASK_LINK, id: LINK_GUID.toUpperCase() }] }];
    const before = JSON.stringify(exports);

    const template = httpTaskTemplateWithLink(exports);

    expect(JSON.stringify(exports)).toBe(before);
    expect(template?.linkedTask).not.toBe(exports[0]?.linkedTasks[0]);
  });
});

/** An archived call of the subprocess CALC with its own export's link to it. */
const CALL_LINK = { name: "Sample calc", uniqueIdentifier: CALC, manualTriggersJson: "[]" };

describe("subprocessCallTemplateWithLink", () => {
  it("returns the same element as subprocessCallTemplate, with the link including manualTriggersJson from the same export", () => {
    const exports = [{ elementParameters: [archivedCall()], linkedSubprocesses: [CALL_LINK] }];

    const template = subprocessCallTemplateWithLink(exports, CALC);

    expect(template?.element).toEqual(subprocessCallTemplate(exports, CALC));
    expect(template?.linkedSubprocess).toEqual({ name: "Sample calc", uniqueIdentifier: CALC, manualTriggersJson: "[]" });
  });

  it("omits manualTriggersJson when it is absent or not text", () => {
    const absent = [{ elementParameters: [archivedCall()], linkedSubprocesses: [{ name: "Sample calc", uniqueIdentifier: CALC }] }];
    const junk = [
      { elementParameters: [archivedCall()], linkedSubprocesses: [{ name: "Sample calc", uniqueIdentifier: CALC, manualTriggersJson: 5 }] },
    ];

    expect(subprocessCallTemplateWithLink(absent, CALC)?.linkedSubprocess).toStrictEqual({ name: "Sample calc", uniqueIdentifier: CALC });
    expect(subprocessCallTemplateWithLink(junk, CALC)?.linkedSubprocess).toStrictEqual({ name: "Sample calc", uniqueIdentifier: CALC });
  });

  it("finds the link by uniqueIdentifier ignoring case", () => {
    const exports = [{ elementParameters: [archivedCall()], linkedSubprocesses: [CALL_LINK] }];

    expect(subprocessCallTemplateWithLink(exports, CALC.toUpperCase())?.linkedSubprocess?.name).toBe("Sample calc");
  });

  it("takes the link from the call's own export first, then from any other export", () => {
    const own = [
      { elementParameters: [archivedCall()], linkedSubprocesses: [{ ...CALL_LINK, name: "Own" }] },
      { linkedSubprocesses: [CALL_LINK] },
    ];
    const elsewhere = [{ elementParameters: [archivedCall()] }, { linkedSubprocesses: [CALL_LINK] }];

    expect(subprocessCallTemplateWithLink(own, CALC)?.linkedSubprocess?.name).toBe("Own");
    expect(subprocessCallTemplateWithLink(elsewhere, CALC)?.linkedSubprocess?.name).toBe("Sample calc");
  });

  it("returns a null link, and the element, when no export lists the subprocess", () => {
    const template = subprocessCallTemplateWithLink([{ elementParameters: [archivedCall()] }], CALC);

    expect(template?.linkedSubprocess).toBeNull();
    expect(template?.element.selectedTypeId).toBe(CALC);
  });

  it("skips an entry with an empty name, and one with junk uniqueIdentifier, and returns null when nothing else matches", () => {
    const exports = [
      {
        elementParameters: [archivedCall()],
        linkedSubprocesses: [{ ...CALL_LINK, name: "  " }, { ...CALL_LINK, uniqueIdentifier: 9 }, null, "x"],
      },
    ];

    expect(subprocessCallTemplateWithLink(exports, CALC)?.linkedSubprocess).toBeNull();
  });

  it("returns null when no call of that subprocess exists, or the GUID is empty", () => {
    const exports = [{ elementParameters: [archivedHttpTask()], linkedSubprocesses: [CALL_LINK] }];

    expect(subprocessCallTemplateWithLink(exports, CALC)).toBeNull();
    expect(subprocessCallTemplateWithLink([{ elementParameters: [archivedCall()] }], "  ")).toBeNull();
  });

  it("ignores junk linkedSubprocesses lists without throwing", () => {
    const exports = [{ elementParameters: [archivedCall()], linkedSubprocesses: "nope" }, { linkedSubprocesses: 4 }];

    expect(() => subprocessCallTemplateWithLink(exports, CALC)).not.toThrow();
    expect(subprocessCallTemplateWithLink(exports, CALC)?.linkedSubprocess).toBeNull();
  });

  it("does not mutate the exports it reads, including their linkedSubprocesses", () => {
    const exports = [{ elementParameters: [archivedCall()], linkedSubprocesses: [CALL_LINK] }];
    const before = JSON.stringify(exports);

    const template = subprocessCallTemplateWithLink(exports, CALC);

    expect(JSON.stringify(exports)).toBe(before);
    expect(template?.linkedSubprocess).not.toBe(exports[0]?.linkedSubprocesses[0]);
  });
});

/** Claude's C# for a mapping step. String.raw keeps the backslashes, so the escape rules are really exercised. */
const LOAN_CODE = String.raw`new JObject { ["id"] = #trigger.data.body.loanId, ["note"] = "a \"quoted\" text" }`;

describe("isUsableCSharp (T089)", () => {
  it.each([
    ["an object initializer with a Frends reference and an escaped quote", LOAN_CODE],
    ["a verbatim string with doubled quotes", String.raw`@"x ""y"" z"`],
    ["a regular string whose escaped quote sits next to a paren", String.raw`"a \" ( b"`],
    ["a verbatim string ending in a backslash", String.raw`@"C:\dir\"`],
    ["a verbatim string holding a paren and a doubled quote", String.raw`@"x "" ( y"`],
    ["char literals holding a paren, a quote, an escaped quote", String.raw`'(' + '"' + '\''`],
    ["a char literal holding a closing paren", String.raw`')' + x`],
    ["a string holding slashes, not a comment", String.raw`"http://a/b" + x`],
    ["a string holding an open paren, which does not count", String.raw`"a (" + b`],
    ["a line comment with an apostrophe and an open paren", "// don't (\nvar x = 1;"],
    ["a block comment with brackets", "/* ( */ 1"],
    ["a line comment with an unbalanced paren", "1 + 1 // note (unbalanced\n+ 2"],
    ["a Frends result reference with a bracketed step name", "#result[Call orders].Body.items[0]"],
    ["an interpolated string with holes and doubled braces", '$"total {amount} {{literal}}"'],
    ["a raw string holding JSON braces", '"""{"name": "x"}"""'],
    ["exactly 4000 characters", "x".repeat(4000)],
    ["4000 characters once the spaces and line break around them are trimmed", ` ${"x".repeat(4000)}\n`],
  ])("accepts %s", (_, code) => {
    expect(isUsableCSharp(code)).toBe(true);
  });

  it.each([
    ["an empty text", ""],
    ["only spaces and a line break", "  \n  "],
    ["TODO", "TODO"],
    ["todo in lower case", "todo"],
    ["TODO in quotes", '"TODO"'],
    ["an unclosed brace", "new JObject {"],
    ["an unclosed string", '"abc'],
    ["a closing paren before any open one", ")("],
    ["brackets closed in the wrong order", "(]"],
    ["an unclosed block comment", "/* open ( 1"],
    ["an unclosed char literal", "'a + 1"],
    ["a regular string cut by a line break", '"abc\ndef"'],
    ["an unclosed verbatim string", '@"abc'],
    ["an unclosed raw string", '"""abc'],
    ["4001 characters", "x".repeat(4001)],
  ])("rejects %s", (_, code) => {
    expect(isUsableCSharp(code)).toBe(false);
  });
});

describe("validatePlan keeps a mapping step's C# (T089)", () => {
  const MAPPING = { kind: "mapping", mappings: [{ from: "a", to: "b" }] };
  const KEPT = { name: "Read backend", description: "Reads the backend.", ...MAPPING };

  it("keeps the trimmed code on a mapping step with usable mappings", () => {
    const [step] = validatePlan([planned({ ...MAPPING, code: `  ${LOAN_CODE}\n` })], INVENTORY);

    expect(step).toStrictEqual({ ...KEPT, code: LOAN_CODE });
  });

  it("drops code that fails the check, with no note and no code key", () => {
    const [step] = validatePlan([planned({ ...MAPPING, code: "new JObject {" })], INVENTORY);

    expect(step).toStrictEqual(KEPT);
  });

  it("drops code from a step, an http step and a subprocess step, with no note", () => {
    const steps = validatePlan(
      [
        planned({ kind: "step", code: LOAN_CODE }),
        planned({ kind: "http", method: "GET", url: "https://api.example.com/items", code: LOAN_CODE }),
        planned({ kind: "subprocess", subprocess: CALC, code: LOAN_CODE }),
      ],
      INVENTORY,
    );

    expect(steps.map((step) => step.kind)).toEqual(["step", "http", "subprocess"]);
    for (const step of steps) {
      expect(step).not.toHaveProperty("code");
      expect(step).not.toHaveProperty("note");
    }
  });

  it("keeps a mapping whose pairs are all unusable when its code is usable (lead, T089 review)", () => {
    const [step] = validatePlan([planned({ kind: "mapping", mappings: [{ from: "", to: "" }], code: LOAN_CODE })], INVENTORY);
    expect(step).toMatchObject({ kind: "mapping", mappings: [], code: LOAN_CODE });
  });

  it("turns a mapping with neither usable pairs nor usable code into a step", () => {
    const [step] = validatePlan([planned({ kind: "mapping", mappings: [{ from: "", to: "" }], code: "TODO" })], INVENTORY);
    expect(step).toMatchObject({ kind: "step" });
    expect(step).not.toHaveProperty("code");
  });


  it("ignores a code that is not text", () => {
    const [nothing] = validatePlan([planned({ ...MAPPING, code: null })], INVENTORY);
    const [number] = validatePlan([planned({ ...MAPPING, code: 5 as unknown as string })], INVENTORY);

    expect(nothing).not.toHaveProperty("code");
    expect(number).not.toHaveProperty("code");
  });
});
