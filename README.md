# Frends Docs

[![CI](https://github.com/vieteri/frends-docs/actions/workflows/ci.yml/badge.svg)](https://github.com/vieteri/frends-docs/actions/workflows/ci.yml)

**Integration teams that build on [Frends](https://frends.com) spend hours writing the same technical documentation for every process, and then can't find anything in it.** Frends Docs:
- turns a process export into a finished document;
- keeps the whole archive answerable in Finnish or English, with every answer citing its sources;
- reads the processes themselves to map how integrations depend on each other.

Live at [rag.viet.fi](https://rag.viet.fi) (sign-up is invite-only; the screenshots below use the [fictional demo archive](demo/)). An independent project, not affiliated with or endorsed by Frends.

![Ask: an exact answer from the dependency graph, with every source cited](docs/screenshots/ask.png)

<sub>Ask answers "which integrations use ErpApi?" from the dependency graph and cites it next to the matching document sections. The archive is in Finnish; the question can be in either language.</sub>

## What it does

| | |
|---|---|
| **Ask** | A chat over the archive. Answers stream in and cite the exact document sections, API specs and dependency facts they come from. |
| **Generate** | Paste a Frends process export and get a Finnish or English document, modelled on the most similar documents already in the archive. |
| **Connections** | A dependency graph read straight from the process exports: triggers, subprocesses, environment groups, external hosts, and which way data flows. |
| **APIs** | OpenAPI specs with the process behind each endpoint. Missing processes can be drafted as importable Frends exports. |
| **Evaluate** | Scores a document on accuracy, completeness, clarity, technical value and language. |
| **Spaces & Usage** | One space per client. Claude spend is shown per month, per kind of call and per client, with a hard monthly cap. |

<table>
  <tr>
    <td><img src="docs/screenshots/connections.png" alt="Connections map of an integration"></td>
    <td><img src="docs/screenshots/generate.png" alt="Generating a document from a process export"></td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/documents.png" alt="The document archive"></td>
    <td><img src="docs/screenshots/usage.png" alt="Claude usage and budget"></td>
  </tr>
</table>

## Engineering highlights

- **RAG without embeddings, built for Finnish.** Claude writes base-form keywords for every chunk and every question, so BM25 full-text search matches *tilausten* to *tilaus*. There is no vector store and no second provider.
- **Chosen by measurement.** A 62-question eval harness runs the same `answer()` function users get. It compared three answer strategies (pipeline, pipeline with graph facts, a tool-using agent). The winner raised the mean score from 0.88 to 0.92–0.94 and fixed "which integrations use X" questions (pass rate 0.5 → 1.0).
- **A knowledge graph with no model call.** Dependencies are parsed deterministically from Frends' BPMN and element parameters. They drive the Connections map, exact answers to relational questions, and the choice of examples for Generate.
- **Cost and safety built in.** One wrapper does three things for every Claude call:
  - enforces a monthly budget;
  - logs tokens and cost per user and per client space;
  - buffers streamed text so the database isn't written on every token.
- **Client isolation that's tested.** A leak test calls all 25 public read functions across two spaces and fails on any crossover.
- **Real-time by default.** Convex queries are reactive, so generations, imports and answers show progress live without polling. Database I/O was profiled and cut: buffered streams, no-op saves that write nothing, and summary rows for lists.
- **About 1,430 tests** run the real backend functions in memory with Claude faked. CI runs typecheck, lint, tests and a production build.

Read more in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Stack

Next.js 16 (App Router) · React 19 · TypeScript · Tailwind CSS · Convex (database, functions, scheduling, full-text search, auth) · Claude Haiku 5.5 via `@anthropic-ai/sdk` · React Flow + dagre · bpmn-js · Vitest + convex-test · Vercel.

## Run it locally with the demo archive

Everything runs on your machine: a local Convex backend and the fictional [Tuuli Retail archive](demo/).

```sh
bun install
CONVEX_AGENT_MODE=anonymous npx convex dev            # terminal 1: local backend; keep it running
ANTHROPIC_API_KEY=sk-ant-... bun run demo:setup      # terminal 2: auth keys, allowlist demo@example.com, Claude key
bun run demo:seed                                     # imports 8 integrations; indexing costs a few cents
bun run dev                                           # http://localhost:3000, sign up as demo@example.com
```

## Checks

```sh
bun run test        # Vitest + convex-test, Claude faked, no keys needed
bun run typecheck   # app + Convex
bun run lint
bun run build
```

## Configuration

| Where | Variable | Meaning |
|---|---|---|
| Convex | `ANTHROPIC_API_KEY` | Anthropic API key |
| Convex | `AUTH_ALLOWED_EMAILS` | Who may sign up: comma list of emails and `@domain` entries. Empty means nobody. |
| Convex | `CLAUDE_MONTHLY_BUDGET_USD` | Monthly Claude spend cap (default 180). Calls are refused once it is reached; it resets on the 1st (UTC). |
| Convex | `ASK_MODE` | Optional: `pipeline`, `pipelinePlus` (default) or `agent` |
| `.env.local` | `NEXT_PUBLIC_CONVEX_URL`, `CONVEX_DEPLOYMENT` | Which deployment the app talks to (written by the Convex CLI) |

Production runs on Vercel (Next.js) and Convex Cloud: `npx convex deploy` for the backend, while Vercel builds `main`.

## Repository map

```
convex/          backend: schema, queries, mutations, actions, tests
convex/lib/      pure logic: Claude wrapper, prompts, Frends export parser/builder/validator, graph, scoring
src/app/         pages (Ask, Documents, Generate, APIs, Connections, Evaluate, Usage, Spaces)
src/components/  UI, including the design system in components/ui (see DESIGN.md)
src/i18n/        Finnish and English strings
demo/            fictional archive for local runs and screenshots
docs/            architecture, document template
viet/            specs, plans, decisions and retros of each development round
```

## License

No license is granted: all rights reserved. The code is published for reading and review.
