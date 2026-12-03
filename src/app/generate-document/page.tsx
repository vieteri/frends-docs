"use client";

/**
 * Generate document: a process export becomes a documentation draft, shown as a running process.
 * Export → similar docs → draft → evaluate → save. The flow row is derived from the run row and
 * the page state; the draft streams into the Document lane while Claude writes it. Convex calls,
 * the ?id= edit prefill and the rank mapping are the same as before.
 */
import Link from "next/link";
import { Suspense, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useSearchParams } from "next/navigation";
import { Editor, type Monaco } from "@monaco-editor/react";
import { useAction, useMutation, useQueries, useQuery } from "convex/react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { OpenElsewhereNotice, useDocumentElsewhere } from "@/components/DocumentElsewhere";
import { useDocLanguage } from "@/components/ProcessImportPanel";
import { RequireAuth } from "@/components/RequireAuth";
import { showError, showSuccess } from "@/components/Toast";
import { useTheme } from "@/contexts/ThemeContext";
import {
  Button,
  ButtonLink,
  cx,
  DataObject,
  Disclosure,
  EmptyState,
  Field,
  FlowSteps,
  Input,
  Notice,
  Page,
  PageHeader,
  rowListClass,
  Segmented,
  Skeleton,
  SkeletonRows,
  Spinner,
  TaskBox,
  TaskGlyph,
  Textarea,
  type FlowStep,
  type FlowStepState,
} from "@/components/ui";
import { useT } from "@/i18n/I18nProvider";
import { useErrorMessage } from "@/lib/useErrorMessage";
import { api } from "../../../convex/_generated/api";
import type { Doc, Id } from "../../../convex/_generated/dataModel";
import type { Evaluation } from "../../../convex/evaluate";
import { ENDPOINT_METHODS, type EndpointMethod, type LinkOrigin } from "../../../convex/lib/apiTypes";
import { parseFrendsUpload } from "../../../convex/lib/frendsBundle";

type T = ReturnType<typeof useT<"generate">>;
type RunRow = Pick<Doc<"generations">, "status" | "text" | "exampleNames">;

type FlowFacts = {
  /** The process input was rejected (empty or not JSON) or the run could not be started. */
  exportFailed: boolean;
  runStarted: boolean;
  /** The run row: undefined while it loads, null when it is missing. */
  run: RunRow | null | undefined;
  hasDraft: boolean;
  evaluation: Evaluation | null;
  evaluating: boolean;
  evaluationFailed: boolean;
  saving: boolean;
  saved: boolean;
  saveFailed: boolean;
};

/** Name and description come from the process JSON; anything unreadable yields blanks. */
function readProcessFields(json: string): { name: string; description: string } {
  if (!json.trim()) return { name: "", description: "" };
  try {
    const parsed = JSON.parse(json) as { name?: unknown; description?: unknown };
    return {
      name: typeof parsed.name === "string" ? parsed.name : "",
      description: typeof parsed.description === "string" ? parsed.description : "",
    };
  } catch {
    return { name: "", description: "" };
  }
}

/** Empty or unparseable input yields the message for the field; valid input yields "". */
function validateProcessJson(json: string, t: T): string {
  if (!json.trim()) return t("emptyInput");
  try {
    JSON.parse(json);
  } catch {
    return t("invalidJson");
  }
  const bundle = readFrendsExport(json);
  if (bundle.kind === "many") return t("exportHasMany", { count: bundle.count });
  return "";
}

/**
 * Frends wraps every export, even of one process, in a multi-process file (PascalCase,
 * `Processes: [...]`). One process is converted to the single-export shape the app stores; several
 * can't be documented together here (the APIs page imports them in bulk).
 */
function readFrendsExport(text: string): { kind: "plain" } | { kind: "one"; json: string } | { kind: "many"; count: number } {
  if (!/"(Processes|ElementParameters)"\s*:/.test(text)) return { kind: "plain" };
  const upload = parseFrendsUpload(text);
  if (!upload.ok || upload.processes[0]?.processJson === text) return { kind: "plain" };
  if (upload.processes.length > 1) return { kind: "many", count: upload.processes.length };
  try {
    return { kind: "one", json: JSON.stringify(JSON.parse(upload.processes[0]!.processJson), null, 2) };
  } catch {
    return { kind: "plain" };
  }
}

/** Convex ids are 32 lowercase alphanumeric characters. Checked before a query: a malformed id makes Convex throw. */
const CONVEX_ID = /^[a-z0-9]{32}$/;

/** The endpoint a document documents: its spec, its method and the spec's own path key. */
type EndpointRef = { specId: Id<"specs">; method: EndpointMethod; path: string };

/**
 * The endpoint context from ?specId=&method=&path= or, when the URL lacks it, from the draft
 * (?draft=). useQueries returns a failed query as an Error value, where useQuery would throw during
 * render, so a server error shows a notice instead of crashing the page.
 */
function useEndpointContext(params: { get(name: string): string | null }) {
  const specParam = params.get("specId") || null;
  const pathParam = params.get("path") || null;
  const methodParam = params.get("method") || null;
  const draftParam = params.get("draft") || null;
  const method = ENDPOINT_METHODS.find((m) => m === methodParam) ?? null;

  const urlEndpoint: EndpointRef | null =
    specParam !== null && pathParam !== null && method !== null && CONVEX_ID.test(specParam)
      ? { specId: specParam as Id<"specs">, method, path: pathParam }
      : null;
  const urlSpecMalformed = specParam !== null && pathParam !== null && method !== null && !CONVEX_ID.test(specParam);
  const draftId = draftParam !== null && CONVEX_ID.test(draftParam) ? (draftParam as Id<"processDrafts">) : null;
  const draftMalformed = draftParam !== null && !CONVEX_ID.test(draftParam);

  const draftQueries = useMemo(
    () => (draftId ? { draft: { query: api.processDrafts.get, args: { id: draftId } } } : {}),
    [draftId],
  );
  // undefined while loading, null when the draft is not found (or not the caller's), an Error when the query failed.
  const draftResult = useQueries(draftQueries).draft as Doc<"processDrafts"> | null | Error | undefined;
  const draft = draftResult && !(draftResult instanceof Error) ? draftResult : null;
  const draftFailed = draftId !== null && (draftResult === null || draftResult instanceof Error);

  // A draft without an endpoint (round 18) generates documentation without linking it to an endpoint.
  const draftEndpoint: EndpointRef | null =
    draft && draft.specId && draft.method && draft.path !== undefined
      ? { specId: draft.specId, method: draft.method, path: draft.path }
      : null;
  const endpoint = urlEndpoint ?? draftEndpoint;
  const endpointSpecId = endpoint?.specId ?? null;
  const specQueries = useMemo(
    () => (endpointSpecId ? { spec: { query: api.specs.get, args: { id: endpointSpecId } } } : {}),
    [endpointSpecId],
  );
  const specResult = useQueries(specQueries).spec as Doc<"specs"> | null | Error | undefined;
  // Null while loading or when the spec is not the caller's; the notice then names "this API".
  const specName = specResult && !(specResult instanceof Error) ? specResult.specName : null;

  return {
    draftId,
    draft,
    endpoint,
    specName,
    loadFailed: urlSpecMalformed || draftMalformed || draftFailed,
  };
}

/**
 * A translated sentence with its "METHOD path" run in mono. t() returns a finished string, so the run
 * is found by its text: the endpoint is interpolated before the spec name, so the first match is it.
 */
function renderWithEndpoint(text: string, endpointLabel: string): ReactNode {
  const at = text.indexOf(endpointLabel);
  if (at < 0) return text;
  return (
    <>
      {text.slice(0, at)}
      <span className="font-mono">{endpointLabel}</span>
      {text.slice(at + endpointLabel.length)}
    </>
  );
}

const MONACO_THEME = "frends";

/** A design token ("r g b" triple on <html>) as a Monaco colour, with an optional 0-1 alpha. */
function tokenColor(name: string, alpha?: number): string | undefined {
  const parts = getComputedStyle(document.documentElement).getPropertyValue(name).trim().split(/\s+/).map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return undefined;
  const hex = (n: number) => n.toString(16).padStart(2, "0");
  return `#${parts.map(hex).join("")}${alpha === undefined ? "" : hex(Math.round(alpha * 255))}`;
}

/**
 * Registers the editor theme from the live CSS tokens, so the editor matches the app in light and
 * dark. Only the theme on <html> is readable, so this runs at mount and again on every theme change
 * (defineTheme re-applies a theme that is already active).
 */
function defineTokenTheme(monaco: Monaco) {
  const dark = document.documentElement.classList.contains("dark");
  const ink = tokenColor("--ink");
  const ink2 = tokenColor("--ink-2");
  const ink3 = tokenColor("--ink-3");
  const rule = (token: string, color: string | undefined, fontStyle?: string) => ({
    token,
    ...(color ? { foreground: color.slice(1) } : {}),
    ...(fontStyle ? { fontStyle } : {}),
  });
  const colors: Record<string, string | undefined> = {
    "editor.background": tokenColor("--surface"),
    "editor.foreground": ink,
    "editorGutter.background": tokenColor("--surface"),
    "editorLineNumber.foreground": ink3,
    "editorLineNumber.activeForeground": ink2,
    "editorCursor.foreground": tokenColor("--flow"),
    "editor.selectionBackground": tokenColor("--flow", 0.25),
    "editor.inactiveSelectionBackground": tokenColor("--flow", 0.12),
    "editor.lineHighlightBackground": tokenColor("--panel"),
    "editor.lineHighlightBorder": tokenColor("--panel", 0),
    "editorIndentGuide.background1": tokenColor("--hairline"),
    "editorWidget.background": tokenColor("--surface"),
    "editorWidget.border": tokenColor("--hairline"),
    "scrollbarSlider.background": tokenColor("--hairline", 0.6),
    "scrollbarSlider.hoverBackground": tokenColor("--ink-3", 0.5),
    "scrollbarSlider.activeBackground": tokenColor("--ink-3", 0.7),
    focusBorder: tokenColor("--flow", 0),
  };
  monaco.editor.defineTheme(MONACO_THEME, {
    base: dark ? "vs-dark" : "vs",
    inherit: false,
    // Markdown reads by weight and tone, not hue: headings and markers bold, code and links softer.
    rules: [
      rule("", ink),
      rule("keyword", ink, "bold"),
      rule("strong", ink, "bold"),
      rule("emphasis", ink, "italic"),
      rule("variable", ink2),
      rule("string", ink2),
      rule("comment", ink3),
    ],
    colors: Object.fromEntries(Object.entries(colors).filter((entry): entry is [string, string] => entry[1] !== undefined)),
  });
}

/**
 * The process as five steps. Similar docs is current only until text starts streaming (an empty
 * example list is ambiguous, so the text decides). A rejected input marks Process export; a failed
 * run marks Draft, because the draft is the task the run was producing.
 */
function flowFor(f: FlowFacts, t: T): FlowStep[] {
  const run = f.run;
  const text = run?.text ?? "";
  const live = f.runStarted && (run === undefined || run?.status === "pending" || run?.status === "running");
  const failed = f.runStarted && (run === null || run?.status === "error");
  const searching = live && text === "";
  const streaming = live && text !== "";

  let similar: FlowStepState = f.hasDraft ? "done" : "todo";
  let draft: FlowStepState = f.hasDraft ? "done" : "todo";
  if (f.runStarted) {
    similar = searching ? "active" : "done";
    if (streaming) draft = "active";
    else if (failed) draft = "error";
    else if (run?.status === "done") draft = "done";
    else draft = "todo";
  }

  const evaluate: FlowStepState = f.evaluating ? "active" : f.evaluationFailed ? "error" : f.evaluation ? "done" : "todo";
  const save: FlowStepState = f.saving ? "active" : f.saveFailed ? "error" : f.saved ? "done" : "todo";
  const similarCount = run?.exampleNames.length ?? 0;

  return [
    { id: "export", label: t("stepExport"), state: f.exportFailed ? "error" : f.runStarted || f.hasDraft ? "done" : "active" },
    {
      id: "similar",
      label: t("stepSimilar"),
      state: similar,
      ...(similarCount > 0 ? { detail: t("docsCount", { count: similarCount }) } : {}),
    },
    { id: "draft", label: t("stepDraft"), state: draft },
    {
      id: "evaluate",
      label: t("stepEvaluate"),
      state: evaluate,
      ...(f.evaluation ? { detail: `${f.evaluation.overallScore}/100` } : {}),
    },
    { id: "save", label: t("stepSave"), state: save },
  ];
}

export default function GenerateDocumentPage() {
  return (
    <Suspense
      fallback={
        <Page>
          <SkeletonRows rows={4} />
        </Page>
      }
    >
      <RequireAuth>
        <GenerateDocumentContent />
      </RequireAuth>
    </Suspense>
  );
}

function GenerateDocumentContent() {
  const t = useT("generate");
  const errorMessage = useErrorMessage();
  const { theme } = useTheme();
  const searchParams = useSearchParams();
  const editId = searchParams.get("id"); // Stored document to edit, from ?id=
  // Endpoint the document documents (?specId=&method=&path=), or the endpoint of a draft (?draft=).
  const { draftId, draft, endpoint, specName, loadFailed } = useEndpointContext(searchParams);

  const [promptInput, setPromptInput] = useState<string>("");
  // True after a pasted Frends multi-process file with one process was converted in place.
  const [convertedExport, setConvertedExport] = useState<boolean>(false);
  const [llmResponse, setLlmResponse] = useState<string>("");
  const [editableMarkdown, setEditableMarkdown] = useState<string>("");
  const [debouncedMarkdownForPreview, setDebouncedMarkdownForPreview] = useState<string>("");
  const [isLoading, setIsLoading] = useState<boolean>(false); // start request in flight
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [processError, setProcessError] = useState<string>(""); // the input was rejected: shown on the field
  const [startError, setStartError] = useState<string>(""); // the run could not be started
  const [saved, setSaved] = useState<{ name: string; created: boolean } | null>(null);
  const [saveError, setSaveError] = useState<string>("");
  // Linking the saved document to the endpoint; the document is saved whether or not this succeeds.
  const [linked, setLinked] = useState<{ endpoint: EndpointRef; error: string | null } | null>(null);
  const [rankInput, setRankInput] = useState<number>(5);
  // Language the document is written in; remembered per browser, shared with Import processes.
  const [docLanguage, setDocLanguage] = useDocLanguage();

  // Evaluation state
  const [evaluation, setEvaluation] = useState<Evaluation | null>(null);
  const [isEvaluating, setIsEvaluating] = useState<boolean>(false);
  const [evaluationError, setEvaluationError] = useState<string>("");

  // Generation run started from this page; its row streams in through useQuery.
  const [generationId, setGenerationId] = useState<Id<"generations"> | null>(null);
  const startGeneration = useMutation(api.generate.start);
  const generation = useQuery(api.generate.get, generationId ? { id: generationId } : "skip");

  // Edit mode: the stored document to prefill from.
  const documentToEdit = useQuery(api.documents.get, editId ? { name: editId } : "skip");
  // Not in this space: it may be in another one (T124), which is offered in place of the load error.
  const { loading: elsewhereLoading, elsewhere } = useDocumentElsewhere(editId ?? "", documentToEdit === null);
  const upsertDocument = useMutation(api.documents.upsert);
  const evaluateDocument = useAction(api.evaluate.evaluate);
  const linkEndpoint = useMutation(api.apiLinks.link);

  const prefilledEditId = useRef<string | null>(null);
  const prefilledDraftId = useRef<string | null>(null);
  const debounceTimer = useRef<NodeJS.Timeout | null>(null);
  const processInputRef = useRef<HTMLTextAreaElement>(null);
  const monacoRef = useRef<Monaco | null>(null);

  // Read from the process JSON on every change, so the fields always follow the input.
  const { name: extractedName, description: extractedDescription } = useMemo(
    () => readProcessFields(promptInput),
    [promptInput],
  );

  const generationRunning =
    generationId !== null && (generation === undefined || generation?.status === "pending" || generation?.status === "running");
  const generationFailure = generation?.status === "error" ? errorMessage(generation.error ?? "") : "";
  const generationMissing = generationId !== null && generation === null;
  // A run that finished but was cut off keeps its document; the note explains why.
  const cutOffNote = generation?.status === "done" && generation.error ? generation.error : "";
  const doneDocument = generation?.status === "done" ? generation.document : undefined;
  const streamedText = generation?.text ?? "";
  const isBusy = isLoading || generationRunning;
  const isInitialLoading = !!editId && (documentToEdit === undefined || elsewhereLoading);
  const initialError = !!editId && documentToEdit === null;
  const hasDraft = llmResponse !== "";
  const showDraft = !isBusy && (hasDraft || !!editId) && !initialError;
  // Generation errors live in the Document lane; the empty state steps aside for them.
  const hasRunProblem = generationFailure !== "" || generationMissing;
  const busy = isBusy || isEvaluating || isSaving;

  const flow = flowFor(
    {
      exportFailed: processError !== "" || startError !== "",
      runStarted: generationId !== null,
      run: generation,
      hasDraft,
      evaluation,
      evaluating: isEvaluating,
      evaluationFailed: evaluationError !== "",
      saving: isSaving,
      saved: saved !== null,
      saveFailed: saveError !== "",
    },
    t,
  );

  // Edit mode: fill the form from the stored document once. Later live updates
  // to the same row must not overwrite what the user is editing.
  useEffect(() => {
    if (!editId) {
      prefilledEditId.current = null;
      return;
    }
    if (!documentToEdit || prefilledEditId.current === editId) return;
    prefilledEditId.current = editId;

    // Pre-populate the form with existing data
    setPromptInput(documentToEdit.bpmn || "");
    setLlmResponse(documentToEdit.document || "");
    setEditableMarkdown(documentToEdit.document || "");
    setDebouncedMarkdownForPreview(documentToEdit.document || "");
    setRankInput(documentToEdit.rank || 5);
  }, [editId, documentToEdit]);

  // Draft mode: the draft's process JSON fills the input once. Text already typed is kept, and editId
  // (a stored document) takes precedence over a draft.
  useEffect(() => {
    if (!draftId) {
      prefilledDraftId.current = null;
      return;
    }
    if (editId || !draft || prefilledDraftId.current === draftId) return;
    prefilledDraftId.current = draftId;
    setPromptInput((current) => (current === "" ? draft.processJson : current));
  }, [draftId, draft, editId]);

  useEffect(() => {
    setEditableMarkdown(llmResponse);
    setDebouncedMarkdownForPreview(llmResponse);
  }, [llmResponse]);

  // When a run finishes, its final document goes where the old fetch result went.
  useEffect(() => {
    if (doneDocument !== undefined) {
      setLlmResponse(doneDocument);
      setEditableMarkdown(doneDocument);
      setDebouncedMarkdownForPreview(doneDocument);
    }
  }, [doneDocument]);

  // The Monaco theme is built from the tokens, so it is rebuilt when the app theme flips. The
  // class on <html> is already applied when `theme` changes (ThemeContext toggles it first).
  useEffect(() => {
    const monaco = monacoRef.current;
    if (!monaco) return;
    defineTokenTheme(monaco);
    monaco.editor.setTheme(MONACO_THEME);
  }, [theme]);

  useEffect(() => {
    return () => {
      if (debounceTimer.current) {
        clearTimeout(debounceTimer.current);
      }
    };
  }, []);

  const handleSubmit = async (event: FormEvent<HTMLElement>) => {
    event.preventDefault();
    setStartError("");
    // Rejected input stops here, before anything of the current draft is cleared.
    const problem = validateProcessJson(promptInput, t);
    setProcessError(problem);
    if (problem) {
      processInputRef.current?.focus();
      return;
    }

    setLlmResponse("");
    setGenerationId(null);
    // A new run replaces the draft, so the evaluation and save that described the old one are cleared.
    setEvaluation(null);
    setEvaluationError("");
    setSaved(null);
    setSaveError("");
    setLinked(null);

    setIsLoading(true);
    try {
      // The run continues server-side; the generation query follows it to done or error.
      const id = await startGeneration({ processJson: promptInput, language: docLanguage });
      setGenerationId(id);
    } catch (err: unknown) {
      setStartError(errorMessage(err));
    } finally {
      setIsLoading(false);
    }
  };

  const handleSave = async () => {
    if (!extractedName.trim()) {
      setSaveError(t("nameMissing"));
      return;
    }
    if (!editableMarkdown.trim()) {
      setSaveError(t("saveNeedsDocument"));
      return;
    }

    const name = extractedName;
    // Captured before the first await: the endpoint and origin are the ones on screen when saving starts.
    const target = endpoint;
    const origin: LinkOrigin = draft ? "generated" : "imported";
    setIsSaving(true);
    setSaveError("");
    setSaved(null);
    setLinked(null);
    try {
      // Upsert overwrites the document with the same name.
      const result = await upsertDocument({
        name,
        description: extractedDescription,
        bpmn: promptInput,
        document: editableMarkdown,
        rank: rankInput,
      });
      setSaved({ name, created: result.created });
      showSuccess(result.created ? t("savedCreated") : t("savedUpdated"));
      if (target) {
        // A failed link gets its own notice; it must not turn the saved document into a save error.
        try {
          await linkEndpoint({ specId: target.specId, method: target.method, path: target.path, documentName: name, origin });
          setLinked({ endpoint: target, error: null });
        } catch (err: unknown) {
          setLinked({ endpoint: target, error: errorMessage(err) });
        }
      }
    } catch (err: unknown) {
      setSaveError(errorMessage(err));
    } finally {
      setIsSaving(false);
    }
  };

  const handleEvaluate = async () => {
    if (!editableMarkdown.trim()) {
      setEvaluationError(t("evaluateNeedsDocument"));
      return;
    }

    setIsEvaluating(true);
    setEvaluationError("");
    setEvaluation(null);

    try {
      const result = await evaluateDocument({
        document: editableMarkdown,
        // The process JSON is the source the document is checked against.
        ...(promptInput.trim() ? { originalInput: promptInput } : {}),
        evaluationFocus: "comprehensive",
      });
      setEvaluation(result);

      // Auto-update quality rank with scaled score (0-100 to 1-10)
      const scaledScore = Math.round(result.overallScore / 10);
      setRankInput(Math.max(1, Math.min(10, scaledScore)));
    } catch (err) {
      setEvaluationError(errorMessage(err));
    } finally {
      setIsEvaluating(false);
    }
  };

  const copyMarkdown = async () => {
    try {
      await navigator.clipboard.writeText(editableMarkdown);
      showSuccess(t("copied"));
    } catch (err) {
      showError(errorMessage(err));
    }
  };

  const onMarkdownChange = (value: string | undefined) => {
    const newMarkdown = value || "";
    setEditableMarkdown(newMarkdown);
    if (debounceTimer.current) {
      clearTimeout(debounceTimer.current);
    }
    debounceTimer.current = setTimeout(() => {
      setDebouncedMarkdownForPreview(newMarkdown);
    }, 2000);
  };

  return (
    <Page>
      <PageHeader title={editId ? t("titleEdit") : t("title")} description={editId ? t("descriptionEdit") : t("description")} />

      {/* relative: the flow's absolutely placed parts clip inside this scroller instead of widening the page. */}
      <div className="relative mb-6 overflow-x-auto pb-1 sm:mb-8">
        <FlowSteps
          steps={flow.map((step, i) =>
            i === 0
              ? {
                  ...step,
                  // The primary action sits on the flow, at the task it starts (direction contract).
                  action: (
                    <Button type="submit" form="generate-form" size="sm" variant={showDraft || hasDraft ? "secondary" : "primary"} loading={isBusy}>
                      {isBusy ? t("generating") : editId ? t("regenerate") : t("generate")}
                    </Button>
                  ),
                }
              : step,
          )}
          running={busy}
          label={t("flowLabel")}
        />
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] lg:gap-8">
        {/* Left lane: the process export, and the generate action right under the field it acts on. */}
        <TaskBox
          as="form"
          id="generate-form"
          onSubmit={(e) => void handleSubmit(e)}
          title={t("exportTitle")}
          icon={<TaskGlyph />}
        >
          {isInitialLoading ? (
            <div aria-hidden className="space-y-4">
              <div className="skeleton h-52 rounded-control" />
              <div className="skeleton h-10 w-40 rounded-control" />
            </div>
          ) : (
            <>
              {loadFailed && (
                <Notice tone="error" className="mb-5">
                  {t("endpointLoadFailed")}
                </Notice>
              )}
              {endpoint && (
                <Notice tone="info" className="mb-5">
                  <span className="block">
                    {renderWithEndpoint(
                      t("endpointNotice", { method: endpoint.method, path: endpoint.path, specName: specName ?? t("thisApi") }),
                      `${endpoint.method} ${endpoint.path}`,
                    )}
                  </span>
                  {draft && <span className="mt-1 block">{t("draftNotice")}</span>}
                </Notice>
              )}
              <Field
                label={<>{t("processLabel")} <span aria-hidden className="text-err">*</span></>}
                hint={t("processHint")}
                error={processError || undefined}
              >
                {({ id, describedBy, invalid }) => (
                  <Textarea
                    ref={processInputRef}
                    id={id}
                    name="promptInput"
                    rows={8}
                    spellCheck={false}
                    value={promptInput}
                    onChange={(e) => {
                      const read = readFrendsExport(e.target.value);
                      setPromptInput(read.kind === "one" ? read.json : e.target.value);
                      setConvertedExport(read.kind === "one");
                      if (read.kind === "many") setProcessError(t("exportHasMany", { count: read.count }));
                      else if (processError) setProcessError("");
                    }}
                    placeholder={t("processPlaceholder")}
                    disabled={isBusy}
                    aria-invalid={invalid || undefined}
                    aria-describedby={describedBy}
                    className="font-mono text-sm"
                  />
                )}
              </Field>

              {convertedExport && (
                <Notice tone="info" className="mt-4">
                  {t("exportConverted")}
                </Notice>
              )}
              {startError && (
                <Notice tone="error" className="mt-4">
                  {startError}
                </Notice>
              )}

              <Field label={t("docLanguageLabel")} hint={t("docLanguageHint")} className="mt-5">
                {({ describedBy }) => (
                  <fieldset
                    disabled={isBusy}
                    aria-describedby={describedBy}
                    className={cx("min-w-0", isBusy && "opacity-60")}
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

              {(extractedName || extractedDescription) && (
                <dl className={cx("mt-5", rowListClass)}>
                  <div className="flex flex-col gap-0.5 py-2.5 sm:flex-row sm:gap-4">
                    <dt className="text-sm text-ink-3 sm:w-28 sm:shrink-0">{t("extractedName")}</dt>
                    <dd className="min-w-0 break-words text-sm font-medium text-ink">{extractedName}</dd>
                  </div>
                  <div className="flex flex-col gap-0.5 py-2.5 sm:flex-row sm:gap-4">
                    <dt className="text-sm text-ink-3 sm:w-28 sm:shrink-0">{t("extractedDescription")}</dt>
                    <dd className="min-w-0 break-words text-sm text-ink-2">{extractedDescription}</dd>
                  </div>
                </dl>
              )}

              {/* Rarely changed: collapsed at the bottom of the form. Evaluate may rewrite the value; the summary shows it. */}
              <Disclosure
                summary={t("moreOptions")}
                meta={t("rankValue", { rank: rankInput })}
                className="mt-5 border-t border-hairline pt-4"
              >
                <Field label={t("rankLabel")} hint={t("rankHint")}>
                  {({ id, describedBy }) => (
                    <Input
                      id={id}
                      type="number"
                      inputMode="numeric"
                      min={1}
                      max={10}
                      value={rankInput}
                      onChange={(e) => setRankInput(Math.max(1, Math.min(10, parseInt(e.target.value, 10) || 5)))}
                      disabled={isBusy}
                      aria-describedby={describedBy}
                      className="max-w-32"
                    />
                  )}
                </Field>
              </Disclosure>
            </>
          )}
        </TaskBox>

        {/* Right lane: example docs feeding the draft, the streamed draft, the editor, what happens next. */}
        <TaskBox
          title={t("documentTitle")}
          icon={<DataObject />}
          active={isBusy}
          aria-busy={isBusy || undefined}
        >
          {isInitialLoading ? (
            <div aria-hidden className="skeleton h-80 rounded-control" />
          ) : (
            <div className="space-y-5">
              {elsewhere && editId ? (
                <OpenElsewhereNotice name={editId} elsewhere={elsewhere} />
              ) : (
                initialError && <Notice tone="error">{t("loadFailed")}</Notice>
              )}
              {generationFailure && (
                <Notice tone="error" title={t("failedTitle")}>
                  {generationFailure}
                </Notice>
              )}
              {generationMissing && <Notice tone="error">{t("runMissing")}</Notice>}
              {cutOffNote && (
                <Notice tone="warning" title={t("cutOffTitle")}>
                  {cutOffNote}
                </Notice>
              )}

              {generation && generation.exampleNames.length > 0 && (
                <ExampleInputs names={generation.exampleNames} t={t} />
              )}

              {isBusy ? (
                <div className="space-y-4">
                  <p className="flex items-center gap-2 text-sm text-ink-2">
                    <Spinner className="text-flow" />
                    {streamedText === "" ? t("searching") : t("writing")}
                  </p>
                  {streamedText === "" ? (
                    <div aria-hidden className="space-y-3 pt-2">
                      <Skeleton className="w-2/5" />
                      <Skeleton className="w-4/5" />
                      <Skeleton className="w-3/5" />
                    </div>
                  ) : (
                    <div className="doc-prose">
                      <ReactMarkdown remarkPlugins={[remarkGfm]}>{streamedText}</ReactMarkdown>
                      <span aria-hidden className="ml-0.5 inline-block h-4 w-1.5 animate-pulse bg-flow align-middle" />
                    </div>
                  )}
                </div>
              ) : showDraft ? (
                <div className="space-y-5">
                  {/* One hairline between the panes; no frames inside the lane. */}
                  <div className="grid xl:grid-cols-2">
                    <div className="min-w-0 pb-4 xl:pb-0 xl:pr-4">
                      <h3 className="mb-2 text-sm font-semibold text-ink">{t("editorTitle")}</h3>
                      <div className="h-80 xl:h-96">
                        <Editor
                          height="100%"
                          language="markdown"
                          theme={MONACO_THEME}
                          beforeMount={(monaco) => {
                            monacoRef.current = monaco;
                            defineTokenTheme(monaco);
                          }}
                          value={editableMarkdown}
                          onChange={onMarkdownChange}
                          options={{
                            wordWrap: "on",
                            minimap: { enabled: false },
                            automaticLayout: true,
                            scrollBeyondLastLine: false,
                            lineNumbersMinChars: 3,
                            renderLineHighlight: "line",
                            overviewRulerLanes: 0,
                            hideCursorInOverviewRuler: true,
                            padding: { top: 8, bottom: 8 },
                          }}
                        />
                      </div>
                    </div>
                    <div className="min-w-0 border-t border-hairline pt-4 xl:border-l xl:border-t-0 xl:pl-4 xl:pt-0">
                      <h3 className="mb-2 text-sm font-semibold text-ink">{t("previewTitle")}</h3>
                      <div className="doc-prose h-80 overflow-auto xl:h-96">
                        <ReactMarkdown remarkPlugins={[remarkGfm]}>{debouncedMarkdownForPreview}</ReactMarkdown>
                      </div>
                    </div>
                  </div>

                  <div className="border-t border-hairline pt-4">
                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        variant="secondary"
                        loading={isEvaluating}
                        disabled={!editableMarkdown.trim()}
                        onClick={() => void handleEvaluate()}
                      >
                        {isEvaluating ? t("evaluating") : t("evaluate")}
                      </Button>
                      <Button
                        variant="primary"
                        loading={isSaving}
                        disabled={!extractedName.trim() || !editableMarkdown.trim()}
                        onClick={() => void handleSave()}
                      >
                        {isSaving ? t("saving") : editId ? t("updateArchive") : t("saveToArchive")}
                      </Button>
                      <Button variant="ghost" className="sm:ml-auto" onClick={() => void copyMarkdown()}>
                        {t("copyMarkdown")}
                      </Button>
                    </div>

                    {!extractedName.trim() && <Notice tone="warning" className="mt-4">{t("nameMissing")}</Notice>}
                    {saveError && (
                      <Notice tone="error" className="mt-4">
                        {saveError}
                      </Notice>
                    )}
                    {saved && (
                      <Notice
                        tone="success"
                        className="mt-4"
                        action={
                          <ButtonLink href={`/documents/${encodeURIComponent(saved.name)}`} variant="ghost" size="sm">
                            {t("openSaved")}
                          </ButtonLink>
                        }
                      >
                        {saved.created ? t("savedCreated") : t("savedUpdated")}
                      </Notice>
                    )}
                    {linked && linked.error === null && (
                      <Notice
                        tone="success"
                        className="mt-4"
                        action={
                          <ButtonLink href={`/apis?spec=${encodeURIComponent(linked.endpoint.specId)}`} variant="ghost" size="sm">
                            {t("backToApi")}
                          </ButtonLink>
                        }
                      >
                        {renderWithEndpoint(
                          t("linkedNotice", { method: linked.endpoint.method, path: linked.endpoint.path }),
                          `${linked.endpoint.method} ${linked.endpoint.path}`,
                        )}
                      </Notice>
                    )}
                    {linked && linked.error !== null && (
                      <Notice tone="error" className="mt-4">
                        {t("linkFailed", { error: linked.error })}
                      </Notice>
                    )}
                    {evaluationError && (
                      <Notice tone="error" className="mt-4">
                        {evaluationError}
                      </Notice>
                    )}
                    {evaluation && <EvaluationResult evaluation={evaluation} rank={rankInput} t={t} />}
                  </div>
                </div>
              ) : initialError || hasRunProblem ? null : (
                <EmptyState icon={<DataObject />} title={t("emptyTitle")} body={t("emptyBody")} />
              )}
            </div>
          )}
        </TaskBox>
      </div>
    </Page>
  );
}

/**
 * The example docs the draft is based on: secondary detail, so it sits behind a Disclosure above the
 * draft and the document stays dominant. It renders in the same place in every run state, so the
 * disclosure keeps its open state when the text starts to stream.
 */
function ExampleInputs({ names, t }: { names: string[]; t: T }) {
  return (
    <Disclosure summary={t("basedOn")} meta={t("docsCount", { count: names.length })}>
      <ul className={rowListClass}>
        {names.map((name) => (
          <li key={name} className="min-w-0">
            <Link
              href={`/documents/${encodeURIComponent(name)}`}
              title={name}
              className="flex min-w-0 items-center gap-2 py-2.5 text-sm text-ink hover:underline hover:decoration-flow hover:underline-offset-4"
            >
              <DataObject className="h-4 w-4 shrink-0 text-ink-2" />
              <span className="truncate">{name}</span>
            </Link>
          </li>
        ))}
      </ul>
    </Disclosure>
  );
}

function EvaluationResult({ evaluation, rank, t }: { evaluation: Evaluation; rank: number; t: T }) {
  const criteria = [
    { label: t("criterionAccuracy"), score: evaluation.accuracy.score },
    { label: t("criterionCompleteness"), score: evaluation.completeness.score },
    { label: t("criterionClarity"), score: evaluation.clarity.score },
    { label: t("criterionTechnical"), score: evaluation.technicalValue.score },
    { label: t("criterionLanguage"), score: evaluation.languageQuality.score },
  ];
  return (
    <section aria-labelledby="generate-evaluation" className="mt-5 border-t border-hairline pt-4">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h3 id="generate-evaluation" className="text-sm font-semibold text-ink">
          {t("evaluationTitle")}
        </h3>
        <p className="font-mono text-sm text-ink">{t("scoreRank", { score: evaluation.overallScore, rank })}</p>
      </div>
      <p className="mt-2 text-sm leading-6 text-ink-2">{evaluation.summary}</p>
      <Disclosure summary={t("evaluationDetails")} className="mt-3">
        <ul className={rowListClass}>
          {criteria.map((c) => (
            <li key={c.label} className="flex items-center justify-between gap-4 py-2 text-sm">
              <span className="text-ink-2">{c.label}</span>
              <span className="font-mono text-ink">{c.score}/100</span>
            </li>
          ))}
        </ul>
        {evaluation.recommendations.length > 0 && (
          <div className="mt-4">
            <h4 className="text-sm font-semibold text-ink">{t("recommendations")}</h4>
            <ul className="mt-1 list-disc space-y-1 pl-5 text-sm text-ink-2">
              {evaluation.recommendations.slice(0, 3).map((rec) => (
                <li key={rec}>{rec}</li>
              ))}
            </ul>
          </div>
        )}
      </Disclosure>
    </section>
  );
}
