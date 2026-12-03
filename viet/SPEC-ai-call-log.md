# SPEC — AI call log (see every Claude input and output)

Size: M. Branch `feat/ai-call-log`.

## Frame
- **User & job:** the team running Frends Docs wants to see exactly what each Claude call received and returned — to check answers, debug prompts and understand cost.
- **Problem:** the Usage page shows tokens and cost per call, but not the prompt or the response.
- **Outcome:** every Claude call stores its full request and response; the caller can open any of their own calls from the Usage page.
- **Success signal:** a user opens one of their calls and reads its system prompt, messages (incl. which documents were sent) and the full output, and can download it as JSON.
- **Non-goals:** external observability tools; logs of calls made before this change; cross-user log viewing (no admin role exists).

## Decisions (lead, 2026-12-01; JEV A 0.8)
- Logs as JSON files in Convex File Storage (inputs can approach the 1 MiB row limit); the `usage` row keeps `logStorageId`, short previews, stop reason and duration.
- **Visibility:** full input/output only for the user who made the call (prompts can contain that user's private API specs). The team-wide recent-calls table shows metadata only. Background indexing calls belong to the doc's last editor / the spec's owner.
- **Retention:** `AI_LOG_RETENTION_DAYS` (default 90); a daily cron deletes older log files (usage metadata stays).
- Logging never breaks a Claude call: a storage failure is logged and the call continues.

## Scenarios
- **L1** Given a signed-in user makes any Claude-backed action, when it completes, then its usage row has a stored log with the exact request params (model, system, messages, output_config) and the full response (content, stop_reason, usage), plus previews and duration.
- **L2** Given a call by user A, when A requests its log, then A gets a download URL; when user B requests it, B gets null; signed out → "Not signed in".
- **L3** Given the team-wide summary, then rows of other users carry no previews or log access; own rows are marked `mine` and `hasLog`.
- **L4** Given logs older than the retention window, when the daily purge runs, then their files are deleted and `logStorageId` cleared; newer logs stay.
- **L5** Given the Usage page, when a user expands one of their calls, then Input (system, messages; documents shown by title, expandable) and Output (text, stop reason, tokens, cost, duration) render, with Copy and Download JSON; FI/EN.
- **L6** Given storage fails, when Claude answers, then the action still succeeds and usage is recorded without a log.
