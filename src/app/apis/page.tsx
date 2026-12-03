"use client";

/**
 * APIs — the user's private data store of OpenAPI specs.
 * Left lane: the spec list (a data store) with each spec as a data object; the selected one is drawn as the active task.
 * Right: the selected spec's docs. Import is an inline task above; edit mode replaces both lanes.
 */
import { Suspense, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useMutation, useQuery } from "convex/react";
import { ArrowDownTrayIcon, ArrowUpTrayIcon, DocumentArrowUpIcon, PencilSquareIcon, PlusIcon, TrashIcon } from "@heroicons/react/24/outline";
import { downloadDraftBundle, safeFileName, useEndpointProcesses } from "@/components/EndpointProcess";
import ProcessImportPanel from "@/components/ProcessImportPanel";
import { MoveResultNotice, MoveToSpace, type MoveNote } from "@/components/MoveToSpace";
import { RequireAuth } from "@/components/RequireAuth";
import { StandaloneDrafts } from "@/components/StandaloneDrafts";
import SwaggerImport from "@/components/SwaggerImport";
import SwaggerEditor, { SpecDocs, extractEndpoints, type DocEndpoint, type SpecView } from "@/components/SwaggerEditor";
import { showError, showSuccess } from "@/components/Toast";
import {
  Button,
  DataObject,
  DataStore,
  EmptyState,
  FlowSteps,
  Notice,
  Page,
  PageHeader,
  Skeleton,
  SkeletonRows,
  StatusGateway,
  TaskBox,
  cx,
  type FlowStep,
  type Status,
} from "@/components/ui";
import { useT } from "@/i18n/I18nProvider";
import { useErrorMessage } from "@/lib/useErrorMessage";
import { api } from "../../../convex/_generated/api";
import type { Doc, Id } from "../../../convex/_generated/dataModel";

type IndexStatus = Doc<"specs">["indexStatus"];
type T = ReturnType<typeof useT<"apis">>;

/** A saved spec as the page shows it: the stored JSON text is parsed once, here. */
interface SavedSpec extends SpecView {
  indexStatus: IndexStatus;
  indexError?: string | undefined;
}

/** Saves validate the JSON, so this only falls back for corrupt rows: they show as empty. */
function parseSpecText(text: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(text);
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function toSavedSpec(doc: Doc<"specs">): SavedSpec {
  return {
    id: doc._id,
    specName: doc.specName,
    specVersion: doc.specVersion,
    fullSpec: parseSpecText(doc.fullSpec),
    indexStatus: doc.indexStatus,
    indexError: doc.indexError,
  };
}

const INDEX_STATUS: Record<IndexStatus, Status> = {
  pending: "pending",
  indexed: "indexed",
  error: "error",
};

function endpointCount(n: number, t: T): string {
  return n === 1 ? t("endpointOne") : t("endpointMany", { count: n });
}

export default function ApisPage() {
  // useSearchParams (?spec=) needs a Suspense boundary, like the Generate page.
  return (
    <Suspense
      fallback={
        <Page>
          <SkeletonRows rows={3} />
        </Page>
      }
    >
      <RequireAuth>
        <ApisWorkspace />
      </RequireAuth>
    </Suspense>
  );
}

/** Mounted only for signed-in users (RequireAuth), so its Convex hooks never run signed out. */
function ApisWorkspace() {
  const t = useT("apis");
  const errorMessage = useErrorMessage();
  const docs = useQuery(api.specs.list);
  // Round 18: "New process" and its list show only while drafts are on (PROCESS_DRAFTS).
  const canCreateProcess = useQuery(api.processDrafts.enabled) === true;
  const deleteSpec = useMutation(api.specs.remove);
  const updateSpec = useMutation(api.specs.update);
  const specs = useMemo(() => (docs ?? []).map(toSavedSpec), [docs]);
  const endpointsBySpec = useMemo(() => new Map(specs.map((s) => [s.id, extractEndpoints(s.fullSpec)])), [specs]);

  // ?spec=<id> (the Generate page links back with it) picks the spec to open; an id that isn't in the list falls back below.
  const requestedSpecId = useSearchParams().get("spec");
  const [selectedSpecId, setSelectedSpecId] = useState<Id<"specs"> | null>(requestedSpecId as Id<"specs"> | null);
  const [showImport, setShowImport] = useState(false);
  const [showProcessImport, setShowProcessImport] = useState(false);
  const [showNewProcess, setShowNewProcess] = useState(false);
  const [showEditor, setShowEditor] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [retrying, setRetrying] = useState(false);
  // A spec moved to another space leaves this list, so its outcome is kept here, above whichever spec is shown next.
  const [moveNote, setMoveNote] = useState<MoveNote | null>(null);

  // Keep one spec selected: the first in the list until the user picks another, or when the picked
  // one is deleted. Storing the id (not only falling back) keeps an import from moving the view.
  // State is adjusted during render, so React re-runs this render before anything is shown.
  if (specs.length > 0 && !specs.some((s) => s.id === selectedSpecId)) {
    setSelectedSpecId(specs[0].id);
  }
  const selectedSpec: SavedSpec | undefined = specs.find((s) => s.id === selectedSpecId);
  const selectedEndpoints = (selectedSpec && endpointsBySpec.get(selectedSpec.id)) ?? [];

  const handleDelete = async (id: Id<"specs">) => {
    if (!confirm(t("deleteConfirm"))) {
      return;
    }

    try {
      setDeleting(true);
      await deleteSpec({ id });
      showSuccess(t("deleted"));
    } catch (error) {
      showError(errorMessage(error));
    } finally {
      setDeleting(false);
    }
  };

  // The server retries a failed index on any save, so an empty update is enough.
  const handleRetryIndex = async (id: Id<"specs">) => {
    try {
      setRetrying(true);
      await updateSpec({ id });
    } catch (error) {
      showError(errorMessage(error));
    } finally {
      setRetrying(false);
    }
  };

  const editing = showEditor && selectedSpec !== undefined;
  const empty = docs !== undefined && specs.length === 0;

  // The three panels (spec import, process import, new process) are mutually exclusive.
  const openImport = () => {
    setShowProcessImport(false);
    setShowNewProcess(false);
    setShowImport(true);
  };
  const openProcessImport = () => {
    setShowImport(false);
    setShowNewProcess(false);
    setShowProcessImport(true);
  };
  const openNewProcess = () => {
    setShowImport(false);
    setShowProcessImport(false);
    setShowNewProcess(true);
  };
  const canImportSpec = !editing && !showImport && !empty;
  const canImportProcesses = !editing && !showProcessImport;
  const canOpenNewProcess = !editing && !showNewProcess && canCreateProcess;

  return (
    <Page>
      <PageHeader
        title={t("title")}
        description={t("description")}
        actions={
          canImportSpec || canImportProcesses || canOpenNewProcess ? (
            <>
              {canOpenNewProcess && (
                <Button variant="secondary" icon={<PlusIcon className="h-5 w-5" />} onClick={openNewProcess}>
                  {t("newProcess")}
                </Button>
              )}
              {canImportProcesses && (
                <Button variant="secondary" icon={<DocumentArrowUpIcon className="h-5 w-5" />} onClick={openProcessImport}>
                  {t("importProcesses")}
                </Button>
              )}
              {canImportSpec && (
                <Button variant="primary" icon={<ArrowUpTrayIcon className="h-5 w-5" />} onClick={openImport}>
                  {t("importAction")}
                </Button>
              )}
            </>
          ) : undefined
        }
      />

      {showImport && !editing && <SwaggerImport onClose={() => setShowImport(false)} />}
      {showProcessImport && !editing && (
        <div className="mb-6">
          <ProcessImportPanel
            specId={selectedSpec?.id ?? null}
            spec={selectedSpec?.fullSpec ?? null}
            onClose={() => setShowProcessImport(false)}
          />
        </div>
      )}

      {/* Above the specs and outside the loading / empty / grid states, so it shows with no spec at all. */}
      {!editing && (
        <StandaloneDrafts
          canCreate={canCreateProcess}
          panelOpen={showNewProcess}
          onClosePanel={() => setShowNewProcess(false)}
        />
      )}

      {editing ? (
        <SwaggerEditor key={selectedSpec.id} spec={selectedSpec} onClose={() => setShowEditor(false)} />
      ) : docs === undefined ? (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[16rem_minmax(0,1fr)] lg:gap-8">
          <SkeletonRows rows={3} />
          <div className="space-y-3">
            <Skeleton className="h-7 w-1/3" />
            <Skeleton className="h-4 w-1/4" />
            <Skeleton className="h-64 w-full rounded-task" />
          </div>
        </div>
      ) : empty ? (
        !showImport &&
        !showProcessImport && (
          <div className="space-y-5">
          {/* Moving the last spec away empties the page: the result still shows here. */}
          {moveNote && <MoveResultNotice note={moveNote} />}
          <TaskBox tone="quiet">
            <EmptyState
              icon={<DataStore />}
              title={t("emptyTitle")}
              body={t("emptyBody")}
              action={
                <Button variant="primary" icon={<ArrowUpTrayIcon className="h-5 w-5" />} onClick={openImport}>
                  {t("importAction")}
                </Button>
              }
            />
          </TaskBox>
          </div>
        )
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[16rem_minmax(0,1fr)] lg:gap-8">
          <SpecLane
            specs={specs}
            endpointsBySpec={endpointsBySpec}
            selectedId={selectedSpec?.id ?? null}
            onPick={(id) => {
              setMoveNote(null);
              setSelectedSpecId(id);
            }}
            t={t}
          />
          <div className="min-w-0 space-y-5">
            {moveNote && <MoveResultNotice note={moveNote} />}
            {selectedSpec && (
              <SpecDetail
                key={selectedSpec.id}
                spec={selectedSpec}
                endpoints={selectedEndpoints}
                deleting={deleting}
                retrying={retrying}
                onMoved={setMoveNote}
                onEdit={() => {
                  setShowImport(false);
                  setShowProcessImport(false);
                  setShowNewProcess(false);
                  setShowEditor(true);
                }}
                onDelete={() => void handleDelete(selectedSpec.id)}
                onRetryIndex={() => void handleRetryIndex(selectedSpec.id)}
                t={t}
              />
            )}
          </div>
        </div>
      )}
    </Page>
  );
}

function SpecLane({
  specs,
  endpointsBySpec,
  selectedId,
  onPick,
  t,
}: {
  specs: SavedSpec[];
  endpointsBySpec: Map<Id<"specs">, DocEndpoint[]>;
  selectedId: Id<"specs"> | null;
  onPick: (id: Id<"specs">) => void;
  t: T;
}) {
  return (
    <aside
      aria-labelledby="apis-list"
      className="min-w-0 lg:sticky lg:top-24 lg:-m-1 lg:max-h-[calc(100dvh-8rem)] lg:self-start lg:overflow-y-auto lg:p-1"
    >
      <h2 id="apis-list" className="mb-3 flex items-center gap-2 text-sm font-semibold text-ink">
        <DataStore className="h-4 w-4 text-ink-2" />
        {t("listTitle")}
      </h2>
      <ul className="space-y-1.5">
        {specs.map((spec) => {
          const on = spec.id === selectedId;
          return (
            <li key={spec.id}>
              <button
                type="button"
                onClick={() => onPick(spec.id)}
                aria-current={on ? "true" : undefined}
                className={cx(
                  "w-full rounded-control px-3 py-2.5 text-left transition-colors duration-150",
                  on ? "border-stroke border-flow bg-surface" : "border-stroke border-transparent hover:bg-surface",
                )}
              >
                <span className="flex items-start gap-2">
                  <DataObject className="mt-0.5 h-4 w-4 shrink-0 text-ink-2" />
                  <span className="min-w-0 flex-1">
                    <span className="line-clamp-2 block break-words text-sm font-semibold text-ink">{spec.specName}</span>
                    <span className="block font-mono text-xs text-ink-3">v{spec.specVersion || "1.0.0"}</span>
                  </span>
                </span>
                <span className="mt-1.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 pl-6">
                  <StatusGateway
                    status={INDEX_STATUS[spec.indexStatus]}
                    label={spec.indexStatus === "error" ? t("statusIndexError") : undefined}
                  />
                  <span className="text-xs text-ink-3">{endpointCount(endpointsBySpec.get(spec.id)?.length ?? 0, t)}</span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </aside>
  );
}

/** Indexing as a short process: imported → indexing → searchable. Only drawn while it isn't done. */
function indexFlow(status: IndexStatus, t: T): FlowStep[] {
  return [
    { id: "imported", label: t("stepImported"), state: "done" },
    { id: "indexing", label: t("stepIndexing"), state: status === "error" ? "error" : "active" },
    { id: "searchable", label: t("stepSearchable"), state: "todo" },
  ];
}

function SpecDetail({
  spec,
  endpoints,
  deleting,
  retrying,
  onEdit,
  onDelete,
  onRetryIndex,
  onMoved,
  t,
}: {
  spec: SavedSpec;
  endpoints: DocEndpoint[];
  deleting: boolean;
  retrying: boolean;
  onEdit: () => void;
  onDelete: () => void;
  onRetryIndex: () => void;
  onMoved: (note: MoveNote) => void;
  t: T;
}) {
  const tc = useT("common");
  const errorMessage = useErrorMessage();
  const processes = useEndpointProcesses(spec.id);
  const draftCount = processes.drafts?.length ?? 0;

  // The spec's drafts as one Frends multi-process export (SPEC S10).
  const handleDownloadDrafts = () => {
    try {
      downloadDraftBundle(
        (processes.drafts ?? []).map((d) => d.processJson),
        `${safeFileName(spec.specName, "spec")}-drafts.json`,
      );
    } catch {
      showError(t("downloadFailed"));
    }
  };

  return (
    <article className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 flex-1">
          <h2 className="break-words text-xl font-semibold text-ink">{spec.specName}</h2>
          <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-ink-2">
            <span className="font-mono">v{spec.specVersion || "1.0.0"}</span>
            <StatusGateway
              status={INDEX_STATUS[spec.indexStatus]}
              label={spec.indexStatus === "error" ? t("statusIndexError") : undefined}
            />
            <span>{endpointCount(endpoints.length, t)}</span>
            {processes.coverage ? (
              <span>{t("coverageLine", { covered: processes.coverage.covered, total: processes.coverage.total })}</span>
            ) : (
              <Skeleton className="h-4 w-52 max-w-full" />
            )}
          </div>
          {draftCount > 0 && (
            <p id="apis-drafts-hint" className="mt-1 text-xs text-ink-3">
              {t("downloadDraftsHint")}
            </p>
          )}
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {draftCount > 0 && (
            <Button
              variant="secondary"
              icon={<ArrowDownTrayIcon className="h-5 w-5" />}
              onClick={handleDownloadDrafts}
              aria-describedby="apis-drafts-hint"
              title={t("downloadDraftsHint")}
            >
              {t("downloadDrafts", { count: draftCount })}
            </Button>
          )}
          <Button variant="ghost" icon={<PencilSquareIcon className="h-5 w-5" />} onClick={onEdit} disabled={deleting}>
            {tc("edit")}
          </Button>
          <Button variant="ghost" className="text-err hover:bg-err-soft hover:text-err" icon={<TrashIcon className="h-5 w-5" />} loading={deleting} onClick={onDelete}>
            {deleting ? tc("deleting") : tc("delete")}
          </Button>
        </div>
      </div>

      <MoveToSpace target={{ kind: "spec", id: spec.id }} onMoved={onMoved} align="end" />

      {spec.indexStatus !== "indexed" && (
        <div className="relative overflow-x-auto pb-1">
          <FlowSteps steps={indexFlow(spec.indexStatus, t)} running={spec.indexStatus === "pending"} label={t("flowLabel")} />
        </div>
      )}

      {spec.indexStatus === "error" && (
        <Notice
          tone="error"
          title={t("indexErrorTitle")}
          action={
            <Button size="sm" variant="secondary" loading={retrying} onClick={onRetryIndex}>
              {t("retryIndex")}
            </Button>
          }
        >
          {spec.indexError ? errorMessage(spec.indexError) : t("indexErrorFallback")}
        </Notice>
      )}

      {/* Long paths wrap; JSON examples scroll inside their own code block (CodeBlock is overflow-auto). */}
      <TaskBox padded={false} className="min-w-0">
        <SpecDocs spec={spec.fullSpec} endpoints={endpoints} renderEndpointProcess={processes.render} />
      </TaskBox>
    </article>
  );
}
