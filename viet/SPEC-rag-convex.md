# SPEC — RAG documentation on Convex + Claude

Size: **L** (new data layer replacing Supabase, auth swap, Gemini → Claude, RAG ingest + Q&A, UI rewires). Branch `feat/rag-convex` (squash-merged into local `main` as dcc23e2 on 2026-12-01; worktree removed).

## Frame

- **User & job:** integration developers documenting Frends processes. They need finished Finnish docs (per `docs/template.md`) generated from a Frends process export, and quick answers about existing integrations and APIs.
- **Problem:** generation uses Gemini with a fake "context" (an arbitrary `FrendsIntegration` row, `limit(1)`), so new docs are not grounded on relevant past docs; there is no way to ask questions across the archive; two vendors (Supabase, Gemini) to run.
- **Outcome:** (1) Q&A over archived docs + OpenAPI specs with cited sources; (2) doc generation grounded on retrieved similar docs; (3) one backend (Convex) and one AI vendor (Claude, paid from the user's monthly API credit).
- **Success signal:** a signed-in user asks a question and gets a cited answer; generation of a typical process costs ≤ $0.02; the Usage page shows month-to-date Claude spend, and the server refuses Claude calls once spend reaches the monthly cap (default $180), so the bill can't exceed the credit.
- **Non-goals:** Swagger editor UI enhancements from CLAUDE.md; multi-turn chat memory (single-question Q&A with history list only); OAuth providers; email verification (needs an email vendor) — parked in IDEAS.

## Answers

| # | Question | Answer | By | Date |
|---|---|---|---|---|
| Q1 | What does RAG cover? | Q&A **and** creating Frends documentation from source code (the Frends process export: `bpmn` + `elementParameters`). | user | 2026-12-01 |
| Q2 | Convex vs Supabase? | **Convex replaces Supabase entirely** (auth, data, API routes). | user | 2026-12-01 |
| Q2b | AI vendor? | **All Claude** — no Gemini, no non-Anthropic embeddings. | user | 2026-12-01 |
| Q3 | Retrieval? | Convex full-text search over chunks with Claude-written base-form keywords (see DECISIONS). | lead (JEV A) | 2026-12-01 |
| Q4 | Who can sign up? | Email+password; sign-up only for emails/domains in `AUTH_ALLOWED_EMAILS` (comma list; `@domain` entries allowed). Existing Supabase users re-register (password hashes not portable). | lead | 2026-12-01 |
| Q5 | Doc sharing? | Docs stay shared across signed-in users (as today); OpenAPI specs per user (as today). `swaggers` table dropped (no UI uses it). | lead | 2026-12-01 |
| Q6 | Debug/test pages? | Removed with Gemini: test-prompt, test-continuation, debug-generation, mcp. Usage dashboard becomes the Claude spend page. All `src/app/api/*` routes replaced by Convex functions. | lead | 2026-12-01 |
| Q7 | Billing assumption | The user's "200€/month credits" read as the Claude Max 20x API credit grant (US$200/month, expires monthly). **Unconfirmed by user**; app only needs a Console API key either way. | lead | 2026-12-01 |

## Fixed facts (researched 2026-12-01)

- Model `claude-haiku-5-5`: $0.10 in / $0.50 out per MTok for prompts ≤100K tokens, $0.50 / $2.50 above; cache read $0.01, cache write $0.125. Adaptive thinking on by default; effort default `medium`; **non-default `temperature`/`top_p`/`top_k` → 400**; no prefill; `stop_reason: "refusal"` must be handled (no server-side fallback on Haiku).
- Convex full-text search: whitespace/punctuation tokenizer, lowercase, **no stemming**, prefix match on last term only, ≤16 terms per query, ≤1024 results scanned, BM25 relevance. Spike: "tilauksia" misses a doc containing "tilaukset"; base-form keyword "tilaus" matches → Claude must normalize both sides.
- Convex limits: doc 1 MiB; query/mutation 1 s; action 30 min (10 min Node).
- `@anthropic-ai/sdk` 1.15 loads in the default Convex runtime (spike: fake key → 401).
- Convex Auth 2.1 is component-based (`@convex-dev/auth/ssr/nextjs`, peer `next ^16`).
- Local dev: `CONVEX_AGENT_MODE=anonymous npx convex dev --once` + `npx convex run …` work; the `convex dev` watcher fails (dashboard download 404).
- Supabase project "Frends" is **paused** — existing data can't be read until the user restores it.

## Acceptance scenarios

- **S1 Sign-up gate:** Given `AUTH_ALLOWED_EMAILS=@example.com`, when `a@example.com` signs up with a ≥8-char password, then they are signed in; when `x@other.com` signs up, then sign-up fails with a clear message.
- **S2 Auth required:** Given a signed-out visitor, when any Convex function except auth is called, then it throws "Not signed in"; pages show a sign-in link instead of data.
- **S3 Documents CRUD:** Given a signed-in user, when they save a doc named N (create or overwrite), list docs, open N, view raw, delete N, then each works as today and the list updates live.
- **S4 Indexing:** Given a doc is saved, when indexing runs, then the doc is split into heading-based chunks, each with Claude-written base-form keywords + summary in `searchText`, replacing earlier chunks of that doc; re-saving re-indexes; deleting removes its chunks.
- **S5 Q&A:** Given indexed docs, when a user asks a Finnish question using inflected words, then Claude rewrites it to ≤16 base-form keywords, top chunks are retrieved, and an answer streams in with citations naming the source doc/spec and heading; when nothing matches, the answer says so and makes no Claude answer call beyond the keyword step.
- **S6 Generation:** Given a Frends process export JSON, when the user generates, then similar past docs are retrieved as examples, Claude writes the doc following the existing prompt rules, text streams into the page, and the env-var post-processing (strip model's "Ympäristömuuttujat", append "2.4 Ympäristömuuttujat" table) matches today's output for the same model text.
- **S7 Evaluate:** Given a generated doc, when the user evaluates it, then Claude returns a structured score 0–100 with feedback and the page maps it to rank 1–10 as today.
- **S8 Specs:** Given a signed-in user, when they import, list, open, edit-save (fixes today's 405) and delete an OpenAPI spec, then only their own specs are visible and saved specs are indexed for Q&A (per-user).
- **S9 Budget cap:** Given month-to-date spend ≥ `CLAUDE_MONTHLY_BUDGET_USD` (default 180), when any Claude-backed action runs, then it fails before calling Claude with "Monthly Claude budget reached"; per-user rate limit 10 calls/minute.
- **S10 Usage page:** Given recorded calls, when a user opens Usage, then it shows month-to-date spend vs cap, call counts by kind, and recent calls.
- **S11 No Supabase/Gemini:** `grep -ri "supabase\|gemini\|generative-ai" src convex package.json` returns nothing (docs/archive excepted); `next build` passes.
- **S12 Data migration:** Given the Supabase project is restored and an export exists, when the import script runs, then docs and specs land in Convex and docs get indexed. (Blocked on user.)
