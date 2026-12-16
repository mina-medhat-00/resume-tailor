import OpenAI from "openai";
import type {
  Conversation,
  Effort,
  JsonSchema,
  Provider,
} from "@/providers/types";

/** Follow-up turns chain on previous_response_id, so earlier turns aren't re-sent. */
class OpenAIConversation implements Conversation {
  private previousId: string | undefined;

  constructor(
    private readonly client: OpenAI,
    private readonly model: string,
    private readonly effort: Effort,
    private readonly system: string,
  ) {}

  async ask<T>(input: string, name: string, schema: JsonSchema): Promise<T> {
    const response = await this.client.responses.create({
      model: this.model,
      instructions: this.system,
      input,
      previous_response_id: this.previousId ?? null,
      reasoning: { effort: this.effort },
      text: { format: { type: "json_schema", name, schema, strict: true } },
      max_output_tokens: 64000,
    });

    if (response.status === "incomplete") {
      throw new Error(
        `The model's reply was cut off (${response.incomplete_details?.reason ?? "unknown reason"}).`,
      );
    }
    for (const item of response.output) {
      if (item.type !== "message") continue;
      for (const part of item.content) {
        if (part.type === "refusal")
          throw new Error(`The model declined the request: ${part.refusal}`);
      }
    }
    this.previousId = response.id;
    return JSON.parse(response.output_text) as T;
  }
}

export function openaiProvider(
  key: string,
  model: string,
  effort: Effort,
): Provider {
  const client = new OpenAI({ apiKey: key });
  return {
    name: "openai",
    model,
    conversation: (system) =>
      new OpenAIConversation(client, model, effort, system),
    isUnavailable: (e) =>
      e instanceof OpenAI.AuthenticationError ||
      e instanceof OpenAI.PermissionDeniedError ||
      (e instanceof OpenAI.RateLimitError && e.code === "insufficient_quota"),
  };
}
