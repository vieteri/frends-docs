# Drafts without an endpoint (round 18)

What the user can now do:
1. Draft a Frends process that starts manually (with named parameters) or on a schedule, from a description.
2. Copy any archived process as a new process; it keeps its own trigger.
3. See, check, download, document and delete those drafts on the APIs page.

Live on dev (2026-12-03):
- **Schedule draft:** "every day at 02:00" gave a ScheduleTrigger copied from the archive (its time zone and season kept), with startTime 02:00 and recurring false. The steps reuse an archived subprocess, and the export check reports 0 errors.
- **Manual draft:** two parameters gave a ManualTrigger and two `manualTrigger` entries, with 0 errors once the environment fallback was in.
- **Copy of an archived process** (3 bases tried): it kept the base's ManualTrigger and recorded 1 edit. The export check reports 9 errors that come from the base: loop and global-error-handler element types the exporter can't map yet (T121), plus missing package lists in that old import. Two more copies (bases without and with a loop) showed the same pattern: the copy works, and its check reports whatever the base lacks. These dev bases were imported before round 13, with no execution version or package list; the "Update the file only" import fixes that. Their Frends version also differs from the space's common one, so the copy doesn't fill it from there.
- **UI:** delete works; the section hides when empty; checked at 390px in Finnish.

Screenshot: `newprocess-fi-390.png`. The draft screenshots stay out of the repo, because they show real integration names.
