"use client";

/**
 * Ask — the archive as a chat. Conversations sit in a sidebar, follow-ups remember the earlier
 * turns, answers stream in with numbered citations, and the sources are one click away.
 * The page is the signed-in start page; the open conversation is in the URL (?c= or ?q=).
 */
import { Suspense } from "react";
import { AskWorkspace } from "@/components/ask/AskWorkspace";
import { RequireAuth } from "@/components/RequireAuth";
import { Page, SkeletonRows } from "@/components/ui";

export default function AskPage() {
  // useSearchParams (?c= and ?q=) needs a Suspense boundary, like the APIs page.
  return (
    <Suspense
      fallback={
        <Page>
          <SkeletonRows rows={3} />
        </Page>
      }
    >
      <RequireAuth>
        <AskWorkspace />
      </RequireAuth>
    </Suspense>
  );
}
