import type { AuthConfig } from "convex/server";
import { convexAuthProvider } from "@convex-dev/auth/server";

// Access tokens are signed by the deployment itself (ctx.auth.signJwt), so no
// JWT keys or JWKS env vars are needed; this reads CONVEX_CLOUD_URL.
export default {
  providers: [convexAuthProvider()],
} satisfies AuthConfig;
