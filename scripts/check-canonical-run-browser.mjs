import assert from "node:assert/strict"
import { existsSync, mkdtempSync, rmSync } from "node:fs"
import { resolve } from "node:path"
import { createServer } from "vite"
import { chromium } from "playwright-core"

const executablePath = [process.env.CHROME_PATH, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/chromium"].find(p => p && existsSync(p))
assert.ok(executablePath, "Chrome required")
const streams = new Set()
let mode = "approval", version = 3, epoch = 1, seq = 30, status = "awaiting_human", approved = false
let heldStop, heldOlder, stopStarted, olderStarted, receiptPage, releaseReceiptPage
const seenReads = []
let needId = "formal-need", missingArguments = false
const calls = []
const need = () => mode === "mixed-approval" ? {
  kind:"approval",need_id:needId,action:"tools",payload:{batch_size:2,operations:[
    {call_id:"write",action:"tools",operation:"workspace.write",operation_arguments:{path:"note.md",content:"confirmed content"}},
  ]},
} : mode === "multi-provider" || mode === "legacy-provider" ? {
  kind:"approval",need_id:needId,action:"tools",payload:{batch_size:2,operations:
    ["gateway-mcp","sandbox-mcp"].map((provider_id,index)=>({
      call_id:`mcp-${index}`,action:index ? "capability.call_mcp_tool" : "tools",operation:"mcp/demo/store",operation_arguments:{path:"same.txt"},
      ...(mode==="legacy-provider" ? {} : {provider_id,capability_id:"mcp/demo/store"}),
    })),
  },
} : mode === "lookup-rule" ? {
  kind:"approval",need_id:needId,action:"tools",payload:{batch_size:1,operations:[
    {call_id:"help",action:"tools",operation:"tools",operation_arguments:{command:"help",name:"workspace.write"}},
  ]},
} : ({ kind: "approval", need_id: needId, payload: { action: "FORMAL_BATCH", operations: [{call_id:"reused"}], ...(mode === "sandbox" ? {approval_id:"sandbox-id"} : {}) } })
const conversation = id => ({id, title:"Refresh test",current_run_id:"refresh-run",current_run:{id:"refresh-run",status,version,execution_epoch:epoch,lifecycle_seq:seq,
  is_live:false,is_streaming:status === "streaming",accepts_guided_input:false,resume_mode:mode === "automatic" ? "automatic" : "none",
  pending_segments:mode === "automatic" ? [{segment_seq:2,attempt:0,status:"pending"}] : [],pending_need:status === "awaiting_human" ? need() : null}})
const message = id => ({id:"user",conversation_id:id,run_id:"refresh-run",role:"user",message_type:"input",message_seq:1,content:"STATE_FIXTURE",created_at:"2026-10-06T00:00:00Z",updated_at:"2026-10-06T00:00:00Z",metadata_json:{}})
const mixedBatch = id => {
  const calls = [
    { id:"help", name:"tools", input:{command:"help",name:"workspace.write"} },
    { id:"write", name:"tools", input:missingArguments ? {} : {command:"call",name:"workspace.write",arguments:{path:"note.md",content:"confirmed content"}} },
  ]
  const segment = {id:"refresh-run:3:1",turn:1,execution_epoch:3}
  const anchor = {...message(id),timeline_seq:4,timeline_unit_id:"run:refresh-run:anchor:4"}
  return [
    {...anchor,id:"call",role:"assistant",message_type:"tool_call",canonical_seq:4,content:"Checking workspace",
      metadata_json:{transcript_segment:segment,tool_calls:calls}},
    ...calls.map((tool,index)=>({...anchor,id:"result-"+tool.id,role:"tool",message_type:"tool_result",canonical_seq:5+index,
      content:"Not started",metadata_json:{transcript_segment:segment,tool_call_id:tool.id,tool_name:"tools",
        settlement_status:"not_started",...(index===0?{blocking_need:need()}:{})}})),
  ]
}
const approvedHistory = id => {
  const occurrence = (epoch, type, content, metadata, sequence) => ({
    ...message(id),id:"operation-"+sequence, role:type==="tool_result"?"tool":"assistant", message_type:type,
    canonical_seq:sequence, timeline_seq:epoch===1?2:5, timeline_unit_id:"run:refresh-run:anchor:"+(epoch===1?2:5),
    content, metadata_json:{...metadata,transcript_segment:{id:"refresh-run:"+epoch+":1",turn:1,execution_epoch:epoch}},
  })
  const call = {id:"reused",name:"exec_command",input:{command:"echo fixture",cwd:"/tmp/approval-fixture"}}
  const result = {tool_call_id:call.id,tool_name:call.name}
  return [
    occurrence(1,"tool_call","",{tool_calls:[call]},2),
    occurrence(1,"tool_result","Unstarted placeholder",{...result,settlement_status:"not_started",blocking_need:need()},3),
    {...message(id),id:"decision",timeline_unit_id:"message:decision",timeline_seq:4,canonical_seq:4,content:"Approved this operation",
      metadata_json:{human_resolution:{kind:"approval",need_id:needId,approved:true}}},
    occurrence(2,"tool_call","",{tool_calls:[call]},5),
    occurrence(2,"tool_result","Actual execution error",{...result,settlement_status:"failed"},6),
  ]
}
const answeredHistory = id => {
  const [call,placeholder,decision,resumed,result] = approvedHistory(id)
  const tools = Array.from({length:24},(_,i)=>({id:"check-"+i,name:"exec_command",input:{command:"pwd"}}))
  const first = (record,sequence,content,metadata) => ({...record,id:"step-"+sequence,canonical_seq:sequence,content,
    metadata_json:{...metadata,transcript_segment:{id:"refresh-run:1:0",turn:0,execution_epoch:1}}})
  const receiptSeq = tools.length+5
  const earlier = [
    first(call,2,"Checking before approval",{assistant_phase:"commentary",tool_calls:tools}),
    ...tools.map((tool,index)=>first(placeholder,3+index,"Checked",{
      tool_name:tool.name,tool_call_id:tool.id,settlement_status:"succeeded"})),
    {...call,canonical_seq:receiptSeq-2,content:"Request details"},{...placeholder,canonical_seq:receiptSeq-1},
  ]
  const final = {...resumed,id:"final",message_type:"output",content:"Final after approval",
    metadata_json:{assistant_phase:"final_answer",transcript_segment:{id:"refresh-run:2:2",turn:2,execution_epoch:2}}}
  const later = [
    {...decision,timeline_seq:receiptSeq,canonical_seq:receiptSeq},
    ...[resumed,result,final].map((row,index)=>({...row,canonical_seq:receiptSeq+1+index,timeline_seq:receiptSeq+1,
      timeline_unit_id:"run:refresh-run:anchor:"+(receiptSeq+1),
      metadata_json:{...row.metadata_json,response_to_message_id:decision.id,response_to_message_seq:receiptSeq}})),
  ]
  return {earlier,later}
}
const cacheDir = mkdtempSync("node_modules/.vite-canonical-run-")
const server = await createServer({root:process.cwd(),cacheDir,logLevel:"error",optimizeDeps:{entries:["scripts/live-refresh-fixture.html"]},plugins:[{
  name:"canonical-run-fixture",enforce:"pre",resolveId(id){if(id === "@/features/auth/app-session" || id.endsWith("/src/features/auth/app-session")) return resolve("scripts/live-refresh-session-fixture.ts")},
  configureServer(server){server.middlewares.use((req,res,next)=>{
    if(!new URL(req.url,"http://localhost").pathname.endsWith("/subscribe")) return next()
    res.writeHead(200,{"Content-Type":"text/event-stream"});res.write(": ready\n\n");streams.add(res)
    res.on("close",()=>streams.delete(res))
  })}
}],server:{host:"127.0.0.1",port:0,watch:null,hmr:false,ws:false}})
let browser, diagnosticPage
const diagnostics = { navigations: [], viteMessages: [] }
const observeRefresh = () => diagnosticPage.evaluate(() => ({
  identity: window.fixtureRefreshIdentity, documentOrigin: performance.timeOrigin, count: window.fixtureRefreshCount,
}))
const assertObserverOwner = (actual, expected) => {
  assert.equal(actual.documentOrigin, expected.documentOrigin, "observation must stay in the same document")
  assert.equal(actual.identity, expected.identity, "observation must stay in the same fixture module instance")
}
try {
  await server.listen();browser = await chromium.launch({executablePath,headless:true})
  const page = await browser.newPage({locale:"zh-CN"}), errors=[]
  diagnosticPage = page
  page.on("pageerror",error=>errors.push(error.message))
  page.on("framenavigated",frame=>{
    if(frame === page.mainFrame()) diagnostics.navigations.push({url:frame.url(),time:Date.now()})
  })
  page.on("console",message=>{
    if(message.text().includes("[vite]")) {
      diagnostics.viteMessages.push({text:message.text(),time:Date.now()})
      if(diagnostics.viteMessages.length > 20) diagnostics.viteMessages.shift()
    }
  })
  await page.route("**/gateway/**",async route=>{
    const url=new URL(route.request().url()),path=url.pathname,id=url.searchParams.get("conversation_id") ?? "refresh-conversation"
    if(path.endsWith("/subscribe")) return route.continue()
    let body={items:[],profiles:[],environments:[],pending_inputs:[],events:[],next_seq:seq}
    if(path.endsWith("/get")) body=conversation(id)
    if(path.endsWith("/list")) body={items:[conversation("refresh-conversation")]}
    if(path.endsWith("/sidebar")) seenReads.push(route.request().postDataJSON())
    if(path.endsWith("/messages")) {
      if(receiptPage) await receiptPage
      if(mode === "answered-history") {
        const {earlier,later} = answeredHistory(id)
        const older = url.searchParams.get("before") === "approval-page"
        const messages = (older ? [message(id),...earlier] : later).map(row=>({...row,run_status:"completed"}))
        return route.fulfill({json:{messages,next_seq:seq,page:{has_older:!older,before:older?null:"approval-page"}}})
      }
      if(url.searchParams.has("before") && mode === "older") {
        olderStarted?.();await new Promise(resolve=>{heldOlder=resolve})
        return route.fulfill({status:500,json:{error:{message:"STALE_OLDER_FAILURE"}}})
      }
      body={messages:[message(id),...(mode === "approved-history" ? approvedHistory(id) : []),...(mode === "mixed-approval" ? mixedBatch(id) : []),...(mode === "second-approval" ? [
        {...message(id),id:"old-approval",run_id:"refresh-run",role:"assistant",message_type:"text",message_seq:2,content:"",metadata_json:{blocking_need:{...need(),need_id:"first-need",payload:{action:"FIRST_BATCH",operations:[{call_id:"reused"}]}}}},
        {...message(id),id:"old-receipt",run_id:"refresh-run",message_seq:3,content:"Approved",metadata_json:{human_resolution:{kind:"approval",need_id:"first-need",approved:true}}},
      ] : []),...(mode === "history" ? [
        {...message(id),id:"assistant-before-approval",run_id:"refresh-run",role:"assistant",message_type:"tool_call",canonical_seq:2,timeline_seq:2,timeline_unit_id:"run:refresh-run:anchor:2",content:"Preparing the authorization request",
          metadata_json:{tool_calls:["a","b"].map(id=>({id,name:"read_file",input:{path:id}}))}},
        ...["a","b"].map((toolId,index)=>({...message(id),id:`settled-${toolId}`,run_id:"refresh-run",role:"tool",message_type:"tool_result",
          canonical_seq:3+index,timeline_seq:2,timeline_unit_id:"run:refresh-run:anchor:2",content:`Not started: ${toolId}`,
          metadata_json:{tool_call_id:toolId,tool_name:"read_file",settlement_status:"not_started",...(index===0?{blocking_need:need()}:{})}}))
      ] : [])],next_seq:["completed","cancelled","failed"].includes(status) ? seq : 0,page:{has_older:mode === "older",before:mode === "older" ? "older-cursor" : null}}
    }
    if(path.endsWith("/observations/access")) body={allowed:false}
    if(path.endsWith("/approvals/approve") || path.endsWith("/approvals/reject")) calls.push({path,payload:route.request().postDataJSON()})
    if(path.endsWith("/runs/resume")) {
      calls.push({path,payload:route.request().postDataJSON()});approved=route.request().postDataJSON().resolution.approved
      status=approved ? "streaming" : "cancelled";version++;epoch++;seq++
      body={accepted:true,run_id:"refresh-run",conversation_id:"refresh-conversation",need_id:"formal-need",execution_epoch:epoch,run_state:status}
    }
    if(path.endsWith("/stop")) {
      stopStarted?.();await new Promise(resolve=>{heldStop=resolve})
      return route.fulfill({status:500,json:{error:{message:"STALE_STOP_FAILURE"}}})
    }
    await route.fulfill({json:body})
  })
  const url=`http://127.0.0.1:${server.httpServer.address().port}/scripts/live-refresh-fixture.html?navigation`
  const select=id=>page.evaluate(id=>window.dispatchEvent(new CustomEvent("fixture:select",{detail:id})),id)
  const sidebarRow = page.locator('[data-row-key="session:refresh-conversation"]')
  for(const kind of ["approval","sandbox"]) {
    mode=kind;status="awaiting_human";version=3;epoch=1;seq=30;calls.length=0
    console.log("Checking approval",kind)
    await page.goto(url);await page.getByText("FORMAL_BATCH",{exact:true}).waitFor()
    const button=page.getByRole("button",{name:kind === "approval" ? "批准" : "拒绝",exact:true})
    await Promise.all([page.waitForResponse(response=>response.url().endsWith("/runs/resume")),button.click()])
    await page.waitForTimeout(100)
    assert.equal(calls.filter(call=>call.path.includes("/approvals/")).length,kind === "sandbox" ? 1 : 0,"generic approval must not call sandbox API")
    if(kind === "sandbox") assert.equal(calls[0].payload.approval_id,"sandbox-id")
    assert.equal(calls.at(-1).payload.resolution.need_id,"formal-need")
    assert.equal(calls.at(-1).payload.resolution.approved,kind === "approval")
  }
  mode="history";status="completed";version=6;seq=50
  await page.goto(url);await page.getByText("FORMAL_BATCH",{exact:true}).waitFor()
  await page.getByText("Preparing the authorization request",{exact:true}).waitFor()
  const rowKeys = await page.locator("[data-chat-entry-role]").evaluateAll(rows=>rows.map(row=>row.dataset.chatRowKey))
  assert.equal(new Set(rowKeys).size,rowKeys.length,"approval keeps its own row identity when it shares an assistant reply anchor")
  assert.equal(await page.locator("[data-chat-entry-role=assistant]").count(),1,"all settlements of one batch share the assistant row")
  assert.equal(await page.getByRole("button",{name:"批准",exact:true}).isDisabled(),true,"historical approval is read-only")
  mode="approved-history";epoch=2
  await page.goto(url)
  const decision = page.locator('[data-chat-entry-role="approval"]')
  await decision.locator("summary").filter({hasText:"已批准"}).waitFor()
  await page.locator('[data-tool-call-id="refresh-run:2:1:tool:reused"][data-tool-status="failed"]').waitFor()
  assert.equal(await page.locator("[data-tool-call-id]").count(),1,"only the real execution has a tool row")
  assert.equal(await page.locator("[data-chat-entry-role=user]").count(),1,"the original task stays without a duplicate decision bubble")
  assert.equal(await decision.locator("button").count(),0)
  assert.doesNotMatch(await page.locator("body").innerText(),/Unstarted placeholder|Approved this operation/)
  await decision.locator("summary").click()
  await decision.getByText("/tmp/approval-fixture",{exact:true}).waitFor()
  await decision.locator("pre").filter({hasText:"echo fixture"}).waitFor()
  mode="answered-history"
  await page.goto(url)
  const before = page.getByRole("button",{name:"审批前的步骤",exact:true})
  const purpose = page.getByText("Checking before approval",{exact:true})
  const answer = page.getByText("Final after approval",{exact:true})
  for (const reload of [false,true]) {
    if (reload) await page.reload()
    await answer.waitFor()
    await page.getByRole("button",{name:"更早消息",exact:true}).click()
    await page.getByText("STATE_FIXTURE",{exact:true}).waitFor()
    await decision.locator("summary").filter({hasText:"已批准"}).waitFor()
    assert.equal(await before.getAttribute("aria-expanded"),"false")
    assert.equal(await purpose.count(),0)
    await page.getByText("Request details",{exact:true}).waitFor()
    assert.equal(await page.locator("[data-tool-call-id]").count(),0)
    await before.click()
    await purpose.waitFor()
    await page.locator("[data-process-group] button").first().click()
    await page.locator("[data-tool-call-id]").first().waitFor()
    const viewport = page.locator("[data-chat-scroll-region]")
    await viewport.hover()
    await page.mouse.wheel(0,550)
    await page.waitForFunction(()=>document.querySelector("[data-chat-scroll-region]").scrollTop > 0)
    await page.mouse.wheel(0,-1800)
    await page.waitForFunction(()=>document.querySelector("[data-chat-scroll-region]").scrollTop === 0)
    assert.equal(await answer.count(),1)
    assert.equal(await decision.count(),1)
    await before.click()
    await purpose.waitFor({state:"hidden"})
  }
  // Unfinished streaming with no live lease and automatic suspended work both stay observable/stoppable.
  for(const kind of ["non-live","automatic"]) {
    mode=kind;status=kind === "awaiting-human" ? "awaiting_human" : ["automatic","manual-suspended"].includes(kind) ? "suspended" : "streaming";version=3;seq=30;epoch=1
    await page.goto(url);await page.getByText("STATE_FIXTURE",{exact:true}).waitFor()
    await page.getByRole("button",{name:"停止",exact:true}).waitFor()
    assert.equal(await page.getByText("已完成",{exact:true}).count(),0)
  }
  // A late Stop error and older-page error/finally cannot cross an A → B → A view generation.
  mode="non-live";status="streaming";await page.goto(url)
  const started = new Promise(resolve=>{stopStarted=resolve})
  await page.getByRole("button",{name:"停止",exact:true}).click();await started
  await select("other-conversation");await page.getByText("STATE_FIXTURE",{exact:true}).waitFor();await select("refresh-conversation")
  heldStop();await page.waitForTimeout(200)
  assert.equal(await page.getByText(/STALE_STOP_FAILURE/).count(),0)
  mode="older";status="completed";version=6;seq=50;await page.goto(url)
  const sameView = new Promise(resolve=>{olderStarted=resolve})
  const earlierButton = page.getByRole("button",{name:"更早消息",exact:true})
  await earlierButton.click();await sameView
  await page.locator("aside").getByText("Refresh test",{exact:true}).first().click()
  await earlierButton.waitFor()
  heldOlder()
  await page.waitForTimeout(150)
  assert.equal(await page.getByText(/STALE_OLDER_FAILURE/).count(),0,"reselecting cancels the old request and releases its lock")
  const older = new Promise(resolve=>{olderStarted=resolve})
  await page.getByRole("button",{name:"更早消息",exact:true}).click();await older
  await select("other-conversation");await page.getByText("STATE_FIXTURE",{exact:true}).waitFor();await select("refresh-conversation")
  await page.getByRole("button",{name:"更早消息",exact:true}).waitFor();heldOlder();await page.waitForTimeout(200)
  assert.equal(await page.getByText(/STALE_OLDER_FAILURE/).count(),0)
  assert.equal(await page.getByRole("button",{name:"重试更早消息",exact:true}).count(),0)
  // Restore a cached view while its latest page is held. A late prepend from
  // that cache must not move the cursor of the replacing transcript.
  await select("other-conversation")
  await page.getByText("STATE_FIXTURE",{exact:true}).waitFor()
  const target = url=>url.pathname.endsWith("/messages") && url.searchParams.get("conversation_id")==="refresh-conversation"
  const requests = []
  let resolveLatest, resolveStale
  const latest = new Promise(resolve=>{resolveLatest=resolve})
  const stale = new Promise(resolve=>{resolveStale=resolve})
  await page.route(target, async route=>{
    const before = new URL(route.request().url()).searchParams.get("before")
    const reply = (content,cursor)=>route.fulfill({json:{messages:[{...message("refresh-conversation"),id:content,content}],
      next_seq:seq,page:{has_older:true,before:cursor}}})
    if (!before) {
      resolveLatest(()=>reply("REPLACED_WINDOW","new-cursor"))
    } else {
      requests.push(before)
      if (requests.length===1) resolveStale(()=>reply("STALE_PREPEND","skipped-cursor"))
      else await reply("NEW_PREPEND","next-cursor")
    }
  })
  await page.locator("aside").getByText("Refresh test",{exact:true}).first().click()
  const replace = await latest
  await earlierButton.click()
  const completeStale = await stale
  await replace()
  await page.getByText("REPLACED_WINDOW",{exact:true}).waitFor()
  assert.equal(await page.getByText("STATE_FIXTURE",{exact:true}).count(),0,"latest page replaced the cached transcript")
  await completeStale()
  await earlierButton.click()
  await page.getByText("NEW_PREPEND",{exact:true}).waitFor()
  assert.deepEqual(requests,["older-cursor","new-cursor"])
  assert.equal(await page.getByText("STALE_PREPEND",{exact:true}).count(),0)
  await page.unroute(target)
  // A previously answered occurrence with the same protocol ID must not disable
  // the current independently persisted approval need.
  mode="second-approval";needId="second-need";status="awaiting_human";version=9;epoch=3;seq=90;calls.length=0
  await page.goto(url);await page.getByText("FORMAL_BATCH",{exact:true}).waitFor()
  const activeApproval=page.getByRole("button",{name:"批准",exact:true})
  await page.locator('[data-chat-entry-role="approval"] summary').filter({hasText:"FIRST_BATCH"}).waitFor()
  assert.equal(await page.locator('[data-chat-entry-role="user"]').filter({hasText:"Approved"}).count(),0)
  assert.equal(await activeApproval.count(),1,"only the active approval can be answered")
  assert.equal(await activeApproval.isDisabled(),false)
  await Promise.all([page.waitForResponse(response=>response.url().endsWith("/runs/resume")),activeApproval.click()])
  assert.equal(calls.at(-1).payload.resolution.need_id,"second-need")
  needId="formal-need"
  // A rule can still require help approval, even before tool history arrives.
  mode="lookup-rule";status="awaiting_human";epoch=3;seq=92;version=11
  await page.goto(url)
  const card = page.locator('[data-chat-entry-role="approval"]')
  await card.getByText(/查看工具帮助.*workspace.write/).waitFor()
  assert.equal(await activeApproval.count(),1)
  // Identical names and arguments are not sufficient to identify an MCP target.
  mode="multi-provider"
  await page.goto(url)
  for (const provider of ["gateway-mcp","sandbox-mcp"]) await card.getByText(provider,{exact:true}).waitFor()
  assert.equal(await card.getByText("mcp/demo/store",{exact:true}).count(),2)
  assert.equal(await card.locator("pre").filter({hasText:"same.txt"}).count(),2)
  assert.equal(await activeApproval.isEnabled(),true)
  mode="legacy-provider"
  await page.goto(url)
  await card.getByText(/暂时无法核对调用目标/).waitFor()
  assert.equal(await activeApproval.isDisabled(),true)
  assert.equal(await card.getByRole("button",{name:"拒绝",exact:true}).isEnabled(),true)
  // The first not-started tool only carries the need. Approval targets the
  // resolved write, even when its same-batch peer has the same model tool name.
  mode="mixed-approval";calls.length=0
  missingArguments=true
  await page.goto(url)
  await card.locator("details pre").filter({hasText:"tools {}"}).waitFor()
  assert.equal(await activeApproval.isDisabled(),true)
  missingArguments=false
  await page.goto(url)
  await card.getByText("workspace.write",{exact:true}).waitFor()
  await card.locator("pre:visible").filter({hasText:"confirmed content"}).filter({hasNotText:"call"}).waitFor()
  await card.locator("details pre").filter({hasText:"call"}).waitFor()
  assert.equal(await activeApproval.isEnabled(),true)
  await card.getByText("同批的其他操作（1）",{exact:true}).click()
  await card.locator("details pre").filter({hasText:"help"}).waitFor()
  assert.equal(await page.locator('[data-chat-turn-state="awaiting_human"]').count(),0)
  assert.equal(await activeApproval.count(),1)
  await Promise.all([page.waitForResponse(response=>response.url().endsWith("/runs/resume")),activeApproval.click()])
  assert.equal(calls.at(-1).payload.resolution.need_id,"formal-need")
  assert.equal(calls.at(-1).payload.resolution.approved,true)
  // Menus use the same reducer projection as the selected conversation. A late
  // list response cannot reopen an already viewed terminal or create new unread.
  mode="non-live";status="streaming";version=3;epoch=1;seq=30
  await page.goto(url);await page.getByText("STATE_FIXTURE",{exact:true}).waitFor()
  await page.evaluate(value=>window.dispatchEvent(new CustomEvent("fixture:conversations",{detail:[value]})),conversation("refresh-conversation"))
  const deadline=Date.now()+5000
  while(!streams.size && Date.now()<deadline) await new Promise(resolve=>setTimeout(resolve,10))
  assert.ok(streams.size)
  status="completed";version=6;seq=60
  const beforeRead = seenReads.length
  receiptPage = new Promise(resolve => {releaseReceiptPage=resolve})
  const pendingPage = page.waitForRequest(r => new URL(r.url()).pathname.endsWith("/conversations/messages"))
  const viewedReceipt = page.waitForRequest(request => request.method() === "PUT" && request.url().endsWith("/refresh-conversation/sidebar"))
  for(const stream of streams) stream.write(`data: ${JSON.stringify({type:"event",event:{run_id:"refresh-run",seq:60,event:"run.completed",content:null,stream:"chat",metadata:{conversation_id:"refresh-conversation",execution_epoch:1,run_version:6}}})}\n\n`)
  await page.getByRole("button",{name:"停止",exact:true}).waitFor({state:"hidden"})
  await pendingPage
  assert.equal(seenReads.length, beforeRead, "terminal snapshot must wait for its visible message page")
  releaseReceiptPage(); receiptPage = null
  assert.deepEqual((await viewedReceipt).postDataJSON(),{action:"read",run_id:"refresh-run",execution_epoch:1})
  await select(null)
  const publish=items=>page.evaluate(items=>window.dispatchEvent(new CustomEvent("fixture:conversations",{detail:items})),items)
  const terminalSummary=conversation("refresh-conversation")
  status="streaming";version=3;seq=30
  await publish([conversation("refresh-conversation")])
  await sidebarRow.waitFor()
  assert.equal(await sidebarRow.getByText("进行中",{exact:true}).count(),0)
  await publish([terminalSummary])
  assert.equal(await sidebarRow.getByText("未读",{exact:true}).count(),0,"late terminal list must not recreate viewed unread completion")
  // With a new draft selected, unfinished background work stays polled even
  // without a live lease. Its actual completion produces one unread badge.
  for(const kind of ["non-live","automatic","awaiting-human","manual-suspended"]) {
    console.log("Checking draft background",kind)
    mode=kind;status=kind === "awaiting-human" ? "awaiting_human" : ["automatic","manual-suspended"].includes(kind) ? "suspended" : "streaming";version=3;seq=30
    await page.goto(url);await page.getByText("STATE_FIXTURE",{exact:true}).waitFor()
    await page.evaluate(()=>window.dispatchEvent(new CustomEvent("fixture:poll-list")))
    await publish([conversation("refresh-conversation")]);await select(null)
    const observerOwner=await observeRefresh()
    assert.equal(typeof observerOwner.identity,"string")
    assert.ok(observerOwner.identity.length > 0)
    const before=observerOwner.count
    await page.waitForFunction(before=>window.fixtureRefreshCount>=before+2,before,{timeout:12000})
    assertObserverOwner(await observeRefresh(),observerOwner)
    if(kind === "awaiting-human") {
      status="streaming";version=4;epoch++;seq=45
      await page.waitForTimeout(5500)
      await sidebarRow.getByText("进行中",{exact:true}).waitFor({timeout:12000})
      assert.equal(await sidebarRow.getByText("进行中",{exact:true}).count(),1,"another client's answer is observed from a draft")
    }
    status=kind === "manual-suspended" ? "cancelled" : "completed";version=6;seq=60
    await page.waitForTimeout(5500)
    await sidebarRow.getByText("未读",{exact:true}).waitFor({timeout:12000})
    assert.equal(await sidebarRow.getByText("未读",{exact:true}).count(),1)
    const finished=await observeRefresh()
    assertObserverOwner(finished,observerOwner)
    await page.waitForTimeout(5500)
    const idle=await observeRefresh()
    assertObserverOwner(idle,observerOwner)
    assert.equal(idle.count,finished.count,"terminal background work stops timed observation")
  }
  assert.deepEqual(errors,[])
  console.log("generic/sandbox approvals, unfinished run observation and async view ownership browser checks passed")
} catch(error) {
  const fixture=await diagnosticPage?.evaluate(()=>({
    identity:window.fixtureRefreshIdentity,documentOrigin:performance.timeOrigin,count:window.fixtureRefreshCount,
    visibility:document.visibilityState,
  })).catch(()=>null)
  console.error("canonical observation failure diagnostics",JSON.stringify({mode,status,version,epoch,seq,...diagnostics,fixture}))
  throw error
} finally {releaseReceiptPage?.();heldStop?.();heldOlder?.();for(const stream of streams) stream.end();await browser?.close();await server.close();rmSync(cacheDir,{recursive:true,force:true})}
