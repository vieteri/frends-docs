"use client";

/**
 * Connections (T038) — the archive's dependency graph as impact lists. Two lanes, like APIs:
 * a list of dependencies of one kind (environment groups, shared subprocesses, external hosts,
 * exposed endpoints) and, for the selected one, the processes that use it directly and those
 * affected through a subprocess. Read deterministically from the process exports. Environment
 * groups also carry a system name (T042): suggested by Claude, confirmed or renamed by a person.
 */
import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react";
import Link from "next/link";
import { useAction, useMutation, useQuery } from "convex/react";
import { ShareIcon } from "@heroicons/react/24/outline";
import { RequireAuth } from "@/components/RequireAuth";
import { ProcessMap } from "@/components/ProcessMap";
import { GroupLabel, subprocessLabel } from "@/components/ConnectionsPanel";
import { SystemName, useSystemNames } from "@/components/SystemName";
import {
  Button,
  DataObject,
  DataStore,
  EmptyState,
  Field,
  Input,
  Notice,
  Page,
  PageHeader,
  Segmented,
  SkeletonRows,
  TaskBox,
  cx,
  rowListClass,
} from "@/components/ui";
import { useT } from "@/i18n/I18nProvider";
import { useErrorMessage } from "@/lib/useErrorMessage";
import { api } from "../../../convex/_generated/api";
import type { ImpactEntry, LinkedDoc } from "../../../convex/graph";
import type { GraphSystem } from "../../../convex/graphSystems";

type T = ReturnType<typeof useT<"graph">>;
type Kind = "envGroups" | "subprocesses" | "hosts" | "endpoints";

const KINDS: Array<{
  value: Kind;
  labelKey: "tabEnvGroups" | "tabSubprocesses" | "tabHosts" | "tabEndpoints";
}> = [
  { value: "envGroups", labelKey: "tabEnvGroups" },
  { value: "subprocesses", labelKey: "tabSubprocesses" },
  { value: "hosts", labelKey: "tabHosts" },
  { value: "endpoints", labelKey: "tabEndpoints" },
];

export default function ConnectionsPage() {
  return (
    <RequireAuth>
      <ConnectionsView />
    </RequireAuth>
  );
}

function ConnectionsView() {
  const t = useT("graph");
  const tc = useT("common");
  const data = useQuery(api.graph.overview, {});
  const systems = useSystemNames();
  const [view, setView] = useState<"lists" | "map">("lists");
  const [kind, setKind] = useState<Kind>("envGroups");
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState<string | null>(null);

  const entries = useMemo(() => {
    if (!data) return [];
    const q = query.trim().toLowerCase();
    return data[kind]
      .map((e) =>
        kind === "subprocesses"
          ? { ...e, label: subprocessLabel(e.label, t) }
          : e,
      )
      .filter(
        (e) =>
          !q ||
          e.label.toLowerCase().includes(q) ||
          (kind === "envGroups" &&
            (systems.get(e.label)?.name ?? "").toLowerCase().includes(q)),
      );
  }, [data, kind, query, t, systems]);
  const selected = entries.find((e) => e.key === picked) ?? entries[0] ?? null;

  return (
    <Page>
      <PageHeader
        title={t("pageTitle")}
        description={t("pageDescription")}
        meta={
          data && data.totals.processes > 0 ? (
            <span className="text-sm text-ink-3">
              {t("totals", {
                processes: data.totals.processes,
                documents: data.totals.documents,
              })}
            </span>
          ) : undefined
        }
      />

      {data === undefined ? (
        <div role="status" aria-label={tc("loading")}>
          <SkeletonRows rows={5} />
        </div>
      ) : data.totals.edges === 0 ? (
        <EmptyState
          icon={<DataStore />}
          title={t("overviewEmptyTitle")}
          body={t("overviewEmptyBody")}
        />
      ) : (
        <div className="space-y-4">
          {data.truncated && <Notice tone="warning">{t("truncated")}</Notice>}
          <Segmented
            label={t("viewLabel")}
            options={[
              { value: "lists", label: t("viewLists") },
              { value: "map", label: t("viewMap") },
            ]}
            value={view}
            onChange={setView}
          />
          {view === "map" ? (
            <TaskBox title={t("mapTitle")} icon={<ShareIcon />}>
              <ProcessMap tall />
            </TaskBox>
          ) : (
            <>
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="-mx-4 overflow-x-auto whitespace-nowrap px-4 sm:mx-0 sm:px-0">
                  <Segmented
                    label={t("pageTitle")}
                    options={KINDS.map((k) => ({
                      value: k.value,
                      label: `${t(k.labelKey)} (${data[k.value].length})`,
                    }))}
                    value={kind}
                    onChange={(v) => {
                      setKind(v);
                      setPicked(null);
                    }}
                  />
                </div>
                <Input
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder={t("searchPlaceholder")}
                  aria-label={t("searchLabel")}
                  className="sm:max-w-xs"
                />
              </div>

              <div className="grid grid-cols-1 gap-6 lg:grid-cols-[20rem_minmax(0,1fr)] lg:gap-8">
                <div className="space-y-3 lg:self-start">
                  {kind === "envGroups" && <SuggestNames t={t} />}
                  {entries.length === 0 ? (
                    <p className="text-sm text-ink-2">
                      {query ? t("noMatch", { query }) : t("nothingHere")}
                    </p>
                  ) : (
                    <ul className={rowListClass}>
                      {entries.map((e) => (
                        <EntryRow
                          key={e.key}
                          entry={e}
                          kind={kind}
                          system={
                            kind === "envGroups"
                              ? systems.get(e.label)
                              : undefined
                          }
                          selected={e.key === selected?.key}
                          onPick={() => {
                            setPicked(e.key);
                            // Stacked lanes (below lg): bring the impact lane into view.
                            if (
                              !window.matchMedia("(min-width: 1024px)").matches
                            ) {
                              requestAnimationFrame(() =>
                                document
                                  .getElementById("impact-lane")
                                  ?.scrollIntoView({
                                    behavior: "smooth",
                                    block: "start",
                                  }),
                              );
                            }
                          }}
                          t={t}
                        />
                      ))}
                    </ul>
                  )}
                </div>

                {selected ? (
                  <Impact
                    entry={selected}
                    kind={kind}
                    system={
                      kind === "envGroups"
                        ? systems.get(selected.label)
                        : undefined
                    }
                    t={t}
                  />
                ) : (
                  <div className="hidden lg:block" />
                )}
              </div>
            </>
          )}
        </div>
      )}
    </Page>
  );
}

/** One row of the list, on the canvas: the name and its count on one line, then the rest. */
function EntryRow({
  entry,
  kind,
  system,
  selected,
  onPick,
  t,
}: {
  entry: ImpactEntry;
  kind: Kind;
  system: GraphSystem | undefined;
  selected: boolean;
  onPick: () => void;
  t: T;
}) {
  const count = entry.direct.length + entry.indirect.length;
  const countText = count === 1 ? t("usedByOne") : t("usedByCount", { count });
  return (
    <li>
      <button
        type="button"
        onClick={onPick}
        aria-current={selected ? "true" : undefined}
        className={cx(
          "relative w-full px-3 py-2.5 text-left transition-colors duration-200 sm:px-4",
          selected ? "rounded-control bg-flow-soft text-ink" : "hover:bg-panel",
        )}
      >
        {kind === "envGroups" ? (
          <GroupLabel group={entry.label} system={system}>
            <span className="text-xs text-ink-3">{countText}</span>
          </GroupLabel>
        ) : (
          <span className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
            <span
              className={cx(
                "min-w-0 break-all text-sm text-ink",
                kind === "subprocesses"
                  ? "font-medium"
                  : "font-mono font-semibold",
              )}
            >
              {entry.label}
            </span>
            <span className="text-xs text-ink-3">{countText}</span>
          </span>
        )}
      </button>
    </li>
  );
}

function Impact({
  entry,
  kind,
  system,
  t,
}: {
  entry: ImpactEntry;
  kind: Kind;
  system: GraphSystem | undefined;
  t: T;
}) {
  return (
    <TaskBox
      title={
        kind === "envGroups" ? (
          // A suggestion is shown in the editor below, with its Confirm action, not in the title.
          <SystemName
            group={entry.label}
            system={system?.status === "confirmed" ? system : undefined}
          />
        ) : (
          <span
            className={cx("break-all", kind !== "subprocesses" && "font-mono")}
          >
            {entry.label}
          </span>
        )
      }
      id="impact-lane"
      icon={<ShareIcon />}
      className="scroll-mt-20 lg:sticky lg:top-24 lg:max-h-[calc(100vh-7rem)] lg:self-start lg:overflow-y-auto"
    >
      <div className="space-y-5 text-sm">
        {kind === "envGroups" && (
          <SystemEditor
            key={entry.key}
            group={entry.label}
            system={system}
            t={t}
          />
        )}

        {entry.resolved.length > 0 && (
          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
            <span className="text-ink-3">{t("documentedAs")}:</span>
            {entry.resolved.map((d) => (
              <DocLink key={d.documentId} doc={d} />
            ))}
          </div>
        )}

        <section>
          <h3 className="mb-2 text-sm font-semibold text-ink">
            {t("direct")}{" "}
            <span className="font-normal text-ink-3">
              ({entry.direct.length})
            </span>
          </h3>
          <ul className={rowListClass}>
            {entry.direct.map((d) => (
              <li key={d.documentId} className="flex items-start gap-3 py-2.5">
                <DataObject className="mt-0.5 h-4 w-4 shrink-0 text-ink-3" />
                <div className="min-w-0 space-y-1">
                  <DocLink doc={d} />
                  {d.detail.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {d.detail.map((x) => (
                        <code
                          key={x}
                          className={cx(
                            "rounded-chip bg-panel px-1.5 py-0.5 text-xs text-ink-3",
                            kind === "envGroups" && "font-mono",
                          )}
                        >
                          {kind === "envGroups"
                            ? x.slice(entry.label.length + 1)
                            : x}
                        </code>
                      ))}
                    </div>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </section>

        {entry.indirect.length > 0 && (
          <section>
            <h3 className="mb-2 text-sm font-semibold text-ink">
              {t("indirect")}{" "}
              <span className="font-normal text-ink-3">
                ({entry.indirect.length})
              </span>
            </h3>
            <ul className={rowListClass}>
              {entry.indirect.map((d) => (
                <li
                  key={d.documentId}
                  className="flex items-start gap-3 py-2.5"
                >
                  <DataObject className="mt-0.5 h-4 w-4 shrink-0 text-ink-3" />
                  <div className="min-w-0">
                    <DocLink doc={d} />
                    <div className="text-xs text-ink-3">
                      {t("via", { name: d.via })}
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </TaskBox>
  );
}

/** "Suggest system names": one Claude call for every group without a confirmed name. */
function SuggestNames({ t }: { t: T }) {
  const suggest = useAction(api.graphSystems.suggest);
  const errorMessage = useErrorMessage();
  const hintId = useId();
  const [running, setRunning] = useState(false);
  const [suggested, setSuggested] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function run() {
    setRunning(true);
    setError(null);
    setSuggested(null);
    try {
      setSuggested((await suggest({})).suggested);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setRunning(false);
    }
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <Button
          variant="secondary"
          size="sm"
          loading={running}
          aria-describedby={hintId}
          onClick={() => void run()}
        >
          {running ? t("suggesting") : t("suggestNames")}
        </Button>
        <span
          id={hintId}
          className="min-w-0 text-xs text-ink-3"
          aria-live="polite"
        >
          {suggested === null
            ? t("suggestHint")
            : suggested === 0
              ? t("suggestNone")
              : t("suggestDone", { count: suggested })}
        </span>
      </div>
      {error && (
        <Notice tone="error" title={t("suggestFailed")}>
          {error}
        </Notice>
      )}
    </div>
  );
}

/** The system name of the selected group: current name and status, then Confirm / Rename / Reset. */
function SystemEditor({
  group,
  system,
  t,
}: {
  group: string;
  system: GraphSystem | undefined;
  t: T;
}) {
  const tc = useT("common");
  const errorMessage = useErrorMessage();
  const confirmName = useMutation(api.graphSystems.confirm);
  const resetName = useMutation(api.graphSystems.reject);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState<"confirm" | "save" | "reset" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (editing) inputRef.current?.focus();
  }, [editing]);

  async function run(
    action: "confirm" | "save" | "reset",
    fn: () => Promise<unknown>,
  ): Promise<boolean> {
    setBusy(action);
    setError(null);
    try {
      await fn();
      return true;
    } catch (e) {
      setError(errorMessage(e));
      return false;
    } finally {
      setBusy(null);
    }
  }

  function startEditing() {
    setDraft(system?.name ?? "");
    setError(null);
    setEditing(true);
  }

  function cancel() {
    setEditing(false);
    setError(null);
  }

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (await run("save", () => confirmName({ group, name: draft })))
      setEditing(false);
  }

  const status = !system
    ? t("systemNone")
    : system.status === "suggested"
      ? system.name
        ? t("systemSuggested", { name: system.name })
        : t("systemSuggestedProcess")
      : system.name
        ? t("systemConfirmed", { name: system.name })
        : t("systemConfirmedProcess");

  return (
    <section>
      <h3 className="mb-2 text-sm font-semibold text-ink">
        {t("systemHeading")}
      </h3>
      {editing ? (
        <form onSubmit={(e) => void onSubmit(e)} className="space-y-3">
          <Field label={t("systemName")} hint={t("systemNameHint")}>
            {({ id, describedBy }) => (
              <Input
                id={id}
                ref={inputRef}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") cancel();
                }}
                placeholder={t("systemNamePlaceholder")}
                maxLength={80} // as the server's MAX_NAME_CHARS
                aria-describedby={describedBy}
                autoComplete="off"
              />
            )}
          </Field>
          <div className="flex flex-wrap gap-2">
            <Button
              type="submit"
              variant="secondary"
              size="sm"
              loading={busy === "save"}
            >
              {busy === "save" ? tc("saving") : tc("save")}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={cancel}
              disabled={busy === "save"}
            >
              {tc("cancel")}
            </Button>
          </div>
        </form>
      ) : (
        <div className="space-y-2">
          <p className="break-words text-ink">{status}</p>
          {system?.evidence && (
            <p className="break-words text-xs text-ink-3">
              {t("systemEvidence", { text: system.evidence })}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-2">
            {system?.status === "suggested" && (
              <Button
                variant="secondary"
                size="sm"
                loading={busy === "confirm"}
                disabled={busy !== null}
                onClick={() =>
                  void run("confirm", () =>
                    confirmName({ group, name: system.name }),
                  )
                }
              >
                {busy === "confirm"
                  ? t("systemConfirming")
                  : t("systemConfirm")}
              </Button>
            )}
            <Button
              variant={system ? "ghost" : "secondary"}
              size="sm"
              disabled={busy !== null}
              onClick={startEditing}
            >
              {system ? t("systemRename") : t("systemSetName")}
            </Button>
            {system && (
              <Button
                variant="ghost"
                size="sm"
                loading={busy === "reset"}
                disabled={busy !== null}
                onClick={() => void run("reset", () => resetName({ group }))}
              >
                {busy === "reset" ? t("systemResetting") : t("systemReset")}
              </Button>
            )}
          </div>
        </div>
      )}
      {error && (
        <Notice tone="error" title={t("systemFailed")} className="mt-3">
          {error}
        </Notice>
      )}
    </section>
  );
}

function DocLink({ doc }: { doc: LinkedDoc }) {
  return (
    <Link
      href={`/documents/${encodeURIComponent(doc.name)}`}
      className="break-words font-medium text-flow underline-offset-4 hover:underline"
    >
      {doc.name}
    </Link>
  );
}
