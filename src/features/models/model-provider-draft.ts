import { protocols, type ModelService, type Protocol } from "./api/model-services";

export const providerPresets = {
  openai: { name: "OpenAI", protocol: "openai_compatible", base: protocols.openai_compatible[1] },
  deepseek: { name: "DeepSeek", protocol: "openai_compatible", base: "https://api.deepseek.com" },
  anthropic: { name: "Anthropic", protocol: "anthropic_messages", base: protocols.anthropic_messages[1] },
  gemini: { name: "Google Gemini", protocol: "gemini_api", base: protocols.gemini_api[1] },
} as const satisfies Record<string, { name: string; protocol: Protocol; base: string }>;

export type ProviderPreset = keyof typeof providerPresets;

export type ProviderDraft = {
  requestId: string;
  service: ModelService | null;
  preset: ProviderPreset | null;
  name: string;
  protocol: Protocol;
  base: string;
  key: string;
  clearKey: boolean;
  models: ReadonlySet<string>;
  planId: string | null;
};

export function draftFor(service: ModelService | null): ProviderDraft {
  const defaults = providerPresets.openai;
  return {
    requestId: crypto.randomUUID(),
    service,
    preset: service ? null : "openai",
    name: service?.name ?? defaults.name,
    protocol: service?.protocol ?? defaults.protocol,
    base: service?.base_url ?? defaults.base,
    key: "",
    clearKey: false,
    models: new Set(service?.models),
    planId: null,
  };
}

export function connectionChanged(draft: ProviderDraft) {
  const { service, name, protocol, base, key, clearKey } = draft;
  return !service || name.trim() !== service.name || protocol !== service.protocol ||
    base.trim() !== service.base_url || key.trim() !== "" || clearKey;
}
