"use client";

/**
 * A document that lives in another client space (T124). A page that finds its document missing asks here first:
 * when a second space exists and one of the others holds the name, the page offers "Open in <space>" instead of
 * not-found. Choosing it makes that space current, and the document then loads in place.
 */
import { useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { useSpaceMove } from "@/components/MoveToSpace";
import { Button, Notice } from "@/components/ui";
import { useT } from "@/i18n/I18nProvider";
import { useErrorMessage } from "@/lib/useErrorMessage";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";

export type ElsewhereSpace = { spaceId: Id<"spaces">; spaceName: string };

/**
 * Where a missing document lives. `missing` is true once the page knows the document is absent from the current
 * space; the lookup runs only then, and only with two or more spaces. `loading` covers the space list and that lookup.
 */
export function useDocumentElsewhere(name: string, missing: boolean): { loading: boolean; elsewhere: ElsewhereSpace | null } {
  const { available: multiSpace } = useSpaceMove();
  // Same subscription as useSpaceMove (Convex shares it): until the space list arrives, "one space" is unknown,
  // so a missing document waits instead of flashing not-found before "Open in" appears.
  const list = useQuery(api.spaces.list);
  const ask = missing && multiSpace;
  const found = useQuery(api.spaceMove.whereIsDocument, ask ? { name } : "skip");
  return { loading: missing && (list === undefined || (ask && found === undefined)), elsewhere: found ?? null };
}

/** The "is in another space" notice: the choice opens that space, and a failed open is reported under it. */
export function OpenElsewhereNotice({ name, elsewhere }: { name: string; elsewhere: ElsewhereSpace }) {
  const t = useT("documents");
  const errorMessage = useErrorMessage();
  const setCurrent = useMutation(api.spaces.setCurrent);
  const [opening, setOpening] = useState(false);
  const [openError, setOpenError] = useState<string | null>(null);

  const openElsewhere = async () => {
    setOpening(true);
    setOpenError(null);
    try {
      // The space becomes the current one, and the document then loads here.
      await setCurrent({ spaceId: elsewhere.spaceId });
    } catch (err) {
      setOpenError(errorMessage(err));
    } finally {
      setOpening(false);
    }
  };

  return (
    <div className="space-y-3">
      <Notice
        tone="info"
        action={
          <Button variant="primary" loading={opening} onClick={() => void openElsewhere()}>
            {t("openSpace", { space: elsewhere.spaceName })}
          </Button>
        }
      >
        {t("elsewhereDoc", { name, space: elsewhere.spaceName })}
      </Notice>
      {openError && (
        <Notice tone="error" title={t("openFailed")}>
          {openError}
        </Notice>
      )}
    </div>
  );
}
