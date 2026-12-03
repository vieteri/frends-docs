import { describe, expect, it } from "vitest";
import { buildBundle } from "./frendsBundle";
import { dependenciesOfSingle, resolveDraftLinks } from "./draftLinks";
import { partialTarget } from "./frendsTarget";
import { validateFrendsBundle } from "./frendsValidate";

const TASK = "00000000-0000-4000-8000-00000000aa01";
const SUB = "00000000-0000-4000-8000-00000000bb01";
const MANUAL = [{ type: "System.String", inputType: "text", parameterType: "TextParameter", defaultValue: "", name: "Method", isSecret: false }];
const TASK_LINK = { id: TASK, packageId: "Sample.Http", packageVersion: "1.0.0", name: "Sample.Http.Request(Input)", frameworkIdentifier: ".NETFramework" };

function draft(extra: Record<string, unknown> = {}) {
  return {
    name: "Sample Draft",
    uniqueIdentifier: "00000000-0000-4000-8000-00000000cc01",
    frendsVersion: null,
    processExecutionVersion: null,
    targetFramework: null,
    majorVersion: 0,
    minorVersion: 1,
    modified: "2026-12-02T10:00:00.000",
    modifier: "frends-docs",
    linkedTasks: [],
    linkedSubprocesses: [],
    bpmn: "",
    elementParameters: [
      { id: "A1", type: "Task", name: "Call", selectedTypeId: `/ProcessTask/${TASK.toUpperCase()}/v2`, parameters: {} },
      { id: "A2", type: "CallActivity", name: "Sub", selectedTypeId: SUB, parameters: {} },
    ],
    ...extra,
  };
}

describe("dependenciesOfSingle", () => {
  it("lists task GUIDs (lower case) and subprocess GUIDs once, in element order", () => {
    expect(dependenciesOfSingle(draft())).toEqual({ taskGuids: [TASK], subprocessGuids: [SUB] });
  });
});

describe("resolveDraftLinks (T084)", () => {
  it("takes the task package and the subprocess link from archived processes that use them", () => {
    const caller = { name: "Archived caller", linkedTasks: [TASK_LINK], linkedSubprocesses: [{ name: "Sample Sub", uniqueIdentifier: SUB, manualTriggersJson: "[]" }] };
    const out = resolveDraftLinks(draft(), [caller], null);
    expect(out.linkedTasks).toEqual([TASK_LINK]);
    expect(out.linkedSubprocesses).toEqual([{ name: "Sample Sub", uniqueIdentifier: SUB, manualTriggersJson: "[]" }]);
  });

  it("takes the manual-trigger list from the subprocess's own export when no link entry has it", () => {
    const caller = { name: "Old import", linkedSubprocesses: [{ name: "Sample Sub", uniqueIdentifier: SUB.toUpperCase() }] };
    const subprocess = { name: "Sample Sub", uniqueIdentifier: SUB, isSubprocess: true, manualTrigger: MANUAL };
    const out = resolveDraftLinks(draft(), [caller, subprocess], null);
    expect(out.linkedSubprocesses).toEqual([{ name: "Sample Sub", uniqueIdentifier: SUB, manualTriggersJson: JSON.stringify(MANUAL) }]);
  });

  it("leaves out what no export knows, so the check reports it instead of an invented value", () => {
    const out = resolveDraftLinks(draft(), [{ name: "Unrelated", linkedSubprocesses: [{ name: "Sample Sub", uniqueIdentifier: SUB }] }], null);
    expect(out.linkedTasks).toEqual([]);
    expect(out.linkedSubprocesses).toEqual([{ name: "Sample Sub", uniqueIdentifier: SUB }]);
    const codes = validateFrendsBundle(buildBundle([JSON.stringify(out)])).issues.map((issue) => issue.code);
    expect(codes).toEqual(expect.arrayContaining(["linked_task_missing", "linked_subprocess_missing"]));
  });

  it("fills only missing build values from the target and never overwrites the draft's own", () => {
    const out = resolveDraftLinks(draft({ targetFramework: "net-own" }), [], {
      frendsVersion: "9.9.9.1",
      processExecutionVersion: null,
      targetFramework: "net-other",
    });
    expect(out).toMatchObject({ frendsVersion: "9.9.9.1", processExecutionVersion: null, targetFramework: "net-own" });
  });

  it("does not change its input", () => {
    const input = draft();
    const before = JSON.stringify(input);
    resolveDraftLinks(input, [{ linkedTasks: [TASK_LINK] }], { frendsVersion: "1", processExecutionVersion: "2", targetFramework: "3" });
    expect(JSON.stringify(input)).toBe(before);
  });
});

describe("partialTarget (T084)", () => {
  it("uses the most common version/framework pair and the execution version seen with it", () => {
    expect(
      partialTarget([
        { frendsVersion: "5.4", targetFramework: "net-a" },
        { frendsVersion: "5.4", targetFramework: "net-a", processExecutionVersion: "4.2" },
        { frendsVersion: "5.7", targetFramework: "net-b" },
      ]),
    ).toEqual({ frendsVersion: "5.4", processExecutionVersion: "4.2", targetFramework: "net-a" });
  });
  it("keeps the execution version null when none is known, and is null without any pair", () => {
    expect(partialTarget([{ frendsVersion: "5.4", targetFramework: "net-a" }])).toEqual({
      frendsVersion: "5.4",
      processExecutionVersion: null,
      targetFramework: "net-a",
    });
    expect(partialTarget([{ name: "x" }, null])).toBeNull();
  });
});
