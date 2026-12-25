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

const cooldown = { reason: "model_cooldown", retry_at_ms: 1798343460000 }
assert.deepEqual(parseModelLimit({ ...cooldown, last_upstream_error: "private", window_minutes: 10080 }), cooldown)
assert.equal(modelFailureTranslationKey("model_rate_limited", cooldown), "modelCooldown")
assert.equal(modelFailureTranslationKey("model_quota_exhausted", cooldown), "quotaExhausted")
const usage = { reason: "usage_limit_reached", window_minutes: 10080 }
assert.equal(modelFailureTranslationKey("model_rate_limited", parseModelLimit(usage)), "weeklyUsageLimit")
assert.deepEqual(parseModelLimit({ ...usage, window_minutes: -1, retry_at_ms: Number.MAX_SAFE_INTEGER }), { reason: usage.reason })
assert.equal(parseModelLimit({ reason: "private" }), undefined)
assert.equal(parseModelLimit(null), undefined)

console.log("model attempt error labels passed")
