import type { ModelLimit } from "@/lib/api/api-client"

type ModelFailureTranslationKey =
  | "rateLimited"
  | "usageLimit"
  | "weeklyUsageLimit"
  | "modelCooldown"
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

// The same diagnostic travels through the terminal event and the accepted input.
// Never spread upstream JSON, and never restart a relative timer on refresh.
export function parseModelLimit(value: unknown): ModelLimit | undefined {
  if (!value || typeof value !== "object") return
  const { reason, retry_at_ms, window_minutes } = value as Partial<ModelLimit>
  if (reason !== "model_cooldown" && reason !== "usage_limit_reached" && reason !== "rate_limited") return
  const limit: ModelLimit = { reason }
  if (typeof retry_at_ms === "number" && Number.isSafeInteger(retry_at_ms) &&
    retry_at_ms > 0 && retry_at_ms < 1e14) limit.retry_at_ms = retry_at_ms
  if (reason === "usage_limit_reached" && typeof window_minutes === "number" &&
    Number.isSafeInteger(window_minutes) && window_minutes > 0 && window_minutes <= 366 * 1440) limit.window_minutes = window_minutes
  return limit
}

export function modelFailureTranslationKey(category: string | null, limit?: ModelLimit): ModelFailureTranslationKey | null {
  if (category === "model_rate_limited") {
    if (limit?.reason === "model_cooldown") return "modelCooldown"
    if (limit?.reason === "usage_limit_reached") return limit.window_minutes === 7 * 1440 ? "weeklyUsageLimit" : "usageLimit"
  }
  return category && Object.hasOwn(STANDARD_MODEL_FAILURES, category) ? STANDARD_MODEL_FAILURES[category] : null
}
