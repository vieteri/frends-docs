/**
 * T048 — Data direction of an outbound call: does the integration read from the target system,
 * write to it, or both? Pure; derived from the edge's `uses` (element names and the
 * "<METHOD> <url>" detail the extractor writes), so no Claude call and no new stored data.
 */

export type Direction = "reads" | "writes" | "both" | "unknown";

/** Authentication is not data flow: a token request is a POST that moves no business data. */
const AUTH = /token|auth|login|oauth/i;
const SFTP_READ = /download|lataa|hae|get|read|lue/i;
const SFTP_WRITE = /upload|lähet|send|put|write|kirjoit/i;

type Side = "reads" | "writes" | null;

/** The HTTP method is the first word of the detail ("GET https://…", "? #var.url"). */
function httpSide(detail: string | undefined): Side {
  const method = (detail ?? "").trim().split(/\s+/, 1)[0]?.toUpperCase() ?? "";
  if (method === "GET" || method === "HEAD") return "reads";
  if (method === "POST" || method === "PUT" || method === "PATCH" || method === "DELETE") return "writes";
  return null; // "?" (a C# expression), OPTIONS, or no method at all
}

/** SFTP steps say it in their name ("SFTP DownloadFiles"). A name that says both says nothing. */
function sftpSide(elementName: string): Side {
  const reads = SFTP_READ.test(elementName);
  const writes = SFTP_WRITE.test(elementName);
  if (reads === writes) return null;
  return reads ? "reads" : "writes";
}

/** Joins two directions seen for the same target; "unknown" adds nothing. */
export function combineDirections(a: Direction, b: Direction): Direction {
  if (a === "unknown") return b;
  if (b === "unknown") return a;
  return a === b ? a : "both";
}

export function directionOf(edge: {
  rel: string;
  uses: Array<{ elementName: string; detail?: string | undefined }>;
}): Direction {
  if (edge.rel !== "CALLS_HTTP" && edge.rel !== "CALLS_SFTP") return "unknown";
  let direction: Direction = "unknown";
  for (const use of edge.uses) {
    if (AUTH.test(use.elementName) || AUTH.test(use.detail ?? "")) continue;
    const side = edge.rel === "CALLS_HTTP" ? httpSide(use.detail) : sftpSide(use.elementName);
    if (side) direction = combineDirections(direction, side);
  }
  return direction;
}
