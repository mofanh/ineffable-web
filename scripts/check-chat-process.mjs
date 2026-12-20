import assert from "node:assert/strict"
import { projectChatApprovals } from "../src/features/chat/model/chat-approval-rows.ts"
import { mapConversationMessagesToEntries } from "../src/features/chat/model/chat-history.ts"
import { projectConversationOutputEvent } from "../src/features/chat/runtime/conversation-event-projector.ts"
import { assistantCanonicalReply, hasCompletedAssistantReply, assistantAnswerText, projectAssistantProcessLayout } from "../src/features/chat/model/assistant-process.ts"
import { WebNodeProjectionCache } from "../src/features/chat/runtime/web-node-projection.ts"
import { processRanges, withProcessRows } from "../src/features/chat/model/history-process.ts"
import { projectAssistantProcessItems } from "../src/features/chat/model/assistant-process.ts"
import { hasCanonicalAssistantHandoff, projectAcceptedRunStatus, reduceConversationTimeline } from "../src/features/chat/model/conversation-entry-reconciliation.ts"
import { getToolCallPresentation } from "../src/features/chat/model/tool-call-presentation.ts"
import { chatWindowEntries } from "../src/features/chat/model/context-records.ts"
import { readEarlierMessages } from "../src/features/chat/runtime/earlier-messages.ts"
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
// A foreground command returns a running observation. Two later terminal
// observations share the execution identity, even across a history boundary.
const observation = (turn, id, state) => {
  const name = turn === 1 ? "exec_command" : "terminal"
  const call = { id: "cmd-" + turn, name, input: turn === 1 ? { command: "pwd" } : { command: "read" } }
  const row = { ...message(turn), timeline_seq: 1, content: "" }
  const meta = { ...row.metadata_json, transcript_segment: segment(turn) }
  return [
    { ...row, message_type:"tool_call", canonical_seq:turn*2-1, content:turn===1?"Checking the project":"",
      metadata_json:{...meta,assistant_phase:"commentary",tool_calls:[call]} },
    { ...row, role:"tool", message_type:"tool_result", id:"r-"+turn, canonical_seq:turn*2,
      content:JSON.stringify({status:state==="completed"?"exited":state,stdout:"chunk "+turn}),
      metadata_json:{...meta,tool_call_id:call.id,tool_name:name,settlement_status:"succeeded",
        tool_operation:{status:state,execution_identity:id}} },
  ]
}
const head = observation(1,"session-a","running")
const observing = observation(2,"session-a","running")
const done = observation(3,"session-a","completed")
const answer = {...message(4,"final_answer"),timeline_seq:1,canonical_seq:7}
// A run may finish only after one or more approval receipts. Keep each
// canonical boundary and project the earlier process even on a page prepend.
{
  const after = (row, seq) => ({...row, timeline_unit_id:"run:process-run:anchor:"+(seq+1), timeline_seq:seq+1,
    metadata_json:{...row.metadata_json,response_to_message_id:"receipt-"+seq,response_to_message_seq:seq}})
  const approval = turn => {
    const [call, result] = observation(turn,"ignored","completed")
    const need_id = "need-"+turn
    const seq = turn*2+1
    const {tool_call_id,tool_name,transcript_segment} = result.metadata_json
    return [call,{...result,metadata_json:{tool_call_id,tool_name,transcript_segment,settlement_status:"not_started",
      blocking_need:{kind:"approval",need_id,payload:{action:"tools",batch_size:1}}}},
    {...message(turn),id:"receipt-"+seq,role:"user",message_type:"input",canonical_seq:seq,timeline_seq:seq,
      timeline_unit_id:"message:receipt-"+seq,metadata_json:{human_resolution:{kind:"approval",need_id,approved:true}}}]
  }
  const [request,placeholder,receipt] = approval(4)
  const prefix = [...head,...observing,...done,request,placeholder]
  const final = after({...message(5,"final_answer"),canonical_seq:10},9)
  const present = entries => projectChatApprovals(entries,new Map()).rows
  const process = row => projectAssistantProcessLayout(row,cache.project(row.pane,
    {streaming:false,canRespondToUserInput:false}),()=>true)
  const map = mapConversationMessagesToEntries
  const prepend = (entries,records) => reduceConversationTimeline(entries,{type:"prepend-history",entries:map(records)})
  const compact = { ...placeholder, role:"assistant", message_type:"process_summary", content:"",
    metadata_json:{transcript_segment:segment(4),history_first_seq:1,
      blocking_need:{...placeholder.metadata_json.blocking_need,first_result_seq:8}} }
  const [summary,card] = present(map([compact,receipt,final]))
  assert.equal(card.status,"approved")
  assert.deepEqual([card.historyBatch.from,card.historyBatch.through],[7,8])
  const replayedBatch={...compact,canonical_seq:null,metadata_json:{...compact.metadata_json,
    history_replay_run:compact.run_id,history_position:4,blocking_need:{...compact.metadata_json.blocking_need,
      first_result_seq:3,payload:{batch_size:2}}}}
  const replayedCard=map([replayedBatch,receipt,final]).find(row=>row.role==="approval")
  assert.deepEqual([replayedCard.historyBatch.from,replayedCard.historyBatch.through],[1,4])
  const expanded = new Map([[compact.id,prefix]])
  assert.equal(process(withProcessRows(summary,expanded,true)).turnGroup.nodeIds.size,4)
  assert.equal(Object.keys(withProcessRows(summary,expanded).pane.tools).length,4,"trajectory keeps the original request")
  const question = { ...request,metadata_json:{...request.metadata_json,tool_calls:[{id:"question",name:"request_user_input",input:{}}]} }
  const questionResult = {...placeholder,metadata_json:{...placeholder.metadata_json,tool_call_id:"question",
    blocking_need:{kind:"user_input",need_id:"user-input:authoritative-need"}}}
  const answer = {...receipt,metadata_json:{human_resolution:{kind:"user_input",need_id:"user-input:authoritative-need"}}}
  const [asked] = map([{...compact,metadata_json:{transcript_segment:segment(4),history_first_seq:7}},answer,final])
  const replied = withProcessRows(asked,new Map([[compact.id,[question,questionResult]]]),true)
  assert.equal(Object.values(replied.pane.tools)[0].responseMessageId,"message:receipt-9")
  const tail = map([receipt,final])
  const waiting = prepend(tail,[request,placeholder])
  assert.equal(process(present(waiting)[0]).consolidated,false,"no empty heading for an approval-only placeholder")
  for (const entries of [map([...prefix,receipt,final]),prepend(waiting,[...head,...observing,...done])]) {
    const [before,card,reply] = present(entries)
    assert.equal(card.status,"approved")
    assert.equal(process(before).turnGroup.nodeIds.size,4,"settled tools and commentary before approval collapse together")
    assert.equal(hasCompletedAssistantReply(before),false)
    assert.equal(assistantCanonicalReply(before),undefined)
    assert.equal(assistantCanonicalReply(reply).messageSeq,10)
    assert.equal(entries[0].approvalProcess,undefined,"projection does not mutate history")
    for (const runStatus of ["streaming","awaiting_human","suspended","failed"]) {
      assert.equal(process(present(entries.map(row=>({...row,runStatus})))[0]).consolidated,false)
    }
    for (const index of [0,entries.length-1]) {
      const draft = entries.with(index,{...entries[index],segments:{...entries[index].segments,live:{pane:{tools:{}},canonicalDraft:{}}}})
      assert.equal(process(present(draft)[0]).consolidated,false,"both sides require canonical coverage")
    }
  }
  for(const suffix of [[],[receipt],[final],[receipt,after(final,10)],
    [receipt,{...final,run_id:"other"}],[receipt,{...final,metadata_json:{...final.metadata_json,response_to_message_id:"stale"}}],
    [receipt,{...final,metadata_json:{...final.metadata_json,assistant_phase:"commentary"}}],
    [{...receipt,metadata_json:{human_resolution:{...receipt.metadata_json.human_resolution,approved:false}}},final]]) {
    assert.equal(process(present(map([...prefix,...suffix]))[0]).consolidated,false,"require exact approval, receipt and answer")
  }
  for (const phase of [undefined,"partial_answer"]) {
    const note = {...request,content:"Still working",metadata_json:{...request.metadata_json,assistant_phase:phase}}
    const before = [...head,...done,note,placeholder,receipt]
    assert.equal(process(present(map(before))[0]).consolidated,false,
      "unmarked or partial prose on the approval request cannot confirm completion")
    const confirmed = present(map([...before,final]))[0]
    const view = cache.project(confirmed.pane,{streaming:false,canRespondToUserInput:false})
    const group = process(confirmed).turnGroup
    const visible = view.filter(node=>!group.nodeIds.has(node.nodeId))
    assert.deepEqual(visible.map(node=>node.payload.content),["Still working"],"preserve independent prose")
    assert.equal(process(present(map([note,placeholder,receipt,final]))[0]).consolidated,false,
      "no empty disclosure above standalone prose")
  }
  const partial = present(map([...head,request,placeholder,receipt,final]))
  assert.equal(process(partial[0]).consolidated,false,"a still-running operation and its explanation stay visible")
  const [call2,result2,receipt2] = approval(6)
  const chain = present(map([...prefix,receipt,after(call2,9),after(result2,9),receipt2,
    after({...message(7,"final_answer"),canonical_seq:14},13)]))
  assert.equal(process(chain[0]).turnGroup.nodeIds.size,4,"follow consecutive approvals back to the first request")
  assert.equal(process(chain[2]).consolidated,false,"a second placeholder alone has no heading")
}

const checkCommand = entry => {
  const view = cache.project(entry.pane,{streaming:false,canRespondToUserInput:false})
  const layout = projectAssistantProcessLayout(entry,view,()=>true)
  const tool = view.find(node=>node.renderer==="tool").payload.tool
  const comment = view.find(node=>node.payload.content==="Checking the project")
  assert.ok(comment)
  return {view,layout,tool,comment}
}
for (const entry of [
  mapConversationMessagesToEntries([...head,...observing,...done,answer])[0],
  reduceConversationTimeline(mapConversationMessagesToEntries([...done,answer]),
    {type:"prepend-history",entries:mapConversationMessagesToEntries([...head,...observing])})[0],
]) {
  const {view,layout,tool,comment} = checkCommand(entry)
  assert.deepEqual(view.filter(n=>n.renderer==="tool").map(n=>n.payload.tool.operation.status),["completed","completed","completed"])
  assert.equal(Object.values(entry.pane.tools)[0].operation.status,"running","raw observation remains available")
  assert.equal(getToolCallPresentation(tool).terminalCommand.result.stdout,"chunk 1")
  assert.equal(getToolCallPresentation(tool).terminalCommand.result.status,"completed")
  assert.ok(layout.turnGroup.nodeIds.has(comment.nodeId))
  assert.equal(layout.turnGroup.nodeIds.size,4)
  assert.equal(layout.membership.has(comment.nodeId),false,"turn expansion reveals the purpose above the subgroup")
  assert.equal(assistantAnswerText(entry),"body-4")
}
for (const tail of [[], observation(3,"different","completed"), observation(3,"session-a","unknown"),
  observation(3,"session-a","save_pending"),observation(3,"session-a","no_operation")]) {
  const {view,layout,tool,comment}=checkCommand(mapConversationMessagesToEntries([...head,...tail,answer])[0])
  assert.equal(tool.operation.status,"running")
  assert.ok(!layout.turnGroup?.nodeIds.has(comment.nodeId))
  assert.ok(!layout.membership.has(view.find(n=>n.renderer==="tool").nodeId))
}
// The gateway may repeat anchors. Only the next cursor proves where to resume.
const earlierPage = (before, options = {}) => ({messages:stoppedSteps[0],
  page:{has_older:true,before,payload_bytes:500_000,...options}})
const accepted = []
const walk = {
  before:"a",snapshot:()=>({rows:[stoppedWhole],folded:new Map([[stoppedWhole.timelineUnitId,0]])}),
  reveal:()=>assert.fail("no new row"),
  current:()=>true,progress:()=>{},accept:(_page,_entries,cursor)=>accepted.push(cursor),
}
await assert.rejects(readEarlierMessages({...walk,read:async cursor=>earlierPage(cursor==="a"?"b":"a")}),/cursor/)
assert.deepEqual(accepted,["b"])
let current = true
assert.equal(await readEarlierMessages({...walk,current:()=>current,read:async()=>{current=false;return earlierPage("c")}}),false)
assert.deepEqual(accepted,["b"],"a switched view cannot accept or advance a page")
await readEarlierMessages({...walk,read:async()=>earlierPage("d",{oversized_unit:true})})
await readEarlierMessages({...walk,snapshot:()=>({rows:[stoppedWhole],folded:new Map()}),read:async()=>earlierPage("e")})
assert.deepEqual(accepted,["b","d","e"],"oversized units and expanded processes each stop after one page")
accepted.length = 0
await readEarlierMessages({...walk,read:async()=>earlierPage(String(accepted.length))})
assert.equal(accepted.length,64,"a click never chases an unbounded folded prefix")
accepted.length = 0
await readEarlierMessages({...walk,read:async()=>earlierPage("f"),snapshot:()=>({
  rows:[stoppedWhole],folded:new Map([[stoppedWhole.timelineUnitId,accepted.length]]),
})})
assert.deepEqual(accepted,["f"],"stop if a new visible detail appears in the same collapsed turn")
const context = Array.from({length:100},(_,seq)=>({role:"system",id:"rec-"+seq,
  contextRecord:{id:String(seq),kind:"injection",run_id:history.runId,anchor_message_seq:0,seq}}))
const first = {role:"user",id:"question"}
const window = chatWindowEntries([{role:"user",id:"older"},first,...context,history],2)
assert.deepEqual(window,[first,...context,history],"attached context does not consume visible window slots")
console.log("chat process semantics and canonical handoff checks passed")

// A long answer reopens with a single locator. Manual expansion and the
// trajectory must use the same canonical batch identities as the full page.
{
  const marker = { ...pagedSteps.at(-1)[1], role:"assistant", message_type:"process_summary", content:"",
    metadata_json:{transcript_segment:pagedSteps.at(-1)[1].metadata_json.transcript_segment,history_first_seq:1} }
  const [overview] = mapConversationMessagesToEntries([marker, final])
  assert.equal(fold(overview).id,whole.id)
  assert.equal(assistantAnswerText(overview),final.content)
  assert.equal(hasCanonicalAssistantHandoff([overview],{runId:overview.runId,messageSeqEnd:200}),false)
  assert.equal(Object.keys(overview.pane.tools).length,0)
  assert.equal(processRanges(overview)[0].through,200)
  const index = withProcessRows(overview,new Map([[marker.id,pagedSteps.flat()]]))
  const nodes = cache.project(index.pane,{streaming:false,canRespondToUserInput:false})
  const context = {id:"compact-id",kind:"compaction",run_id:index.runId,anchor_message_seq:0,
    seq:500,execution_epoch:0,data:{turn:51}}
  const items = projectAssistantProcessItems(index,nodes,[context])
  const layout = projectAssistantProcessLayout(index,items,()=>true)
  assert.equal(items[50].contextRecord?.id,"compact-id")
  assert.equal(layout.groups.length,2)
  assert.deepEqual(layout.groups.map(group=>processRanges(index,group.nodeIds).map(r=>[r.from,r.through])),
    [[[1,100]],[[101,200]]])
  assert.equal(assistantAnswerText(index),final.content)
  assert.equal(Object.keys(overview.pane.tools).length,0)
  const legacy = [head,observing].flat().map(row => ({...row,metadata_json:{
    ...row.metadata_json, canonical_source_message_id:row.id, transcript_segment:undefined }}))
  const oldMarker = { ...marker, id:legacy.at(-1).id, canonical_seq:4, metadata_json:{history_first_seq:1} }
  const [old] = mapConversationMessagesToEntries([oldMarker])
  const older = withProcessRows(old,new Map([[oldMarker.id,legacy]]))
  const firstTool = older.pane.blockOrder.find(id=>older.pane.blocks[id].type==="tool")
  assert.deepEqual(processRanges(older,new Set([firstTool])).map(r=>[r.from,r.through]),[[1,2]])
  const report = {...history, reportTurn:[overview,history]}
  assert.equal(processRanges(report).length,1)
  assert.equal(Object.keys(withProcessRows(report,new Map([[marker.id,pagedSteps.flat()]])).reportTurn[0].pane.tools).length,100)
  const [stopped] = mapConversationMessagesToEntries([{...marker,run_status:"cancelled",
    metadata_json:{...marker.metadata_json,history_failures:true}}])
  assert.equal(fold(stopped).hasFailures,true)
  assert.equal(assistantCanonicalReply(stopped),undefined)
  const [patched] = reduceConversationTimeline([overview],{type:"canonical-patch",entries:[projected]})
  assert.equal(patched.historyProcess.id,marker.id)
}

// A stop can have a canonical body followed by an uncommitted argument draft.
// The projection position is local to this replay, even when message_seq differs.
{
  const row = { ...message(1), canonical_seq:null, run_status:"cancelled" }
  const partial = { ...row, id:"saved-output",canonical_seq:52,content:"Partial output",
    metadata_json:{ transcript_segment:segment(1),history_position:1 } }
  const draft = { ...row, id:"draft",message_type:"tool_call_draft",content:"",
    metadata_json:{transcript_occurrence_id:"tmp",tool_call_id:"draft-call",tool_name:"workspace.read",transcript_segment:segment(2),history_position:2} }
  const marker = { ...draft,message_type:"process_summary",metadata_json:{
    ...draft.metadata_json,history_first_seq:2,history_replay_run:row.run_id} }
  const [summary] = mapConversationMessagesToEntries([partial,marker])
  assert.equal(processRanges(summary)[0].replay,row.run_id)
  const index = withProcessRows(summary,new Map([[marker.id,[draft]]]))
  const tool = index.pane.blockOrder.find(id=>index.pane.blocks[id].type==="tool")
  const [request] = processRanges(index,new Set([tool]))
  assert.deepEqual([request.from,request.through,request.replay],[2,2,row.run_id])
  const detail = withProcessRows(index,new Map([[marker.id,[{...draft,metadata_json:{...draft.metadata_json,arguments_delta:"partial arguments"}}]]]))
  assert.equal(Object.values(detail.pane.tools)[0].input,"partial arguments")
  assert.equal(detail.canonicalMessageSeqEnd,52)
}
