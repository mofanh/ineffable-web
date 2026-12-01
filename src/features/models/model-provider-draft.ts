import { protocols, type ModelCandidate, type ModelService, type Protocol, type ProviderConnection } from "./api/model-services";

export const providerPresets = {
  openai: { name: "OpenAI", protocol: "openai_compatible", base: protocols.openai_compatible[1] },
  deepseek: { name: "DeepSeek", protocol: "openai_compatible", base: "https://api.deepseek.com" },
  anthropic: { name: "Anthropic", protocol: "anthropic_messages", base: protocols.anthropic_messages[1] },
  gemini: { name: "Google Gemini", protocol: "gemini_api", base: protocols.gemini_api[1] },
} as const satisfies Record<string, { name: string; protocol: Protocol; base: string }>;

export type ProviderPreset = keyof typeof providerPresets;

export type ProviderModelSelection = {
  candidates: readonly ModelCandidate[];
  models: ReadonlySet<string>;
  planId: string | null;
};

export type ProviderDraft = ProviderModelSelection & {
  selectionConfirmed: boolean;
  requestId: string;
  service: ModelService | null;
  preset: ProviderPreset | null;
  name: string;
  protocol: Protocol;
  base: string;
  key: string;
  clearKey: boolean;
};

export function providerSelection(service: ModelService | null): ProviderModelSelection {
  const candidates = new Map<string, ModelCandidate>(service?.models.map(id => [id, { id }]));
  for (const candidate of service?.candidates ?? []) candidates.set(candidate.id, candidate);
  return { candidates: [...candidates.values()], models: new Set(service?.models), planId: null };
}

export function draftFor(service: ModelService | null): ProviderDraft {
  const defaults = providerPresets.openai;
  return {
    selectionConfirmed: false,
    requestId: crypto.randomUUID(),
    service,
    preset: service ? null : "openai",
    name: service?.name ?? defaults.name,
    protocol: service?.protocol ?? defaults.protocol,
    base: service?.base_url ?? defaults.base,
    key: "",
    clearKey: false,
    ...providerSelection(service),
  };
}

export function providerConnection(draft: ProviderDraft): ProviderConnection {
  return {
    protocol: draft.protocol,
    base_url: draft.base.trim(),
    api_key: draft.clearKey ? "" : draft.key.trim() || undefined,
  };
}

export function connectionChanged(draft: ProviderDraft) {
  const { service, name, protocol, base, key, clearKey } = draft;
  return !service || name.trim() !== service.name || protocol !== service.protocol ||
    base.trim() !== service.base_url || key.trim() !== "" || clearKey;
}
