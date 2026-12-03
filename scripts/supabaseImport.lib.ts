/** Pure transforms from Supabase export rows to Convex table rows (see scripts/import-supabase.ts). */

export type SupabaseDocRow = {
  name: string;
  description?: string | null;
  bpmn?: string | null;
  document?: string | null;
  rank?: number | null;
  created_at?: string | null;
  updated_at?: string | null;
  modified?: string | null;
};

export type SupabaseSpecRow = {
  spec_name: string;
  spec_version?: string | null;
  full_spec: unknown;
  created_at?: string | null;
  updated_at?: string | null;
};

const ts = (...values: Array<string | null | undefined>): number => {
  for (const v of values) {
    const t = v ? Date.parse(v) : NaN;
    if (Number.isFinite(t)) return t;
  }
  return Date.now();
};

const clampRank = (rank: number | null | undefined): number =>
  typeof rank === "number" && Number.isFinite(rank) ? Math.min(10, Math.max(1, Math.round(rank))) : 5;

/** Documents: duplicates by trimmed name keep the most recently updated row. */
export function toConvexDocuments(rows: SupabaseDocRow[]) {
  const byName = new Map<string, ReturnType<typeof convertDoc>>();
  for (const row of rows) {
    const doc = convertDoc(row);
    if (!doc.name) continue;
    const prev = byName.get(doc.name);
    if (!prev || prev.updatedAt <= doc.updatedAt) byName.set(doc.name, doc);
  }
  return [...byName.values()];
}

function convertDoc(row: SupabaseDocRow) {
  return {
    name: (row.name ?? "").trim(),
    description: row.description ?? "",
    bpmn: typeof row.bpmn === "string" ? row.bpmn : row.bpmn == null ? "" : JSON.stringify(row.bpmn),
    document: row.document ?? "",
    rank: clampRank(row.rank),
    updatedAt: ts(row.updated_at, row.modified, row.created_at),
    updatedBy: "import",
    indexStatus: "pending" as const,
  };
}

/** Specs are per user in Convex; all imported specs go to `ownerId` (a Convex users _id). */
export function toConvexSpecs(rows: SupabaseSpecRow[], ownerId: string) {
  return rows
    .filter((r) => (r.spec_name ?? "").trim())
    .map((r) => ({
      userId: ownerId,
      specName: r.spec_name.trim(),
      ...(r.spec_version ? { specVersion: r.spec_version } : {}),
      fullSpec: typeof r.full_spec === "string" ? r.full_spec : JSON.stringify(r.full_spec),
      updatedAt: ts(r.updated_at, r.created_at),
      indexStatus: "pending" as const,
    }));
}

export const toJsonl = (rows: unknown[]): string => rows.map((r) => JSON.stringify(r)).join("\n") + "\n";
