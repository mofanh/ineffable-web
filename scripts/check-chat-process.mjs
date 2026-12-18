import assert from "node:assert/strict"
import { mapConversationMessagesToEntries } from "../src/features/chat/model/chat-history.ts"
import { projectConversationOutputEvent } from "../src/features/chat/runtime/conversation-event-projector.ts"
import { assistantCanonicalReply, hasCompletedAssistantReply, assistantAnswerText, projectAssistantProcessLayout } from "../src/features/chat/model/assistant-process.ts"
import { WebNodeProjectionCache } from "../src/features/chat/runtime/web-node-projection.ts"
import { projectAcceptedRunStatus, reduceConversationTimeline } from "../src/features/chat/model/conversation-entry-reconciliation.ts"
import { ChatRuntimeStore } from "../src/features/chat/runtime/chat-runtime-store.ts"

const segment = turn => ({ id:`process-run:0:${turn}`, turn, execution_epoch:0 })
const event = (turn, kind, content, metadata = {}) => ({ run_id:"process-run",seq:turn * 10,ts_ms:1,stream:"agentic",event:kind,scope:"main",content,metadata:{ transcript_segment:segment(turn), ...metadata } })
const message = (turn, phase, status="completed") => ({
  id:`phase-${turn}`,conversation_id:"conversation",run_id:"process-run",role:"assistant",message_type:"output",content:`body-${turn}`,
  timeline_seq:turn, timeline_unit_id:"run:process-run:anchor:1",canonical_seq:turn,
  created_at:"2026-10-21T00:00:00Z",updated_at:"2026-10-21T00:00:00Z",run_status:status,
  metadata_json:{transcript_segment:segment(turn), ...(phase ? {assistant_phase:phase} : {})},
})
const messages = [message(1,"commentary"),message(2,"partial_answer"),message(3,"final_answer"),message(4,undefined)]
const history = mapConversationMessagesToEntries(messages).find(entry => entry.role === "assistant")
assert.equal(assistantAnswerText(history), "body-2\n\nbody-3\n\nbody-4")
assert.equal(hasCompletedAssistantReply(history), true)
const cache = new WebNodeProjectionCache()
const nodes = cache.project(history.pane,{streaming:false,canRespondToUserInput:false})
const layout = projectAssistantProcessLayout(history,nodes,()=>true)
assert.deepEqual(nodes.filter(node => !layout.membership.has(node.nodeId)).map(node => node.payload.content),["body-1","body-2","body-3","body-4"],"all prose stays visible when the trailing answer has no confirmed phase")

for (const status of [undefined,"failed","cancelled","awaiting_human","suspended","streaming"]) {
  const entry = mapConversationMessagesToEntries(messages.map(message => ({...message,run_status:status}))).find(entry => entry.role === "assistant")
  assert.equal(hasCompletedAssistantReply(entry),false,`${status} is not successful completion`)
}
// Native phase frames can precede or follow text. Repeated frames never append
// strings or duplicate a display entity; canonical handoff confirms exact slots.
for (const phaseFirst of [true,false]) {
  let live
  for (const turn of [1,2]) {
    const phase = turn === 1 ? "commentary" : "final_answer"
    const phaseEvent = event(turn,"model.stream.other","",{assistant_phase:phase})
    const textEvent = event(turn,"model.text.delta",`body-${turn}`)
    for (const next of phaseFirst ? [phaseEvent,textEvent,phaseEvent] : [textEvent,phaseEvent,phaseEvent]) {
      live = projectConversationOutputEvent(live,next,"process-run")
    }
  }
  assert.equal(assistantAnswerText(live),"body-2")
  live = {...live,status:"done",runStatus:"completed"}
  assert.equal(hasCompletedAssistantReply(live),false,"run completion cannot confirm live content")
  for (const turn of [1,2]) live = projectConversationOutputEvent(live,event(turn,"assistant.snapshot",`body-${turn}`,{
    assistant_phase:turn === 1 ? "commentary" : "final_answer",canonical_reconciliation:true,canonical_message_seq:turn,transcript_segment_complete:true,
  }),"process-run")
  assert.equal(assistantAnswerText(live),"body-2")
  assert.equal(hasCompletedAssistantReply({...live,status:"done"}),true)
  assert.equal(Object.values(live.pane.blocks).filter(block=>block.type === "text").length,2)
}
for (const status of ["cancelled","failed","suspended"]) {
  const store = new ChatRuntimeStore()
  store.dispatch("conversation",{type:"run-snapshot",run:{id:"process-run",status:"streaming",version:1,execution_epoch:1,lifecycle_seq:1}})
  store.applyEvent({...event(1,`run.${status}`,""),seq:10,metadata:{conversation_id:"conversation",execution_epoch:1,run_version:2}})
  // A late old snapshot is rejected by the existing run reducer. Timeline
  // hydration still projects that accepted fact instead of its stale DTO value.
  store.dispatch("conversation",{type:"run-snapshot",run:{id:"process-run",status:"streaming",version:1,execution_epoch:1,lifecycle_seq:1}})
  const projected = projectAcceptedRunStatus([{...history,runStatus:"streaming"}],store.getRunProjection().getRun("conversation"))
  assert.equal(projected[0].runStatus,status)
  assert.equal(hasCompletedAssistantReply(projected[0]),false)
  assert.equal(projectAcceptedRunStatus(projected,store.getRunProjection().getRun("other")),projected)
}
// Simulate a long answer in five-step pages. A delayed prefix can carry an
// earlier run snapshot, but only owns the segments it actually contributes.
const pagedSteps = Array.from({ length: 100 }, (_, index) => {
  const turn = index + 1
  const epoch = turn > 70 ? 1 : 0
  const call = { id: `read-${turn}`, name: "workspace.read", input: {} }
  const row = { ...message(turn), timeline_seq: 1, content: "" }
  const metadata = { transcript_segment: { id: `process-run:${epoch}:${turn}`, turn, execution_epoch: epoch } }
  return [
    { ...row, message_type: "tool_call", canonical_seq: turn * 2 - 1, metadata_json: { ...metadata, tool_calls: [call] } },
    { ...row, role: "tool", message_type: "tool_result", id: `result-${turn}`, content: "ok", canonical_seq: turn * 2,
      metadata_json: { ...metadata, tool_call_id: call.id, tool_name: call.name, settlement_status: "succeeded" } },
  ]
})
const final = { ...message(101,"final_answer"), timeline_seq: 1, canonical_seq: 201, run_duration_ms: 9000,
  metadata_json: { assistant_phase: "final_answer", transcript_segment: { id: "process-run:1:101", turn: 101, execution_epoch: 1 } } }
const fold = entry => projectAssistantProcessLayout(entry, cache.project(entry.pane,
  { streaming: false, canRespondToUserInput: false }), () => true).turnGroup
const projected = mapConversationMessagesToEntries([...pagedSteps.flat(),final])[0]
const whole = fold(projected)
assert.equal(whole.nodeIds.size,100)
let timeline = reduceConversationTimeline([], { type: "hydrate",
  entries: mapConversationMessagesToEntries([...pagedSteps.slice(-4).flat(),final]) })
for (let end = 96; end > 0; end -= 5) {
  const messages = pagedSteps.slice(Math.max(0,end-5),end).flat()
  const prefix = mapConversationMessagesToEntries(messages.map(row =>
    end === 91 ? { ...row, run_status: "streaming" } : row))
  timeline = reduceConversationTimeline(timeline,{ type: "prepend-history", entries: prefix })
  assert.equal(timeline.length,1)
  const [answer] = timeline
  assert.equal(answer.canonicalMessageSeqEnd,201)
  assert.equal(answer.runStatus,"completed")
  assert.equal(answer.runDurationMs,9000)
  assert.equal(assistantAnswerText(answer),final.content)
  assert.equal(fold(answer).id,whole.id)
  assert.equal(fold(answer).nodeIds.size,100-Math.max(0,end-5))
}
assert.deepEqual([...fold(timeline[0]).nodeIds],[...whole.nodeIds])
// A stopped tool-only run has no final answer. Reconstruct its tail first,
// then load five steps at a time, including a failed operation on an older page.
const stoppedSteps = pagedSteps.map((step, index) => step.map(row => ({
  ...row, run_status: "cancelled",
  ...(index === 0 && row.role === "tool" ? { content: "Missing workspace ID",
    metadata_json: { ...row.metadata_json, settlement_status: "failed" } } : {}),
})))
const stoppedWhole = mapConversationMessagesToEntries(stoppedSteps.flat())[0]
const stoppedGroup = fold(stoppedWhole)
assert.equal(stoppedGroup.nodeIds.size,100)
assert.equal(stoppedGroup.hasFailures,true)
assert.notEqual(stoppedGroup.id,fold({...stoppedWhole,timelineUnitId:"run:process-run:anchor:9"}).id)
let stoppedTimeline = []
for (let end = 100; end > 0; end -= 5) {
  const entries = mapConversationMessagesToEntries(stoppedSteps.slice(end-5,end).flat())
  stoppedTimeline = reduceConversationTimeline(stoppedTimeline,{type:end===100?"hydrate":"prepend-history",entries})
  assert.equal(stoppedTimeline.length,1)
  const [entry] = stoppedTimeline
  assert.equal(assistantCanonicalReply(entry),undefined)
  assert.equal(assistantAnswerText(entry),"")
  assert.equal(entry.canonicalMessageSeqEnd,200)
  const group = fold(entry)
  assert.equal(group.id,stoppedGroup.id)
  assert.equal(group.nodeIds.size,105-end)
  assert.equal(group.hasFailures,end===5)
}
assert.deepEqual([...fold(stoppedTimeline[0]).nodeIds],[...stoppedGroup.nodeIds])
// The original first subgroup becomes the second one when a preceding
// page includes another stage. Preserve its preference through a fresh patch.
const groupsFor = ([entry]) => projectAssistantProcessLayout(entry,cache.project(entry.pane,
  {streaming:false,canRespondToUserInput:false}),()=>true).groups.map(group=>group.id)
const stages = [...pagedSteps[0],{...message(2,"commentary"),timeline_seq:1,canonical_seq:3}]
const later = [...pagedSteps[2],final]
const tailOnly = mapConversationMessagesToEntries(later)
const stageGroups = groupsFor(reduceConversationTimeline(tailOnly,{type:"prepend-history",entries:mapConversationMessagesToEntries(stages)}))
assert.equal(stageGroups.length,2)
assert.equal(stageGroups[1],groupsFor(tailOnly)[0])
assert.notEqual(stageGroups[0],stageGroups[1])
assert.deepEqual(groupsFor(mapConversationMessagesToEntries([...stages,...later])),stageGroups)
console.log("chat process semantics and canonical handoff checks passed")
