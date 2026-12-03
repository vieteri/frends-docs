# SPEC — cut database I/O (round 20, M)

## Product frame
- User & job: the team running the app on Convex's Free plan.
- Problem: the team went over the Free plan's monthly database I/O on 2026-12-03, while holding only ~1 MB of prod data. Evidence: Convex CLI warning "above the Free plan limits"; read-only audit (2026-12-03) traced the I/O to heavy rows re-read by subscriptions and 400 ms streaming flushes.
- Outcome: the same work reads and writes far fewer bytes, so the Free plan lasts the month.
- Success signal: Convex dashboard database I/O per day drops after deploy (user reads the dashboard); in code, the hot paths below no longer read heavy fields.
- Non-goals: moving off Convex; changing what any page shows.

## Answers
- Plan shape (JEV route_task): slice 1 is code-only plus additive schema (indexes, a new optional table) and ships directly; slice 2 adds a slim `documentSummaries` table whose prod backfill needs the user's yes.
- Streaming flush: 400 ms → 1500 ms. Bulk-import generations don't stream (no one watches them).
- Draft exports (`exportsForSpec`, `exportsStandalone`) are fetched once per drafts change, not subscribed.
- Graph edges are rewritten only when the extracted set differs. A save whose name/description/document/bpmn are unchanged and whose index is `indexed` doesn't re-index.
- Ask's older single questions are found through an index on `chatId`, not a filter over every question.
- New import items keep their process JSON in `importPayloads`; progress views no longer read it. Old items fall back to their own `processJson`.

## Acceptance scenarios
- S1: Given a generation streams, then its text is written at most every 1.5 s; a bulk-import generation writes no partial text.
- S2: Given drafts on an API, when an unrelated document or import item changes, then the draft exports are not re-read.
- S3: Given a document saved again unchanged, then its chunks and graph edges are not rewritten.
- S4: Given an Ask chat streams, then the conversation list doesn't scan every question the user has.
- S5: Given a bulk import runs, then its progress view reads no process JSON.
- S6 (slice 2): Given the documents list, Ask context and Connections, then none of them reads `bpmn`/`document`.
- S7: Everything users see is unchanged (full suite + live check).

## Delivery
- Rollback: revert the squash commit; the new table and index are additive.
- Slices: 1) T128–T132; 2) T133–T135.
