"use client";

/**
 * The conversations sidebar: a "New chat" button and the list. Used as a fixed column on wide
 * screens and inside the overlay panel on narrow ones.
 */
import Link from "next/link";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { PlusIcon, TrashIcon } from "@heroicons/react/24/outline";
import { Button, Notice, SkeletonRows, Spinner, buttonClass, cx } from "@/components/ui";
import { useLocale } from "@/i18n/I18nProvider";
import { conversationHref, conversationKey, shortWhen, type AskT, type Conversation } from "./helpers";

/** Wall-clock time, refreshed once a minute so "5 min ago" does not go stale. */
function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(id);
  }, []);
  return now;
}

export function ConversationList({
  conversations,
  selectedKey,
  onNavigate,
  onDelete,
  error,
  t,
}: {
  conversations: Conversation[] | undefined;
  selectedKey: string;
  /** A conversation or "New chat" was chosen (closes the overlay, focuses the composer). */
  onNavigate: () => void;
  onDelete: (c: Conversation) => Promise<void>;
  error: string | null;
  t: AskT;
}) {
  const now = useNow();
  const { locale } = useLocale();
  const tag = locale === "fi" ? "fi-FI" : "en-GB";
  const newChatRef = useRef<HTMLAnchorElement>(null);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="p-3">
        <Link
          ref={newChatRef}
          href="/ask"
          scroll={false}
          prefetch={false}
          onClick={onNavigate}
          className={buttonClass("secondary", "md", "w-full")}
        >
          <PlusIcon aria-hidden className="h-4 w-4" />
          {t("newChat")}
        </Link>
      </div>
      {error && (
        <Notice tone="error" className="mx-3 mb-2">
          {error}
        </Notice>
      )}
      <nav aria-label={t("conversations")} className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
        {conversations === undefined ? (
          <SkeletonRows rows={4} className="px-1" />
        ) : conversations.length === 0 ? (
          <p className="px-2 py-1 text-sm text-ink-3">{t("conversationsEmpty")}</p>
        ) : (
          <ul className="space-y-1">
            {conversations.map((c) => {
              const key = conversationKey(c);
              return (
                <ConversationRow
                  key={key}
                  conversation={c}
                  selected={key === selectedKey}
                  when={shortWhen(c.updatedAt, now, tag)}
                  onNavigate={onNavigate}
                  onDelete={async () => {
                    await onDelete(c);
                    // The row is gone: keep keyboard focus somewhere sensible.
                    newChatRef.current?.focus();
                  }}
                  t={t}
                />
              );
            })}
          </ul>
        )}
      </nav>
    </div>
  );
}

function ConversationRow({
  conversation: c,
  selected,
  when,
  onNavigate,
  onDelete,
  t,
}: {
  conversation: Conversation;
  selected: boolean;
  when: string;
  onNavigate: () => void;
  onDelete: () => Promise<void>;
  t: AskT;
}) {
  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const trashRef = useRef<HTMLButtonElement>(null);

  const restoreFocus = useRef(false);
  // Entering the question puts focus on the safe answer; leaving it hands focus back to the trash button.
  useEffect(() => {
    if (confirming) cancelRef.current?.focus();
    else if (restoreFocus.current) {
      restoreFocus.current = false;
      trashRef.current?.focus();
    }
  }, [confirming]);

  const cancel = () => {
    restoreFocus.current = true;
    setConfirming(false);
  };
  const confirm = async () => {
    setDeleting(true);
    try {
      await onDelete();
    } catch {
      // The list shows the error; the row stays, so focus returns to its delete button.
      restoreFocus.current = true;
    } finally {
      setDeleting(false);
      setConfirming(false);
    }
  };
  const onKeyDown = (e: KeyboardEvent<HTMLLIElement>) => {
    if (confirming && e.key === "Escape") {
      e.stopPropagation();
      cancel();
    }
  };

  if (confirming) {
    return (
      <li onKeyDown={onKeyDown}>
        <div
          role="group"
          aria-label={t("deleteChat", { title: c.title })}
          className="flex flex-wrap items-center gap-1 rounded-control border-stroke border-hairline bg-surface px-2 py-1.5"
        >
          <span className="mr-auto text-sm text-ink-2">{t("deleteConfirm")}</span>
          <Button variant="danger" size="sm" className="!px-2" loading={deleting} onClick={() => void confirm()}>
            {t("deleteYes")}
          </Button>
          <Button ref={cancelRef} variant="ghost" size="sm" className="!px-2" disabled={deleting} onClick={cancel}>
            {t("deleteCancel")}
          </Button>
        </div>
      </li>
    );
  }

  return (
    <li className="group relative">
      <Link
        href={conversationHref(c)}
        scroll={false}
        prefetch={false}
        onClick={onNavigate}
        aria-current={selected ? "page" : undefined}
        className={cx(
          "block rounded-control py-2 pl-3 pr-10 transition-colors duration-150",
          selected ? "border-thick border-flow bg-surface" : "border-stroke border-transparent hover:border-hairline hover:bg-surface",
        )}
      >
        <span className="block truncate text-sm text-ink">{c.title}</span>
        <span className="mt-0.5 flex items-center gap-1.5 text-xs text-ink-3">
          {c.running && (
            <>
              <Spinner className="h-3 w-3 shrink-0" />
              <span className="sr-only">{t("conversationRunning")}</span>
            </>
          )}
          {when}
        </span>
      </Link>
      <button
        ref={trashRef}
        type="button"
        onClick={() => setConfirming(true)}
        aria-label={t("deleteChat", { title: c.title })}
        className="absolute right-1.5 top-1/2 inline-flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-control text-ink-3 opacity-0 transition-opacity duration-150 hover:bg-panel hover:text-ink focus-visible:opacity-100 group-focus-within:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100"
      >
        <TrashIcon aria-hidden className="h-4 w-4" />
      </button>
    </li>
  );
}
