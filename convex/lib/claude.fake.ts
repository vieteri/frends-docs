/**
 * Test-only fake Claude client (Convex skips files with more than one dot).
 *
 *   const fake = installFakeClaude((params) => ({ text: "hello" }));
 *   ... run functions ...
 *   expect(fake.calls).toHaveLength(1);
 *   fake.restore();
 */
import type Anthropic from "@anthropic-ai/sdk";
import { setClaudeClientForTests, type ClaudeClient } from "./claude";

export type FakeReply = {
  /** Plain text reply (one text block). Ignored when `content` is given. */
  text?: string;
  /** Shortcut: JSON.stringify(json) as the text (structured outputs). */
  json?: unknown;
  /** Full content blocks, e.g. text blocks with citations. */
  content?: Anthropic.ContentBlock[];
  stopReason?: Anthropic.StopReason;
  usage?: { input_tokens?: number; output_tokens?: number };
};

export type FakeCall = { params: Anthropic.MessageCreateParams; streamed: boolean };

export function installFakeClaude(
  reply: (params: Anthropic.MessageCreateParams, callIndex: number) => FakeReply,
): { calls: FakeCall[]; restore(): void } {
  const calls: FakeCall[] = [];
  const build = (params: Anthropic.MessageCreateParams): Anthropic.Message => {
    const r = reply(params, calls.length - 1);
    const text = r.json !== undefined ? JSON.stringify(r.json) : (r.text ?? "");
    const content =
      r.content ?? ([{ type: "text", text, citations: null }] as unknown as Anthropic.ContentBlock[]);
    return {
      id: `msg_fake_${calls.length}`,
      type: "message",
      role: "assistant",
      model: params.model,
      content,
      stop_reason: r.stopReason ?? "end_turn",
      stop_sequence: null,
      usage: {
        input_tokens: r.usage?.input_tokens ?? 1000,
        output_tokens: r.usage?.output_tokens ?? 200,
        cache_creation_input_tokens: 0,
        cache_read_input_tokens: 0,
      },
    } as unknown as Anthropic.Message;
  };
  const client: ClaudeClient = {
    messages: {
      async create(params) {
        const p = params as unknown as Anthropic.MessageCreateParams;
        calls.push({ params: p, streamed: false });
        return build(p);
      },
      stream(params) {
        const p = params as unknown as Anthropic.MessageCreateParams;
        calls.push({ params: p, streamed: true });
        const message = build(p);
        const listeners: Array<(d: string) => void> = [];
        return {
          on(_event: "text", listener: (d: string) => void) {
            listeners.push(listener);
            return this;
          },
          async finalMessage() {
            for (const block of message.content) {
              if (block.type !== "text") continue;
              // Emit in a few deltas to exercise buffering.
              const parts = block.text.match(/[\s\S]{1,20}/g) ?? [];
              for (const p of parts) for (const l of listeners) l(p);
            }
            return message;
          },
        };
      },
    },
  };
  setClaudeClientForTests(client);
  return { calls, restore: () => setClaudeClientForTests(null) };
}
