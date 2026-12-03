"use client";

/**
 * Raw source of one document: the stored markdown, read-only, with line numbers and a copy button.
 * Long lines scroll horizontally inside the TaskBox rather than wrapping.
 */
import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { useQuery } from "convex/react";
import { ArrowLeftIcon, CheckIcon, ClipboardDocumentIcon } from "@heroicons/react/24/outline";
import { OpenElsewhereNotice, useDocumentElsewhere } from "@/components/DocumentElsewhere";
import { RequireAuth } from "@/components/RequireAuth";
import { Button, ButtonLink, DataObject, EmptyState, Page, PageHeader, Skeleton, TaskBox } from "@/components/ui";
import { useT } from "@/i18n/I18nProvider";
import { api } from "../../../../../convex/_generated/api";

export default function DocumentRawViewPage() {
  const params = useParams();
  const name = decodeURIComponent(params.id as string);
  return (
    <RequireAuth>
      <DocumentRaw name={name} />
    </RequireAuth>
  );
}

function DocumentRaw({ name }: { name: string }) {
  const t = useT("documents");
  const tc = useT("common");
  const doc = useQuery(api.documents.get, { name });
  // Missing here: the document may live in another client space (T124), which is offered instead of not-found.
  const { loading: elsewhereLoading, elsewhere } = useDocumentElsewhere(name, doc === null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 2000);
    return () => window.clearTimeout(timer);
  }, [copied]);

  const backLink = (
    <ButtonLink href={`/documents/${encodeURIComponent(name)}`} variant="ghost" icon={<ArrowLeftIcon className="h-4 w-4" />}>
      {t("backToDocument")}
    </ButtonLink>
  );

  if (doc === undefined || elsewhereLoading) {
    return (
      <Page>
        <PageHeader title={<span className="break-words">{name}</span>} />
        <div role="status" aria-label={tc("loading")}>
          <TaskBox>
            <div className="space-y-3">
              <Skeleton className="h-4 w-3/4" />
              <Skeleton className="h-4 w-full" />
              <Skeleton className="h-4 w-11/12" />
              <Skeleton className="h-4 w-5/6" />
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
        <PageHeader title={<span className="break-words">{name}</span>} actions={backLink} />
        {elsewhere ? (
          <OpenElsewhereNotice name={name} elsewhere={elsewhere} />
        ) : (
          <TaskBox tone="quiet">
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
          </TaskBox>
        )}
      </Page>
    );
  }

  const content = doc.document;
  const lines = content ? content.split(/\r?\n/) : [];

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(content);
      setCopied(true);
    } catch {
      // Clipboard blocked (permissions or insecure context): the source stays selectable below.
    }
  };

  return (
    <Page>
      <PageHeader
        title={<span className="break-words">{doc.name}</span>}
        description={t("rawDescription")}
        actions={backLink}
      />

      <TaskBox
        title={t("sourceTitle")}
        icon={<DataObject />}
        padded={false}
        actions={
          <Button
            variant="secondary"
            size="sm"
            onClick={copy}
            disabled={!content}
            icon={copied ? <CheckIcon className="h-4 w-4" /> : <ClipboardDocumentIcon className="h-4 w-4" />}
          >
            {copied ? tc("copied") : t("copyMarkdown")}
          </Button>
        }
      >
        {content ? (
          <div className="overflow-x-auto py-3">
            <ol className="min-w-full font-mono text-sm leading-6 text-ink">
              {lines.map((line, i) => (
                <li key={i} className="flex">
                  <span aria-hidden className="w-12 shrink-0 select-none pr-4 text-right text-ink-3">
                    {i + 1}
                  </span>
                  <span className="whitespace-pre pr-4">{line || " "}</span>
                </li>
              ))}
            </ol>
          </div>
        ) : (
          <p className="p-4 text-ink-2 sm:p-5">{t("noContent")}</p>
        )}
      </TaskBox>
    </Page>
  );
}
