/**
 * Round 23 — runs that stop halfway. Every mutation that starts background work (an answer, a
 * generation, an indexing run) also schedules a check at STUCK_AFTER_MS. The check reads that one
 * row and, if the run is still pending or running, records the matching error below, so nothing
 * stays "running" for ever after a deploy or crash kills the action. Convex stops an action after
 * 10 minutes, so a run that has not finished by then never will. Spec: viet/archive/SPEC-stuck-runs.md.
 */
export const STUCK_AFTER_MS = 15 * 60 * 1000;

/** Stored on a question whose answer stopped. */
export const STUCK_ANSWER = "The answer stopped before it finished. Ask again.";
/** Stored on a generation run (and through it a bulk-import item) that stopped. */
export const STUCK_GENERATION = "The run stopped before it finished. Start it again.";
/** Stored on an eval run (operator tool) whose action stopped, e.g. at the 10-minute limit. */
export const STUCK_EVAL = "The eval run stopped before it finished. Run it again, or with fewer cases.";
/** Stored as indexError on a document or spec whose indexing stopped. */
export const STUCK_INDEX = "Indexing stopped before it finished. Save again to retry.";
