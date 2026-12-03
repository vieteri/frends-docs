# SPEC — Ask as a chat + calmer pages (round 16, L)

## Frame
- **User & job:** integration developers and customer stakeholders look things up in the archive (Ask), and developers generate, check and save documents.
- **Problem (evidence, 2026-12-03):**
  - The user said: "Make the ask stuff more like ai chat. It works quite funny. Also ux decisions on all pages dont please me."
  - In the follow-up question they picked "Too much at once" and "Too many boxes". They did not pick the diagram decoration.
  - Screenshots of every page (dev, 1440 px) show the problems:
    - **Ask:** one question becomes a 5-step stepper, 15 keyword chips, an answer box and a 9-item source list, and there is no follow-up.
    - **Usage:** the full AI call log fills about 5,000 px.
    - **Evaluate:** shows a code snippet.
    - **Generate:** asks for a quality rank up front.
    - **Documents and Connections:** long boxed lists repeat "Indexed" and "suggested: Process settings" on every row.
- **Outcome:**
  - Ask works like ChatGPT/Claude: conversations, follow-ups that remember earlier turns, streamed answers and compact sources.
  - Ask is the start page.
  - Every page shows its main task first, with secondary detail one click away, and lists sit on the page without frames.
- **Success signal:**
  - The user stops calling Ask "funny".
  - Follow-ups get used, measured as the share of chats with 2 or more turns (internal query `ask.chatStats`).
  - No page has a framed list or box-in-box.
- **Non-goals:**
  - a new visual identity (the BPMN world stays);
  - a stop button for running answers;
  - renaming conversations;
  - streaming retrieval changes;
  - client spaces (parked branch).

## Answers (lead's calls; JEV route_task 0.72 for the strategy)
1. **Data model:**
   - A new `chats` table `{userId, title, createdAt, updatedAt}`.
   - `questions.chatId` is optional, and a turn is one `questions` row.
   - Legacy questions without `chatId` appear as one-turn conversations. Asking a follow-up on one creates a chat and attaches it. There is no prod migration.
2. **Follow-up memory:**
   - Retrieval (keywords, named documents, graph entities) reads the current question plus the last 2 user questions.
   - The answer call gets the last 6 finished turns as prior messages, with their `[n]` markers stripped and each turn capped at 1,500 characters.
   - The eval harness passes no history, so its scores don't move.
3. **No flag:** the user asked for this change directly. Rollback: revert the squash commit; the data is additive.
4. **Start page:** signed-in users land on `/ask`. Nav order: Ask, Documents, APIs, Connections, Generate, Evaluate, Usage.
5. **Calmer pages rule:**
   - A `TaskBox` frames only the input or document being worked on.
   - Lists, sources, logs and explanations sit on the canvas (`Section`, `rowListClass`).
   - Secondary detail sits in a `Disclosure`.

## Scenarios
- **S1:** given a signed-in user, when they open the app, then they land on Ask. With no conversation selected, it shows a composer and 3–4 example questions.
- **S2:** given a chat that asked "Miten INT140.01 käynnistyy?", when the user asks "Mitä ympäristömuuttujia se käyttää?", then retrieval and the answer use the earlier turn, and the answer is about INT140.01.
- **S3:** given a running answer, then one quiet status line shows the progress (searching, then n sources, then writing). The text streams, and the view follows the stream unless the user has scrolled up.
- **S4:** given a finished answer, then citation markers are small numbered links. A collapsed "n sources" row expands to the list, and clicking a marker opens that source.
- **S5:** given several conversations, then the sidebar lists them newest first. The user can start a new chat, switch chats and delete one. `/ask?c=<id>` opens a chat. A legacy question opens as a one-turn chat and takes follow-ups. On a phone the list moves behind a toggle.
- **S6:** given `answerQuestion` without history, then its requests are byte-identical to before (tests).
- **S7:** on every page, no framed lists or nested boxes, and secondary content is behind a Disclosure:
  - the Usage call log;
  - the Evaluate scoring help (its code snippet removed);
  - the Generate quality rank (under "More options");
  - compact Documents rows;
  - Connections without generic suggestions;
  - the APIs spec details.
- **S8:** light and dark, 390 px width, and keyboard focus all work on every changed page.
