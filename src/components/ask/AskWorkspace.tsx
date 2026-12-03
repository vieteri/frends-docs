"use client";

/**
 * Ask as a chat: conversations in a sidebar (an overlay on narrow screens), the open conversation
 * beside it. The open conversation lives in the URL: /ask is a new chat, /ask?c=<chatId> a chat,
 * /ask?q=<questionId> a question asked before chats existed.
 */
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState, type RefObject } from "react";
import { useMutation, useQuery } from "convex/react";
import { useSpaceMove } from "@/components/MoveToSpace";
import { Button, Notice } from "@/components/ui";
import { useT } from "@/i18n/I18nProvider";
import { useErrorMessage } from "@/lib/useErrorMessage";
import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { AskShell } from "./AskShell";
import { Chat } from "./Chat";
import { Gone } from "./ChatPane";
import { ConversationList } from "./ConversationList";
import { conversationHref, conversationKey, type Conversation } from "./helpers";
import { ThreadBoundary } from "./ThreadBoundary";

export function AskWorkspace() {
  const t = useT("ask");
  const errorMessage = useErrorMessage();
  const router = useRouter();
  const params = useSearchParams();
  const removeMutation = useMutation(api.ask.remove);
  const conversations = useQuery(api.ask.listConversations, {});

  const chatParam = params.get("c");
  const questionParam = params.get("q");
  const chatId = chatParam ? (chatParam as Id<"chats">) : null;
  const legacyId = !chatParam && questionParam ? (questionParam as Id<"questions">) : null;
  const key = chatId ? `c:${chatId}` : legacyId ? `q:${legacyId}` : "new";

  const composerRef = useRef<HTMLTextAreaElement>(null);
  const [panelOpen, setPanelOpen] = useState(false);
  const [listError, setListError] = useState<string | null>(null);

  // The overlay is a narrow-screen device: leave it behind when the window grows to the sidebar layout.
  useEffect(() => {
    const wide = window.matchMedia("(min-width: 1024px)");
    const onChange = () => {
      if (wide.matches) setPanelOpen(false);
    };
    wide.addEventListener("change", onChange);
    return () => wide.removeEventListener("change", onChange);
  }, []);

  /** A conversation or "New chat" was chosen. */
  const onNavigate = () => {
    setPanelOpen(false);
    setListError(null);
    if (window.matchMedia("(pointer: fine)").matches) composerRef.current?.focus();
  };

  // Leaves the open conversation first, so the thread never shows "not available" under a delete.
  const remove = async (c: Conversation) => {
    setListError(null);
    const open = conversationKey(c) === key;
    if (open) router.replace("/ask", { scroll: false });
    try {
      await removeMutation(c.chatId ? { chatId: c.chatId } : c.questionId ? { questionId: c.questionId } : {});
    } catch (err) {
      setListError(errorMessage(err));
      if (open) router.replace(conversationHref(c), { scroll: false });
      throw err;
    }
  };

  return (
    <AskShell
      list={<ConversationList conversations={conversations} selectedKey={key} onNavigate={onNavigate} onDelete={remove} error={listError} t={t} />}
      panelOpen={panelOpen}
      onPanelOpen={() => setPanelOpen(true)}
      onPanelClose={() => setPanelOpen(false)}
      t={t}
    >
      <ThreadBoundary resetKey={key} fallback={<Gone />}>
        <ThreadOrElsewhere chatId={chatId} legacyId={legacyId} convKey={key} composerRef={composerRef} />
      </ThreadBoundary>
    </AskShell>
  );
}

/**
 * The open thread, or, when `?c=` names a chat that lives in another client space, a way to open that
 * space. Rendered inside the thread boundary, so an unreadable id still falls back to "no longer available".
 */
function ThreadOrElsewhere({
  chatId,
  legacyId,
  convKey,
  composerRef,
}: {
  chatId: Id<"chats"> | null;
  legacyId: Id<"questions"> | null;
  convKey: string;
  composerRef: RefObject<HTMLTextAreaElement | null>;
}) {
  const t = useT("ask");
  const errorMessage = useErrorMessage();
  const { available: multiSpace } = useSpaceMove();
  const chat = useQuery(api.ask.turns, chatId ? { chatId } : "skip");
  // Asked only when this space has no such chat and a second space exists. Convex shares `turns` with Chat.
  const elsewhere = useQuery(
    api.spaceMove.whereIsChat,
    chatId && chat === null && multiSpace ? { chatId } : "skip",
  );
  const setCurrent = useMutation(api.spaces.setCurrent);
  const [opening, setOpening] = useState(false);
  const [openError, setOpenError] = useState<string | null>(null);

  const openSpace = async (spaceId: Id<"spaces">) => {
    setOpening(true);
    setOpenError(null);
    try {
      // The chat then loads here, because the space is now the current one.
      await setCurrent({ spaceId });
    } catch (err) {
      setOpenError(errorMessage(err));
    } finally {
      setOpening(false);
    }
  };

  if (chatId && chat === null && multiSpace) {
    // The lookup is in flight: show nothing rather than "no longer available", which would flash first.
    if (elsewhere === undefined) return <div aria-busy="true" className="min-h-0 flex-1" />;
    if (elsewhere) {
      return (
        <div className="flex min-h-0 flex-1 items-center justify-center overflow-y-auto px-4 py-8">
          <div className="w-full max-w-md space-y-3">
            <Notice
              action={
                <Button variant="primary" loading={opening} onClick={() => void openSpace(elsewhere.spaceId)}>
                  {t("openSpace", { space: elsewhere.spaceName })}
                </Button>
              }
            >
              {t("elsewhere", { space: elsewhere.spaceName })}
            </Notice>
            {openError && (
              <Notice tone="error" title={t("openFailed")}>
                {openError}
              </Notice>
            )}
          </div>
        </div>
      );
    }
  }

  return <Chat chatId={chatId} legacyId={legacyId} convKey={convKey} composerRef={composerRef} />;
}
