"use client";

/**
 * T074 — a draft process drawn as the BPMN diagram it carries (SPEC-draft-diagram S1–S4).
 * The diagram is the `bpmn` XML of the draft's single-export JSON — the same XML and layout the
 * downloaded export gives Frends — rendered by bpmn-js (bpmn.io), loaded only when a diagram opens.
 * Plain Viewer: no wheel zoom, so page scroll is never captured. Drawn 1:1 from its own bounds and
 * scrolled sideways when wider than the row. Colours are app tokens, so the theme toggle needs no
 * re-render. The bpmn.io watermark must stay fully visible (bpmn-js licence): it is pinned to the
 * frame's bottom-right corner, in the BOTTOM_ROOM strip under the diagram.
 */
import "bpmn-js/dist/assets/diagram-js.css";
import { useEffect, useRef, useState } from "react";
import { Skeleton } from "@/components/ui";
import { draftBpmnXml } from "../../convex/lib/processSkeleton";

/** Space around the diagram, in px. */
const PAD = 16;
/** Extra room under the diagram for the bpmn.io watermark (bottom right). */
const BOTTOM_ROOM = 28;
/** Activities narrower than this are drawn like Frends' icons: the label goes under the shape. */
const SMALL_ACTIVITY = 60;
const LABEL_LINE = 18;
const SVG_NS = "http://www.w3.org/2000/svg";

/**
 * Frends lays tasks out as small icons with the name underneath; bpmn-js would wrap the name inside a
 * 36px box one letter per line. For small activities, the inner label is replaced by up to two lines below.
 */
function moveSmallTaskLabels(registry: {
  getAll(): Array<{ type: string; width?: number; height?: number; businessObject?: { name?: string } }>;
  getGraphics(element: unknown): SVGElement | null;
}): void {
  for (const element of registry.getAll()) {
    const name = element.businessObject?.name?.trim() ?? "";
    if (name === "" || element.width === undefined || element.height === undefined) continue;
    if (element.width >= SMALL_ACTIVITY || !/(Task|CallActivity|SubProcess)$/.test(element.type)) continue;
    const visual = registry.getGraphics(element)?.querySelector(".djs-visual");
    if (!visual) continue;
    visual.querySelectorAll("text").forEach((node) => node.remove());
    const label = document.createElementNS(SVG_NS, "text");
    label.setAttribute("text-anchor", "middle");
    label.setAttribute("style", "fill: rgb(var(--ink)); font-size: 11px; font-family: Arial, sans-serif;");
    const words = name.split(/\s+/);
    const lines: string[] = [];
    for (const word of words) {
      const last = lines[lines.length - 1];
      if (last !== undefined && `${last} ${word}`.length <= LABEL_LINE) lines[lines.length - 1] = `${last} ${word}`;
      else lines.push(word);
    }
    const shown = lines.length > 2 ? [lines[0]!, `${lines[1]!.slice(0, LABEL_LINE - 1)}…`] : lines;
    shown.forEach((line, index) => {
      const span = document.createElementNS(SVG_NS, "tspan");
      span.setAttribute("x", String(element.width! / 2));
      span.setAttribute("y", String(element.height! + 13 + index * 13));
      span.textContent = line;
      label.appendChild(span);
    });
    const title = document.createElementNS(SVG_NS, "title");
    title.textContent = name;
    label.appendChild(title);
    visual.appendChild(label);
  }
}

type Status = "loading" | "ready" | "missing" | "failed";

export function DraftDiagram({
  processJson,
  label,
  missingText,
  failedText,
}: {
  processJson: string;
  /** Accessible name: what the diagram shows (the step list below is its text equivalent). */
  label: string;
  missingText: string;
  failedText: string;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const xml = draftBpmnXml(processJson);
  const [status, setStatus] = useState<Status>(xml ? "loading" : "missing");

  useEffect(() => {
    const host = hostRef.current;
    if (!xml || !host) {
      setStatus("missing");
      return;
    }
    let cancelled = false;
    let viewer: { destroy(): void } | null = null;
    setStatus("loading");

    void (async () => {
      try {
        const { default: Viewer } = await import("bpmn-js/lib/Viewer");
        if (cancelled) return;
        const created = new Viewer({
          container: host,
          bpmnRenderer: {
            defaultFillColor: "rgb(var(--surface))",
            defaultStrokeColor: "rgb(var(--ink))",
            defaultLabelColor: "rgb(var(--ink))",
          },
        });
        viewer = created;
        await created.importXML(xml);
        if (cancelled) return;
        moveSmallTaskLabels(
          created.get<{
            getAll(): Array<{ type: string; width?: number; height?: number; businessObject?: { name?: string } }>;
            getGraphics(element: unknown): SVGElement | null;
          }>("elementRegistry"),
        );

        const canvas = created.get<{
          viewbox(box?: { x: number; y: number; width: number; height: number }): {
            inner: { x: number; y: number; width: number; height: number };
          };
          resized(): void;
        }>("canvas");
        const inner = canvas.viewbox().inner;
        const width = Math.ceil(inner.width + 2 * PAD);
        // 26px more: labels moved under small activities sit outside the shapes' bounds.
        const height = Math.ceil(inner.height + 2 * PAD + BOTTOM_ROOM + 26);
        host.style.width = `${width}px`;
        host.style.height = `${height}px`;
        canvas.resized();
        canvas.viewbox({ x: inner.x - PAD, y: inner.y - PAD, width: host.clientWidth, height });
        setStatus("ready");
      } catch {
        if (!cancelled) setStatus("failed");
      }
    })();

    return () => {
      cancelled = true;
      viewer?.destroy();
      host.replaceChildren();
      host.style.width = "";
      host.style.height = "";
    };
  }, [xml]);

  if (status === "missing") return <p className="mt-2 text-sm text-ink-2">{missingText}</p>;

  return (
    <div className="mt-2">
      {status === "failed" && <p className="text-sm text-ink-2">{failedText}</p>}
      {status === "loading" && <Skeleton className="h-32 w-full" />}
      {/* The frame is the positioned box, the inner div scrolls: bpmn-js's container is made static so
          its watermark anchors to the frame's bottom-right corner and stays visible while scrolling. */}
      <div
        className={status === "ready" ? "relative rounded-control border-stroke border-hairline bg-surface" : "sr-only"}
        role="img"
        aria-label={label}
      >
        <div className="overflow-x-auto">
          <div ref={hostRef} className="[&_.bjs-container]:!static" />
        </div>
      </div>
    </div>
  );
}
