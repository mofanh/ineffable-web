import assert from "node:assert/strict"
import { chatRetryLayout, failedTurnRows } from "../src/features/chat/model/failed-turns.ts"
import { mergeRetryAttempts, reduceRetryEvents } from "../src/features/chat/model/model-retry-events.ts"
import { assistantStepKey, hasModelRetry, indexModelAttempts, unrepresentedModelAttempts } from "../src/features/chat/model/conversation-model-measurements.ts"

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
const group = history.get(assistantStepKey(segment))
assert.ok(hasModelRetry(group))
assert.equal(group[0].retry.phase, "ended")
assert.equal(group[1].status, "completed")
assert.equal(unrepresentedModelAttempts([segment], history).size, 0)
assert.equal(unrepresentedModelAttempts([{ ...segment, id: "later", segmentIdentity: { turn: 8, execution_epoch: 1 } }], indexModelAttempts(completed)).size, 0)
for (const source of [{ goal_source: { round: 2 } }, { agent_report: { task_id: "report" } }, {}]) {
  const input = { role: "user", id: "input", inputProgress: { ...source, is_run_trigger: true, run_id: "run" } }
  const waiting = chatRetryLayout([input], indexModelAttempts([prior]), new Map())
  assert.deepEqual(waiting.tail.get("input"), [[prior]])
  assert.equal(waiting.process, undefined)
  const failed = { ...running, status: "failed", failure_code: "model_request_timeout" }
  const steps = indexModelAttempts(attempts(reduce([wait, start, first,
    event(4, "model.attempt.settled", { status: "failed", failure_category: failed.failure_code, model_attempt: 2 }),
  ]), failed))
  const accepted = { ...input, content: "test", inputProgress: { ...input.inputProgress, phase: "accepted",
    run_state: "failed", execution_epoch: 1 } }
  for (const rows of [[accepted], [accepted, { ...segment, id: "partial", runStatus: "failed" }]]) {
    const failures = failedTurnRows(rows, steps, failed)
    const layout = chatRetryLayout(rows, steps, failures)
    assert.equal(layout.tail.size, 1)
    assert.equal(layout.tail.get(rows.at(-1).id)[0].length, 2)
    assert.equal(layout.process, undefined)
    assert.equal(failures.get(rows.at(-1).id).details.attempt, 2)
  }
}
console.log("Model retry event ordering, history ownership and recovery checks passed")
