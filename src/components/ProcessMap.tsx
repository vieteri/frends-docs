"use client";

import dagre from "@dagrejs/dagre";
import { useQuery } from "convex/react";
import {
  Controls,
  Handle,
  MarkerType,
  Position,
  ReactFlow,
  type Edge,
  type Node,
  type NodeProps,
  type ReactFlowInstance,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, type CSSProperties } from "react";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import type { MapEdge, MapNode, MapNodeKind, ProcessMapData } from "../../convex/graphMap";
import { DataStore, Skeleton, StartEvent, TimerEvent, cx } from "@/components/ui";
import type { graphMap } from "@/i18n/messages/graphMap";
import { useT } from "@/i18n/I18nProvider";

/** T043 — the drawn dependency map: a document's process or the whole archive. Layout is dagre (LR). */

type MapKey = keyof typeof graphMap.en;
type Translate = (key: MapKey, vars?: Record<string, string | number>) => string;

type FlowData = {
  kind: MapNodeKind;
  label: string;
  sublabel: string | undefined;
  focus: boolean;
  /** Schedule triggers draw the timer glyph. */
  timer: boolean;
  /** Process nodes with a document open its page on click. */
  href: string | undefined;
};
type FlowNode = Node<FlowData, MapNodeKind>;

const SIZE: Record<MapNodeKind, { width: number; height: number }> = {
  process: { width: 200, height: 64 },
  subprocess: { width: 200, height: 72 },
  trigger: { width: 140, height: 28 },
  envGroup: { width: 180, height: 48 },
  host: { width: 168, height: 28 },
  endpoint: { width: 168, height: 28 },
};

const HEIGHT = "h-80 sm:h-[420px]";
const TALL_HEIGHT = "h-[480px] sm:h-[640px]";
const EDGE_COLOR = "rgb(var(--line) / 0.45)";
/** React Flow's own colours, as tokens (its CSS reads these variables). */
const FLOW_VARS = {
  "--xy-background-color-default": "rgb(var(--surface))",
  "--xy-attribution-background-color-default": "rgb(var(--surface) / 0.8)",
  "--xy-controls-button-background-color-default": "rgb(var(--surface))",
  "--xy-controls-button-background-color-hover-default": "rgb(var(--panel))",
  "--xy-controls-button-color-default": "rgb(var(--ink-2))",
  "--xy-controls-button-color-hover-default": "rgb(var(--ink))",
  "--xy-controls-button-border-color-default": "rgb(var(--line) / 0.3)",
} as CSSProperties;

const KIND_KEY: Record<MapNodeKind, MapKey> = {
  process: "kindProcess",
  subprocess: "kindSubprocess",
  trigger: "kindTrigger",
  envGroup: "kindEnvGroup",
  host: "kindHost",
  endpoint: "kindEndpoint",
};

/** Trigger kinds from the node id (`…|trigger:schedule`), so localisation does not depend on the English label. */
const TRIGGER_KEYS: Record<string, MapKey> = {
  manual: "triggerManual",
  schedule: "triggerSchedule",
  http: "triggerHttp",
  httpapi: "triggerHttpApi",
  servicebus: "triggerServiceBus",
};

function triggerKindOf(node: MapNode): string {
  const key = node.id.slice(node.id.lastIndexOf("|") + 1);
  return key.replace(/^trigger:/, "");
}

/** Ports are only for the edges to attach to; they are invisible and not interactive. */
const HIDDEN_PORT = { opacity: 0, pointerEvents: "none" } as CSSProperties;

function Ports() {
  return (
    <>
      <Handle type="target" position={Position.Left} style={HIDDEN_PORT} isConnectable={false} />
      <Handle type="source" position={Position.Right} style={HIDDEN_PORT} isConnectable={false} />
    </>
  );
}

/** BPMN task: rounded box, a thicker flow stroke for the document's own process. */
function ProcessNode({ data }: NodeProps<FlowNode>) {
  return (
    <div
      className={cx(
        "flex h-full w-full items-center justify-center rounded-[12px] bg-surface px-3 py-1 text-center text-[13px] font-semibold text-ink",
        data.focus ? "border-[3px] border-flow" : "border-[1.5px] border-ink/70",
        data.href && "cursor-pointer",
      )}
    >
      <span className="line-clamp-3 break-words">{data.label}</span>
      <Ports />
    </div>
  );
}

/** BPMN collapsed subprocess: dashed task box with the "+" marker at the bottom centre. */
function SubprocessNode({ data }: NodeProps<FlowNode>) {
  return (
    <div className="relative flex h-full w-full items-center justify-center rounded-[12px] border-[1.5px] border-dashed border-ink/40 bg-surface px-3 pb-5 pt-1.5 text-center text-[13px] font-semibold text-ink">
      <span className="line-clamp-2 break-words leading-[18px]">{data.label}</span>
      <svg
        viewBox="0 0 12 12"
        aria-hidden="true"
        fill="none"
        stroke="currentColor"
        strokeWidth={1.25}
        className="absolute bottom-1.5 left-1/2 h-3 w-3 -translate-x-1/2"
      >
        <rect x="0.5" y="0.5" width="11" height="11" rx="1" />
        <path d="M6 3v6M3 6h6" />
      </svg>
      <Ports />
    </div>
  );
}

/** BPMN start event (a timer for schedules), with its label beside it. */
function TriggerNode({ data }: NodeProps<FlowNode>) {
  const Glyph = data.timer ? TimerEvent : StartEvent;
  return (
    <div className="flex h-full w-full items-center gap-2 text-[12px] text-ink-2">
      <Glyph className="h-5 w-5 shrink-0 text-ink-2" />
      <span className="truncate">{data.label}</span>
      <Ports />
    </div>
  );
}

/** Data store glyph, label in mono, the group as the sublabel when a confirmed name is drawn. */
function EnvGroupNode({ data }: NodeProps<FlowNode>) {
  return (
    <div className="flex h-full w-full items-center gap-2 rounded-control border border-line/70 bg-panel px-2.5 text-left">
      <DataStore className="h-5 w-5 shrink-0 text-ink-2" />
      <span className="min-w-0">
        <span className="block truncate font-mono text-[12px] text-ink">{data.label}</span>
        {data.sublabel && <span className="block truncate text-[11px] text-ink-3">{data.sublabel}</span>}
      </span>
      <Ports />
    </div>
  );
}

function HostNode({ data }: NodeProps<FlowNode>) {
  return (
    <div className="flex h-full w-full items-center justify-center rounded-full border border-line/70 bg-panel px-3 font-mono text-[12px] text-ink-2">
      <span className="truncate">{data.label}</span>
      <Ports />
    </div>
  );
}

function EndpointNode({ data }: NodeProps<FlowNode>) {
  return (
    <div className="flex h-full w-full items-center justify-center rounded-control border border-line/70 bg-panel px-2.5 font-mono text-[12px] text-ink">
      <span className="truncate">{data.label}</span>
      <Ports />
    </div>
  );
}

// Module scope: React Flow keeps the same component identities between renders.
const NODE_TYPES = {
  process: ProcessNode,
  subprocess: SubprocessNode,
  trigger: TriggerNode,
  envGroup: EnvGroupNode,
  host: HostNode,
  endpoint: EndpointNode,
};

function triggerText(node: MapNode, t: Translate): string {
  const key = TRIGGER_KEYS[triggerKindOf(node)];
  return key ? t(key) : node.label;
}

/**
 * The archive map leaves out environment groups only one integration uses (process-specific
 * settings); they show on that document's own map. Shared groups are what the archive map is for.
 */
function withoutSingleUseGroups(data: ProcessMapData): ProcessMapData {
  const users = new Map<string, number>();
  for (const e of data.edges) users.set(e.target, (users.get(e.target) ?? 0) + 1);
  const drop = new Set(data.nodes.filter((n) => n.kind === "envGroup" && (users.get(n.id) ?? 0) < 2).map((n) => n.id));
  return {
    ...data,
    nodes: data.nodes.filter((n) => !drop.has(n.id)),
    edges: data.edges.filter((e) => !drop.has(e.source) && !drop.has(e.target)),
  };
}

/** Readable start: fit when the whole map stays legible, else start top-left at a reading zoom. */
const MIN_READABLE_ZOOM = 0.6;
async function openViewport(instance: ReactFlowInstance<FlowNode, Edge>, nodes: FlowNode[]): Promise<void> {
  const el = document.querySelector<HTMLElement>(".react-flow");
  if (!el || nodes.length === 0) return;
  const maxX = Math.max(...nodes.map((n) => n.position.x + (n.width ?? 0)));
  const maxY = Math.max(...nodes.map((n) => n.position.y + (n.height ?? 0)));
  const fit = Math.min(el.clientWidth / (maxX + 48), el.clientHeight / (maxY + 48), 1);
  if (fit >= MIN_READABLE_ZOOM) await instance.fitView({ padding: 0.08 });
  else await instance.setViewport({ x: 24, y: 24, zoom: Math.min(0.85, el.clientWidth / (maxX + 48)) });
}

/** Positions the nodes with dagre (left to right) and turns the map into React Flow nodes and edges. */
function toFlow(data: ProcessMapData, focusId: string | undefined, t: Translate): { nodes: FlowNode[]; edges: Edge[] } {
  const graph = new dagre.graphlib.Graph();
  graph.setGraph({ rankdir: "LR", nodesep: 24, ranksep: 140 });
  // dagre writes layout points onto each edge's label object; without a default it crashes.
  graph.setDefaultEdgeLabel(() => ({}));
  // dagre writes x/y into the label object, so each node needs its own copy.
  for (const n of data.nodes) graph.setNode(n.id, { ...SIZE[n.kind] });
  const ids = new Set(data.nodes.map((n) => n.id));
  // Data flows from the system into the process when the process reads: draw (and rank) it that way,
  // so systems that are read from sit left of the process and those it writes to sit right.
  const edges = data.edges
    .filter((e) => e.source !== e.target && ids.has(e.source) && ids.has(e.target))
    .map((e) => (e.direction === "reads" ? { ...e, source: e.target, target: e.source } : e));
  for (const e of edges) graph.setEdge(e.source, e.target);
  dagre.layout(graph);

  const nodes: FlowNode[] = data.nodes.map((n) => {
    const at = graph.node(n.id);
    const { width, height } = SIZE[n.kind];
    const label =
      n.kind === "trigger" ? triggerText(n, t) : n.label === "GlobalErrorHandler" ? t("globalErrorHandler") : n.label;
    const href = n.kind === "process" && n.documentId ? `/documents/${encodeURIComponent(n.label)}` : undefined;
    return {
      id: n.id,
      type: n.kind,
      position: { x: at.x - width / 2, y: at.y - height / 2 },
      width,
      height,
      draggable: false,
      connectable: false,
      data: {
        kind: n.kind,
        label,
        sublabel: n.sublabel,
        focus: n.id === focusId,
        timer: n.kind === "trigger" && triggerKindOf(n) === "schedule",
        href,
      },
    };
  });

  return { nodes, edges: edges.map(toFlowEdge) };
}

function toFlowEdge(e: MapEdge): Edge {
  return {
    id: e.id,
    source: e.source,
    target: e.target,
    // Bezier edges stay distinguishable where many share a column; stepped ones merge into one trunk.
    type: "default",
    style: {
      stroke: EDGE_COLOR,
      strokeWidth: 1.5,
      ...(e.rel === "ERROR_HANDLER" ? { strokeDasharray: "6 4" } : {}),
    },
    markerEnd: { type: MarkerType.ArrowClosed, color: EDGE_COLOR },
    // Reads and writes: an arrow at both ends.
    ...(e.direction === "both" ? { markerStart: { type: MarkerType.ArrowClosed, color: EDGE_COLOR } } : {}),
  };
}

/** What the integration does with a system node, in words, for the node list read by screen readers. */
function directionNotes(data: ProcessMapData, t: Translate): Map<string, string> {
  const flow = new Map<string, { reads: boolean; writes: boolean }>();
  for (const e of data.edges) {
    if (!e.direction || e.direction === "unknown") continue;
    const seen = flow.get(e.target) ?? { reads: false, writes: false };
    if (e.direction !== "writes") seen.reads = true;
    if (e.direction !== "reads") seen.writes = true;
    flow.set(e.target, seen);
  }
  return new Map(
    [...flow].map(([id, { reads, writes }]) => [id, reads && writes ? t("readAndWritten") : reads ? t("readFrom") : t("writtenTo")]),
  );
}

export function ProcessMap({
  documentId,
  className,
  tall = false,
}: {
  documentId?: Id<"documents"> | undefined;
  className?: string | undefined;
  /** The whole-archive map gets more room. */
  tall?: boolean | undefined;
}) {
  const height = tall ? TALL_HEIGHT : HEIGHT;
  const t = useT("graphMap");
  const router = useRouter();
  const data = useQuery(api.graphMap.map, documentId ? { documentId } : {});
  const flow = useMemo(
    () => (data ? toFlow(documentId ? data : withoutSingleUseGroups(data), documentId ? focusIdOf(data) : undefined, t) : null),
    [data, documentId, t],
  );

  if (data === undefined || flow === null) {
    return <Skeleton className={cx("w-full rounded-control", height, className)} />;
  }
  if (data.nodes.length === 0) {
    return <p className={cx("text-[13px] text-ink-3", className)}>{t("empty")}</p>;
  }

  const processes = data.nodes.filter((n) => n.kind === "process" || n.kind === "subprocess").length;
  const systems = data.nodes.filter((n) => n.kind === "envGroup").length;
  const notes = directionNotes(data, t);

  return (
    <div className={cx("min-w-0", className)}>
      <div
        role="img"
        aria-label={t("ariaLabel", { processes, systems })}
        className={cx("w-full overflow-hidden rounded-control border border-hairline bg-surface", height)}
        style={FLOW_VARS}
      >
        <ReactFlow
          key={documentId ?? "archive"}
          nodes={flow.nodes}
          edges={flow.edges}
          nodeTypes={NODE_TYPES}
          minZoom={0.1}
          onInit={(instance) => void openViewport(instance, flow.nodes)}
          style={{ background: "rgb(var(--surface))" }}
          nodesDraggable={false}
          nodesConnectable={false}
          elementsSelectable
          panOnScroll={false}
          zoomOnScroll={false}
          zoomOnPinch
          onNodeClick={(_event, node) => {
            if (node.data.href) router.push(node.data.href);
          }}
        >
          <Controls showInteractive={false} />
        </ReactFlow>
      </div>

      {/* Outside the role="img" box, so the links stay reachable by keyboard and screen readers. */}
      <ul className="sr-only" aria-label={t("listLabel")}>
        {flow.nodes.map((n) => {
          const kind = t(KIND_KEY[n.data.kind]);
          const note = n.id === focusIdOf(data) ? ` (${t("thisDocument")})` : "";
          const flow = notes.get(n.id);
          return (
            <li key={n.id}>
              {n.data.href ? <Link href={n.data.href}>{n.data.label}</Link> : n.data.label}
              {` — ${kind}${note}${flow ? `, ${flow}` : ""}`}
            </li>
          );
        })}
      </ul>

      {!documentId && <p className="mt-2 text-[12px] text-ink-3">{t("archiveNote")}</p>}
      {data.truncated && <p className="mt-2 text-[12px] text-ink-3">{t("truncated")}</p>}
    </div>
  );
}

/** The document's own process node (ego map only). */
function focusIdOf(data: ProcessMapData): string | undefined {
  return data.nodes.find((n) => n.focus)?.id;
}
