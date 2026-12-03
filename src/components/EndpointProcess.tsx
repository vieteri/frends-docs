"use client";

/**
 * T056 — the Frends process of each endpoint on the APIs page (SPEC-api-processes S1–S8, S10).
 * `useEndpointProcesses(specId)` loads the links, drafts and archive names for one spec and returns
 * the render slot `SpecDocs` calls per endpoint: a one-line `summary` (visible while the card is
 * collapsed) and a `detail` section (first block of the expanded card). Everything the user can do
 * to an endpoint's process lives in `detail`: link, change or unlink a process, import one, generate
 * a draft, and work with the drafts.
 */
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useAction, useConvex, useMutation, useQuery } from "convex/react";
import {
  ArrowDownTrayIcon,
  ArrowUpTrayIcon,
  CheckCircleIcon,
  DocumentTextIcon,
  ExclamationTriangleIcon,
  EyeIcon,
  EyeSlashIcon,
  LinkIcon,
  SparklesIcon,
  TrashIcon,
} from "@heroicons/react/24/outline";
import { Button, ButtonLink, DataObject, Field, FlowSteps, Input, Notice, Select, Skeleton, Textarea, cx, type FlowStep } from "@/components/ui";
import { DraftDiagram } from "@/components/DraftDiagram";
import type { DocEndpoint } from "@/components/SwaggerEditor";
import { showSuccess } from "@/components/Toast";
import { useT } from "@/i18n/I18nProvider";
import { useErrorMessage } from "@/lib/useErrorMessage";
import { api } from "../../convex/_generated/api";
import type { Doc, Id } from "../../convex/_generated/dataModel";
import {
  ENDPOINT_METHODS,
  MAX_DRAFT_INSTRUCTIONS,
  type DraftStepKind,
  type EndpointCoverage,
  type EndpointMethod,
  type EndpointProcessOrigin,
  type EndpointRow,
} from "../../convex/lib/apiTypes";
import { buildBundle, buildBundleDetailed, type DerivedField } from "../../convex/lib/frendsBundle";
import type { BundleValidation } from "../../convex/lib/frendsTypes";
import { validateFrendsBundle } from "../../convex/lib/frendsValidate";

type T = ReturnType<typeof useT<"apis">>;
type Draft = Doc<"processDrafts">;
type DraftStepRow = Draft["steps"][number];

/** Most archive names the picker lists at once. */
const PICKER_LIMIT = 8;

/** Most archive names the base picker lists (a chosen base is listed even past this). */
const BASE_LIMIT = 200;

/** Most archive names suggested under the description. */
const SUGGEST_LIMIT = 3;

/** Everything one endpoint's summary and detail need; built once per render of the hook. */
type Ctx = {
  specId: Id<"specs">;
  /** False until apiLinks.forSpec has answered. */
  loaded: boolean;
  /** forSpec rows by "METHOD path". */
  rows: ReadonlyMap<string, EndpointRow>;
  drafts: readonly Draft[];
  /** processDrafts.enabled is true (PROCESS_DRAFTS is not "off"). */
  canGenerate: boolean;
  /** Archive documents for the picker; undefined while loading. */
  documents: ReadonlyArray<{ name: string }> | undefined;
  /**
   * Draft generation lives here, not in the detail: a card the user collapses unmounts its detail,
   * and a running (paid) generation must still show as running when it opens again.
   */
  running: ReadonlySet<string>;
  failures: ReadonlyMap<string, string>;
  /** Endpoints whose "Describe the process" form is open. Kept here, like `running`, so a collapsed card keeps it. */
  openForms: ReadonlySet<string>;
  /** The "Describe the process" text per endpoint, kept while the card is collapsed. */
  texts: ReadonlyMap<string, string>;
  /** The archive process each endpoint's draft starts from (T088), kept while the card is collapsed. */
  bases: ReadonlyMap<string, string>;
  setFormOpen: (target: Target, open: boolean) => void;
  setText: (target: Target, text: string) => void;
  setBase: (target: Target, baseName: string | null) => void;
  /**
   * `instructions` is the trimmed description; "" generates without one, as before. A `baseName` ports that
   * archived process (processDrafts.port) instead of generating a new one.
   */
  generate: (target: Target, instructions: string, baseName: string | null) => Promise<void>;
};

type Target = { method: EndpointMethod; path: string };

const endpointKey = (method: string, path: string) => `${method} ${path}`;
const docHref = (name: string) => `/documents/${encodeURIComponent(name)}`;
const endpointQuery = (specId: string, { method, path }: Target) => `specId=${specId}&method=${method}&path=${encodeURIComponent(path)}`;

function asEndpointMethod(method: string): EndpointMethod | null {
  return (ENDPOINT_METHODS as readonly string[]).includes(method) ? (method as EndpointMethod) : null;
}

/** The endpoint's drafts, newest first. */
function draftsFor(drafts: readonly Draft[], { method, path }: Target): Draft[] {
  return drafts.filter((d) => d.method === method && d.path === path).sort((a, b) => b.createdAt - a.createdAt);
}

const ORIGIN_LABEL = {
  route: "originRoute",
  manual: "originManual",
  imported: "originImported",
  generated: "originGenerated",
} as const satisfies Record<EndpointProcessOrigin, string>;

const ORIGIN_EXPLAIN = {
  route: "originRouteExplain",
  manual: "originManualExplain",
  imported: "originImportedExplain",
  generated: "originGeneratedExplain",
} as const satisfies Record<EndpointProcessOrigin, string>;

function draftCount(n: number, t: T): string {
  return n === 1 ? t("draftCountOne") : t("draftCountMany", { count: n });
}

/** Separates the segments of an archive name: "/", whitespace, "-", "_" and ".". */
const SEGMENT_SEPARATORS = /[/\s\-_.]+/;

/**
 * The archive names the text refers to, in the order of `names`, at most SUGGEST_LIMIT. Case-insensitive. A name
 * matches when the text contains the whole name, or two consecutive segments of it joined by "/", where each text
 * segment is a prefix of its name segment: "credit/loan" matches "/credit/loans", "credit/loand" does not.
 */
export function suggestBaseProcesses(text: string, names: string[]): string[] {
  const haystack = text.toLowerCase();
  if (haystack.trim() === "") return [];
  const pairs = slashPairs(haystack);
  const words = new Set(haystack.split(/[^\p{L}\p{N}]+/u).filter((word) => word !== ""));
  const scored: Array<{ name: string; score: number; order: number }> = [];
  names.forEach((name, order) => {
    if (scored.some((entry) => entry.name === name)) return;
    const score = referenceScore(haystack, pairs, name);
    if (score === 0) return;
    // A trailing method word the text also uses ("… GET" and "get") makes the name a closer match.
    const method = name.trim().split(/\s+/).pop()?.toLowerCase() ?? "";
    const bonus = ENDPOINT_METHODS.some((m) => m.toLowerCase() === method) && words.has(method) ? 0.5 : 0;
    scored.push({ name, score: score + bonus, order });
  });
  return scored
    .sort((a, b) => b.score - a.score || a.order - b.order)
    .slice(0, SUGGEST_LIMIT)
    .map((entry) => entry.name);
}

/** Each "/"-joined pair of neighbouring words in the text: "credit/loan." gives [credit, loan]. Empty parts are dropped. */
function slashPairs(haystack: string): Array<readonly [string, string]> {
  const pairs: Array<readonly [string, string]> = [];
  for (const word of haystack.replace(/[^\p{L}\p{N}/]+/gu, " ").split(" ")) {
    const parts = word.split("/").filter((part) => part !== "");
    for (let i = 0; i + 1 < parts.length; i++) {
      const first = parts[i];
      const second = parts[i + 1];
      if (first !== undefined && second !== undefined) pairs.push([first, second]);
    }
  }
  return pairs;
}

/**
 * A text word refers to a name segment when it has at least 3 characters and is a prefix of it, or
 * shares all but its last character with it (one trailing typo: "loand" → "loans").
 */
function segmentMatches(segment: string, word: string): number {
  if (word.length < 3) return 0;
  if (segment === word) return 2;
  if (word.length >= 4 && segment.length === word.length && segment.startsWith(word.slice(0, -1))) return 1.5;
  if (segment.startsWith(word)) return 1;
  return word.length >= 4 && segment.startsWith(word.slice(0, -1)) ? 1 : 0;
}

/** How closely the text refers to a name: 3 for the whole name, else the best matching word pair (0 = no match). */
function referenceScore(haystack: string, pairs: ReadonlyArray<readonly [string, string]>, name: string): number {
  const whole = name.trim().toLowerCase();
  if (whole !== "" && haystack.includes(whole)) return 3;
  const segments = whole.split(SEGMENT_SEPARATORS).filter((segment) => segment !== "");
  let best = 0;
  for (let i = 0; i + 1 < segments.length; i++) {
    const first = segments[i];
    const second = segments[i + 1];
    if (first === undefined || second === undefined) continue;
    for (const [a, b] of pairs) {
      const firstScore = segmentMatches(first, a);
      const secondScore = segmentMatches(second, b);
      if (firstScore > 0 && secondScore > 0) best = Math.max(best, (firstScore + secondScore) / 2);
    }
  }
  return best;
}

/**
 * The archive names for the base picker and its suggestions: names that contain a literal segment of the
 * endpoint's path first, then alphabetical. Routes carry no base path on the client, so the path's segments
 * stand in for it; {param} segments are skipped.
 */
function rankBaseProcesses(names: readonly string[], path: string): string[] {
  const segments = path
    .toLowerCase()
    .split("/")
    .filter((segment) => segment !== "" && !segment.includes("{"));
  const mentionsPath = (name: string) => {
    const lower = name.toLowerCase();
    return segments.some((segment) => lower.includes(segment));
  };
  return [...names].sort((a, b) => Number(mentionsPath(b)) - Number(mentionsPath(a)) || a.localeCompare(b));
}

/** "Frends multi-process export" file names: no path separators or other characters files can't hold. */
export function safeFileName(name: string, fallback: string): string {
  return name.replace(/[\\/:*?"<>|]+/g, "-").trim() || fallback;
}

/** Saves text as a file through a Blob download. */
export function downloadText(filename: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Drafts (single-export JSON texts) as one Frends multi-process export file. Throws when a draft can't be read. */
export function downloadDraftBundle(processJsons: string[], filename: string): void {
  downloadText(filename, buildBundle(processJsons));
}

export type EndpointProcessSlot = { summary: ReactNode; detail: ReactNode };

/** A draft's export, with task packages and subprocess links re-resolved from the archive (exportsForSpec). */
export type ResolvedDraftExports = Array<{ id: Id<"processDrafts">; processJson: string }>;

/**
 * T129 — what the resolved exports depend on in the drafts: their ids and stored export sizes. Nothing rewrites a
 * draft's processJson after insert; the only draft patches set spaceId (space moves and the backfill in spaces.ts),
 * which changes the list, so a change to the list changes the key. "" when there are no drafts yet or they are still
 * loading: there is nothing to resolve.
 */
export function draftExportsKey(
  drafts: ReadonlyArray<Pick<Doc<"processDrafts">, "_id" | "processJson">> | undefined,
): string {
  return (drafts ?? []).map((draft) => `${draft._id}:${draft.processJson.length}`).join(",");
}

/**
 * T129 — the spec's resolved draft exports, fetched once per change to its drafts instead of subscribed, so an
 * unrelated document or import write no longer re-reads the archive. Undefined until the first fetch answers; a
 * failed fetch leaves the stored exports in use; a response for a key that has since changed is dropped.
 */
function useSpecDraftExports(
  specId: Id<"specs">,
  storedDrafts: Doc<"processDrafts">[] | undefined,
): ResolvedDraftExports | undefined {
  const convex = useConvex();
  const key = useMemo(() => draftExportsKey(storedDrafts), [storedDrafts]);
  const [resolved, setResolved] = useState<ResolvedDraftExports | undefined>(undefined);
  useEffect(() => {
    if (key === "") return;
    let stale = false;
    convex.query(api.processDrafts.exportsForSpec, { specId }).then(
      (entries) => {
        if (!stale) setResolved(entries);
      },
      () => {
        // Keep the stored exports, as while loading. Nothing is shown to the user.
      },
    );
    return () => {
      stale = true;
    };
  }, [convex, specId, key]);
  return resolved;
}

/**
 * Loads one spec's endpoint processes. `render` is the slot for `SpecDocs.renderEndpointProcess`;
 * `coverage` and `drafts` are undefined while loading.
 */
export function useEndpointProcesses(specId: Id<"specs">): {
  coverage: EndpointCoverage | undefined;
  drafts: Draft[] | undefined;
  render: (endpoint: DocEndpoint) => EndpointProcessSlot;
} {
  const links = useQuery(api.apiLinks.forSpec, { specId });
  const storedDrafts = useQuery(api.processDrafts.listForSpec, { specId });
  // T084: each draft as it downloads, with task packages and subprocess links re-resolved from the
  // archive. Until that answers, the stored export is used. T129: fetched per change to the drafts, not subscribed.
  const resolved = useSpecDraftExports(specId, storedDrafts);
  const drafts = useMemo(() => {
    if (storedDrafts === undefined) return undefined;
    const byId = new Map((resolved ?? []).map((entry) => [entry.id, entry.processJson]));
    return storedDrafts.map((draft) => ({ ...draft, processJson: byId.get(draft._id) ?? draft.processJson }));
  }, [storedDrafts, resolved]);
  const enabled = useQuery(api.processDrafts.enabled);
  const documents = useQuery(api.documents.list);
  const generateDraft = useAction(api.processDrafts.generate);
  const portDraft = useAction(api.processDrafts.port);
  const errorMessage = useErrorMessage();

  const [running, setRunning] = useState<ReadonlySet<string>>(() => new Set());
  const [failures, setFailures] = useState<ReadonlyMap<string, string>>(() => new Map());
  const [openForms, setOpenForms] = useState<ReadonlySet<string>>(() => new Set());
  const [texts, setTexts] = useState<ReadonlyMap<string, string>>(() => new Map());
  const [bases, setBases] = useState<ReadonlyMap<string, string>>(() => new Map());

  const setFormOpen = useCallback(({ method, path }: Target, open: boolean) => {
    const key = endpointKey(method, path);
    setOpenForms((prev) => {
      const next = new Set(prev);
      if (open) next.add(key);
      else next.delete(key);
      return next;
    });
  }, []);

  const setText = useCallback(({ method, path }: Target, text: string) => {
    const key = endpointKey(method, path);
    setTexts((prev) => new Map(prev).set(key, text));
  }, []);

  const setBase = useCallback(({ method, path }: Target, baseName: string | null) => {
    const key = endpointKey(method, path);
    setBases((prev) => {
      const next = new Map(prev);
      if (baseName) next.set(key, baseName);
      else next.delete(key);
      return next;
    });
  }, []);

  const generate = useCallback(
    async ({ method, path }: Target, instructions: string, baseName: string | null) => {
      const key = endpointKey(method, path);
      setFailures((prev) => new Map([...prev].filter(([k]) => k !== key)));
      setRunning((prev) => new Set(prev).add(key));
      try {
        const extra = instructions ? { instructions } : {};
        if (baseName) await portDraft({ specId, method, path, baseName, ...extra });
        else await generateDraft({ specId, method, path, ...extra });
        // The draft is in the list now, so the form has done its job. On failure the text and base stay for a retry.
        setOpenForms((prev) => new Set([...prev].filter((k) => k !== key)));
        setTexts((prev) => new Map([...prev].filter(([k]) => k !== key)));
        setBases((prev) => new Map([...prev].filter(([k]) => k !== key)));
      } catch (e) {
        setFailures((prev) => new Map(prev).set(key, errorMessage(e)));
      } finally {
        setRunning((prev) => new Set([...prev].filter((k) => k !== key)));
      }
    },
    [generateDraft, portDraft, specId, errorMessage],
  );

  const ctx = useMemo<Ctx>(
    () => ({
      specId,
      loaded: links !== undefined,
      rows: new Map((links?.endpoints ?? []).map((row) => [endpointKey(row.method, row.path), row])),
      drafts: drafts ?? [],
      canGenerate: enabled === true,
      documents,
      running,
      failures,
      openForms,
      texts,
      bases,
      setFormOpen,
      setText,
      setBase,
      generate,
    }),
    [specId, links, drafts, enabled, documents, running, failures, openForms, texts, bases, setFormOpen, setText, setBase, generate],
  );

  const render = useCallback(
    (endpoint: DocEndpoint): EndpointProcessSlot => {
      const method = asEndpointMethod(endpoint.method);
      if (!method) return { summary: null, detail: null };
      const target: Target = { method, path: endpoint.path };
      return {
        summary: <ProcessSummary ctx={ctx} target={target} />,
        detail: <ProcessDetail ctx={ctx} target={target} />,
      };
    },
    [ctx],
  );

  return { coverage: links?.coverage, drafts, render };
}

/** One compact line under the path: the process and how it got there, or "No process". */
function ProcessSummary({ ctx, target }: { ctx: Ctx; target: Target }) {
  const t = useT("apis");
  if (!ctx.loaded) return <Skeleton className="h-4 w-48 max-w-full" />;

  const process = ctx.rows.get(endpointKey(target.method, target.path))?.process ?? null;
  if (process) {
    return (
      <p className="flex items-start gap-2 text-sm">
        <DataObject className="mt-0.5 h-4 w-4 shrink-0 text-ink-2" />
        <span className="min-w-0 break-words">
          <Link
            href={docHref(process.documentName)}
            className="font-medium text-ink underline decoration-line/60 underline-offset-2 hover:text-flow"
          >
            {process.documentName}
          </Link>{" "}
          <span className="text-ink-3">{t(ORIGIN_LABEL[process.origin])}</span>
        </span>
      </p>
    );
  }

  const drafts = draftsFor(ctx.drafts, target).length;
  return (
    <p className="text-sm text-ink-3">
      {t("processNone")}
      {drafts > 0 && ` · ${draftCount(drafts, t)}`}
    </p>
  );
}

/** The expanded card's first section: the process (or the three ways to get one) and the endpoint's drafts. */
function ProcessDetail({ ctx, target }: { ctx: Ctx; target: Target }) {
  const t = useT("apis");
  const errorMessage = useErrorMessage();
  const link = useMutation(api.apiLinks.link);
  const unlink = useMutation(api.apiLinks.unlink);

  const [picking, setPicking] = useState(false);
  const [unlinking, setUnlinking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const { specId } = ctx;
  const key = endpointKey(target.method, target.path);
  const generating = ctx.running.has(key);
  const generateError = ctx.failures.get(key);
  const row = ctx.rows.get(key);
  const process = row?.process ?? null;
  const routeMatches = row?.routeMatches ?? [];
  const drafts = draftsFor(ctx.drafts, target);
  const query = endpointQuery(specId, target);
  const formOpen = ctx.openForms.has(key);
  const describeText = ctx.texts.get(key) ?? "";
  const base = ctx.bases.get(key) ?? null;

  const handlePick = async (documentName: string) => {
    setError(null);
    try {
      await link({ specId, method: target.method, path: target.path, documentName, origin: "manual" });
      setPicking(false);
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  const handleUnlink = async () => {
    setError(null);
    setUnlinking(true);
    try {
      await unlink({ specId, method: target.method, path: target.path });
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setUnlinking(false);
    }
  };

  const picker = picking && (
    <ProcessPicker
      documents={ctx.documents}
      routeMatches={routeMatches}
      onPick={handlePick}
      onCancel={() => setPicking(false)}
      t={t}
    />
  );

  const draftFlow: FlowStep[] = [
    { id: "operation", label: t("stepOperation"), state: "done" },
    { id: "steps", label: t("stepSteps"), state: "active" },
    { id: "draft", label: t("stepDraft"), state: "todo" },
  ];

  if (!ctx.loaded) {
    return <Skeleton className="h-16 w-full" />;
  }

  const alsoMatches = routeMatches.filter((name) => name !== process?.documentName);

  return (
    <div>
      <h3 className="mb-2 text-sm font-semibold text-ink">{t("processTitle")}</h3>

      {process ? (
        <>
          <p className="flex items-start gap-2 text-sm">
            <DataObject className="mt-0.5 h-4 w-4 shrink-0 text-ink-2" />
            <Link
              href={docHref(process.documentName)}
              className="min-w-0 break-words font-medium text-ink underline decoration-line/60 underline-offset-2 hover:text-flow"
            >
              {process.documentName}
            </Link>
          </p>
          <p className="mt-1 text-sm text-ink-2">{t(ORIGIN_EXPLAIN[process.origin])}</p>
          {routeMatches.length > 1 && alsoMatches.length > 0 && (
            <p className="mt-1 break-words text-sm text-ink-2">{t("alsoMatches", { names: alsoMatches.join(", ") })}</p>
          )}
          <div className="mt-3 flex flex-wrap gap-2">
            <Button size="sm" onClick={() => setPicking((open) => !open)} aria-expanded={picking}>
              {t("changeProcess")}
            </Button>
            {process.origin !== "route" && (
              <Button size="sm" variant="ghost" loading={unlinking} onClick={() => void handleUnlink()}>
                {t("unlinkProcess")}
              </Button>
            )}
          </div>
          {picker}
        </>
      ) : (
        <>
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              icon={<LinkIcon className="h-4 w-4" />}
              onClick={() => setPicking((open) => !open)}
              aria-expanded={picking}
            >
              {t("linkProcess")}
            </Button>
            <ButtonLink
              size="sm"
              href={`/generate-document?${query}`}
              icon={<ArrowUpTrayIcon className="h-4 w-4" />}
            >
              {t("importProcess")}
            </ButtonLink>
            {ctx.canGenerate && (
              <Button
                size="sm"
                variant={drafts.length === 0 && !formOpen ? "primary" : "secondary"}
                icon={<SparklesIcon className="h-4 w-4" />}
                loading={generating}
                aria-expanded={formOpen}
                onClick={() => ctx.setFormOpen(target, !formOpen)}
              >
                {generating ? t("generatingDraft") : t("generateDraft")}
              </Button>
            )}
          </div>
          <p className="mt-2 text-xs text-ink-3">{t("notLinkedHelp")}</p>
          {picker}
          {ctx.canGenerate && formOpen && (
            <DescribeForm
              text={describeText}
              base={base}
              documents={ctx.documents}
              path={target.path}
              running={generating}
              onChange={(text) => ctx.setText(target, text)}
              onBaseChange={(name) => ctx.setBase(target, name)}
              onSubmit={() => void ctx.generate(target, describeText.trim(), base)}
              onCancel={() => ctx.setFormOpen(target, false)}
              t={t}
            />
          )}
        </>
      )}

      {generating && (
        <div className="relative mt-3 overflow-x-auto pb-1">
          <FlowSteps steps={draftFlow} running label={t("draftFlowLabel")} />
        </div>
      )}

      {[generateError, error].map(
        (message, i) =>
          message && (
            <Notice key={i} tone="error" className="mt-3">
              {message}
            </Notice>
          ),
      )}

      {drafts.length > 0 && (
        <div className="mt-5">
          <h3 className="mb-2 text-sm font-semibold text-ink">{t("draftsTitle")}</h3>
          <ul className="divide-y divide-hairline border-y border-hairline">
            {drafts.map((draft, i) => (
              <DraftRow key={draft._id} draft={draft} query={query} newest={i === 0} onError={setError} t={t} />
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

/** Inline picker (not a modal): search, up to 8 archive names (route matches first), Cancel. */
function ProcessPicker({
  documents,
  routeMatches,
  onPick,
  onCancel,
  t,
}: {
  documents: ReadonlyArray<{ name: string }> | undefined;
  routeMatches: readonly string[];
  onPick: (documentName: string) => Promise<void>;
  onCancel: () => void;
  t: T;
}) {
  const tc = useT("common");
  const [search, setSearch] = useState("");
  const [linking, setLinking] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const names = useMemo(() => {
    const routeSet = new Set(routeMatches);
    const q = search.trim().toLowerCase();
    return (documents ?? [])
      .map((d) => d.name)
      .filter((name) => name.toLowerCase().includes(q))
      .sort((a, b) => Number(routeSet.has(b)) - Number(routeSet.has(a)) || a.localeCompare(b));
  }, [documents, routeMatches, search]);

  const visible = names.slice(0, PICKER_LIMIT);
  const routeSet = new Set(routeMatches);

  const pick = async (name: string) => {
    setLinking(name);
    try {
      await onPick(name);
    } finally {
      setLinking(null);
    }
  };

  return (
    <div className="mt-3 space-y-2">
      <Input
        ref={inputRef}
        type="search"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") onCancel();
        }}
        placeholder={t("pickerPlaceholder")}
        aria-label={t("pickerSearch")}
      />
      {documents === undefined ? (
        <div className="space-y-2" aria-hidden>
          <Skeleton className="h-8 w-full" />
          <Skeleton className="h-8 w-full" />
        </div>
      ) : visible.length === 0 ? (
        <p className="py-2 text-sm text-ink-3">{documents.length === 0 ? t("pickerArchiveEmpty") : t("pickerEmpty")}</p>
      ) : (
        <ul className="divide-y divide-hairline border-y border-hairline">
          {visible.map((name) => (
            <li key={name}>
              <button
                type="button"
                disabled={linking !== null}
                aria-busy={linking === name || undefined}
                onClick={() => void pick(name)}
                className="flex w-full items-center gap-2 px-2 py-2 text-left text-sm transition-colors hover:bg-panel disabled:pointer-events-none disabled:opacity-50"
              >
                <DataObject className="h-4 w-4 shrink-0 text-ink-2" />
                <span className="min-w-0 flex-1 break-words text-ink">{name}</span>
                {routeSet.has(name) && <span className="shrink-0 text-xs text-ink-3">{t("pickerRouteMatch")}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
      {names.length > PICKER_LIMIT && <p className="text-xs text-ink-3">{t("pickerMore", { shown: PICKER_LIMIT, count: names.length })}</p>}
      <div>
        <Button size="sm" variant="ghost" onClick={onCancel}>
          {tc("cancel")}
        </Button>
      </div>
    </div>
  );
}

/**
 * "Describe the process": an optional description for the next draft, with two pickers that insert exact
 * archive references at the caret. Mounted only while open, so the inventory is read only then. The text
 * itself lives in the hook (Ctx.texts). Top-level on purpose: a component declared inside ProcessDetail
 * would remount on every keystroke and drop the textarea's focus.
 */
function DescribeForm({
  text,
  base,
  documents,
  path,
  running,
  onChange,
  onBaseChange,
  onSubmit,
  onCancel,
  t,
}: {
  text: string;
  /** The archive process the draft starts from (T088), or null for a new process. */
  base: string | null;
  documents: ReadonlyArray<{ name: string }> | undefined;
  path: string;
  running: boolean;
  onChange: (text: string) => void;
  onBaseChange: (name: string | null) => void;
  onSubmit: () => void;
  onCancel: () => void;
  t: T;
}) {
  const tc = useT("common");
  const inventory = useQuery(api.processDrafts.inventory, {});
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const envRefs = inventory?.envRefs ?? [];
  const subprocesses = inventory?.subprocesses ?? [];
  const pickersOff = running || inventory === undefined;
  // The whole archive, ranked for this endpoint. The suggestions read all of it; the picker lists BASE_LIMIT.
  const ranked = useMemo(() => rankBaseProcesses((documents ?? []).map((d) => d.name), path), [documents, path]);
  const suggestions = useMemo(() => (base ? [] : suggestBaseProcesses(text, ranked)), [base, text, ranked]);
  // A chosen base stays listed past the cap, so the select always shows what submit will port.
  const baseOptions = useMemo(() => {
    const listed = ranked.slice(0, BASE_LIMIT);
    return base && !listed.includes(base) ? [...listed, base] : listed;
  }, [ranked, base]);

  /**
   * Inserts at the caret, or appends when the caret is unknown, with a space before it when the text
   * before the caret ends in a non-space. An insertion that would pass MAX_DRAFT_INSTRUCTIONS is skipped
   * rather than cut, because a cut reference would be broken. maxLength only limits typing.
   */
  const insert = (insertion: string) => {
    const el = textareaRef.current;
    const start = el?.selectionStart ?? text.length;
    const end = el?.selectionEnd ?? start;
    const before = text.slice(0, start);
    const after = text.slice(end);
    const lead = before.length > 0 && !/\s$/.test(before) ? " " : "";
    const inserted = `${lead}${insertion}`;
    if (before.length + inserted.length + after.length <= MAX_DRAFT_INSTRUCTIONS) {
      onChange(before + inserted + after);
      const caret = before.length + inserted.length;
      window.requestAnimationFrame(() => {
        el?.focus();
        el?.setSelectionRange(caret, caret);
      });
    } else {
      el?.focus();
    }
  };

  return (
    <div className="mt-3 space-y-3">
      <Field label={t("describeLabel")} hint={t("describeHint")}>
        {({ id, describedBy }) => (
          <Textarea
            ref={textareaRef}
            id={id}
            aria-describedby={describedBy}
            rows={6}
            maxLength={MAX_DRAFT_INSTRUCTIONS}
            value={text}
            disabled={running}
            onChange={(e) => onChange(e.target.value)}
            placeholder={t("describePlaceholder")}
          />
        )}
      </Field>
      <p className="text-right text-xs text-ink-3">{t("charCount", { count: text.length, max: MAX_DRAFT_INSTRUCTIONS })}</p>

      {suggestions.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {suggestions.map((name) => (
            // A plain button, not Button: Button's base class is whitespace-nowrap, and a long archive name must wrap.
            <button
              key={name}
              type="button"
              disabled={running}
              onClick={() => onBaseChange(name)}
              className="inline-flex max-w-full items-center rounded-control border border-line/80 bg-surface px-3 py-1.5 text-left text-sm font-medium leading-snug text-ink transition-colors duration-150 hover:bg-panel active:bg-panel/70 disabled:pointer-events-none disabled:opacity-50 break-words"
            >
              {t("baseProcessSuggest", { name })}
            </button>
          ))}
        </div>
      )}

      <div className="grid gap-2 sm:grid-cols-2">
        {/* Controlled at "" so each pick resets the select to its first option. */}
        <select
          aria-label={t("insertEnv")}
          className="field-input"
          value=""
          disabled={pickersOff || envRefs.length === 0}
          onChange={(e) => {
            if (e.target.value) insert(`{{${e.target.value}}}`);
          }}
        >
          <option value="">{inventory !== undefined && envRefs.length === 0 ? t("envEmpty") : t("insertEnv")}</option>
          {envRefs.map((ref) => (
            <option key={ref} value={ref}>
              {ref}
            </option>
          ))}
        </select>
        <select
          aria-label={t("insertSubprocess")}
          className="field-input"
          value=""
          disabled={pickersOff || subprocesses.length === 0}
          onChange={(e) => {
            const picked = subprocesses.find((s) => s.uniqueIdentifier === e.target.value);
            if (picked) insert(`"${picked.name}"`);
          }}
        >
          <option value="">
            {inventory !== undefined && subprocesses.length === 0 ? t("subprocessEmpty") : t("insertSubprocess")}
          </option>
          {subprocesses.map((s) => (
            <option key={s.uniqueIdentifier} value={s.uniqueIdentifier}>
              {s.name}
            </option>
          ))}
        </select>
      </div>

      <Field label={t("baseProcessLabel")} hint={t("baseProcessHint")}>
        {({ id, describedBy }) => (
          <Select
            id={id}
            aria-describedby={describedBy}
            value={base ?? ""}
            disabled={running || documents === undefined}
            onChange={(e) => onBaseChange(e.target.value === "" ? null : e.target.value)}
          >
            <option value="">{t("baseProcessNone")}</option>
            {baseOptions.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </Select>
        )}
      </Field>

      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="primary" loading={running} onClick={onSubmit}>
          {base ? t("portSubmit") : t("generateDraftSubmit")}
        </Button>
        <Button size="sm" variant="secondary" disabled={running} onClick={onCancel}>
          {tc("cancel")}
        </Button>
      </div>
    </div>
  );
}

/** Kind label per draft step kind. Plain steps (and round-9 rows, which have no kind) show no label. */
const STEP_KIND_LABEL = {
  step: null,
  http: "kindHttp",
  subprocess: "kindSubprocess",
  mapping: "kindMapping",
} as const satisfies Record<DraftStepKind, string | null>;

/** One draft step: name and kind label, description, then the details its kind carries. */
function DraftStepItem({ step, t }: { step: DraftStepRow; t: T }) {
  const labelKey = step.kind ? STEP_KIND_LABEL[step.kind] : null;
  return (
    <li className="break-words">
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
        <span className="font-medium text-ink">{step.name}</span>
        {labelKey && <span className="text-xs text-ink-3">{t(labelKey)}</span>}
      </div>
      {step.description && <p className="text-ink-2">{step.description}</p>}
      {step.kind === "http" && step.http && (
        <p className="break-all font-mono text-ink-2">{`${step.http.method} ${step.http.url}`}</p>
      )}
      {step.kind === "subprocess" && step.subprocess && <p className="text-ink-2">{t("callsSubprocess", { name: step.subprocess.name })}</p>}
      {step.kind === "mapping" && step.mappings && step.mappings.length > 0 && (
        <ul className="mt-1 space-y-0.5">
          {step.mappings.map((m, j) => (
            <li key={j} className="break-all font-mono text-ink-2">{`${m.from} → ${m.to}`}</li>
          ))}
        </ul>
      )}
      {step.envRefs && step.envRefs.length > 0 && (
        <p className="mt-1 text-ink-2">
          {t("envRefsLabel")}{" "}
          <span className="break-all font-mono">{step.envRefs.join(", ")}</span>
        </p>
      )}
      {step.note && <p className="text-ink-2">{`${t("noteLabel")} ${step.note}`}</p>}
    </li>
  );
}

/** T081 — how many problems the export check lists under a draft at once. */
const PROBLEM_LIST_LIMIT = 8;

type DraftExportResult = { check: BundleValidation; derived: DerivedField[] };

/**
 * T081 — the structural check of one draft's Frends export, built the same way as its download. Null
 * when the check itself can't run; the row then says so instead of showing a result.
 */
function draftExportCheck(processJson: string): DraftExportResult | null {
  try {
    const { text, derived } = buildBundleDetailed([processJson]);
    return { check: validateFrendsBundle(text), derived };
  } catch {
    return null;
  }
}

/** T081 — the export check under a draft: a pass line, or a warning with the problems behind it. Static text. */
function DraftExportCheck({ result, t }: { result: DraftExportResult | null; t: T }) {
  if (!result) return <p className="mt-2 text-xs text-ink-3">{t("exportCheckUnavailable")}</p>;
  const { check, derived } = result;
  const problems = check.issues.filter((issue) => issue.severity === "error");
  const warnings = check.issues.filter((issue) => issue.severity === "warning").length;
  return (
    <div className="mt-2 text-sm">
      {check.ok ? (
        <>
          <p className="flex gap-2 text-ink">
            <CheckCircleIcon aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-ok" />
            <span className="min-w-0 break-words">{t("exportCheckOk")}</span>
          </p>
          {derived.length > 0 && <p className="mt-1 pl-6 text-xs text-ink-3">{t("exportDerived")}</p>}
        </>
      ) : (
        <div className="rounded-control border border-gateway/70 bg-gateway-soft px-3 py-2 text-ink">
          <p className="flex gap-2">
            <ExclamationTriangleIcon aria-hidden className="mt-0.5 h-4 w-4 shrink-0" />
            <span className="min-w-0 break-words">
              {problems.length === 1 ? t("exportCheckFailedOne") : t("exportCheckFailedMany", { count: problems.length })}
            </span>
          </p>
          <details className="mt-1 pl-6">
            <summary className="cursor-pointer text-ink-2 hover:text-ink">{t("exportShowProblems")}</summary>
            <ul className="mt-1 list-disc space-y-0.5 pl-4 text-xs text-ink-2">
              {problems.slice(0, PROBLEM_LIST_LIMIT).map((issue, i) => (
                <li key={i} className="break-words">
                  {issue.message}
                </li>
              ))}
            </ul>
            {problems.length > PROBLEM_LIST_LIMIT && (
              <p className="mt-1 text-xs text-ink-3">{t("exportMoreProblems", { count: problems.length - PROBLEM_LIST_LIMIT })}</p>
            )}
            <p className="mt-2 text-xs text-ink-2">{t("exportFixHint")}</p>
          </details>
        </div>
      )}
      {warnings > 0 && (
        <p className="mt-1 text-xs text-ink-3">{warnings === 1 ? t("exportWarningsOne") : t("exportWarningsMany", { count: warnings })}</p>
      )}
    </div>
  );
}

/**
 * T088 — "Based on {name}": only the name is the link. The sentence is read without its name, then split at the
 * {name} slot, so the translation keeps the word order it needs.
 */
function BasedOnLine({ name, t }: { name: string; t: T }) {
  const [before, after = ""] = t("basedOn").split("{name}");
  return (
    <p className="mt-0.5 break-words text-sm text-ink-2">
      {before}
      <Link
        href={docHref(name)}
        className="font-medium text-ink underline decoration-line/60 underline-offset-2 hover:text-flow"
      >
        {name}
      </Link>
      {after}
    </p>
  );
}

/**
 * What a draft's diagram names as its start: its endpoint ("GET /items"), or for a draft without one (round 18)
 * how it starts: the trigger.
 */
export function draftStartLabel(draft: Pick<Draft, "method" | "path" | "trigger" | "schedule">, t: T): string {
  if (draft.method !== undefined && draft.path !== undefined) return `${draft.method} ${draft.path}`;
  if (draft.trigger !== "schedule") return t("triggerManual");
  const schedule = draft.schedule;
  if (!schedule) return t("triggerSchedule");
  if (schedule.every === "day") return t("triggerScheduleDay", { time: schedule.at });
  if (schedule.every === "hours") {
    return schedule.interval === 1 ? t("triggerScheduleHourOne") : t("triggerScheduleHours", { count: schedule.interval });
  }
  return schedule.interval === 1 ? t("triggerScheduleMinuteOne") : t("triggerScheduleMinutes", { count: schedule.interval });
}

/**
 * One draft: name, "Draft" label, description, the user's own description, ordered steps, and its three actions.
 * Endpoint drafts pass `query` (the endpoint's link to its document); a draft without an endpoint passes none.
 * `highlighted` marks the draft just created on the APIs page.
 */
export function DraftRow({
  draft,
  query,
  newest,
  highlighted = false,
  onError,
  t,
}: {
  draft: Draft;
  query?: string | undefined;
  newest: boolean;
  highlighted?: boolean | undefined;
  onError: (message: string | null) => void;
  t: T;
}) {
  const errorMessage = useErrorMessage();
  const remove = useMutation(api.processDrafts.remove);
  const [deleting, setDeleting] = useState(false);
  // The newest draft opens with its diagram shown; bpmn-js loads only when a diagram opens.
  const [showDiagram, setShowDiagram] = useState(newest);
  const rowRef = useRef<HTMLLIElement>(null);

  useEffect(() => {
    if (highlighted) rowRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [highlighted]);

  // T081 — the export check, computed once per draft's processJson.
  const exportCheck = useMemo(() => draftExportCheck(draft.processJson), [draft.processJson]);

  const handleDownload = () => {
    onError(null);
    try {
      downloadDraftBundle([draft.processJson], `${safeFileName(draft.name, "draft")}.json`);
    } catch {
      onError(t("downloadFailed"));
    }
  };

  const handleDelete = async () => {
    if (!confirm(t("deleteDraftConfirm"))) return;
    onError(null);
    setDeleting(true);
    try {
      await remove({ id: draft._id });
      showSuccess(t("draftDeleted"));
    } catch (e) {
      onError(errorMessage(e));
      setDeleting(false);
    }
  };

  return (
    <li ref={rowRef} className={cx("py-4", highlighted && "-mx-3 rounded-control bg-flow-soft px-3")}>
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
        <span className="min-w-0 break-words text-sm font-semibold text-ink">{draft.name}</span>
        <span className="text-xs text-ink-3">{t("draftLabel")}</span>
      </div>
      {draft.basedOn && <BasedOnLine name={draft.basedOn} t={t} />}
      {draft.description && <p className="mt-0.5 break-words text-sm text-ink-2">{draft.description}</p>}
      {draft.instructions && (
        <details className="mt-2">
          <summary className="cursor-pointer text-sm text-ink-2 hover:text-ink">{t("yourDescription")}</summary>
          <p className="mt-1 whitespace-pre-wrap break-words text-sm text-ink-2">{draft.instructions}</p>
        </details>
      )}
      {draft.changes && draft.changes.length > 0 && (
        <details className="mt-2">
          <summary className="cursor-pointer text-sm text-ink-2 hover:text-ink">
            {t("changesTitle", { count: draft.changes.length })}
          </summary>
          <ul className="mt-1 list-disc space-y-1 pl-5 text-sm text-ink-2 marker:text-ink-3">
            {draft.changes.map((change, i) => (
              <li key={i} className="break-words">
                <strong className="font-medium text-ink">{change.elementName}</strong> — {change.field}: {change.reason}
              </li>
            ))}
          </ul>
        </details>
      )}
      {showDiagram && (
        <>
          <DraftDiagram
            processJson={draft.processJson}
            label={t("diagramLabel", {
              name: draft.name,
              route: draftStartLabel(draft, t),
              steps: draft.steps.map((step) => step.name).join(", "),
            })}
            missingText={t("diagramMissing")}
            failedText={t("diagramFailed")}
          />
          <p className="mt-1 text-xs text-ink-3">{t("diagramNote")}</p>
        </>
      )}
      {draft.steps.length > 0 && (
        <ol className="mt-2 list-decimal space-y-2 pl-5 text-sm marker:text-ink-3">
          {draft.steps.map((step, i) => (
            <DraftStepItem key={i} step={step} t={t} />
          ))}
        </ol>
      )}
      <p className="mt-2 text-xs text-ink-3">{t("draftNote")}</p>
      <DraftExportCheck result={exportCheck} t={t} />
      <div className="mt-3 flex flex-wrap gap-2">
        <ButtonLink
          size="sm"
          variant={newest ? "primary" : "secondary"}
          href={query ? `/generate-document?draft=${draft._id}&${query}` : `/generate-document?draft=${draft._id}`}
          icon={<DocumentTextIcon className="h-4 w-4" />}
        >
          {t("generateDocs")}
        </ButtonLink>
        <Button
          size="sm"
          icon={showDiagram ? <EyeSlashIcon className="h-4 w-4" /> : <EyeIcon className="h-4 w-4" />}
          aria-expanded={showDiagram}
          onClick={() => setShowDiagram((shown) => !shown)}
        >
          {showDiagram ? t("hideDiagram") : t("showDiagram")}
        </Button>
        <Button size="sm" icon={<ArrowDownTrayIcon className="h-4 w-4" />} onClick={handleDownload}>
          {t("downloadDraft")}
        </Button>
        <Button size="sm" variant="ghost" icon={<TrashIcon className="h-4 w-4" />} loading={deleting} onClick={() => void handleDelete()}>
          {t("deleteDraft")}
        </Button>
      </div>
    </li>
  );
}
