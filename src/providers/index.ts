import { anthropicProvider } from "@/providers/anthropic";
import { geminiProvider } from "@/providers/gemini";
import { openaiProvider } from "@/providers/openai";
import type { Config, Provider, ProviderName } from "@/types/types";

export const KEY_VARS: Record<ProviderName, string[]> = {
  anthropic: ["ANTHROPIC_API_KEY"],
  openai: ["OPENAI_API_KEY"],
  gemini: ["GEMINI_API_KEY", "GOOGLE_API_KEY"],
};

export function apiKey(name: ProviderName): string | undefined {
  for (const v of KEY_VARS[name]) {
    const value = process.env[v]?.trim();
    if (value) return value;
  }
  return undefined;
}

export const PROVIDER_ORDER: ProviderName[] = ["anthropic", "openai", "gemini"];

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
