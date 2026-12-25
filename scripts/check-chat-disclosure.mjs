import assert from "node:assert/strict"
import { projectConversationOutputEvent } from "../src/features/chat/runtime/conversation-event-projector.ts"
import { mapConversationMessagesToEntries } from "../src/features/chat/model/chat-history.ts"
import { projectAssistantProcessLayout, finalAssistantBlockIds } from "../src/features/chat/model/assistant-process.ts"
import { WebNodeProjectionCache } from "../src/features/chat/runtime/web-node-projection.ts"
import { trajectoryTurns } from "../src/features/chat/model/trajectory-records.ts"
import { getToolCallTitle } from "../src/features/chat/model/tool-call-presentation.ts"

const segment = turn => ({id:`run:1:${turn}`,turn,execution_epoch:1})
let seq = 0
const event = (turn,event,content,extra={}) => ({run_id:"run",seq:++seq,ts_ms:1,stream:"agentic",event,scope:"main",content,metadata:{transcript_segment:segment(turn),...extra}})
const nodes = entry => new WebNodeProjectionCache().project(entry.pane,{streaming:entry.status==="streaming",canRespondToUserInput:false})
const layout = entry => projectAssistantProcessLayout(entry,nodes(entry),()=>true)
let live
const emit = (turn,kind,content,extra) => live=projectConversationOutputEvent(live,event(turn,kind,content,extra),"run")
emit(1,"model.reasoning.delta","thinking one")
const metadata = {tool_call_id:"read",tool_name:"subagent_codex"}
const tool = () => Object.values(live.pane.tools)[0]
function traceTool(entry) {
  return trajectoryTurns([entry], String, String)[0].groups.flatMap(group => group.cells).find(cell => cell.kind === "tool")
}
function assertInterrupted(label) {
  const current = traceTool(live)
  assert.equal(current.status.label, tool().status)
  for (const terminal of [{ runStatus: "cancelled" }, { runStatus: "failed" }, { status: "error" }]) {
    const traced = traceTool({ ...live, ...terminal })
    assert.equal(traced.recordId, current.recordId)
    assert.deepEqual(traced.status, { state: "waiting", label })
    assert.equal(traced.result, undefined, "an interrupted call has no settlement")
    assert.equal(traced.previewMarkdown, label)
    assert.equal(traced.outputDetail, undefined)
    assert.equal(traced.outputBlocks, undefined)
    assert.equal(traced.isError, false)
  }
}
emit(1,"tool.call.started","",metadata)
const initialToolId = tool().id
assert.equal(tool().status,"preparing")
emit(1,"tool.call.delta",'{"description":"Inspect the project","prompt":"Read',metadata)
assert.equal(tool().status,"preparing")
assert.match(getToolCallTitle(tool()),/Inspect the project/)
assertInterrupted("incomplete_arguments")
emit(1,"tool.call.completed","",{...metadata,full_arguments:'{"description":"Inspect the project","prompt":"Read the README"}'})
assert.equal(tool().status,"pending")
assertInterrupted("outcome_unknown")
emit(1,"tool.call.dispatched","",metadata)
assert.equal(tool().status,"running")
assertInterrupted("outcome_unknown")
emit(1,"tool.result","read done",{...metadata,settlement_status:"succeeded"})
emit(1,"tool.call.dispatched","",metadata)
assert.equal(tool().status,"succeeded","a repeated dispatch cannot reopen a settled call")
assert.equal(traceTool({ ...live, runStatus: "cancelled" }).result, "succeeded", "a late run cancellation preserves a settled peer")
assert.deepEqual(Object.values(live.pane.tools).map(tool=>tool.id),[initialToolId])
emit(2,"model.text.delta","   ",{assistant_phase:"commentary"})
emit(2,"model.text.delta","Stage one",{assistant_phase:"commentary"})
emit(2,"model.text.delta"," continues")
emit(3,"model.reasoning.delta","thinking two")
emit(4,"model.text.delta","Stage two",{assistant_phase:"partial_answer"})
assert.deepEqual(nodes(live).map(node=>node.renderer),["reasoning","tool","text","reasoning","text"])
assert.equal(layout(live).groups.length,0,"running process is visible in chronological order")
assert.equal(layout(live).membership.size,0)
assert.equal(layout(live).consolidated,false)

const record=(turn,phase,content,index=turn)=>({id:`message-${index}`,conversation_id:"conversation",run_id:"run",role:"assistant",message_type:"output",content,
  timeline_seq:1,timeline_unit_id:"run:run:anchor:1",canonical_seq:index,run_status:"completed",created_at:"2026-11-10T00:00:00Z",updated_at:"2026-11-10T00:00:00Z",
  metadata_json:{transcript_segment:segment(turn),assistant_phase:phase}})

const retries = [
  { reasoning: "Check the directory", result: "Missing workspace ID", status: "failed" },
  { reasoning: "Retry with the workspace", result: "Unknown recursive flag", status: "failed" },
  { reasoning: "List the directory without the flag", result: "Directory listed", status: "succeeded" },
]
let retryLive
const retryHistory = []
for (const [index, retry] of retries.entries()) {
  const turn = index + 1
  const id = `list-${turn}`
  const name = "workspace.list"
  const metadata = { tool_call_id: id, tool_name: name }
  for (const frame of [
    event(turn, "model.reasoning.delta", retry.reasoning),
    event(turn, "tool.call.completed", "", { ...metadata, full_arguments: "{}" }),
    event(turn, "tool.result", retry.result, { ...metadata, settlement_status: retry.status }),
  ]) retryLive = projectConversationOutputEvent(retryLive, frame, "run")
  const call = record(turn, undefined, "", index * 2 + 1)
  const result = record(turn, undefined, retry.result, index * 2 + 2)
  retryHistory.push(
    { ...call, run_status: "streaming", message_type: "tool_call", metadata_json: {
      ...call.metadata_json, reasoning_content: retry.reasoning, tool_calls: [{ id, name, input: {} }],
    } },
    { ...result, run_status: "streaming", message_type: "tool_result", role: "tool", metadata_json: {
      ...result.metadata_json, ...metadata, settlement_status: retry.status,
    } },
  )
}
const restoredRetry = mapConversationMessagesToEntries(retryHistory).find(entry => entry.role === "assistant")
for (const entry of [retryLive, restoredRetry]) {
  const view = nodes(entry)
  const unsuccessful = view.filter(node => node.renderer === "tool" && node.payload.tool.status === "failed")
  assert.equal(unsuccessful.length, 2)
  assert.equal(view.filter(node => node.renderer === "reasoning").length, 3)
  const process = projectAssistantProcessLayout(entry, view, () => true)
  assert.equal(process.groups.length, 0, "successive attempts stay visible while the run continues")
  assert.deepEqual(view.map(node=>node.renderer), ["reasoning","tool","reasoning","tool","reasoning","tool"])
}
const leadingCall = { tool_call_id: "leading", tool_name: "workspace.list" }
let settling = projectConversationOutputEvent(undefined, event(1, "tool.call.completed", "", { ...leadingCall, full_arguments: "{}" }), "run")
settling = projectConversationOutputEvent(settling, event(1, "model.reasoning.delta", "Inspect"), "run")
settling = projectConversationOutputEvent(settling, event(1, "tool.call.dispatched", "", leadingCall), "run")
settling = projectConversationOutputEvent(settling, event(1, "tool.result", "Directory listed", { ...leadingCall, settlement_status: "succeeded" }), "run")
settling = projectConversationOutputEvent(settling, event(1, "model.reasoning.delta", " the results"), "run")
assert.deepEqual(nodes(settling).filter(node=>node.renderer==="reasoning").map(node=>node.payload.block.content),
  ["Inspect the results"], "dispatch and settling an existing row never interrupt a later reasoning block")

const queuedCall = record(1, undefined, "", 1)
const restoredTool = dispatch_observed => mapConversationMessagesToEntries([{
  ...queuedCall, message_type: "tool_call", run_status: "streaming",
  metadata_json: { ...queuedCall.metadata_json, tool_calls: [{id:"restored",name:"workspace.list",input:{}}], dispatch_observed },
}]).find(entry=>entry.role==="assistant")
assert.equal(Object.values(restoredTool(false).pane.tools)[0].status,"pending")
assert.equal(Object.values(restoredTool(true).pane.tools)[0].status,"running")

const records=[
  record(1,"commentary","Stage one"),
  record(2,"partial_answer","Stage two"),
  record(3,"final_answer","Final paragraphs\n\nFinal table"),
].map((entry,index)=>({...entry,metadata_json:{...entry.metadata_json,reasoning_content:`Analysis ${index+1}`}}))
const history=mapConversationMessagesToEntries(records).find(e=>e.role==="assistant")
const finalIds=finalAssistantBlockIds(history)
const finalNodes=nodes(history).filter(n=>finalIds.has(n.nodeId))
assert.equal(finalNodes.map(n=>n.payload.content).join(""),"Final paragraphs\n\nFinal table","retain the entire final response, not its last DOM block")
assert.equal(layout(history).consolidated,true)
assert.deepEqual(layout(history).groups.map(group=>[...group.nodeIds].length),[1,1,1])
assert.equal(layout(history).turnGroup.nodeIds.size,3)
assert.deepEqual(nodes(history).filter(n=>!layout(history).membership.has(n.nodeId)).map(n=>n.payload.content),
  ["Stage one","Stage two","Final paragraphs\n\nFinal table"])
const restored=mapConversationMessagesToEntries(records).find(e=>e.role==="assistant")
assert.equal(layout(history).groups[0].id,layout(restored).groups[0].id,"canonical reconstruction retains group identity")
for(const status of ["streaming","failed","awaiting_human","suspended",undefined]) assert.equal(layout({...history,runStatus:status}).consolidated,false)
const uncovered={...history,segments:{...history.segments,"not-covered":{...live,canonicalMessageSeqEnd:undefined}}}
assert.equal(layout(uncovered).consolidated,false,"a completed tail cannot hide an uncovered live prefix")
const draft={...history,segments:Object.fromEntries(Object.entries(history.segments).map(([id,s])=>[id,{...s,canonicalDraft:live}]))}
assert.equal(layout(draft).consolidated,false)
const unknown=mapConversationMessagesToEntries([...records,record(4,undefined,"Unclassified tail",5)]).find(e=>e.role==="assistant")
assert.equal(finalAssistantBlockIds(unknown).size,0,"unknown trailing prose cannot be guessed to be a final answer")
assert.equal(finalAssistantBlockIds({...history,runStatus:"failed"}).size,0)
const otherScope={...history,timelineUnitId:"run:run:anchor:99"}
assert.notEqual(layout(otherScope).groups[0].id,layout(history).groups[0].id,"human response/input boundaries remain separate")

const toolNode = (id,status,extra={}) => ({schemaVersion:1,pluginId:"ineffable.web.default",renderer:"tool",nodeId:id,status,payload:{tool:{status,...extra}},fallback:{title:"tool"}})
const command = toolNode("command", "failed", {name: "exec_command", input: '{"command":"pwd"}'})
const activities = [
  command,
  toolNode("wrapped-read", "succeeded", {
    name: "tools",
    input: JSON.stringify({command: "call", name: "sandbox::read_file", arguments: {path: "notes.md"}}),
    output: JSON.stringify({name: "read_file", result: "content"}),
  }),
  toolNode("delegated", "succeeded", {name: "subagent_codex"}),
  toolNode("directory", "succeeded", {name: "workspace.list"}),
  toolNode("direct-read", "succeeded", {name: "workspace.read"}),
  command,
  toolNode("generic", "succeeded", {name: "unrecognized_tool", output: '{"name":"workspace.read","result":{}}'}),
]
const mixed = projectAssistantProcessLayout(history, [...activities, ...nodes(history)], () => true)
assert.deepEqual(mixed.groups[0].activities, ["read", "terminal", "subagent", "list", "tool"],
  "the summary counts each call once, normalizes navigation and preserves first appearance for ties")
const settled = [toolNode("first-command","failed"),toolNode("second-command","cancelled")]
const stopped = { ...history, runStatus: "cancelled" }
assert.equal(finalAssistantBlockIds(stopped).size, 0, "stopping never promotes partial text to final")
for (const entry of [live,uncovered,{...history,runStatus:"failed"}, ...[uncovered,draft,live].map(item=>({...item,runStatus:"cancelled"}))]) {
  const projected = projectAssistantProcessLayout(entry,[...settled,...nodes(entry)],()=>true)
  for (const node of settled) assert.equal(projected.membership.has(node.nodeId),false,"failed and cancelled calls remain visible without a confirmed handoff and foldable run state")
}
const pinned=[
 ...["preparing","pending","running","waiting"].map(status=>toolNode(status,status)),
 ...["succeeded","failed","cancelled"].flatMap(status=>[
   toolNode(`unknown-${status}`,status,{settlementStatus:"outcome_unknown"}),
   toolNode(`unsaved-${status}`,status,{operation:{status:"save_pending"}}),
   toolNode(`image-${status}`,status,{images:[{}]}),
   toolNode(`need-${status}`,status,{needId:"open-need"}),
 ]),
 {schemaVersion:1,pluginId:"ineffable.web.default",renderer:"reasoning",nodeId:"malformed",status:"settled",payload:null,fallback:{title:"invalid"}},
 ...["failed","cancelled","waiting"].map(status=>({schemaVersion:1,pluginId:"ineffable.web.default",renderer:"reasoning",nodeId:`reasoning-${status}`,status,payload:{block:{content:"attention"}},fallback:{title:"attention"}})),
 {schemaVersion:1,pluginId:"custom",renderer:"tool",nodeId:"plugin",status:"settled",payload:{},fallback:{title:"unknown"}},
 {schemaVersion:1,pluginId:"ineffable.web.default",renderer:"future",nodeId:"future",status:"settled",payload:{},fallback:{title:"unknown"}},
 {schemaVersion:1,pluginId:"ineffable.web.default",renderer:"text",nodeId:"image",status:"settled",payload:{content:"picture",images:[{}]},fallback:{title:"picture"}},
]
// The observation may have succeeded while the operation itself continues.
const observed = status => {
  const rows = retryHistory.slice(-2)
  const [entry] = mapConversationMessagesToEntries(rows.map(row => ({...row,run_status:"cancelled",
    metadata_json: {...row.metadata_json, tool_operation:{status}}})))
  const node = nodes(entry).find(node=>node.renderer==="tool")
  assert.equal(node.payload.tool.status,"succeeded")
  return projectAssistantProcessLayout(entry,[node],()=>true)
}
for (const status of ["queued","running","control_unavailable","unknown","save_pending"]) {
  assert.equal(observed(status).consolidated,false,status)
}
for (const status of ["completed","cancelled","no_operation","failed","timed_out"]) {
  assert.equal(observed(status).turnGroup.hasFailures,["failed","timed_out"].includes(status),status)
}
const guarded=projectAssistantProcessLayout(history,[...settled,...pinned,...nodes(history)],()=>true,"open-need")
for(const node of pinned) assert.equal(guarded.membership.has(node.nodeId),false,`${node.nodeId} remains visible`)
assert.equal(guarded.turnGroup.nodeIds.size,5)
const stoppedLayout = projectAssistantProcessLayout(stopped,[...settled,...pinned,...nodes(stopped)],()=>true,"open-need")
assert.equal(stoppedLayout.turnGroup.hasFailures,true)
const unstarted = toolNode("skipped","failed",{settlementStatus:"not_started"})
assert.equal(projectAssistantProcessLayout(stopped,[unstarted],()=>true).turnGroup.hasFailures,false)
assert.deepEqual([...stoppedLayout.turnGroup.nodeIds], [...guarded.turnGroup.nodeIds])
assert.equal(projectAssistantProcessLayout(stopped,pinned,()=>true,"open-need").consolidated,false,"no empty stopped disclosure")
assert.notEqual(stoppedLayout.turnGroup.id,guarded.turnGroup.id)
assert.equal(layout({...stopped,status:"streaming"}).consolidated,false)
assert.deepEqual([...guarded.groups[0].nodeIds].slice(0,2),["first-command","second-command"],"completed disclosure contains both settled calls in order")
for (const key of ["settlement_status","status","tool_status","result_status"]) {
  const result = projectConversationOutputEvent(undefined,event(1,"tool.result","",{tool_name:"exec_command",tool_call_id:"uncertain",[key]:"outcome_unknown"}),"run")
  const row = nodes(result).find(node=>node.renderer==="tool")
  assert.equal(projectAssistantProcessLayout(history,[row,...nodes(history)],()=>true).membership.has(row.nodeId),false,`an unknown result from ${key} stays visible`)
}
assert.equal(projectAssistantProcessLayout(history,nodes(history),()=>false).membership.size,0,"unresolved/fallback renderers cannot be hidden")
let declared = projectConversationOutputEvent(undefined,event(1,"model.reasoning.delta","CURRENT THINKING"),"run")
const nativeLayout = entry => projectAssistantProcessLayout(entry,nodes(entry),node=>entry.pane.blocks[node.nodeId]?.type!=="plugin")
assert.equal(nativeLayout(declared).groups.length,0)
declared = projectConversationOutputEvent(declared,event(1,"model.stream.other","",{web_view:{schemaVersion:1,pluginId:"ineffable.web.default",renderer:"text",nodeId:"declared-text",status:"settled",payload:{content:"DECLARED PLUGIN",streaming:false},fallback:{title:"Plugin"}}}),"run")
assert.equal(Object.values(declared.pane.blocks).filter(block=>block.type==="text").length,0)
declared = projectConversationOutputEvent(declared,event(2,"model.reasoning.delta","Continue after the plugin"),"run")
assert.equal(nativeLayout(declared).groups.length,0)
declared = projectConversationOutputEvent(declared,event(3,"model.text.delta","Actual prose",{assistant_phase:"commentary"}),"run")
assert.deepEqual(nodes(declared).map(node=>node.nodeId).filter(id=>id==="declared-text"),["declared-text"])
assert.equal(nativeLayout(declared).groups.length,0)
console.log("ordered live process, tool dispatch, canonical folding and pinned-node invariants passed")
