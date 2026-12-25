import type { ModelLimit } from "@/lib/api/api-client"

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

const RATE_CODES = new Set(["rate_limit_error", "rate_limit_exceeded", "usage_limit_reached", "model_cooldown"])
const QUOTA_CODES = new Set(["billing_hard_limit_reached", "insufficient_quota"])

// Both history and SSE carry the public subset of the original error object.
// Copy only recognized fields, in their original units, for this failure.
export function parseModelLimit(value: unknown, category: unknown): ModelLimit | undefined {
  if (!value || typeof value !== "object") return
  const allowed = category === "model_rate_limited" ? RATE_CODES : category === "model_quota_exhausted" ? QUOTA_CODES : null
  if (!allowed) return
  const fields = value as ModelLimit
  const limit: ModelLimit = {}
  for (const key of ["code", "http_code", "type"] as const) {
    const text = fields[key]
    if (typeof text === "string" && allowed.has(text)) limit[key] = text
  }
  if (!limit.code && !limit.http_code && !limit.type) return
  for (const [key, max] of [
    ["limit_window_minutes", 366 * 1440], ["resets_at", 9_999_999_999],
    ["resets_in_seconds", 366 * 86400], ["reset_seconds", 366 * 86400],
  ] as const) {
    const n = fields[key]
    if (typeof n === "number" && Number.isSafeInteger(n) && n >= 0 && n <= max) limit[key] = n
  }
  const text = fields.reset_time
  if (typeof text === "string" && text.length > 0 && text.length <= 18 &&
    /^(?:[0-9]{1,5}h)?(?:[0-9]{1,5}m)?(?:[0-9]{1,5}s)?$/.test(text)) limit.reset_time = text
  return limit
}
