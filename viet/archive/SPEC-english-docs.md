# SPEC — English documentation (round 11, `feat/english-docs`)

## Frame
- **User & job:** a developer documenting Frends processes for readers who don't read Finnish, such as an international team or the customer's English-speaking staff.
- **Problem:** every generated document is Finnish. The template, the section names, the promotions table and the generated environment-variable table are all fixed in Finnish. The user asked for this directly: "make it so I can generate documentation in English" (2026-12-02).
- **Outcome:** the user picks the document language (Suomi or English) on Generate and in Import processes. The English document has the same structure (sections 1–2.4) with English headings and tables. Evaluate scores a document in its own language.
- **Success signal:** English documents saved to the archive, and Evaluate gives them scores comparable to the Finnish ones.
- **Non-goals:**
  - translating existing archive documents;
  - more languages;
  - choosing the language per section.

## Answers (lead's calls; JEV route_task: A, 0.99)
1. **`DocLanguage = "fi" | "en"`, default `"fi"`.**
   - Stored on `generations.language` and `importJobs.language`, both optional (missing = `"fi"`).
   - Passed through `generate.start({ processJson, language? })`, `startGeneration` and `processImport.start({ ..., language? })`.
2. **`lib/frendsPrompt.ts`:**
   - `buildGenerationPrompt(input, examples, language = "fi")` and `postProcessDocument(text, input, language = "fi")`.
   - The Finnish output stays byte-identical: the golden tests are unchanged.
   - English has a parallel system prompt with the same rules and English headings:
     - 1 Functional description
     - 2 Technical use case
     - 2.1 Environments
     - 2.2 Triggering, 2.2.1 Parameters, 2.2.2 Promoted variables
     - 2.3 Description of operation, 2.3.1 Steps, 2.3.2 Exceptions, 2.3.3 Transformations, 2.3.4 Messages
     - 2.4 Environment variables
   - Also English: the promotions table and its texts, the environment table (Group / Variable / TEST / PROD, "No environment variables."), and the examples heading. The prompt notes that the archive examples may be in Finnish and serve as structure only.
   - `stripEnvironmentSections` removes both languages' sections.
3. **Evaluate:** `documentLanguage(markdown)` detects the language from the headings. Finnish markers include "Kuvaus toiminnasta" and "Ympäristömuuttujat". English markers include "Description of operation" and "Environment variables". When neither is found, it is Finnish. The evaluator's system prompt and criteria then name that language. The output schema is unchanged.
4. **UI:**
   - A "Document language" switch (Suomi / English) on Generate, next to the process input, and in the Import processes panel before starting.
   - Remembered per browser (localStorage, wrapped in try/catch), with Finnish as the default.
   - Generating from a draft also uses the switch.

## Scenarios
- **S1:**
  - **Given** a process export,
  - **when** the user picks English and generates,
  - **then** the document has all sections with English headings, English tables and an English 2.4 table listing the process's environment variables.
- **S2:** with Finnish (or no choice), the output and prompts are unchanged; the golden tests pass.
- **S3:** in bulk import with English, every saved document is English.
- **S4:** Evaluate scores an English document as English (no "not Finnish" penalties), and a Finnish one as before.
- **S5:** the choice is remembered on the next visit, and the default is Finnish.

## Rollback
Revert the squash commit. The fields are optional.
