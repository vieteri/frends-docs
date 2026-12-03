"use client";

/**
 * Document evaluation as a process: Document → Original input → Evaluation.
 * The action runs in the Evaluation step. The result is a score breakdown: the overall
 * score, then one row per criterion with its feedback and the issues, gaps or suggestions behind it.
 */
import { useState, type FormEvent } from "react";
import { useAction } from "convex/react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { CheckCircleIcon, ExclamationTriangleIcon, LightBulbIcon, MinusCircleIcon } from "@heroicons/react/20/solid";
import { Button, DataObject, Disclosure, EmptyState, Field, FlowSteps, Notice, TaskGlyph, Select, SkeletonRows, TaskBox, Textarea, cx, type FlowStep } from "@/components/ui";
import { useFormat, useT } from "@/i18n/I18nProvider";
import { useErrorMessage } from "@/lib/useErrorMessage";
import { api } from "../../convex/_generated/api";
import type { Evaluation as EvaluationResult } from "../../convex/evaluate";

interface DocumentEvaluatorProps {
  document: string;
  onDocumentChange: (value: string) => void;
  /** Offered through the quiet "Use a sample document" action while the document is empty. */
  sampleDocument?: string | undefined;
  originalInput: string;
  onOriginalInputChange: (value: string) => void;
  onEvaluationComplete?: ((evaluation: EvaluationResult) => void) | undefined;
}

type T = ReturnType<typeof useT<"evaluate">>;
type Fmt = ReturnType<typeof useFormat>;
type IconType = typeof CheckCircleIcon;

/** The evaluation focus the action accepts. The server still scores all five criteria. */
const FOCUS_LABEL = {
  comprehensive: "focusComprehensive",
  technical: "focusTechnical",
  language: "focusLanguage",
  structure: "focusStructure",
} as const;
type Focus = keyof typeof FOCUS_LABEL;
const FOCUSES = Object.keys(FOCUS_LABEL) as Focus[];

/** The original input as the action's text argument; objects become pretty-printed JSON. */
function originalInputText(input: unknown): string | undefined {
  if (input === undefined || input === null || input === "") return undefined;
  return typeof input === "string" ? input : JSON.stringify(input, null, 2);
}

/** Scores are 0-100 from the model; the bar and the number never leave that range. */
function clampScore(score: number): number {
  return Math.min(100, Math.max(0, score));
}

/** Rank 1-10 from the overall score (80 → 8). */
function clampRank(score: number): number {
  return Math.min(10, Math.max(1, Math.round(score / 10)));
}

/** Band colour of a score: ok ≥80, flow 60–79, gateway 40–59, err below 40. */
function bandFill(score: number): string {
  if (score >= 80) return "bg-ok";
  if (score >= 60) return "bg-ink-2"; // flow blue is reserved for actions and state
  if (score >= 40) return "bg-gateway";
  return "bg-err";
}

export function DocumentEvaluator({
  document,
  onDocumentChange,
  sampleDocument,
  originalInput,
  onOriginalInputChange,
  onEvaluationComplete,
}: DocumentEvaluatorProps) {
  const t = useT("evaluate");
  const fmt = useFormat();
  const errorMessage = useErrorMessage();
  const evaluate = useAction(api.evaluate.evaluate);
  const [focus, setFocus] = useState<Focus>("comprehensive");
  const [evaluation, setEvaluation] = useState<EvaluationResult | null>(null);
  const [isEvaluating, setIsEvaluating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Captured once at mount: Disclosure binds `open` to this value, so a live binding would snap it shut as the user clears the text.
  const [originalStartsOpen] = useState(() => originalInput.trim() !== "");
  const sample = sampleDocument ?? "";

  const hasDocument = document.trim() !== "";
  const hasOriginal = originalInput.trim() !== "";
  const started = isEvaluating || evaluation !== null || error !== null;

  const steps: FlowStep[] = [
    { id: "document", label: t("stepDocument"), state: hasDocument ? "done" : "todo" },
    {
      id: "original",
      label: t("stepOriginal"),
      // Optional: once a run starts, a missing original input is a finished step, not a gap.
      state: hasOriginal || started ? "done" : "todo",
      ...(!hasOriginal && started ? { detail: t("notProvided") } : {}),
    },
    {
      id: "evaluation",
      label: t("stepEvaluation"),
      state: isEvaluating ? "active" : error !== null ? "error" : evaluation !== null ? "done" : "todo",
    },
  ];

  const evaluateDocument = async () => {
    if (!hasDocument) {
      setError(t("errorEmpty"));
      return;
    }

    setIsEvaluating(true);
    setError(null);
    setEvaluation(null);

    try {
      const text = originalInputText(originalInput);
      const result = await evaluate({
        document,
        ...(text !== undefined ? { originalInput: text } : {}),
        evaluationFocus: focus,
      });
      setEvaluation(result);
      onEvaluationComplete?.(result);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setIsEvaluating(false);
    }
  };

  const onSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    void evaluateDocument();
  };

  return (
    <div className="space-y-6">
      <div className="overflow-x-auto pb-1">
        <FlowSteps steps={steps} running={isEvaluating} label={t("flowLabel")} />
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2 lg:items-start">
        {/* Left lane: the document and its optional original input, then the action. */}
        <TaskBox
          as="form"
          onSubmit={onSubmit}
          title={t("inputsLabel")}
          icon={<DataObject />}
          aria-label={t("inputsLabel")}
          bodyClassName="space-y-5"
        >
          <div className="space-y-2">
            <Field label={t("documentLabel")} hint={t("documentHint", { count: fmt.number(document.length) })}>
              {({ id, describedBy }) => (
                <Textarea
                  id={id}
                  aria-describedby={describedBy}
                  value={document}
                  onChange={(e) => onDocumentChange(e.target.value)}
                  rows={16}
                  placeholder={t("documentPlaceholder")}
                />
              )}
            </Field>
            {/* Only while empty: filling it would overwrite text the user has pasted. */}
            {!hasDocument && sample !== "" && (
              <Button variant="ghost" size="sm" className="-ml-3" onClick={() => onDocumentChange(sample)}>
                {t("useSample")}
              </Button>
            )}
          </div>

          <Disclosure summary={t("originalToggle")} defaultOpen={originalStartsOpen}>
            <Field label={t("originalLabel")} hint={t("originalHint")}>
              {({ id, describedBy }) => (
                <Textarea
                  id={id}
                  aria-describedby={describedBy}
                  value={originalInput}
                  onChange={(e) => onOriginalInputChange(e.target.value)}
                  rows={6}
                  placeholder={t("originalPlaceholder")}
                  className="font-mono text-sm"
                />
              )}
            </Field>
          </Disclosure>

          <Field label={t("focusLabel")} hint={t("focusHint")}>
            {({ id, describedBy }) => (
              <Select
                id={id}
                aria-describedby={describedBy}
                value={focus}
                onChange={(e) => setFocus(e.target.value as Focus)}
                disabled={isEvaluating}
              >
                {FOCUSES.map((f) => (
                  <option key={f} value={f}>
                    {t(FOCUS_LABEL[f])}
                  </option>
                ))}
              </Select>
            )}
          </Field>

          <div className="flex items-center justify-end border-t border-hairline pt-4">
            <Button type="submit" variant="primary" loading={isEvaluating} disabled={!hasDocument}>
              {isEvaluating ? t("submitting") : t("submit")}
            </Button>
          </div>
        </TaskBox>

        <div className="min-w-0 space-y-4">
          {error !== null && (
            <Notice tone="error" title={t("errorTitle")}>
              {error}
            </Notice>
          )}
          {/* Right lane: the same stroke as the input lane. Empty until a run, active while running, then the result. */}
          {isEvaluating ? (
            <TaskBox title={t("resultTitle")} icon={<TaskGlyph />} active aria-busy="true">
              <SkeletonRows rows={5} />
            </TaskBox>
          ) : evaluation !== null ? (
            <ResultView evaluation={evaluation} t={t} fmt={fmt} />
          ) : (
            <TaskBox title={t("resultTitle")} icon={<TaskGlyph />}>
              <EmptyState icon={<DataObject />} title={t("emptyTitle")} body={t("emptyBody")} />
            </TaskBox>
          )}
        </div>
      </div>
    </div>
  );
}

function ResultView({ evaluation: e, t, fmt }: { evaluation: EvaluationResult; t: T; fmt: Fmt }) {
  return (
    <TaskBox title={t("resultTitle")} icon={<TaskGlyph />}>
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
        <div>
          <p className="text-sm text-ink-2">{t("overall")}</p>
          <p className="mt-1 flex items-baseline gap-1 tabular">
            <span className="text-2xl font-semibold text-ink">{fmt.number(Math.round(clampScore(e.overallScore)))}</span>
            <span className="text-base text-ink-3">/100</span>
          </p>
        </div>
        <p className="text-sm font-medium text-ink-2">{t("rank", { rank: clampRank(e.overallScore) })}</p>
      </div>

      {e.summary.trim() !== "" && (
        <section className="mt-5 border-t border-hairline pt-5" aria-labelledby="evaluate-summary">
          <h3 id="evaluate-summary" className="mb-2 text-sm font-semibold text-ink">
            {t("summaryLabel")}
          </h3>
          <div className="doc-prose">
            <ReactMarkdown remarkPlugins={[remarkGfm]}>{e.summary}</ReactMarkdown>
          </div>
        </section>
      )}

      <section className="mt-5 border-t border-hairline pt-5" aria-label={t("criteriaLabel")}>
        <ul className="divide-y divide-hairline">
          {criterionRows(e, t).map((row) => (
            <li key={row.id} className="py-4 first:pt-0 last:pb-0">
              <div className="flex items-baseline justify-between gap-3">
                <h3 className="text-sm font-semibold text-ink">{row.name}</h3>
                <p className="tabular text-sm text-ink">
                  <span className="font-semibold">{fmt.number(Math.round(clampScore(row.score)))}</span>
                  <span className="text-ink-3">/100</span>
                </p>
              </div>
              <ScoreBar score={row.score} className="mt-2" />
              <p className="mt-2 text-sm leading-6 text-ink-2">{row.feedback}</p>
              {row.lists.some((l) => l.items.length > 0) && (
                <div className={cx("mt-3 grid gap-4", row.lists.length > 1 && "sm:grid-cols-2")}>
                  {row.lists.map((list) => (
                    <ListBlock key={list.label} {...list} />
                  ))}
                </div>
              )}
            </li>
          ))}
        </ul>
      </section>

      {e.recommendations.length > 0 && (
        <section className="mt-5 border-t border-hairline pt-5" aria-labelledby="evaluate-recommendations">
          <h3 id="evaluate-recommendations" className="mb-2 text-sm font-semibold text-ink">
            {t("recommendationsLabel")}
          </h3>
          <ol className="list-decimal space-y-2 pl-5 text-sm leading-6 text-ink-2 marker:text-ink-3">
            {e.recommendations.map((item, i) => (
              <li key={i}>{item}</li>
            ))}
          </ol>
        </section>
      )}
    </TaskBox>
  );
}

type ListSpec = { label: string; items: string[]; icon: IconType; tone: string };
type CriterionRow = { id: string; name: string; score: number; feedback: string; lists: ListSpec[] };

function criterionRows(e: EvaluationResult, t: T): CriterionRow[] {
  return [
    {
      id: "accuracy",
      name: t("criterionAccuracy"),
      score: e.accuracy.score,
      feedback: e.accuracy.feedback,
      lists: [{ label: t("issuesLabel"), items: e.accuracy.issues, icon: ExclamationTriangleIcon, tone: "text-err" }],
    },
    {
      id: "completeness",
      name: t("criterionCompleteness"),
      score: e.completeness.score,
      feedback: e.completeness.feedback,
      lists: [{ label: t("missingSectionsLabel"), items: e.completeness.missingSections, icon: MinusCircleIcon, tone: "text-err" }],
    },
    {
      id: "clarity",
      name: t("criterionClarity"),
      score: e.clarity.score,
      feedback: e.clarity.feedback,
      lists: [{ label: t("suggestionsLabel"), items: e.clarity.suggestions, icon: LightBulbIcon, tone: "text-ink-2" }],
    },
    {
      id: "technicalValue",
      name: t("criterionTechnicalValue"),
      score: e.technicalValue.score,
      feedback: e.technicalValue.feedback,
      lists: [
        { label: t("strengthsLabel"), items: e.technicalValue.strengths, icon: CheckCircleIcon, tone: "text-ok" },
        { label: t("improvementsLabel"), items: e.technicalValue.improvements, icon: LightBulbIcon, tone: "text-ink-2" },
      ],
    },
    {
      id: "languageQuality",
      name: t("criterionLanguageQuality"),
      score: e.languageQuality.score,
      feedback: e.languageQuality.feedback,
      lists: [{ label: t("issuesLabel"), items: e.languageQuality.issues, icon: ExclamationTriangleIcon, tone: "text-err" }],
    },
  ];
}

function ScoreBar({ score, className }: { score: number; className?: string | undefined }) {
  const pct = clampScore(score);
  return (
    <div aria-hidden className={cx("h-1.5 w-full overflow-hidden rounded-full bg-hairline", className)}>
      <div className={cx("h-full rounded-full transition-[width] duration-300 motion-reduce:transition-none", bandFill(pct))} style={{ width: `${pct}%` }} />
    </div>
  );
}

/** A compact bullet list with a small icon; renders nothing when empty. */
function ListBlock({ label, items, icon: Icon, tone }: ListSpec) {
  if (items.length === 0) return null;
  return (
    <div className="min-w-0">
      <p className="text-sm font-medium text-ink">{label}</p>
      <ul className="mt-1.5 space-y-1.5">
        {items.map((item, i) => (
          <li key={i} className="flex gap-2 text-sm leading-6 text-ink-2">
            <Icon className={cx("mt-1 h-4 w-4 shrink-0", tone)} aria-hidden />
            <span className="min-w-0">{item}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export default DocumentEvaluator;
