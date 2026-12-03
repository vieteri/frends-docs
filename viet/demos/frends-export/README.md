# Demo — Frends-compatible draft exports (round 13)

What the user can now do:
1. Download a draft whose file declares its task packages, subprocesses and environment variables, built for the Frends environment of the processes behind the API.
2. See on each draft whether its file matches the structure of a genuine Frends export, and which problems remain.
3. Fix older drafts by re-importing their Frends export (Replace) and generating again.

Proof (screenshots kept outside the repo because they show customer routes):
- Prod drafts before/after: the old exporter's files fail validation (6 null build fields + trigger mismatch each; the task/subprocess draft also has undeclared dependencies and blanked settings). The same plans rebuilt with this round's code validate with 0 errors.
- Dev live run: the real bundle was re-imported with Replace (4 saved). Old drafts show "Not ready: 9/4 problems". New drafts show 1 problem (an HTTP task whose archived source has no package list), with a step note explaining the fix.
- Tests: 1014 passing; the opt-in run on the two genuine exports gives 0 errors and 0 warnings.
