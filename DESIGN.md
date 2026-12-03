---
name: Frends Docs
description: Integration documentation and archive Q&A, drawn in the BPMN notation its users build processes in.
colors:
  canvas: "#F7F9FB"
  canvas-dot: "#D6DDE6"
  surface: "#FFFFFF"
  panel: "#EEF2F6"
  ink: "#1B2430"
  ink-2: "#4A5565"
  ink-3: "#667183"
  line: "#1B2430"
  hairline: "#D8DFE7"
  flow: "#2A62D6"
  flow-soft: "#EEF3FE"
  on-flow: "#FFFFFF"
  gateway: "#F2B33D"
  gateway-soft: "#FDF3DE"
  ok: "#16704A"
  ok-soft: "#E8F6EF"
  err: "#B63333"
  err-soft: "#FCEEEE"
  canvas-dark: "#0E131A"
  canvas-dot-dark: "#1F2834"
  surface-dark: "#151C25"
  panel-dark: "#111821"
  ink-dark: "#E6EBF2"
  ink-2-dark: "#A9B4C2"
  ink-3-dark: "#8592A3"
  line-dark: "#C9D3DF"
  hairline-dark: "#293442"
  flow-dark: "#7FA4FF"
  flow-soft-dark: "#1D2942"
  on-flow-dark: "#0E131A"
  gateway-dark: "#F2B33D"
  gateway-soft-dark: "#3A2D14"
  ok-dark: "#45C08A"
  ok-soft-dark: "#133024"
  err-dark: "#F07575"
  err-soft-dark: "#3C191C"
typography:
  headline:
    fontFamily: "Geist, ui-sans-serif, system-ui, sans-serif"
    fontSize: "1.75rem"
    fontWeight: 600
    lineHeight: "2.25rem"
    letterSpacing: "-0.025em"
  title-lg:
    fontFamily: "Geist, ui-sans-serif, system-ui, sans-serif"
    fontSize: "1.375rem"
    fontWeight: 600
    lineHeight: "1.875rem"
    letterSpacing: "-0.015em"
  title:
    fontFamily: "Geist, ui-sans-serif, system-ui, sans-serif"
    fontSize: "1.125rem"
    fontWeight: 600
    lineHeight: "1.625rem"
    letterSpacing: "-0.015em"
  title-sm:
    fontFamily: "Geist, ui-sans-serif, system-ui, sans-serif"
    fontSize: "0.9375rem"
    fontWeight: 600
    lineHeight: "1.5rem"
  body:
    fontFamily: "Geist, ui-sans-serif, system-ui, sans-serif"
    fontSize: "0.9375rem"
    fontWeight: 400
    lineHeight: "1.5rem"
  body-reading:
    fontFamily: "Geist, ui-sans-serif, system-ui, sans-serif"
    fontSize: "0.9375rem"
    fontWeight: 400
    lineHeight: "1.75rem"
  button:
    fontFamily: "Geist, ui-sans-serif, system-ui, sans-serif"
    fontSize: "0.9375rem"
    fontWeight: 500
    lineHeight: "1.5rem"
  label:
    fontFamily: "Geist, ui-sans-serif, system-ui, sans-serif"
    fontSize: "0.8125rem"
    fontWeight: 500
    lineHeight: "1.25rem"
  body-sm:
    fontFamily: "Geist, ui-sans-serif, system-ui, sans-serif"
    fontSize: "0.8125rem"
    fontWeight: 400
    lineHeight: "1.25rem"
  caption:
    fontFamily: "Geist, ui-sans-serif, system-ui, sans-serif"
    fontSize: "0.75rem"
    fontWeight: 400
    lineHeight: "1rem"
  mono:
    fontFamily: "Geist Mono, ui-monospace, SFMono-Regular, monospace"
    fontSize: "0.8125rem"
    fontWeight: 400
    lineHeight: "1.25rem"
    fontFeature: "'tnum' 1, 'zero' 1"
rounded:
  chip: "6px"
  control: "8px"
  task: "12px"
  full: "9999px"
spacing:
  "1": "4px"
  "2": "8px"
  "3": "12px"
  "4": "16px"
  "5": "20px"
  "6": "24px"
  "8": "32px"
  "10": "40px"
components:
  button-primary:
    backgroundColor: "{colors.flow}"
    textColor: "{colors.on-flow}"
    typography: "{typography.button}"
    rounded: "{rounded.control}"
    padding: "0 16px"
    height: "40px"
  button-secondary:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    typography: "{typography.button}"
    rounded: "{rounded.control}"
    padding: "0 16px"
    height: "40px"
  button-secondary-hover:
    backgroundColor: "{colors.panel}"
    textColor: "{colors.ink}"
  button-ghost:
    backgroundColor: "transparent"
    textColor: "{colors.ink-2}"
    typography: "{typography.button}"
    rounded: "{rounded.control}"
    padding: "0 16px"
    height: "40px"
  button-ghost-hover:
    backgroundColor: "{colors.panel}"
    textColor: "{colors.ink}"
  button-danger:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.err}"
    typography: "{typography.button}"
    rounded: "{rounded.control}"
    padding: "0 16px"
    height: "40px"
  button-danger-hover:
    backgroundColor: "{colors.err-soft}"
    textColor: "{colors.err}"
  button-sm:
    typography: "{typography.label}"
    padding: "0 12px"
    height: "32px"
  task-box:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.task}"
    padding: "20px"
  task-box-header:
    typography: "{typography.title-sm}"
    padding: "10px 20px"
    height: "48px"
  field-input:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    typography: "{typography.body}"
    rounded: "{rounded.control}"
    padding: "8px 12px"
  nav-task:
    textColor: "{colors.ink-2}"
    typography: "{typography.label}"
    rounded: "{rounded.control}"
    padding: "0 12px"
    height: "36px"
  nav-task-active:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
  flow-step:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    typography: "{typography.label}"
    rounded: "{rounded.control}"
    padding: "8px 12px"
    height: "44px"
  flow-step-todo:
    textColor: "{colors.ink-3}"
  flow-step-error:
    textColor: "{colors.err}"
  segmented:
    backgroundColor: "{colors.panel}"
    rounded: "{rounded.control}"
    padding: "2px"
  segmented-option-active:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    typography: "{typography.label}"
    rounded: "{rounded.chip}"
    padding: "0 12px"
    height: "32px"
  notice-info:
    backgroundColor: "{colors.flow-soft}"
    textColor: "{colors.ink}"
    typography: "{typography.body-sm}"
    rounded: "{rounded.control}"
    padding: "12px 16px"
  notice-warning:
    backgroundColor: "{colors.gateway-soft}"
    textColor: "{colors.ink}"
    rounded: "{rounded.control}"
    padding: "12px 16px"
  notice-error:
    backgroundColor: "{colors.err-soft}"
    textColor: "{colors.ink}"
    rounded: "{rounded.control}"
    padding: "12px 16px"
  notice-success:
    backgroundColor: "{colors.ok-soft}"
    textColor: "{colors.ink}"
    rounded: "{rounded.control}"
    padding: "12px 16px"
  status-gateway:
    textColor: "{colors.ink-2}"
    typography: "{typography.label}"
  mono-chip:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink-2}"
    typography: "{typography.mono}"
    rounded: "{rounded.chip}"
    padding: "2px 8px"
  citation-chip:
    backgroundColor: "{colors.flow-soft}"
    textColor: "{colors.flow}"
    typography: "{typography.mono}"
    padding: "0 4px"
---

# Design System: Frends Docs

## Overview

**Creative North Star: "Process Notation"**

Frends Docs is drawn in BPMN, the notation its users model integrations in every day inside the Frends process editor. The page ground is the editor's canvas: a cool near-white (dark: deep blue-black) with a quiet 20px dot grid. Work sits on it as task boxes: white rounded rectangles with a thin ink stroke. Steps are joined by sequence flows, documents are data objects (a page with a folded corner), the archive is a data store (a cylinder), and status is a gateway diamond. A builder reads a screen the way they read a process diagram: where it starts, which task is active, what feeds what, where it ends.

The system is quiet and dense. It uses one sans family, a small fixed-rem scale on a 15px body, hairline dividers, almost no shadow, and one saturated hue. Flow blue is the only colour that moves. It marks the action that pushes the process forward, the active task, the token travelling a sequence flow while Claude works, and the dashed message flow from a citation to its source. Amber, green and red appear only as event and gateway states. The product refuses the category default, a neutral sidebar dashboard of same-size cards. Navigation is itself a lane of tasks, and every page opens with a start event.

The signature interaction is token simulation. While a run is in progress (generate, ask, evaluate, import, index), a flow-blue token travels the connector into the active step, and that step is drawn with a thick stroke. With reduced motion, the token is gone and only the thick active step remains. A step may carry its own control (`action`): on Generate the primary "Generate document" button sits inside the first task node, "Process export", on the flow itself.

**Key Characteristics:**
- Dot-grid canvas ground; white task boxes with a 1.5px ink stroke at 70% and a 12px radius.
- Two stroke weights carry all state: 1.5px at rest, 3px for active, current or error.
- One hue that moves (flow blue); amber, green and red only as gateway and event states.
- Every page starts with a start event beside its title; running processes show a FlowSteps sequence flow ending in an end event.
- Glyphs are authored BPMN shapes (start, end, timer, task, data object, data store, gateway, message flow) and always carry meaning.
- Light and dark are the same system: every colour is a token that swaps under `.dark`.
- Bilingual (FI/EN) at every width; long Finnish compounds hyphenate rather than overflow.

## Colors

A cool slate neutral world with one working blue and three state colours, all defined as RGB-triple tokens with exact light and dark values (dark values are the `-dark` keys in the frontmatter).

### Primary
- **Flow Blue** (`flow`; light #2A62D6, dark #7FA4FF): the sequence-flow colour. Its uses are enumerated, not open-ended:
  - The primary button fill.
  - The active or current stroke: the active FlowSteps step, the current header nav task, the selected history row, an `active` TaskBox.
  - Traversed and live connectors, and the travelling token.
  - The focus ring and the text caret.
  - Citation chips and the MessageFlow glyph in Ask.
  - Links inside rendered prose (`.doc-prose`).
  - The streaming caret block.
  - The header wordmark glyph.
  - The info Notice icon and border.
  - GET and 3xx labels in the API viewer.
- **Flow Soft** (`flow-soft`; light #EEF3FE, dark #1D2942): selection and highlight wash: info Notice fill, highlighted source row, citation chip fill, running gateway fill, GET/3xx label fill.
- **On Flow** (`on-flow`; light #FFFFFF, dark #0E131A): text on a flow fill. In dark mode it is the canvas colour, because dark flow is light.

### Secondary
- **Gateway Amber** (`gateway`; #F2B33D in both themes): pending, waiting and decision. It fills the pending gateway diamond and draws the warning Notice border. It is also the 80% budget meter fill and the 40–59 evaluation band. Text on amber or amber-soft is always ink, never amber.
- **Gateway Soft** (`gateway-soft`; light #FDF3DE, dark #3A2D14): warning Notice fill and the PUT/PATCH/4xx label fill.

### Tertiary
- **Done Green** (`ok`; light #16704A, dark #45C08A): completed and indexed. It colours FlowSteps check marks, the end event once every step is done, done and indexed gateways, the success Notice icon and toast icon, the 80+ evaluation band, and POST/2xx labels. **Done Soft** (`ok-soft`; light #E8F6EF, dark #133024) is its fill.
- **Error Red** (`err`; light #B63333, dark #F07575): failure and destruction. It colours an error step stroke and text, the error gateway, invalid field borders and messages, danger button text, the paused budget meter, DELETE/5xx labels and the required-field asterisk. **Error Soft** (`err-soft`; light #FCEEEE, dark #3C191C) is its fill.

### Neutral
- **Canvas** (`canvas`; light #F7F9FB, dark #0E131A): the page ground, under a fixed **Canvas Dot** grid (`canvas-dot`; light #D6DDE6, dark #1F2834) of 1px dots every 20px.
- **Surface** (`surface`; light #FFFFFF, dark #151C25): the task-box fill, and the fill of inputs, flow steps, active segments and toasts.
- **Panel** (`panel`; light #EEF2F6, dark #111821): toolbars and secondary planes. It fills the sticky header, segmented tracks, inline code and `pre`, table header cells, and row hover. It is also the browser `theme-color`.
- **Ink** (`ink`; light #1B2430, dark #E6EBF2): primary text and headings (15.6:1 on surface in light).
- **Ink 2** (`ink-2`; light #4A5565, dark #A9B4C2): secondary text, descriptions, glyph colour inside task-box headers, and neutral meter bars (7.6:1).
- **Ink 3** (`ink-3`; light #667183, dark #8592A3): tertiary text, placeholders, timestamps, todo steps, list markers and empty-state glyphs (4.9:1 on surface, 4.7:1 on canvas; AA for body text).
- **Line** (`line`; light #1B2430, dark #C9D3DF): the BPMN stroke. It is never drawn solid. Task boxes use it at 70%, secondary buttons at 80%, todo steps and pending connectors at 40%, and nav dashes at 30%.
- **Hairline** (`hairline`; light #D8DFE7, dark #293442): dividers, table rules, input borders at rest, the quiet TaskBox stroke, skeleton blocks and scrollbar thumbs.

### Named Rules
**The Flow Means Movement Rule.** Flow blue appears only where something moves or can be moved: an action, a selection, an active or traversed flow, a citation path, a link in prose, or the brand mark. It never fills a container, tints a section or decorates at rest. Neutral meters use ink-2, not blue.

**The One Blue Action Rule.** Each view has exactly one primary (flow-filled) button: the step that moves the process forward. When that step is done, the button demotes. On Generate, "Generate document" becomes secondary once a draft exists, and "Save to archive" becomes the primary.

**The Tokens Only Rule.** Colour comes only from the tokens above. Raw palette utilities (gray, slate, blue and so on), `white`, `black`, hex values and `dark:` colour variants are banned in components. Themes swap by the `.dark` class on `<html>`; the default follows `prefers-color-scheme`, and the user's choice is remembered.

**The Ink On Amber Rule.** Amber is a fill and a border, never a text colour. Text and icons sitting on amber or amber-soft are ink.

## Typography

**Display Font:** none. The largest type is the page title.
**Body Font:** Geist (with ui-sans-serif, system-ui, sans-serif), loaded with the latin and latin-ext subsets.
**Label/Mono Font:** Geist Mono (with ui-monospace, SFMono-Regular, monospace), set with tabular figures and slashed zero.

**Character:** One neutral grotesque for everything, set small and steady like editor chrome. Hierarchy comes from weight (400, 500, 600) and a short fixed scale (ratio about 1.2), never from a second family or from letterspaced capitals.

### Hierarchy
- **Headline** (600, 1.75rem / 2.25rem, -0.025em): the page title, which is the only `h1` on a page. It sits beside a 24px start event.
- **Title Large** (600, 1.375rem / 1.875rem): the question heading in Ask, the auth card title, and `h1` inside rendered documents.
- **Title** (600, 1.125rem / 1.625rem): empty-state titles, the wordmark, and `h2` inside rendered documents (with a hairline rule under it).
- **Title Small** (600, 0.9375rem / 1.5rem): task-box header titles, document row names, `h3` and below in prose. In-box section headings use the label size at 600 in ink.
- **Body** (400, 0.9375rem / 1.5rem): all UI text. The page description is ink-2, measure capped at `70ch`.
- **Body Reading** (400, 0.9375rem / 1.75rem): paragraphs and lists inside `.doc-prose`, with a 70ch measure.
- **Button** (500, 0.9375rem / 1.5rem): medium buttons and the mobile nav tasks.
- **Label** (500, 0.8125rem / 1.25rem): small buttons, nav tasks, flow steps, field labels, status labels, segmented options.
- **Body Small** (400, 0.8125rem / 1.25rem): notices, field hints, meta lines, counts, timestamps, table cells, toasts.
- **Caption** (400, 0.75rem / 1rem): flow-step detail counts, history timestamps, home diagram labels, small segmented options.
- **Mono** (400, 0.8125rem or 0.75rem): keywords, refs, ids, environment variable names, HTTP methods and status codes, token counts, costs, scores, line-numbered source, JSON input. Numerals stay tabular everywhere; `.tabular` applies tabular figures to sans numerals in tables and meters.

Headings `h1`–`h3` use `text-wrap: balance` and -0.015em tracking. The page title tightens to -0.025em.

### Bilingual text
- Every visible string exists in English and Finnish. The FI/EN switch is a small segmented control in the header, and the `lang` attribute follows it.
- Text breaks rather than overflows. Headings, paragraphs, list items and table cells use `overflow-wrap: break-word`. Under `:lang(fi)`, `hyphens: auto` splits long compounds (for example "Ympäristömuuttujat"). Code and env names opt out of hyphenation.
- UI copy is sentence case in both languages ("Tallenna dokumentti"). Controls name their action ("Generate document", "Save to archive").
- Dates, numbers and money are formatted per locale (fi-FI or en-GB): medium dates, short times, and USD with a narrow symbol.
- Generated documents stay Finnish whatever the UI language. Ask answers follow the question's language.
- Labels are sized for Finnish. Flow-step labels never wrap and the strip scrolls sideways instead. Page titles keep at least 26rem before header actions wrap below them.

### Named Rules
**The One Family Rule.** Geist sets all UI. Geist Mono is only for machine text: refs, ids, keywords, tokens, costs, code, JSON and HTTP labels. Prose is never set in mono.

**The Document Never Out-Shouts The Page Rule.** A rendered document's `h1` is Title Large (1.375rem), one step below the page Headline (1.75rem).

**The No Kicker Rule.** Section labels are Label or Title Small, semibold, in ink and sentence case. No uppercase, no tracked-out small caps, no eyebrow line above a heading.

## Layout

**Page frame.** Every page renders inside one frame: centred, with 16 / 24 / 32px side gutters (base, sm, lg) and 24px top and bottom padding (40px from sm). Widths:
- **Default** (76rem, 1216px): every navigation page (Generate, Documents, Ask, APIs, Evaluate, Usage, home). The title and start event therefore never jump between pages.
- **Narrow** (48rem): read-mode and single-form pages (document detail, sign-in, sign-up, not-found).
- The raw source view of a document stays at default width, because line-numbered code needs it.

**Page header.** A start event and the Headline sit on one row. The description and meta are indented 36px so they align with the title text. Actions sit top-right and wrap below the title when the row is narrower than about 26rem plus the actions. The header block has 24px space below it (32px from sm).

**App header.** The header is a sticky 64px bar on panel at 90% opacity (75% where backdrop blur is supported), with a hairline bottom rule. Its inner width is 96rem. On the left is the Mark plus the "Frends Docs" wordmark. Next comes the nav as a horizontal lane of tasks joined by 12px dashes, shown from xl (1280px; seven tasks with Finnish labels don't fit at lg). Below xl it collapses to a menu button that opens a vertical lane with a 1.5px left rule. On the right sit the language segmented control, the theme toggle, the email (from 2xl, 1536px) and Sign out. Toasts sit 76px from the top, just under the header.

**Lanes.** Input/output pages are two lanes side by side from lg and stacked below it, with a 24px gap (32px from lg):
- **Generate:** Process export lane and Document lane, columns 2fr : 3fr.
- **Evaluate:** document lane and result lane, 1 : 1, aligned to the top.
- **Ask (round 16):** a full-height chat under the header. A 16rem conversation list sits on the left (an overlay below lg), with the thread in a max-w-3xl column and the composer pinned to the bottom. Ask has no page header; its empty state carries the `h1`.
- **APIs:** a 16rem spec list plus the main column.

Every lane is a headed task box with the ink stroke. The lane waiting for output keeps that stroke, shows an empty state inside, and turns `active` (thick flow stroke) while running. A FlowSteps strip sits between the page header and the lanes, with 24px below it (32px from sm), and scrolls sideways when narrow.

**Inside a task box.** Padding is 16px (20px from sm). Content is grouped by spacing and dividers, never by nested boxes. Groups are separated by a hairline top rule with 16–20px of space above and below it. Editor and preview split into two panes from xl, divided by a single hairline.

**Lists.** Lists of the same object are rows inside one task box, separated by hairlines: documents, sources and specs. A row has 16px vertical padding and 16 / 20px side padding, with a panel hover. Lists are never a stack of separate boxes or a card grid.

**Rhythm and widths.** The working spacing steps are 4, 8, 12, 16, 20, 24, 32 and 40px. Breakpoints are sm 640px, lg 1024px and xl 1280px; md is not used. At 390px wide nothing scrolls horizontally except deliberate `overflow-x-auto` regions (flow strips, code, tables, raw source).

### Named Rules
**The Same Frame Rule.** Navigation pages share the default frame, so the start event and title land in the same place on every page. Ask is the one exception: it is a full-height chat.

**The Calm Page Rule (round 16).**
- A task box frames only the input or document being worked on.
- Lists, logs, sources and explanations sit on the canvas (`Section`, `rowListClass` hairline rows).
- Secondary detail waits behind a `Disclosure` (native `<details>`, chevron, quiet summary).
- Never stack framed lists or nest boxes.

**The Two Lanes Rule.** Input/output work is two headed lanes: input on the left, output on the right. They collapse to one column below lg, and the output lane goes active while it runs.

**The Rows Not Boxes Rule.** Several things of one kind are hairline-divided rows in a single task box.

## Elevation & Depth

The system is flat and stroked. Depth comes from the BPMN stroke on a surface sitting over the dotted canvas, and from the panel plane behind the header. Resting containers have no shadow. Two shadow tokens exist, and both are for things that float above the canvas. Their shadow colour is a fixed dark slate, `rgb(16 24 40)`, which is not themed; in dark mode they read as barely there, and the stroke still carries the edge.

### Shadow Vocabulary
- **Lift** (`box-shadow: 0 1px 2px rgb(16 24 40 / 0.06), 0 4px 12px -2px rgb(16 24 40 / 0.08)`): the selected option of a segmented control only, to lift it off its panel track.
- **Pop** (`box-shadow: 0 2px 4px rgb(16 24 40 / 0.08), 0 12px 32px -8px rgb(16 24 40 / 0.22)`): toasts and the focused skip link, which are layers that cover content.

The sticky header is the one translucent surface (panel at 75–90% with backdrop blur), so content scrolling under it stays legible. No other surface is translucent.

### Named Rules
**The Stroke Not Shadow Rule.** Containers separate from the canvas by stroke, never by shadow. A shadow means the element floats above the page.

## Shapes

The form language is BPMN's. Containers are rounded rectangles drawn with an even stroke. Events are circles, gateways are diamonds, and documents are folded-corner pages.

- **Task radius** (12px): task boxes, the one container.
- **Control radius** (8px): buttons, inputs, notices, flow steps, nav tasks, segmented tracks, skeleton blocks, meters, toasts.
- **Chip radius** (6px): segmented options, mono chips (keywords, HTTP labels) and the focus-ring corner.
- **Full** (9999px): numbered source markers in Ask, thin evaluation bars and scrollbar thumbs.

**Strokes.** The default stroke is 1.5px: task boxes, buttons, inputs, flow steps, connectors, nav dashes and every glyph. The thick stroke is 3px: the active task box, active and error flow steps, the current nav task, the selected history row and the highlighted source marker. The end event glyph uses a 3.5 stroke on its 24-unit grid. Pending work is a dashed 1.5px stroke at 40% line. Dividers are 1px hairline.

**Glyph construction.** Glyphs are authored SVG on a 24 grid with a 1.5 stroke in `currentColor`, round caps and joins, and no fill. Callers size them: 16px inline, 20px in task-box headers, 24px for page-title events, 40px in empty states.

### Named Rules
**The Two Strokes Rule.** State is drawn with stroke weight before colour. 1.5px is at rest. 3px is active, current or failed. Dashed means not reached yet.

**The No Nesting Rule.** Task boxes never contain task boxes. Inside a box, group with hairline dividers and spacing.

## Components

### Buttons
Calm, compact and stroked, like a task in the editor.
- **Shape:** control radius (8px), 1.5px border, medium weight. Medium size is 40px tall with 16px padding at Button size. Small size is 32px tall with 12px padding at Label size.
- **Primary:** flow fill and border with on-flow text. Hover is flow at 90%, active is flow at 80%. There is one per view (The One Blue Action Rule).
- **Secondary:** surface fill, ink text, line at 80% border. Hover and active use a panel fill.
- **Ghost:** no fill and no border, ink-2 text. Hover is a panel fill with ink text. Use it for tertiary actions such as Copy markdown, View raw and Sign out.
- **Danger:** surface fill, err text, err at 60% border. Hover is an err-soft fill. It is used only for destructive actions (Delete).
- **States:** colour transitions take 150ms. Disabled is 50% opacity with no pointer events. Loading replaces the leading icon with a spinner, sets `aria-busy`, disables the button, and the label switches to the progressive form ("Generating…", "Saving…"). Focus uses the global 2px flow ring at a 2px offset.
- **Icons:** Heroicons outline at 16px lead the label. A link styled as a button uses the same classes.

### Task Box (container)
The one container: a BPMN task.
- **Corner style:** task radius (12px).
- **Background:** surface.
- **Border:** 1.5px line at 70% (default). The quiet tone uses a 1.5px hairline, only for stand-alone empty states and secondary info panels. Active is 3px flow, for the running or selected task.
- **Header (optional):** at least 48px tall, with a hairline under it and 10px / 16–20px padding. It holds a 20px ink-2 glyph, a Title Small heading (`h2`) and right-aligned actions or counts.
- **Internal padding:** 16px, or 20px from sm. It can be unpadded for row lists.
- **Shadow strategy:** none (see Elevation & Depth).

### Inputs / Fields
- **Style:** surface fill, 1.5px hairline border, control radius, 8px / 12px padding, body size, ink text and ink-3 placeholder. The caret is flow.
- **Hover:** the border darkens to ink-3.
- **Focus:** the border turns flow, with a 2px flow ring at 25%. Colours transition over 150ms.
- **Error:** `aria-invalid` turns the border err and the ring err at 25%. The message replaces the hint in err, wired by `aria-describedby`. The matching FlowSteps step goes to error.
- **Disabled / read-only:** disabled is 60% opacity with a not-allowed cursor. Read-only derived values use ink-2 text.
- **Label and hint:** the label is Label in ink, 6px above the control. The hint is Body Small in ink-2, 6px below. A required mark is a red asterisk, hidden from assistive tech.
- **Variants:** textarea (at least 96px, resizes vertically, 24px line height, mono for JSON input) and select. In Ask, the question textarea drops its own chrome inside the task box and is set at the Title size.

### Navigation (header lane)
- **Desktop (lg and up):** nav tasks are 36px tall, with 12px padding, label size at 500, and ink-2 text behind a transparent 1.5px border. Hover adds a hairline border, surface fill and ink text. The current page is a 3px flow border on surface with ink text and `aria-current="page"`. Tasks are joined by 12px × 1.5px dashes in line at 30%.
- **Mobile:** a 36px icon button toggles a vertical lane below the header: 44px tall tasks at body size, a 1.5px line-at-30% rule on the left, and email plus Sign out at the foot.
- **Wordmark:** the Mark glyph (start event → flow → data object) in flow beside "Frends Docs" at Title size, 600, tight tracking. On the signed-out home page the Mark is ink.

### FlowSteps (signature)
A horizontal BPMN sequence flow of the steps a process runs through: start event → tasks → end event. It is used wherever a process runs: Generate (Process export → Similar docs → Draft → Evaluate → Save), Evaluate, spec import and spec indexing. Since round 16, Ask shows progress as one quiet status line in the thread instead. Static todo strips illustrate the flows on the signed-out home page.
- **Step:** at least 40px tall (44px from sm), control radius, surface fill, label size at 500. An optional caption-size detail line in ink-2 holds counts such as "16".
  - **Todo:** dashed 1.5px stroke in line at 40%, ink-3 text.
  - **Active:** 3px flow stroke, ink text, `aria-current="step"`.
  - **Done:** 1.5px line at 70% with an ok check icon (16px).
  - **Error:** 3px err stroke, err text and an × icon.
  - Every state is also announced as screen-reader text ("Running", "Done", "Failed", "Pending").
- **Connector:** a 1.5px line with a solid 7 × 9px triangular arrowhead, 20px minimum (32px from sm). It is flow when traversed or live, and line at 40% when not reached.
- **Token simulation:** while `running`, a 10px flow dot with a 3px flow-at-20% halo travels the connector into the active step. It uses `token-travel`, 1.6s, `cubic-bezier(0.16, 1, 0.3, 1)`, infinite, fading in over the first 12% and out over the last 12%. With reduced motion the token is hidden and the thick active step alone shows progress.
- **Events:** a start event in ink opens the strip. The end event closes it, in line at 40% until every step is done, then ok green.
- **Width:** labels never wrap. The strip keeps its natural width and scrolls sideways inside an `overflow-x-auto` wrapper with relative positioning.

### StatusGateway
The single status vocabulary: a 16px gateway diamond plus a label in ink-2 (or the diamond alone, with screen-reader text). The markers are the app's own mapping, not BPMN's gateway types:
- **Pending:** an empty diamond filled amber, with an ink stroke. Used for queued work and documents not yet indexed.
- **Running:** a flow stroke on a flow-soft fill with a + marker, pulsing.
- **Done / Indexed:** an ok stroke on an ok-soft fill with a ○ marker.
- **Error:** an err stroke on an err-soft fill with a × marker.

Labels come from the shared status words (Pending/Odottaa, Running/Käynnissä, Indexed/Indeksoitu, Done/Valmis, Failed/Epäonnistui) or a context label ("Answered"). Process status never takes any other form.

### BPMN glyphs
Each glyph means one thing. Where a glyph has no meaning, leave it out.
- **Start event** (thin circle): where this page's or this flow's process begins. It sits beside every page title and at the head of every FlowSteps strip.
- **End event** (thick circle): where a flow ends. It turns ok green when the flow completed.
- **Timer event** (double circle with clock hands): something scheduled. Used for the monthly budget reset on Usage.
- **Task** (rounded rectangle): work the user performs or a step that produces output. Used for the Process export lane, the evaluation result lane, the Draft marker that example docs feed, and the auth diagram.
- **Data object** (folded-corner page): one document or one spec. Used for document rows, the Document lane, generation examples, spec rows on APIs, and the raw view.
- **Data store** (cylinder): a collection of them. Used for the archive list, Ask history, the sources list, the spec list, and archive empty states.
- **Gateway** (diamond): status only, through StatusGateway.
- **Message flow** (origin dot, dashed line, open arrowhead): a citation linking answer text to its source. It is flow-coloured and sits beside each quoted passage in Ask sources.
- **Data association** (dotted 1-on-4 line with an open arrowhead, ink-3): on Generate, each example document feeds the Draft task. The Draft marker gets a 3px flow stroke while drafting.
- **Mark** (start event → sequence flow → data object): the Frends Docs logo.

Other icons are Heroicons outline, 24px artwork drawn at 16–20px (solid 20px for small inline checks and ×). Tables of numbers carry no glyph.

### Notice (inline message)
- **Style:** control radius, 1px border, 12px / 16px padding, Body Small size. A 20px outline icon sits on the left, with an optional semibold title and body text in ink-2. An optional action sits right.
- **Tones:** info is a flow-soft fill with a flow-at-40% border and a flow icon. Success is ok-soft with ok at 40% and an ok icon. Warning is gateway-soft with gateway at 70% and an ink icon. Error is err-soft with err at 40% and an err icon.
- **Behaviour:** errors use `role="alert"` and other tones `role="status"`. Copy names the problem and the recovery. Persistent problems use a notice. Toasts are only for confirming an action that just happened.

### Empty states
Centred inside a task box (usually quiet) with 48px vertical and 24px horizontal padding. They show a 40px ink-3 glyph that names what is missing (data object or data store), a Title heading, one ink-2 sentence (at most 24rem wide), and the next action 20px below. Empty states teach the next step. The Ask empty state offers example questions as dashed-stroke chips that turn flow on hover.

### Loading
- **Skeletons** are sized like the content they replace. Blocks are hairline at 60% in the control radius, with a surface-at-60% shimmer sweep (`shimmer`, 1.8s linear, infinite). Row skeletons pair a 36px square with two text bars.
- **Spinner** is a small inline 16px arc (`spin`) inside buttons and status lines, never centred on a page.
- **Streaming** text renders live into prose. A 6 × 16px flow block caret pulses at the end of the text.
- **Busy** regions set `aria-busy`. The lane producing output turns active.

### Segmented control
A panel track with 2px padding, a 1.5px hairline border and control radius, behaving as a radiogroup. Options are 32px tall (28px small) with chip radius and label (or caption) size. The selected option is surface, ink, Lift shadow and a 1px line-at-40% ring. Unselected options are ink-2, turning ink on hover. It is used for tabs, view switches and the FI/EN switch.

### Chips (machine labels)
- **Mono chip:** surface fill, 1px hairline border, chip radius, 2px / 8px padding, mono caption in ink-2. Used for search keywords and schema enum values. API tags use the same chip in sans, because a tag is a word, not machine text.
- **HTTP labels:** soft-fill mono chips with no border, 600 weight, fixed width so paths align. GET and 3xx are flow; POST and 2xx are ok; PUT, PATCH and 4xx are gateway-soft with ink text; DELETE and 5xx are err; anything else is panel with ink-2.
- **Citation chip:** an inline numbered link in an answer: flow-soft fill, flow-at-50% border, flow mono 600 numeral. Hover inverts it to a flow fill with on-flow text, and hovering or focusing it highlights the matching source row in flow-soft.
- These are data labels, not status. Process status is never a chip.

### Meters
- **Rank:** ten 6 × 12px bars, filled ink-2 and empty hairline, followed by the text label. The text carries the meaning.
- **Budget:** a 10px track in the control radius on hairline, with an animated width (300ms). The fill is gateway at 80% of the cap and err when paused, with a paused error notice. Amounts are mono and tabular: the spend at Headline size, the cap at body size.
- **Evaluation bands:** a 6px full-radius bar. 80 and above is ok, 60–79 ink-2, 40–59 gateway, and below 40 err.

### Rendered documents (`.doc-prose`)
The read mode for documents, answers and previews, with a 70ch measure and body text in ink.
- **Headings:** `h1` is Title Large, with 40px above and 12px below. `h2` is Title with a hairline rule under it and 36px above. `h3` and below are Title Small with 24–28px above.
- **Paragraphs and lists:** Body Reading with 12px space above and below. List markers are ink-3.
- **Links:** flow at 500 with an underline at flow 40%, which turns solid on hover.
- **Code:** inline code sits on a panel fill with a 4px radius at 0.85em mono. `pre` blocks are panel with a hairline border, control radius and 16px padding, and scroll sideways.
- **Blockquotes:** a hairline box on panel at 60% in ink-2, with no coloured left bar.
- **Tables:** they scroll sideways, with cells at least 8rem wide. Header cells are panel and semibold. Every cell has a hairline rule. Even rows have a panel-at-45% wash.

### Markdown editor (Monaco)
Its theme is built at runtime from the live tokens and rebuilt whenever the theme flips. It sets the surface background, ink text, ink-3 line numbers, a flow cursor, flow-at-25% selection, panel line highlight and hairline guides. Markdown is coloured by weight and tone, never by hue: keywords and strong text are bold ink, strings ink-2, comments ink-3.

### Toasts
Toasts confirm an action that just happened, such as Saved or Copied, and sit top-right under the header. They use surface, a 1.5px line-at-70% border, control radius, the Pop shadow, Body Small size and 12 / 16px padding. Success uses an ok icon (3s), error an err icon (6s), loading a flow icon.

### Focus and motion
- **Focus:** a global `:focus-visible` outline, 2px solid flow at a 2px offset with a 6px corner. Fields add their own flow border and ring.
- **Motion:** colour transitions take 150ms on controls and 200ms on step and row state. Meter widths take 300ms.
- **Running state:** the gateway and the stream caret pulse, and the token travels the flow.
- **Reduced motion:** `prefers-reduced-motion` clamps every animation and transition to 0.01ms and removes the token.

## Do's and Don'ts

### Do:
- **Do** wrap every page in the page frame (default width for navigation pages, narrow for reading and auth) with exactly one page header, whose title is the only `h1`, beside its start event.
- **Do** put every container in a task box: 1.5px line-at-70% stroke, 12px radius, surface fill. Turn it active (3px flow) while it is the running or selected task.
- **Do** show any running process as FlowSteps with token simulation, and send the matching step to error when its input fails validation.
- **Do** express every status with StatusGateway (the diamond plus a label from the shared status words).
- **Do** give each view one flow-blue primary action, and demote it to secondary once its step is done.
- **Do** use only the colour tokens and let `.dark` swap them. Every screen holds in light and dark, in English and Finnish, and at 390px wide.
- **Do** give every data view a skeleton sized like its content, an empty state that names the next step, and an error notice that names the problem and the recovery.
- **Do** set refs, ids, keywords, costs, tokens, scores and code in Geist Mono with tabular figures, and everything else in Geist.
- **Do** render markdown inside `.doc-prose`, and keep a rendered document's headings one step below the page title.
- **Do** let long Finnish words hyphenate and break. Flow strips, code, tables and raw source scroll sideways inside their own region.

### Don't:
- **Don't** nest task boxes, stack same-object items as separate boxes, or build same-size icon-heading-text card grids.
- **Don't** use coloured status pills or badges for process status. Machine labels (keywords, HTTP methods and codes, citation numbers) are the only chips.
- **Don't** use flow blue as decoration: no blue fills on containers, blue section tints or blue neutral meters.
- **Don't** set text in amber. Text on gateway fills is ink.
- **Don't** add kicker or eyebrow labels, uppercase tracked section labels, gradient text, coloured `border-l-4` callouts or hero-metric tiles.
- **Don't** add shadows to resting containers or use hard offset shadows. Lift is for the selected segment and Pop for toasts and the skip link.
- **Don't** add translucent or glass surfaces. The sticky header is the only translucent plane.
- **Don't** use emoji or unicode characters as icons, or draw a BPMN glyph where it carries no meaning.
- **Don't** centre a full-page spinner. Use skeletons, and keep spinners inline.
- **Don't** open a modal for a task that fits inline, or use raw palette utilities, hex values or `dark:` colour classes in components.
