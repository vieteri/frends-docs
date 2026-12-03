#!/usr/bin/env node
/**
 * One-time setup of a local Convex deployment for the demo archive (README "Run it locally").
 * Sets the Convex Auth signing keys, SITE_URL, the sign-up allowlist (demo@example.com) and, when
 * ANTHROPIC_API_KEY is in the environment, the Claude key. Values go to the Convex CLI directly
 * (not through npx, which echoes its arguments) and nothing is printed.
 *
 *   ANTHROPIC_API_KEY=sk-ant-... node scripts/demo-setup.mjs
 */
import { spawnSync } from "node:child_process";
import { exportJWK, exportPKCS8, generateKeyPair } from "jose";

const convex = new URL("../node_modules/.bin/convex", import.meta.url).pathname;

function setEnv(name, value) {
  const r = spawnSync(convex, ["env", "set", name, "--", value], { stdio: ["ignore", "ignore", "pipe"], encoding: "utf8" });
  if (r.status !== 0) {
    console.error(`Setting ${name} failed. Is \`npx convex dev\` running?`);
    process.exit(1);
  }
  console.log(`✔ ${name}`);
}

const keys = await generateKeyPair("RS256", { extractable: true });
setEnv("JWT_PRIVATE_KEY", (await exportPKCS8(keys.privateKey)).trimEnd().replace(/\n/g, " "));
setEnv("JWKS", JSON.stringify({ keys: [{ use: "sig", ...(await exportJWK(keys.publicKey)) }] }));
setEnv("SITE_URL", process.env.SITE_URL ?? "http://localhost:3000");
setEnv("AUTH_ALLOWED_EMAILS", process.env.AUTH_ALLOWED_EMAILS ?? "demo@example.com");
if (process.env.ANTHROPIC_API_KEY) setEnv("ANTHROPIC_API_KEY", process.env.ANTHROPIC_API_KEY);
else console.log("ANTHROPIC_API_KEY not set: browsing works, but indexing, Ask and Generate need it.");
