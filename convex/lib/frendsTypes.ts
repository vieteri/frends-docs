/**
 * T076 — shared contract for writing and checking Frends multi-process exports ("bundles", Version
 * "Acc41"). Every rule here was measured on genuine bundles exported by Frends 5.4 (see
 * viet/archive/SPEC-frends-export.md, "Calibration"): nothing is a guess unless it says "derived".
 */

/** The bundle format version written and accepted. */
export const BUNDLE_VERSION = "Acc41";

/** Top-level keys of a bundle, exactly. */
export const BUNDLE_KEYS = ["LinkedTasks", "LinkedSubProcess", "Version", "Processes"] as const;

/** Keys of one bundle process, exactly (order as Frends writes them). */
export const PROCESS_KEYS = [
  "Name",
  "Modified",
  "Modifier",
  "TagString",
  "Tags",
  "Description",
  "Version",
  "UniqueIdentifier",
  "GraphJson",
  "Bpmn",
  "ElementParameters",
  "ManualTriggerJson",
  "IsSubprocess",
  "TriggersJson",
  "AssemblyName",
  "PackageId",
  "PackageVersion",
  "UsedTasksJson",
  "UsedSubprocessesJson",
  "ProcessExecutionVersion",
  "FrendsVersion",
  "TargetFramework",
  "RequiredEnvironmentVariables",
  "PromotedResultVariablesJson",
  "MajorVersion",
  "MinorVersion",
  "IsForMonitoringRule",
] as const;

/** Keys of one element inside `ElementParameters`, exactly. Absent values are null, never missing. */
export const ELEMENT_KEYS = [
  "Id",
  "Type",
  "Parameters",
  "SelectedTypeId",
  "PromoteResultAs",
  "Name",
  "Description",
  "IsDefault",
  "ShouldRetry",
  "MaxRetryCount",
  "ShouldNotLogResult",
] as const;

/** Keys of one `LinkedTasks[processGuid][]` entry, exactly. */
export const LINKED_TASK_KEYS = ["Id", "PackageId", "PackageVersion", "Name", "FrameworkIdentifier"] as const;

/** Keys of one `LinkedSubProcess[processGuid][]` entry, exactly. */
export const LINKED_SUBPROCESS_KEYS = ["SubProcessName", "SubProcessGuid", "ManualTriggersJson"] as const;

/** Keys of one `TriggersJson` entry, exactly. */
export const TRIGGER_KEYS = ["$type", "config", "name", "id", "shouldNotLogParameters"] as const;

/** Element `Type` code → the BPMN tag (local name) its `Id` has in `Bpmn`. TestTask (19) has none. */
export const ELEMENT_TYPE_TAGS: Readonly<Record<number, string | null>> = {
  0: "startEvent",
  1: "task",
  2: "exclusiveGateway",
  4: "sequenceFlow",
  5: "endEvent",
  6: "intermediateThrowEvent",
  7: "callActivity",
  8: "subProcess",
  12: "scriptTask",
  13: "startEvent",
  14: "intermediateCatchEvent",
  19: null,
};

/** BPMN tags that are flow nodes: each id with one of these tags must have an element. */
export const BPMN_FLOW_NODE_TAGS = [
  "startEvent",
  "endEvent",
  "task",
  "scriptTask",
  "callActivity",
  "subProcess",
  "exclusiveGateway",
  "intermediateThrowEvent",
  "intermediateCatchEvent",
] as const;

/** Element types whose `SelectedTypeId` is a task reference `/ProcessTask/<guid>/v<n>`. */
export const TASK_ELEMENT_TYPES = [1, 19] as const;
/** Element type of a subprocess call; its `SelectedTypeId` is the subprocess GUID. */
export const CALL_ACTIVITY_TYPE = 7;
/** `UsedSubprocessesJson` value for every subprocess call seen in genuine exports. */
export const LOCAL_CALL = ["__localCall"] as const;

/** `/ProcessTask/<guid>/v<n>`; group 1 is the GUID, group 2 the version number. */
export const TASK_REF = /^\/ProcessTask\/([0-9a-fA-F-]{36})\/v(\d+)$/;
/** `#env.Group.Name` references inside parameter values. */
export const ENV_REF = /#env\.([A-Za-z0-9_]+\.[A-Za-z0-9_]+)/g;

/** One task package a process uses (a `LinkedTasks` entry, camelCase in the stored single export). */
export type LinkedTaskRef = {
  /** Task GUID, lowercase. */
  id: string;
  packageId: string;
  packageVersion: string;
  /** Method signature, e.g. "Frends.Json.Json.Validate(ValidateInput, ValidateOption)". */
  name: string;
  /** ".NETFramework" or ".NETStandard" etc. */
  frameworkIdentifier: string;
};

/** One subprocess a process calls (a `LinkedSubProcess` entry, camelCase in the stored single export). */
export type LinkedSubprocessRef = {
  name: string;
  uniqueIdentifier: string;
  /** The subprocess's manual-trigger parameter list as Frends wrote it (JSON text); absent when unknown. */
  manualTriggersJson?: string;
};

/**
 * The Frends environment a draft is written for: the build values of the archive processes it was
 * modelled on. Null fields are unknown and are left null in the export (the validator reports them).
 */
export type FrendsTarget = {
  frendsVersion: string | null;
  processExecutionVersion: string | null;
  targetFramework: string | null;
};

export type IssueSeverity = "error" | "warning";

/** One finding of validateFrendsBundle. `path` is a JSON-ish path, e.g. "Processes[0].ElementParameters[3].Type". */
export type BundleIssue = {
  severity: IssueSeverity;
  /** Stable machine code, e.g. "missing_linked_task" (see frendsValidate ISSUE_CODES). */
  code: string;
  path: string;
  message: string;
};

export type BundleValidation = {
  /** True when there is no issue of severity "error". */
  ok: boolean;
  issues: BundleIssue[];
  /** Number of processes read. */
  processCount: number;
};
