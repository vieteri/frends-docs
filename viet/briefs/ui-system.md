# UI system guide — Process Notation (read before touching any page)

The app is drawn in **BPMN**, the notation Frends users build processes in. Reference implementation: `src/app/ask/page.tsx` — copy its structure and idioms.

## Building blocks (import from `@/components/ui`)
- `Page` (width frame: default/`narrow`/`wide`) + `PageHeader` (title, description, actions, meta). Exactly one per page; the title is the only `h1`.
- `TaskBox` — the one container (1.5px stroke, radius 12). Props: `title`, `icon`, `actions`, `active` (thick flow-blue stroke for the running/selected task), `tone="quiet"` (hairline stroke), `padded`, `as`. **Never nest TaskBoxes**; inside, separate with `border-t border-hairline` dividers.
- `Button` / `ButtonLink` / `buttonClass(variant,size)` — variants `primary` (flow blue: the ONE action that moves the process forward per view), `secondary`, `ghost`, `danger`; sizes `sm`/`md`; `loading`, `icon`.
- `StatusGateway status="pending|running|indexed|done|error" label? hideLabel?` — every status in the app. No coloured pills/badges.
- `FlowSteps steps=[{id,label,state:"todo|active|done|error",detail?}] running label` — the signature: a sequence flow with a token travelling into the active step while running. Use it wherever a process runs (generation, evaluation, import).
- `EmptyState icon title body action` — empty states teach the next step.
- `Notice tone="info|success|warning|error" title action` — inline messages; errors name problem + recovery.
- `Field label hint error` (render-prop gives `{id, describedBy, invalid}`) + `Input`, `Textarea`, `Select` (or `className="field-input"` on native controls).
- `Segmented` (tabs / view switches), `Skeleton`, `SkeletonRows` (loading: skeletons, not centred spinners), `Spinner` (inline only).
- BPMN glyphs: `StartEvent`, `EndEvent`, `TaskGlyph`, `DataObject` (a document), `DataStore` (archive/specs/history), `Gateway`, `MessageFlow` (citations/links), `Mark`. Other icons: `@heroicons/react/24/outline` (20/solid for small inline). **No emoji, no unicode glyphs as icons.**
- Rendered markdown: wrap in `<div className="doc-prose">` (do NOT use `prose`/`prose-*` classes — the typography plugin is gone).
- Errors: `const errorMessage = useErrorMessage()` from `@/lib/useErrorMessage` (maps budget / not-signed-in to localized text). Toasts: `showSuccess/showError` from `@/components/Toast` (only for confirmations after an action; inline `Notice` for persistent errors).

## Colour and type (tokens only)
- Tailwind tokens: `bg-canvas|surface|panel`, `text-ink|ink-2|ink-3`, `border-line|hairline`, `flow` (+`flow-soft`, `text-flow-on`), `gateway` (+`-soft`), `ok`, `err` (+`-soft`). Strokes: `border-stroke` (1.5px), `border-thick` (3px). Radii: `rounded-task`, `rounded-control`. Shadows: `shadow-lift`, `shadow-pop` (sparingly).
- Themes are automatic (tokens switch under `.dark`). **Never write `dark:` colour classes, never use `gray-*`, `slate-*`, `blue-*`, `indigo-*`, `green-*`, `red-*`, `yellow-*`, `purple-*`, `white`, `black` colour utilities, never hex colours.**
- Type scale: `text-xs/sm/base/lg/xl/2xl` only; one family (Geist). `font-mono` ONLY for refs, ids, tokens, costs, code, JSON. Weights: 400/500/600.
- Flow blue appears only on actions, selection, active/running state and links on hover — never as decoration.

## Refuse
- Kicker/eyebrow labels above headings; `uppercase tracking-wide` section labels (use `text-sm font-semibold text-ink`).
- Coloured `border-l-4` callouts, gradient text, glass, hard offset shadows, nested cards, same-size icon+heading+text card grids, hero-metric tiles, emoji.
- Modals for tasks that don't need them; `alert()`/`confirm()` are acceptable only for destructive confirmation if the page already used them.
- Centered full-page spinners; use skeletons sized like the content.

## Copy and i18n
- Every user-visible string goes through `const t = useT("<your namespace>")` (from `@/i18n/I18nProvider`) with keys defined in **both** `en` and `fi` in your `src/i18n/messages/<ns>.ts` (the type check fails if Finnish misses a key). Shared words (Save, Delete, Cancel, statuses, nav) live in `useT("common")` — read `src/i18n/messages/common.ts` and reuse before adding.
- Placeholders `{name}` → `t("key", { name })`. Dates/numbers/money: `const fmt = useFormat()` → `fmt.date(ms)`, `fmt.dateTime(ms)`, `fmt.number(n, digits)`, `fmt.usd(n, digits)`.
- Finnish UI copy: natural, concise, sentence case (e.g. "Tallenna dokumentti", not "Tallenna Dokumentti"). Generated documents and data stay as they are.
- Controls name their action ("Generate document", "Save to archive"), errors name the problem and the recovery.

## Rules added after the finish review (2026-12-01)
- **Page frame:** every nav page uses `<Page>` (default width) so the title and start event never jump between pages. Reading pages (document detail, raw) use `width="narrow"`. `wide` is not used.
- **Lanes:** input/output pages (Generate, Evaluate) are two lanes, each a headed `TaskBox` (`title` + `icon`) with the ink stroke. The lane awaiting output keeps the same stroke, shows an `EmptyState` inside, and becomes `active` while running. `tone="quiet"` is only for empty states that stand alone and for secondary info panels.
- **Lists of the same object look the same:** documents, sources and specs render as rows with hairline dividers inside ONE TaskBox (like /documents), not stacked boxes.
- **Glyphs carry meaning or are absent:** DataObject = a document/spec/source, DataStore = a collection of them (archive, history, spec list), TimerEvent = something scheduled (budget reset), Gateway = status. Tables of numbers get no glyph.
- **Header actions** always go in `PageHeader actions` (top-right, wraps below when narrow).
- **Validation:** errors sit on the field (`aria-invalid`, `Field error=`), and the matching FlowSteps step goes to `error`.

## Layout and states
- Page width via `Page`; two-column layouts collapse to one below `lg`. Test at 390px wide: nothing overflows horizontally except intentional `overflow-x-auto` regions (code, tables, flows).
- Every interactive element: hover, focus-visible (global ring), disabled, loading. Every data view: loading skeleton, empty state, error notice.
- Keep existing behaviour and data flow exactly (Convex hooks, mutations, props). This is a visual + copy rewrite, not a logic change.

## Self-check before reporting
1. `bun run typecheck` (whole repo) — no errors in your files.
2. `bunx eslint <your files>` — clean.
3. `grep -nE "(gray|slate|blue|indigo|green|red|yellow|purple|emerald|amber)-[0-9]|dark:|#[0-9a-fA-F]{3,6}\b|prose-|uppercase tracking" <your files>` — no hits (except inside data/regex strings).
4. Screenshots with agent-browser in YOUR OWN session (`export AGENT_BROWSER_SESSION="$(agent-browser session id --scope worktree --prefix <task-id>)"`): dev server http://localhost:3918 (already running — do not start or kill servers). Sign in at /auth/login with `designer@example.com` / `Tarkistus-2026-vahva` (test account on the dev deployment). Capture your pages at 1440×900 in dark and light (toggle with the header theme button) and at 390×844, also in Finnish (header FI). Look at them and fix what's off. Close your browser session when done (`agent-browser close`). Save final screenshots to `/private/tmp/claude-502/-Users-vietviet-Documents-github-RAG-Documentation/b9330c10-fecd-41ff-919c-9b01d761b465/scratchpad/ui/<task-id>-*.png` and list them in your report.
