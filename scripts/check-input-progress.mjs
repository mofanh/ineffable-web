import { readFileSync } from "node:fs"
import assert from "node:assert/strict"
import { failedTurnRows } from "../src/features/chat/model/failed-turns.ts"
import { inputProgressLabel, mergeInputProgress, parseInputProgress } from "../src/features/chat/model/input-progress.ts"
import { reduceConversationTimeline } from "../src/features/chat/model/conversation-entry-reconciliation.ts"

const received = parseInputProgress({ message_id: "m", conversation_id: "c", kind: "guided", phase: "received", run_id: "r", run_state: "streaming", execution_epoch: 2, run_version: 4 })
assert.equal(inputProgressLabel(received), "inputProgress.received", "delivery is not consumption")
const accepted = { ...received, phase: "accepted" }
assert.equal(inputProgressLabel(accepted), "inputProgress.processing")
assert.equal(inputProgressLabel({ ...accepted, run_state: "failed" }), "inputProgress.acceptedFailed")
assert.equal(inputProgressLabel({ ...received, phase: "resuming" }), "inputProgress.resuming")
assert.equal(inputProgressLabel({ ...received, kind: "pre_input", phase: "queued", run_state: "awaiting_human" }), "inputProgress.blocked")
assert.equal(inputProgressLabel({ ...received, run_state: "completed" }), "inputProgress.unconfirmed", "terminal output is not proof of input acceptance")
assert.equal(mergeInputProgress(accepted, { ...received, execution_epoch: 1 }), accepted)
const user = { id: "message:m", timelineUnitId: "message:m", timelineSeq: 3, role: "user", content: "adjust the plan", inputProgress: received }
const live = reduceConversationTimeline([user], { type: "input-progress", progress: accepted })
assert.equal(live.length, 1)
assert.equal(live[0].role, "user")
assert.equal(live[0].inputProgress.phase, "accepted")
const staleHydration = reduceConversationTimeline(live, { type: "canonical-patch", entries: [user] })
assert.equal(staleHydration[0].inputProgress.phase, "accepted", "a racing history page must not erase a confirmed receipt")
const refreshed = reduceConversationTimeline(live, { type: "canonical-patch", entries: [{ ...user, inputProgress: { ...accepted, run_state: "failed", run_version: 5 } }] })
assert.equal(inputProgressLabel(refreshed[0].inputProgress), "inputProgress.acceptedFailed")
assert.equal(refreshed.length, 1, "progress never creates a second message")
console.log("input acceptance projection and timeline checks passed")

const sidebar = readFileSync(new URL("../src/features/chat/gateway-chat-sidebar.tsx", import.meta.url), "utf8")
const guidedSubmission = sidebar.slice(sidebar.indexOf("function beginGuidedUserTurn("), sidebar.indexOf("function beginGuidedUserTurn(") + 220)
assert.ok(!guidedSubmission.includes("completeAssistantEntry"), "submitting guidance must not complete the active assistant")
assert.match(sidebar, /progress.kind === "guided"[\s\S]{0,100}completeAssistantEntry\(\)/, "the confirmed acceptance establishes the guided reply boundary")

const queuedA = { ...user, inputProgress: { ...received, kind: "pre_input", phase: "queued" } }
const queuedB = { ...queuedA, id: "message:m2", timelineUnitId: "message:m2", inputProgress: { ...queuedA.inputProgress, message_id: "m2" } }
assert.deepEqual(reduceConversationTimeline([user], { type: "input-progress", progress: queuedA.inputProgress }), [],
  "unaccepted guidance moved back to the queue leaves the timeline")
for (const type of ["hydrate", "canonical-patch", "prepend-history"]) {
  assert.deepEqual(reduceConversationTimeline([], { type, entries: [queuedA, queuedB] }), [], `${type}: pending input must stay in the queue`)
}
assert.deepEqual(reduceConversationTimeline([queuedA, queuedB], { type: "canonical-patch", entries: [] }), [], "a fresh page removes cached queued bubbles even when it omits them")
const consuming = { ...queuedA, inputProgress: { ...queuedA.inputProgress, phase: "received", run_id: "successor" } }
const started = reduceConversationTimeline([], { type: "canonical-patch", entries: [consuming, queuedB] })
assert.equal(started.length, 1, "only the claimed input enters the timeline")
assert.equal(started[0].id, queuedA.id)
const replayed = reduceConversationTimeline(started, { type: "canonical-patch", entries: [consuming] })
assert.equal(replayed.length, 1, "consumption and refresh preserve canonical identity")
assert.deepEqual(reduceConversationTimeline([], { type: "hydrate", entries: [{ ...queuedA, inputProgress: { ...queuedA.inputProgress, phase: "cancelled" } }] }), [], "cleared input must not reappear")

const pendingIdentities = [{ messageId: "m", runId: "r" }]
for (const inputProgress of [received, { ...received, kind: "pre_input" }, undefined]) {
  const cached = { ...user, inputProgress }
  assert.deepEqual(reduceConversationTimeline([cached], { type: "pending-inputs", inputs: pendingIdentities }), [], "authoritative pending identity removes received/guided/old cache bubbles")
  assert.deepEqual(reduceConversationTimeline([], { type: "canonical-patch", entries: [cached] }, pendingIdentities), [], "a delayed page cannot reintroduce the queued message")
}
assert.equal(reduceConversationTimeline([{ ...user, inputProgress: accepted }], { type: "pending-inputs", inputs: pendingIdentities }).length, 1, "a stale queue snapshot cannot erase confirmed acceptance")
assert.equal(reduceConversationTimeline([consuming], { type: "pending-inputs", inputs: pendingIdentities }).length, 1, "an old predecessor snapshot cannot erase a new consuming run")
assert.equal(mergeInputProgress(accepted, queuedA.inputProgress), accepted, "confirmed consumption cannot roll back to a stale queued projection")
assert.equal(reduceConversationTimeline([{ ...user, id: "message:other", timelineUnitId: "message:other" }], { type: "pending-inputs", inputs: pendingIdentities }).length, 1, "identical text is not identity")

const automationSource = { automation_id: "a", occurrence_id: "o", name: "Daily notes", summary: "Summarize yesterday" }
const automatedProgress = parseInputProgress({ ...accepted, automation_source: automationSource })
assert.deepEqual(automatedProgress.automation_source, automationSource)
const automatedLive = reduceConversationTimeline([user], { type:"input-progress", progress:automatedProgress })
const automatedRefresh = reduceConversationTimeline([], { type:"hydrate", entries:[{...user,inputProgress:automatedProgress}] })
assert.deepEqual(automatedLive[0].inputProgress.automation_source, automatedRefresh[0].inputProgress.automation_source, "live and restored inputs retain the same trusted automation source")
assert.equal(parseInputProgress({...accepted,automation_source:{name:"Fake task"}}).automation_source,undefined, "a label alone cannot establish an automation identity")

const goalSource = { id: "goal", revision: 2, round: 1, round_limit: 8 }
const goalProgress = parseInputProgress({ ...accepted, goal_source: goalSource })
assert.deepEqual(goalProgress.goal_source, goalSource)
assert.deepEqual(mergeInputProgress(goalProgress, { ...accepted, run_version: 5 }).goal_source, goalSource,
  "later progress without source metadata keeps the canonical goal round")
assert.equal(parseInputProgress({ ...accepted, goal_source: { round: 1 } }).goal_source, undefined)

// Acceptance and history can arrive while the sending HTTP receipt is still suspended.
const drafts = ["one", "two"].map(inputRequestId => ({id:`optimistic-${inputRequestId}`,role:"user",content:"same text",inputRequestId,deliveryStatus:"sending"}))
let fast = reduceConversationTimeline(drafts,{type:"input-progress",progress:{...accepted,input_request_id:"two",message_id:"two",message_seq:5},content:"same text"})
assert.equal(fast.length,2,"SSE acceptance must bind immediately, before HTTP receipt")
assert.equal(fast.filter(entry=>entry.id==="message:two").length,1)
assert.ok(fast.some(entry=>entry.id==="optimistic-one"),"equal text with another request is untouched")
fast=reduceConversationTimeline(fast,{type:"input-progress",progress:{...accepted,input_request_id:"one",message_id:"one",message_seq:4},content:"same text"})
fast=reduceConversationTimeline(fast,{type:"input-receipt",optimisticId:"optimistic-two",messageId:"two"})
assert.equal(fast.length,2)
assert.ok(fast.every(entry=>entry.inputProgress.phase==="accepted"))
const historyFirst=reduceConversationTimeline(drafts,{type:"canonical-patch",entries:[{...user,id:"message:two",timelineUnitId:"message:two",inputProgress:{...accepted,input_request_id:"two",message_id:"two"}}]})
assert.equal(historyFirst.length,2)
assert.equal(historyFirst.filter(entry=>entry.id==="message:two").length,1)
const cancelledSnapshot=[{...received,phase:"cancelled"}]
for (const inputProgress of [received,undefined]) {
  assert.deepEqual(reduceConversationTimeline([{...user,inputProgress}],{type:"pending-inputs",inputs:[],progress:cancelledSnapshot}),[],"empty queue plus explicit cancellation clears old guided/cache input")
}
assert.equal(reduceConversationTimeline([{...user,inputProgress:accepted}],{type:"pending-inputs",inputs:[],progress:cancelledSnapshot}).length,1,"a stale cancellation cannot erase confirmed acceptance")
assert.equal(reduceConversationTimeline([user],{type:"pending-inputs",inputs:[],progress:[]}).length,1,"an empty queue alone proves no cancellation")

const cancellationFence=[{messageId:"m",runId:"r",cancelled:true}]
for (const type of ["hydrate","canonical-patch","prepend-history"]) {
  assert.deepEqual(reduceConversationTimeline([],{type,entries:[user]},cancellationFence),[],`${type}: a late page cannot resurrect cancelled input`)
}
assert.equal(reduceConversationTimeline([],{type:"canonical-patch",entries:[{...user,inputProgress:accepted}]},cancellationFence).length,1,"confirmed acceptance wins over stale cancellation")

const ordinaryCanonical={...user,inputRequestId:"ordinary-request",inputProgress:{...accepted,input_request_id:"ordinary-request"}}
const lateOrdinary={id:"user-late",role:"user",content:user.content,inputRequestId:"ordinary-request"}
assert.equal(reduceConversationTimeline([ordinaryCanonical],{type:"user-entry",entry:lateOrdinary}).length,1,"ordinary envelope after canonical acceptance must not append a second user")
assert.equal(reduceConversationTimeline([ordinaryCanonical],{type:"user-entry",entry:{...lateOrdinary,inputRequestId:"another-request"}}).length,2,"ordinary equal text with a different request remains distinct")

const canonicalReuse = {...ordinaryCanonical,id:"message:other-canonical",timelineUnitId:"message:other-canonical",inputProgress:{...ordinaryCanonical.inputProgress,message_id:"other-canonical"}}
assert.equal(reduceConversationTimeline([ordinaryCanonical],{type:"canonical-patch",entries:[canonicalReuse]}).length,2,"request correlation cannot merge two real canonical messages")

// Queue membership is durable; placement uses the server's display projection.
const idleHead = {...queuedA, inputProgress:{...queuedA.inputProgress,queued_in_timeline:true,run_state:"completed"}}
assert.equal(inputProgressLabel(idleHead.inputProgress), "inputProgress.received", "eligibility does not mean processing or an unconfirmed terminal")
for (const type of ["hydrate", "canonical-patch", "prepend-history"]) {
  assert.deepEqual(reduceConversationTimeline([], {type,entries:[idleHead,queuedB]}).map(e=>e.id), [idleHead.id])
}
const headIdentity = [{messageId:"m",runId:"r",inTimeline:true}]
assert.equal(reduceConversationTimeline([idleHead],{type:"pending-inputs",inputs:headIdentity}).length,1)
assert.equal(reduceConversationTimeline([idleHead],{type:"pending-inputs",inputs:pendingIdentities}).length,0,"Stop's current queue snapshot removes a formerly eligible head")
assert.equal(reduceConversationTimeline([],{type:"hydrate",entries:[idleHead]},pendingIdentities).length,0,"old visible history cannot undo Stop")
assert.equal(reduceConversationTimeline([],{type:"hydrate",entries:[queuedA]},headIdentity).length,1,"current head projection wins over older hidden history")
assert.equal(reduceConversationTimeline([idleHead],{type:"input-progress",progress:accepted}).length,1,"real acceptance takes over the same bubble")

assert.equal(inputProgressLabel(reduceConversationTimeline([],{type:"hydrate",entries:[queuedA]},headIdentity)[0].inputProgress),"inputProgress.received","placement and label use the same pending snapshot")


const failedInput = { ...user, inputProgress: parseInputProgress({ ...accepted, kind: "ordinary", run_state: "failed",
  is_run_trigger: true, can_retry_input: true, run_error_code: "model_protocol" }) }
const partial = { id: "a", role: "assistant", runStatus: "failed", runId: "r" }
const lastPartial = { ...partial, id: "b" }
const failure = { code: "model_protocol", input: failedInput }
assert.deepEqual([...failedTurnRows([failedInput])], [["message:m", failure]])
assert.deepEqual([...failedTurnRows([failedInput, partial, lastPartial])], [["b", failure]])
assert.equal(failedTurnRows([failedInput, partial], undefined, { id: "r", status: "completed", execution_epoch: 3 }).size, 0)
assert.deepEqual([...failedTurnRows([failedInput, partial], undefined, { id: "r", status: "failed", execution_epoch: 3 })],
  [["a", { code: null, input: undefined }]])
const hint = { code: "model_cooldown", reset_seconds: 184718, reset_time: "51h18m37s" }
const limited = { ...failedInput, inputProgress: parseInputProgress({ ...failedInput.inputProgress,
  run_error_code: "model_rate_limited", model_limit: { ...hint, message: "private" } }) }
assert.deepEqual(failedTurnRows([limited, partial]).get("a").limit, hint)
assert.equal(failedTurnRows([limited, partial], undefined,
  { id: "r", status: "failed", execution_epoch: 3, failure_code: "model_rate_limited" }).get("a").limit, undefined)
assert.equal(failedTurnRows([limited, partial], undefined,
  { id: "r", status: "failed", execution_epoch: 2, failure_code: "model_quota_exhausted" }).get("a").limit, undefined)
const cappedInput = { ...failedInput, inputProgress: { ...failedInput.inputProgress, run_error_code: "model_output_limit" } }
assert.deepEqual([...failedTurnRows([cappedInput, partial, lastPartial])],
  [["b", { code: "model_output_limit", input: cappedInput }]])
assert.equal(failedTurnRows([cappedInput, partial], undefined, { id: "r", status: "failed", execution_epoch: 3 }).get("a").code, null)
for (const extra of [{ can_retry_input: false }, { can_retry_input: undefined }, { kind: "guided" }, { is_run_trigger: false }, { automation_source: {} }, { agent_report: {} }]) {
  const input = { ...failedInput, inputProgress: { ...failedInput.inputProgress, ...extra } }
  assert.equal(failedTurnRows([input, partial]).get("a").input, undefined)
}

const timedOut = { ...failedInput, inputProgress: { ...failedInput.inputProgress, run_error_code: "model_request_timeout" } }
const timedAttempt = { run_id: "r", run_status: "failed", epoch: 2, run_epoch: 2, turn: 4, status: "failed",
  error_code: "model_request_timeout", attempt: 3, latency_ms: 60000, output_tokens: 0,
  request_id: "private-request", message: "private-message", headers: { authorization: "private" } }
function failedNotice(attempt, current) {
  return failedTurnRows([timedOut, partial], new Map([["step", [attempt]]]), current).get("a")
}
assert.deepEqual(failedNotice(timedAttempt).details, { attempt: 3, latency_ms: 60000, output_tokens: 0 })
assert.equal(failedNotice({ ...timedAttempt, error_code: "model_provider_error" }).details, undefined)
assert.equal(failedNotice({ ...timedAttempt, run_epoch: 3 }).details, undefined)
assert.equal(failedNotice(timedAttempt, { id: "r", execution_epoch: 3, status: "failed", failure_code: "model_request_timeout" }).details, undefined)
assert.equal(failedNotice({ ...timedAttempt, run_id: "another" }).details, undefined)
assert.equal(JSON.stringify(failedNotice({ ...timedAttempt, attempt: -1, latency_ms: "private", output_tokens: NaN }).details), "{}")
