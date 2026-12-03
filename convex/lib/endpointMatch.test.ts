import { describe, expect, it } from "vitest";
import {
  matchingProcesses,
  specServerBasePath,
  normaliseRoute,
  parseExposedRoute,
  routeServesEndpoint,
  specBasePaths,
  specEndpoints,
} from "./endpointMatch";

describe("normaliseRoute", () => {
  it("lowercases, adds one leading slash, drops trailing slash, query and duplicate slashes", () => {
    expect(normaliseRoute("api/Sample/v1/Items/")).toBe("/api/sample/v1/items");
    expect(normaliseRoute("//api//x?y=1")).toBe("/api/x");
    expect(normaliseRoute("")).toBe("/");
  });
  it("ignores parameter names and keeps catch-alls", () => {
    expect(normaliseRoute("/items/{itemId}/parts/{ID}")).toBe("/items/{}/parts/{}");
    expect(normaliseRoute("proxy/v1/x/{*path}")).toBe("/proxy/v1/x/{*}");
    expect(normaliseRoute("/files/{name}.{ext}")).toBe("/files/{}.{}");
  });
});

describe("specBasePaths", () => {
  it("takes the path part of absolute and relative server URLs", () => {
    expect(
      specBasePaths({ servers: [{ url: "https://test.example.com/api/v1/sample/" }, { url: "https://example.com/api/v1/sample" }, { url: "/other" }] }),
    ).toEqual(["/api/v1/sample", "/other"]);
  });
  it("treats a host-only URL as the root and keeps server variables as parameters", () => {
    expect(specBasePaths({ servers: [{ url: "https://example.com" }] })).toEqual([""]);
    expect(specBasePaths({ servers: [{ url: "{scheme}://example.com/{version}/api" }] })).toEqual(["/{}/api"]);
  });
  it("falls back to Swagger 2 basePath, then to the root", () => {
    expect(specBasePaths({ swagger: "2.0", basePath: "/api/v2" })).toEqual(["/api/v2"]);
    expect(specBasePaths({ openapi: "3.0.1" })).toEqual([""]);
    expect(specBasePaths(null)).toEqual([""]);
  });
});

describe("specEndpoints", () => {
  it("lists operations in path order then method order, with summary and operationId", () => {
    const spec = {
      paths: {
        "/items": { post: { summary: " Create " }, get: { operationId: "listItems" }, parameters: [] },
        "/items/{id}": { delete: {}, trace: {} },
        "/bad": "nope",
      },
    };
    expect(specEndpoints(spec)).toEqual([
      { method: "GET", path: "/items", operationId: "listItems" },
      { method: "POST", path: "/items", summary: "Create" },
      { method: "DELETE", path: "/items/{id}" },
    ]);
  });
  it("returns nothing for a non-spec", () => {
    expect(specEndpoints("x")).toEqual([]);
    expect(specEndpoints({ paths: [] })).toEqual([]);
  });
});

describe("parseExposedRoute", () => {
  it("reads labels and keys", () => {
    expect(parseExposedRoute("POST /api/x")).toEqual({ method: "POST", route: "/api/x" });
    expect(parseExposedRoute("ep:any /proxy/{*path}")).toEqual({ method: "ANY", route: "/proxy/{*path}" });
  });
  it("rejects anything else", () => {
    expect(parseExposedRoute("trigger:http")).toBeNull();
    expect(parseExposedRoute("FETCH /x")).toBeNull();
    expect(parseExposedRoute("GET api/x")).toBeNull();
  });
});

describe("routeServesEndpoint", () => {
  const bases = ["/api/v1/sample"];
  it("matches base + path, ignoring case and parameter names", () => {
    expect(routeServesEndpoint({ method: "GET", route: "/API/v1/sample/items/{itemId}" }, { method: "GET", path: "/items/{id}" }, bases)).toBe(true);
  });
  it("needs the same method unless the route is ANY", () => {
    expect(routeServesEndpoint({ method: "POST", route: "/api/v1/sample/items" }, { method: "GET", path: "/items" }, bases)).toBe(false);
    expect(routeServesEndpoint({ method: "ANY", route: "/api/v1/sample/items" }, { method: "PATCH", path: "/items" }, bases)).toBe(true);
  });
  it("does not match a different path or a missing base", () => {
    expect(routeServesEndpoint({ method: "GET", route: "/api/v1/sample/items/x" }, { method: "GET", path: "/items" }, bases)).toBe(false);
    expect(routeServesEndpoint({ method: "GET", route: "/items" }, { method: "GET", path: "/items" }, bases)).toBe(false);
    expect(routeServesEndpoint({ method: "GET", route: "/items" }, { method: "GET", path: "/items" }, [""])).toBe(true);
  });
  it("tries every base path", () => {
    expect(routeServesEndpoint({ method: "GET", route: "/b/items" }, { method: "GET", path: "/items" }, ["/a", "/b"])).toBe(true);
  });
  it("matches catch-all routes by prefix only", () => {
    const proxy = { method: "ANY", route: "/proxy/v1/x/{*path}" };
    expect(routeServesEndpoint(proxy, { method: "GET", path: "/x/a/b" }, ["/proxy/v1"])).toBe(true);
    expect(routeServesEndpoint(proxy, { method: "GET", path: "/x" }, ["/proxy/v1"])).toBe(true);
    expect(routeServesEndpoint(proxy, { method: "GET", path: "/xy" }, ["/proxy/v1"])).toBe(false);
    expect(routeServesEndpoint({ method: "ANY", route: "/{*all}" }, { method: "GET", path: "/anything" }, [""])).toBe(true);
  });
});

describe("matchingProcesses", () => {
  it("returns unique sorted names of every match (twins included)", () => {
    const route = { method: "GET", route: "/api/items" };
    const processes = [
      { documentName: "b twin", routes: [route] },
      { documentName: "a original", routes: [{ method: "POST", route: "/api/items" }, route] },
      { documentName: "a original", routes: [route] },
      { documentName: "other", routes: [{ method: "GET", route: "/api/other" }] },
    ];
    expect(matchingProcesses(processes, { method: "GET", path: "/items" }, ["/api"])).toEqual(["a original", "b twin"]);
    expect(matchingProcesses(processes, { method: "DELETE", path: "/items" }, ["/api"])).toEqual([]);
  });
});

describe("specServerBasePath", () => {
  it("keeps the case and parameter names of the first server's path", () => {
    expect(specServerBasePath({ servers: [{ url: "https://example.com/API/{version}/Sample/" }, { url: "/x" }] })).toBe("/API/{version}/Sample");
    expect(specServerBasePath({ basePath: "/v2//Items" })).toBe("/v2/Items");
    expect(specServerBasePath({ servers: [{ url: "https://example.com" }] })).toBe("");
    expect(specServerBasePath(null)).toBe("");
  });
});
