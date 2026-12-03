import { convexTest } from "convex-test";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "./_generated/api";
import schema from "./schema";
import { modules } from "./test.setup";
import { installFakeClaude } from "./lib/claude.fake";
import { documentLanguage } from "./lib/frendsPrompt";
import { evaluationSystemPrompt } from "./evaluate";

// Pass-through spy: the real detector runs unless a test says which language the document is.
vi.mock("./lib/frendsPrompt", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./lib/frendsPrompt")>();
  return { ...actual, documentLanguage: vi.fn(actual.documentLanguage) };
});

let fake: ReturnType<typeof installFakeClaude> | null = null;
afterEach(() => {
  fake?.restore();
  vi.clearAllMocks();
});

const evaluation = {
  overallScore: 82,
  accuracy: { score: 85, feedback: "Tekniset tiedot ovat johdonmukaisia.", issues: [] },
  completeness: { score: 80, feedback: "Lähes kaikki osiot ovat mukana.", missingSections: ["2.3.4"] },
  clarity: { score: 78, feedback: "Selkeä rakenne.", suggestions: ["Lyhennä 2.3.2:n johdanto"] },
  technicalValue: {
    score: 84,
    feedback: "Konkreettisia tietoja.",
    strengths: ["Virheenkäsittely kuvattu"],
    improvements: ["Lisää esimerkkejä"],
  },
  languageQuality: { score: 90, feedback: "Hyvä suomi.", issues: [] },
  summary: "Hyvin jäsennelty dokumentti.",
  recommendations: ["Lisää suorituskykytiedot"],
};

/**
 * The Finnish system prompt as it was before round 11 (T071): the constant the evaluator used,
 * copied byte for byte. The Finnish output must stay identical to it.
 */
const FINNISH_SYSTEM_PROMPT = `You are an expert technical documentation evaluator specializing in Finnish integration process documentation. Your task is to thoroughly evaluate the provided technical documentation for accuracy, completeness, clarity, technical value, and language quality.

## Evaluation Criteria:

### 1. ACCURACY (0-100)
- Technical details are correct and realistic
- BPMN process steps match the described functionality
- Configuration details are plausible
- No contradictory information

### 2. COMPLETENESS (0-100)
- All required sections present (2.1-2.3.4)
- Section 2.3.3 "Muunnokset" is included and properly detailed
- All BPMN elements are addressed
- Environment variables section handling is correct

### 3. CLARITY (0-100)
- Clear, understandable Finnish language
- Logical flow and structure
- Technical terms used appropriately
- Easy to follow for developers

### 4. TECHNICAL VALUE (0-100)
- Provides actionable information
- Includes specific technical details
- Helpful for implementation and maintenance
- Covers error handling and edge cases

### 5. LANGUAGE QUALITY (0-100)
- Proper Finnish grammar and syntax
- Professional technical writing style
- Consistent terminology
- Appropriate formality level

## Evaluation Instructions:

1. **Be Objective**: Base scores on observable quality metrics
2. **Be Specific**: Provide concrete examples in feedback
3. **Be Constructive**: Focus on actionable improvements
4. **Consider Context**: Evaluate appropriateness for the intended audience (technical developers)
5. **Language Focus**: Pay special attention to Finnish language quality and technical terminology
6. **Evaluation Focus**: The user message names a focus. Unless it is "comprehensive", give that area extra attention in the feedback and recommendations. Still score all five criteria.

## Critical Requirements:
- Use scores from 0-100 for each category
- Overall score should be weighted average of all categories
- Provide specific, actionable feedback
- Include concrete examples where issues are identified`;

/** The user message text of one recorded Claude call. */
function userText(call: { params: unknown }): string {
  const messages = (call.params as { messages: Array<{ content: string }> }).messages;
  return messages[0]!.content;
}

const signedIn = () => convexTest(schema, modules).withIdentity({ subject: "user1|session1" });

describe("evaluate", () => {
  it("throws 'Not signed in' and never calls Claude when signed out", async () => {
    fake = installFakeClaude(() => ({ json: evaluation }));
    const t = convexTest(schema, modules);
    await expect(t.action(api.evaluate.evaluate, { document: "# Doc" })).rejects.toThrow("Not signed in");
    expect(fake.calls).toHaveLength(0);
  });

  it("throws on an empty or blank document before calling Claude", async () => {
    fake = installFakeClaude(() => ({ json: evaluation }));
    const t = signedIn();
    for (const document of ["", "   \n\t"]) {
      await expect(t.action(api.evaluate.evaluate, { document })).rejects.toThrow("No document provided");
    }
    expect(fake.calls).toHaveLength(0);
    expect(await t.run((ctx) => ctx.db.query("usage").collect())).toHaveLength(0);
  });

  it("returns the parsed evaluation and records one evaluate usage row", async () => {
    fake = installFakeClaude(() => ({ json: evaluation }));
    const t = signedIn();
    const result = await t.action(api.evaluate.evaluate, { document: "# 2. Frends-prosessi" });
    expect(result).toEqual(evaluation);
    expect(fake.calls).toHaveLength(1);
    const usage = await t.run((ctx) => ctx.db.query("usage").collect());
    expect(usage).toHaveLength(1);
    expect(usage[0]).toMatchObject({ userId: "user1", kind: "evaluate" });
  });

  it("sends a structured-output request with no sampling params and no prefill", async () => {
    fake = installFakeClaude(() => ({ json: evaluation }));
    await signedIn().action(api.evaluate.evaluate, { document: "# Doc" });
    const call = fake.calls[0]!;
    const p = call.params as unknown as Record<string, unknown>;
    expect(call.streamed).toBe(false);
    expect(p.model).toBe("claude-haiku-5-5");
    expect(p.max_tokens).toBe(8000);
    expect(p.output_config).toMatchObject({ effort: "low", format: { type: "json_schema" } });
    expect(p).not.toHaveProperty("temperature");
    expect(p).not.toHaveProperty("top_p");
    expect(p).not.toHaveProperty("top_k");
    const messages = p.messages as Array<{ role: string }>;
    expect(messages.at(-1)?.role).toBe("user");
    expect(String(p.system)).toContain("ACCURACY");
  });

  it("requests a schema that requires every top-level field of the evaluation", async () => {
    fake = installFakeClaude(() => ({ json: evaluation }));
    await signedIn().action(api.evaluate.evaluate, { document: "# Doc" });
    const p = fake.calls[0]!.params as unknown as {
      output_config: { format: { schema: { required: string[]; additionalProperties?: unknown } } };
    };
    const { schema } = p.output_config.format;
    expect([...schema.required].sort()).toEqual(Object.keys(evaluation).sort());
    expect(schema.additionalProperties).toBe(false);
  });

  it.each([
    { name: "non-JSON text", reply: { text: "Arvio: hyvä dokumentti" } },
    { name: "JSON with the wrong shape", reply: { json: { overallScore: 80 } } },
  ])("throws a clear error for $name", async ({ reply }) => {
    fake = installFakeClaude(() => reply);
    await expect(signedIn().action(api.evaluate.evaluate, { document: "# Doc" })).rejects.toThrow(
      "Evaluation failed: invalid response",
    );
  });

  it("puts evaluationFocus in the prompt and falls back to comprehensive when blank or absent", async () => {
    fake = installFakeClaude(() => ({ json: evaluation }));
    const t = signedIn();
    await t.action(api.evaluate.evaluate, { document: "# Doc", evaluationFocus: "technical" });
    await t.action(api.evaluate.evaluate, { document: "# Doc" });
    await t.action(api.evaluate.evaluate, { document: "# Doc", evaluationFocus: "   " });
    expect(userText(fake.calls[0]!)).toContain("## Evaluation Focus: technical");
    expect(userText(fake.calls[1]!)).toContain("## Evaluation Focus: comprehensive");
    expect(userText(fake.calls[2]!)).toContain("## Evaluation Focus: comprehensive");
  });

  it("puts originalInput in the prompt and says so when it is absent", async () => {
    fake = installFakeClaude(() => ({ json: evaluation }));
    const t = signedIn();
    await t.action(api.evaluate.evaluate, { document: "# Doc", originalInput: '{"bpmn":"Start"}' });
    await t.action(api.evaluate.evaluate, { document: "# Doc" });
    expect(userText(fake.calls[0]!)).toContain('{"bpmn":"Start"}');
    expect(userText(fake.calls[1]!)).toContain("No original input provided");
  });

  it("is refused by the budget guard before calling Claude", async () => {
    fake = installFakeClaude(() => ({ json: evaluation }));
    const t = signedIn();
    await t.run((ctx) =>
      ctx.db.insert("spend", { month: new Date().toISOString().slice(0, 7), costUsd: 999, calls: 1 }),
    );
    await expect(t.action(api.evaluate.evaluate, { document: "# Doc" })).rejects.toThrow(/budget/);
    expect(fake.calls).toHaveLength(0);
  });
});

describe("document language", () => {
  it("sends the Finnish prompt for a Finnish document, unchanged from before round 11", async () => {
    fake = installFakeClaude(() => ({ json: evaluation }));
    vi.mocked(documentLanguage).mockReturnValueOnce("fi");
    await signedIn().action(api.evaluate.evaluate, { document: "# 2. Frends-prosessi" });
    expect(documentLanguage).toHaveBeenCalledWith("# 2. Frends-prosessi");
    expect(fake.calls[0]!.params.system).toBe(FINNISH_SYSTEM_PROMPT);
  });

  it("sends the English prompt for an English document", async () => {
    fake = installFakeClaude(() => ({ json: evaluation }));
    vi.mocked(documentLanguage).mockReturnValueOnce("en");
    await signedIn().action(api.evaluate.evaluate, { document: "# 2. Process" });
    expect(fake.calls[0]!.params.system).toBe(evaluationSystemPrompt("en"));
  });

  it("names English, and never Finnish, in the English prompt", () => {
    const prompt = evaluationSystemPrompt("en");
    expect(prompt).toContain("specializing in English integration process documentation");
    expect(prompt).toContain("Clear, understandable English language");
    expect(prompt).toContain("Proper English grammar and syntax");
    expect(prompt).toContain("Pay special attention to English language quality");
    expect(prompt).toContain('Section 2.3.3 "Transformations" is included');
    expect(prompt).not.toContain("Finnish");
    expect(prompt).not.toContain("Muunnokset");
  });

  it("keeps the Finnish prompt byte-equal to the constant it replaced", () => {
    expect(evaluationSystemPrompt("fi")).toBe(FINNISH_SYSTEM_PROMPT);
  });

  it("differs from the Finnish prompt only in the language words", () => {
    const english = evaluationSystemPrompt("en")
      .replaceAll("English", "Finnish")
      .replaceAll("Transformations", "Muunnokset");
    expect(english).toBe(FINNISH_SYSTEM_PROMPT);
  });
});
