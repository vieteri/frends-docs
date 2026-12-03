# Demo — APIs and their processes (round 9)

What the user can now do:
1. Open a spec on APIs and see, per endpoint, which Frends process serves it (matched by route, linked, imported, or documented from a draft), plus "N of M endpoints have a process".
2. Drop a Frends export (one or many processes) on "Import processes": documentation is generated and saved for each, and matching endpoints link up. Or import one process for one endpoint through Generate.
3. Generate a draft process for an endpoint with no process, document it, and download one or all drafts as a Frends export file.

Proof: live run on the dev deployment, 2026-12-02, with the user's own 4-process and 1-process Frends exports and a spec built from their embedded OpenAPI documents. Coverage went 0/6 → 4/6 (bulk import) → 5/6 (draft documented) → 6/6 (single import). Screenshots were taken but are not committed, because they show customer route names. They are in the session scratchpad only.
