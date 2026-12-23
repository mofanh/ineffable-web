import assert from "node:assert/strict"
import { mergeRetryAttempts, reduceRetryEvents } from "../src/features/chat/model/model-retry-events.ts"
import { indexModelAttempts, modelRetryGroups, unrepresentedModelAttempts } from "../src/features/chat/model/conversation-model-measurements.ts"

const running = { id: "run", execution_epoch: 1, status: "streaming" }
function event(seq, name, fields, meta = {}) {
  return { run_id: "run", seq, ts_ms: 1710000000000, event: name, stream: "agentic", scope: "run", metadata: {
    conversation_id: "chat", source_run_id: "run", execution_epoch: 1, ...meta,
    agent_event_data: { turn: 7, model_request_id: "run:local:model:7", model_attempt: 1, ...fields },
  } }
}
const wait = event(1, "model.retry.scheduled", { failure_category: "model_request_timeout", delay_ms: 500, max_retries: 2, http_status: 504 })
const start = event(2, "model.retry.started", {})
const first = event(3, "model.attempt.settled", { status: "failed", latency_ms: 700 })
const last = event(4, "model.attempt.settled", { status: "succeeded", model_attempt: 2, output_tokens: 10, usage_source: "provider" })
const reduce = (events, current = new Map()) => reduceRetryEvents(current, "chat", events)
const attempts = (facts, run = running, recent = []) => mergeRetryAttempts(recent, facts, run).sort((a,b) => a.attempt - b.attempt)
const facts = reduce([wait, start, first])
const [prior] = attempts(facts)
assert.equal(prior.retry.phase, "started")
assert.equal(attempts(facts, running, [{ ...prior, retry: undefined }])[0].retry.phase, "started")
assert.equal(attempts(reduce([wait]))[0].retry.phase, "waiting")
assert.equal(attempts(facts, { ...running, status: "cancelled" })[0].retry.phase, "ended")
assert.equal(attempts(facts, { ...running, execution_epoch: 2 }).length, 0)
assert.equal(reduce([{ ...wait, metadata: { ...wait.metadata, source_run_id: "child" } }]).size, 0)
assert.equal(reduceRetryEvents(new Map(), "elsewhere", [wait]).size, 0)
const completed = attempts(reduce([last, first, start, wait, wait]))
assert.deepEqual(attempts(reduce([last], facts)), completed)
assert.equal(completed[0].retry.phase, "ended")
assert.equal(completed.length, 2)
const segment = { role: "assistant", runId: "run", segmentIdentity: { turn: 7, execution_epoch: 1 } }
const old = reduce([{ ...wait, metadata: { ...wait.metadata, run_epoch: 2, retry_result: { status: "completed", latency_ms: 200 } } }])
const history = indexModelAttempts(attempts(old, { ...running, execution_epoch: 2 }))
const groups = modelRetryGroups(segment, history)
assert.equal(groups[0][0].retry.phase, "ended")
assert.equal(groups[0][1].status, "completed")
assert.equal(unrepresentedModelAttempts([segment], history).size, 0)
assert.equal(unrepresentedModelAttempts([{ ...segment, id: "later", segmentIdentity: { turn: 8, execution_epoch: 1 } }], indexModelAttempts(completed)).size, 0)
for (const source of [{ goal_source: { round: 2 } }, { agent_report: { task_id: "report" } }, {}]) {
  const input = { role: "user", id: "input", inputProgress: { ...source, is_run_trigger: true, run_id: "run" } }
  assert.equal(unrepresentedModelAttempts([input], indexModelAttempts([prior])).get("input")?.length, 1)
}
console.log("Model retry event ordering, history ownership and recovery checks passed")
