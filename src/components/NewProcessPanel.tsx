"use client";

/**
 * Round 18 — "New process" on the APIs page: a draft without an endpoint that starts manually or on a schedule
 * (SPEC-standalone-drafts answers 1–6). One TaskBox form: name, how it starts, what it does, and an optional copy
 * of an archived process. The form only checks and collects; StandaloneDrafts makes the call, so a draft still being
 * written survives the panel closing, and its result shows in the list section.
 */
import { useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { useQuery } from "convex/react";
import { PlusIcon, SparklesIcon, TrashIcon, XMarkIcon } from "@heroicons/react/24/outline";
import { Button, Field, Input, Notice, Segmented, Select, TaskBox, Textarea } from "@/components/ui";
import { useT } from "@/i18n/I18nProvider";
import { api } from "../../convex/_generated/api";
import {
  MAX_DRAFT_INSTRUCTIONS,
  type DraftTriggerKind,
  type ManualParameter,
  type ScheduleSpec,
} from "../../convex/lib/apiTypes";

/** Most parameters a manual trigger takes from this panel. */
export const MAX_PARAMETERS = 20;

/** Largest repeat per unit: a schedule repeats every 1–23 hours or every 1–59 minutes (apiTypes ScheduleSpec). */
export const INTERVAL_MAX = { hours: 23, minutes: 59 } as const;

/** "HH:MM" from a time input: 00:00 to 23:59. */
const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

export type RepeatMode = "day" | "interval";
export type IntervalUnit = "hours" | "minutes";

/** One parameter row. `key` keeps React rows apart while the user edits; the arguments never carry it. */
export type ParameterRow = { key: number; name: string; description: string };

/** Everything the form holds. `every` is typed text, parsed by buildCreateArgs. */
export type NewProcessForm = {
  name: string;
  trigger: DraftTriggerKind;
  repeat: RepeatMode;
  /** "HH:MM" from the time input. */
  at: string;
  every: string;
  unit: IntervalUnit;
  parameters: ParameterRow[];
  instructions: string;
  /** The archived process the draft copies, or null for a new one. */
  baseName: string | null;
};

export const INITIAL_NEW_PROCESS_FORM: NewProcessForm = {
  name: "",
  trigger: "manual",
  repeat: "day",
  at: "02:00",
  every: "2",
  unit: "hours",
  parameters: [],
  instructions: "",
  baseName: null,
};

/** Message keys of the client-side checks. */
export type NewProcessErrorKey =
  | "errName"
  | "errTime"
  | "errIntervalHours"
  | "errIntervalMinutes"
  | "errParamName"
  | "errParamDuplicate"
  | "errInstructions";

export type NewProcessFieldErrors = Partial<Record<"name" | "time" | "interval" | "parameters" | "instructions", NewProcessErrorKey>>;

/** The arguments of processDrafts.create. Optional keys are left out, never set to undefined. */
export type CreateDraftArgs = {
  name: string;
  instructions: string;
  trigger: DraftTriggerKind;
  schedule?: ScheduleSpec;
  parameters?: ManualParameter[];
  baseName?: string;
};

export type BuildCreateResult = { ok: true; args: CreateDraftArgs } | { ok: false; errors: NewProcessFieldErrors };

/**
 * The create arguments for the form, or the first problem in each field.
 * A copy (baseName set) sends `trigger: "manual"` and no schedule or parameters: the copy keeps its base's own start
 * (SPEC S3), and the start fields are hidden while copying, so their values are never checked or sent.
 */
export function buildCreateArgs(form: NewProcessForm): BuildCreateResult {
  const name = form.name.trim();
  const instructions = form.instructions.trim();
  const errors: NewProcessFieldErrors = {};
  if (name === "") errors.name = "errName";

  if (form.baseName !== null) {
    if (errors.name) return { ok: false, errors };
    return { ok: true, args: { name, instructions, trigger: "manual", baseName: form.baseName } };
  }

  if (instructions === "") errors.instructions = "errInstructions";

  let schedule: ScheduleSpec | undefined;
  let parameters: ManualParameter[] | undefined;
  if (form.trigger === "schedule") {
    if (form.repeat === "day") {
      if (TIME_PATTERN.test(form.at)) schedule = { every: "day", at: form.at };
      else errors.time = "errTime";
    } else {
      const typed = form.every.trim();
      const interval = /^\d+$/.test(typed) ? Number(typed) : Number.NaN;
      if (Number.isInteger(interval) && interval >= 1 && interval <= INTERVAL_MAX[form.unit]) {
        schedule = { every: form.unit, interval };
      } else {
        errors.interval = form.unit === "hours" ? "errIntervalHours" : "errIntervalMinutes";
      }
    }
  } else {
    const names = form.parameters.map((row) => row.name.trim());
    if (names.some((n) => n === "")) errors.parameters = "errParamName";
    else if (new Set(names).size !== names.length) errors.parameters = "errParamDuplicate";
    else parameters = form.parameters.map((row) => ({ name: row.name.trim(), description: row.description.trim() }));
  }

  if (Object.keys(errors).length > 0) return { ok: false, errors };
  const args: CreateDraftArgs = { name, instructions, trigger: form.trigger };
  if (schedule) args.schedule = schedule;
  if (parameters) args.parameters = parameters;
  return { ok: true, args };
}

/**
 * The "New process" form. `busy` locks the form while the owner writes the draft; `error` is that write's failure.
 * Escape and Cancel stay available while busy: the write goes on and its result is shown in the list section.
 */
export function NewProcessPanel({
  busy,
  error,
  onSubmit,
  onClose,
}: {
  busy: boolean;
  error: string | null;
  onSubmit: (args: CreateDraftArgs) => void;
  onClose: () => void;
}) {
  const t = useT("apis");
  const tc = useT("common");
  const archive = useQuery(api.documents.list);
  const nameRef = useRef<HTMLInputElement>(null);
  const nextKey = useRef(0);

  const [form, setForm] = useState<NewProcessForm>(INITIAL_NEW_PROCESS_FORM);
  const [attempted, setAttempted] = useState(false);
  const [copySearch, setCopySearch] = useState("");

  useEffect(() => {
    nameRef.current?.focus();
  }, []);

  const check = buildCreateArgs(form);
  // Problems show only after the first submit, then follow the form as it changes.
  const errors: NewProcessFieldErrors = attempted && !check.ok ? check.errors : {};
  const copying = form.baseName !== null;

  const archiveNames = useMemo(() => (archive ?? []).map((doc) => doc.name).sort((a, b) => a.localeCompare(b)), [archive]);
  // The chosen archive process stays in the list even when the search hides it, so the select always shows what is copied.
  const copyOptions = useMemo(() => {
    const query = copySearch.trim().toLowerCase();
    const matches = archiveNames.filter((name) => name.toLowerCase().includes(query));
    return form.baseName !== null && !matches.includes(form.baseName) ? [form.baseName, ...matches] : matches;
  }, [archiveNames, copySearch, form.baseName]);

  const update = (patch: Partial<NewProcessForm>) => setForm((prev) => ({ ...prev, ...patch }));

  const addParameter = () => {
    const key = nextKey.current++;
    setForm((prev) =>
      prev.parameters.length >= MAX_PARAMETERS ? prev : { ...prev, parameters: [...prev.parameters, { key, name: "", description: "" }] },
    );
  };
  const changeParameter = (key: number, patch: Partial<Pick<ParameterRow, "name" | "description">>) =>
    setForm((prev) => ({ ...prev, parameters: prev.parameters.map((row) => (row.key === key ? { ...row, ...patch } : row)) }));
  const removeParameter = (key: number) =>
    setForm((prev) => ({ ...prev, parameters: prev.parameters.filter((row) => row.key !== key) }));

  const handleSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (busy) return;
    setAttempted(true);
    if (check.ok) onSubmit(check.args);
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key === "Escape") onClose();
  };

  return (
    <TaskBox
      as="form"
      onSubmit={handleSubmit}
      onKeyDown={handleKeyDown}
      aria-label={t("newProcess")}
      title={t("newProcess")}
      actions={
        <Button type="button" variant="ghost" size="sm" onClick={onClose} aria-label={tc("close")}>
          <XMarkIcon className="h-5 w-5" />
        </Button>
      }
      bodyClassName="space-y-5"
    >
      {/* Disabling the group while the draft is written locks every control in it at once. */}
      <fieldset disabled={busy} className="min-w-0 space-y-5">
        <legend className="sr-only">{t("newProcess")}</legend>

        <Field label={t("newProcessName")} error={errors.name ? t(errors.name) : undefined}>
          {({ id, describedBy, invalid }) => (
            <Input
              ref={nameRef}
              id={id}
              aria-describedby={describedBy}
              aria-invalid={invalid || undefined}
              value={form.name}
              onChange={(e) => update({ name: e.target.value })}
            />
          )}
        </Field>

        {!copying && (
          <div>
            <span className="field-label">{t("startLabel")}</span>
            <Segmented<DraftTriggerKind>
              label={t("startLabel")}
              value={form.trigger}
              onChange={(trigger) => update({ trigger })}
              options={[
                { value: "manual", label: t("startManual") },
                { value: "schedule", label: t("startSchedule") },
              ]}
            />
          </div>
        )}

        {!copying && form.trigger === "schedule" && (
          <div className="space-y-4">
            <div>
              <span className="field-label">{t("scheduleRepeat")}</span>
              <Segmented<RepeatMode>
                label={t("scheduleRepeat")}
                value={form.repeat}
                onChange={(repeat) => update({ repeat })}
                options={[
                  { value: "day", label: t("scheduleDayAt") },
                  { value: "interval", label: t("scheduleEvery") },
                ]}
              />
            </div>

            {form.repeat === "day" ? (
              <Field label={t("scheduleTime")} hint={t("scheduleZoneHint")} error={errors.time ? t(errors.time) : undefined}>
                {({ id, describedBy, invalid }) => (
                  <Input
                    id={id}
                    type="time"
                    className="w-40"
                    aria-describedby={describedBy}
                    aria-invalid={invalid || undefined}
                    value={form.at}
                    onChange={(e) => update({ at: e.target.value })}
                  />
                )}
              </Field>
            ) : (
              <div className="flex flex-wrap items-start gap-3">
                <Field
                  label={t("scheduleEvery")}
                  hint={t("intervalRange", { max: INTERVAL_MAX[form.unit] })}
                  error={errors.interval ? t(errors.interval) : undefined}
                >
                  {({ id, describedBy, invalid }) => (
                    <Input
                      id={id}
                      inputMode="numeric"
                      className="w-28"
                      aria-describedby={describedBy}
                      aria-invalid={invalid || undefined}
                      value={form.every}
                      onChange={(e) => update({ every: e.target.value })}
                    />
                  )}
                </Field>
                <div>
                  <span className="field-label">{t("scheduleUnit")}</span>
                  <Segmented<IntervalUnit>
                    label={t("scheduleUnit")}
                    value={form.unit}
                    onChange={(unit) => update({ unit })}
                    options={[
                      { value: "hours", label: t("unitHours") },
                      { value: "minutes", label: t("unitMinutes") },
                    ]}
                  />
                </div>
              </div>
            )}
          </div>
        )}

        {!copying && form.trigger === "manual" && (
          <div className="space-y-3">
            <div>
              <span className="field-label">{t("parametersLabel")}</span>
              <p className="text-sm text-ink-2">{t("parametersHint")}</p>
            </div>
            {form.parameters.length > 0 && (
              <ul className="space-y-2">
                {form.parameters.map((row) => (
                  <li key={row.key} className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)_auto] sm:items-center">
                    <Input
                      aria-label={t("parameterName")}
                      placeholder={t("parameterName")}
                      value={row.name}
                      onChange={(e) => changeParameter(row.key, { name: e.target.value })}
                    />
                    <Input
                      aria-label={t("parameterDescription")}
                      placeholder={t("parameterDescription")}
                      value={row.description}
                      onChange={(e) => changeParameter(row.key, { description: e.target.value })}
                    />
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="justify-self-start"
                      icon={<TrashIcon className="h-4 w-4" />}
                      aria-label={t("removeParameter")}
                      onClick={() => removeParameter(row.key)}
                    />
                  </li>
                ))}
              </ul>
            )}
            {errors.parameters && <p className="field-hint text-err">{t(errors.parameters)}</p>}
            <div className="flex flex-wrap items-center gap-3">
              <Button
                type="button"
                size="sm"
                variant="secondary"
                icon={<PlusIcon className="h-4 w-4" />}
                disabled={form.parameters.length >= MAX_PARAMETERS}
                onClick={addParameter}
              >
                {t("addParameter")}
              </Button>
              {form.parameters.length >= MAX_PARAMETERS && (
                <span className="text-xs text-ink-3">{t("parameterLimit", { count: MAX_PARAMETERS })}</span>
              )}
            </div>
          </div>
        )}

        <Field label={t("copyLabel")} hint={t("copyHint")}>
          {({ id, describedBy }) => (
            <div className="space-y-2">
              <Input
                type="search"
                value={copySearch}
                // Enter filters the archive; without this it would submit the whole form and create a draft.
                onKeyDown={(e) => {
                  if (e.key === "Enter") e.preventDefault();
                }}
                onChange={(e) => setCopySearch(e.target.value)}
                placeholder={t("copySearchPlaceholder")}
                aria-label={t("copySearch")}
                disabled={archive === undefined}
              />
              <Select
                id={id}
                aria-describedby={describedBy}
                value={form.baseName ?? ""}
                disabled={archive === undefined}
                onChange={(e) => update({ baseName: e.target.value === "" ? null : e.target.value })}
              >
                <option value="">{t("copyNone")}</option>
                {copyOptions.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </Select>
              {archive !== undefined && archiveNames.length === 0 && <p className="text-xs text-ink-3">{t("copyEmpty")}</p>}
              {archiveNames.length > 0 && copyOptions.length === 0 && <p className="text-xs text-ink-3">{t("copyNoMatch")}</p>}
            </div>
          )}
        </Field>

        <div>
          <Field label={t("whatItDoes")} hint={t("whatItDoesHint")} error={errors.instructions ? t(errors.instructions) : undefined}>
            {({ id, describedBy, invalid }) => (
              <Textarea
                id={id}
                rows={5}
                maxLength={MAX_DRAFT_INSTRUCTIONS}
                aria-describedby={describedBy}
                aria-invalid={invalid || undefined}
                value={form.instructions}
                placeholder={t("whatItDoesPlaceholder")}
                onChange={(e) => update({ instructions: e.target.value })}
              />
            )}
          </Field>
          <p className="mt-1 text-right text-xs text-ink-3">
            {t("charCount", { count: form.instructions.length, max: MAX_DRAFT_INSTRUCTIONS })}
          </p>
        </div>
      </fieldset>

      {error && <Notice tone="error">{error}</Notice>}

      <div className="flex flex-wrap items-center gap-2 border-t border-hairline pt-4">
        <Button type="submit" variant="primary" loading={busy} icon={<SparklesIcon className="h-4 w-4" />}>
          {t("createNewProcess")}
        </Button>
        <Button type="button" variant="secondary" onClick={onClose}>
          {tc("cancel")}
        </Button>
        {busy && (
          <p role="status" className="text-sm text-ink-2">
            {t("draftingNew")}
          </p>
        )}
      </div>
    </TaskBox>
  );
}
