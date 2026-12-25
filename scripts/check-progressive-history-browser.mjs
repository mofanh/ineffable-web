import assert from "node:assert/strict"
import { existsSync } from "node:fs"
import { resolve } from "node:path"
import { chromium } from "playwright-core"
import { createServer } from "vite"

const executablePath = [process.env.CHROME_PATH,"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome","/usr/bin/google-chrome","/usr/bin/chromium"].find(path=>path && existsSync(path))
assert.ok(executablePath)
const streams = new Set()
const server = await createServer({root:process.cwd(),logLevel:"error",optimizeDeps:{entries:["scripts/live-refresh-fixture.html"]},plugins:[{
  name:"progressive-history-session",enforce:"pre",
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
  page.setDefaultTimeout(9000)
  const conversation = {id:"refresh-conversation",title:"History",current_run_id:"refresh-run",current_run:{
    id:"refresh-run", status:"completed", started_at:"2026-10-21T00:00:00Z",execution_epoch:1,
    version:2,lifecycle_seq:5,is_live:false,is_streaming:false,accepts_guided_input:false,resume_mode:"none",
  }}
  const common={conversation_id:conversation.id,created_at:"2026-10-21T00:00:00Z",updated_at:"2026-10-21T00:00:00Z"}
  const answer={...common,run_id:"refresh-run",role:"assistant",run_status:"completed",run_duration_ms:60000,
    timeline_seq:11,timeline_unit_id:"run:refresh-run:anchor:11"}
  const question=(n,content)=>({...common,id:"u"+n,role:"user",message_type:"input",content,
    canonical_seq:n,timeline_seq:n,timeline_unit_id:"message:u"+n,metadata_json:{}})
  const step=turn=>({transcript_segment:{id:"refresh-run:1:"+turn,turn,execution_epoch:1},
    response_to_message_id:"u10",response_to_message_seq:10})
  const first=[question(10,"Actual question"),
    {...answer,id:"marker",canonical_seq:16,message_type:"process_summary",content:"",metadata_json:{...step(3),history_first_seq:11}},
    {...answer,id:"last",canonical_seq:17,message_type:"output",content:"Final response",metadata_json:{...step(4),assistant_phase:"final_answer"}}]
  const processRows=detail=>[1,2,3].flatMap(turn=>[
    {...answer,id:"call"+turn,message_type:"tool_call",canonical_seq:9+turn*2,content:turn===3?"Interim progress":"",
      metadata_json:{...step(turn),assistant_phase:"commentary",tool_calls:[{id:"repeat",name:"workspace.read",...detail?{input:{path:"notes/"+turn+".md"}}:{}}]}},
    {...answer,id:turn===3?"marker":"result"+turn,role:"tool",message_type:"tool_result",canonical_seq:10+turn*2,content:detail?"Private result "+turn:"",
      metadata_json:{...step(turn),tool_call_id:"repeat",tool_name:"workspace.read",success:true,settlement_status:"succeeded"}},
  ])
  const retryLog=[]
  const reads=[]
  let fail=false, denied=false
  await page.route("**/gateway/**",async route=>{
    const {pathname:path,searchParams:params}=new URL(route.request().url())
    if(path.endsWith("/subscribe"))return route.continue()
    let body={items:[],profiles:[],environments:[],pending_inputs:[],events:[],next_seq:0}
    if(path.endsWith("/get"))body=conversation
    if(path.endsWith("/list"))body={items:[conversation]}
    if(path.endsWith("/observations/access"))body={allowed:false}
    if(path.endsWith("/messages")){
      const before=params.get("before")
      if(!before){
        reads.push(params.get("view"))
        body={messages:first,next_seq:5,model_retry_events:retryLog,page:{before:"history-v1:older",has_older:true}}
      } else if(before==="history-v1:older"){
        reads.push("older")
        if(denied){denied=false;return route.fulfill({status:403,json:{error:{message:"denied"}}})}
        body={messages:[question(1,"Previous question")],page:{has_older:false}}
      } else {
        const {detail,from,through}=JSON.parse(before.slice("history-v1:".length))
        reads.push([detail,from,through])
        if(denied){denied=false;return route.fulfill({status:403,json:{error:{message:"denied"}}})}
        if(fail){fail=false;return route.fulfill({status:503,json:{error:{message:"temporary"}}})}
        body={messages:processRows(detail).filter(m=>m.canonical_seq>=from&&m.canonical_seq<=through),page:{has_older:false}}
      }
    }
    await route.fulfill({json:body})
  })
  const url=`http://127.0.0.1:${server.httpServer.address().port}/scripts/live-refresh-fixture.html`
  const heading=page.locator("button[data-chat-turn-summary]")
  const groups=page.locator("[data-process-group] [data-chat-process-toggle]")
  const tools=page.locator("[data-tool-call-id]")
  const progress=page.getByText("Interim progress",{exact:true})
  for(const width of [1100,390]){
    reads.length=0
    await page.setViewportSize({width,height:850})
    await page.goto(url)
    await page.getByText("Final response",{exact:true}).waitFor()
    await heading.waitFor()
    assert.equal(await heading.getAttribute("aria-expanded"),"false")
    assert.equal(await progress.count(),0)
    assert.deepEqual(reads,["turns"])
    await page.getByRole("button",{name:/earlier messages|older messages/i}).click()
    await page.getByText("Previous question").waitFor()
    assert.deepEqual(reads,["turns","older"])
    await heading.click()
    await progress.waitFor()
    assert.equal(await groups.count(),2)
    assert.equal(await tools.count(),0)
    assert.deepEqual(reads.at(-1),[false,11,16])
    fail=true
    await groups.first().click()
    await page.getByRole("alert").getByRole("button").click()
    await tools.nth(1).waitFor()
    assert.deepEqual(reads.at(-1),[true,11,14])
    assert.equal(await tools.count(),2)
    await groups.last().click()
    await tools.nth(2).waitFor()
    assert.deepEqual(reads.at(-1),[true,15,16])
    assert.equal(await tools.count(),3)
    assert.equal(reads.filter(r => r[0]===true && r[1]===11).length,2,"first group was read once plus its explicit retry")
    await heading.click()
    assert.equal(await tools.count(),0)
    assert.equal(await progress.count(),0)
    await page.reload()
    await heading.waitFor()
    assert.equal(await heading.getAttribute("aria-expanded"),"false")
    await heading.click()
    await progress.waitFor()
    await groups.first().click()
    await tools.nth(1).waitFor()
    denied=true
    if(width===390) await page.getByRole("button",{name:/earlier messages|older messages/i}).click()
    else await groups.last().click()
    await page.getByRole("alert").first().waitFor()
    await tools.first().waitFor({state:"detached"})
    assert.equal(await progress.count(),0,"denial clears the process index too")
    assert.deepEqual(errors,[])
    console.log(width, "progressive history requests", JSON.stringify(reads))
  }

  // The failed last step has no message. Its retries survive a collapsed
  // process while a recovered step must wait for its own history page.
  const cause="model_upstream_unavailable"
  Object.assign(conversation.current_run,{status:"failed",failure_code:cause})
  first.pop()
  first[1].run_status=answer.run_status="failed"
  first[0].metadata_json={input_progress:{
    conversation_id:conversation.id,message_id:"u10",message_seq:10,kind:"ordinary",phase:"accepted",
    run_id:"refresh-run",run_state:"failed",execution_epoch:1,run_version:2,
    is_run_trigger:true,can_retry_input:false,run_error_code:cause,input_request_id:"req",
    goal_source:{id:"goal",round:12,round_limit:18,revision:1}}}
  function record(turn,event,attempt,data){
    retryLog.push({event,seq:100+retryLog.length,ts_ms:Date.now(),scope:"run",stream:"agentic",run_id:"refresh-run",
      metadata:{conversation_id:conversation.id,source_run_id:"refresh-run",execution_epoch:1,run_epoch:1,run_status:"failed",trigger_message_id:"u10",
        agent_event_data:{model_request_id:`refresh-run:1:model:${turn}`,turn,model_attempt:attempt,...data}}})
  }
  for(const [turn,total] of [[3,2],[4,6]]){
    for(let i=1;i<total;i++){
      record(turn,"model.retry.scheduled",i,{max_retries:5,http_status:503,delay_ms:500*2**(i-1),failure_category:cause})
      record(turn,"model.retry.started",i,{})
      record(turn,"model.attempt.settled",i,{failure_category:cause,latency_ms:70,status:"failed"})
    }
    record(turn,"model.attempt.settled",total,turn===3?{latency_ms:80,status:"succeeded"}:{failure_category:cause,latency_ms:61,status:"failed"})
  }
  retryLog.reverse()
  const failure=page.locator('[data-chat-turn-state="failed"]')
  const tail=page.locator("[data-model-attempt-anchor]")
  const retries=page.locator("[data-model-attempts]")
  async function checkTail(count){
    await tail.locator("summary").filter({hasText:"Model request retried (5)"}).waitFor()
    assert.equal(await retries.count(),count)
    assert.equal(await failure.count(),1)
    assert.equal(await page.locator('[data-model-attempt-anchor] + [data-chat-turn-state="failed"]').count(),1)
    assert.deepEqual(JSON.parse(await failure.locator("code").first().textContent()),{attempt:6,latency_ms:61})
  }
  for(const width of [1220,390]){
    await page.setViewportSize({width,height:850})
    reads.length=0
    await page.reload()
    await failure.waitFor()
    await checkTail(1)
    assert.deepEqual(reads,["turns"])
    await tail.locator("summary").click()
    assert.equal(await tail.locator("li").count(),6)
    await tail.locator("summary").click()
    await heading.click()
    await progress.waitFor()
    await checkTail(2)
    assert.deepEqual(await page.locator("[data-process-group], [data-model-attempts] summary, [data-chat-process-row=content], [data-chat-turn-state=failed]").evaluateAll(nodes=>
      nodes.map(n=>n.matches("summary")?n.textContent.match(/retried .(\d+)/)?.[1]:n.hasAttribute("data-process-group")?"group":n.hasAttribute("data-chat-turn-state")?"failed":"text")
    ),["group","1","text","group","5","failed"])
    await groups.first().click()
    await tools.nth(1).waitFor()
    await checkTail(2)
    await heading.click()
    await checkTail(1)
    assert.deepEqual(errors,[])
  }
} finally {
  await browser?.close()
  for(const stream of streams)stream.end()
  await server.close()
}
