import assert from "node:assert/strict"
import { existsSync } from "node:fs"
import { resolve } from "node:path"
import { chromium } from "playwright-core"
import { createServer } from "vite"
import { processCompletionEvents } from "./process-completion-events.mjs"

const executablePath = [process.env.CHROME_PATH,"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome","/usr/bin/google-chrome","/usr/bin/chromium"].find(path=>path && existsSync(path))
assert.ok(executablePath)
const streams = new Set()
const server = await createServer({root:process.cwd(),logLevel:"error",optimizeDeps:{entries:["scripts/live-refresh-fixture.html"]},plugins:[{
  name:"process-lifecycle-session",enforce:"pre",
  resolveId(id) { if (id === "@/features/auth/app-session" || id.endsWith("/src/features/auth/app-session")) return resolve("scripts/live-refresh-session-fixture.ts") },
  configureServer(server) { server.middlewares.use((req,res,next)=>{
    if (!new URL(req.url,"http://localhost").pathname.endsWith("/subscribe")) return next()
    res.writeHead(200,{"Content-Type":"text/event-stream"});res.write(": ready\n\n");streams.add(res)
    res.on("close",()=>streams.delete(res))
  }) },
}],server:{host:"127.0.0.1",port:0,watch:null,hmr:false}})
let browser
try {
  await server.listen()
  browser = await chromium.launch({executablePath,headless:true})
  const page = await browser.newPage({
    viewport: { width: 800, height: 900 },
    locale: "en-US",
  })
  const errors=[];page.on("pageerror",error=>errors.push(error.message))
  const inputSources = new Map(), requestedSources = new Set()
  let lateSource
  let usageSnapshot
  let draftSnapshot
  let staleUsageOnNextRead = false
  let dropNextUsageRead = false
  let staleRunOnNextUsageRead = false
  let status="streaming",resumeMode="none",terminalMessages=0,completionScenario=false
  const startedAt = new Date(Date.now() - 7000).toISOString()
  const conversation = () => ({id:"refresh-conversation",title:"Process lifecycle",current_run_id:"refresh-run",current_run:{
    id:"refresh-run",status,started_at:startedAt,execution_epoch:1,version:status === "streaming" ? 1 : 2,lifecycle_seq:status === "streaming" ? 0 : 5,
    is_live:status === "streaming",is_streaming:status === "streaming",accepts_guided_input:status === "streaming",resume_mode:resumeMode,
  }})
  await page.route("**/gateway/**",async route=>{
    const path = new URL(route.request().url()).pathname
    if (path.endsWith("/subscribe")) return route.continue()
    let body={items:[],profiles:[],environments:[],pending_inputs:[],events:[],next_seq:0}
    if (path.endsWith("/get")) {
      body = conversation()
      if (usageSnapshot && new URL(route.request().url()).searchParams.has("include_statistics")) {
        if (dropNextUsageRead) {
          dropNextUsageRead = false
          return route.fulfill({ status: 500, json: { error: { message: "TEMPORARY_STATISTICS_FAILURE" } } })
        }
        body.statistics = staleUsageOnNextRead ? {
          ...usageSnapshot, as_of_seq: 0, rounds: 0, steps: 0, total_tokens: 0, cache: null, context: null,
        } : usageSnapshot
        staleUsageOnNextRead = false
        const epoch = usageSnapshot.live_execution?.execution_epoch
        if (epoch > 1 && !staleRunOnNextUsageRead) {
          body.current_run = { ...body.current_run, execution_epoch: epoch, version: 2, lifecycle_seq: usageSnapshot.as_of_seq - 1 }
        }
        staleRunOnNextUsageRead = false
      }
    }
    if (path.endsWith("/list")) body={items:[conversation()]}
    if (path.endsWith("/observations/access")) body={allowed:false}
    if (path.endsWith("/image-preview")) return route.fulfill({contentType:"image/png",
      body:Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/aloAAAAASUVORK5CYII=","base64")})
    if (path.endsWith("/pending-inputs")) {
      const ids = (new URL(route.request().url()).searchParams.get("message_ids") ?? "").split(",")
      ids.forEach(id => requestedSources.add(id))
      if (ids.includes("late-report") && lateSource) await lateSource
      body.input_progress = ids.flatMap(id => inputSources.has(id) ? [inputSources.get(id)] : [])
    }
    if (path.endsWith("/messages")) {
      if (status !== "streaming" && !draftSnapshot) {
        terminalMessages++
        return route.fulfill({status:500,json:{error:{message:"TERMINAL_HISTORY_UNAVAILABLE"}}})
      }
      const common={conversation_id:"refresh-conversation",created_at:"2026-10-21T00:00:00Z",updated_at:"2026-10-21T00:00:00Z"}
      body={messages:[{...common,id:"user",role:"user",message_type:"input",message_seq:1,timeline_seq:1,timeline_unit_id:"message:user",content:"Lifecycle task",metadata_json:{}},
        ...completionScenario?[]:[{...common,id:"process",run_id:"refresh-run",role:"assistant",message_type:"output",message_seq:2,canonical_seq:2,timeline_seq:2,timeline_unit_id:"run:refresh-run:anchor:2",content:"LIVE PROCESS CONTENT",run_status:"streaming",metadata_json:{reasoning_content:"LIVE THINKING",assistant_phase:"commentary",transcript_segment:{id:"refresh-run:1:1",turn:1,execution_epoch:1}}}]],
        next_seq:draftSnapshot?.through ?? usageSnapshot?.as_of_seq ?? 0,page:{has_older:false,before:null}}
      if (draftSnapshot) {
        const projected = {...common,run_id:"refresh-run",role:"assistant",
          timeline_unit_id:"run:refresh-run:anchor:2",timeline_seq:2,run_status:status,run_started_at:startedAt}
        if (draftSnapshot.answer) body.messages.push({
          ...projected,id:"partial-answer",message_type:"output",canonical_seq:2,
          content:"Partial reply",metadata_json:draftSnapshot.answer,
        })
        body.messages.push({...projected,id:"restored-tool-draft",message_type:"tool_call_draft",
          canonical_seq:null,content:"",metadata_json:draftSnapshot.metadata})
      }
    }
    await route.fulfill({json:body})
  })
  const url=`http://127.0.0.1:${server.httpServer.address().port}/scripts/live-refresh-fixture.html`
  const activity = page.locator('[data-chat-run-activity][data-run-id="refresh-run"]')
  const allToggles = page.locator("[data-chat-process-toggle]")
  const toggle = allToggles.and(page.locator("[data-chat-turn-summary]"))
  const groups = page.locator("[data-process-group] [data-chat-process-toggle]")
  const openGroups = async () => {
    for (const group of await groups.all()) await group.click()
  }
  for (const [outcome,mode] of [["cancelled","none"],["suspended","none"],["suspended","automatic"],["failed","none"]]) {
    console.log(`Checking live process ${outcome} (${mode})`)
    status="streaming";resumeMode="none";terminalMessages=0
    const subscribed = page.waitForResponse(response=>new URL(response.url()).pathname.endsWith("/subscribe"))
    await page.goto(url)
    await subscribed
    await page.getByText("LIVE THINKING",{exact:true}).waitFor()
    await activity.waitFor()
    assert.equal(await allToggles.count(),0)
    assert.ok(streams.size,"actual Sidebar subscribed to SSE")
    status=outcome;resumeMode=mode
    const event={run_id:"refresh-run",seq:5,ts_ms:1,stream:"run",event:`run.${outcome}`,scope:"run",content:null,
      metadata:{conversation_id:"refresh-conversation",execution_epoch:1,run_version:2,canonical_message_seq_end:2,resume_mode:mode}}
    for (const stream of streams) stream.write(`data: ${JSON.stringify({type:"event",event})}\n\n`)
    await page.locator(`[data-chat-turn-state="${outcome}"]`).waitFor()
    if (outcome === "cancelled") {
      // The initial page already confirmed this segment (canonical_seq=2).
      // Its commentary remains visible, and the reasoning is still reachable.
      assert.equal(await allToggles.count(),1)
      assert.equal(await toggle.getAttribute("aria-expanded"),"false")
      assert.equal(await page.getByText("LIVE THINKING",{exact:true}).count(),0)
      assert.equal(await page.getByText("LIVE PROCESS CONTENT",{exact:true}).isVisible(),true)
      await toggle.click()
    } else assert.equal(await allToggles.count(),0)
    await activity.waitFor({state:"hidden"})
    assert.equal(await page.getByText("LIVE PROCESS CONTENT",{exact:true}).isVisible(),true)
    assert.equal(await page.getByText("LIVE THINKING",{exact:true}).isVisible(),true)
    assert.equal(await page.locator('[data-chat-entry-role="system"]').count(), 0,
      "a terminal run event does not add a system message to the transcript")
    if (outcome !== "suspended") assert.ok(terminalMessages > 0,"history failure did not determine process visibility")
  }
  // The real Sidebar must consolidate inline canonical handoff without a page
  // reload or a successful terminal history response. Include the same empty
  // lifecycle interleaving that occurs between production model/tool chunks.
  status="streaming";resumeMode="none";terminalMessages=0;completionScenario=true
  const subscribed = page.waitForResponse(response=>new URL(response.url()).pathname.endsWith("/subscribe"))
  await page.goto(url)
  await subscribed
  await page.getByText("Lifecycle task",{exact:true}).waitFor()
  const publish = event => {
    assert.ok(streams.size,"real Sidebar stream is connected")
    for (const stream of streams) stream.write(`data: ${JSON.stringify({type:"event",event})}\n\n`)
  }
  const events=processCompletionEvents()
  const split=events.findIndex(event=>event.metadata.canonical_reconciliation)
  await activity.waitFor()
  const clock = await activity.elementHandle()
  const clockText = activity.locator('span[aria-hidden="true"]')
  await clockText.waitFor()
  const elapsedBeforeWork = await clockText.innerText()
  for (const event of events.slice(0,split)) publish(event)
  await page.getByRole("heading",{name:"FINAL ANSWER",exact:true}).waitFor()
  assert.ok(await clock.evaluate(node=>node.isConnected),"all stream phases share the original clock")
  await page.waitForFunction(before=>document.querySelector('[data-chat-run-activity] span[aria-hidden="true"]')?.textContent.trim()!==before.trim(),elapsedBeforeWork)
  assert.equal(await allToggles.count(),0)
  assert.equal(await page.getByText("INTERMEDIATE 2",{exact:true}).isVisible(),true,"running prose is still visible")
  assert.equal(await page.locator("[data-chat-process-mode]").getAttribute("data-chat-process-mode"),"stages")
  status="completed"
  const replyTime = "2026-10-21T01:02:00.000Z"
  for (const event of events.slice(split)) {
    publish(event.event === "assistant.snapshot" ? { ...event, role: "assistant", ts_ms: Date.parse(replyTime) } : event)
  }
  publish({run_id:"refresh-run",seq:events.at(-1).seq+1,ts_ms:1,stream:"run",scope:"run",event:"run.completed",content:null,
    metadata:{conversation_id:"refresh-conversation",execution_epoch:1,run_version:2,canonical_message_seq_end:6,canonical_reconcile_message_seq_end:6}})
  await page.waitForFunction(()=>document.querySelector("[data-chat-process-mode]")?.getAttribute("data-chat-process-mode")==="completed")
  await activity.waitFor({state:"hidden"})
  assert.equal(await allToggles.count(),1,"completed process has a single outer disclosure")
  assert.equal(await toggle.getAttribute("aria-expanded"),"false")
  for (const text of ["INTERMEDIATE 1","INTERMEDIATE 2"]) {
    assert.equal(await page.getByText(text,{exact:true}).isVisible(),true)
  }
  assert.equal(await page.getByText("Full final paragraph.",{exact:true}).isVisible(),true)
  assert.equal(await page.locator("table").isVisible(),true,"the entire final Markdown remains visible")
  const replyFooter = page.locator("[data-assistant-answer-footer]")
  await replyFooter.getByRole("button",{name:/Branch into a new conversation|在新对话中分支/}).waitFor()
  assert.equal(await replyFooter.locator("time").getAttribute("datetime"),replyTime,
    "canonical SSE owns the reply clock before history succeeds")
  if (process.env.CHAT_PROCESS_COMPLETION_SCREENSHOT) await page.screenshot({path:process.env.CHAT_PROCESS_COMPLETION_SCREENSHOT})
  const turnRows = await page.locator("[data-chat-entry-role]").evaluateAll(rows => rows.map(row => {
    const rect = row.getBoundingClientRect()
    return { role: row.dataset.chatEntryRole, top: rect.top, bottom: rect.bottom }
  }))
  assert.deepEqual(turnRows.map(row => row.role), ["user", "assistant"], "terminal handoff preserves transcript order")
  assert.ok(turnRows[0].bottom <= turnRows[1].top, "terminal handoff does not overlap the input and answer")
  assert.ok(terminalMessages>0,"inline handoff completed while terminal history was unavailable")
  await toggle.click()
  assert.equal(await toggle.getAttribute("aria-expanded"),"true")
  assert.equal(await groups.count(),3,"only intervening prose separates completed process groups")
  assert.equal(await page.locator("[data-tool-call-id]").count(),0)
  await openGroups()
  assert.equal(await page.locator("[data-tool-call-id]").count(),2,"original tool occurrences remain available")
  assert.deepEqual(await page.locator("[data-chat-process-row]").evaluateAll(rows=>
    rows.map(row=>row.querySelector("p,[data-chat-reasoning-preview],[data-tool-call-id],h1")?.textContent
      .match(/THINK [12]|INTERMEDIATE [12]|FINAL THINKING|FINAL ANSWER/)?.[0]).filter(Boolean)),
  ["THINK 1","INTERMEDIATE 1","THINK 2","INTERMEDIATE 2","FINAL THINKING","FINAL ANSWER"])

  // A child report arrives between two segments of the same run. Keep HTTP
  // history stale so the live result cannot accidentally pass via a reload.
  status="streaming";terminalMessages=0
  const nextStream=page.waitForResponse(response=>new URL(response.url()).pathname.endsWith("/subscribe"))
  await page.goto(url)
  await nextStream
  await page.getByText("Lifecycle task",{exact:true}).waitFor()
  let seq=20
  const frame=(event,content,metadata={})=>publish({run_id:"refresh-run",seq:++seq,ts_ms:1,stream:"chat",scope:"main",
    event,content,metadata:{conversation_id:"refresh-conversation",...metadata}})
  const section=(turn,anchor,phase)=>({transcript_segment:{id:`refresh-run:1:${turn}`,turn,execution_epoch:1},
    response_to_message_seq:anchor,assistant_phase:phase})
  const first=section(1,1,"commentary"), last=section(2,2,"final_answer")
  frame("model.text.delta","Inspecting files",first)
  await page.getByText("Inspecting files",{exact:true}).waitFor()
  const args = {description:"Read the project overview",prompt:"Read the README"}
  const call = {tool_call_id:"inspect",tool_name:"subagent_codex",full_arguments:JSON.stringify(args)}
  const commandError = "Sandbox command timed out"
  const tool = page.locator("[data-tool-call-id]").first()
  frame("tool.call.started","",{...first,...call})
  await page.locator('[data-tool-status="preparing"]').waitFor()
  frame("tool.call.delta",'{"description":"Read the project overview","prompt":"Read',{...first,...call})
  await tool.getByText(/Read the project overview/).waitFor()
  const originalTool = await tool.elementHandle()
  frame("tool.call.completed","",{...first,...call})
  await page.locator('[data-tool-status="pending"]').waitFor()
  frame("tool.call.dispatched","",{...first,...call})
  await page.locator('[data-tool-status="running"]').waitFor()
  assert.ok(await originalTool.evaluate(el=>el.isConnected),"dispatch updates the same row")
  await tool.click()
  frame("tool.result",commandError,{...first,...call,settlement_status:"failed"})
  await page.locator('[data-tool-status="failed"]').waitFor()
  const openTool = await tool.elementHandle()
  const focusedToolStillOpen = () => openTool.evaluate(el => el.isConnected && document.activeElement === el && el.getAttribute("aria-expanded") === "true")
  assert.ok(await focusedToolStillOpen())
  const progress={conversation_id:"refresh-conversation",message_id:"report",message_seq:2,kind:"guided",
    phase:"accepted",run_id:"refresh-run",run_state:"streaming",run_version:1,execution_epoch:1,
    agent_report:{task_id:"external-task",name:"Codex",content:"Verified the working directory",delivery_epoch:1}}
  frame("input.accepted","External agent report envelope",{input_progress:progress})
  await page.locator("[data-agent-report=external-task]").waitFor()
  assert.equal(await page.locator("[data-chat-entry-role=user]").count(),1)
  frame("model.text.delta","Directory inspected",last)
  await page.getByText("Directory inspected",{exact:true}).waitFor()
  assert.ok(await focusedToolStillOpen(),"the open tool retains its DOM node and focus across both report and response")
  await tool.evaluate(el => el.blur())
  status="completed"
  frame("tool.call.completed","",{...first,...call,canonical_reconciliation:true,canonical_message_seq:3,
    canonical_message:{content:"Inspecting files",tool_calls:[{id:call.tool_call_id,name:call.tool_name,input:args}]}})
  frame("tool.result",commandError,{...first,...call,canonical_reconciliation:true,canonical_message_seq:4,transcript_segment_complete:true,settlement_status:"failed"})
  frame("assistant.snapshot","Directory inspected",{...last,canonical_reconciliation:true,canonical_message_seq:5,transcript_segment_complete:true})
  publish({run_id:"refresh-run",seq:++seq,ts_ms:1,stream:"run",scope:"run",event:"run.completed",content:null,
    metadata:{conversation_id:"refresh-conversation",execution_epoch:1,run_version:2,canonical_message_seq_end:5,canonical_reconcile_message_seq_end:5}})
  await page.waitForFunction(()=>document.querySelector("[data-chat-process-mode]")?.getAttribute("data-chat-process-mode")==="completed")
  assert.equal(await toggle.count(),1)
  assert.equal(await toggle.getAttribute("aria-expanded"),"false")
  assert.equal(await page.getByText("Directory inspected",{exact:true}).count(),1)
  assert.equal(await page.locator("[data-tool-call-id]").count(),0,"the completed reply folds a prior tool error with the child report")
  await toggle.click()
  await openGroups()
  assert.equal(await tool.getAttribute("data-tool-status"),"failed","the original failed call returns on expansion")
  const report=page.locator("[data-agent-report=external-task]")
  await report.locator("summary").click()
  assert.equal(await report.locator("p").innerText(),"Verified the working directory")
  assert.equal(await page.getByText("External agent report envelope",{exact:true}).count(),0)
  // The server still retains both input IDs while neither appears in the HTTP tail.
  status="streaming"
  const reconnect = page.waitForResponse(response => new URL(response.url()).pathname.endsWith("/subscribe"))
  await page.goto(url)
  await reconnect
  await page.getByText("Lifecycle task",{exact:true}).waitFor()
  const legacy = {...progress}
  delete legacy.agent_report
  inputSources.set("report",progress)
  inputSources.set("guide",{...progress,message_id:"guide",message_seq:7,agent_report:null})
  frame("input.accepted","External agent report envelope",{replayed:true,input_progress:legacy})
  frame("input.accepted","Please also check the tests",{replayed:true,input_progress:{...legacy,message_id:"guide",message_seq:7}})
  await page.getByText("Please also check the tests",{exact:true}).waitFor()
  await page.locator("[data-agent-report=external-task]").waitFor()
  assert.ok(requestedSources.has("report") && requestedSources.has("guide"))
  assert.equal(await page.locator("[data-chat-entry-role=user]").count(),2)
  assert.equal(await page.getByText("External agent report envelope",{exact:true}).count(),0)
  const imageId = "00000000-0000-0000-0000-000000000001"
  inputSources.set("photo",{...progress,message_id:"photo",message_seq:8,agent_report:null,
    images:[{workspace_id:imageId,object_id:imageId,version_id:imageId,mime_type:"image/png",width:1,height:1,size_bytes:68}]})
  frame("model.text.delta","Before the photo",section(3,7,"commentary"))
  await page.getByText("Before the photo",{exact:true}).waitFor()
  frame("input.accepted","",{replayed:true,input_progress:{...legacy,message_id:"photo",message_seq:8}})
  frame("input.accepted","Envelope",{input_progress:{...progress,message_id:"photo-report",message_seq:9}})
  frame("model.text.delta","After the photo",section(4,9,"commentary"))
  const photo = page.locator('[data-chat-row-key="message:photo"] img')
  await photo.scrollIntoViewIfNeeded()
  await photo.waitFor()
  const answerRow = text => page.getByText(text,{exact:true}).locator("xpath=ancestor::*[@data-chat-entry-role='assistant'][1]")
  assert.notEqual(await answerRow("Before the photo").getAttribute("data-chat-row-key"),
    await answerRow("After the photo").getAttribute("data-chat-row-key"),"reports cannot merge across an image-only human input")

  let releaseSource
  lateSource = new Promise(resolve => { releaseSource = resolve })
  inputSources.set("late-report",{...progress,message_id:"late-report",message_seq:11,
    agent_report:{...progress.agent_report,task_id:"late-task"}})
  frame("input.accepted","old envelope",{replayed:true,input_progress:{...legacy,message_id:"late-report",message_seq:11}})
  const lateSection = section(5,11,"commentary"), lateCall = {...call,tool_call_id:"late-tool"}
  frame("tool.call.completed","",{...lateSection,...lateCall})
  frame("tool.result","Late tool output",{...lateSection,...lateCall,settlement_status:"succeeded"})
  const suffixTool = page.locator('[data-tool-call-id$=":tool:late-tool"]')
  await suffixTool.click()
  const focusedSuffix = await suffixTool.elementHandle()
  releaseSource()
  await page.locator("[data-agent-report=late-task]").waitFor()
  assert.ok(await focusedSuffix.evaluate(el=>el.isConnected && document.activeElement===el && el.getAttribute("aria-expanded")==="true"))
  await suffixTool.evaluate(el=>el.blur())
  await page.waitForFunction(() => {
    const row = document.querySelector('[data-tool-call-id$=":tool:late-tool"]')?.closest("[data-chat-entry-role]")
    return Boolean(row?.querySelector("[data-agent-report=late-task]"))
  })

  // Retry two failed tools within the same input, without emitting prose between attempts.
  const retryStream = page.waitForResponse(response => new URL(response.url()).pathname.endsWith("/subscribe"))
  await page.goto(url)
  await retryStream
  await page.getByText("Lifecycle task", { exact: true }).waitFor()
  for (const turn of [1, 2]) {
    const tool = {
      ...section(turn, 1),
      tool_call_id: `list-retry-${turn}`,
      tool_name: "workspace.list",
      full_arguments: JSON.stringify({ path: `folder-${turn}` }),
    }
    frame("model.reasoning.delta", `List attempt ${turn}`, section(turn, 1))
    frame("tool.call.completed", "", tool)
    frame("tool.result", `Directory error ${turn}`, { ...tool, settlement_status: "failed" })
  }
  const nextStep = section(3, 1)
  frame("model.reasoning.delta", "Preparing the next attempt", nextStep)
  const nextAttempt = page.getByText("Preparing the next attempt", { exact: true })
  await page.waitForFunction(() => document.querySelectorAll("[data-chat-reasoning-row]").length === 3)
  assert.equal(await nextAttempt.count(), 0, "an incomplete first line only displays the thinking row")
  frame("model.reasoning.delta", "\n\nUse a narrower query.\nMore detail", nextStep)
  const latestReasoning = page.getByText("Use a narrower query.", { exact: true })
  await latestReasoning.waitFor()
  assert.equal(await nextAttempt.count(), 0, "the preview advances to the latest completed first line")
  const failures = page.locator('[data-tool-call-id*="list-retry"][data-tool-status="failed"]')
  assert.equal(await allToggles.count(), 0, "retries stay in the same open process")
  assert.equal(await failures.count(), 2)

  const stats = page.locator("[data-conversation-statistics]")
  assert.equal(await stats.count(), 0, "an unmeasured first model call has no readings")
  const modelMeasurement = (executionEpoch = 1) => publish({
    run_id: "refresh-run", seq: ++seq, ts_ms: 1, stream: "agentic", scope: "run",
    event: "model.attempt.settled",
    metadata: { conversation_id: "refresh-conversation", source_run_id: "refresh-run", execution_epoch: executionEpoch },
  })
  const firstReading = {
    rounds: 1, steps: 1, input_tokens: 11_000, output_tokens: 1_000, total_tokens: 12_000,
    average_output_tokens_per_second: null, average_generation_tokens_per_second: 36,
    estimated: false, partial: false, cache: { read_tokens: 5_500, input_tokens: 11_000, partial: false },
    context: { input_tokens: 11_000, window_tokens: 110_000 }, recent_runs: {},
    live_execution: { run_id: "refresh-run", execution_epoch: 1 },
  }
  usageSnapshot = {
    ...firstReading, as_of_seq: seq + 1, rounds: 0, steps: 0, input_tokens: 1_000, output_tokens: 0, total_tokens: 1_000,
    average_generation_tokens_per_second: null, context: null, cache: null,
  }
  modelMeasurement()
  await stats.locator('[data-composer-stat="usage"]').filter({ hasText: /1K tok/ }).waitFor()
  assert.equal(await stats.locator('[data-composer-stat="activity"]').count(), 0, "a paid retry can show usage before the model step is counted")

  usageSnapshot = { ...firstReading, as_of_seq: seq + 1 }
  dropNextUsageRead = true
  modelMeasurement()
  const runningUsage = stats.locator('[data-composer-stat="usage"]').filter({ hasText: /12K tok.*50%/ })
  await runningUsage.waitFor({ timeout: 5000 })
  assert.match(await stats.locator('[data-composer-stat="activity"]').innerText(), /36 tok\/s/)
  assert.equal(await stats.locator('[data-composer-stat="context"]').innerText(), "10%")
  assert.equal(status, "streaming", "the dock renders the model measurement before run completion")
  frame("model.reasoning.delta", "Continuing with the next model request\n", section(4, 1))
  await page.getByText("Continuing with the next model request", { exact: true }).waitFor()
  assert.equal(await runningUsage.isVisible(), true, "a later streaming request preserves the previous reading")
  staleUsageOnNextRead = true
  await page.reload()
  await runningUsage.waitFor()
  assert.equal(status, "streaming", "a fresh detail read recovers statistics older than the restored message cursor")
  dropNextUsageRead = true
  const refreshedStream = page.waitForResponse(response => new URL(response.url()).pathname.endsWith("/subscribe"))
  await page.reload()
  await refreshedStream
  await runningUsage.waitFor()
  assert.equal(dropNextUsageRead, false, "recovery also handles a failed initial detail request")

  frame("run.resumed", "", { execution_epoch: 2, run_version: 2 })
  await runningUsage.waitFor({ state: "hidden" })
  usageSnapshot = {
    ...firstReading, as_of_seq: seq + 1, total_tokens: 13_000,
    live_execution: { run_id: "refresh-run", execution_epoch: 2 },
  }
  modelMeasurement(2)
  const resumedUsage = stats.locator('[data-composer-stat="usage"]').filter({ hasText: /13K tok/ })
  await resumedUsage.waitFor()
  staleRunOnNextUsageRead = true
  await page.reload()
  await resumedUsage.waitFor({ timeout: 5000 })

  // The snapshot already covers the start and part of the arguments.
  // The reconnected stream only delivers the remaining argument bytes.
  status = "streaming"
  usageSnapshot = undefined
  const draftCall = { ...section(1, 1, "commentary"), tool_call_id: "restored", tool_name: "subagent_codex" }
  const draftPrefix = '{"description":"Inspect '
  draftSnapshot = {
    through: ++seq,
    metadata: { ...draftCall, arguments_delta: draftPrefix, transcript_occurrence_id: "restored#1" },
  }
  const draftStream = page.waitForResponse(response => {
    const url = new URL(response.url())
    return url.pathname.endsWith("/subscribe") && url.searchParams.get("after_seq") === String(draftSnapshot.through)
  })
  await page.reload()
  await draftStream
  const restoredTool = page.locator('[data-tool-call-id="refresh-run:1:1:tool:restored"]')
  await restoredTool.getByText("Preparing arguments", { exact: true }).waitFor()
  await activity.waitFor()
  const restoredNode = await restoredTool.elementHandle()
  frame("tool.call.delta", 'build output","prompt":"Read', draftCall)
  await restoredTool.getByText(/Inspect build output/).waitFor()
  const frozenCall = { ...draftCall, full_arguments: JSON.stringify({ description: "Inspect build output", prompt: "Read the README" }) }
  frame("tool.call.completed", "", frozenCall)
  await page.locator('[data-tool-call-id$=":tool:restored"][data-tool-status="pending"]').waitFor()
  const quickCall = { ...draftCall, tool_call_id: "quick", tool_name: "tools" }
  frame("tool.call.completed", "", { ...quickCall, full_arguments: JSON.stringify({command:"search",query:"docs"}) })
  frame("tool.call.dispatched", "", draftCall)
  frame("tool.call.dispatched", "", quickCall)
  await restoredTool.getByText("Dispatched", { exact: true }).waitFor()
  // A faster peer settles first. It must update its own row before the whole batch returns.
  const quick = page.locator('[data-tool-call-id$=":tool:quick"]')
  await quick.getByText("Dispatched", { exact: true }).waitFor()
  const quickNode = await quick.elementHandle()
  frame("tool.result", JSON.stringify({
    matches:[{ name:"workspace.search", provider_id:"gateway-workspace", description:"Search workspace documents." }],
    next_cursor:"opaque-next-cursor",
  }), { ...quickCall, settlement_status: "succeeded" })
  await page.locator('[data-tool-call-id$=":tool:quick"][data-tool-status="succeeded"]').waitFor()
  assert.equal(await restoredTool.getAttribute("data-tool-status"), "running")
  await quick.click()
  const quickShell = quick.locator("..")
  await quickShell.getByText(/Search workspace documents/).waitFor()
  assert.doesNotMatch(await quickShell.innerText(), /opaque-next-cursor/)
  await quick.click()
  frame("tool.result", "Ready", { ...draftCall, settlement_status: "succeeded" })
  await page.locator('[data-tool-call-id$=":tool:restored"][data-tool-status="succeeded"]').waitFor()
  assert.ok(await restoredNode.evaluate(node => node.isConnected), "all restored updates use one tool row")
  assert.equal(await restoredTool.count(), 1)
  assert.equal(await quick.count(), 1)
  assert.ok(await quickNode.evaluate(node => node.isConnected), "later peer must not recreate the quick result")
  assert.ok(await restoredTool.evaluate((node, peer) => Boolean(node.compareDocumentPosition(peer) & Node.DOCUMENT_POSITION_FOLLOWING), quickNode), "tool rows retain call order")

  // Finalizer commits partial prose in the same segment as unfinished arguments.
  // First exercise the live handoff while terminal history is unavailable.
  const partial = section(2, 1, "commentary")
  const interrupted = { ...partial, tool_call_id: "interrupted", tool_name: "subagent_codex" }
  const interruptedArgs = '{"description":"Inspect pending files","prompt":"Read'
  const interruptedTool = page.locator('[data-tool-call-id="refresh-run:1:2:tool:interrupted"]')
  frame("model.text.delta", "Partial reply", partial)
  frame("tool.call.started", "", interrupted)
  frame("tool.call.delta", interruptedArgs, interrupted)
  await interruptedTool.getByText(/Inspect pending files/).waitFor()
  const interruptedNode = await interruptedTool.elementHandle()
  draftSnapshot = undefined
  status = "cancelled"
  terminalMessages = 0
  const answer = { ...partial, canonical_message_seq: 2, event_provenance: "canonical_transcript_finalizer" }
  publish({run_id:"refresh-run",seq:++seq,ts_ms:1,stream:"chat",scope:"main",role:"assistant",
    event:"assistant.snapshot",content:"Partial reply",metadata:{...answer,canonical_reconciliation:true,transcript_segment_complete:true}})
  publish({run_id:"refresh-run",seq:++seq,ts_ms:1,stream:"run",scope:"run",event:"run.cancelled",content:null,
    metadata:{conversation_id:"refresh-conversation",execution_epoch:1,run_version:2,canonical_message_seq_end:2,canonical_reconcile_message_seq_end:2}})
  await interruptedTool.getByText("Argument generation incomplete", { exact: true }).waitFor()
  assert.ok(await interruptedNode.evaluate(node => node.isConnected), "saving partial prose retains the original tool row")
  assert.ok(terminalMessages > 0, "the stopped state is visible while history is unavailable")
  const partialReply = page.getByText("Partial reply", { exact: true })
  assert.equal(await partialReply.count(), 1)

  draftSnapshot = {
    through: seq,
    answer,
    metadata: { ...interrupted, arguments_delta: interruptedArgs, transcript_occurrence_id: "interrupted#1" },
  }
  await page.reload()
  await interruptedTool.getByText("Argument generation incomplete", { exact: true }).waitFor()
  assert.equal(await interruptedTool.getAttribute("data-tool-status"), "preparing")
  assert.equal(await partialReply.count(), 1)
  assert.equal(await page.locator('[data-tool-status="failed"]').count(), 0)
  await page.getByRole("tab", { name: "Trajectory", exact: true }).click()
  const ledger = page.locator("[data-slot=conversation-trajectory]")
  const draftRow = ledger.locator('tr[data-kind="tool"]')
  await draftRow.getByText(/Argument generation incomplete/).first().waitFor()
  assert.notEqual(await draftRow.getAttribute("data-running"), "true")
  await draftRow.click()
  await ledger.getByRole("tab", { name: "Summary", exact: true }).click()
  await ledger.getByRole("tabpanel").getByText("Argument generation incomplete", { exact: true }).waitFor()
  assert.notEqual(await draftRow.getAttribute("data-error"), "true", "a cancelled draft has no failed tool receipt")
  // A live canonical settlement owns both the unstarted occurrence and its
  // approval card. No history response in this scenario contains the batch.
  status = "streaming"
  draftSnapshot = undefined
  const approvalStream = page.waitForResponse(response => new URL(response.url()).pathname.endsWith("/subscribe"))
  await page.goto(url)
  await approvalStream
  await page.getByText("Lifecycle task", { exact: true }).waitFor()
  const request = { id: "reuse", name: "exec_command", input: { command: "echo approval-fixture" } }
  const requestedCall = { tool_call_id: request.id, tool_name: request.name, full_arguments: JSON.stringify(request.input) }
  const approvalSegment = { ...section(1,1,"commentary"), ...requestedCall }
  frame("tool.call.completed", "", approvalSegment)
  frame("tool.result", "Before decision", { ...approvalSegment, settlement_status: "not_started" })
  const placeholder = page.locator('[data-tool-call-id="refresh-run:1:1:tool:reuse"]')
  await placeholder.waitFor()
  frame("tool.call.completed", "", { ...approvalSegment, canonical_reconciliation:true, canonical_message_seq:2,
    canonical_message:{content:"",tool_calls:[request]} })
  frame("tool.result", "Before decision", { ...approvalSegment, canonical_reconciliation:true, canonical_message_seq:3,
    transcript_segment_complete:true, settlement_status:"not_started",
    blocking_need:{kind:"approval",need_id:"shell",action:request.name,payload:{batch_size:1}} })
  const approvalCard = page.locator('[data-chat-entry-role="approval"]')
  await approvalCard.locator("pre").filter({hasText:request.input.command}).waitFor()
  assert.equal(await placeholder.count(),0,"only the approval owns this unstarted tool in dialogue")
  assert.equal(await approvalCard.count(),1)
  assert.equal(await approvalCard.getByRole("button",{name:"Approve",exact:true}).isDisabled(),true,
    "a tool settlement alone cannot authorize a response")
  const laterCall = { ...section(2,1,"commentary"), ...requestedCall }
  frame("tool.call.completed", "", laterCall)
  frame("tool.result", "Command failed after review", { ...laterCall, settlement_status:"failed" })
  await page.locator('[data-tool-call-id="refresh-run:1:2:tool:reuse"][data-tool-status="failed"]').waitFor()
  assert.equal(await page.locator("[data-tool-call-id]").count(),1,"later independent settlement keeps its own row")
  assert.equal(await approvalCard.count(),1,"later tool output cannot duplicate an approval")
  assert.deepEqual(errors,[])
  console.log("real Sidebar covers retries, canonical handoff, live statistics, and interrupted tool argument recovery")
} finally {
  await browser?.close()
  for (const stream of streams) stream.end()
  await server.close()
}
