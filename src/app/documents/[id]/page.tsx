"use client";

/**
 * Document — one archive document read as prose. Rank and dates sit in the header meta (index status
 * only when it is not indexed); the markdown body is the one TaskBox, at a 70ch measure. Everything
 * else sits on the canvas.
 */
import { isValidElement, useState, type ReactNode } from "react";
import { useParams, useRouter } from "next/navigation";
import { useMutation, useQuery } from "convex/react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { ArrowLeftIcon, EyeIcon, PencilSquareIcon, TrashIcon } from "@heroicons/react/24/outline";
import { RequireAuth } from "@/components/RequireAuth";
import { ConnectionsPanel } from "@/components/ConnectionsPanel";
import { OpenElsewhereNotice, useDocumentElsewhere } from "@/components/DocumentElsewhere";
import {
  Button,
  ButtonLink,
  DataObject,
  EmptyState,
  Notice,
  Page,
  PageHeader,
  Skeleton,
  StatusGateway,
  TaskBox,
  cx,
  type Status,
} from "@/components/ui";
import { useFormat, useT } from "@/i18n/I18nProvider";
import { useErrorMessage } from "@/lib/useErrorMessage";
import { api } from "../../../../convex/_generated/api";
import type { Doc } from "../../../../convex/_generated/dataModel";

type StoredDocument = Doc<"documents">;
type T = ReturnType<typeof useT<"documents">>;
type Fmt = ReturnType<typeof useFormat>;

export default function DocumentViewPage() {
  const params = useParams();
  const name = decodeURIComponent(params.id as string);
  return (
    <RequireAuth>
      <DocumentView name={name} />
    </RequireAuth>
  );
}

function DocumentView({ name }: { name: string }) {
  const t = useT("documents");
  const tc = useT("common");
  const fmt = useFormat();
  const router = useRouter();
  const errorMessage = useErrorMessage();
  const doc = useQuery(api.documents.get, { name });
  const removeDocument = useMutation(api.documents.remove);
  const [deleting, setDeleting] = useState(false);
  const [deleted, setDeleted] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  // Missing here: is it in another client space? Asked only once the document is known to be absent from this one.
  const { loading: elsewhereLoading, elsewhere } = useDocumentElsewhere(name, doc === null);

  const handleDelete = async () => {
    if (!confirm(t("deleteConfirm"))) return;

    setDeleting(true);
    setDeleteError(null);
    try {
      await removeDocument({ name });
      // Hide the page before navigating, so the live query's "not found" never shows
      setDeleted(true);
      // Redirect to documents page after successful deletion
      router.push("/documents");
    } catch (err) {
      setDeleteError(errorMessage(err));
    } finally {
      setDeleting(false);
    }
  };

  if (deleted) return null;

  if (doc === undefined || elsewhereLoading) {
    return (
      <Page>
        <PageHeader title={<span className="break-words">{name}</span>} />
        <div role="status" aria-label={tc("loading")}>
          <TaskBox>
            <div className="space-y-3">
              <Skeleton className="h-4 w-11/12" />
              <Skeleton className="h-4 w-full" />
              <Skeleton className="h-4 w-4/5" />
              <Skeleton className="h-4 w-10/12" />
              <Skeleton className="h-4 w-2/3" />
            </div>
          </TaskBox>
        </div>
      </Page>
    );
  }

  if (doc === null) {
    return (
      <Page>
        <PageHeader title={<span className="break-words">{name}</span>} />
        {elsewhere ? (
          <OpenElsewhereNotice name={name} elsewhere={elsewhere} />
        ) : (
          <EmptyState
            icon={<DataObject />}
            title={t("notFoundTitle")}
            body={t("notFoundBody")}
            action={
              <ButtonLink href="/documents" variant="secondary" icon={<ArrowLeftIcon className="h-4 w-4" />}>
                {t("backToDocuments")}
              </ButtonLink>
            }
          />
        )}
      </Page>
    );
  }

  return (
    <Page>
      <PageHeader
        title={<span className="break-words">{doc.name}</span>}
        description={doc.description || undefined}
        actions={
          <>
            <ButtonLink href={`/generate-document?id=${encodeURIComponent(name)}`} variant="secondary" icon={<PencilSquareIcon className="h-4 w-4" />}>
              {t("editDocument")}
            </ButtonLink>
            <ButtonLink href={`/documents/${encodeURIComponent(name)}/raw`} variant="ghost" icon={<EyeIcon className="h-4 w-4" />}>
              {t("viewRaw")}
            </ButtonLink>
            <Button variant="danger" onClick={handleDelete} loading={deleting} icon={<TrashIcon className="h-4 w-4" />}>
              {deleting ? tc("deleting") : tc("delete")}
            </Button>
          </>
        }
        meta={<DocumentMeta doc={doc} t={t} fmt={fmt} />}
      />

      <div className="space-y-6">
        {deleteError && (
          <Notice tone="error" title={t("deleteFailed")}>
            {deleteError}
          </Notice>
        )}
        {doc.indexStatus === "error" && (
          <Notice tone="error" title={t("indexFailed")}>
            {doc.indexError ? errorMessage(doc.indexError) : null}
          </Notice>
        )}

        {/* Reading column at the prose measure; the spare column carries the section outline. */}
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,calc(70ch+3rem))_minmax(0,16rem)] lg:gap-8">
          <div className="min-w-0 space-y-6">
            <TaskBox className="min-w-0">
              {doc.document ? (
                <div className="doc-prose">
                  <ReactMarkdown
                    remarkPlugins={[remarkGfm]}
                    components={{
                      h1: ({ children }) => <h1 id={slug(textOf(children))} className="scroll-mt-24">{children}</h1>,
                      h2: ({ children }) => <h2 id={slug(textOf(children))} className="scroll-mt-24">{children}</h2>,
                      h3: ({ children }) => <h3 id={slug(textOf(children))} className="scroll-mt-24">{children}</h3>,
                    }}
                  >
                    {doc.document}
                  </ReactMarkdown>
                </div>
              ) : (
                <p className="text-ink-2">{t("noContent")}</p>
              )}
            </TaskBox>
            <ConnectionsPanel documentId={doc._id} />
          </div>
          <Outline markdown={doc.document} label={t("outline")} />
        </div>
      </div>
    </Page>
  );
}

/** Plain text of rendered heading children (strings, numbers, nested elements). */
function textOf(node: ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join("");
  if (isValidElement<{ children?: ReactNode }>(node)) return textOf(node.props.children);
  return "";
}

function slug(text: string): string {
  return (
    "h-" +
    text
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[^\p{L}\p{N}]+/gu, "-")
      .replace(/^-+|-+$/g, "")
  );
}

/** Headings (#, ##, ###) of the markdown, outside code fences. */
function headingsOf(markdown: string): Array<{ level: number; text: string }> {
  const out: Array<{ level: number; text: string }> = [];
  let fenced = false;
  for (const line of markdown.split("\n")) {
    if (/^\s*```/.test(line)) fenced = !fenced;
    if (fenced) continue;
    const m = /^(#{1,3})\s+(.+?)\s*#*\s*$/.exec(line);
    if (m) out.push({ level: m[1]!.length, text: m[2]!.replace(/[*_`]/g, "") });
  }
  return out;
}

/** Sticky section outline: the document's own structure as a navigable list. */
function Outline({ markdown, label }: { markdown: string; label: string }) {
  const headings = headingsOf(markdown);
  if (headings.length < 2) return null;
  return (
    <nav aria-label={label} className="hidden min-w-0 lg:sticky lg:top-24 lg:block lg:max-h-[calc(100vh-7rem)] lg:self-start lg:overflow-y-auto">
      <h2 className="mb-3 text-sm font-semibold text-ink">{label}</h2>
      <ol className="space-y-1 border-l-[1.5px] border-hairline">
        {headings.map((h, i) => (
          <li key={i}>
            <a
              href={`#${slug(h.text)}`}
              className={cx(
                "-ml-[1.5px] block border-l-[1.5px] border-transparent py-1 text-sm leading-5 text-ink-2 transition-colors hover:border-flow hover:text-ink",
                h.level === 1 ? "pl-3 font-medium text-ink" : h.level === 2 ? "pl-3" : "pl-6 text-ink-3",
              )}
            >
              {h.text}
            </a>
          </li>
        ))}
      </ol>
    </nav>
  );
}

function DocumentMeta({ doc, t, fmt }: { doc: StoredDocument; t: T; fmt: Fmt }) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
      {doc.indexStatus !== "indexed" && <StatusGateway {...indexGateway(doc.indexStatus, t)} />}
      <RankMeter rank={doc.rank} label={t("rank", { rank: doc.rank })} />
      <span className="text-ink-3">{rankLabel(doc.rank, t)}</span>
      <time dateTime={new Date(doc.updatedAt).toISOString()} className="text-ink-3">
        {t("updatedOn", { date: fmt.date(doc.updatedAt) })}
      </time>
    </div>
  );
}

/** Index state in the shared status vocabulary. Pending reads as neutral ink, not as a running flow. */
function indexGateway(status: StoredDocument["indexStatus"], t: T): { status: Status; label?: string | undefined } {
  if (status === "pending") return { status: "pending", label: t("indexPending") };
  if (status === "error") return { status: "error", label: t("indexFailed") };
  return { status: "indexed" };
}

/** Rank as a 10-step meter drawn with tokens. The text carries the meaning; the bars are decoration. */
function RankMeter({ rank, label }: { rank: number; label: string }) {
  return (
    <span className="inline-flex items-center gap-2 text-sm text-ink-2">
      <span aria-hidden className="flex items-end gap-0.5">
        {Array.from({ length: 10 }, (_, i) => (
          <span key={i} className={cx("h-3 w-1.5 rounded-sm", i < rank ? "bg-ink-2" : "bg-hairline")} />
        ))}
      </span>
      {label}
    </span>
  );
}

function rankLabel(rank: number, t: T): string {
  if (rank >= 9) return t("rankExcellent");
  if (rank >= 7) return t("rankHigh");
  if (rank >= 5) return t("rankGood");
  if (rank >= 3) return t("rankAverage");
  return t("rankLow");
}
