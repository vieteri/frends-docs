#!/usr/bin/env bun
/**
 * Imports the old Supabase data into Convex.
 *
 * 1. Restore the Supabase project, then export each table as a JSON array, e.g. in the SQL editor:
 *      select json_agg(t) from "FrendsIntegration" t;   -- save as documents.json
 *      select json_agg(t) from openapi_specs t;         -- save as specs.json
 * 2. Specs need an owner: --owner <convexUserId> (npx convex data users), or --owner-email <email>
 *    to have them claimed automatically when that email signs up.
 * 3. bun scripts/import-supabase.ts --documents documents.json [--specs specs.json --owner <userId>] [--prod] [--dry-run]
 *
 * Uses `npx convex import --append` against the deployment in .env.local, then schedules indexing
 * (`indexing:reindexAll`) and the graph rebuild (`graph:rebuildAll`). Indexing calls Claude and counts toward the monthly budget.
 */
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { toConvexDocuments, toConvexSpecs, toJsonl } from "./supabaseImport.lib";

const args = process.argv.slice(2);
const flag = (name: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const dryRun = args.includes("--dry-run");
const prod = args.includes("--prod") ? ["--prod"] : [];
const docsPath = flag("documents");
const specsPath = flag("specs");
const ownerEmail = flag("owner-email");
const owner = flag("owner") ?? (ownerEmail ? `pending:${ownerEmail.trim().toLowerCase()}` : undefined);

if (!docsPath && !specsPath) {
  console.error("Usage: bun scripts/import-supabase.ts --documents documents.json [--specs specs.json --owner <convexUserId>] [--prod] [--dry-run]");
  process.exit(1);
}
if (specsPath && !owner) {
  console.error("--specs needs --owner <convexUserId> or --owner-email <email> (claimed automatically when that email signs up)");
  process.exit(1);
}

const readArray = (path: string): unknown[] => {
  const parsed = JSON.parse(readFileSync(path, "utf8"));
  // Accept a plain array, or the SQL editor's result row: [{ "json_agg": [...] }].
  const arr = Array.isArray(parsed?.[0]?.json_agg) ? parsed[0].json_agg : Array.isArray(parsed) ? parsed : null;
  if (!arr) throw new Error(`${path}: expected a JSON array (or the json_agg result row)`);
  return arr;
};

const dir = mkdtempSync(join(tmpdir(), "convex-import-"));
const run = (cmd: string[]) => {
  console.log("$", cmd.join(" "));
  if (dryRun) return;
  const r = spawnSync(cmd[0]!, cmd.slice(1), { stdio: "inherit" });
  if (r.status !== 0) throw new Error(`${cmd.join(" ")} failed`);
};

if (docsPath) {
  const docs = toConvexDocuments(readArray(docsPath) as never);
  const file = join(dir, "documents.jsonl");
  writeFileSync(file, toJsonl(docs));
  console.log(`documents: ${docs.length} rows → ${file}`);
  run(["npx", "convex", "import", ...prod, "--table", "documents", "--append", "-y", file]);
}
if (specsPath && owner) {
  const specs = toConvexSpecs(readArray(specsPath) as never, owner);
  const file = join(dir, "specs.jsonl");
  writeFileSync(file, toJsonl(specs));
  console.log(`specs: ${specs.length} rows → ${file}`);
  run(["npx", "convex", "import", ...prod, "--table", "specs", "--append", "-y", file]);
}
run(["npx", "convex", "run", ...prod, "indexing:reindexAll", "{}"]);
if (docsPath) {
  // `convex import` skips the mutations, so rebuild what they would have written: the dependency graph,
  // and the document summaries when the deployment already reads them (otherwise the backfill would switch them on).
  run(["npx", "convex", "run", ...prod, "graph:rebuildAll", "{}"]);
  if (!dryRun) {
    const status = spawnSync("npx", ["convex", "run", ...prod, "documentSummaries:status", "{}"], { encoding: "utf8" });
    if (status.status === 0 && /"ready":\s*true/.test(status.stdout)) {
      run(["npx", "convex", "run", ...prod, "documentSummaries:backfill", "{}"]);
    }
  }
}
console.log(dryRun ? "Dry run: nothing imported." : "Imported; indexing and graph rebuild scheduled.");
