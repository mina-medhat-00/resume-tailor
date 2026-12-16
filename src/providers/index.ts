import type { Config } from "@/app/config";
import { anthropicProvider } from "@/providers/anthropic";
import { geminiProvider } from "@/providers/gemini";
import { openaiProvider } from "@/providers/openai";
import {
  KEY_VARS,
  type Provider,
  type ProviderName,
  apiKey,
} from "@/providers/types";

export type {
  Conversation,
  Effort,
  JsonSchema,
  Provider,
  ProviderName,
} from "@/providers/types";

/** Order tried when provider is "auto". */
export const PROVIDER_ORDER: ProviderName[] = ["anthropic", "openai", "gemini"];

/**
 * The providers to use, in order: the one named in the config, or with "auto"
 * every provider whose API key is set, in PROVIDER_ORDER.
 */
export function availableProviders(cfg: Config): Provider[] {
  const names = cfg.provider === "auto" ? PROVIDER_ORDER : [cfg.provider];
  const providers: Provider[] = [];
  for (const name of names) {
    const key = apiKey(name);
    if (!key) continue;
    const model = cfg.models[name];
    providers.push(
      name === "anthropic"
        ? anthropicProvider(key, model, cfg.effort)
        : name === "openai"
          ? openaiProvider(key, model, cfg.effort)
          : geminiProvider(key, model),
    );
  }
  if (providers.length === 0) {
    const vars = names.flatMap((n) => KEY_VARS[n]).join(", ");
    throw new Error(`No API key found. Set one of ${vars} in .env.`);
  }
  return providers;
}
