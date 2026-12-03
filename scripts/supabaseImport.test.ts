import { describe, expect, it } from "vitest";
import { toConvexDocuments, toConvexSpecs, toJsonl } from "./supabaseImport.lib";

describe("toConvexDocuments", () => {
  it("maps fields, clamps rank, defaults, and dedupes by name keeping the newest", () => {
    const out = toConvexDocuments([
      { name: " A ", description: null, bpmn: null, document: "old", rank: 42, created_at: "2025-01-01T00:00:00Z" },
      { name: "A", document: "new", rank: null, updated_at: "2025-06-01T00:00:00Z" },
      { name: "  ", document: "skip" },
      { name: "B", bpmn: { x: 1 } as unknown as string, document: "b", rank: 3.6, modified: "2025-02-02T00:00:00Z" },
    ]);
    expect(out).toHaveLength(2);
    const a = out.find((d) => d.name === "A")!;
    expect(a).toMatchObject({ document: "new", rank: 5, description: "", bpmn: "", updatedBy: "import", indexStatus: "pending" });
    expect(a.updatedAt).toBe(Date.parse("2025-06-01T00:00:00Z"));
    const b = out.find((d) => d.name === "B")!;
    expect(b).toMatchObject({ rank: 4, bpmn: '{"x":1}' });
  });
});

describe("toConvexSpecs", () => {
  it("assigns the owner, stringifies JSONB, drops nameless rows, omits empty version", () => {
    const out = toConvexSpecs(
      [
        { spec_name: "Orders", spec_version: "1.0", full_spec: { openapi: "3.0.0" }, created_at: "2025-03-03T00:00:00Z" },
        { spec_name: "", full_spec: {} },
        { spec_name: "Raw", spec_version: null, full_spec: '{"swagger":"2.0"}' },
      ],
      "owner1",
    );
    expect(out).toHaveLength(2);
    expect(out[0]).toMatchObject({ userId: "owner1", specName: "Orders", specVersion: "1.0", fullSpec: '{"openapi":"3.0.0"}' });
    expect(out[1]).not.toHaveProperty("specVersion");
    expect(out[1]!.fullSpec).toBe('{"swagger":"2.0"}');
  });
});

it("toJsonl writes one object per line", () => {
  expect(toJsonl([{ a: 1 }, { b: 2 }])).toBe('{"a":1}\n{"b":2}\n');
});
