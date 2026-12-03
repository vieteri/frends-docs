# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

- **Integration developers and consultants** who build Frends integration processes and must deliver Finnish technical documentation for them. They paste a Frends process export, get a generated document, review and edit it, evaluate it and save it to the shared archive. Later, while maintaining integrations, they look things up in the archive and in their OpenAPI specs.
- **Customer-side stakeholders** who don't build integrations but read the documentation and ask questions about how integrations behave (what system receives orders, what happens on errors).

## Product Purpose

Frends Docs turns Frends process exports into finished Finnish integration documentation and makes the whole documentation archive answerable. Success: a developer goes from process export to a reviewed, saved document in minutes, and anyone signed in can get a cited answer about an integration without reading every document.

## Positioning

Documentation and Q&A grounded in the team's own integration archive: generation is modelled on the most similar existing documents, and every answer cites the exact documents and API specs it used. Built around the Frends process export format and the Finnish documentation template the team already uses.

## Operating Context

- Input: Frends process export JSON (BPMN + `elementParameters`), OpenAPI/Swagger specs (JSON/YAML).
- Output: Finnish markdown documents following `docs/template.md` (sections 1–2.4, incl. "2.4 Ympäristömuuttujat").
- Daily use on desktop at work; reading/asking also on laptop and phone.
- Shared archive: documents are visible to all signed-in users; OpenAPI specs are per user.
- Sign-up limited to an allowlist of emails/domains.

## Capabilities and Constraints

- Pages: Generate, Documents (list, detail, raw, edit), Ask (Q&A with citations), APIs (OpenAPI import/edit), Evaluate, Usage (monthly Claude spend vs cap), Sign in / Sign up.
- Stack: Next.js 16 App Router (client components), Tailwind CSS 3, Convex backend, Claude Haiku 5.5. Light and dark themes exist and must stay.
- UI language: **English and Finnish, switchable by the user** (decided 2026-12-01). Generated documents are Finnish; Ask answers follow the question's language.
- AI features stop when the monthly budget cap is reached; the UI must show that state clearly.
- Streaming states: generation and answers stream in live.

## Brand Commitments

- Name: **Frends Docs** (keep). Logo, colors, typography and visual identity are open (user chose a bold new identity, 2026-12-01).
- Domain: rag.viet.fi.

## Evidence on Hand

- Real content: 18 archived Finnish integration documents and 2 OpenAPI specs in production.
- No testimonials, customer logos, metrics or marketing claims exist; don't fabricate any.

## Product Principles

1. Trust through sources: every AI output shows where it came from (examples used, citations).
2. Archive first: the shared archive is the product's memory; generation and answers build on it.
3. Fast path for builders, clear path for readers: developers get dense, efficient tools; customer stakeholders get readable documents and plain-language answers.
4. Costs are visible, never surprising.

## Accessibility & Inclusion

Bilingual UI (FI/EN). Readable long Finnish text (compound words, long headings) at all widths. No specific WCAG level confirmed; aim for WCAG 2.2 AA contrast and keyboard use.
