import assert from "node:assert/strict"
import { projectChatApprovals } from "../src/features/chat/model/chat-approval-rows.ts"
import { approvalNeedFromEvent, hasOriginalApprovalTarget } from "../src/features/chat/model/chat-parsing.ts"
import { trajectoryTurns } from "../src/features/chat/model/trajectory-records.ts"
import { projectConversationOutputEvent, projectConversationUserInputNeed } from "../src/features/chat/runtime/conversation-event-projector.ts"
import { mapConversationMessagesToEntries, reconcilePendingUserInput } from "../src/features/chat/model/chat-history.ts"
import { reduceConversationTimeline } from "../src/features/chat/model/conversation-entry-reconciliation.ts"
import { indexModelAttempts } from "../src/features/chat/model/conversation-model-measurements.ts"
import { assistantCanonicalReply, hasAssistantReply, projectAssistantProcessItems } from "../src/features/chat/model/assistant-process.ts"
import { mergeAssistantDeltaEvents } from "../src/features/chat/runtime/assistant-event-coalescing.ts"
const segment = turn => ({id:`run:1:${turn}`, turn, execution_epoch:1})
let seq=0
const event = (turn, kind, content, metadata={}) => ({seq:++seq, run_id:"run", event:kind, content,
  stream:"chat", phase:"model", metadata:{transcript_segment:segment(turn), ...metadata}})
const body = entry => entry.pane.blockOrder.map(id=>entry.pane.blocks[id]).filter(b=>b.type==="text").map(b=>b.content).join("|")
const record = (turn, type, content, canonicalSeq, metadata={}) => ({id:`${turn}-${type}`, conversation_id:"conversation",run_id:"run",
  role:type==="tool_result"?"tool":"assistant",message_type:type,content,created_at:"2026-09-12T00:00:00Z",updated_at:"2026-09-12T00:00:00Z",
  timeline_unit_id:"run:run:anchor:1",timeline_seq:1,canonical_seq:canonicalSeq,
  metadata_json:{transcript_segment:segment(turn),...metadata}})
const canonical = turn => [record(turn,"tool_call",`canonical-${turn}`,turn*2+1,{tool_calls:[{id:"reused",name:"read_file",input:{turn}}]}),
  record(turn,"tool_result",`result-${turn}`,turn*2+2,{tool_call_id:"reused",tool_name:"read_file",status:"succeeded"})]

const reply = { ...record(1, "output", "Final answer", 4), created_at: "2026-09-12T00:00:00.000Z", run_status: "completed" }
const replyPoint = { messageSeq: 4, createdAt: reply.created_at }
assert.deepEqual(assistantCanonicalReply(mapConversationMessagesToEntries([reply])[0]), replyPoint)
assert.equal(assistantCanonicalReply(mapConversationMessagesToEntries([reply, ...canonical(2)])[0]), undefined,
  "a reply followed by canonical tool work is not the run boundary")
const replySnapshot = event(1, "assistant.snapshot", reply.content, {
  canonical_reconciliation: true, canonical_message_seq: 4, transcript_segment_complete: true,
})
const liveReply = projectConversationOutputEvent(undefined, { ...replySnapshot, role: "assistant", ts_ms: Date.parse(reply.created_at) }, "run")
assert.equal(assistantCanonicalReply(liveReply), undefined, "the snapshot alone does not complete the run")
assert.deepEqual(assistantCanonicalReply({ ...liveReply, status: "done", runStatus: "completed" }), replyPoint,
  "stream and history use the same canonical reply point")

let live
for(let turn=0;turn<100;turn++){
  live=projectConversationOutputEvent(live,event(turn,"model.text.delta",`live-${turn}`),"run")
  live=projectConversationOutputEvent(live,event(turn,"tool.call.completed","",{tool_call_id:"reused",tool_name:"read_file",full_arguments:"{}"}),"run")
  live=projectConversationOutputEvent(live,event(turn,"tool.result",`result-${turn}`,{tool_call_id:"reused",tool_name:"read_file",status:"succeeded"}),"run")
}
live={...live,id:"run:run:anchor:1",timelineUnitId:"run:run:anchor:1",timelineSeq:1}
const firstFragment=live.segments[segment(0).id]
const tail=mapConversationMessagesToEntries([...canonical(98),...canonical(99)])
const merged=reduceConversationTimeline([live],{type:"canonical-patch",entries:tail,handoff:{runId:"run",messageSeqEnd:200}})[0]
assert.equal(Object.keys(merged.pane.tools).length,100)
assert.equal(merged.segments[segment(0).id],firstFragment,"uncaptured SSE prefix survives a terminal tail-page handoff")
assert.ok(body(merged).includes("live-0|"))
assert.ok(body(merged).endsWith("canonical-98|canonical-99"))
const older=mapConversationMessagesToEntries(canonical(0))
const oldMerged=reduceConversationTimeline([merged],{type:"prepend-history",entries:older})[0]
assert.ok(body(oldMerged).startsWith("canonical-0|live-1"),"an authoritative older page can fill a lossy live segment")
assert.equal(Object.keys(oldMerged.pane.tools).length,100)

// Complete canonical events replace just their segment, even when live events were dropped.
let corrected=merged
const metadata={canonical_reconciliation:true,canonical_message_seq:3,tool_call_id:"reused",tool_name:"read_file",
  canonical_message:{content:"corrected-1",reasoning_content:"reason-1",tool_calls:[{id:"reused",name:"read_file",input:{}}]}}
corrected=projectConversationOutputEvent(corrected,event(1,"tool.call.completed","",metadata),"run")
assert.ok(body(corrected).includes("live-1|"),"partial canonical events must not erase the live segment")
corrected=projectConversationOutputEvent(corrected,event(1,"tool.result","complete-1",{canonical_reconciliation:true,canonical_message_seq:4,
  transcript_segment_complete:true,tool_call_id:"reused",tool_name:"read_file",status:"succeeded"}),"run")
assert.ok(body(corrected).includes("corrected-1|live-2"))
assert.equal(corrected.pane.tools[`${segment(1).id}:tool:reused`].output,"complete-1")
assert.equal(Object.keys(corrected.pane.tools).length,100)
assert.equal(corrected.segments[segment(1).id].canonicalDraft,undefined)

let sparse=projectConversationOutputEvent(undefined,event(0,"model.text.delta","zero"),"run")
sparse=projectConversationOutputEvent(sparse,event(2,"model.text.delta","two"),"run")
sparse=projectConversationOutputEvent(sparse,event(1,"assistant.snapshot","one",{canonical_reconciliation:true,canonical_message_seq:2,transcript_segment_complete:true}),"run")
assert.equal(body(sparse),"zero|one|two","a wholly missing segment is inserted by fixed runtime order")

// Real fallback rows carry canonical_source_message_id, no synthetic occurrence.
const fallbackPage = n => mapConversationMessagesToEntries(canonical(n).map((m,index)=>({...m,metadata_json:{...m.metadata_json,
  transcript_segment:undefined,canonical_source_message_id:index===0?`source-${n}`:`result-${n}`}})))
const fallbacks=reduceConversationTimeline(fallbackPage(2),{type:"prepend-history",entries:fallbackPage(1)})[0]
assert.equal(Object.keys(fallbacks.pane.tools).length,2)
assert.deepEqual(Object.values(fallbacks.pane.tools).map(t=>t.output),["result-1","result-2"])

// A single run can have both raw fallback and segmented canonical pages.
let mixedPages = mapConversationMessagesToEntries(canonical(3))
for (const n of [2,1,1]) mixedPages = reduceConversationTimeline(mixedPages,{type:"prepend-history",entries:fallbackPage(n)})
assert.deepEqual(Object.values(mixedPages[0].pane.tools).map(t=>t.output),["result-1","result-2","result-3"])
assert.equal(body(mixedPages[0]),"canonical-1|canonical-2|canonical-3")
assert.equal(mixedPages[0].canonicalMessageSeqEnd,8)

// Refresh fetches just the original mixed tail without resetting the older cursor.
const mixedTail = () => mapConversationMessagesToEntries([...fallbackPage(2)[0].historyMessages,...canonical(3)])
let refreshed = reduceConversationTimeline(mixedTail(),{type:"prepend-history",entries:fallbackPage(1)})
for (let i=0;i<2;i++) {
  refreshed = reduceConversationTimeline(refreshed,{type:"canonical-patch",entries:mixedTail()})
  assert.equal(body(refreshed[0]),body(mixedPages[0]))
  assert.deepEqual(Object.values(refreshed[0].pane.tools).map(t=>t.output),["result-1","result-2","result-3"])
  assert.equal(refreshed[0].canonicalMessageSeqEnd,8)
}

let needEntry=projectConversationOutputEvent(undefined,event(1,"tool.call.completed","",{tool_call_id:"ask",tool_name:"request_user_input",full_arguments:"{}"}),"run")
const need={needId:"ask",runId:"run",sessionKey:null,questions:[]}
needEntry=projectConversationUserInputNeed(needEntry,event(1,"tool.result","",{tool_call_id:"ask",tool_name:"request_user_input",status:"succeeded"}),need)
assert.equal(Object.keys(needEntry.pane.tools).length,1)
assert.equal(Object.values(needEntry.pane.tools)[0].needId,"ask")
needEntry=projectConversationOutputEvent(needEntry,event(2,"model.text.delta","after"),"run")
assert.equal(Object.values(needEntry.pane.tools)[0].needId,"ask","next segment cannot discard need projection")
assert.equal(mergeAssistantDeltaEvents(event(1,"model.text.delta","a"),event(2,"model.text.delta","b")),null)
console.log("chat segment handoff checks passed")

// A single need accounts for a batch of independently settled calls. Loading a
// preceding segment at the same reply anchor preserves both the batch and card.
const approvalBatch = record(190,"tool_call","Requesting approval",42,{
  tool_calls:["a","b"].map(id=>({id,name:"read_file",input:{path:id}}))})
const approvalResults = ["a","b"].map((id,index)=>({...record(190,"tool_result",`not started: ${id}`,43+index,{
  tool_call_id:id,tool_name:"read_file",settlement_status:"not_started",
  ...(index === 0 ? {blocking_need:{kind:"approval",need_id:"batch",payload:{action:"read",batch_size:2}}} : {}),
}),id:`result-${id}`}))
const toolOnly = mapConversationMessagesToEntries([{ ...approvalBatch, content: "" }, ...approvalResults])
const [approvalStep] = projectChatApprovals(toolOnly, new Map()).rows
assert.equal(approvalStep.pane.blockOrder.length, 0)
const recovered = [1, 2].map(attempt => ({ run_id: "run", epoch: 1, turn: 190, attempt,
  status: attempt === 1 ? "failed" : "completed" }))
const approvalItems = projectAssistantProcessItems(approvalStep, [], [], indexModelAttempts(recovered))
assert.deepEqual(approvalItems.map(item => item.modelRetry), [recovered],
  "a tool-only retry remains visible once above its approval card")
const approvalRows = mapConversationMessagesToEntries([approvalBatch,...approvalResults])
const withEarlierSegment = reduceConversationTimeline(approvalRows,{type:"prepend-history",
  entries:mapConversationMessagesToEntries([record(189,"output","Earlier step",41,{})])})
for (const entries of [approvalRows,withEarlierSegment]) {
  assert.deepEqual(entries.map(entry=>entry.role),["assistant","approval"])
  assert.deepEqual(Object.values(entries[0].pane.tools).map(tool=>tool.output),["not started: a","not started: b"])
  assert.equal(entries[1].needId,"batch")
}
assert.ok(withEarlierSegment[0].segments[segment(189).id])

// Only the dialogue rolls the matching request, unstarted batch and user
// receipt into one row. The anchor and trace still own all original records.
const visibleToolIds = entry => entry.pane.blockOrder.map(id => entry.pane.blocks[id])
  .filter(block => block.type === "tool").map(block => block.toolId)
const receipt = { ...record(190, "input", "Approval receipt", 45, {
  human_resolution: {kind:"approval", need_id:"batch", approved:true},
}), role:"user", timeline_seq:45, timeline_unit_id:"message:approved" }
const receiptPage = mapConversationMessagesToEntries([receipt])
assert.equal(projectChatApprovals(receiptPage,new Map()).rows[0], receiptPage[0], "a receipt on its own page remains visible")
const decisionRows = reduceConversationTimeline(receiptPage, {type:"prepend-history", entries:approvalRows})
const owners = new Map()
const decisions = projectChatApprovals(decisionRows, owners)
assert.deepEqual(decisions.rows.map(entry => entry.role), ["assistant", "approval"])
assert.equal(decisions.rows[1].status,"approved")
assert.equal(owners.get("message:approved"),decisions.rows[1].id)
assert.equal(decisions.toolsByApproval.get(decisions.rows[1].id).length,2)
assert.equal(visibleToolIds(decisions.rows[0]).length,0)
assert.equal(visibleToolIds(decisionRows[0]).length,2)
assert.equal(decisionRows[2].humanInputResponse.needId,"batch")
const traceCells = trajectoryTurns(decisionRows, String, String).flatMap(turn => turn.groups.flatMap(group => group.cells))
assert.equal(traceCells.filter(cell => cell.status?.state === "not_started").length,2)
assert.ok(traceCells.some(cell => cell.inputDetail === "Approval receipt"))
for (const change of [{runId:"other"}, {needId:"other"}, {kind:"user_input"}, {approved:false}]) {
  const response = { ...receiptPage[0], humanInputResponse:{...receiptPage[0].humanInputResponse,...change} }
  assert.ok(projectChatApprovals([...decisions.rows, response],new Map()).rows.includes(response))
}
const refusal = {...receipt,metadata_json:{human_resolution:{kind:"approval",need_id:"batch",approved:false}}}
const denied = projectChatApprovals(mapConversationMessagesToEntries([approvalBatch,...approvalResults,refusal]),new Map())
assert.deepEqual(denied.rows.map(entry=>entry.role),["assistant","approval"])
assert.equal(denied.rows[1].status,"rejected","the refusal is visible even without an execution result")
const incomplete = projectChatApprovals(mapConversationMessagesToEntries([approvalBatch,approvalResults[0]]),new Map())
assert.deepEqual(visibleToolIds(incomplete.rows[0]),[segment(190).id+":tool:b"],"the pending peer is not yet an approval result")
const malformed = mapConversationMessagesToEntries([{...receipt,metadata_json:{human_resolution:{kind:"approval",need_id:"batch"}}}])
assert.equal(malformed[0].humanInputResponse,undefined,"an incomplete decision cannot mark the request rejected")
const planApproval = {...decisions.rows[1], action:"plan_review"}
assert.equal(projectChatApprovals([planApproval,...receiptPage],new Map()).rows.length,2)
const earlierTool = record(189,"tool_call","",40,{tool_calls:[{id:"a",name:"read_file",input:{path:"a"}}]})
const earlierResult = record(189,"tool_result","not started: a",41,{tool_name:"read_file",tool_call_id:"a",settlement_status:"not_started"})
const laterTool = record(191,"tool_call","",46,{tool_calls:earlierTool.metadata_json.tool_calls})
const laterResult = record(191,"tool_result","Actual failure",47,{tool_name:"read_file",tool_call_id:"a",settlement_status:"failed"})
const repeated = mapConversationMessagesToEntries([earlierTool,earlierResult,approvalBatch,...approvalResults,laterTool,laterResult])
const repeatedView = projectChatApprovals(repeated,new Map()).rows[0]
assert.deepEqual(visibleToolIds(repeatedView),[segment(189).id+":tool:a",segment(191).id+":tool:a"],
  "unrelated unstarted and failed occurrences with the same protocol ID remain visible")
const unproven = mapConversationMessagesToEntries([approvalBatch,...approvalResults.map(result=>({...result,
  content:JSON.stringify({blocking_need:approvalResults[0].metadata_json.blocking_need}),
  metadata_json:{...result.metadata_json,blocking_need:undefined}}))])
assert.equal(visibleToolIds(projectChatApprovals(unproven,new Map()).rows[0]).length,2,"raw output is not an approval association")
assert.ok(!unproven.some(entry=>entry.role==="approval"),"raw tool output cannot request approval")
const exampleNeed = JSON.stringify({pending_need:approvalResults[0].metadata_json.blocking_need})
assert.deepEqual(mapConversationMessagesToEntries([record(191,"output",exampleNeed,48)]).map(entry=>entry.role),["assistant"])
for (const type of ["tool.result","assistant.delta"]) assert.equal(approvalNeedFromEvent(event(191,type,exampleNeed)),null)
assert.equal(approvalNeedFromEvent(event(191,"run.awaiting_human",exampleNeed))?.needId,"batch")
assert.equal(hasOriginalApprovalTarget("mcp_demo_ping","{}","{}"),true,"a direct zero-argument call has no routing envelope")
for (const action of ["tools","capability.call_mcp_tool"]) assert.equal(hasOriginalApprovalTarget(action,"{}","{}"),false)
for (const provider_id of ["","sandbox-mcp"]) {
  const args = { provider_id, server_id:"demo", tool_name:"ping", arguments:{} }
  const bridge = "capability.call_mcp_tool"
  assert.equal(hasOriginalApprovalTarget(bridge,JSON.stringify(args),"{}"),!!provider_id)
  assert.equal(hasOriginalApprovalTarget("tools",JSON.stringify({command:"call",name:bridge,arguments:args}),"{}"),!!provider_id)
}

// Expanded production canonical calls repeat metadata, not the assistant body.
const parallel = ["a","b"].map((id,index)=>({...record(200,"tool_call","",401,{
  canonical_message_seq:401,transcript_occurrence_id:id,tool_call_id:id,tool_name:"read_file",
  canonical_message:{content:"parallel-body",tool_calls:[{id:"a",name:"read_file",input:{}},{id:"b",name:"read_file",input:{}}]},
}),id:`expanded-${index}`}))
const parallelEntry=mapConversationMessagesToEntries(parallel).find(e=>e.role==="assistant")
assert.equal(body(parallelEntry),"parallel-body")
assert.equal(Object.keys(parallelEntry.pane.tools).length,2)

// A reused protocol ID never transfers a blocking need to an earlier tool.
let reusedQuestion
const needFact={kind:"user_input",need_id:"reused",questions:[{id:"q",question:"Pick",options:[]}]}
for (const turn of [300,301]) {
 const metadata={tool_call_id:"reused",tool_name:turn===300?"exec_command":"request_user_input",full_arguments:turn===300?'{"command":"ls"}':'{"questions":[]}',status:"succeeded"}
 reusedQuestion=projectConversationOutputEvent(reusedQuestion,event(turn,"tool.call.completed","",metadata),"run")
 reusedQuestion=projectConversationOutputEvent(reusedQuestion,event(turn,"tool.result","done",{...metadata,...(turn===301?{blocking_need:needFact}:{})}),"run")
}
const activeNeed={needId:"reused",questions:needFact.questions,runId:"run",sessionKey:null}
const lifeEvent={...event(301,"run.awaiting_human","",{pending_need:needFact}),metadata:{pending_need:needFact}}
const withNeed=projectConversationUserInputNeed(reusedQuestion,lifeEvent,activeNeed)
const restoredNeed=reconcilePendingUserInput([reusedQuestion],activeNeed)[0]
for (const entry of [withNeed,restoredNeed]) {
 assert.equal(entry.pane.tools[`${segment(300).id}:tool:reused`].name,"exec_command")
 assert.equal(entry.pane.tools[`${segment(300).id}:tool:reused`].status,"succeeded")
 assert.equal(entry.pane.tools[`${segment(301).id}:tool:reused`].status,"waiting")
 assert.equal(entry.segments[segment(301).id].pane.tools[`${segment(301).id}:tool:reused`].status,"waiting")
 assert.equal(Object.keys(entry.pane.tools).length,2)
}

// Native chat images use the same segment/canonical handoff as text and tools.
const image = { workspace_id:"00000000-0000-0000-0000-000000000001", object_id:"00000000-0000-0000-0000-000000000002", version_id:"00000000-0000-0000-0000-000000000003", mime_type:"image/png",width:1,height:1,size_bytes:5 }
const paneImages = entry => Object.values(entry.pane.blocks).flatMap(block=>block.type==="text"?block.images??[]:[])
let imageLive=projectConversationOutputEvent(undefined,event(0,"model.images","",{images:[image]}),"run")
imageLive=projectConversationOutputEvent(imageLive,event(0,"model.images","",{images:[image]}),"run")
imageLive=projectConversationOutputEvent(imageLive,event(0,"model.text.delta","edited"),"run")
assert.deepEqual(paneImages(imageLive),[image],"repeated image event is one attachment, not a second output")
assert.equal(body(imageLive),"edited")
imageLive=projectConversationOutputEvent(imageLive,event(0,"assistant.snapshot","edited",{images:[image],canonical_reconciliation:true,canonical_message_seq:2,transcript_segment_complete:true}),"run")
assert.deepEqual(paneImages(imageLive),[image],"canonical handoff preserves one image")
const imageHistory=mapConversationMessagesToEntries([record(0,"output","edited",2,{images:[image]})])[0]
assert.deepEqual(paneImages(imageHistory),paneImages(imageLive),"refresh/history use the same image reference")
const imageOutput={...record(0,"output","",2,{images:[image]}),run_status:"completed"}
const imageOnly=mapConversationMessagesToEntries([imageOutput])[0]
assert.deepEqual(paneImages(imageOnly),[image],"image-only assistant output is not dropped")
assert.equal(body(imageOnly),"")
assert.equal(hasAssistantReply(imageOnly),true)
assert.equal(assistantCanonicalReply(imageOnly)?.messageSeq,2)
const withTool=mapConversationMessagesToEntries([record(0,"tool_call","",3,{images:[image],tool_calls:[{id:"inspect",name:"read_file",input:{}}]}),record(0,"tool_result","result",4,{tool_call_id:"inspect",tool_name:"read_file"})])[0]
assert.deepEqual(paneImages(withTool),[image],"image accompanying assistant tool calls belongs to assistant output")
assert.ok(Object.values(withTool.pane.tools).every(tool=>!tool.images?.length),"assistant image is not copied into tool cards")

// Durable answers resolve the root, every segment, child pane and a partial canonical draft.
const { reconcileHumanInputAnswers } = await import("../src/features/chat/model/human-input-timeline.ts")
const { mergeAssistantSegments, updateAssistantSegment } = await import("../src/features/chat/model/assistant-segments.ts")
const questionKey=`${segment(301).id}:tool:reused`
const withDraft={...withNeed,segments:{...withNeed.segments,[segment(301).id]:{...withNeed.segments[segment(301).id],canonicalDraft:withNeed.segments[segment(301).id]}}}
const answered=reconcileHumanInputAnswers([withDraft,{id:"durable-answer",role:"user",content:"go",timelineSeq:900,humanInputResponse:{runId:"run",needId:"reused"}}])[0]
for (const pane of [answered.pane,answered.segments[segment(301).id].pane,answered.segments[segment(301).id].canonicalDraft.pane]) {
 assert.equal(pane.tools[questionKey].status,"succeeded")
 assert.equal(pane.tools[questionKey].responseMessageId,"durable-answer")
}
assert.equal(answered.pane.tools[`${segment(300).id}:tool:reused`].responseMessageId,undefined,"an earlier tool reusing the protocol ID does not own the answer")
const lateFragment={...withNeed.segments[segment(301).id],canonicalMessageSeqEnd:999}
for (const entry of [updateAssistantSegment(answered,segment(301).id,lateFragment),mergeAssistantSegments(answered,{...withNeed,segments:{[segment(301).id]:lateFragment}})]) {
 assert.equal(entry.pane.tools[questionKey].status,"succeeded")
 assert.equal(entry.segments[segment(301).id].pane.tools[questionKey].responseMessageId,"durable-answer")
}
const approvalEntries=reconcileHumanInputAnswers([
 {id:"approval-run:A",role:"approval",needId:"A",runId:"run",action:"write",status:"pending"},
 {id:"approval-receipt",role:"user",content:"Approved",timelineSeq:1000,humanInputResponse:{runId:"run",needId:"A",kind:"approval",approved:true}},
])
assert.equal(approvalEntries[0].status,"approved","a canonical decision owns historical approval status")

// Retry persistence can assign a newer seq to older process events after handoff.
const coveredBefore = corrected.segments[segment(1).id]
for (const [kind, content, extra] of [
 ["model.text.delta", "late body", {}],
 ["model.reasoning.delta", "late reasoning", {}],
 ["tool.call.completed", "", {tool_call_id:"late",tool_name:"read_file",full_arguments:"{}"}],
 ["tool.result", "late result", {tool_call_id:"late",tool_name:"read_file",status:"succeeded"}],
]) {
 const incoming=event(1,kind,content,extra)
 const next=projectConversationOutputEvent(corrected,incoming,"run")
 assert.equal(next.segments[segment(1).id],coveredBefore,"late process cannot reopen a complete canonical segment")
 assert.equal(next.pane,corrected.pane,"covered retries cannot mutate rendered output")
 assert.equal(next.eventCoverage,incoming.seq,"ignored process still advances observed event coverage")
 corrected=next
}
let resumed=projectConversationOutputEvent(corrected,event(101,"model.text.delta","new epoch"),"run")
assert.ok(body(resumed).endsWith("new epoch"),"new segment remains writable after previous handoff")
const inProgress=projectConversationOutputEvent(undefined,event(102,"tool.call.completed","",{
 canonical_reconciliation:true,canonical_message_seq:900,tool_call_id:"pending",tool_name:"read_file",
 canonical_message:{content:"draft",tool_calls:[{id:"pending",name:"read_file",input:{}}]},
}),"run")
const continued=projectConversationOutputEvent(inProgress,event(102,"model.text.delta","still live"),"run")
assert.ok(body(continued).includes("still live"),"incomplete canonical draft cannot suppress live process")

// Reproduce production lifecycle interleaving without private conversation data.
const { processCompletionEvents } = await import("./process-completion-events.mjs")
const { hasCompletedAssistantReply, finalAssistantBlockIds } = await import("../src/features/chat/model/assistant-process.ts")
const { finalizePane } = await import("../src/features/chat/chat-pane-state.ts")
let completedLive
for (const incoming of processCompletionEvents()) completedLive=projectConversationOutputEvent(completedLive,incoming,"refresh-run")
completedLive={...completedLive,status:"done",runStatus:"completed",pane:finalizePane(completedLive.pane)}
assert.equal(completedLive.segments.unattributed,undefined,"empty lifecycle events must not create an uncovered output segment")
assert.equal(Object.keys(completedLive.segments).length,3)
assert.equal(hasCompletedAssistantReply(completedLive),true,"live canonical handoff can collapse without rebuilding from history")
assert.equal(finalAssistantBlockIds(completedLive).size,1)

// No event-name whitelist: preserve real output and parser state even without
// segment identity, including metadata-only native/plugin/subagent projections.
const baseEvent={run_id:"refresh-run",seq:1000,stream:"chat",phase:"model",scope:"main",content:"",metadata:{}}
const emptyLifecycle=projectConversationOutputEvent(completedLive,{...baseEvent,event:"agent.process"},"refresh-run")
assert.equal(emptyLifecycle.segments,completedLive.segments)
assert.equal(emptyLifecycle.pane,completedLive.pane)
assert.equal(emptyLifecycle.eventCoverage,1000,"no-op lifecycle still advances coverage")
for (const incoming of [
 {...baseEvent,event:"model.text.delta",content:"unattributed body"},
 {...baseEvent,event:"model.reasoning.delta",content:"unattributed reasoning"},
 {...baseEvent,event:"model.text.delta",content:"<thi"},
 {...baseEvent,event:"model.stream.other",metadata:{assistant_phase:"commentary"}},
 {...baseEvent,event:"model.images",metadata:{images:[image]}},
 {...baseEvent,event:"tool.call.started",metadata:{tool_call_id:"unknown",tool_name:"workspace"}},
 {...baseEvent,event:"plugin.update",metadata:{web_view:{schemaVersion:1,pluginId:"custom",renderer:"text",nodeId:"unattributed-plugin",status:"settled",payload:{content:"plugin"},fallback:{title:"Plugin"}}}},
 {...baseEvent,event:"subagent.started",scope:"sub",metadata:{subagent_id:"child",subagent_name:"Child"}},
 {...baseEvent,event:"future.event",content:"future event content"},
]) {
 const retained=projectConversationOutputEvent(completedLive,incoming,"refresh-run")
 assert.ok(retained.segments.unattributed,`${incoming.event} has meaningful projection state`)
 assert.equal(hasCompletedAssistantReply({...retained,status:"done"}),false,"real uncovered state must continue to block consolidation")
}
let tagged=projectConversationOutputEvent(completedLive,{...baseEvent,event:"model.text.delta",content:"<thi"},"refresh-run")
assert.equal(tagged.segments.unattributed.pane.pendingTagBuffer,"<thi")
tagged=projectConversationOutputEvent(tagged,{...baseEvent,seq:1001,event:"agent.process"},"refresh-run")
tagged=projectConversationOutputEvent(tagged,{...baseEvent,seq:1002,event:"model.text.delta",content:"nk>preserved</think>"},"refresh-run")
assert.ok(Object.values(tagged.pane.blocks).some(block=>block.type==="think" && block.content==="preserved"),"no-op lifecycle cannot discard split-tag parsing state")
console.log("live completion with lifecycle interleaving and unattributed projection checks passed")
