import { describe, expect, it } from "vitest";
import { chunkMarkdown, chunkOpenApi } from "./chunking";

describe("chunkMarkdown", () => {
  it("splits at every heading level and strips # marks and closing #s from headings", () => {
    const md = "# Alpha\nfirst\n\n## Beta\nsecond\n### Gamma ###\nthird";
    expect(chunkMarkdown(md)).toEqual([
      { heading: "Alpha", text: "# Alpha\nfirst" },
      { heading: "Beta", text: "## Beta\nsecond" },
      { heading: "Gamma", text: "### Gamma ###\nthird" },
    ]);
  });

  it("puts text before the first heading under (intro)", () => {
    const md = "Preface line\n\n# Setup\nsteps";
    expect(chunkMarkdown(md)).toEqual([
      { heading: "(intro)", text: "Preface line" },
      { heading: "Setup", text: "# Setup\nsteps" },
    ]);
  });

  it("returns one (intro) chunk for a document without headings", () => {
    expect(chunkMarkdown("just text\nand more")).toEqual([
      { heading: "(intro)", text: "just text\nand more" },
    ]);
  });

  it("is not fooled by #nospace or seven #s", () => {
    const chunks = chunkMarkdown("#nospace\n####### seven\n");
    expect(chunks).toEqual([{ heading: "(intro)", text: "#nospace\n####### seven" }]);
  });

  it("ignores # lines inside a code fence", () => {
    const md = "# Real\n```bash\n# comment, not a heading\necho hi\n```\n# After\nx";
    const chunks = chunkMarkdown(md);
    expect(chunks.map((c) => c.heading)).toEqual(["Real", "After"]);
    expect(chunks[0]!.text).toContain("# comment, not a heading");
  });

  it("closes a fence only with the same marker character", () => {
    const md = "~~~\n# x\n```\n# y\n~~~\n# z";
    expect(chunkMarkdown(md)).toEqual([
      { heading: "(intro)", text: "~~~\n# x\n```\n# y\n~~~" },
      { heading: "z", text: "# z" },
    ]);
  });

  it("runs an unclosed fence to the end of the file", () => {
    const chunks = chunkMarkdown("# A\n```\n# inside\n# also inside");
    expect(chunks).toHaveLength(1);
    expect(chunks[0]!.heading).toBe("A");
    expect(chunks[0]!.text).toContain("# also inside");
  });

  it("keeps a heading-only section, because its text is the heading line", () => {
    expect(chunkMarkdown("# Title\n## Sub\ntext")).toEqual([
      { heading: "Title", text: "# Title" },
      { heading: "Sub", text: "## Sub\ntext" },
    ]);
  });

  it("skips empty and whitespace-only input", () => {
    expect(chunkMarkdown("")).toEqual([]);
    expect(chunkMarkdown("   \n\n  \t\n")).toEqual([]);
    expect(chunkMarkdown("\n\n# A\nbody\n\n")).toEqual([{ heading: "A", text: "# A\nbody" }]);
  });

  it("handles CRLF line endings", () => {
    expect(chunkMarkdown("# A\r\nbody\r\n")).toEqual([{ heading: "A", text: "# A\nbody" }]);
  });

  it("names an empty heading (untitled)", () => {
    expect(chunkMarkdown("#\nbody")).toEqual([{ heading: "(untitled)", text: "#\nbody" }]);
  });

  it("splits an over-long section on paragraph boundaries and loses no text", () => {
    const md = `# Long\n${"a".repeat(20)}\n\n${"b".repeat(20)}\n\n${"c".repeat(20)}`;
    const chunks = chunkMarkdown(md, 50);
    expect(chunks.map((c) => c.heading)).toEqual(["Long", "Long"]);
    for (const c of chunks) expect(c.text.length).toBeLessThanOrEqual(50);
    expect(chunks.map((c) => c.text).join("\n\n")).toBe(md);
  });

  it("hard-splits a paragraph longer than maxChars and loses no text", () => {
    const md = `# Big\n${"x".repeat(95)}`;
    const chunks = chunkMarkdown(md, 40);
    expect(chunks.map((c) => c.heading)).toEqual(["Big", "Big", "Big"]);
    for (const c of chunks) expect(c.text.length).toBeLessThanOrEqual(40);
    expect(chunks.map((c) => c.text).join("")).toBe(md);
  });

  it("uses 3000 characters as the default limit", () => {
    const chunks = chunkMarkdown("x".repeat(3500));
    expect(chunks).toHaveLength(2);
    for (const c of chunks) expect(c.text.length).toBeLessThanOrEqual(3000);
  });
});

const SPEC = {
  openapi: "3.0.3",
  info: { title: "Orders API", version: "2.1", description: "Manage orders" },
  servers: [{ url: "https://api.example.com/v2" }],
  paths: {
    "/orders": {
      get: {
        summary: "List orders",
        operationId: "listOrders",
        tags: ["orders"],
        parameters: [
          { name: "status", in: "query", required: false, description: "Filter by status" },
          { $ref: "#/components/parameters/Limit" },
        ],
        responses: {
          "200": {
            description: "OK",
            content: {
              "application/json": {
                schema: { type: "array", items: { $ref: "#/components/schemas/Order" } },
              },
            },
          },
        },
      },
      post: {
        summary: "Create order",
        requestBody: {
          content: { "application/json": { schema: { $ref: "#/components/schemas/NewOrder" } } },
        },
        responses: {
          "201": { description: "Created" },
          "400": { description: "Invalid payload" },
        },
      },
    },
    "/orders/{id}": {
      summary: "One order",
      parameters: [{ name: "id", in: "path", required: true, description: "Order id" }],
      delete: { responses: { "204": { description: "Deleted" } } },
    },
  },
  components: {
    parameters: {
      Limit: { name: "limit", in: "query", required: false, description: "Max rows" },
    },
    schemas: {},
  },
};

describe("chunkOpenApi", () => {
  const sample = JSON.stringify(SPEC);

  it("writes an info chunk followed by one chunk per operation", () => {
    const headings = chunkOpenApi(sample).map((c) => c.heading);
    expect(headings).toEqual(["API: Orders API 2.1", "GET /orders", "POST /orders", "DELETE /orders/{id}"]);
  });

  it("describes the API in the info chunk", () => {
    const info = chunkOpenApi(sample)[0]!;
    expect(info.text).toContain("Title: Orders API");
    expect(info.text).toContain("Version: 2.1");
    expect(info.text).toContain("Description: Manage orders");
    expect(info.text).toContain("Servers: https://api.example.com/v2");
  });

  it("describes a GET operation with summary, id, tags, parameters and responses", () => {
    const get = chunkOpenApi(sample).find((c) => c.heading === "GET /orders")!;
    expect(get.text).toContain("Summary: List orders");
    expect(get.text).toContain("Operation ID: listOrders");
    expect(get.text).toContain("Tags: orders");
    expect(get.text).toContain("- status (in query, optional): Filter by status");
    expect(get.text).toContain("Responses:");
    expect(get.text).toContain("- 200: OK (returns Order)");
  });

  it("resolves a $ref parameter", () => {
    const get = chunkOpenApi(sample).find((c) => c.heading === "GET /orders")!;
    expect(get.text).toContain("- limit (in query, optional): Max rows");
  });

  it("names request body content types and schema refs", () => {
    const post = chunkOpenApi(sample).find((c) => c.heading === "POST /orders")!;
    expect(post.text).toContain("Request body (application/json): NewOrder");
    expect(post.text).toContain("- 201: Created");
    expect(post.text).toContain("- 400: Invalid payload");
  });

  it("merges path-level parameters into each operation", () => {
    const del = chunkOpenApi(sample).find((c) => c.heading === "DELETE /orders/{id}")!;
    expect(del.text).toContain("- id (in path, required): Order id");
    expect(del.text).toContain("- 204: Deleted");
  });

  it("reads OpenAPI 2 host, basePath, consumes and body parameters", () => {
    const swagger = JSON.stringify({
      swagger: "2.0",
      info: { title: "Pets", version: "1.0" },
      host: "petstore.example.com",
      basePath: "/api",
      schemes: ["https"],
      consumes: ["application/json"],
      paths: {
        "/pets": {
          post: {
            summary: "Add pet",
            parameters: [{ name: "body", in: "body", required: true, schema: { $ref: "#/definitions/Pet" } }],
            responses: { "201": { description: "Created", schema: { $ref: "#/definitions/Pet" } } },
          },
        },
      },
    });
    const chunks = chunkOpenApi(swagger);
    expect(chunks[0]!.heading).toBe("API: Pets 1.0");
    expect(chunks[0]!.text).toContain("Servers: https://petstore.example.com/api");
    const post = chunks.find((c) => c.heading === "POST /pets")!;
    expect(post.text).toContain("Request body (application/json): Pet");
    expect(post.text).toContain("- 201: Created (returns Pet)");
    expect(post.text).not.toContain("- body (in body");
  });

  it("falls back to the markdown chunker for invalid JSON", () => {
    const text = "# Notes\nnot json at all";
    expect(chunkOpenApi(text)).toEqual(chunkMarkdown(text));
  });

  it("falls back to the markdown chunker for JSON that is not an object", () => {
    for (const text of ["[1,2]", "null", "\"x\"", "42"]) {
      expect(chunkOpenApi(text)).toEqual(chunkMarkdown(text));
    }
  });

  it("tolerates malformed sections without throwing", () => {
    const malformed = JSON.stringify({ info: "bad", paths: { "/a": null, "/b": { get: "nope" } } });
    expect(chunkOpenApi(malformed)).toEqual([{ heading: "API", text: "API" }]);
    const unresolved = JSON.stringify({
      openapi: "3.0.0",
      info: { title: "X", version: "1" },
      paths: {
        "/a": {
          get: {
            parameters: [{ $ref: "#/components/parameters/Missing" }],
            responses: { "200": { $ref: "#/components/responses/Nope" } },
          },
        },
      },
    });
    expect(chunkOpenApi(unresolved).map((c) => c.heading)).toEqual(["API: X 1", "GET /a"]);
  });

  it("truncates each chunk to maxChars and keeps the full heading", () => {
    const chunks = chunkOpenApi(sample, 60);
    for (const c of chunks) expect(c.text.length).toBeLessThanOrEqual(60);
    expect(chunks.map((c) => c.heading)).toContain("GET /orders");
  });
});
