"use client";

/**
 * The message box pinned under the thread. One line to start with, growing to about eight lines.
 * Enter sends, Shift+Enter breaks the line, and nothing is sent while an IME is composing.
 */
import { useLayoutEffect, type FormEvent, type KeyboardEvent, type RefObject } from "react";
import { ArrowUpIcon } from "@heroicons/react/24/outline";
import { Button, Notice } from "@/components/ui";
import { MAX_QUESTION_CHARS, type AskT } from "./helpers";

/** Show the remaining characters once this few are left. */
const COUNTER_FROM = 200;

export function Composer({
  value,
  onChange,
  onSend,
  canSend,
  waiting,
  submitting,
  error,
  followUp,
  textareaRef,
  t,
}: {
  value: string;
  onChange: (value: string) => void;
  onSend: () => void;
  canSend: boolean;
  /** An answer is still being written: sending is paused, typing is not. */
  waiting: boolean;
  submitting: boolean;
  error: string | null;
  followUp: boolean;
  textareaRef: RefObject<HTMLTextAreaElement | null>;
  t: AskT;
}) {
  // Grow with the text; the CSS max-height (8 lines) turns it into a scroller after that.
  useLayoutEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [value, textareaRef]);

  const onSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (canSend) onSend();
  };
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing || e.keyCode === 229) return;
    e.preventDefault();
    if (canSend) onSend();
  };

  const left = MAX_QUESTION_CHARS - value.length;
  return (
    <div className="shrink-0 px-4 pb-3 pt-2 sm:px-6">
      <div className="mx-auto w-full max-w-3xl">
        {error && (
          <Notice tone="error" className="mb-2">
            {error}
          </Notice>
        )}
        <form
          onSubmit={onSubmit}
          className="flex items-end gap-2 rounded-task border-stroke border-hairline bg-surface px-3 py-2 transition-colors duration-150 focus-within:border-flow focus-within:ring-2 focus-within:ring-flow/25 hover:border-ink-3 focus-within:hover:border-flow"
        >
          <label htmlFor="ask-question" className="sr-only">
            {t("questionLabel")}
          </label>
          <textarea
            id="ask-question"
            ref={textareaRef}
            value={value}
            onChange={(e) => onChange(e.target.value)}
            onKeyDown={onKeyDown}
            rows={1}
            maxLength={MAX_QUESTION_CHARS}
            placeholder={followUp ? t("placeholderFollowUp") : t("placeholder")}
            aria-describedby="ask-hint"
            className="block max-h-[12.5rem] min-w-0 flex-1 resize-none overflow-y-auto border-0 bg-transparent px-0 py-1 text-base leading-6 text-ink placeholder:text-ink-3 focus:outline-none focus-visible:outline-none"
          />
          <Button
            type="submit"
            variant="primary"
            size="sm"
            loading={submitting}
            disabled={!canSend}
            aria-label={t("send")}
            aria-describedby="ask-hint"
            title={waiting ? t("hintBusy") : t("send")}
            className="!px-0 w-8"
            icon={<ArrowUpIcon aria-hidden className="h-4 w-4" />}
          />
        </form>
        <p id="ask-hint" className="mt-2 text-center text-xs text-ink-3">
          {waiting ? t("hintBusy") : t("hint")}
          {left <= COUNTER_FROM && <span className="ml-2 font-mono">{t("charsLeft", { count: left })}</span>}
        </p>
      </div>
    </div>
  );
}
