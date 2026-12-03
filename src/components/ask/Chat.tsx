"use client";

/** The open conversation wired to Convex: its turns, and the mutation that asks the next question. */
import { useRouter } from "next/navigation";
import { useEffect, type RefObject } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { ChatPane } from "./ChatPane";
import type { Turn } from "./helpers";

export function Chat({
  chatId,
  legacyId,
  convKey,
  composerRef,
}: {
  chatId: Id<"chats"> | null;
  /** An older single question, shown as a one-turn chat. */
  legacyId: Id<"questions"> | null;
  convKey: string;
  composerRef: RefObject<HTMLTextAreaElement | null>;
}) {
  const router = useRouter();
  const askMutation = useMutation(api.ask.ask);
  const chat = useQuery(api.ask.turns, chatId ? { chatId } : "skip");
  const legacy = useQuery(api.ask.get, legacyId ? { id: legacyId } : "skip");

  // One shape for both kinds of conversation: undefined = loading, null = not available.
  const loaded: Turn[] | null | undefined = chatId
    ? chat === undefined
      ? undefined
      : chat === null
        ? null
        : chat.turns
    : legacyId
      ? legacy === undefined
        ? undefined
        : legacy === null
          ? null
          : [legacy]
      : [];

  const openChat = (id: string) => router.replace(`/ask?c=${id}`, { scroll: false });

  // An older single question that was continued now lives in a chat: follow it there.
  const movedTo = legacy?.chatId ?? null;
  useEffect(() => {
    if (movedTo) router.replace(`/ask?c=${movedTo}`, { scroll: false });
  }, [movedTo, router]);

  return (
    <ChatPane
      convKey={convKey}
      loaded={loaded}
      // A continued older question is passed by id: the server turns it into the chat's first turn.
      ask={(question) => askMutation({ question, ...(chatId ? { chatId } : legacyId ? { fromQuestionId: legacyId } : {}) })}
      onOpenChat={openChat}
      composerRef={composerRef}
    />
  );
}
