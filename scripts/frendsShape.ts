/**
 * T076 — writes convex/lib/frendsReference.shape.json: the *structure* of genuine Frends bundles
 * (key names and JSON value types per level), never their values. Run with the real export(s):
 *
 *   FRENDS_REFERENCE_EXPORT=/path/a.json:/path/b.json bun scripts/frendsShape.ts
 *
 * Only Frends-defined parameter blocks are described (HTTP API trigger config, HttpResult,
 * Expression); task and subprocess parameter names belong to the integration and are left out.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { referenceShapeOf } from "../convex/lib/frendsShape";

const paths = (process.env.FRENDS_REFERENCE_EXPORT ?? "").split(":").filter((p) => p.trim() !== "");
if (paths.length === 0) {
  console.error("Set FRENDS_REFERENCE_EXPORT to one or more genuine bundle files (colon-separated).");
  process.exit(1);
}
const shape = referenceShapeOf(paths.map((path) => readFileSync(path, "utf8")));
writeFileSync(new URL("../convex/lib/frendsReference.shape.json", import.meta.url), `${JSON.stringify(shape, null, 2)}\n`);
console.log(`Wrote the shape of ${shape.processCount} processes.`);
