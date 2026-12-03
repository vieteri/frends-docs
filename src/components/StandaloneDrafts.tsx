"use client";

/**
 * Round 18 — "Processes without an endpoint" on the APIs page (SPEC-standalone-drafts S5). The section sits under the
 * page header and above the specs: the "New process" panel opens there, where its header button is, and the spec
 * list stays the page's main subject below it. Rows are endpoint drafts' DraftRow; resolved exports merge the way
 * useEndpointProcesses does. Hidden while PROCESS_DRAFTS is off (SPEC answer 6).
 *
 * This component makes the create call, so a draft still being written survives its panel closing: the result
 * shows here, as the new row or as an error.
 */
import { useEffect, useMemo, useState } from "react";
import { useAction, useConvex, useQuery } from "convex/react";
import { DraftRow, draftExportsKey, type ResolvedDraftExports } from "@/components/EndpointProcess";
import { NewProcessPanel, type CreateDraftArgs } from "@/components/NewProcessPanel";
import { Notice, Section, rowListClass } from "@/components/ui";
import { showSuccess } from "@/components/Toast";
import { useT } from "@/i18n/I18nProvider";
import { useErrorMessage } from "@/lib/useErrorMessage";
import { api } from "../../convex/_generated/api";
import type { Doc, Id } from "../../convex/_generated/dataModel";

/** How long the draft just created stays highlighted. */
const HIGHLIGHT_MS = 3000;

/**
 * T129 — the standalone drafts' resolved exports, fetched once per change to the list instead of subscribed (see
 * useSpecDraftExports in EndpointProcess.tsx). Nothing is fetched while `canCreate` is false.
 */
function useStandaloneDraftExports(
  canCreate: boolean,
  storedDrafts: Doc<"processDrafts">[] | undefined,
): ResolvedDraftExports | undefined {
  const convex = useConvex();
  const key = useMemo(() => (canCreate ? draftExportsKey(storedDrafts) : ""), [canCreate, storedDrafts]);
  const [resolved, setResolved] = useState<ResolvedDraftExports | undefined>(undefined);
  useEffect(() => {
    if (!canCreate || key === "") return;
    let stale = false;
    convex.query(api.processDrafts.exportsStandalone, {}).then(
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
  }, [convex, canCreate, key]);
  return resolved;
}

export function StandaloneDrafts({
  canCreate,
  panelOpen,
  onClosePanel,
}: {
  /** processDrafts.enabled is true. False hides the section and skips its queries. */
  canCreate: boolean;
  /** The "New process" panel is open. */
  panelOpen: boolean;
  onClosePanel: () => void;
}) {
  const t = useT("apis");
  const errorMessage = useErrorMessage();
  const createDraft = useAction(api.processDrafts.create);
  const storedDrafts = useQuery(api.processDrafts.listStandalone, canCreate ? {} : "skip");
  // Each draft as it downloads, with task packages and subprocess links re-resolved (as useEndpointProcesses does).
  // T129: fetched per change to the list, not subscribed.
  const resolved = useStandaloneDraftExports(canCreate, storedDrafts);
  const drafts = useMemo(() => {
    if (storedDrafts === undefined) return undefined;
    const byId = new Map((resolved ?? []).map((entry) => [entry.id, entry.processJson]));
    return storedDrafts.map((draft) => ({ ...draft, processJson: byId.get(draft._id) ?? draft.processJson }));
  }, [storedDrafts, resolved]);

  const [highlightId, setHighlightId] = useState<Id<"processDrafts"> | null>(null);
  const [rowError, setRowError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  // The highlight is brief: it marks the draft just created, then the row is plain again.
  useEffect(() => {
    if (highlightId === null) return;
    const timer = window.setTimeout(() => setHighlightId(null), HIGHLIGHT_MS);
    return () => window.clearTimeout(timer);
  }, [highlightId]);

  // Drafting takes 10–30 s. The call is made here, not in the panel, so closing the panel mid-run doesn't lose it.
  const handleCreate = async (args: CreateDraftArgs) => {
    setCreateError(null);
    setCreating(true);
    try {
      const id = await createDraft(args);
      setHighlightId(id);
      onClosePanel();
      showSuccess(t("newProcessCreated"));
    } catch (err) {
      setCreateError(errorMessage(err));
    } finally {
      setCreating(false);
    }
  };

  if (!canCreate) return null;
  const count = drafts?.length ?? 0;
  // With the panel closed, the outcome of a run still in progress or just failed shows here.
  const showOutcome = !panelOpen && (creating || createError !== null);
  if (count === 0 && !panelOpen && !showOutcome) return null;

  return (
    <div className="mb-6 space-y-5">
      {panelOpen && <NewProcessPanel busy={creating} error={createError} onSubmit={handleCreate} onClose={onClosePanel} />}
      {showOutcome && creating && <Notice tone="info">{t("draftingNew")}</Notice>}
      {showOutcome && !creating && createError && <Notice tone="error">{createError}</Notice>}
      {drafts !== undefined && count > 0 && (
        <Section id="standalone-drafts" title={t("standaloneTitle")}>
          {rowError && (
            <Notice tone="error" className="mb-3">
              {rowError}
            </Notice>
          )}
          <ul className={rowListClass}>
            {drafts.map((draft) => {
              // The draft just created opens with its diagram and primary actions; the rest stay closed.
              const justCreated = draft._id === highlightId;
              return <DraftRow key={draft._id} draft={draft} newest={justCreated} highlighted={justCreated} onError={setRowError} t={t} />;
            })}
          </ul>
        </Section>
      )}
    </div>
  );
}
