import assert from "node:assert/strict"
import { existsSync } from "node:fs"
import { chromium } from "playwright-core"
import { createServer } from "vite"
const executablePath=[process.env.CHROME_PATH,"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome","/usr/bin/google-chrome","/usr/bin/chromium"].find(p=>p&&existsSync(p))
assert.ok(executablePath)
const server=await createServer({root:process.cwd(),logLevel:"error",server:{host:"127.0.0.1",port:0}})
let browser
try {
 await server.listen();browser=await chromium.launch({executablePath,headless:true})
 const context=await browser.newContext({viewport:{width:390,height:844}})
 const page=await context.newPage()
 const errors=[];page.on("pageerror",e=>errors.push(e.message))
 await context.addInitScript(()=>{
  localStorage.setItem("ineffable.auth.access_token","test-token")
  localStorage.setItem("ineffable.auth.session_id","test-session")
  localStorage.setItem("ineffable.auth.access_expires_at",String(Date.now()/1000+3600))
 })
 const runtime={model_profile_id:"model-a",workspace_id:null,sandbox:{environment_id:"sandbox-offline"},capability_exposure:{mode:"smart"}}
 let nextSaveStatus=400;let connections=[];let saved;let patches=0;let delayedRefresh=false;let releaseRefresh;let refreshStarted=false
 await context.route("**/gateway/v1/**",async route=>{
  const req=route.request(),url=new URL(req.url());let body={}
  if(url.pathname.endsWith("/channel-connections")&&req.method()==="POST") {
   if(nextSaveStatus) {
    const status=nextSaveStatus;nextSaveStatus=0
    if(status===400) assert.deepEqual(req.postDataJSON().runtime_config.sandbox,{environment_id:"sandbox-offline"})
    await route.fulfill({status,json:{error:status===400?"selected sandbox is currently unavailable":"service unavailable"}})
    return
   }
   saved=req.postDataJSON();assert.equal(saved.enabled,undefined);assert.equal(saved.protocol,"qqbot");assert.equal(saved.client_secret,"fixture-secret")
   assert.equal(saved.owner_user_id,undefined)
   assert.equal(saved.expected_credential_version,undefined)
   assert.deepEqual(saved.runtime_config,{...runtime,sandbox:null})
   const connection={id:"12a45678-1234-4234-9234-123456789abc",...saved,credential_version:1,runtime_config_json:saved.runtime_config,enabled:false,connected:false,webhook_verified_at:new Date().toISOString(),last_received_at:null}
   connections=[connection];body={connection,token:"one-time-test-credential"}
  } else if(url.pathname.endsWith("/channel-connections")) body=connections
  else if(url.pathname.endsWith("/binding")&&req.method()==="POST"){
    assert.deepEqual(req.postDataJSON(),{})
    body={code:"fixture-only",expires_in_seconds:120}
  }
  else if(url.pathname.includes("/channel-connections/")&&req.method()==="PATCH") {
   patches++;saved=req.postDataJSON()
   assert.deepEqual(Object.keys(saved).sort(),["allowed_group_ids","allowed_private_ids","display_name","enabled","expected_credential_version","runtime_config"])
   if(saved.expected_credential_version!==connections[0].credential_version) {
    return route.fulfill({status:409,json:{error:"channel connection revision changed"}})
   }
   connections=[{...connections[0],...saved,credential_version:saved.expected_credential_version+1,runtime_config_json:saved.runtime_config}];body=connections[0]
  } else if(url.pathname.includes("/channel-connections/")) body={chats:[{chat_type:"private",external_chat_id:"456",conversation_id:"qq-conversation"}],deliveries:[
   {status:"outcome_unknown",count:1,error_category:"outcome_unknown",retryable:false,recovery_action:"verify_delivery"},
   {status:"failed",count:2,error_category:"reply_expired",retryable:false,recovery_action:"view_conversation"},
   {status:"failed",count:3,error_category:"reply_limit_exceeded",retryable:false,recovery_action:"view_conversation"},
   {status:"failed",count:4,error_category:"upstream_rejected",retryable:false,recovery_action:"check_connection"},
   {status:"failed",count:1,error_category:"rate_limited",retryable:false,recovery_action:"wait_for_quota"},
   {status:"failed",count:1,error_category:"send_permission_denied",retryable:false,recovery_action:"check_connection"},
   {status:"failed",count:1,error_category:"recipient_rejected",retryable:false,recovery_action:"check_recipient"},
   {status:"failed",count:1,error_category:"recipient_unavailable",retryable:false,recovery_action:"check_recipient"},
  ]}
  else if(url.pathname.includes("/conversations/preferences")) body={timezone:"Asia/Shanghai",version:1,defaults_json:runtime}
  else if(url.pathname.includes("auth/me")) body={user:{id:"owner",display_name:"Owner"},workspaces:[]}
  else if(url.pathname.includes("conversations/list")) {
   if(delayedRefresh){refreshStarted=true;await new Promise(resolve=>{releaseRefresh=resolve})}
   body={conversations:[{id:"qq-conversation",title:"QQ"},{id:"other",title:"Other"}]}
  }
  else if(url.pathname.includes("models/profiles")) body={profiles:[{id:"model-a",display_name:"Model A"}]}
  else if(url.pathname.includes("workspaces/list")) body={workspaces:[]}
  else if(url.pathname.includes("sandbox/environments")) body={providers:[{provider_id:"offline-provider",display_name:"Offline sandbox",status:"offline"}],environments:[{environment_id:"sandbox-offline",provider_id:"offline-provider",status:"offline"}]}
  else if(url.pathname.includes("capability-exposure/policy")) body={capability_exposure_policy:{policy:{allowed_modes:["smart","clean","custom","full"],exposure_budget:{max_count:24}}}}
  else if(url.pathname.includes("capability-catalog")) body={items:[]}
  await route.fulfill({json:body})
 })
 await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/scripts/channels-fixture.html`)
 const header = page.locator('[data-slot="app-page-header"]')
 const description = header.locator("p")
 await description.waitFor()
 assert.ok(await description.evaluate(el => el.offsetWidth >= el.closest("header").clientWidth - 1),
  "the mobile page description uses the full width below the actions")
 const refresh = header.getByRole("button", { name: "Refresh", exact: true })
 const refreshBox = await refresh.boundingBox()
 assert.equal(refreshBox.width, 44)
 assert.equal(refreshBox.height, 44)
 await page.getByRole("button",{name:"Connect QQ bot",exact:true}).click()
 let dialog=page.getByRole("dialog",{name:"Connect QQ bot",exact:true})
 await dialog.getByText("Model A",{exact:true}).waitFor()
 const close = dialog.getByRole("button", { name: "Close", exact: true })
 assert.deepEqual(await close.evaluate(el => [el.offsetWidth, el.offsetHeight]), [44, 44])
 await dialog.locator("input").nth(0).fill("My QQ")
 await dialog.locator("input").nth(1).fill("123456")
 await dialog.locator("input[type=password]").fill("fixture-secret")
 await dialog.locator("textarea").nth(0).fill("456\n789\n")
 await dialog.getByRole("button",{name:"Save",exact:true}).click()
 await dialog.getByText("The sandbox is offline or unavailable. Start it, or select no sandbox before saving.",{exact:true}).waitFor()
 assert.equal(await dialog.locator("input").first().isEnabled(),true)
 assert.equal(await dialog.getByRole("button",{name:"Save",exact:true}).isEnabled(),true)
 await dialog.getByRole("button",{name:"Choose a Sandbox environment: Offline sandbox",exact:true}).click()
 await page.getByRole("option",{name:"None",exact:true}).click()
 await dialog.getByRole("button",{name:"Save",exact:true}).click()
 const secret=page.getByRole("dialog",{name:"Configure official bot callback"})
 await secret.waitFor()
 assert.equal(saved.allowed_private_ids.length,2)
 const url=await secret.locator("textarea").first().inputValue()
 assert.match(url,/^http:\/\/127.0.0.1:\d+\/gateway\/v1\/channel-connections\//)
 assert.equal(await secret.locator("textarea").count(),1)
 assert.ok(url.endsWith("/qqbot/webhook"))
 assert.equal(await secret.getByText("fixture-secret",{exact:true}).count(),0)
 await secret.getByRole("button",{name:"Close",exact:true}).click()
 assert.equal(await page.getByText("one-time-test-credential",{exact:true}).count(),0)
 await page.getByRole("button",{name:"Edit connection",exact:true}).click()
 assert.equal(await page.getByRole("dialog").getByRole("switch").isEnabled(),false)
 await page.getByRole("dialog").getByRole("button",{name:"Close",exact:true}).click()
 await page.locator("[data-channel-bind]").click()
 await page.getByText("/bind fixture-only",{exact:true}).waitFor()
 connections=[{...connections[0],owner_external_id:"456",credential_version:2}]
 await page.getByRole("dialog").getByRole("button",{name:"Refresh",exact:true}).click()
 await page.getByText("Bound to 456",{exact:true}).waitFor()
 assert.equal(await page.getByText("/bind fixture-only",{exact:true}).count(),0)
 await page.getByRole("button",{name:"Edit connection",exact:true}).click()
 dialog=page.getByRole("dialog",{name:"Edit connection",exact:true})
 await dialog.getByRole("button",{name:"Allow my direct messages"}).click()
 await dialog.locator("textarea").nth(1).fill("789")
 await dialog.getByRole("switch").click()
 await dialog.getByRole("button",{name:"Save",exact:true}).click()
 await dialog.waitFor({state:"hidden"})
 assert.equal(patches,1);assert.equal(saved.enabled,true)
 await page.getByText("Enabled",{exact:true}).waitFor()
 await page.getByText("Callback verified",{exact:true}).waitFor()
 await page.getByText("Last received: No messages yet",{exact:true}).waitFor()
 const other=await context.newPage()
 other.on("pageerror",e=>errors.push(e.message))
 await other.goto(page.url())
 for (const disable of [false,true]) {
  const initial=connections[0]
  assert.equal(initial.enabled,true)
  for(const tab of [page,other]) await tab.getByRole("button",{name:"Edit connection",exact:true}).click()
  await dialog.locator("input").first().fill("Only a rename")
  const winning=other.getByRole("dialog")
  if(disable) await winning.getByRole("switch").click()
  else await winning.locator("textarea").nth(1).fill("")
  const winnerReload=other.waitForResponse(r=>r.url().endsWith("/channel-connections")&&r.request().method()==="GET")
  await winning.getByRole("button",{name:"Save",exact:true}).click()
  await winnerReload
  await winning.waitFor({state:"hidden"})
  const staleReload=page.waitForResponse(r=>r.url().endsWith("/channel-connections")&&r.request().method()==="GET")
  await dialog.getByRole("button",{name:"Save",exact:true}).click()
  await dialog.getByText("Connection settings changed.",{exact:false}).waitFor()
  await staleReload
  assert.equal(saved.expected_credential_version,initial.credential_version)
  assert.equal(saved.display_name,"Only a rename")
  assert.equal(saved.enabled,true)
  assert.deepEqual(saved.allowed_group_ids,initial.allowed_group_ids)
  assert.equal(connections[0].credential_version,initial.credential_version+1)
  assert.equal(connections[0].enabled,!disable)
  assert.deepEqual(connections[0].allowed_group_ids,[])
  assert.equal(connections[0].display_name,"My QQ")
  assert.equal(await dialog.getByRole("button",{name:"Save",exact:true}).isEnabled(),false)
  await dialog.getByRole("button",{name:"Close",exact:true}).click()
 }
 await other.close()
 await page.getByText("Disabled",{exact:true}).waitFor()
 await page.getByRole("button",{name:"Chats and delivery"}).click()
 await page.getByText("Unknown outcome · 1",{exact:true}).waitFor()
 await page.getByText("Reply window expired",{exact:true}).waitFor()
 await page.getByText("Reply limit reached",{exact:true}).waitFor()
 await page.getByText("Platform rejected delivery",{exact:true}).waitFor()
 await page.getByText("Check QQ for the message before taking action. This delivery will not be resent automatically.",{exact:true}).waitFor()
 assert.equal(await page.locator('[data-delivery-category="outcome_unknown"] button').count(),0)
 for (const reason of ["Platform sending limit reached", "Bot is not permitted to send proactively", "Recipient declined bot messages", "Friendship or group membership is unavailable"]) {
  await page.getByText(reason,{exact:true}).waitFor()
 }
 await page.getByText("Wait for the platform limit to reset before deciding to send again. No automatic resend.",{exact:true}).waitFor()
 assert.equal(await page.locator("[data-delivery-category]").count(),8)
 assert.equal(await page.locator("[data-delivery-category] button").count(),0)

 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false)
 await page.evaluate(()=>{window.fixtureOpenCount=0;window.addEventListener("ineffable:right-sidebar:open",()=>window.fixtureOpenCount++)})
 await page.getByRole("button",{name:"Private",exact:false}).click()
 await page.waitForFunction(()=>window.fixtureOpenCount===1)
 assert.equal(await page.locator("[data-selection]").textContent(),"qq-conversation")
 await page.getByRole("button",{name:"Chats and delivery"}).click()
 delayedRefresh=true
 await page.getByRole("button",{name:"Private",exact:false}).click()
 await page.waitForTimeout(100)
 assert.ok(refreshStarted)
 await page.getByRole("dialog").getByRole("button",{name:"Close",exact:true}).click()
 await page.getByRole("button",{name:"Select other fixture"}).click()
 const response=page.waitForResponse(r=>r.url().includes("conversations/list"))
 releaseRefresh();await response
 await page.waitForTimeout(50)
 assert.equal(await page.locator("[data-selection]").textContent(),"other")
 assert.equal(await page.evaluate(()=>window.fixtureOpenCount),1)
 nextSaveStatus=503
 await page.getByRole("button",{name:"Connect QQ bot",exact:true}).click()
 dialog=page.getByRole("dialog",{name:"Connect QQ bot",exact:true})
 await dialog.locator("input").nth(0).fill("Uncertain QQ")
 await dialog.locator("input").nth(1).fill("456789")
 await dialog.locator("input[type=password]").fill("fixture-secret")
 await dialog.getByRole("button",{name:"Save",exact:true}).click()
 await dialog.getByText("service unavailable",{exact:true}).waitFor()
 assert.equal(await dialog.locator("input").first().isEnabled(),false)
 assert.equal(await dialog.getByRole("button",{name:"Save",exact:true}).isEnabled(),false)
 assert.deepEqual(errors,[])
 console.log("owned channel configuration, credentials, payload and mobile checks passed")
} finally {await browser?.close();await server.close()}
