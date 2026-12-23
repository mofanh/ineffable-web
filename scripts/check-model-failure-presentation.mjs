import assert from "node:assert/strict"

const { modelFailureTranslationKey } = await import(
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

console.log("model attempt error labels passed")
