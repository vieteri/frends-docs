"use client";

import { usePathname } from "next/navigation";
import { ButtonLink, EmptyState, Gateway, Page, PageHeader, TaskBox } from "@/components/ui";
import { useT } from "@/i18n/I18nProvider";

export default function NotFound() {
  const t = useT("common");
  const pathname = usePathname();

  return (
    <Page width="narrow">
      <PageHeader title={t("notFoundTitle")} description={t("notFoundBody")} />
      <TaskBox tone="quiet">
        <EmptyState
          icon={<Gateway marker="exclusive" />}
          title={pathname ? <span className="break-all font-mono text-base">{pathname}</span> : t("notFoundTitle")}
          action={
            <ButtonLink href="/ask" variant="primary">
              {t("navAsk")}
            </ButtonLink>
          }
        />
      </TaskBox>
    </Page>
  );
}
