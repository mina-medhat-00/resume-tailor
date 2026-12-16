export type ProviderName = "anthropic" | "openai" | "gemini";

/** How hard the model reasons. Mapped onto each provider's own setting. */
export type Effort = "low" | "medium" | "high";

/** A JSON schema for a structured reply: an object, every property required, no extras. */
export type JsonSchema = Record<string, unknown>;

/** A multi-turn conversation that returns structured (JSON) replies. */
export interface Conversation {
  ask<T>(input: string, name: string, schema: JsonSchema): Promise<T>;
}

export interface Provider {
  name: ProviderName;
  model: string;
  /** Starts a new conversation with the given system prompt. */
  conversation(system: string): Conversation;
  /**
   * True when an error means this provider can't be used at all (bad key, no
   * credits or quota), so the next available provider should be tried.
   */
  isUnavailable(error: unknown): boolean;
}

/** Environment variables holding each provider's key, in the order checked. */
export const KEY_VARS: Record<ProviderName, string[]> = {
  anthropic: ["ANTHROPIC_API_KEY"],
  openai: ["OPENAI_API_KEY"],
  gemini: ["GEMINI_API_KEY", "GOOGLE_API_KEY"],
};

/** The provider's API key from the environment, if set and non-empty. */
export function apiKey(name: ProviderName): string | undefined {
  for (const v of KEY_VARS[name]) {
    const value = process.env[v]?.trim();
    if (value) return value;
  }
  return undefined;
}
