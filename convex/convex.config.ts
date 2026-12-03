import { defineApp } from "convex/server";
import auth from "@convex-dev/auth/convex.config";
import authPassword from "@convex-dev/auth/components/password/convex.config";
import authUsername from "@convex-dev/auth/components/username/convex.config";

// Convex Auth v2 is component-based. `auth` owns sessions, `authPassword` the
// password hashes (with its own rate limiter), `authUsername` the email -> user
// id map (we use the email as the "username"; there is no email verification).
const app = defineApp();
app.use(auth);
app.use(authPassword);
app.use(authUsername);

export default app;
