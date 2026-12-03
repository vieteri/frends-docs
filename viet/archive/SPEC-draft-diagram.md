# SPEC — draft BPMN diagram (round 12, M)

## Frame
- **User & job:** an integration developer who generated a draft process for an endpoint and wants to see its shape before downloading it into Frends.
- **Problem:** the draft row shows a numbered step list only. The user asked (2026-12-02): "Can it show visually also what it would look like in a frends process? Bpmn".
- **Outcome:** each draft can be shown as the BPMN diagram it carries: the same XML and layout that the downloaded export gives Frends.
- **Success signal:** the user opens a draft diagram and recognises the flow (trigger → steps → response) without reading the step list.
- **Non-goals:** editing the diagram; showing Frends' own task icons; diagrams for archived real processes (an idea, parked); claiming it equals the Frends editor view.

## Answers (lead's calls; the user delegates judgement calls)
- Renderer: bpmn-js `Viewer` (bpmn.io, the library Frends' editor is built on), pinned 18.31.1, loaded on demand. Plain Viewer, no wheel zoom, so page scroll is never captured. The bpmn.io watermark stays visible (licence).
- Size: the diagram is drawn at 1:1 from its own bounds and scrolls sideways when wider than the row (like FlowSteps).
- Theme: colours are app tokens (`rgb(var(--…))`), so light/dark follow the toggle.
- Placement: a "Diagram" toggle on each draft row. The newest draft opens with it shown; the step list stays below as the text equivalent.
- No BPMN or unreadable XML → an inline note in place of the diagram; the rest of the row works.

## Scenarios
- **S1** Given a draft with HTTP, subprocess and mapping steps, when its diagram is shown, then a start event (route), one box per step in order, and an end event (Response) are drawn, joined by arrows.
- **S2** Given an 8-step draft with long names, when shown, then nothing is clipped, and the diagram scrolls sideways inside the row instead of widening the page.
- **S3** Given the dark theme, when shown, then shapes, labels and arrows use the theme's colours.
- **S4** Given a draft whose BPMN is missing or unreadable, when shown, then a short note appears and the row's other actions still work.
