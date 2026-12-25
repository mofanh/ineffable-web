import assert from "node:assert/strict"

const { modelFailureTranslationKey, parseModelLimit } = await import(
  "../src/features/chat/model/model-failure-presentation.ts"
)

assert.equal(modelFailureTranslationKey("model_rate_limited"), "rateLimited")
assert.equal(modelFailureTranslationKey("model_upstream_unavailable"), "upstreamUnavailable")
assert.equal(modelFailureTranslationKey("model_transport"), "transport")
assert.equal(modelFailureTranslationKey("model_output_limit"), "outputLimit")
assert.equal(modelFailureTranslationKey("model_content_filtered"), "contentFiltered")
assert.equal(modelFailureTranslationKey("model_quota_exhausted"), "quotaExhausted")
assert.equal(modelFailureTranslationKey("provider_private_failure"), null)
assert.equal(modelFailureTranslationKey("constructor"), null)
assert.equal(modelFailureTranslationKey(null), null)

const rate = "model_rate_limited", quota = "model_quota_exhausted"
const cooldown = { code: "model_cooldown", reset_seconds: 184718, reset_time: "51h18m37s" }
assert.deepEqual(parseModelLimit({ ...cooldown, last_upstream_error: "private", type: "private", message: "private" }, rate), cooldown)
assert.equal(parseModelLimit(cooldown, quota), undefined)
assert.equal(parseModelLimit({ reason: "model_cooldown", retry_at_ms: 1234 }, rate), undefined)
assert.deepEqual(parseModelLimit({ ...cooldown, reset_time: "private", reset_seconds: "12" }, rate), { code: "model_cooldown" })
const usage = { type: "usage_limit_reached", limit_window_minutes: 10080, resets_at: 1798343460, resets_in_seconds: 212455 }
assert.deepEqual(parseModelLimit(usage, rate), usage)
assert.deepEqual(parseModelLimit({ type: usage.type, limit_window_minutes: -1, resets_at: Number.MAX_SAFE_INTEGER }, rate), { type: usage.type })
assert.deepEqual(parseModelLimit({ http_code: "rate_limit_error", reset_seconds: 0 }, rate), { http_code: "rate_limit_error", reset_seconds: 0 })
assert.deepEqual(parseModelLimit({ type: "insufficient_quota", code: "private" }, quota), { type: "insufficient_quota" })
assert.equal(parseModelLimit({ code: "private" }, rate), undefined)
assert.equal(parseModelLimit(null, rate), undefined)

console.log("model attempt error labels passed")
