"use client";

/**
 * Renders children only for signed-in users; otherwise a sign-in prompt.
 * Wrap every page body that calls Convex functions in this.
 */
import { LockClosedIcon } from "@heroicons/react/24/outline";
import { Authenticated, AuthLoading, Unauthenticated } from "convex/react";
import type { ReactNode } from "react";
import { useT } from "@/i18n/I18nProvider";
import { ButtonLink, EmptyState, Page, SkeletonRows, TaskBox } from "./ui";

export function RequireAuth({ children }: { children: ReactNode }) {
  const t = useT("common");
  return (
    <>
      <AuthLoading>
        <Page>
          <SkeletonRows rows={5} className="max-w-xl" />
        </Page>
      </AuthLoading>
      <Unauthenticated>
        <Page width="narrow">
          <TaskBox className="mx-auto max-w-md">
            <EmptyState
              icon={<LockClosedIcon />}
              title={t("signInToContinue")}
              body={t("signInToContinueBody")}
              action={
                <ButtonLink href="/auth/login" variant="primary">
                  {t("signIn")}
                </ButtonLink>
              }
            />
          </TaskBox>
        </Page>
      </Unauthenticated>
      <Authenticated>{children}</Authenticated>
    </>
  );
}
