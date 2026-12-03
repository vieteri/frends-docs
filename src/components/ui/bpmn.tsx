/**
 * Authored BPMN glyphs — the notation the app is drawn in. 1.5px strokes, currentColor.
 * Sizes are set by the caller (className="h-5 w-5").
 */
import type { SVGProps } from "react";

type P = SVGProps<SVGSVGElement>;
const base = { fill: "none", stroke: "currentColor", strokeWidth: 1.5, strokeLinecap: "round", strokeLinejoin: "round" } as const;

/** Start event: thin circle. */
export function StartEvent(props: P) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" {...base} {...props}>
      <circle cx="12" cy="12" r="8" />
    </svg>
  );
}

/** End event: thick circle. */
export function EndEvent(props: P) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" {...base} strokeWidth={3.5} {...props}>
      <circle cx="12" cy="12" r="7.5" />
    </svg>
  );
}

/** Timer event: circle with a clock (scheduled things, e.g. the monthly budget reset). */
export function TimerEvent(props: P) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" {...base} {...props}>
      <circle cx="12" cy="12" r="9" />
      <circle cx="12" cy="12" r="6.5" strokeWidth={1} />
      <path d="M12 8.5V12l2.5 1.5" />
    </svg>
  );
}

/** Task: rounded rectangle. */
export function TaskGlyph(props: P) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" {...base} {...props}>
      <rect x="3" y="6" width="18" height="12" rx="3" />
    </svg>
  );
}

/** Data object: page with folded corner (documents). */
export function DataObject(props: P) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" {...base} {...props}>
      <path d="M6 3h8.5L19 7.5V21H6z" />
      <path d="M14.5 3v4.5H19" />
    </svg>
  );
}

/** Data store: cylinder (archive, specs). */
export function DataStore(props: P) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" {...base} {...props}>
      <ellipse cx="12" cy="6" rx="7.5" ry="2.75" />
      <path d="M4.5 6v12c0 1.5 3.4 2.75 7.5 2.75s7.5-1.25 7.5-2.75V6" />
      <path d="M4.5 10c0 1.5 3.4 2.75 7.5 2.75s7.5-1.25 7.5-2.75" />
    </svg>
  );
}

export type GatewayMarker = "none" | "exclusive" | "parallel" | "inclusive";

/** Gateway: diamond with an optional marker (× exclusive, + parallel, ○ inclusive). */
export function Gateway({ marker = "none", ...props }: P & { marker?: GatewayMarker }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" {...base} {...props}>
      <path d="M12 2.5 21.5 12 12 21.5 2.5 12z" />
      {marker === "exclusive" && <path d="M9 9l6 6M15 9l-6 6" strokeWidth={2} />}
      {marker === "parallel" && <path d="M12 8v8M8 12h8" strokeWidth={2} />}
      {marker === "inclusive" && <circle cx="12" cy="12" r="3.5" strokeWidth={2} />}
    </svg>
  );
}

/** Message flow: dashed connector with open arrowhead (citations → sources). */
export function MessageFlow(props: P) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" {...base} {...props}>
      <circle cx="4" cy="12" r="1.75" />
      <path d="M6.5 12h11" strokeDasharray="2.5 2.5" />
      <path d="M16 8.5 20 12l-4 3.5" />
    </svg>
  );
}

/** The Frends Docs mark: start event → sequence flow → data object. */
export function Mark(props: P) {
  return (
    <svg viewBox="0 0 40 24" aria-hidden="true" {...base} {...props}>
      <circle cx="6" cy="12" r="4.5" />
      <path d="M10.5 12H21" />
      <path d="m18.5 9.5 3 2.5-3 2.5" />
      <path d="M24.5 4.5h7l4 4v11h-11z" />
      <path d="M31.5 4.5v4h4" />
    </svg>
  );
}
