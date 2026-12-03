"use client";

import {
  CheckIcon,
  ChevronUpDownIcon,
  Cog6ToothIcon,
} from "@heroicons/react/20/solid";
import { useConvexAuth, useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { useT } from "@/i18n/I18nProvider";
import { useErrorMessage } from "@/lib/useErrorMessage";
import { Field, Select, buttonClass, cx } from "./ui";

type SpaceItem = { _id: Id<"spaces">; name: string; isDefault: boolean };

/**
 * The signed-in user's spaces and the one they work in. `ready` is false while loading and until
 * spaces are set up, and both components render nothing then, so the header looks as it did before.
 */
function useSpaceChoice() {
  const errorMessage = useErrorMessage();
  const { isAuthenticated } = useConvexAuth();
  const data = useQuery(api.spaces.list, isAuthenticated ? {} : "skip");
  const setCurrent = useMutation(api.spaces.setCurrent);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const spaces: SpaceItem[] = data?.spaces ?? [];
  // A space is always labelled: the stored choice, else Default, else the first space.
  const current =
    spaces.find((s) => s._id === data?.current) ??
    spaces.find((s) => s.isDefault) ??
    spaces[0];
  const ready = data?.state === "ready" && current !== undefined;

  /** Switch the caller's space. Resolves true when it worked; otherwise the reason is in `error`. */
  const choose = async (spaceId: Id<"spaces">): Promise<boolean> => {
    setPending(true);
    setError(null);
    try {
      await setCurrent({ spaceId });
      return true;
    } catch (err) {
      setError(errorMessage(err));
      return false;
    } finally {
      setPending(false);
    }
  };

  return { ready, spaces, current, pending, error, choose };
}

/**
 * Desktop and tablet: the current space as a compact button that opens the list of spaces.
 * Hidden below 640px, where the mobile menu offers the same choice (SpaceSelect).
 */
export function SpaceSwitcher() {
  const t = useT("spaces");
  const { ready, spaces, current, pending, error, choose } = useSpaceChoice();
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuId = useId();

  // An outside click, focus moving outside, or Escape closes the menu. Escape returns focus to the trigger.
  // Focus is watched with focusin, not a blur handler: Safari does not focus a button on click, so a
  // blur from a menu item would close the menu before the click lands.
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onFocusIn = (e: FocusEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      triggerRef.current?.focus();
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("focusin", onFocusIn);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("focusin", onFocusIn);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  // Opening the menu puts the keyboard on the current space.
  useEffect(() => {
    if (open)
      wrapRef.current
        ?.querySelector<HTMLElement>("[aria-current='true']")
        ?.focus();
  }, [open]);

  if (!ready || !current) return null;

  const close = () => {
    setOpen(false);
    triggerRef.current?.focus();
  };

  const select = async (spaceId: Id<"spaces">) => {
    if (spaceId !== current._id && !(await choose(spaceId))) return;
    close();
  };

  return (
    <div ref={wrapRef} className="relative hidden min-w-0 sm:block">
      <button
        ref={triggerRef}
        type="button"
        aria-expanded={open}
        aria-controls={menuId}
        aria-label={`${t("switcherLabel")}: ${current.name}`}
        title={current.name}
        onClick={() => setOpen((o) => !o)}
        className="inline-flex h-8 min-w-0 max-w-[10rem] items-center gap-1.5 whitespace-nowrap rounded-control border-stroke border-line/80 bg-surface px-3 text-sm font-medium text-ink transition-colors duration-150 hover:bg-panel active:bg-panel/70 lg:max-w-[12rem]"
      >
        <span className="min-w-0 truncate">{current.name}</span>
        <ChevronUpDownIcon
          aria-hidden
          className="h-4 w-4 shrink-0 text-ink-3"
        />
      </button>

      {open && (
        <div
          id={menuId}
          className="absolute right-0 top-full z-50 mt-2 w-72 max-w-[calc(100vw-2rem)] rounded-task border-stroke border-line/70 bg-surface p-1 shadow-pop"
        >
          <ul
            aria-label={t("menuLabel")}
            className="max-h-[60vh] overflow-y-auto"
          >
            {spaces.map((space) => {
              const on = space._id === current._id;
              return (
                <li key={space._id}>
                  <button
                    type="button"
                    disabled={pending}
                    aria-current={on ? "true" : undefined}
                    onClick={() => select(space._id)}
                    className={cx(
                      "flex min-h-10 w-full items-center gap-2 rounded-control px-3 py-2 text-left text-sm transition-colors duration-150 disabled:opacity-60",
                      on
                        ? "font-medium text-ink"
                        : "text-ink-2 hover:bg-panel hover:text-ink",
                    )}
                  >
                    <CheckIcon
                      aria-hidden
                      className={cx(
                        "h-4 w-4 shrink-0",
                        on ? "text-ink" : "invisible",
                      )}
                    />
                    <span className="min-w-0 flex-1 break-words">
                      {space.name}
                    </span>
                    {space.isDefault && space.name !== t("defaultTag") && (
                      <span className="shrink-0 text-xs text-ink-3">
                        {t("defaultTag")}
                      </span>
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
          {error && (
            <p role="alert" className="px-3 pt-2 text-sm text-err">
              {error}
            </p>
          )}
          <div className="mt-1 border-t border-hairline pt-1">
            <Link
              href="/spaces"
              onClick={() => setOpen(false)}
              className="flex min-h-10 items-center gap-2 rounded-control px-3 text-sm font-medium text-ink-2 transition-colors duration-150 hover:bg-panel hover:text-ink"
            >
              <Cog6ToothIcon aria-hidden className="h-4 w-4" />
              {t("manage")}
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}

/** Mobile menu: the same choice as a native select, with a link to manage spaces. Renders nothing until spaces are ready. */
export function SpaceSelect() {
  const t = useT("spaces");
  const { ready, spaces, current, pending, error, choose } = useSpaceChoice();
  if (!ready || !current) return null;

  return (
    <div className="mb-3 border-b border-hairline pb-3">
      <Field label={t("switcherLabel")} error={error ?? undefined}>
        {({ id, describedBy, invalid }) => (
          <Select
            id={id}
            value={current._id}
            disabled={pending}
            aria-describedby={describedBy}
            aria-invalid={invalid || undefined}
            onChange={(e) => {
              void choose(e.target.value as Id<"spaces">);
            }}
          >
            {spaces.map((space) => (
              <option key={space._id} value={space._id}>
                {space.isDefault && space.name !== t("defaultTag")
                  ? `${space.name} (${t("defaultTag")})`
                  : space.name}
              </option>
            ))}
          </Select>
        )}
      </Field>
      <Link href="/spaces" className={cx(buttonClass("ghost", "sm"), "mt-2")}>
        <Cog6ToothIcon aria-hidden className="h-4 w-4" />
        {t("manage")}
      </Link>
    </div>
  );
}
