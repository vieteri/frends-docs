# SPEC — spaces polish (round 19, M)

## Product frame
- User & job: a Frends consultant who works in the Finnish UI and keeps each client in its own space (spaces went live on prod 2026-12-03).
- Problem: refusals from the spaces server code ("A space named … already exists", "… isn't empty", move reasons) show in English inside the Finnish UI. A raw-view link or a Generate edit link to a document in another space says "not found" instead of offering to open that space. Claude spend can't be split by client. Evidence: round 17 review notes (viet/IDEAS.md, 2026-12-03); `usage.spaceId` exists but is never written.
- Outcome: spaces read in Finnish end to end, every link to a document leads to it, and the usage page shows cost per client space.
- Success signal: no English refusal text in the Finnish spaces flows; usage rows made after release carry their space.
- Non-goals: translating server errors outside spaces (budget and sign-in are already translated); per-space budgets or limits; backfilling the space onto old usage rows.

## Answers
- Error translation: the server throws `ConvexError({code, message, params?})` (`convex/lib/userError.ts`). The client maps known codes through the `serverErrors` i18n namespace and shows `message` for unknown codes. Plain-string errors work as before. (JEV route_task picked this over a client regex table and over result objects.)
- Usage attribution: `CallClaudeOptions.spaceId: Id<"spaces"> | null` is required, so the typecheck forces every call site to pass the space it works in. `usage.record` stores it when it isn't null. Not derived from the user's current space, because a run can finish after the user switches.
- Old usage rows stay untagged and show as "Before spaces".

## Contracts
- `userError(code, message, params?)` → `ConvexError<{ code: string; message: string; params?: Record<string, string | number> }>`
- `MoveResult.blocked[i]`: `{ name, reason, code?, params? }`
- `usage.summary` adds `bySpace: Array<{ spaceId: Id<"spaces"> | null; name: string | null; calls: number; costUsd: number }>` (month to date, cost descending, the untagged bucket last with `spaceId: null, name: null`)
- `<DocumentElsewhere name onBack? />`: a client component that owns the whereIsDocument lookup and the "Open in <space>" action, used by the document page, the raw page and Generate's `?id=`

## Acceptance scenarios
- S1: Given the Finnish UI, when I create a space whose name is taken, then the refusal is in Finnish and names the space.
- S2: Given the Finnish UI, when I delete a space that still holds documents (or APIs, chats, drafts…), then the refusal is in Finnish and says what to move first.
- S3: Given the Finnish UI, when a move blocks a document because the target has the same name, then the blocked reason is in Finnish.
- S4: Given an error with an unknown code or a plain string, then the user sees the server's message, as before.
- S5: Given a document in space B while A is current, when I open `/documents/<name>/raw`, then I'm offered "Open in B", and choosing it shows the raw view.
- S6: Given the same, when I open `/generate-document?id=<name>`, then I'm offered "Open in B", and choosing it loads the document into the editor.
- S7: Given any Claude call (all usage kinds) made in space B, then its usage row has `spaceId` B.
- S8: Given usage in two spaces plus older untagged calls this month, when I open the usage page, then a "By space" table lists each space's calls and cost, plus a "Before spaces" row. With a single bucket, the table is hidden.

## Delivery
- Flag: none (additive; refusals fall back to today's text).
- Rollback: revert the squash commit and redeploy Convex.
- Slices: 1) contract + errors (lead) with the three parallel tasks; 2) integration, live check on dev, deploy.
