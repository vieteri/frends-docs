# RAG on Convex + Claude — 2026-12-01

What the user can now do:
1. Paste a Frends process export on **Generate** and watch Claude Haiku 5.5 write the Finnish doc live, using similar archived docs as examples (≈ $0.004 per doc).
2. Ask questions on **Ask** in Finnish or English and get answers with cited sources from the docs and their own OpenAPI specs — inflected words match because Claude normalizes keywords.
3. See month-to-date Claude spend on **Usage**; the server stops Claude calls at the monthly cap (default $180), so the API credit can't be overspent.

Live run on merged main (local Convex deployment, real Claude): sign-up allowlist + rejection, signed-out gate, generate → evaluate → save → indexed, second generation grounded on the first doc ("Based on example docs"), raw view, edit prefill, delete; Ask with 4 cited sources; OpenAPI import → edit-save → re-index → delete; budget cap refusal. Screenshots in this folder.
