import { ApiError, type Chat, FinishReason, GoogleGenAI } from "@google/genai";
import type { Conversation, JsonSchema, Provider } from "@/providers/types";

/** The SDK's chat session keeps the history; each turn asks for JSON matching the schema. */
class GeminiConversation implements Conversation {
  private readonly chat: Chat;

  constructor(ai: GoogleGenAI, model: string, system: string) {
    this.chat = ai.chats.create({
      model,
      config: { systemInstruction: system },
    });
  }

  async ask<T>(input: string, _name: string, schema: JsonSchema): Promise<T> {
    const response = await this.chat.sendMessage({
      message: input,
      config: {
        responseMimeType: "application/json",
        responseJsonSchema: schema,
      },
    });
    const finish = response.candidates?.[0]?.finishReason;
    if (finish === FinishReason.MAX_TOKENS)
      throw new Error("Gemini's reply was cut off (max tokens).");
    if (finish && finish !== FinishReason.STOP)
      throw new Error(`Gemini stopped early (${finish}).`);
    if (!response.text) throw new Error("Gemini returned an empty reply.");
    return JSON.parse(response.text) as T;
  }
}

export function geminiProvider(key: string, model: string): Provider {
  const ai = new GoogleGenAI({ apiKey: key });
  return {
    name: "gemini",
    model,
    conversation: (system) => new GeminiConversation(ai, model, system),
    isUnavailable: (e) =>
      e instanceof ApiError &&
      (e.status === 401 ||
        e.status === 403 ||
        (e.status === 400 && /api key/i.test(e.message)) ||
        (e.status === 429 && /quota/i.test(e.message))),
  };
}
