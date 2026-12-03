"use client";

/**
 * T057 — bulk process import panel on the APIs page (SPEC-api-processes S9). Drop or pick a Frends
 * export (single or multi-process), preview each process with its route and the endpoint it
 * matches in `spec`, then start processImport.start and follow the job live.
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState, type DragEvent, type ReactNode } from "react";
import Link from "next/link";
import { useMutation, useQuery } from "convex/react";
import { ArrowUpTrayIcon, XMarkIcon } from "@heroicons/react/24/outline";
import {
  Button,
  DataObject,
  DataStore,
  Field,
  FlowSteps,
  Notice,
  Segmented,
  SkeletonRows,
  StatusGateway,
  TaskBox,
  cx,
  type Status,
} from "@/components/ui";
import { useT } from "@/i18n/I18nProvider";
import { useErrorMessage } from "@/lib/useErrorMessage";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import type { ImportItemStatus, UploadedProcess } from "../../convex/lib/apiTypes";
import { parseFrendsUpload } from "../../convex/lib/frendsBundle";
import { DOC_LANGUAGES, type DocLanguage } from "../../convex/lib/frendsPrompt";
import { matchingProcesses, specBasePaths, specEndpoints } from "../../convex/lib/endpointMatch";
import type { MAX_IMPORT_ITEMS as ServerMaxImportItems } from "../../convex/processImport";

export type ProcessImportPanelProps = {
  /** The spec selected on the APIs page; null when the user has no specs. */
  specId: Id<"specs"> | null;
  /** That spec's parsed OpenAPI document (for the endpoint preview); null with specId null. */
  spec: Record<string, unknown> | null;
  onClose: () => void;
};

/**
 * Most processes in one import. Pinned to the server's limit (convex/processImport.ts). The import
 * is type-only, so this browser module never loads the Convex function module; the constant itself
 * belongs in convex/lib/apiTypes.ts.
 */
const MAX_IMPORT_ITEMS: typeof ServerMaxImportItems = 50;

type FileError = "not_json" | "not_frends" | "empty" | "read";
const FILE_ERROR_KEYS = {
  not_json: "errNotJson",
  not_frends: "errNotFrends",
  empty: "errEmpty",
  read: "errRead",
} as const;

/** One process of the file, with the user's choices for it. */
/** T083 — what happens to a process that is already in the archive. */
type ExistingMode = "update" | "replace" | "skip";
const EXISTING_MODES: readonly ExistingMode[] = ["update", "replace", "skip"];
type Row = { process: UploadedProcess; include: boolean; existing: ExistingMode };
const EXISTING_LABEL = { update: "existingUpdate", replace: "existingReplace", skip: "existingSkip" } as const;

/** `spec.info.title` when it is a non-empty string; null otherwise. */
function specTitleOf(spec: Record<string, unknown> | null): string | null {
  const info = spec?.info;
  if (typeof info !== "object" || info === null) return null;
  const title = (info as { title?: unknown }).title;
  return typeof title === "string" && title.trim() !== "" ? title.trim() : null;
}

/** localStorage key for the document language; Generate and Import processes share it. */
const DOC_LANGUAGE_KEY = "frends-docs.docLanguage";

function isDocLanguage(value: string | null): value is DocLanguage {
  return value !== null && (DOC_LANGUAGES as readonly string[]).includes(value);
}

/**
 * The document language last chosen in this browser. Finnish until a choice is made; an unreadable
 * or unknown stored value also means Finnish. The stored value is read after mount, so the server
 * render and the first client render agree.
 */
export function useDocLanguage(): [DocLanguage, (language: DocLanguage) => void] {
  const [language, setLanguage] = useState<DocLanguage>("fi");

  useEffect(() => {
    try {
      const stored = window.localStorage.getItem(DOC_LANGUAGE_KEY);
      if (isDocLanguage(stored)) setLanguage(stored); // eslint-disable-line react-hooks/set-state-in-effect -- storage is client-only
    } catch {
      // Storage blocked (private window): keep the default.
    }
  }, []);

  const choose = useCallback((next: DocLanguage) => {
    setLanguage(next);
    try {
      window.localStorage.setItem(DOC_LANGUAGE_KEY, next);
    } catch {
      // Storage blocked: the choice lasts for this visit only.
    }
  }, []);

  return [language, choose];
}

export default function ProcessImportPanel({ specId, spec, onClose }: ProcessImportPanelProps) {
  const t = useT("processImport");
  const tc = useT("common");
  const errorMessage = useErrorMessage();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const idBase = useId();
  const archive = useQuery(api.documents.list);
  // The args omit specId when there is no spec (exactOptionalPropertyTypes rejects an undefined value).
  const latest = useQuery(api.processImport.latest, specId ? { specId } : {});
  const startImport = useMutation(api.processImport.start);
  const [docLanguage, setDocLanguage] = useDocLanguage();

  const [fileError, setFileError] = useState<FileError | null>(null);
  const [rows, setRows] = useState<Row[] | null>(null);
  const [dragging, setDragging] = useState(false);
  const [starting, setStarting] = useState(false);
  const [startError, setStartError] = useState<string | null>(null);
  const [jobId, setJobId] = useState<Id<"importJobs"> | null>(null);
  const specKey = specId ?? "";
  const [adoptedKey, setAdoptedKey] = useState<string | null>(null);

  // A job still running for this spec when the panel mounts (a reload) becomes this panel's progress.
  // The APIs page starts with no spec and selects one once the list loads, so adoption is remembered
  // per spec and only happens while no job is latched. Once latched, the progress view stays, so the
  // success notice and Done button still show when that job finishes. Set during render (guarded),
  // not in an effect.
  if (latest !== undefined && adoptedKey !== specKey) {
    setAdoptedKey(specKey);
    if (jobId === null && latest?.job.status === "running") setJobId(latest.job._id);
  }

  const progress = useQuery(api.processImport.get, jobId ? { jobId } : "skip");
  const running = progress?.job.status === "running";
  const archiveNames = useMemo(() => new Set((archive ?? []).map((doc) => doc.name)), [archive]);
  const endpoints = useMemo(() => specEndpoints(spec), [spec]);
  const basePaths = useMemo(() => specBasePaths(spec), [spec]);
  /** Per row: "METHOD path" of every spec endpoint whose routes the process serves. */
  const matches = useMemo(
    () =>
      (rows ?? []).map((row) =>
        endpoints
          .filter(
            (endpoint) =>
              matchingProcesses([{ documentName: row.process.name, routes: row.process.routes }], endpoint, basePaths).length > 0,
          )
          .map((endpoint) => `${endpoint.method} ${endpoint.path}`),
      ),
    [rows, endpoints, basePaths],
  );
  const selected = (rows ?? []).filter((row) => row.include);
  const tooMany = selected.length > MAX_IMPORT_ITEMS;
  // T083: only new processes and replacements cost a generation; updates and skips don't.
  const generating = selected.filter((row) => !archiveNames.has(row.process.name) || row.existing === "replace").length;
  const specName = specTitleOf(spec) ?? t("specFallback");

  const readFile = async (file: File) => {
    try {
      const parsed = parseFrendsUpload(await file.text());
      setStartError(null);
      if (!parsed.ok) {
        setRows(null);
        setFileError(parsed.reason);
        return;
      }
      setFileError(null);
      setRows(parsed.processes.map((process) => ({ process, include: true, existing: "update" })));
    } catch {
      setRows(null);
      setFileError("read");
    }
  };

  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragging(false);
    const file = event.dataTransfer.files[0];
    if (file) void readFile(file);
  };

  const updateRow = (index: number, patch: Partial<Pick<Row, "include" | "existing">>) =>
    setRows((current) => current?.map((row, i) => (i === index ? { ...row, ...patch } : row)) ?? null);

  const chooseAnother = () => {
    setRows(null);
    setFileError(null);
    setStartError(null);
  };

  const handleStart = async () => {
    setStarting(true);
    setStartError(null);
    try {
      const id = await startImport({
        ...(specId ? { specId } : {}),
        items: selected.map((row) => ({
          name: row.process.name,
          processJson: row.process.processJson,
          replace: row.existing === "replace",
          update: row.existing === "update",
        })),
        language: docLanguage,
      });
      setJobId(id);
    } catch (err) {
      setStartError(errorMessage(err));
    } finally {
      setStarting(false);
    }
  };

  const itemStatus = (status: ImportItemStatus): { status: Status; label?: string } => {
    switch (status) {
      case "queued":
        return { status: "pending", label: t("itemQueued") };
      case "running":
        return { status: "running", label: t("itemRunning") };
      case "saved":
        return { status: "done", label: t("itemSaved") };
      case "updated":
        return { status: "done", label: t("itemUpdated") };
      case "skipped":
        return { status: "pending", label: t("itemSkipped") };
      case "error":
        return { status: "error" };
    }
  };

  const renderFilePicker = () => (
    <Field
      label={t("fileLabel")}
      hint={t("fileHelp")}
      error={fileError ? t(FILE_ERROR_KEYS[fileError]) : undefined}
    >
      {({ id, describedBy, invalid }) => (
        <>
          <input
            ref={fileInputRef}
            id={id}
            type="file"
            accept=".json,.txt,application/json,text/plain"
            className="sr-only"
            tabIndex={-1}
            aria-invalid={invalid || undefined}
            aria-describedby={describedBy}
            onChange={(event) => {
              const file = event.target.files?.[0];
              // Let the same file be picked again.
              event.target.value = "";
              if (file) void readFile(file);
            }}
          />
          <div
            onDragOver={(event) => {
              event.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={onDrop}
            className={cx(
              "flex flex-wrap items-center gap-3 rounded-control border-stroke border-dashed px-4 py-3 transition-colors",
              dragging ? "border-flow bg-flow-soft" : "border-line/40 bg-panel/50",
            )}
          >
            <span className="text-sm text-ink-3">{t("dropHint")}</span>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              icon={<ArrowUpTrayIcon className="h-4 w-4" />}
              onClick={() => fileInputRef.current?.click()}
            >
              {t("chooseFile")}
            </Button>
          </div>
        </>
      )}
    </Field>
  );

  const renderPreview = (previewRows: Row[]) => {
    const processesLabel =
      previewRows.length === 1 ? t("processesOne") : t("processesMany", { count: previewRows.length });
    const matchedCount = matches.filter((found) => found.length > 0).length;
    const summary =
      spec === null ? processesLabel : t("summary", { processes: processesLabel, matched: matchedCount, specName });

    return (
      <div className="space-y-4">
        <div className="space-y-1">
          <p className="text-sm font-medium text-ink">{summary}</p>
          <p className="text-sm text-ink-3">{t("costHint")}</p>
        </div>

        <ul>
          {previewRows.map((row, index) => {
            const { process } = row;
            const inArchive = archiveNames.has(process.name);
            const found = matches[index] ?? [];
            const replaceId = `${idBase}-replace-${index}`;
            return (
              <li key={`${index}-${process.name}`} className="flex gap-3 border-t border-hairline py-3 first:border-t-0">
                <input
                  type="checkbox"
                  checked={row.include}
                  onChange={(event) => updateRow(index, { include: event.target.checked })}
                  aria-label={t("includeProcess", { name: process.name })}
                  className="mt-1 h-4 w-4 shrink-0 accent-flow"
                />
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <DataObject className="h-4 w-4 shrink-0 text-ink-2" />
                    <span className="min-w-0 break-words text-sm font-medium text-ink">{process.name}</span>
                    {process.isSubprocess && <span className="text-xs text-ink-3">{t("subprocess")}</span>}
                  </div>
                  {process.routes.length > 0 ? (
                    process.routes.map((route, routeIndex) => (
                      <p key={routeIndex} className="break-all font-mono text-xs text-ink-2">
                        {`${route.method} ${route.route}`}
                      </p>
                    ))
                  ) : (
                    <p className="text-xs text-ink-3">{t("noHttpTrigger")}</p>
                  )}
                  {spec !== null &&
                    (found.length > 0 ? (
                      found.map((endpoint) => (
                        <p key={endpoint} className="break-all font-mono text-xs text-ink-2">
                          {endpoint}
                        </p>
                      ))
                    ) : (
                      <p className="text-xs text-ink-3">{t("noMatch")}</p>
                    ))}
                  {inArchive && (
                    <fieldset className="space-y-1 pt-1">
                      <legend className="text-xs text-ink-2">{t("alreadyInArchive")}</legend>
                      {EXISTING_MODES.map((mode) => {
                        const optionId = `${replaceId}-${mode}`;
                        return (
                          <div key={mode} className="flex items-start gap-2">
                            <input
                              id={optionId}
                              type="radio"
                              name={replaceId}
                              value={mode}
                              checked={row.existing === mode}
                              onChange={() => updateRow(index, { existing: mode })}
                              className="mt-0.5 h-4 w-4 shrink-0 accent-flow"
                            />
                            <label htmlFor={optionId} className="min-w-0 text-sm text-ink">
                              {t(EXISTING_LABEL[mode])}
                            </label>
                          </div>
                        );
                      })}
                    </fieldset>
                  )}
                </div>
              </li>
            );
          })}
        </ul>

        {tooMany && <Notice tone="warning">{t("tooMany", { max: MAX_IMPORT_ITEMS })}</Notice>}
        {startError && (
          <Notice tone="error" title={t("startFailed")}>
            {startError}
          </Notice>
        )}

        <Field label={t("docLanguageLabel")} hint={t("docLanguageHint")}>
          {({ describedBy }) => (
            <fieldset
              disabled={starting}
              aria-describedby={describedBy}
              className={cx("min-w-0", starting && "opacity-60")}
            >
              <Segmented
                label={t("docLanguageLabel")}
                value={docLanguage}
                onChange={setDocLanguage}
                options={[
                  { value: "fi", label: t("docLanguageFi") },
                  { value: "en", label: t("docLanguageEn") },
                ]}
              />
            </fieldset>
          )}
        </Field>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-hairline pt-4">
          <Button type="button" variant="secondary" onClick={chooseAnother} disabled={starting}>
            {t("chooseAnother")}
          </Button>
          <Button
            type="button"
            variant="primary"
            loading={starting}
            disabled={selected.length === 0 || tooMany}
            onClick={() => void handleStart()}
          >
            {generating === 0
              ? t("startNoGeneration", { count: selected.length })
              : generating === 1
                ? t("startOne")
                : t("startMany", { count: generating })}
          </Button>
        </div>
      </div>
    );
  };

  const renderProgress = () => {
    if (progress === undefined) return <SkeletonRows rows={4} label={tc("loading")} />;
    if (progress === null) {
      return (
        <div className="space-y-4">
          <Notice tone="error" title={t("jobMissing")} />
          <div className="flex justify-end border-t border-hairline pt-4">
            <Button type="button" variant="primary" onClick={onClose}>
              {tc("statusDone")}
            </Button>
          </div>
        </div>
      );
    }
    const { job, items } = progress;
    const jobRunning = job.status === "running";
    const countOf = (status: ImportItemStatus) => items.filter((item) => item.status === status).length;
    const saved = countOf("saved");
    const updated = countOf("updated");
    const skipped = countOf("skipped");
    const failed = countOf("error");

    return (
      <div className="space-y-4">
        {jobRunning ? (
          <div className="overflow-x-auto">
            <FlowSteps
              running
              label={t("progressLabel")}
              steps={[
                { id: "read", label: t("stepRead"), state: "done" },
                { id: "generate", label: t("stepGenerate"), state: "active" },
                { id: "save", label: t("stepSave"), state: "todo" },
              ]}
            />
          </div>
        ) : (
          <Notice tone="success">{t("doneNotice", { saved, updated, skipped, failed })}</Notice>
        )}

        <ul>
          {items.map((item) => {
            const view = itemStatus(item.status);
            return (
              <li
                key={item._id}
                className="flex flex-wrap items-start justify-between gap-3 border-t border-hairline py-3 first:border-t-0"
              >
                <div className="min-w-0 flex-1">
                  {item.status === "saved" || item.status === "updated" ? (
                    <Link
                      href={`/documents/${encodeURIComponent(item.name)}`}
                      className="break-words text-sm font-medium text-ink underline decoration-hairline underline-offset-4 hover:decoration-flow"
                    >
                      {item.name}
                    </Link>
                  ) : (
                    <span className="break-words text-sm font-medium text-ink">{item.name}</span>
                  )}
                  {item.status === "error" && item.error && (
                    <p className="mt-0.5 break-words text-sm text-err">{errorMessage(item.error)}</p>
                  )}
                </div>
                <StatusGateway status={view.status} label={view.label} className="shrink-0" />
              </li>
            );
          })}
        </ul>

        {!jobRunning && (
          <div className="flex justify-end border-t border-hairline pt-4">
            <Button type="button" variant="primary" onClick={onClose}>
              {tc("statusDone")}
            </Button>
          </div>
        )}
      </div>
    );
  };

  // Rows the user already picked stay on screen while the spec's latest job loads again.
  let body: ReactNode;
  if (jobId !== null) body = renderProgress();
  else if (rows !== null) body = renderPreview(rows);
  else if (latest === undefined) body = <SkeletonRows rows={3} label={tc("loading")} />;
  else body = renderFilePicker();

  return (
    <TaskBox
      title={t("title")}
      icon={<DataStore className="h-5 w-5" />}
      active={running}
      actions={
        <Button type="button" variant="ghost" size="sm" onClick={onClose} aria-label={tc("close")}>
          <XMarkIcon className="h-5 w-5" />
        </Button>
      }
    >
      {body}
    </TaskBox>
  );
}
