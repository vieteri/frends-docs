"use client";

/**
 * Connections of one document (T037), read deterministically from its process export:
 * triggers, twins, callers, subprocesses, outbound calls and environment groups, each with
 * links to the other archived processes that share the same dependency.
 * One TaskBox; groups are separated by hairline rules (Rows Not Boxes).
 */
import Link from "next/link";
import { useQuery } from "convex/react";
import { ShareIcon } from "@heroicons/react/24/outline";
import { SystemName, useSystemNames } from "@/components/SystemName";
import {
  DataObject,
  EmptyState,
  Skeleton,
  StartEvent,
  TaskBox,
  TimerEvent,
  cx,
} from "@/components/ui";
import { useT } from "@/i18n/I18nProvider";
import { ProcessMap } from "@/components/ProcessMap";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import type {
  ConnectionEdge,
  DocumentConnections,
  LinkedDoc,
} from "../../convex/graph";
import type { GraphSystem } from "../../convex/graphSystems";

type T = ReturnType<typeof useT<"graph">>;
type Ok = Extract<DocumentConnections, { status: "ok" }>;

/** Which way data moves on an outbound call, in words ("Reads from" the system, "Writes to" it). */
const DIRECTION_KEY: Record<NonNullable<ConnectionEdge["direction"]>, Parameters<T>[0]> = {
  reads: "dirReads",
  writes: "dirWrites",
  both: "dirBoth",
  unknown: "dirUnknown",
};

export function ConnectionsPanel({
  documentId,
}: {
  documentId: Id<"documents">;
}) {
  const t = useT("graph");
  const data = useQuery(api.graph.forDocument, { documentId });

  return (
    <TaskBox
      title={t("panelTitle")}
      icon={<ShareIcon />}
      actions={
        <Link
          href="/connections"
          className="text-sm font-medium text-flow underline-offset-4 hover:underline"
        >
          {t("openOverview")}
        </Link>
      }
    >
      {data === undefined ? (
        <div role="status" className="space-y-3">
          <Skeleton className="h-4 w-1/3" />
          <Skeleton className="h-4 w-2/3" />
          <Skeleton className="h-4 w-1/2" />
        </div>
      ) : data.status === "empty" ? (
        <EmptyState
          icon={<DataObject />}
          title={t("emptyTitle")}
          body={t("emptyBody")}
        />
      ) : (
        <Connections data={data} documentId={documentId} t={t} />
      )}
    </TaskBox>
  );
}

function Connections({ data, documentId, t }: { data: Ok; documentId: Id<"documents">; t: T }) {
  const by = (...rels: ConnectionEdge["rel"][]) =>
    data.edges.filter((e) => rels.includes(e.rel));
  const triggers = by("TRIGGERED_BY");
  const exposes = by("EXPOSES");
  const subprocesses = by("CALLS_SUBPROCESS", "ERROR_HANDLER");
  const outbound = by("CALLS_HTTP", "CALLS_SFTP");
  const groups = by("USES_ENV_GROUP");
  const vars = by("USES_ENV");
  const systems = useSystemNames();

  return (
    <div className="space-y-5 text-sm">
      <p className="text-ink-3">{t("panelSource")}</p>
      <ProcessMap documentId={documentId} />

      {(triggers.length > 0 || exposes.length > 0) && (
        <Group title={t("startedBy")}>
          <ul className="space-y-2">
            {triggers.map((e) => (
              <li
                key={e.toKey}
                className="flex flex-wrap items-center gap-x-2 gap-y-1"
              >
                {e.toKey === "trigger:schedule" ? (
                  <TimerEvent className="h-4 w-4 shrink-0 text-ink-2" />
                ) : (
                  <StartEvent className="h-4 w-4 shrink-0 text-ink-2" />
                )}
                <span className="font-medium text-ink">
                  {triggerLabel(e.toLabel, t)}
                </span>
                {uniqueDetails(e).map((d) => (
                  <code
                    key={d}
                    className="rounded-chip bg-panel px-1.5 py-0.5 font-mono text-xs text-ink-2"
                  >
                    {e.toLabel === "ScheduleTrigger" ? scheduleText(d, t) : d}
                  </code>
                ))}
              </li>
            ))}
            {exposes.map((e) => (
              <li
                key={e.toKey}
                className="flex flex-wrap items-center gap-x-2 gap-y-1 pl-6"
              >
                <span className="text-ink-2">{t("exposes")}</span>
                <code className="break-all font-mono text-xs text-ink">
                  {e.toLabel}
                </code>
                <AlsoUsedBy docs={e.alsoUsedBy} t={t} />
              </li>
            ))}
          </ul>
        </Group>
      )}

      {data.twins.length > 0 && (
        <Group title={t("alsoDocumentedAs")}>
          <DocLinks docs={data.twins} />
        </Group>
      )}

      {data.calledBy.length > 0 && (
        <Group title={t("calledBy")}>
          <ul className="space-y-1.5">
            {data.calledBy.map((c) => (
              <li
                key={`${c.documentId}-${c.rel}`}
                className="flex flex-wrap items-center gap-x-2"
              >
                <DocLink doc={c} />
                {c.rel === "ERROR_HANDLER" && <Tag>{t("errorHandler")}</Tag>}
              </li>
            ))}
          </ul>
        </Group>
      )}

      {subprocesses.length > 0 && (
        <Group title={t("subprocesses")}>
          <ul className="divide-y divide-hairline">
            {subprocesses.map((e) => (
              <li
                key={`${e.rel}-${e.toKey}`}
                className="space-y-1 py-2.5 first:pt-0 last:pb-0"
              >
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  {e.resolved[0] ? (
                    <DocLink doc={e.resolved[0]} />
                  ) : (
                    <>
                      <span className="font-medium text-ink">{subprocessLabel(e.toLabel, t)}</span>
                      <span className="text-ink-3">· {t("notInArchive")}</span>
                    </>
                  )}
                  {e.rel === "ERROR_HANDLER" && e.toLabel !== GLOBAL_ERROR_HANDLER && <Tag>{t("errorHandler")}</Tag>}
                </div>
                <AlsoUsedBy docs={e.alsoUsedBy} t={t} />
              </li>
            ))}
          </ul>
        </Group>
      )}

      {outbound.length > 0 && (
        <Group title={t("outbound")}>
          <ul className="divide-y divide-hairline">
            {outbound.map((e) => (
              <li
                key={`${e.rel}-${e.toKey}`}
                className="space-y-1 py-2.5 first:pt-0 last:pb-0"
              >
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <Tag>
                    {e.rel === "CALLS_SFTP" ? t("viaSftp") : t("viaHttp")}
                  </Tag>
                  <span className="text-ink-2">
                    {t(DIRECTION_KEY[e.direction ?? "unknown"])}
                  </span>
                  {e.toType === "dynamic" ? (
                    <span className="text-ink-2">{t("dynamicTarget")}</span>
                  ) : (
                    <code className="break-all font-mono text-xs font-semibold text-ink">
                      {e.toLabel}
                    </code>
                  )}
                  <span className="text-ink-3">
                    ·{" "}
                    {e.uses.length === 1
                      ? t("oneStep")
                      : t("steps", { count: e.uses.length })}
                  </span>
                </div>
                <Steps edge={e} t={t} />
                <AlsoUsedBy docs={e.alsoUsedBy} t={t} />
              </li>
            ))}
          </ul>
        </Group>
      )}

      {groups.length > 0 && (
        <Group title={t("envGroups")}>
          <ul className="divide-y divide-hairline">
            {groups.map((g) => {
              const own = vars.filter((v) => v.group === g.group);
              const name = g.group ?? g.toLabel;
              return (
                <li
                  key={g.toKey}
                  className="space-y-1.5 py-2.5 first:pt-0 last:pb-0"
                >
                  <GroupLabel group={name} system={systems.get(name)} compact />
                  <div
                    className="flex flex-wrap gap-1.5"
                    aria-label={t("variables")}
                  >
                    {own.map((v) => (
                      <code
                        key={v.toKey}
                        className="rounded-chip bg-panel px-1.5 py-0.5 font-mono text-xs text-ink-2"
                      >
                        {v.toLabel.slice((g.group ?? "").length + 1)}
                      </code>
                    ))}
                  </div>
                  <AlsoUsedBy docs={g.alsoUsedBy} t={t} />
                </li>
              );
            })}
          </ul>
        </Group>
      )}
    </div>
  );
}

function Group({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section className="border-t border-hairline pt-4">
      <h3 className="mb-2.5 text-sm font-semibold text-ink">{title}</h3>
      {children}
    </section>
  );
}

function Tag({ children }: { children: React.ReactNode }) {
  return (
    <span className="rounded-chip border border-hairline px-1.5 py-0.5 font-mono text-xs text-ink-2">
      {children}
    </span>
  );
}

function DocLink({ doc }: { doc: LinkedDoc }) {
  return (
    <Link
      href={`/documents/${encodeURIComponent(doc.name)}`}
      className="font-medium text-flow underline-offset-4 hover:underline"
    >
      {doc.name}
    </Link>
  );
}

function DocLinks({ docs }: { docs: LinkedDoc[] }) {
  return (
    <span className="inline-flex flex-wrap gap-x-3 gap-y-1">
      {docs.map((d) => (
        <DocLink key={d.documentId} doc={d} />
      ))}
    </span>
  );
}

function AlsoUsedBy({ docs, t }: { docs: LinkedDoc[]; t: T }) {
  if (docs.length === 0) return null;
  return (
    <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1 text-sm">
      <span className="text-ink-3">{t("alsoUsedBy")}:</span>
      <DocLinks docs={docs} />
    </div>
  );
}

/** The steps behind an outbound edge, with the URL/address expression, folded by default. */
function Steps({ edge, t }: { edge: ConnectionEdge; t: T }) {
  return (
    <details className="group">
      <summary className="cursor-pointer select-none text-ink-2 hover:text-ink">
        {t("showSteps")}
      </summary>
      <ul className="mt-2 space-y-2 border-l-[1.5px] border-hairline pl-3">
        {edge.uses.map((u) => (
          <li key={u.elementId} className="min-w-0">
            <div className="text-ink">{u.elementName}</div>
            {u.detail && (
              <code
                className={cx("block break-all font-mono text-xs text-ink-3")}
              >
                {u.detail}
              </code>
            )}
          </li>
        ))}
      </ul>
    </details>
  );
}

/** Frends names every global error handler element "GlobalErrorHandler"; show it in words. */
export const GLOBAL_ERROR_HANDLER = "GlobalErrorHandler";

export function subprocessLabel(label: string, t: T): string {
  return label === GLOBAL_ERROR_HANDLER ? t("globalErrorHandler") : label;
}

/** "Daily 00:10, every 3" (extractor format) in the UI language; unknown shapes pass through. */
function scheduleText(detail: string, t: T): string {
  const m = /^(\w+) (\d{1,2}:\d{2})(?:, every (\d+))?$/.exec(detail);
  if (!m) return detail;
  const key = `cycle_${m[1]}` as Parameters<T>[0];
  const cycle = t(key) === key ? m[1]! : t(key);
  return [`${cycle} ${m[2]}`, m[3] ? t("repeatEvery", { n: m[3] }) : null].filter(Boolean).join(", ");
}

function uniqueDetails(e: ConnectionEdge): string[] {
  return [
    ...new Set(
      e.uses.map((u) => u.detail).filter((d): d is string => Boolean(d)),
    ),
  ];
}

function triggerLabel(selectedTypeId: string, t: T): string {
  const key = `trigger_${selectedTypeId}` as Parameters<T>[0];
  const label = t(key);
  return label === key ? selectedTypeId : label;
}

/**
 * An environment group's name in a list: the confirmed system name, or the group in mono, then
 * `children` (e.g. a count) on the same line. A real suggestion follows as quiet text. The generic
 * suggestion, "process settings", is stored with an empty name: it is the default, not a finding,
 * so it is not shown here. The detail panel still shows it, with its Confirm action.
 */
export function GroupLabel({
  group,
  system,
  compact = false,
  children,
}: {
  group: string;
  system: GraphSystem | undefined;
  compact?: boolean | undefined;
  children?: React.ReactNode;
}) {
  const t = useT("graph");
  const suggestion =
    system?.status === "suggested" && system.name !== "" ? system.name : null;
  return (
    <span className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
      <span className="min-w-0">
        <SystemName
          group={group}
          system={system?.status === "confirmed" ? system : undefined}
          compact={compact}
        />
      </span>
      {children}
      {suggestion !== null && (
        <span className="basis-full text-xs text-ink-3">
          {t("suggestedName", { name: suggestion })}
        </span>
      )}
    </span>
  );
}
