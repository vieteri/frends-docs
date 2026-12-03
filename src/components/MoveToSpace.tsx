"use client";

/**
 * Move to space (round 17, T111): moves archived documents, or one API spec, from the current client
 * space to another. Nothing shows unless spaces are ready and there are at least two. A move takes
 * the moved rows out of the page, so the outcome goes up through `onMoved`, and the page keeps it
 * and draws it with `MoveResultNotice`.
 */
import { useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { ArrowsRightLeftIcon } from "@heroicons/react/24/outline";
import { Button, Notice, cx } from "@/components/ui";
import { useT } from "@/i18n/I18nProvider";
import { useErrorMessage, useServerText } from "@/lib/useErrorMessage";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import type { MoveResult } from "../../convex/spaceMove";

export type MoveTarget = { kind: "documents"; ids: Id<"documents">[] } | { kind: "spec"; id: Id<"specs"> };

/** A finished move and the name of the space it went to. */
export type MoveNote = { result: MoveResult; spaceName: string };

type Space = { _id: Id<"spaces">; name: string };

/** Moving needs spaces that are ready and at least two of them. `targets` are the spaces other than the current one. */
export function useSpaceMove(): { available: boolean; targets: Space[] } {
  const list = useQuery(api.spaces.list);
  if (!list || list.state !== "ready" || list.spaces.length < 2) return { available: false, targets: [] };
  return { available: true, targets: list.spaces.filter((s) => s._id !== list.current) };
}

/** A quiet "Move to space…" control. It opens an inline choice of the other spaces, confirms, and moves. */
export function MoveToSpace({
  target,
  onMoved,
  align = "start",
  className,
}: {
  target: MoveTarget;
  onMoved?: ((note: MoveNote) => void) | undefined;
  align?: "start" | "end" | undefined;
  className?: string | undefined;
}) {
  const t = useT("documents");
  const tc = useT("common");
  const errorMessage = useErrorMessage();
  const { available, targets } = useSpaceMove();
  const moveDocuments = useMutation(api.spaceMove.moveDocuments);
  const moveSpec = useMutation(api.spaceMove.moveSpec);
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<Id<"spaces"> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const busy = picked !== null;

  if (!available || (target.kind === "documents" && target.ids.length === 0)) return null;

  const choose = async (space: Space) => {
    const confirmed = confirm(
      target.kind === "spec"
        ? t("moveConfirmSpec", { space: space.name })
        : target.ids.length === 1
          ? t("moveConfirmOne", { space: space.name })
          : t("moveConfirmMany", { count: target.ids.length, space: space.name }),
    );
    if (!confirmed) return;

    setPicked(space._id);
    setError(null);
    try {
      const result =
        target.kind === "spec"
          ? await moveSpec({ specId: target.id, toSpaceId: space._id })
          : await moveDocuments({ ids: target.ids, toSpaceId: space._id });
      setOpen(false);
      onMoved?.({ result, spaceName: space.name });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setPicked(null);
    }
  };

  return (
    <div
      className={cx("flex w-full flex-wrap items-center gap-2", align === "end" ? "justify-end" : "justify-start", className)}
      onKeyDown={(e) => {
        if (e.key === "Escape" && open && !busy) setOpen(false);
      }}
    >
      {open ? (
        <div role="group" aria-label={t("moveChoose")} className="flex flex-wrap items-center gap-2">
          <span className="text-sm text-ink-2">{t("moveChoose")}</span>
          {targets.map((space) => (
            <Button
              key={space._id}
              variant="secondary"
              size="sm"
              disabled={busy}
              loading={picked === space._id}
              onClick={() => void choose(space)}
            >
              {space.name}
            </Button>
          ))}
          <Button variant="ghost" size="sm" disabled={busy} onClick={() => setOpen(false)}>
            {tc("cancel")}
          </Button>
        </div>
      ) : (
        <Button
          variant="ghost"
          icon={<ArrowsRightLeftIcon className="h-5 w-5" />}
          disabled={busy}
          onClick={() => {
            setError(null);
            setOpen(true);
          }}
        >
          {t("moveAction")}
        </Button>
      )}
      {error && (
        <Notice tone="error" title={t("moveFailed")} className="w-full">
          {error}
        </Notice>
      )}
    </div>
  );
}

/** The outcome of a move: how many went, and each blocked item with its reason. Shown by the page that moved them. */
export function MoveResultNotice({ note, className }: { note: MoveNote; className?: string | undefined }) {
  const t = useT("documents");
  const serverText = useServerText();
  const { result, spaceName } = note;
  const moved = result.moved.length;
  return (
    <Notice tone={result.blocked.length > 0 ? "warning" : "success"} className={className}>
      <p>{moved > 0 ? t("moveDone", { count: moved, space: spaceName }) : t("moveNone", { space: spaceName })}</p>
      {result.blocked.length > 0 && (
        <ul className="mt-1 space-y-0.5">
          {result.blocked.map((item, i) => (
            <li key={`${item.name}-${i}`}>{t("moveBlockedItem", { name: item.name, reason: serverText(item.code, item.params, item.reason) })}</li>
          ))}
        </ul>
      )}
    </Notice>
  );
}
