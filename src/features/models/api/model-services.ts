import { requestApiJson } from "@/lib/api/base-client";
import type { ModelProfile } from "@/lib/api/api-client";
import { i18n } from "@/lib/i18n/i18n";

export const protocols = {
  openai_compatible: ["OpenAI Chat Completions", "https://api.openai.com/v1"],
  openai_responses: ["OpenAI Responses", "https://api.openai.com/v1"],
  anthropic_messages: ["Anthropic Messages", "https://api.anthropic.com/v1"],
  gemini_api: [
    "Gemini API",
    "https://generativelanguage.googleapis.com/v1beta",
  ],
} as const;
export type Protocol = keyof typeof protocols;
export type ServiceScope = "personal" | "platform";
export type ModelService = {
  id: string;
  revision: number;
  name: string;
  protocol: Protocol;
  base_url: string;
  has_key: boolean;
  candidates: { id: string; name?: string }[];
  models: string[];
};
type Config = {
  name: string;
  protocol: Protocol;
  base_url: string;
  api_key?: string;
};
export type ConfigureService =
  | ({ action: "create"; request_id: string } & Config)
  | ({ action: "update"; id: string; revision: number } & Config)
  | { action: "discover" | "remove"; id: string; revision: number }
  | {
      action: "select";
      id: string;
      revision: number;
      models: string[];
      plan_id?: string;
    };
const path = (scope: ServiceScope) =>
  scope === "personal"
    ? "/gateway/v1/models/services"
    : "/gateway/v1/admin/model-services";

export function listModelServices(scope: ServiceScope, token: string, expectedSessionId?: string) {
  return requestApiJson<{ services: ModelService[] }>(path(scope), {
    accessToken: token,
    expectedSessionId,
  });
}
export function configureModelService(
  scope: ServiceScope,
  token: string,
  body: ConfigureService,
  expectedSessionId?: string,
) {
  return requestApiJson<{ id: string | null; service: ModelService | null }>(path(scope) + "/configure", {
    accessToken: token,
    expectedSessionId,
    method: "POST",
    body,
  });
}
export function modelChoiceLabel(
  profile: Pick<ModelProfile, "id" | "display_name" | "service">,
) {
  const name = profile.display_name || profile.id;
  return profile.service
    ? [
        name,
        i18n.t(`modelServices.${profile.service.scope}`),
        profile.service.name,
      ].join(" · ")
    : name;
}
