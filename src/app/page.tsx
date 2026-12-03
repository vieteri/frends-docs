"use client";

/**
 * Home. Signed-in users go straight to Ask; signed-out visitors get the short intro:
 * what the product does, the two processes drawn as flows, and the way in.
 */
import { useConvexAuth } from "convex/react";
import { useRouter } from "next/navigation";
import { useEffect, type ReactNode } from "react";
import { ButtonLink, DataObject, DataStore, FlowSteps, Mark, Page, SkeletonRows, TaskBox, type FlowStep } from "@/components/ui";
import { useT } from "@/i18n/I18nProvider";

const AFTER_SIGN_IN = "/ask";

export default function HomePage() {
  const t = useT("home");
  const tc = useT("common");
  const router = useRouter();
  const { isLoading, isAuthenticated } = useConvexAuth();

  useEffect(() => {
    if (!isLoading && isAuthenticated) router.replace(AFTER_SIGN_IN);
  }, [isLoading, isAuthenticated, router]);

  if (isLoading || isAuthenticated) {
    return (
      <Page>
        <SkeletonRows rows={3} className="mx-auto max-w-xl" />
      </Page>
    );
  }

  const generateSteps: FlowStep[] = [
    { id: "export", label: t("generateStepExport"), state: "todo" },
    { id: "similar", label: t("generateStepSimilar"), state: "todo" },
    { id: "draft", label: t("generateStepDraft"), state: "todo" },
    { id: "save", label: t("generateStepSave"), state: "todo" },
  ];
  const askSteps: FlowStep[] = [
    { id: "question", label: t("askStepQuestion"), state: "todo" },
    { id: "keywords", label: t("askStepKeywords"), state: "todo" },
    { id: "sources", label: t("askStepSources"), state: "todo" },
    { id: "answer", label: t("askStepAnswer"), state: "todo" },
  ];

  return (
    <Page>
      <div className="mx-auto flex max-w-2xl flex-col items-center text-center">
        <Mark className="h-6 w-10 text-ink" />
        <h1 className="mt-6 text-2xl font-semibold tracking-tight text-ink">{tc("appName")}</h1>
        <p className="mt-3 text-base text-ink-2 sm:text-lg">{t("intro")}</p>
        <div className="mt-6 flex flex-wrap justify-center gap-3">
          <ButtonLink href="/auth/login" variant="primary">
            {tc("signIn")}
          </ButtonLink>
          <ButtonLink href="/auth/signup" variant="secondary">
            {t("createAccount")}
          </ButtonLink>
        </div>
      </div>

      <div className="mx-auto mt-12 grid max-w-3xl grid-cols-1 gap-6">
        <ProcessCard
          icon={<DataObject />}
          title={t("generateTitle")}
          body={t("generateBody")}
          label={t("generateFlowLabel")}
          steps={generateSteps}
        />
        <ProcessCard
          icon={<DataStore />}
          title={t("askTitle")}
          body={t("askBody")}
          label={t("askFlowLabel")}
          steps={askSteps}
        />
      </div>
    </Page>
  );
}

function ProcessCard({
  icon,
  title,
  body,
  label,
  steps,
}: {
  icon: ReactNode;
  title: string;
  body: string;
  label: string;
  steps: FlowStep[];
}) {
  return (
    <TaskBox title={title} icon={icon}>
      <p className="text-base text-ink-2">{body}</p>
      <div className="relative mt-5 overflow-x-auto pb-1">
        <FlowSteps steps={steps} label={label} />
      </div>
    </TaskBox>
  );
}
