"use client";

import { useConvexAuth, useMutation } from "convex/react";
import { useAuthActions } from "@convex-dev/auth/react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { useEffect, useState, Suspense, type FormEvent } from "react";
import { api } from "../../../../convex/_generated/api";
import { Button, DataObject, DataStore, EndEvent, Field, Input, Notice, Page, SkeletonRows, StartEvent, TaskBox, TaskGlyph } from "@/components/ui";
import { useT } from "@/i18n/I18nProvider";

const AFTER_LOGIN = "/ask";

type T = ReturnType<typeof useT<"auth">>;

function loginErrorMessage(userError: { error: string; retryAfterMs?: number }, t: T): string {
  if (userError.error === "RATE_LIMITED") {
    const seconds = Math.max(1, Math.ceil((userError.retryAfterMs ?? 0) / 1000));
    return seconds === 1 ? t("rateLimitedOne") : t("rateLimitedMany", { seconds });
  }
  // Unknown email, wrong password and malformed password all read the same on purpose.
  return t("wrongCredentials");
}

// Component that contains the form and useSearchParams
function LoginFormContent() {
  const t = useT("auth");
  const tc = useT("common");
  const router = useRouter();
  const searchParams = useSearchParams();
  const { isLoading, isAuthenticated } = useConvexAuth();
  const { setSession } = useAuthActions();
  const signIn = useMutation(api.auth.signIn);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const message = searchParams?.get("message");

  useEffect(() => {
    if (!isLoading && isAuthenticated) router.replace(AFTER_LOGIN);
  }, [isLoading, isAuthenticated, router]);

  const handleLogin = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError(null);
    setPending(true);
    try {
      const result = await signIn({ email, password });
      if (result.status === "complete") {
        await setSession(result.tokens);
        router.push(AFTER_LOGIN);
      } else {
        setError(loginErrorMessage(result.userError, t));
      }
    } catch {
      setError(tc("errorGeneric"));
    } finally {
      setPending(false);
    }
  };

  return (
    <TaskBox as="form" onSubmit={handleLogin} aria-labelledby="sign-in-title" className="mt-8 w-full max-w-sm" bodyClassName="space-y-5">
      <h1 id="sign-in-title" className="text-xl font-semibold text-ink">
        {t("signInTitle")}
      </h1>
      {message && <Notice tone="info">{message}</Notice>}
      {error && <Notice tone="error">{error}</Notice>}
      <Field label={t("email")}>
        {({ id }) => (
          <Input
            id={id}
            name="email"
            type="email"
            autoComplete="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        )}
      </Field>
      <Field label={t("password")}>
        {({ id }) => (
          <Input
            id={id}
            name="password"
            type="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        )}
      </Field>
      <input type="hidden" name="remember" defaultValue="true" />
      <Button type="submit" variant="primary" className="w-full" loading={pending}>
        {pending ? t("signingIn") : tc("signIn")}
      </Button>
      <p className="border-t border-hairline pt-4 text-center text-sm text-ink-2">
        {t("noAccount")}{" "}
        <Link
          href="/auth/signup"
          className="font-medium text-ink underline decoration-hairline underline-offset-4 hover:decoration-flow"
        >
          {t("createAccountLink")}
        </Link>
      </p>
    </TaskBox>
  );
}

/** Connector between two BPMN nodes: a sequence flow with an arrowhead. */
function Connector() {
  return (
    <span className="relative mt-[11px] h-[1.5px] w-3 shrink-0 bg-ink-3">
      <span className="absolute -right-px top-1/2 h-0 w-0 -translate-y-1/2 border-y-[3.5px] border-l-[5px] border-y-transparent border-l-ink-3" />
    </span>
  );
}

/** What the product does, drawn as a process: start → export → document → archive → end. Decorative. */
function ProcessSketch({ t }: { t: T }) {
  return (
    <div aria-hidden className="flex items-start justify-center gap-1 text-ink-3">
      <StartEvent className="h-6 w-6 shrink-0" />
      <Connector />
      <div className="flex w-[4.5rem] flex-col items-center gap-1.5 text-center">
        <TaskGlyph className="h-6 w-6" />
        <span className="text-xs leading-4">{t("diagramTask")}</span>
      </div>
      <Connector />
      <div className="flex w-[4.5rem] flex-col items-center gap-1.5 text-center">
        <DataObject className="h-6 w-6" />
        <span className="text-xs leading-4">{t("diagramDocument")}</span>
      </div>
      <Connector />
      <div className="flex w-[4.5rem] flex-col items-center gap-1.5 text-center">
        <DataStore className="h-6 w-6" />
        <span className="text-xs leading-4">{t("diagramArchive")}</span>
      </div>
      <Connector />
      <EndEvent className="h-6 w-6 shrink-0" />
    </div>
  );
}

export default function LoginPage() {
  const t = useT("auth");
  return (
    <Page width="narrow" className="flex flex-col items-center">
      <ProcessSketch t={t} />
      <Suspense fallback={<SkeletonRows rows={3} className="mt-8 w-full max-w-sm" />}>
        <LoginFormContent />
      </Suspense>
    </Page>
  );
}
