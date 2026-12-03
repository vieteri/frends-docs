/**
 * T076 — the structure of Frends bundles as key names and JSON value types, so a generated export
 * can be compared with genuine ones without comparing process-specific values. Pure.
 */
type Json = Record<string, unknown>;

/** Type names per key; "null" included when a genuine export had null there. */
export type KeyTypes = Record<string, string[]>;

export type ReferenceShape = {
  processCount: number;
  bundle: KeyTypes;
  process: KeyTypes;
  element: KeyTypes;
  linkedTask: KeyTypes;
  linkedSubprocess: KeyTypes;
  trigger: KeyTypes;
  /** Parameter `mode` values seen anywhere. */
  parameterModes: string[];
  /** Element Type codes seen. */
  elementTypes: number[];
  /** HttpApiTrigger Start parameters (= trigger config). */
  httpApiTriggerConfig: KeyTypes;
  /** Return/Throw `Parameters.httpResult`. */
  httpResult: KeyTypes;
  /** Expression (Type 12) parameters. */
  expression: KeyTypes;
};

export function typeName(value: unknown): string {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  return typeof value;
}

function addKeys(target: KeyTypes, record: unknown): void {
  if (typeof record !== "object" || record === null || Array.isArray(record)) return;
  for (const [key, value] of Object.entries(record)) {
    const types = (target[key] ??= []);
    const name = typeName(value);
    if (!types.includes(name)) types.push(name);
  }
}

function sortKeyTypes(target: KeyTypes): KeyTypes {
  return Object.fromEntries(
    Object.keys(target)
      .sort()
      .map((key) => [key, [...target[key]!].sort()]),
  );
}

function parsed(value: unknown): unknown {
  if (typeof value !== "string") return value;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

function collectModes(value: unknown, out: Set<string>): void {
  if (Array.isArray(value)) value.forEach((entry) => collectModes(entry, out));
  else if (typeof value === "object" && value !== null) {
    const record = value as Json;
    if (typeof record.mode === "string" && "value" in record) out.add(record.mode);
    Object.values(record).forEach((entry) => collectModes(entry, out));
  }
}

/** The shape of one or more genuine bundle texts. Unreadable texts are skipped. */
export function referenceShapeOf(texts: string[]): ReferenceShape {
  const shape: ReferenceShape = {
    processCount: 0,
    bundle: {},
    process: {},
    element: {},
    linkedTask: {},
    linkedSubprocess: {},
    trigger: {},
    parameterModes: [],
    elementTypes: [],
    httpApiTriggerConfig: {},
    httpResult: {},
    expression: {},
  };
  const modes = new Set<string>();
  const types = new Set<number>();
  for (const text of texts) {
    const root = parsed(text);
    if (typeof root !== "object" || root === null || Array.isArray(root)) continue;
    const bundle = root as Json;
    addKeys(shape.bundle, bundle);
    for (const list of Object.values((bundle.LinkedTasks ?? {}) as Json)) {
      if (Array.isArray(list)) list.forEach((entry) => addKeys(shape.linkedTask, entry));
    }
    for (const list of Object.values((bundle.LinkedSubProcess ?? {}) as Json)) {
      if (Array.isArray(list)) list.forEach((entry) => addKeys(shape.linkedSubprocess, entry));
    }
    for (const process of Array.isArray(bundle.Processes) ? bundle.Processes : []) {
      shape.processCount += 1;
      addKeys(shape.process, process);
      const record = process as Json;
      const triggers = parsed(record.TriggersJson);
      if (Array.isArray(triggers)) triggers.forEach((trigger) => addKeys(shape.trigger, trigger));
      const elements = parsed(record.ElementParameters);
      for (const element of Array.isArray(elements) ? elements : []) {
        const el = element as Json;
        addKeys(shape.element, el);
        if (typeof el.Type === "number") types.add(el.Type);
        collectModes(el.Parameters, modes);
        const params = (el.Parameters ?? {}) as Json;
        if (el.Type === 0 && el.SelectedTypeId === "HttpApiTrigger") addKeys(shape.httpApiTriggerConfig, params);
        if ((el.Type === 5 || el.Type === 6) && typeof params.httpResult === "object") addKeys(shape.httpResult, params.httpResult);
        if (el.Type === 12) addKeys(shape.expression, params);
      }
    }
  }
  return {
    ...shape,
    bundle: sortKeyTypes(shape.bundle),
    process: sortKeyTypes(shape.process),
    element: sortKeyTypes(shape.element),
    linkedTask: sortKeyTypes(shape.linkedTask),
    linkedSubprocess: sortKeyTypes(shape.linkedSubprocess),
    trigger: sortKeyTypes(shape.trigger),
    httpApiTriggerConfig: sortKeyTypes(shape.httpApiTriggerConfig),
    httpResult: sortKeyTypes(shape.httpResult),
    expression: sortKeyTypes(shape.expression),
    parameterModes: [...modes].sort(),
    elementTypes: [...types].sort((a, b) => a - b),
  };
}

/**
 * Where `actual` departs from `reference`: keys missing or extra, and value types the reference never
 * had. Returns human-readable lines ("process.TargetFramework: null not in [string]").
 */
export function shapeDifferences(reference: KeyTypes, actual: KeyTypes, label: string): string[] {
  const lines: string[] = [];
  for (const key of Object.keys(reference)) {
    if (!(key in actual)) lines.push(`${label}.${key}: missing`);
  }
  for (const [key, types] of Object.entries(actual)) {
    const allowed = reference[key];
    if (!allowed) {
      lines.push(`${label}.${key}: not in the reference`);
      continue;
    }
    for (const type of types) {
      if (!allowed.includes(type)) lines.push(`${label}.${key}: ${type} not in [${allowed.join(", ")}]`);
    }
  }
  return lines;
}
