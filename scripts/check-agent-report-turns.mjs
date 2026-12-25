import assert from "node:assert/strict"
import { readEarlierMessages } from "../src/features/chat/runtime/earlier-messages.ts"
import { trajectoryTurns } from "../src/features/chat/model/trajectory-records.ts"
import { chatEntryIdentity } from "../src/features/chat/gateway-chat-types.ts"
import { mapConversationMessagesToEntries } from "../src/features/chat/model/chat-history.ts"
import { isAgentReportInput, needsReportSource, projectAgentReportTurns } from "../src/features/chat/model/agent-report-turns.ts"
import { bindAssistantToHumanBoundary } from "../src/features/chat/model/human-input-timeline.ts"
import { projectConversationOutputEvent } from "../src/features/chat/runtime/conversation-event-projector.ts"
import { reduceConversationTimeline } from "../src/features/chat/model/conversation-entry-reconciliation.ts"
import { contextRecordEntry, contextRecordPageEntry, projectChatContext } from "../src/features/chat/model/context-records.ts"
import { projectAssistantProcessItems, projectAssistantProcessLayout, assistantAnswerText } from "../src/features/chat/model/assistant-process.ts"
import { WebNodeProjectionCache } from "../src/features/chat/runtime/web-node-projection.ts"

const common = { conversation_id:"c", created_at:"2026-11-18T10:00:00Z", updated_at:"2026-11-18T10:00:00Z" }
const envelope = "External agent report from Codex"
function input(seq, fromAgent, kind = "guided", run = "r") {
  const id = `m${seq}`
  const progress = { message_id:id, message_seq:seq, conversation_id:"c", kind, phase:"accepted",
    run_id:run, run_state:"completed", execution_epoch:1, run_version:1,
    agent_report:fromAgent ? { task_id:"task", name:"Codex", content:`report ${seq}`, delivery_epoch:kind === "guided" ? 1 : null } : null }
  return { ...common, id, role:"user", message_type:"input", content:envelope, canonical_seq:seq, timeline_seq:seq,
    timeline_unit_id:`message:${id}`, metadata_json:{input_progress:progress} }
}
function output(seq, anchor, phase, run = "r", epoch = 1) {
  return { ...common, id:`a${seq}`, role:"assistant", message_type:"output", run_id:run, run_status:"completed",
    canonical_seq:seq, timeline_seq:anchor+1, timeline_unit_id:`run:${run}:anchor:${anchor+1}`, content:`answer ${seq}`,
    metadata_json:{ assistant_phase:phase, transcript_segment:{id:`${run}:${epoch}:${seq}`,turn:seq,execution_epoch:epoch} } }
}
const question = input(1,false,"pre_input")
const receipt = input(2,true)
const second = input(3,true)
const prefix = output(4,1,"commentary"), mid = output(5,2,"commentary"), end = output(6,3,"final_answer")
const page = messages => mapConversationMessagesToEntries(messages)
const rows = page([question,prefix,receipt,mid,second,end])
const [human,turn] = projectAgentReportTurns(rows)
assert.equal(human.content,envelope,"identical human wording stays a human message")
assert.equal(isAgentReportInput(human),false)
assert.equal(turn.reportTurn.length,5)
assert.equal(assistantAnswerText(turn),"answer 6")
const contextRow = (seq, runId, anchor, turnNumber, kind = "injection", data = {}) => contextRecordEntry({
  id: `a0000000-0000-4000-8000-${String(seq).padStart(12,"0")}`, kind, seq,
  conversation_id: "a0000000-0000-4000-8000-000000000001", run_id: runId, anchor_message_seq: anchor,
  execution_epoch: 1, data: { turn: turnNumber, sources: [{ kind: "tool_catalog" }], ...data }, summary_available: false,
})
const firstInjection = contextRow(7,"r",1,4)
const lastInjection = contextRow(8,"r",3,6)
const otherRunInjection = contextRow(9,"later",3,6)
const unmatchedAnchor = contextRow(10,"r",8,6)
const projected = projectChatContext([human, firstInjection, lastInjection, otherRunInjection, unmatchedAnchor, turn])
const turnKey = chatEntryIdentity(turn)
assert.deepEqual(projected.rows, [human, otherRunInjection, unmatchedAnchor, turn], "injection placement requires the exact run and input")
assert.equal(projected.owners.get(firstInjection.id), turnKey, "trajectory can return to the rendered owner")
assert.equal(projectChatContext([firstInjection, turn], new Map([[firstInjection.id,"context"]])).rows[0], firstInjection,
  "a standalone record currently being inspected retains its row")
const processItems = projectAssistantProcessItems(turn, new WebNodeProjectionCache().project(turn.pane,
  {streaming:false, canRespondToUserInput:false}, {order:[],records:{}}, turn.reportTurn), projected.recordsByRow.get(turnKey))
assert.deepEqual(processItems.map(item => item.contextRecord?.id ?? item.renderer),
  [firstInjection.contextRecord.id, "text", "agent-report", "text", "agent-report", lastInjection.contextRecord.id, "text"],
  "injections remain next to their own model step inside a joined report turn")
const finalAfterReport = output(6,2,"final_answer")
const autoCompaction = contextRow(11,"r",2,6,"compaction")
const followupInjection = contextRow(12,"r",2,6)
const appendContext = (entries, entry) => reduceConversationTimeline(entries,{type:"context-record",entry})
const observedRows = [followupInjection,autoCompaction].reduce(appendContext,page([question,prefix,receipt,finalAfterReport]))
assert.deepEqual(observedRows.map(entry=>entry.role),["user","assistant","user","system","system","assistant"])
const observedTurn = projectChatContext(projectAgentReportTurns(observedRows))
assert.deepEqual(observedTurn.rows.map(entry=>entry.role),["user","assistant"],
  "automatic compaction and injection before the next model step stay inside the report's parent turn")
const [, joinedAnswer] = observedTurn.rows
assert.deepEqual(joinedAnswer.reportTurn.map(part=>part.role),["assistant","agent-report","assistant"])
assert.deepEqual(observedTurn.recordsByRow.get(chatEntryIdentity(joinedAnswer)),
  [autoCompaction.contextRecord,followupInjection.contextRecord])
const joinedNodes = new WebNodeProjectionCache().project(joinedAnswer.pane,
  {streaming:false, canRespondToUserInput:false}, undefined, joinedAnswer.reportTurn)
const joinedItems = projectAssistantProcessItems(joinedAnswer, joinedNodes, observedTurn.recordsByRow.get(chatEntryIdentity(joinedAnswer)))
assert.deepEqual(joinedItems.map(item=>item.contextRecord?.id ?? item.renderer),
  ["text", "agent-report", autoCompaction.contextRecord.id, followupInjection.contextRecord.id, "text"])
const joinedLayout = projectAssistantProcessLayout(joinedAnswer, joinedItems, ()=>true)
assert.equal(joinedLayout.consolidated,true)
assert.ok(!joinedLayout.membership.has(`context-record/${autoCompaction.contextRecord.id}`),
  "folding a report turn keeps the compaction summary accessible")
assert.deepEqual(joinedLayout.membership.get(`context-record/${followupInjection.contextRecord.id}`).activities, ["context"])
const [observedTrace] = trajectoryTurns(observedTurn.rows, String, String, undefined, undefined,
  record => record.id)
const traceCells = observedTrace.groups.flatMap(group=>group.cells)
assert.deepEqual(traceCells.map(cell=>cell.previewMarkdown),
  [envelope,"answer 4","report 2",autoCompaction.contextRecord.id,followupInjection.contextRecord.id,"answer 6"])
assert.equal(traceCells[4].row,followupInjection.id,"the context retains its detail and navigation key in the trace")
const selection = new Map([[followupInjection.id,"context"]])
const focused = projectChatContext(projectAgentReportTurns(observedRows,selection),selection).rows
assert.equal(focused.at(-2),followupInjection,"an inspected context stays in its standalone position")
assert.equal(focused.at(-1),observedRows.at(-1))
const manualCompaction = contextRow(13,"r",2,6,"compaction",{manual:true})
const manual = projectChatContext(projectAgentReportTurns(appendContext(observedRows,manualCompaction))).rows
assert.ok(manual.includes(manualCompaction),"manual compaction remains a separate conversation action")
const legacyCompaction = contextRow(14,"r",1,undefined,"compaction")
assert.ok(projectChatContext([human,legacyCompaction,observedRows[1]]).rows.includes(legacyCompaction),
  "a compaction without a known step remains a separate action")

// The input anchor is shared by all steps of an ordinary multi-step reply.
const compact = contextRow(20,"r",1,7,"compaction")
const prepared = contextRow(21,"r",1,7)
function checkOrdinarySteps(messages, expected) {
  const entries = [prepared,compact,firstInjection,compact].reduce(appendContext,page([question,...messages]))
  const { rows, recordsByRow, owners } = projectChatContext(entries)
  assert.deepEqual(rows.map(entry=>entry.role),["user","assistant"])
  const answer = rows[1]
  assert.equal(owners.get(compact.id),chatEntryIdentity(answer))
  const nodes = new WebNodeProjectionCache().project(answer.pane,{streaming:false,canRespondToUserInput:false})
  const items = projectAssistantProcessItems(answer,nodes,recordsByRow.get(chatEntryIdentity(answer)))
  const order = [firstInjection.contextRecord.id,"answer 4",...expected]
  assert.deepEqual(items.map(item=>item.contextRecord?.id ?? item.payload.content),order)
  const [trace] = trajectoryTurns(entries,String,String,undefined,undefined,record=>record.id)
  assert.deepEqual(trace.groups.flatMap(group=>group.cells.map(cell=>cell.previewMarkdown)),[envelope,...order])
  return projectAssistantProcessLayout(answer,items,()=>true)
}
const markers = [compact.contextRecord.id, prepared.contextRecord.id]
const ordinary = checkOrdinarySteps([prefix,output(6,1,"commentary"),output(7,1,"final_answer")],
  ["answer 6",...markers,"answer 7"])
assert.ok(!ordinary.membership.has(`context-record/${compact.contextRecord.id}`))
assert.notEqual(ordinary.membership.get(`context-record/${firstInjection.contextRecord.id}`).id,
  ordinary.membership.get(`context-record/${prepared.contextRecord.id}`).id, "folding groups cannot span a compaction")
checkOrdinarySteps([prefix,output(8,1,"final_answer")],[...markers,"answer 8"])
for (const run_status of ["streaming","failed","cancelled","awaiting_human"]) {
  checkOrdinarySteps([{...prefix,run_status}],markers)
}
checkOrdinarySteps([prefix,output(7,1,"commentary","r",0),output(8,1,"final_answer")],
  ["answer 7",...markers,"answer 8"])
// A tool-only step can have multiple results. The next step starts after all of them.
function toolStep(turn, names) {
  const base = output(turn,1,"commentary")
  const calls = names.map(name=>({id:name,name,input:{}}))
  const { transcript_segment } = base.metadata_json
  return [{...base,canonical_seq:turn*10,content:"",message_type:"tool_call",metadata_json:{transcript_segment,tool_calls:calls}},
    ...calls.map((call,index)=>({...base,id:call.id,role:"tool",message_type:"tool_result",canonical_seq:turn*10+index+1,
      content:"ok",metadata_json:{transcript_segment,tool_name:call.name,tool_call_id:call.id,settlement_status:"succeeded"}}))]
}
const tools = projectChatContext([prepared,compact].reduce(appendContext,
  page([question,...toolStep(6,["a","b"]),...toolStep(7,["c"])])))
const toolsRow = tools.rows[1]
const toolNodes = new WebNodeProjectionCache().project(toolsRow.pane,{streaming:false,canRespondToUserInput:false})
assert.deepEqual(projectAssistantProcessItems(toolsRow,toolNodes,tools.recordsByRow.get(chatEntryIdentity(toolsRow)))
  .map(item=>item.contextRecord?.id ?? item.payload.tool.name),["a","b",...markers,"c"])
for (const record of [contextRow(22,"other",1,7,"compaction"),contextRow(23,"r",3,7,"compaction")]) {
  assert.ok(projectChatContext([human,record,observedRows[1]]).rows.includes(record),"never borrow a different run or input")
}

const secondPrefix = output(5,1,"commentary")
const secondInjection = contextRow(15,"r",1,5)
const steps = [firstInjection,secondInjection,followupInjection]
  .reduce(appendContext,page([question,prefix,secondPrefix,receipt,finalAfterReport]))
const [stepTrace] = trajectoryTurns(projectAgentReportTurns(steps),String,String,undefined,undefined,record=>record.id)
assert.deepEqual(stepTrace.groups.flatMap(group=>group.cells.map(cell=>cell.previewMarkdown)),
  [envelope,firstInjection.contextRecord.id,"answer 4",secondInjection.contextRecord.id,"answer 5",
    "report 2",followupInjection.contextRecord.id,"answer 6"],"trace orders context by model step within the same input")
const trace = list => trajectoryTurns(projectAgentReportTurns(list), String, String)
const [exchange] = trace(rows)
const contextPage = contextRecordPageEntry({ from_anchor: 0, before_anchor: 1, before_seq: 3, through_seq: 4 })
assert.deepEqual(trace([contextPage, ...rows]), [exchange], "chat's context continuation must not create a trajectory record")
assert.equal(trace(rows).length, 1)
const cells = exchange.groups.flatMap(group => group.cells)
assert.deepEqual(cells.map(cell => cell.previewMarkdown), [envelope, "answer 4", "report 2", "answer 5", "report 3", "answer 6"])
assert.deepEqual(cells.slice(1).map(cell => cell.row), Array(5).fill(chatEntryIdentity(turn)))
assert.equal(trace(page([question, input(2, false)])).length, 1, "a persisted guided input continues the same human turn")
for (const [outcome, expected] of Object.entries({ failed: "error", cancelled: "cancelled", awaiting_human: "waiting", suspended: "waiting", streaming: "running" })) {
  const record = trace(page([question, { ...prefix, run_status: outcome }]))[0].groups.at(-1).cells[0]
  assert.deepEqual(record.status, { state: expected, label: outcome }, "restored partial answer must show its actual run state")
  const preceding = trace(page([question, { ...prefix, run_status: outcome }, receipt]))[0].groups.flatMap(group => group.cells)
  assert.equal(preceding.at(-1).kind, "context")
  assert.deepEqual(preceding.find(cell => cell.kind === "message").status, record.status, "a later mailbox receipt cannot hide the authoritative run state")
}
const timedRows = page([question, { ...prefix, run_duration_ms: 4000 }, input(2, false), { ...mid, run_duration_ms: 4000 }])
const timed = trace(timedRows)[0].groups.flatMap(group => group.cells).filter(cell => cell.kind === "message")
assert.deepEqual(timed.map(cell => cell.timeSeconds), [4, null], "a run duration belongs to a single record across human input anchors")
const cache = new WebNodeProjectionCache()
const nodes = cache.project(turn.pane,{streaming:false,canRespondToUserInput:false},undefined,turn.reportTurn)
assert.deepEqual(nodes.map(n=>n.payload.content),["answer 4","report 2","answer 5","report 3","answer 6"])
assert.deepEqual(Object.keys(turn.pane.tools),[],"report receipt must not fabricate a tool call or settlement")
const layout = projectAssistantProcessLayout(turn,nodes,()=>true)
assert.equal(layout.consolidated,true)
assert.deepEqual([...layout.turnGroup.nodeIds],nodes.filter(node=>node.renderer==="agent-report").map(n=>n.nodeId))

const late = page([question,prefix,input(2,true,"pre_input","later"),output(6,2,"final_answer","later")])
assert.deepEqual(projectAgentReportTurns(late).map(e=>e.runId ?? e.role),["user","r","later"])
const guidedHuman = page([question,prefix,input(2,false),mid,second,end])
assert.deepEqual(projectAgentReportTurns(guidedHuman).map(e=>e.role),["user","assistant","user","assistant"])
assert.equal(projectAgentReportTurns(page([receipt]))[0].inputProgress.agent_report.content,"report 2")
const orphan = page([output(4,1,"commentary","other"),receipt,output(6,4,"final_answer")])
assert.equal(projectAgentReportTurns(orphan).length,3,"no adjacent-run or unproven reply-anchor inference")
const stale = page([output(4,1,"commentary","r",2),receipt,output(6,2,"final_answer","r",2)])
assert.equal(projectAgentReportTurns(stale).length,3,"a receipt cannot join another execution epoch")
const resumed = output(6,2,"final_answer","r",2)
resumed.metadata_json.response_to_message_id = receipt.id
resumed.metadata_json.response_to_message_seq = receipt.canonical_seq
assert.equal(projectAgentReportTurns(page([question,prefix,receipt,resumed])).length,2,"Finalizer can answer a previously accepted input after durable resume")
const restored = projectConversationOutputEvent(undefined,{run_id:"r",event:"assistant.snapshot",role:"assistant",scope:"main",seq:8,
  content:"restored",metadata:{...resumed.metadata_json,canonical_reconciliation:true,canonical_message_seq:6,transcript_segment_complete:true}},"r")
const withLive = [...page([question,prefix,receipt]), bindAssistantToHumanBoundary(restored,[],2)]
assert.equal(projectAgentReportTurns(withLive).length,2,"inline Finalizer handoff proves the same response owner as refreshed history")
resumed.metadata_json.response_to_message_id = question.id
assert.equal(projectAgentReportTurns(page([question,prefix,receipt,resumed])).length,3,"a later epoch needs the exact canonical input owner")
const provisional = rows.map((r,i)=>i===1 ? { ...r, segments:undefined, canonicalMessageSeqEnd:null,segmentIdentity:{execution_epoch:1,turn:1,id:"partial"} } : r)
const pendingTurn = projectAgentReportTurns(provisional).at(-1)
assert.equal(projectAssistantProcessLayout(pendingTurn,nodes,()=>true).consolidated,false)
const [inputRow] = page([receipt])
const once = reduceConversationTimeline([], {type:"input-progress",progress:inputRow.inputProgress})
const again = reduceConversationTimeline(once,{type:"input-progress",progress:{...inputRow.inputProgress,agent_report:undefined},content:envelope})
assert.equal(again.length,1)
assert.equal(again[0].inputProgress.agent_report.content,"report 2")
const old = {...inputRow.inputProgress, agent_report:undefined}
const unclassified = reduceConversationTimeline([human],{type:"input-progress",progress:old,content:envelope,awaitingReportSource:true})
assert.ok(needsReportSource(unclassified[1]))
assert.equal(bindAssistantToHumanBoundary({role:"assistant",runId:"r"},unclassified).humanInputBoundarySeq,2)
for (const expected of [inputRow.inputProgress.agent_report, null]) {
  const hydrated = reduceConversationTimeline(unclassified,{type:"pending-inputs",inputs:[],progress:[{...old,agent_report:expected}]})
  assert.ok(!needsReportSource(hydrated[1]))
  assert.equal(hydrated[1].content,envelope)
  assert.equal(isAgentReportInput(hydrated[1]),!!expected)
}
const paged = reduceConversationTimeline(rows.slice(2),{type:"prepend-history",entries:rows.slice(0,2)})
assert.deepEqual(projectAgentReportTurns(paged).at(-1).reportTurn.map(p=>p.id),turn.reportTurn.map(p=>p.id))
// Display rows can acquire a new leading report on prepend. A stopped
// disclosure stays anchored at the original tail reply throughout.
const interrupted = { ...mid, run_status:"cancelled", metadata_json:{ ...mid.metadata_json, reasoning_content:"Working" } }
const keyFor = history => {
  const entry = projectAgentReportTurns(history).at(-1)
  const items = cache.project(entry.pane,{streaming:false,canRespondToUserInput:false},undefined,entry.reportTurn)
  return projectAssistantProcessLayout(entry,items,()=>true).turnGroup.id
}
const tailHistory = page([interrupted])
const reportHistory = reduceConversationTimeline(tailHistory,{type:"prepend-history",entries:page([receipt])})
const allHistory = reduceConversationTimeline(reportHistory,{type:"prepend-history",entries:page([question,{...prefix,run_status:"cancelled"}])})
assert.equal(keyFor(reportHistory),keyFor(tailHistory))
assert.equal(keyFor(allHistory),keyFor(tailHistory))
let reading = tailHistory
const cursors = [], revealed = []
await readEarlierMessages({
  before:"receipt",current:()=>true,progress:()=>{},reveal:key=>revealed.push(key),
  snapshot:()=>{
    const rows = projectAgentReportTurns(reading)
    return {rows,folded:new Map([[chatEntryIdentity(rows.at(-1)),0]])}
  },
  read:async before=>{
    cursors.push(before)
    return before === "receipt" ? {messages:[receipt],page:{has_older:true,before:"input"}} :
      {messages:[question,{...prefix,run_status:"cancelled"}],page:{has_older:false}}
  },
  accept:(_,entries)=>{reading=reduceConversationTimeline(reading,{type:"prepend-history",entries})},
})
assert.deepEqual(cursors,["receipt","input"],"a new leading receipt does not interrupt earlier navigation")
assert.deepEqual(revealed,[question.timeline_unit_id],"navigate to an actual input, not a merged receipt")
console.log("Agent mailbox reports preserve source, order, epoch, paging, canonical coverage and human input boundaries")
