type ModelFailureTranslationKey =
  | "rateLimited"
  | "authenticationFailed"
  | "permissionDenied"
  | "resourceNotFound"
  | "requestTimeout"
  | "requestRejected"
  | "upstreamUnavailable"
  | "transport"
  | "protocol"
  | "contextOverflow"
  | "outputLimit"
  | "contentFiltered"
  | "quotaExhausted"
  | "providerError"

const STANDARD_MODEL_FAILURES: Record<string, ModelFailureTranslationKey> = {
  model_rate_limited: "rateLimited",
  model_authentication_failed: "authenticationFailed",
  model_permission_denied: "permissionDenied",
  model_resource_not_found: "resourceNotFound",
  model_request_timeout: "requestTimeout",
  model_request_rejected: "requestRejected",
  model_upstream_unavailable: "upstreamUnavailable",
  model_transport: "transport",
  model_protocol: "protocol",
  context_request_overflow: "contextOverflow",
  model_output_limit: "outputLimit",
  model_content_filtered: "contentFiltered",
  model_quota_exhausted: "quotaExhausted",
  model_provider_error: "providerError",
}

export function modelFailureTranslationKey(category: string | null): ModelFailureTranslationKey | null {
  return category && Object.hasOwn(STANDARD_MODEL_FAILURES, category) ? STANDARD_MODEL_FAILURES[category] : null
}
