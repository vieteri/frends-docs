# IDEAS (parked scope)

- Email verification / password reset for sign-up (needs an email vendor, e.g. Resend). (2026-12-01)
- Multi-turn Q&A chat memory. (2026-12-01)
- Hybrid retrieval: add a cached doc catalog (title + summary) for Claude to pick docs when full-text recall is weak (JEV option D). (2026-12-01)
- **Knowledge graph, later phases** (2026-12-02, after phase 1 shipped; research `viet/research/knowledge-graph.md` §5): (2) graph-aware Ask — route "which processes use X / who calls Y" questions to `graphEdges` and cite a graph-facts source, no extra Claude call; (3) Claude enrichment — name the system behind each env group (`PlannerAPI` → "Planner"), with human confirmation; (4) visual node-link view (React Flow + dagre) of a process and its impact; OpenAPI spec join for exposed endpoints. Not started: no user ask yet.
- Bulk import: budget exhaustion fails the remaining items one by one instead of pausing the job. (T054 review, 2026-12-02; the killed-run half was fixed in round 23)
- Draft inventory names each subprocess by its first call-site label (the calling element's name), so a from-scratch draft can't tell a generic backend proxy subprocess from a specific call and still writes an http step. Show the subprocess's own name from LinkedSubProcess (T093 live check, 2026-12-03).
