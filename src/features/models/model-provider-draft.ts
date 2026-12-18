import { protocols, type ModelCandidate, type ModelService, type Protocol, type ProviderConnection } from "./api/model-services";

export const providerPresets = {
  openai: { name: "OpenAI", protocol: "openai_responses", base: protocols.openai_responses[1] },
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

export type ProviderDraft = {
  selection: (ProviderModelSelection & { route: string }) | null;
  requestId: string;
  service: ModelService | null;
  preset: ProviderPreset | null;
  name: string;
  protocol: Protocol;
  base: string;
  key: string;
  clearKey: boolean;
};

// Keep draft selections attached to their connection while the address field is being edited.
export function providerRoute(protocol: Protocol, address: string): string {
  const raw = address.trim();
  if (!URL.canParse(raw)) return `${protocol} ${raw}`;
  const url = new URL(raw);
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    return `${protocol} ${raw}`;
  }
  let base = url.href.replace(/\/+$/, "");
  if (protocol === "anthropic_messages" && !base.endsWith("/v1")) base += "/v1";
  if (protocol === "gemini_api" && /^\/+$/u.test(url.pathname)) base += "/v1beta";
  return `${protocol} ${base}`;
}

export function providerSelection(draft: ProviderDraft): ProviderModelSelection & { confirmed: boolean } {
  const route = providerRoute(draft.protocol, draft.base);
  if (draft.selection?.route === route) return { ...draft.selection, confirmed: true };
  const saved = draft.service;
  const service = saved && providerRoute(saved.protocol, saved.base_url) === route ? saved : null;
  const candidates = new Map<string, ModelCandidate>(service?.models.map(id => [id, { id }]));
  for (const candidate of service?.candidates ?? []) candidates.set(candidate.id, candidate);
  return { candidates: [...candidates.values()], models: new Set(service?.models), planId: null, confirmed: false };
}

// Refresh fills missing provider facts. Explicit restore reverses precedence.
export function mergeCatalogDetails(preferred: ModelCandidate, fallback?: ModelCandidate) {
  const first = preferred.details;
  const second = fallback?.details;
  if (!first || !second) return first ?? second;
  return {
    context_window_tokens: first.context_window_tokens ?? second.context_window_tokens,
    max_output_tokens: first.max_output_tokens ?? second.max_output_tokens,
    supports_vision: first.supports_vision ?? second.supports_vision,
  };
}

export function editedModel(candidate: ModelCandidate, saved?: ModelCandidate): ModelCandidate {
  const { id, name, details, reasoning, inherit_reasoning } = candidate;
  const displayName = name?.trim();
  const nameChanged = saved ? (displayName || id) !== (saved.name || id) : Boolean(displayName);
  return {
    id,
    name: nameChanged ? displayName || id : undefined,
    details: JSON.stringify(details) !== JSON.stringify(saved?.details) ? details : undefined,
    reasoning: reasoning && JSON.stringify(reasoning) !== JSON.stringify(saved?.reasoning) ? reasoning : undefined,
    inherit_reasoning: inherit_reasoning && saved?.reasoning ? true : undefined,
  };
}

export function hasModelEdits({ name, details, reasoning, inherit_reasoning }: ModelCandidate): boolean {
  return name !== undefined || details !== undefined || reasoning !== undefined || inherit_reasoning === true;
}

export function draftFor(service: ModelService | null): ProviderDraft {
  const defaults = providerPresets.openai;
  return {
    selection: null,
    requestId: crypto.randomUUID(),
    service,
    preset: service ? null : "openai",
    name: service?.name ?? defaults.name,
    protocol: service?.protocol ?? defaults.protocol,
    base: service?.base_url ?? defaults.base,
    key: "",
    clearKey: false,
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
