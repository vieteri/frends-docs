"use client";

/**
 * The chat's frame: a full-height row under the 64px app header, with the conversations as a fixed
 * sidebar from lg and as an overlay panel below it. Presentational: the caller owns the list, the
 * open/closed state and the conversation itself.
 */
import Link from "next/link";
import { useEffect, useRef, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import { ListBulletIcon, PlusIcon, XMarkIcon } from "@heroicons/react/24/outline";
import { Button, buttonClass } from "@/components/ui";
import type { AskT } from "./helpers";

const FOCUSABLE = 'a[href], button:not([disabled]), textarea, input, select, [tabindex]:not([tabindex="-1"])';

export function AskShell({
  list,
  panelOpen,
  onPanelOpen,
  onPanelClose,
  t,
  children,
}: {
  /** The conversations list: rendered in the sidebar and, when open, in the overlay. */
  list: ReactNode;
  panelOpen: boolean;
  onPanelOpen: () => void;
  onPanelClose: () => void;
  t: AskT;
  children: ReactNode;
}) {
  const openerRef = useRef<HTMLButtonElement>(null);
  return (
    // The header is 64px plus its 1px rule; the shell takes the rest, so the page itself never scrolls.
    <div className="mx-auto flex h-[calc(100dvh-4rem-1px)] w-full max-w-[96rem] overflow-hidden 2xl:border-x 2xl:border-hairline">
      <aside className="hidden w-64 shrink-0 flex-col border-r border-hairline bg-panel lg:flex">{list}</aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex h-12 shrink-0 items-center gap-1 border-b border-hairline bg-panel px-2 lg:hidden">
          <Button
            ref={openerRef}
            variant="ghost"
            size="sm"
            aria-haspopup="dialog"
            aria-expanded={panelOpen}
            onClick={onPanelOpen}
            icon={<ListBulletIcon aria-hidden className="h-4 w-4" />}
          >
            {t("conversations")}
          </Button>
          <Link
            href="/ask"
            scroll={false}
            prefetch={false}
            aria-label={t("newChat")}
            title={t("newChat")}
            className={buttonClass("ghost", "sm", "ml-auto !px-0 w-8")}
          >
            <PlusIcon aria-hidden className="h-4 w-4" />
          </Link>
        </div>
        {children}
      </div>

      {panelOpen && (
        <MobilePanel label={t("conversations")} closeLabel={t("closeConversations")} openerRef={openerRef} onClose={onPanelClose}>
          {list}
        </MobilePanel>
      )}
    </div>
  );
}

/**
 * The conversations list as an overlay: Escape or the scrim closes it, focus moves in, stays in,
 * and returns to the button that opened it.
 */
function MobilePanel({
  label,
  closeLabel,
  openerRef,
  onClose,
  children,
}: {
  label: string;
  closeLabel: string;
  openerRef: RefObject<HTMLButtonElement | null>;
  onClose: () => void;
  children: ReactNode;
}) {
  const closeRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    closeRef.current?.focus();
    // Hand focus back to the button that opened the panel (some browsers do not focus a button on click).
    const opener = openerRef.current;
    return () => opener?.focus();
  }, [openerRef]);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Escape") {
      e.stopPropagation();
      onClose();
      return;
    }
    if (e.key !== "Tab" || !panelRef.current) return;
    const items = [...panelRef.current.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.offsetParent !== null);
    const first = items[0];
    const lastItem = items.at(-1);
    if (!first || !lastItem) return;
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      lastItem.focus();
    } else if (!e.shiftKey && document.activeElement === lastItem) {
      e.preventDefault();
      first.focus();
    }
  };

  return (
    <div className="fixed inset-0 z-50 lg:hidden">
      {/* An invisible click-catcher: the panel's own edge and Pop shadow separate it from the page. */}
      <button type="button" tabIndex={-1} aria-hidden onClick={onClose} className="absolute inset-0 cursor-default" />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        onKeyDown={onKeyDown}
        className="absolute inset-y-0 left-0 flex w-80 max-w-[calc(100vw-3rem)] flex-col border-r border-hairline bg-surface shadow-pop"
      >
        <div className="flex h-12 shrink-0 items-center justify-between border-b border-hairline pl-4 pr-2">
          <h2 className="text-base font-semibold text-ink">{label}</h2>
          <button
            ref={closeRef}
            type="button"
            onClick={onClose}
            aria-label={closeLabel}
            className="inline-flex h-8 w-8 items-center justify-center rounded-control text-ink-2 hover:bg-panel hover:text-ink"
          >
            <XMarkIcon aria-hidden className="h-5 w-5" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}
