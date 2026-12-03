import { describe, expect, it } from "vitest";
import { combineDirections, directionOf } from "./graphDirection";

type Use = { elementName: string; detail?: string };
const edge = (rel: string, ...uses: Use[]) => ({ rel, uses });
const http = (elementName: string, detail?: string): Use => (detail === undefined ? { elementName } : { elementName, detail });

describe("directionOf", () => {
  it("D1: reads from A, writes to B (token calls do not count), reads from C by SFTP", () => {
    const a = edge("CALLS_HTTP", http("Get plan", "GET #env.PlannerAPI.Url + \"plan\""));
    const b = edge(
      "CALLS_HTTP",
      http("Post invoices", "POST #env.D365.Url + \"invoices\""),
      http("POST Token", "POST #env.D365.TokenUrl"),
    );
    const c = edge("CALLS_SFTP", http("SFTP DownloadFiles", "#env.Files.host"));
    expect(directionOf(a)).toBe("reads");
    expect(directionOf(b)).toBe("writes");
    expect(directionOf(c)).toBe("reads");
  });

  it("reads for GET and HEAD, writes for POST, PUT, PATCH and DELETE", () => {
    for (const method of ["GET", "HEAD"]) expect(directionOf(edge("CALLS_HTTP", http("x", `${method} https://h/x`)))).toBe("reads");
    for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
      expect(directionOf(edge("CALLS_HTTP", http("x", `${method} https://h/x`)))).toBe("writes");
    }
  });

  it("is unknown when the method is a C# expression, OPTIONS or missing", () => {
    expect(directionOf(edge("CALLS_HTTP", http("x", "? #var.method")))).toBe("unknown");
    expect(directionOf(edge("CALLS_HTTP", http("x", "OPTIONS https://h/x")))).toBe("unknown");
    expect(directionOf(edge("CALLS_HTTP", http("x")))).toBe("unknown");
  });

  it("is both when the same target is read and written", () => {
    expect(directionOf(edge("CALLS_HTTP", http("Get", "GET https://h/a"), http("Post", "POST https://h/b")))).toBe("both");
    expect(
      directionOf(edge("CALLS_SFTP", http("SFTP DownloadFiles", "#env.F.host"), http("SFTP UploadFiles", "#env.F.host"))),
    ).toBe("both");
  });

  it("is unknown when only authentication calls are present", () => {
    expect(directionOf(edge("CALLS_HTTP", http("POST Token", "POST #env.X.TokenUrl")))).toBe("unknown");
    expect(directionOf(edge("CALLS_HTTP", http("Get access", "GET #env.X.OauthUrl"), http("Login", "POST #env.X.Url")))).toBe("unknown");
    expect(directionOf(edge("CALLS_SFTP", http("SFTP Login", "#env.X.host")))).toBe("unknown");
  });

  it("ignores an auth call by its detail even when the name is neutral", () => {
    const e = edge("CALLS_HTTP", http("Call 1", "POST #env.X.AuthUrl"), http("Call 2", "GET #env.X.Url"));
    expect(directionOf(e)).toBe("reads");
  });

  it("reads SFTP direction from the step name, in English and Finnish", () => {
    expect(directionOf(edge("CALLS_SFTP", http("SFTP UploadFiles")))).toBe("writes");
    expect(directionOf(edge("CALLS_SFTP", http("Lataa tiedostot")))).toBe("reads");
    expect(directionOf(edge("CALLS_SFTP", http("Lähetä tiedosto")))).toBe("writes");
    expect(directionOf(edge("CALLS_SFTP", http("Kirjoita tiedosto")))).toBe("writes");
    expect(directionOf(edge("CALLS_SFTP", http("Hae tiedostot")))).toBe("reads");
  });

  it("is unknown for an SFTP step whose name says nothing, or says both", () => {
    expect(directionOf(edge("CALLS_SFTP", http("SFTP Rename", "#env.F.host")))).toBe("unknown");
    expect(directionOf(edge("CALLS_SFTP", http("Upload to target")))).toBe("unknown");
  });

  it("ignores the HTTP method on an SFTP edge and the step name on an HTTP edge", () => {
    expect(directionOf(edge("CALLS_SFTP", http("Step", "GET #env.F.host")))).toBe("unknown");
    expect(directionOf(edge("CALLS_HTTP", http("SFTP DownloadFiles", "POST https://h/x")))).toBe("writes");
  });

  it("is unknown for other rels and for an edge without steps", () => {
    expect(directionOf(edge("USES_ENV_GROUP", http("Get", "GET https://h/x")))).toBe("unknown");
    expect(directionOf(edge("CALLS_SUBPROCESS", http("Download")))).toBe("unknown");
    expect(directionOf(edge("CALLS_HTTP"))).toBe("unknown");
  });
});

describe("combineDirections", () => {
  it("joins what is known and lets unknown add nothing", () => {
    expect(combineDirections("unknown", "unknown")).toBe("unknown");
    expect(combineDirections("unknown", "reads")).toBe("reads");
    expect(combineDirections("writes", "unknown")).toBe("writes");
    expect(combineDirections("reads", "reads")).toBe("reads");
    expect(combineDirections("reads", "writes")).toBe("both");
    expect(combineDirections("both", "reads")).toBe("both");
    expect(combineDirections("both", "unknown")).toBe("both");
  });
});
