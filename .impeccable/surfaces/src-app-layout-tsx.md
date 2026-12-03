---
version: 1
slug: "src-app-layout-tsx"
primary_target: "src/app/layout.tsx"
related_targets: ["src/app"]
---

# Surface brief — Frends Docs app shell (all authenticated + auth pages)

Scope: the whole app UI (header/nav, Generate, Documents list/detail/raw, Ask, APIs, Evaluate, Usage, Sign in/up, not-found). Visitor mode: **Operate** (Read for document detail and answers).
Audience/job: integration developers generate, review, save docs and look things up; customer stakeholders read docs and ask questions. Bilingual UI (FI/EN switch).
Constraints: light + dark themes (light default from system; scene = office daylight desks and laptops), keyboard + WCAG AA, streaming states, budget-reached state, Finnish long words.

## Direction contract

THESIS: The app is drawn in the notation its users build in every day — BPMN as in the Frends process editor. Work is a sequence of tasks joined by flows; documents are data objects; the archive is a data store. It refuses the category default of a neutral sidebar dashboard of same-size cards.

OWN-WORLD: White process canvas with a faint dot grid (the editor's canvas) and a cool panel neutral; ink #1B2430; flow blue #3A7BFF for sequence flows, actions and selection only; gateway amber #F2B33D for pending/decision; error red and success green as event marks. Task boxes = 1.5px-stroked rounded rectangles (radius 12). Data object (folded-corner page) marks every document, data store (cylinder) the archive/specs, gateway diamonds carry status, dashed message flows connect citations to sources. Geist for all UI, Geist Mono only for refs, tokens, costs, code.

STORY: Users understand at a glance where they are in a process (export → examples → draft → evaluate → save; question → keywords → sources → answer), trust outputs because flows visibly connect them to their sources, and act through one blue action per step.

FIRST VIEWPORT (Generate): a horizontal sequence flow across the top — start event, task nodes "Process export", "Similar docs", "Draft", "Evaluate", "Save", end event — with the active task drawn thick and a token travelling the flow while Claude writes. Below, a two-lane canvas: left lane the export input task box, right lane the live document task box. Primary action (blue "Generate") sits on the flow at the first task.

FORM: Process Notation (BPMN), my top-ranked grounded candidate (position 1), taken as IMPECCABLE'S PICK; seed key cd439213. Signature interaction: token simulation — a token moves along sequence flows as runs progress (Generate, Ask); reduced motion shows the active node only.

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance
