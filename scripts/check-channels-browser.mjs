import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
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
  if (window !== window.top) return
  localStorage.setItem("ineffable.auth.access_token","test-token")
  localStorage.setItem("ineffable.auth.session_id","test-session")
  localStorage.setItem("ineffable.auth.access_expires_at",String(Date.now()/1000+3600))
 })
 const runtime={model_profile_id:"model-a",workspace_id:null,sandbox:{environment_id:"sandbox-offline"},capability_exposure:{mode:"smart"}}
 let nextSaveStatus=400;let connections=[];let saved;let patches=0;let delayedRefresh=false;let releaseRefresh;let refreshStarted=false
 const installation = (id, name, transport) => ({
   manifest: { api_version: 1, id, name, publisher: "tests", description: name, slots: ["page"], actions: transport ? ["normalize_event", "render_message", "render_attachment"] : ["parse_command"],
     dependencies: transport ? ["ineffable.im"] : [], permissions: [transport ? "channels.adapter" : "channels.manage"],
     channel: transport && { transport }, version: "1.1.0" },
   digest: "a".repeat(64), revision: randomUUID(), enabled: true, active: true, approved: true, config: {},
 })
 const im = installation("ineffable.im", "Messaging bots")
 const qq = installation("ineffable.qq", "QQ bot", "qqbot")
 const onebot = installation("ineffable.onebot", "OneBot", "onebot_v11")
 let installed = []
 let rotationAttempts = 0
 let socketCreated = 0
 let loseRotation = false
 let badModule = false
 let pendingModule
 const socketUrl = id => `ws://127.0.0.1:${server.httpServer.address().port}/gateway/v1/channel-connections/${id}/onebot/ws`
 await context.route("**/gateway/v1/**",async route=>{
  const req=route.request(),url=new URL(req.url());let body={}
  if (url.pathname.endsWith("/plugins/packages")) body = { admin: false, installed, available: [] }
  else if (url.pathname.endsWith("/module")) {
    const item = installed.find(entry => entry.manifest.id === url.pathname.split("/").at(-2))
    assert.ok(item.active && item.enabled && item.approved)
    if (pendingModule && item.manifest.id === pendingModule.id) {
      pendingModule.started()
      await pendingModule.ready
    }
    assert.equal(url.searchParams.get("revision"), item.revision)
    body = { revision: item === qq && badModule ? randomUUID() : item.revision, digest: item.digest,
      web: `() => ({api_version:1,title:${JSON.stringify(item.manifest.name)},body:""})` }
  } else if (url.pathname.endsWith("/check")) {
    const row = connections.find(entry => entry.id === url.pathname.split("/").at(-2))
    assert.equal(req.method(), "POST")
    assert.deepEqual(req.postDataJSON(), { package_revision: row.package_revision, expected_credential_version: row.credential_version })
    body = { issues: [] }
  } else if (url.pathname.endsWith("/rotate-token")) {
    rotationAttempts++
    assert.equal(req.method(), "POST")
    const row = connections.find(entry => entry.id === url.pathname.split("/").at(-2))
    assert.equal(row.protocol, "ineffable.onebot")
    assert.deepEqual(req.postDataJSON(), { package_revision: onebot.revision, expected_credential_version: row.credential_version })
    row.credential_version++
    row.enabled = false
    row.connected = false
    row.owner_external_id = null
    row.notification_sources = []
    if (loseRotation) return route.abort()
    body = { connection: row, token: "rotated-onebot-token" }
  } else if (url.pathname.endsWith("/channel-connections") && req.method() === "POST" &&
      req.postDataJSON().protocol === onebot.manifest.id) {
    socketCreated++
    const payload = req.postDataJSON()
    assert.deepEqual(payload, { protocol: onebot.manifest.id, package_revision: onebot.revision,
      display_name: "My OneBot", account_id: "7788", allowed_private_ids: [], allowed_group_ids: [],
      runtime_config: { ...runtime, sandbox: null } })
    const connection = { ...payload, id: randomUUID(), adapter_profile: "onebot_v11", adapter_active: true, credential_version: 1,
      owner_external_id: null, notification_sources: [], enabled: false, connected: false, runtime_config_json: payload.runtime_config }
    connections = [connection]
    body = { connection, token: "new-onebot-token" }
  } else if(url.pathname.endsWith("/channel-connections")&&req.method()==="POST") {
   assert.equal(req.postDataJSON().protocol, qq.manifest.id)
   assert.equal(req.postDataJSON().package_revision, qq.revision)
   if(nextSaveStatus) {
    const status=nextSaveStatus;nextSaveStatus=0
    if(status===400) assert.deepEqual(req.postDataJSON().runtime_config.sandbox,{environment_id:"sandbox-offline",required:true})
    await route.fulfill({status,json:{error:status===400?"selected sandbox is currently unavailable":"service unavailable"}})
    return
   }
   saved=req.postDataJSON();assert.equal(saved.enabled,undefined);assert.equal(saved.protocol,qq.manifest.id);assert.equal(saved.client_secret,"fixture-secret")
   assert.equal(saved.owner_user_id,undefined)
   assert.equal(saved.notification_sources,undefined)
   assert.equal(saved.expected_credential_version,undefined)
   assert.deepEqual(saved.runtime_config,{...runtime,sandbox:null})
   const connection={id:"12a45678-1234-4234-9234-123456789abc",...saved,notification_sources:[],adapter_profile:"qqbot",adapter_active:true,credential_version:1,runtime_config_json:saved.runtime_config,enabled:false,connected:false,webhook_verified_at:new Date().toISOString(),last_received_at:null}
   delete connection.client_secret
   connections=[connection];body={connection,token:"one-time-test-credential"}
  } else if(url.pathname.endsWith("/channel-connections")) body=connections
  else if(url.pathname.endsWith("/binding")&&req.method()==="POST"){
    const row = connections.find(entry => entry.id === url.pathname.split("/").at(-2))
    const firstBinding = !row.allowed_private_ids.length && !row.allowed_group_ids.length
    assert.deepEqual(req.postDataJSON(),{package_revision:row.package_revision,
      ...(firstBinding ? { enable_at_version: row.credential_version } : {})})
    assert.ok(!row.owner_external_id)
    if (firstBinding) assert.ok(!row.enabled)
    else assert.ok(row.enabled && row.allowed_private_ids.includes("456"))
    body={code:"fixture-only",expires_in_seconds:120}
  }
  else if(url.pathname.includes("/channel-connections/")&&req.method()==="PATCH") {
   patches++;saved=req.postDataJSON()
   assert.deepEqual(Object.keys(saved).sort(),["allowed_group_ids","allowed_private_ids","display_name","enabled","expected_credential_version","notification_sources","package_revision","runtime_config"])
   assert.equal(saved.package_revision, connections[0].package_revision)
   assert.ok(Array.isArray(saved.notification_sources))
   if (!saved.enabled || !saved.allowed_private_ids.includes(connections[0].owner_external_id)) {
     assert.deepEqual(saved.notification_sources, [])
   }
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
  else if(url.pathname.includes("/conversations/preferences")) body={timezone:"Asia/Shanghai",version:1,defaults_json:socketMode ? { ...runtime, sandbox: null } : runtime}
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
 async function checkGuide(dialog, platformHint) {
   await dialog.getByText("Attachments and approvals", { exact: true }).click()
   for (const command of ["/pending", "/approve <code>", "/deny <code>", "/answer <code> <answer>"]) {
     await dialog.getByText(command, { exact: true }).waitFor()
   }
   await dialog.getByText(platformHint, { exact: false }).waitFor()
   await dialog.getByText("10 MiB in total", { exact: false }).waitFor()
   assert.equal(await dialog.locator('[data-slot="app-dialog-body"]').evaluate(el => el.scrollWidth > el.clientWidth), false)
 }
 const click = (dialog, name) => dialog.getByRole("button", { name, exact: true }).click()
 const enableSwitch = dialog => dialog.getByRole("switch", { name: "Enable connection", exact: true })
 const notification = (dialog, name) => dialog.getByRole("switch", { name, exact: true })
 let socketMode = false
 const fixture = `http://127.0.0.1:${server.httpServer.address().port}/scripts/channels-fixture.html`
 const qqPath = fixture + "?adapter=" + qq.manifest.id
 const socketPath = fixture + "?adapter=" + onebot.manifest.id
 connections = ["qqbot", "onebot_v11"].map(protocol => ({ protocol, id: protocol, adapter_active: true, enabled: true,
   display_name: "Pending " + protocol, account_id: "9001", owner_external_id: "456", package_revision: null,
   adapter_profile: null, allowed_private_ids: [], allowed_group_ids: [] }))
 await page.goto(fixture + "?adapter=qqbot")
 // A stale response cannot restore native bots or suggest adopting them.
 await page.getByText("No bots yet", { exact: true }).waitFor()
 await page.getByRole("link", { name: "Browse plugins" }).waitFor()
 assert.equal(await page.locator("[data-channel]").count(), 0)
 assert.doesNotMatch(await page.locator("body").innerText(), /migrate automatically|Pending (qqbot|onebot_v11)/)
 assert.equal(await page.locator("[data-channel-create]").count(), 0)
 connections = []
 const custom = installation("example.qq", "Private QQ adapter", "qqbot")
 installed = [im, custom]
 await page.goto(fixture + "?adapter=example.qq")
 await page.locator('[data-channel-create="example.qq"]').waitFor()
 assert.equal(await page.locator('[data-channel-create="ineffable.qq"]').count(), 0)
 installed = [im, qq, onebot]
 connections = ["qqbot", "onebot_v11"].map(protocol => ({ protocol, id: protocol,
   package_revision: null, adapter_profile: null, enabled: false, display_name: "Obsolete" }))
 await page.goto(fixture + "?adapter=onebot_v11")
 await page.waitForFunction(() => document.querySelectorAll("select option").length === 3)
 assert.equal(await page.locator("[data-channel-create]").count(), 0)
 assert.equal(await page.locator("option[value=qqbot],option[value=onebot_v11]").count(), 0)
 await page.getByText("No bots yet", { exact: true }).waitFor()
 assert.equal(await page.locator("[data-channel]").count(), 0)
 connections = []
 badModule = true
 await page.goto(qqPath)
 await page.getByText("This platform plugin is unavailable", { exact: false }).waitFor()
 assert.equal(await page.locator("[data-channel-create]").count(), 0)
 badModule = false
 await page.goto(qqPath)
 await page.locator('[data-channel-create="ineffable.qq"]').waitFor()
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
 await click(dialog, "Next")
 await dialog.getByText("Model A",{exact:true}).waitFor()
 const close = dialog.getByRole("button", { name: "Close", exact: true })
 assert.deepEqual(await close.evaluate(el => [el.offsetWidth, el.offsetHeight]), [44, 44])
 await dialog.locator("input").nth(0).fill("My QQ")
 const requiredMachine = dialog.getByRole("switch", { name: "Require the selected machine to be online" })
 assert.equal(await requiredMachine.getAttribute("aria-checked"), "false")
 await requiredMachine.click()
 await dialog.getByText(/reject new chat requests/).waitFor()
 assert.equal(await dialog.getByRole("button", {name: "Get QR code"}).count(), 0)
 await click(dialog, "Next")
 assert.equal(await dialog.getByRole("combobox", { name: "Receive messages via" }).count(), 0)
 await dialog.locator("input").first().fill("123456")
 await dialog.locator("input[type=password]").fill("fixture-secret")
 assert.equal(await dialog.locator("textarea").count(), 0)
 await dialog.getByRole("button",{name:"Save",exact:true}).click()
 await dialog.getByText("The sandbox is offline or unavailable. Start it, or select no sandbox before saving.",{exact:true}).waitFor()
 assert.equal(await dialog.locator("input").first().isEnabled(),true)
 assert.equal(await dialog.getByRole("button",{name:"Save",exact:true}).isEnabled(),true)
 await click(dialog, "Back")
 assert.equal(await requiredMachine.getAttribute("aria-checked"), "true")
 await dialog.getByRole("button",{name:"Choose a Sandbox environment: Offline sandbox",exact:true}).click()
 await page.getByRole("option",{name:"None",exact:true}).click()
 await requiredMachine.waitFor({ state: "hidden" })
 await click(dialog, "Next")
 await dialog.getByRole("button",{name:"Save",exact:true}).click()
 const secret=page.getByRole("dialog",{name:"My QQ",exact:true})
 await secret.waitFor()
 assert.deepEqual(saved.allowed_private_ids,[])
 assert.deepEqual(saved.allowed_group_ids,[])
 await secret.getByText("/bind fixture-only", { exact: true }).waitFor()
 const url=await secret.locator("textarea").first().inputValue()
 assert.match(url,/^http:\/\/127.0.0.1:\d+\/gateway\/v1\/channel-connections\//)
 assert.equal(await secret.locator("textarea").count(),1)
 assert.ok(url.endsWith("/" + connections[0].id + "/webhook"))
 assert.equal(await secret.getByText("fixture-secret",{exact:true}).count(),0)
 await secret.getByRole("button",{name:"Close",exact:true}).click()
 assert.equal(await page.getByText("one-time-test-credential",{exact:true}).count(),0)
 await page.getByRole("button",{name:"Edit connection",exact:true}).click()
 assert.equal(await page.getByRole("dialog").getByRole("switch").isEnabled(),false)
 await page.getByRole("dialog").getByRole("button",{name:"Close",exact:true}).click()
 await page.locator("[data-channel-setup]").click()
 await secret.locator("[data-channel-bind]").click()
 await secret.getByText("/bind fixture-only",{exact:true}).waitFor()
 connections=[{...connections[0],owner_external_id:"456",credential_version:2,allowed_private_ids:["456"],enabled:true}]
 await secret.getByRole("button",{name:"Check again",exact:true}).click()
 await secret.getByText(/Send a direct message/).waitFor()
 await secret.getByRole("button", { name:"Back to bots" }).click()
 await page.getByText("Only me",{exact:true}).waitFor()
 assert.equal(await page.getByText("/bind fixture-only",{exact:true}).count(),0)
 await page.getByRole("button",{name:"Edit connection",exact:true}).click()
 dialog=page.getByRole("dialog",{name:"Edit connection",exact:true})
 const accessSettings = d => d.getByText("Platform credentials and chat access", { exact: true })
 assert.equal(await dialog.locator("textarea").first().isVisible(),false)
 await accessSettings(dialog).click()
 assert.equal(await dialog.locator("textarea").first().inputValue(),"456")
 await dialog.locator("textarea").nth(1).fill("789")
 await enableSwitch(dialog).click()
 assert.equal(await notification(dialog, "Automations").isEnabled(), false)
 await enableSwitch(dialog).click()
 for (const name of ["Automations", "Cross-conversation tasks", "Subagent tasks"]) {
   assert.equal(await notification(dialog, name).getAttribute("aria-checked"), "false")
 }
 await notification(dialog, "Automations").click()
 await notification(dialog, "Cross-conversation tasks").click()
 await dialog.getByRole("button",{name:"Save",exact:true}).click()
 await dialog.waitFor({state:"hidden"})
 assert.equal(patches,1);assert.equal(saved.enabled,true)
 assert.deepEqual(saved.notification_sources, ["automation", "task"])
 await page.getByText("Direct messages · Automations", { exact: false }).waitFor()
 await page.getByText("Enabled",{exact:true}).waitFor()
 await page.getByText(/^Last callback verification .+\d/).waitFor()
 await page.getByText("Check the callback URL under Chats and delivery.",{exact:false}).waitFor()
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
  assert.equal(await notification(winning, "Automations").getAttribute("aria-checked"), "true")
  if(disable) await enableSwitch(winning).click()
  else { await accessSettings(winning).click(); await winning.locator("textarea").nth(1).fill("") }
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
  assert.deepEqual(connections[0].notification_sources, disable ? [] : ["automation", "task"])
  assert.deepEqual(connections[0].allowed_group_ids,[])
  assert.equal(connections[0].display_name,"My QQ")
  assert.equal(await dialog.getByRole("button",{name:"Save",exact:true}).isEnabled(),false)
  await dialog.getByRole("button",{name:"Close",exact:true}).click()
 }
 await other.close()
 await page.getByText("Disabled",{exact:true}).waitFor()
 await page.getByRole("button",{name:"Chats and delivery"}).click()
 await checkGuide(page.getByRole("dialog"), "downloadable QQ file URL")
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
 delayedRefresh=false
 nextSaveStatus=503
 await page.getByRole("button",{name:"Connect QQ bot",exact:true}).click()
 dialog=page.getByRole("dialog",{name:"Connect QQ bot",exact:true})
 await click(dialog, "Next")
 await dialog.locator("input").nth(0).fill("Uncertain QQ")
 assert.equal(await dialog.getByRole("button", {name: "Get QR code"}).count(), 0)
 await click(dialog, "Next")
 assert.equal(await dialog.getByRole("combobox", { name: "Receive messages via" }).count(), 0)
 await dialog.locator("input").first().fill("456789")
 await dialog.locator("input[type=password]").fill("fixture-secret")
 await dialog.getByRole("button",{name:"Save",exact:true}).click()
 await dialog.getByText("service unavailable",{exact:true}).waitFor()
 assert.equal(await dialog.locator("input").first().isEnabled(),false)
 assert.equal(await dialog.getByRole("button",{name:"Save",exact:true}).isEnabled(),false)
 await dialog.getByRole("button",{name:"Close",exact:true}).click()
 // An old installation revision cannot be used for edits or owner binding.
 connections[0].package_revision = randomUUID()
 connections[0].owner_external_id = null
 await header.getByRole("button", { name: "Refresh" }).click()
 await page.getByText("Unavailable",{exact:true}).waitFor()
 assert.equal(await page.locator("[data-channel-setup], [data-channel-bind]").count(),0)
 assert.equal(await page.getByRole("button", { name: "Edit connection" }).isEnabled(), false)
 assert.equal(patches, 5)
 socketMode = true
 connections = []
 await page.goto(socketPath)
 await page.getByRole("button", { name: "Connect OneBot" }).click()
 const socketDialog = page.getByRole("dialog")
 await click(socketDialog, "Next")
 await socketDialog.getByText("Model A", { exact: true }).waitFor()
 assert.equal(await socketDialog.locator("input[type=password]").count(), 0)
 await socketDialog.locator("input").nth(0).fill("My OneBot")
 await click(socketDialog, "Next")
 await socketDialog.locator("input").first().fill("7788")
 assert.equal(await socketDialog.locator("textarea").count(),0)
 await socketDialog.getByRole("button", { name: "Save", exact: true }).click()
 await socketDialog.getByText("Reverse WebSocket URL", { exact: true }).waitFor()
 const created = connections[0]
 assert.equal(await socketDialog.locator("textarea").first().inputValue(), socketUrl(created.id))
 assert.equal(await socketDialog.locator("textarea").nth(1).inputValue(), "new-onebot-token")
 assert.equal(socketCreated, 1)
 await socketDialog.getByText("/bind fixture-only", { exact: true }).waitFor()
 await socketDialog.getByText(/start automatically/).waitFor()
 assert.doesNotMatch(await socketDialog.innerText(), /callback|webhook/i)
 const first = page.locator(`[data-channel="${created.id}"]`)
 // A verified owner activates the new socket, without a preliminary grant or re-enable.
 connections[0] = { ...created, owner_external_id: "456", enabled: true, allowed_private_ids: ["456"], connected: false,
   credential_version: created.credential_version + 1 }
 await socketDialog.getByRole("button", { name: "Check again", exact: true }).click()
 await socketDialog.getByText(/Send a direct message/).waitFor()
 assert.equal(await socketDialog.locator("textarea").count(), 1)
 assert.doesNotMatch(await socketDialog.innerText(), /fixture-only/)
 await socketDialog.getByRole("button", { name: "Close", exact: true }).click()
 await first.getByText("Waiting for connection", { exact: true }).waitFor()
 connections[0].connected = true
 await header.getByRole("button", { name: "Refresh" }).click()
 await first.getByText("Connected", { exact: true }).waitFor()
 await first.getByText("Only me", { exact: true }).waitFor()
 assert.equal(await first.locator("[data-channel-bind]").count(), 0)
 assert.equal(await first.getByRole("button", { name: "Unbind" }).isEnabled(), true)
 // Existing custom access must survive a rebind. This flow does not opt into automatic activation.
 connections[0] = { ...connections[0], owner_external_id: null, allowed_group_ids: ["9876"], credential_version: 3 }
 await header.getByRole("button", { name: "Refresh" }).click()
 await first.getByText("Identity verification required", { exact: true }).waitFor()
 await first.locator("[data-channel-setup]").click()
 await socketDialog.locator("[data-channel-bind]").click()
 await socketDialog.getByText("/bind fixture-only", { exact: true }).waitFor()
 await socketDialog.getByText("Verification disables the connection.", { exact: false }).waitFor()
 connections[0] = { ...connections[0], owner_external_id: "456", enabled: false, connected: false,
   credential_version: connections[0].credential_version + 1 }
 await socketDialog.getByRole("button", { name: "Check again", exact: true }).click()
 await socketDialog.getByText("Disabled", { exact: true }).waitFor()
 await socketDialog.getByRole("button", { name: "Close", exact: true }).click()
 await first.getByText("Disabled", { exact: true }).waitFor()
 await first.getByRole("button", { name: "Edit connection" }).click()
 await enableSwitch(socketDialog).click()
 await notification(socketDialog, "Subagent tasks").click()
 await accessSettings(socketDialog).click()
 await socketDialog.locator("textarea").first().fill("789")
 assert.equal(await notification(socketDialog, "Subagent tasks").isEnabled(), false)
 await socketDialog.getByRole("button", { name: "Allow my direct messages" }).click()
 assert.equal(await notification(socketDialog, "Subagent tasks").getAttribute("aria-checked"), "false")
 await notification(socketDialog, "Subagent tasks").click()
 await socketDialog.getByRole("button", { name: "Save", exact: true }).click()
 await first.getByText("Direct messages · Subagent tasks", { exact: true }).waitFor()
 assert.deepEqual(saved.allowed_private_ids, ["789", "456"])
 assert.deepEqual(saved.notification_sources, ["subagent"])
 assert.equal(await page.evaluate(() => /fixture-only/.test(JSON.stringify([localStorage,sessionStorage]))), false)
 await first.getByRole("button", { name: "Chats and delivery" }).click()
 await checkGuide(socketDialog, "array message segments")
 assert.equal(await socketDialog.locator("textarea").first().inputValue(), socketUrl(created.id))
 assert.equal(await socketDialog.locator("textarea").count(), 1)
 assert.equal(await socketDialog.getByText("Access token", { exact: true }).count(), 0)
 await socketDialog.getByRole("button", { name: "Close", exact: true }).click()
 const rotate = first.getByRole("button", { name: "Reset credential" })
 async function confirmRotation() {
   await rotate.click()
   await page.getByRole("alertdialog").getByRole("button", { name: "Reset credential" }).click()
 }
 await confirmRotation()
 await socketDialog.getByText("Access token", { exact: true }).waitFor()
 assert.equal(await socketDialog.locator("textarea").nth(1).inputValue(), "rotated-onebot-token")
 await socketDialog.getByRole("button", { name: "Close", exact: true }).click()
 await first.getByText("Disabled", { exact: true }).waitFor()
 assert.equal(rotationAttempts, 1)
 assert.equal(await first.locator("[data-channel-bind]").count(), 0)
 assert.equal(await first.getByText("Direct messages · Subagent tasks", { exact: true }).count(), 0)
 assert.equal(await page.evaluate(() => /onebot-token/.test(JSON.stringify([localStorage,sessionStorage]))), false)
 connections.push({ ...connections[0], id: randomUUID(), account_id: "7789", display_name: "Second OneBot", runtime_config_json: null })
 await header.getByRole("button", { name: "Refresh" }).click()
 const second = page.locator(`[data-channel="${connections[1].id}"]`)
 // Disabled rows from before runtime configuration was introduced must
 // reopen with no model, even though the owner has a current default.
 await second.getByRole("button", { name: "Edit connection" }).click()
 await socketDialog.getByText("No model selected", { exact: true }).waitFor()
 assert.equal(await socketDialog.getByRole("button", { name: "Save", exact: true }).isEnabled(), false)
 await socketDialog.getByRole("button", { name: "Close", exact: true }).click()
 loseRotation = true
 await confirmRotation()
 await first.getByText("The credential reset is unconfirmed.", { exact: false }).waitFor()
 assert.equal(await rotate.isEnabled(), false)
 assert.equal(await second.getByRole("button", { name: "Reset credential" }).isEnabled(), true)
 await page.getByRole("combobox", { name: "Platform" }).selectOption("")
 await first.getByRole("button", { name: "Refresh and review" }).click()
 await first.getByRole("button", { name: "Refresh and review" }).waitFor({ state: "hidden" })
 assert.equal(await rotate.isEnabled(), true)
 assert.equal(rotationAttempts, 2, "checking a lost rotation must not resend it")
 await first.getByRole("button", { name: "Edit connection" }).click()
 await socketDialog.getByText("Edit connection", { exact: true }).waitFor()
 onebot.active = false
 await page.evaluate(() => window.dispatchEvent(new Event("focus")))
 await socketDialog.waitFor({ state: "hidden" })
 await first.getByText("Unavailable", { exact: true }).waitFor()
 assert.equal(await rotate.isEnabled(), false)
 assert.equal(await page.locator("[data-channel-create]").count(), 0)
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false)
 const feishu = installation("ineffable.feishu", "Feishu", "lark")
 installed = [im, feishu]
 connections = [{ ...connections[0], protocol: feishu.manifest.id, adapter_profile: "lark",
   display_name: "My Feishu", account_id: "cli_fixture", package_revision: feishu.revision,
   webhook_verified_at: new Date().toISOString(), owner_external_id: "456", enabled: true }]
 await page.setViewportSize({ width: 1280, height: 800 })
 for (const legacy of [im, feishu]) {
   const current = legacy.manifest
   legacy.manifest = { ...current, version: "1.0.0", actions: current.actions.filter(key => key !== "render_attachment") }
   const hold = Promise.withResolvers()
   const started = Promise.withResolvers()
   pendingModule = { id: feishu.manifest.id, started: started.resolve, ready: hold.promise }
   await page.goto(fixture + "?adapter=" + feishu.manifest.id)
   await started.promise
   await page.getByRole("combobox", { name: "Platform" }).waitFor()
   assert.equal(await page.getByRole("button", { name: "Chats and delivery" }).count(), 0)
   hold.resolve()
   pendingModule = null
   await page.getByRole("button", { name: "Chats and delivery" }).click()
   await page.getByText("Update Messaging bots and the platform plugin", { exact: false }).waitFor()
   assert.equal(await page.getByText("/pending", { exact: true }).count(), 0)
   legacy.manifest = current
 }
 await page.goto(fixture + "?adapter=" + feishu.manifest.id)
 await page.getByRole("button", { name: "Chats and delivery" }).click()
 await checkGuide(page.getByRole("dialog"), "Feishu bot")
 await page.getByRole("button", { name: "Close", exact: true }).click()
 await page.evaluate(async () => { await (await import("/src/lib/i18n/i18n.ts")).i18n.changeLanguage("zh-CN") })
 await page.getByRole("button", { name: "编辑连接", exact: true }).click()
 await page.getByText("本人私聊通知", { exact: true }).waitFor()
 assert.equal(await notification(page.getByRole("dialog"),"自动化任务").isEnabled(), true)
 assert.deepEqual(errors,[])
 console.log("owned channel configuration, credentials, payload and mobile checks passed")
} finally {await browser?.close();await server.close()}
