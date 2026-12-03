"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ConvexError } from "convex/values";
import { useMutation } from "convex/react";
import { useAuthActions } from "@convex-dev/auth/react";
import { api } from "../../../../convex/_generated/api";
import { Button, DataObject, DataStore, EndEvent, Field, Input, Notice, Page, StartEvent, TaskBox, TaskGlyph } from "@/components/ui";
import { useT } from "@/i18n/I18nProvider";

const AFTER_SIGNUP = "/ask";

type T = ReturnType<typeof useT<"auth">>;

type SignUpError =
  | { error: "INVALID_EMAIL" | "EMAIL_TAKEN" | "PASSWORD_HAS_SURROUNDING_WHITESPACE" }
  | { error: "EMAIL_NOT_ALLOWED"; message: string }
  | { error: "PASSWORD_TOO_SHORT"; minimumLength: number }
  | { error: "PASSWORD_TOO_LONG"; maximumLength: number };

function signUpErrorMessage(userError: SignUpError, t: T): string {
  switch (userError.error) {
    case "EMAIL_NOT_ALLOWED":
      return t("emailNotAllowed");
    case "INVALID_EMAIL":
      return t("invalidEmail");
    case "EMAIL_TAKEN":
      return t("emailTaken");
    case "PASSWORD_TOO_SHORT":
      return t("passwordTooShort", { min: userError.minimumLength });
    case "PASSWORD_TOO_LONG":
      return t("passwordTooLong", { max: userError.maximumLength });
    case "PASSWORD_HAS_SURROUNDING_WHITESPACE":
      return t("passwordWhitespace");
  }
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

export default function SignUpPage() {
  const t = useT("auth");
  const tc = useT("common");
  const router = useRouter();
  const { setSession } = useAuthActions();
  const signUp = useMutation(api.auth.signUp);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const handleSignUp = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError(null);
    setPending(true);
    try {
      const result = await signUp({ email, password });
      if (result.status === "complete") {
        // Sign-up signs the new account in; there is no email confirmation step.
        await setSession(result.tokens);
        router.push(AFTER_SIGNUP);
      } else {
        setError(signUpErrorMessage(result.userError, t));
      }
    } catch (err) {
      // A rejected password that is too common aborts the sign-up with a ConvexError.
      const data: unknown = err instanceof ConvexError ? err.data : null;
      const tooCommon =
        typeof data === "object" && data !== null && (data as { error?: unknown }).error === "PASSWORD_TOO_COMMON";
      setError(tooCommon ? t("passwordTooCommon") : tc("errorGeneric"));
    } finally {
      setPending(false);
    }
  };

  return (
    <Page width="narrow" className="flex flex-col items-center">
      <ProcessSketch t={t} />
      <TaskBox as="form" onSubmit={handleSignUp} aria-labelledby="sign-up-title" className="mt-8 w-full max-w-sm" bodyClassName="space-y-5">
        <h1 id="sign-up-title" className="text-xl font-semibold text-ink">
          {t("signUpTitle")}
        </h1>
        {error && <Notice tone="error">{error}</Notice>}
        <Field label={t("email")} hint={t("allowlistHint")}>
          {({ id, describedBy }) => (
            <Input
              id={id}
              name="email"
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              aria-describedby={describedBy}
            />
          )}
        </Field>
        <Field label={t("password")} hint={t("passwordHint")}>
          {({ id, describedBy }) => (
            <Input
              id={id}
              name="password"
              type="password"
              autoComplete="new-password"
              required
              minLength={8}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              aria-describedby={describedBy}
            />
          )}
        </Field>
        <Button type="submit" variant="primary" className="w-full" loading={pending}>
          {pending ? t("creatingAccount") : t("createAccount")}
        </Button>
        <p className="border-t border-hairline pt-4 text-center text-sm text-ink-2">
          {t("haveAccount")}{" "}
          <Link
            href="/auth/login"
            className="font-medium text-ink underline decoration-hairline underline-offset-4 hover:decoration-flow"
          >
            {tc("signIn")}
          </Link>
        </p>
      </TaskBox>
    </Page>
  );
}
