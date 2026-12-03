# SPEC — answers in the question's language (round 22, T145)

## Frame

- **User & job:** anyone who asks the archive a question in English. That includes the customer-side stakeholders in PRODUCT.md and, now, reviewers trying the demo. They need the answer in the language they asked in.
- **Problem (evidence, round 21 live runs on the demo archive):**
  - English questions over the Finnish documents got answers that switch to Finnish mid-sentence. The cited blocks copy the source sentence.
  - One English question got a wholly Finnish answer.
  - The system prompt already says "Answer in the same language as the question (often Finnish)".
- **Outcome:** answers are written in the question's language, with no loss in answer quality.
- **Success signal:**
  - A new eval measure, the share of answer sentences in the question's language, rises for English questions on the demo suite.
  - The eval's mean score stays within the noise band.
- **Non-goals:**
  - Translating documents.
  - Changing retrieval.
  - A UI language override.

## Decisions

- **Measured on a local Convex deployment seeded with `demo/`.** Dev is over the Free I/O limit this month, and the private suite stays private.
- **Candidates:**
  - **B** (JEV pick, confidence 0.41): detect the question's language in code and add an explicit "write the whole answer in English/Finnish" block after the question.
  - **A:** the same instruction in the system prompt.
  - **C:** both.
  - **Rejected:**
    - a second translation call (cost and latency);
    - turning citations off for cross-language questions (loses exact citations);
    - dropping echoed blocks (tried in round 21: it broke half-sentences).

## Scenarios

- **L1:** Given an English question over Finnish documents, when Ask answers, then at least 90% of the answer's sentences are English, measured by the eval language measure on the demo suite.
- **L2:** Given a Finnish question, when Ask answers, then the answer stays Finnish (no regression).
- **L3:** Given the eval, when a run finishes, then its summary reports the language share overall and for each language.
- **L4:** Given the demo suite, when the fix ships, then the mean eval score is within 0.03 of the baseline mean.
