# Client spaces (round 17)

What the user can now do:
1. Keep each client's documents, APIs, drafts, chats and connections in its own space, and switch spaces from the header.
2. Move documents or an API to another space; same-named documents are reported, never overwritten.
3. Follow a document or chat link into another space with "Open in <space>".

Live checks on dev (2026-12-03), in order:
- **"none" state** (before the backfill): Documents (23), Connections and APIs were unchanged, with no switcher. Eval v1 pipelinePlus scored 0.94, against a range of 0.924–0.94.
- **Backfill on dev:** the state became ready with 0 untagged rows in all 13 tables; Documents still showed 23 (S1). The eval in the ready state (Default) scored 0.94, the same as before the backfill (S8).
- **Spaces:**
  - created "Test client" (it switched to it, with an empty archive);
  - moved 2 documents there. Default showed 21, and search in each space found only its own chunks (S4);
  - a same-named stub blocked the move back, with the reason shown;
  - deleting the non-empty space was refused, then succeeded once it was empty (S7).
- **Links:**
  - a Default document's link opened from Test client offered "Open in Default", which switched and opened it (S6);
  - a Default chat's link opened from another space did the same, with that space's sidebar empty;
  - a follow-up asked there got a cited answer.
- **APIs and runs:** moved the API spec through the APIs page; its 6 drafts and search chunks went with it and came back (S5). A generation started in Default kept running while another space was current; it finished in Default with Default examples, and the other space's history stayed empty (S3).
- **Display:** at 390px the mobile menu has the space select; Finnish and light mode checked.

Screenshots: `spaces-page.png` (desktop, dark), `spaces-fi-light-390.png`, `mobile-menu.png`. The archive and Connections screenshots stay out of the repo, because they show real integration names.
