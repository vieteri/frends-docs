# AGENTS.md — Frends Docs

Repo facts for coding agents and contributors. The README covers the product and the architecture.

## Commands

```sh
bun install
bun run convex:push      # push convex/ to the deployment in .env.local (or create a local one)
bun run dev              # Next.js on :3000
bun run test             # vitest + convex-test (Claude is faked; no network, no keys)
bun run typecheck        # app + convex
bun run lint
bun run build
bun run demo:seed        # load the fictional demo archive (demo/) into the current deployment
```

- Run vitest with at most 2 workers on a shared machine: `npx vitest run --maxWorkers=2`.
- `npx convex deploy` ships `convex/` to production. Vercel builds the Next.js app from `main`.

## Layout

- `convex/`: the backend. It holds queries, mutations, actions, the schema (`schema.ts`), crons and auth. Tests sit next to the modules (`*.test.ts`, convex-test).
- `convex/lib/`: pure logic, no Convex context. This covers the Claude wrapper (`claude.ts`), prompts, the Frends export parser/builder, graph extraction, retrieval scoring and eval scoring.
- `src/app/`: Next.js App Router pages, all client components that talk to Convex through `convex/react`.
- `src/components/`: shared UI. `src/components/ui` is the design system (see `DESIGN.md`).
- `src/i18n/messages/`: Finnish and English strings per namespace. Server errors are codes translated in `serverErrors.ts`.
- `scripts/`: the import (`import-supabase.ts`, also used for the demo data) and icon generation.
- `demo/`: the fictional archive for local demos and screenshots.
- `viet/`: specs, task lists, decisions and retros of each development round. Finished rounds are in `viet/archive/`.

## Rules that the code relies on

- **Every Claude call goes through `callClaude` in `convex/lib/claude.ts`.** It enforces the monthly budget, records usage per space, and streams text through a buffer (`STREAM_FLUSH_MS`). It requires a `spaceId`.
- **Spaces:** every row belongs to a space, and readers filter on the current space (`convex/lib/space.ts`). A new table that holds user data needs `spaceId`, an index starting with it, and a case in the space leak test (`convex/spaces.leak.test.ts`).
- **Documents writes** also sync `documentSummaries` in the same mutation (`syncDocumentSummary`). Readers that only need names and status read the summaries.
- **User-facing errors** are `userError(code, message, params)` (`convex/lib/userError.ts`). Add the code to `serverErrors.ts` in both languages, or the parity test fails.
- **UI text** goes through `useT(namespace)`, with both `fi` and `en` filled.
- **No real customer data** in the repo: fixtures, tests and demo data are invented (integration ids in the INT1xx and INT9xx ranges, `*.example.com` hosts).
- **Secrets** live only in Convex environment variables (`ANTHROPIC_API_KEY`, `AUTH_ALLOWED_EMAILS`, `CLAUDE_MONTHLY_BUDGET_USD`). `.env.production` holds only the public Convex URL.
