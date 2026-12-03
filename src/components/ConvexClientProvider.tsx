"use client";

/**
 * Convex client for the whole app, with Convex Auth v2 (SPA mode: the session
 * lives in localStorage and refreshes straight against Convex). Pages only rely
 * on `convex/react` hooks (`useQuery`, `Authenticated`, ...) and on
 * `useAuthActions` from `@convex-dev/auth/react` below this provider.
 */
import { ConvexAuthProvider } from "@convex-dev/auth/react";
import { ConvexReactClient } from "convex/react";
import type { ReactNode } from "react";
import { api } from "../../convex/_generated/api";

const url = process.env.NEXT_PUBLIC_CONVEX_URL;
if (!url) throw new Error("NEXT_PUBLIC_CONVEX_URL is not set (run `bun run convex:push`).");
const convex = new ConvexReactClient(url);

const authApi = {
  refreshSession: api.auth.refreshSession,
  signOut: api.auth.signOut,
  isAuthenticated: api.auth.isAuthenticated,
};

export function ConvexClientProvider({ children }: { children: ReactNode }) {
  return (
    <ConvexAuthProvider client={convex} api={authApi}>
      {children}
    </ConvexAuthProvider>
  );
}
