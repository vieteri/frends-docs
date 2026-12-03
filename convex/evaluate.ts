/**
 * T009 — Scores a doc with Claude (kind "evaluate"), structured output.
 * Port of the former /api/evaluate-document route: same criteria, same
 * `Evaluation` shape, same 0-100 scores. The budget guard lives in callClaude.
 */
import { z } from "zod";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { ConvexError, v } from "convex/values";
import { action } from "./_generated/server";
import { callClaude, messageText } from "./lib/claude";
import { argOf, requireSpaceInAction } from "./lib/space";
import { documentLanguage, type DocLanguage } from "./lib/frendsPrompt";

const EvaluationSchema = z.object({
  overallScore: z.number(),
  accuracy: z.object({
    score: z.number(),
    feedback: z.string(),
    issues: z.array(z.string()),
  }),
  completeness: z.object({
    score: z.number(),
    feedback: z.string(),
    missingSections: z.array(z.string()),
  }),
  clarity: z.object({
    score: z.number(),
    feedback: z.string(),
    suggestions: z.array(z.string()),
  }),
  technicalValue: z.object({
    score: z.number(),
    feedback: z.string(),
    strengths: z.array(z.string()),
    improvements: z.array(z.string()),
  }),
  languageQuality: z.object({
    score: z.number(),
    feedback: z.string(),
    issues: z.array(z.string()),
  }),
  summary: z.string(),
  recommendations: z.array(z.string()),
});

/** The evaluation returned to the client. Scores are 0-100. */
export type Evaluation = z.infer<typeof EvaluationSchema>;

/** The language names the evaluator uses (round 11, T071). */
const LANGUAGE_NAME: Record<DocLanguage, string> = { fi: "Finnish", en: "English" };
/** Section 2.3.3's heading in each language's document (viet/archive/SPEC-english-docs.md). */
const TRANSFORMATIONS_HEADING: Record<DocLanguage, string> = { fi: "Muunnokset", en: "Transformations" };

/** The scoring criteria for a document in `language`. The Finnish text is the pre-round-11 constant, unchanged. */
function criteria(language: DocLanguage): string {
  return `### 1. ACCURACY (0-100)
- Technical details are correct and realistic
- BPMN process steps match the described functionality
- Configuration details are plausible
- No contradictory information

### 2. COMPLETENESS (0-100)
- All required sections present (2.1-2.3.4)
- Section 2.3.3 "${TRANSFORMATIONS_HEADING[language]}" is included and properly detailed
- All BPMN elements are addressed
- Environment variables section handling is correct

### 3. CLARITY (0-100)
- Clear, understandable ${LANGUAGE_NAME[language]} language
- Logical flow and structure
- Technical terms used appropriately
- Easy to follow for developers

### 4. TECHNICAL VALUE (0-100)
- Provides actionable information
- Includes specific technical details
- Helpful for implementation and maintenance
- Covers error handling and edge cases

### 5. LANGUAGE QUALITY (0-100)
- Proper ${LANGUAGE_NAME[language]} grammar and syntax
- Professional technical writing style
- Consistent terminology
- Appropriate formality level`;
}

/** The evaluator's system prompt for a document in `language` (round 11, T071). */
export function evaluationSystemPrompt(language: DocLanguage): string {
  return `You are an expert technical documentation evaluator specializing in ${LANGUAGE_NAME[language]} integration process documentation. Your task is to thoroughly evaluate the provided technical documentation for accuracy, completeness, clarity, technical value, and language quality.

## Evaluation Criteria:

${criteria(language)}

## Evaluation Instructions:

1. **Be Objective**: Base scores on observable quality metrics
2. **Be Specific**: Provide concrete examples in feedback
3. **Be Constructive**: Focus on actionable improvements
4. **Consider Context**: Evaluate appropriateness for the intended audience (technical developers)
5. **Language Focus**: Pay special attention to ${LANGUAGE_NAME[language]} language quality and technical terminology
6. **Evaluation Focus**: The user message names a focus. Unless it is "comprehensive", give that area extra attention in the feedback and recommendations. Still score all five criteria.

## Critical Requirements:
- Use scores from 0-100 for each category
- Overall score should be weighted average of all categories
- Provide specific, actionable feedback
- Include concrete examples where issues are identified`;
}

function userPrompt(document: string, originalInput: string | undefined, focus: string): string {
  const context = originalInput?.trim() ? originalInput : "No original input provided";
  return `## Document to Evaluate:
\`\`\`markdown
${document}
\`\`\`

## Original Input Context:
\`\`\`json
${context}
\`\`\`

## Evaluation Focus: ${focus}

Begin evaluation now.`;
}

export const evaluate = action({
  args: {
    document: v.string(),
    originalInput: v.optional(v.string()),
    evaluationFocus: v.optional(v.string()),
  },
  handler: async (ctx, { document, originalInput, evaluationFocus }): Promise<Evaluation> => {
    // The document comes from the page the user is on, which only shows rows of their current space.
    // Nothing is stored here, so that space is the one the call works in.
    const { userId, spaceId } = await requireSpaceInAction(ctx);
    if (!document.trim()) throw new ConvexError("No document provided for evaluation");

    const focus = evaluationFocus?.trim() || "comprehensive";
    const language = documentLanguage(document);
    const message = await callClaude(ctx, {
      userId,
      kind: "evaluate",
      spaceId: argOf(spaceId),
      params: {
        max_tokens: 8000,
        output_config: { effort: "low", format: zodOutputFormat(EvaluationSchema) },
        system: evaluationSystemPrompt(language),
        messages: [{ role: "user", content: userPrompt(document, originalInput, focus) }],
      },
    });

    const parsed = EvaluationSchema.safeParse(safeJson(messageText(message)));
    if (!parsed.success) throw new ConvexError("Evaluation failed: invalid response");
    return parsed.data;
  },
});

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}
