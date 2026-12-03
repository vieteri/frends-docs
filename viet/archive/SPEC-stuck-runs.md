# SPEC — runs that stop halfway (round 23)

## Frame
- **User & job:** anyone who asks a question, generates a document, imports processes or saves a document. They expect each of these to finish or say it failed.
- **Problem (evidence, code reading 2026-12-03):**
  1. Two quick saves of a document schedule two indexing actions. If the older one finishes last, its chunks replace the newer ones and its "indexed" status wins. Search then answers from the old text with no sign of it. (Parked since the T004 review, 2026-12-01.)
  2. An action killed mid-run (a deploy, a crash, the 10-minute action limit) never writes its end state. The question, generation or index stays pending/running for ever, and a bulk import waits on that generation for ever. (Parked since the T054 review, 2026-12-02.)
- **Outcome:** the newest save is always what gets indexed, and every run reaches done or error.
- **Success signal:** tests for each scenario below; no row is left pending/running after STUCK_AFTER_MS.
- **Non-goals:** retrying stopped runs automatically, sweeping rows that were already stuck before this round (a prod data change), pausing an import when the budget runs out.

## Decisions
- Per-run token for indexing: `indexRun` (optional number) on documents and specs, bumped whenever a reindex is scheduled, and passed to the action. `replaceChunks` and `setIndexStatus` ignore a run whose token is no longer current. `updatedAt` can't serve, because rank-only saves change it without reindexing.
- Per-run watchdog, not a cron: the mutation that starts a run schedules an `expireIfStuck` mutation at `STUCK_AFTER_MS` (15 min, `convex/lib/watchdog.ts`). It reads one row. A cron would read status indexes every few minutes on a plan where database I/O is the scarce resource.
- A stopped generation goes through the same end path as a failure (`notifyImport`), so its import item records the error and the import moves on.
- An action that finishes after its watchdog fired still writes its result (done wins) and clears the stopped note. That can't happen within the 10-minute limit; this is only the safe order.
- Also covered: eval runs (an operator tool, but one that can hit the 10-minute limit). Not needed: space moves, which run as scheduled mutations that Convex retries until they commit; drafts and import jobs, which have no in-flight state of their own (an import job moves on through its items).
- The three notes are stored in English and translated in the UI (`useErrorMessage`, `common.stuck*`), like the budget message.

## Scenarios
- **S1** Given a document saved twice quickly, when the first indexing run finishes after the second, then the document's chunks and status are the second run's.
- **S2** Given an indexing run from before this round (no token), when it finishes, then it writes as before.
- **S3** Given a question whose answer action never finishes, when STUCK_AFTER_MS passes, then the question is `error` with STUCK_ANSWER. A finished question is left alone.
- **S4** Given a generation whose run never finishes, when STUCK_AFTER_MS passes, then it is `error` with STUCK_GENERATION. If it belongs to an import, its item is `error` and the next item starts.
- **S5** Given a document or spec whose current indexing run never finishes, when STUCK_AFTER_MS passes, then indexStatus is `error` with STUCK_INDEX. A later run (newer token) or a finished one is left alone.
