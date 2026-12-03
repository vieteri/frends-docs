# SPEC — portfolio polish (round 21)

## Frame

- **User & job:** the author, showing the app as a portfolio piece. A reviewer (for example a hiring engineer) should understand within two minutes what the app does, why it is built the way it is, and that it is engineered with care.
- **Problem (evidence, 2026-12-03 audit):**
  - The repo is private.
  - The README is a setup note with no screenshots or architecture.
  - The root holds stale files: a SwaggerEditor plan loaded as `CLAUDE.md`, `API_VIEWER_DOCS.md`, `PWA_SETUP.md`, two old prompt drafts and default Next SVGs.
  - The package is named `mcptest`, and there is no CI.
  - Real customer integration ids (INT numbers, process names, an env group name) sit in source comments, tests, the CHANGELOG and `viet/`. Older commits carry them too.
  - Prod and dev hold customer documents, and spaces don't isolate users, so no reviewer login is possible.
- **Outcome:** a repo whose current tree is safe to show, with:
  - a README a reviewer can skim (pitch, screenshots of fictional data, architecture, engineering decisions, tests);
  - green CI;
  - a fictional demo dataset anyone can load into a local Convex deployment.
- **Success signal:**
  - The CI badge is green.
  - The README shows screenshots made only from fictional data.
  - Grepping the tree for the private identifier list finds nothing.
- **Non-goals:**
  - A hosted demo login (it would need a second Convex project; the account is over the Free limits).
  - Rewriting history.
  - Making the repo public. That is outward and irreversible, so the user decides.
  - New product features.

## Decisions (judgement calls, 2026-12-03)

- JEV route_task picked option A: polish in place, then the user publishes a clean single-commit copy when they say so. Rejected:
  - B: a hosted demo on a second Convex project (cost and I/O, more surface);
  - C: filter-repo history and flip this repo public (destructive);
  - D: README only (no proof).
- Screenshots come from a **local** Convex deployment seeded with `demo/`. Dev holds copies of 22 prod documents.
- Vendor product names (Anaplan, Dynamics 365, SAP) are generic and stay in prompts. Customer ids and process names, and the customer's env group name, are replaced with invented ones.
- `viet/` stays. It shows the spec → plan → review process. Authorship presentation is the user's call.
- No LICENSE is added. Who owns the code (the author or an employer) is the user's call; without a license it is all rights reserved.

## Scenarios

- **S1:** Given the tree on `main`, when it is grepped for the private identifier list, then nothing matches. Tests stay green.
- **S2:** Given a push to `main` or a PR, when GitHub Actions runs, then typecheck, lint, tests and build all pass, with no secrets.
- **S3:** Given a fresh local Convex deployment, when `bun run demo:seed` runs, then about 8 fictional documents with process exports are imported and indexed. Documents, Ask (with citations) and Connections then show fictional content.
- **S4:** Given the README, a reviewer sees in order:
  1. a one-paragraph pitch;
  2. screenshots;
  3. an architecture diagram;
  4. key engineering decisions;
  5. test and check commands with counts;
  6. local setup including demo data.

  Every link and image in it resolves.
- **S5:** Given the repo root, only current files remain. `CLAUDE.md`/`AGENTS.md` describe this repo, and the package name is `frends-docs`.
- **S6:** Given the live site signed out, the landing page loads and sign-up refuses an email outside the allowlist.
