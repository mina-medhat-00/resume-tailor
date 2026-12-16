import Anthropic from "@anthropic-ai/sdk";
import type { BetaMessageParam } from "@anthropic-ai/sdk/resources/beta/messages/messages";
import type {
  Conversation,
  Effort,
  JsonSchema,
  Provider,
} from "@/providers/types";

class AnthropicConversation implements Conversation {
  private readonly messages: BetaMessageParam[] = [];

  constructor(
    private readonly client: Anthropic,
    private readonly model: string,
    private readonly effort: Effort,
    private readonly system: string,
  ) {}

  async ask<T>(input: string, _name: string, schema: JsonSchema): Promise<T> {
    this.messages.push({ role: "user", content: input });
    const stream = this.client.beta.messages.stream({
      model: this.model,
      max_tokens: 64000,
      thinking: { type: "adaptive" },
      output_config: {
        effort: this.effort,
        format: { type: "json_schema", schema },
      },
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      cache_control: { type: "ephemeral" },
      system: this.system,
      messages: this.messages,
    });
    const message = await stream.finalMessage();

    if (message.stop_reason === "refusal") {
      throw new Error(
        `Claude declined the request (${message.stop_details?.category ?? "no category"}).`,
      );
    }
    if (message.stop_reason === "max_tokens") {
      throw new Error("Claude's reply was cut off (max_tokens).");
    }
    this.messages.push({ role: "assistant", content: message.content });
    const text = message.content
      .flatMap((b) => (b.type === "text" ? [b.text] : []))
      .join("");
    return JSON.parse(text) as T;
  }
}

export function anthropicProvider(
  key: string,
  model: string,
  effort: Effort,
): Provider {
  const client = new Anthropic({ apiKey: key });
  return {
    name: "anthropic",
    model,
    conversation: (system) =>
      new AnthropicConversation(client, model, effort, system),
    isUnavailable: (e) =>
      e instanceof Anthropic.AuthenticationError ||
      e instanceof Anthropic.PermissionDeniedError ||
      (e instanceof Anthropic.BadRequestError &&
        /credit balance/i.test(e.message)),
  };
}
