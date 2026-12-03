"use client";

/**
 * Documents — the archive as a data store. The archive sits on the page canvas as one Section: a
 * heading with the count, then hairline-divided rows. Each document is a whole-row link with its
 * name, a one-line description, its rank and its update date. Index status shows only when it is
 * not indexed. Sorted by rank, then by most recent update.
 * When client spaces can move documents (round 17), each row gets a checkbox outside its link, and
 * a selection bar moves the chosen documents to another space.
 */
import { useState } from "react";
import Link from "next/link";
import { useQuery } from "convex/react";
import { PlusIcon } from "@heroicons/react/24/outline";
import { MoveResultNotice, MoveToSpace, useSpaceMove, type MoveNote } from "@/components/MoveToSpace";
import { RequireAuth } from "@/components/RequireAuth";
import {
  Button,
  ButtonLink,
  DataStore,
  EmptyState,
  Input,
  Page,
  PageHeader,
  Section,
  SkeletonRows,
  StatusGateway,
  cx,
  rowListClass,
  type Status,
} from "@/components/ui";
import { useFormat, useT } from "@/i18n/I18nProvider";
import { api } from "../../../convex/_generated/api";
import type { Doc, Id } from "../../../convex/_generated/dataModel";

type Row = Pick<Doc<"documents">, "_id" | "name" | "description" | "rank" | "updatedAt" | "indexStatus">;
type T = ReturnType<typeof useT<"documents">>;
type Fmt = ReturnType<typeof useFormat>;

export default function DocumentsPage() {
  return (
    <RequireAuth>
      <DocumentsView />
    </RequireAuth>
  );
}

function DocumentsView() {
  const t = useT("documents");
  const fmt = useFormat();
  const documents = useQuery(api.documents.list);
  const { available: canMove } = useSpaceMove();
  const [searchTerm, setSearchTerm] = useState("");
  const [selected, setSelected] = useState<Set<Id<"documents">>>(() => new Set());
  const [moveNote, setMoveNote] = useState<MoveNote | null>(null);
  const loading = documents === undefined;
  const all = documents ?? [];

  // The list query omits document bodies, so search matches name and description only.
  const matches = all.filter((doc) => {
    if (!searchTerm) return true;
    const searchLower = searchTerm.toLowerCase();
    return doc.name.toLowerCase().includes(searchLower) || doc.description.toLowerCase().includes(searchLower);
  });

  // Highest rank first, then most recently updated.
  const sorted = [...matches].sort((a, b) => {
    if (b.rank !== a.rank) return b.rank - a.rank;
    return b.updatedAt - a.updatedAt;
  });
  const shown = sorted;

  // Only the rows on screen count as selected: a search that hides a selected row leaves it out of the move.
  const selectedShown = shown.filter((doc) => selected.has(doc._id)).map((doc) => doc._id);
  const allShownSelected = shown.length > 0 && selectedShown.length === shown.length;
  const someShownSelected = selectedShown.length > 0 && !allShownSelected;

  const toggleRow = (id: Id<"documents">) => {
    setMoveNote(null);
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleAll = () => {
    setMoveNote(null);
    setSelected((prev) => {
      const next = new Set(prev);
      for (const doc of shown) {
        if (allShownSelected) next.delete(doc._id);
        else next.add(doc._id);
      }
      return next;
    });
  };

  // A move takes the chosen documents out of the list, so the selection is cleared and the outcome kept above the list.
  const onMoved = (note: MoveNote) => {
    setSelected(new Set());
    setMoveNote(note);
  };

  return (
    <Page>
      <PageHeader
        title={t("title")}
        description={t("description")}
        actions={
          <ButtonLink href="/generate-document" variant="primary" icon={<PlusIcon className="h-4 w-4" />}>
            {t("newDocument")}
          </ButtonLink>
        }
      />

      <div className="mb-4 space-y-2">
        <Input
          type="search"
          value={searchTerm}
          onChange={(e) => setSearchTerm(e.target.value)}
          placeholder={t("searchPlaceholder")}
          aria-label={t("searchLabel")}
          className="sm:max-w-md"
        />
        <p aria-live="polite" className="min-h-5 text-sm text-ink-2">
          {!loading && searchTerm
            ? matches.length > 0
              ? t("found", { count: matches.length, query: searchTerm })
              : null
            : null}
        </p>
      </div>

      {loading ? (
        <SkeletonRows rows={5} className="py-2" />
      ) : all.length === 0 ? (
        <>
          {/* Moving every document away empties the list: the result still shows here. */}
          {moveNote && <MoveResultNotice note={moveNote} className="mb-3" />}
          <EmptyState
            icon={<DataStore />}
            title={t("emptyTitle")}
            body={t("emptyBody")}
            action={
              <ButtonLink href="/generate-document" variant="secondary" icon={<PlusIcon className="h-4 w-4" />}>
                {t("emptyAction")}
              </ButtonLink>
            }
          />
        </>
      ) : (
        <Section
          title={t("listTitle")}
          meta={t("total", { count: all.length })}
          actions={
            canMove && shown.length > 0 ? (
              <label className="flex items-center gap-2 text-sm text-ink-2">
                <input
                  type="checkbox"
                  checked={allShownSelected}
                  ref={(el) => {
                    if (el) el.indeterminate = someShownSelected;
                  }}
                  onChange={toggleAll}
                  className="h-4 w-4 shrink-0 accent-flow"
                />
                {t("selectAll")}
              </label>
            ) : undefined
          }
        >
          {moveNote && <MoveResultNotice note={moveNote} className="mb-3" />}
          {canMove && selectedShown.length > 0 && (
            <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-2">
              <span className="text-sm text-ink-2">
                {selectedShown.length === 1 ? t("selectedOne") : t("selectedMany", { count: selectedShown.length })}
              </span>
              <MoveToSpace target={{ kind: "documents", ids: selectedShown }} onMoved={onMoved} />
            </div>
          )}
          {shown.length === 0 ? (
            <div className="flex flex-wrap items-center justify-between gap-3 border-y border-hairline py-4">
              <p className="text-ink-2">{t("noMatch", { query: searchTerm })}</p>
              <Button variant="ghost" size="sm" onClick={() => setSearchTerm("")}>
                {t("clearSearch")}
              </Button>
            </div>
          ) : (
            <ul className={rowListClass}>
              {shown.map((doc) => (
                <DocumentRow
                  key={doc._id}
                  doc={doc}
                  t={t}
                  fmt={fmt}
                  selectable={canMove}
                  selected={selected.has(doc._id)}
                  onToggle={() => toggleRow(doc._id)}
                />
              ))}
            </ul>
          )}
        </Section>
      )}
    </Page>
  );
}

/**
 * One compact row (about 56px): name and a one-line description on the left, quiet metadata on the right.
 * The checkbox sits beside the whole-row link, never inside it, so ticking a row does not navigate.
 */
function DocumentRow({
  doc,
  t,
  fmt,
  selectable,
  selected,
  onToggle,
}: {
  doc: Row;
  t: T;
  fmt: Fmt;
  selectable: boolean;
  selected: boolean;
  onToggle: () => void;
}) {
  return (
    <li className="flex min-w-0 items-center gap-3">
      {selectable && (
        <input
          type="checkbox"
          checked={selected}
          onChange={onToggle}
          aria-label={t("selectDocument", { name: doc.name })}
          className="h-4 w-4 shrink-0 accent-flow"
        />
      )}
      <Link
        href={`/documents/${encodeURIComponent(doc.name)}`}
        className="group flex min-w-0 flex-1 items-center gap-4 py-2 transition-colors duration-150 hover:bg-panel focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-flow"
      >
        <div className="min-w-0 flex-1">
          <h3 className="break-words text-sm font-semibold leading-5 text-ink transition-colors duration-150 group-hover:text-flow">
            {doc.name}
          </h3>
          <p className={cx("truncate text-sm leading-5", doc.description ? "text-ink-2" : "text-ink-3")}>
            {doc.description || t("noDescription")}
          </p>
          {/* Shown only when the document is not indexed; kept in the name column so the right cluster stays narrow. */}
          {doc.indexStatus !== "indexed" && <StatusGateway className="mt-0.5" {...indexGateway(doc.indexStatus, t)} />}
        </div>
        <div className="flex shrink-0 flex-col items-end gap-0.5 sm:flex-row sm:items-center sm:gap-4">
          <RankMeter rank={doc.rank} label={t("rank", { rank: doc.rank })} />
          <time dateTime={new Date(doc.updatedAt).toISOString()} className="text-sm text-ink-3">
            {t("updatedOn", { date: fmt.date(doc.updatedAt) })}
          </time>
        </div>
      </Link>
    </li>
  );
}

/** Index state in the shared status vocabulary. Pending reads as neutral ink, not as a running flow. */
function indexGateway(status: Row["indexStatus"], t: T): { status: Status; label?: string | undefined } {
  if (status === "pending") return { status: "pending", label: t("indexPending") };
  if (status === "error") return { status: "error", label: t("indexFailed") };
  return { status: "indexed" };
}

/**
 * Rank as a small 10-step meter drawn with tokens. The bars are decoration and hide below sm;
 * the visible "Rank n/10" text carries the meaning for everyone.
 */
function RankMeter({ rank, label }: { rank: number; label: string }) {
  return (
    <span className="inline-flex items-center gap-2 text-sm text-ink-3">
      <span aria-hidden className="hidden items-end gap-px sm:flex">
        {Array.from({ length: 10 }, (_, i) => (
          <span key={i} className={cx("h-2.5 w-1 rounded-sm", i < rank ? "bg-ink-2" : "bg-hairline")} />
        ))}
      </span>
      {label}
    </span>
  );
}
