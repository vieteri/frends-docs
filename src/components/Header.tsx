"use client";

import { Bars3Icon, XMarkIcon, ArrowRightStartOnRectangleIcon } from "@heroicons/react/24/outline";
import { useAuthActions } from "@convex-dev/auth/react";
import { useConvexAuth, useQuery } from "convex/react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { api } from "../../convex/_generated/api";
import { useT } from "@/i18n/I18nProvider";
import { LocaleToggle } from "./LocaleToggle";
import { SpaceSelect, SpaceSwitcher } from "./SpaceSwitcher";
import { ThemeToggle } from "./ThemeToggle";
import { buttonClass, cx, Mark, Spinner } from "./ui";

const navItems = [
  { href: "/ask", key: "navAsk" },
  { href: "/documents", key: "navDocuments" },
  { href: "/apis", key: "navApis" },
  { href: "/connections", key: "navConnections" },
  { href: "/generate-document", key: "navGenerate" },
  { href: "/evaluate-document", key: "navEvaluate" },
  { href: "/usage-dashboard", key: "navUsage" },
] as const;

/**
 * The header is a process lane: the wordmark is its start event, and the navigation is a
 * sequence flow of tasks; the current page is the active task (thick flow-blue stroke).
 */
export default function Header() {
  const router = useRouter();
  const pathname = usePathname();
  const t = useT("common");
  const { signOut } = useAuthActions();
  const { isLoading, isAuthenticated } = useConvexAuth();
  const me = useQuery(api.users.me, isAuthenticated ? {} : "skip");
  const [signingOut, setSigningOut] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);

  useEffect(() => setMenuOpen(false), [pathname]);

  const isActive = (href: string) => pathname === href || pathname.startsWith(`${href}/`);

  const handleSignOut = async () => {
    setSigningOut(true);
    try {
      await signOut();
      router.push("/auth/login");
    } finally {
      setSigningOut(false);
    }
  };

  return (
    <header className="sticky top-0 z-40 border-b border-hairline bg-panel/90 backdrop-blur supports-[backdrop-filter]:bg-panel/75">
      <div className="mx-auto flex h-16 max-w-[96rem] items-center gap-4 px-4 sm:px-6 lg:px-8">
        <Link href={isAuthenticated ? "/ask" : "/"} className="flex shrink-0 items-center gap-2.5 rounded-control text-ink">
          <Mark className="h-6 w-10 text-flow" />
          <span className="text-lg font-semibold tracking-tight">{t("appName")}</span>
        </Link>

        {isAuthenticated && (
          <nav aria-label={t("mainNav")} className="hidden min-w-0 flex-1 xl:block">
            <ol className="flex items-center">
              {navItems.map((item, i) => {
                const on = isActive(item.href);
                return (
                  <li key={item.href} className="flex items-center">
                    {i > 0 && <span aria-hidden className="mx-1 h-[1.5px] w-3 bg-line/30" />}
                    <Link
                      href={item.href}
                      aria-current={on ? "page" : undefined}
                      className={cx(
                        "inline-flex h-9 items-center whitespace-nowrap rounded-control px-3 text-sm font-medium transition-colors duration-150",
                        on
                          ? "border-thick border-flow bg-surface text-ink"
                          : "border-stroke border-transparent text-ink-2 hover:border-hairline hover:bg-surface hover:text-ink",
                      )}
                    >
                      {t(item.key)}
                    </Link>
                  </li>
                );
              })}
            </ol>
          </nav>
        )}

        <div className="ml-auto flex items-center gap-1.5 sm:gap-2">
          {isAuthenticated && <SpaceSwitcher />}
          <LocaleToggle />
          <ThemeToggle />
          {isLoading ? (
            <Spinner className="mx-2 text-ink-3" />
          ) : isAuthenticated ? (
            <>
              <div className="ml-1 hidden max-w-[14rem] text-right 2xl:block">
                <p className="truncate text-sm font-medium text-ink" title={me?.email}>
                  {me?.email ?? " "}
                </p>
              </div>
              <button
                type="button"
                onClick={handleSignOut}
                disabled={signingOut}
                className={cx(buttonClass("ghost", "sm"), "hidden sm:inline-flex")}
                title={me?.email ? t("signedInAs", { email: me.email }) : undefined}
              >
                {signingOut ? <Spinner className="h-3.5 w-3.5" /> : <ArrowRightStartOnRectangleIcon className="h-4 w-4" />}
                {signingOut ? t("signingOut") : t("signOut")}
              </button>
              <button
                type="button"
                onClick={() => setMenuOpen((o) => !o)}
                aria-expanded={menuOpen}
                aria-controls="mobile-nav"
                aria-label={menuOpen ? t("closeMenu") : t("openMenu")}
                className="inline-flex h-9 w-9 items-center justify-center rounded-control text-ink-2 hover:bg-surface hover:text-ink xl:hidden"
              >
                {menuOpen ? <XMarkIcon className="h-5 w-5" /> : <Bars3Icon className="h-5 w-5" />}
              </button>
            </>
          ) : pathname.startsWith("/auth") ? null : (
            <Link href="/auth/login" className={buttonClass("primary", "sm")}>
              {t("signIn")}
            </Link>
          )}
        </div>
      </div>

      {isAuthenticated && menuOpen && (
        <nav id="mobile-nav" aria-label={t("mainNav")} className="border-t border-hairline bg-panel px-4 pb-4 pt-2 xl:hidden">
          <SpaceSelect />
          <ol className="relative ml-3 border-l-[1.5px] border-line/30 pl-4">
            {navItems.map((item) => {
              const on = isActive(item.href);
              return (
                <li key={item.href} className="py-1">
                  <Link
                    href={item.href}
                    aria-current={on ? "page" : undefined}
                    className={cx(
                      "flex h-11 items-center rounded-control px-3 text-base font-medium",
                      on ? "border-thick border-flow bg-surface text-ink" : "border-stroke border-transparent text-ink-2 hover:bg-surface hover:text-ink",
                    )}
                  >
                    {t(item.key)}
                  </Link>
                </li>
              );
            })}
          </ol>
          <div className="mt-3 flex items-center justify-between gap-3 border-t border-hairline pt-3">
            <p className="min-w-0 truncate text-sm text-ink-2">{me?.email}</p>
            <button type="button" onClick={handleSignOut} disabled={signingOut} className={buttonClass("secondary", "sm")}>
              {signingOut ? t("signingOut") : t("signOut")}
            </button>
          </div>
        </nav>
      )}
    </header>
  );
}
