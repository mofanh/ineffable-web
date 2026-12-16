import assert from "node:assert/strict"
import { existsSync } from "node:fs"
import { chromium } from "playwright-core"
import { createServer } from "vite"
const executablePath = [process.env.CHROME_PATH, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/chromium"].find(p => p && existsSync(p))
assert.ok(executablePath)
const server = await createServer({root:process.cwd(),logLevel:"error",server:{host:"127.0.0.1",port:0}})
let browser
const personal = "00000000-0000-0000-0000-000000000001"
const remoteDocument = {workspace_id:personal,object_id:"00000000-0000-0000-0003-000000000042",version_id:"00000000-0000-0000-0004-000000000042",mime_type:"text/csv"}
const png=Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNImHAAAAMEAbFEoab8AAAAAElFTkSuQmCC","base64")
const remoteImage = {workspace_id:personal,object_id:"00000000-0000-0000-0001-000000000042",version_id:"00000000-0000-0000-0002-000000000042",mime_type:"image/png",width:1,height:1,size_bytes:png.length}
try {
  await server.listen()
  browser=await chromium.launch({executablePath,headless:true})
  for (const scenario of ["normal", "image-only", "lost-ack", "new-draft", "navigate", "session-helper", "remount", "late-ack", "logout-ack", "session-ack", "workspace-draft", "human-none", "attachment", "sandbox-attachments"]) {
    console.log(`image send scenario: ${scenario}`)
    const idleInput = ["normal", "image-only", "lost-ack", "attachment", "sandbox-attachments"].includes(scenario)
    const page=await browser.newPage({viewport:{width:1200,height:900},locale:"en-US"})
    const errors=[];page.on("pageerror",e=>errors.push(e.message))
    await page.addInitScript(()=>{
      localStorage.setItem("ineffable.auth.access_token","fixture-token")
      localStorage.setItem("ineffable.auth.session_id","fixture-session")
      localStorage.setItem("ineffable.auth.access_expires_at",String(Date.now()/1000+3600))
      localStorage.setItem("ineffable.auth.workspace_id","00000000-0000-0000-0000-000000000001")
      localStorage.setItem("ineffable.chat.new_conversation_draft","true")
    })
    let releaseCreate;let releaseSend;let holdRefresh=false;let created=false;let releaseRefresh;let uploads=0;const sends=[]
    let finishAttachment
    let listedPath
    let machineStatus = "online"
    let browserFileUploads = 0
    const copies = new Map()
    let releaseCopy
    const waitUntil=async (condition,message)=>{
      const deadline=Date.now()+10000
      while(!condition()&&Date.now()<deadline) await page.waitForTimeout(20)
      assert.ok(condition(),message)
    }
    const conversation=id=>({id,title:id,current_run: scenario === "human-none" && id === "first" ? { id:"existing-run",status:"awaiting_human",is_live:false,is_streaming:false,accepts_guided_input:false,pending_need:{kind:"user_input",need_id:"existing-need",questions:[{id:"q",question:"Confirm the existing task",options:[{label:"Continue the original task"}]}]}} : null,metadata_json:{}})
    const resumes = []
    await page.route("**/gateway/v1/**",async route=>{
      const url=new URL(route.request().url());const path=url.pathname
      let body={items:[],profiles:[],environments:[],pending_inputs:[],events:[],next_seq:0}
      if(path.endsWith("auth/me")) { if(holdRefresh) await new Promise(resolve=>{releaseRefresh=resolve});body={user:{id:"user",role:"user",status:"active"},workspaces:[{id:"00000000-0000-0000-0000-000000000001",name:"Workspace",workspace_type:"personal"},...(scenario === "workspace-draft" ? [{id:"00000000-0000-0000-0000-000000000002",name:"Workspace B",workspace_type:"team"}] : [])],current_workspace_id:"00000000-0000-0000-0000-000000000001"}}
      else if(path.endsWith("conversations/list"))body={conversations:[...(created?[conversation("created")]:[]),...(["workspace-draft","human-none"].includes(scenario) ? [conversation("first")] : []),conversation("other")]}
      else if(path.endsWith("conversations/preferences")) body={timezone:"UTC",version:0,defaults_json:{}}
      else if(path.endsWith("conversations/create")) {await new Promise(resolve=>{releaseCreate=resolve});created=true;body=conversation("created")}
      else if(path.endsWith("conversations/get"))body=conversation(url.searchParams.get("conversation_id"))
      else if(path.endsWith("/directory"))body={objects:scenario==="normal"?[
        {id:remoteImage.object_id,workspace_id:personal,kind:"file",name:"saved.png",path:"saved.png",current_version_id:remoteImage.version_id,mime_type:remoteImage.mime_type},
      ]:[],next_cursor:null}
      else if(path.endsWith("/messages"))body={messages: scenario === "human-none" ? [{id:"canonical-wait",conversation_id:"first",run_id:"existing-run",role:"assistant",message_type:"text",content:"Waiting for your answer",timeline_seq:1,timeline_unit_id:"canonical-wait",canonical_seq:1,metadata_json:{},created_at:"2026-09-29T00:00:00Z",updated_at:"2026-09-29T00:00:00Z"}] : idleInput && sends.length && url.searchParams.get("conversation_id")==="created" ? [{id:"message",conversation_id:"created",role:"user",message_type:"input",content:sends[0].content,timeline_seq:1,timeline_unit_id:"message:message",canonical_seq:1,metadata_json:{images:sends[0].images,input_request_id:sends[0].input_request_id,input_progress:{message_id:"message",conversation_id:"created",kind:"pre_input",phase:"queued",queued_in_timeline:true}},created_at:"2026-10-28T00:00:00Z"}] : [],next_seq:0,page:{has_older:false,before:null}}
      else if(path.endsWith("models/profiles"))body={profiles:[{id:"vision",display_name:"Vision",supports_vision:true,is_default:true,enabled:true},{id:"vision-b",display_name:"Vision B",supports_vision:true,enabled:true}]}
      else if(path.endsWith("sandbox/environments"))body={providers:[{provider_id:"a",display_name:"Sandbox A",status:"online"},{provider_id:"b",display_name:"Sandbox B",status:machineStatus}],environments:[{environment_id:"sandbox-a",provider_id:"a",status:"ready"},{environment_id:"sandbox-b",provider_id:"b",status:"ready"}]}
      else if(path.endsWith("/images")){uploads++;body={image:{workspace_id:"00000000-0000-0000-0000-000000000001",object_id:`00000000-0000-0000-0001-00000000000${uploads}`,version_id:`00000000-0000-0000-0002-00000000000${uploads}`,mime_type:"image/png",width:1,height:1,size_bytes:png.length}}}
      else if(path.endsWith("/plugins/workbench")) body={available:[],installed:[],sources:[{source:"sandbox",enabled:true},{source:"workspace",enabled:true}]}
      else if(path.endsWith("/sandbox/execution-requests/file")) {
        const {environment_id, operation}=route.request().postDataJSON()
        assert.equal(environment_id,"sandbox-b")
        assert.equal(operation.operation,"list_dir")
        listedPath=operation.path
        body={environment_id,execution_session_id:"attachment-list"}
      }
      else if(path.endsWith("/sandbox/execution-sessions/attachment-list")) {
        const entries = listedPath === "." ? [{path:"reports",name:"reports",is_dir:true}] :
          ["report.csv","photo.png"].map(name=>({path:"reports/"+name,name,is_dir:false}))
        body={environment_id:"sandbox-b",execution_session_id:"attachment-list",status:"completed",metadata_json:{result:{kind:"list_dir",entries}}}
      }
      else if(path.endsWith("/attachments/from-sandbox")) {
        const {operation_id,environment_id,source_path}=route.request().postDataJSON()
        assert.equal(route.request().headers()["x-tenant-id"],personal)
        assert.equal(environment_id,"sandbox-b")
        assert.match(operation_id,/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
        assert.match(source_path,/^reports\/(report\.csv|photo\.png)$/)
        const previous = copies.get(operation_id)
        if (previous) assert.equal(previous.source,source_path)
        else copies.set(operation_id,{source:source_path,polls:0})
        body={status:"pending"}
      }
      else if(path.includes("/attachments/from-sandbox/")) {
        const transfer=copies.get(path.split("/").at(-1))
        assert.ok(transfer)
        transfer.polls++
        if (copies.size===1 && transfer.polls===1) await new Promise(resolve=>{releaseCopy=resolve})
        const file=transfer.source.endsWith(".png") ? remoteImage : remoteDocument
        body={status:"ready",file:{...file,path:"Saved/"+transfer.source}}
      }
      else if(path.endsWith("/"+remoteImage.version_id+"/image")) body={image:remoteImage}
      else if(path.endsWith("/attachments")) {
        browserFileUploads++
        assert.equal(url.searchParams.get("name"), "report.csv")
        assert.equal(route.request().postData(), "name,amount\nShipping,12\n")
        await new Promise(resolve => { finishAttachment = resolve })
        body={file:{workspaceId:"00000000-0000-0000-0000-000000000001",objectId:"00000000-0000-0000-0003-000000000001",versionId:"00000000-0000-0000-0004-000000000001",label:"report.csv"}}
      }
      else if(path.endsWith("/image-preview"))return route.fulfill({contentType:"image/png",body:png})
      else if(path.endsWith("/runs/resume")) {
        resumes.push(route.request().postDataJSON())
        assert.equal(route.request().headers()["x-tenant-id"],undefined,"resume must use the persisted run scope, not the composer draft")
        return route.fulfill({status:409,json:{error:"fixture resume observed"}})
      } else if(path.endsWith("/send")) {
        sends.push(route.request().postDataJSON())
        assert.deepEqual(sends.at(-1).runtime_overrides, { workspace: { mode: "disabled" } }, "ordinary chat clears any old default workspace binding")
        if (scenario === "lost-ack") return route.abort()
        if(["late-ack","logout-ack","session-ack"].includes(scenario)) await new Promise(resolve=>{releaseSend=resolve})
        body={status:"queued",queued_in_timeline:idleInput,queue_len:1,pending_id:1,message_id:"message",conversation_id:sends.at(-1).conversation_id,input_request_id:sends.at(-1).input_request_id}
      }
      else if(path.endsWith("/observations/access"))body={allowed:false}
      await route.fulfill({json:body})
    })
    await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/scripts/image-send-fixture.html`)
    await page.getByRole("button",{name:"New conversation",exact:true}).click()
    await page.waitForFunction(()=>[...document.querySelectorAll("button")].find(b=>b.getAttribute("aria-label")==="Add attachments or run commands")?.disabled===false)
    const composer=page.locator("textarea")
    const chooseModel = async (current, next) => {
      await page.getByTitle(current, { exact: true }).click()
      await page.getByRole("button", { name: /^Model / }).click()
      await page.getByRole("option", { name: next, exact: true }).click()
    }
    if (scenario === "human-none") {
      await page.getByRole("button", {name:"Select first",exact:true}).click()
      await page.getByText("Confirm the existing task", {exact:true}).waitFor()
      assert.equal(await page.getByRole("button", {name:/^Workspace:/}).count(), 0)
      await page.getByRole("radio", {name:"Continue the original task",exact:false}).click()
      await page.getByRole("button", {name:"Submit answer",exact:true}).click()
      await waitUntil(() => resumes.length === 1, "existing run must receive the answer without a composer workspace")
      assert.equal(resumes.length,1)
      assert.equal(resumes[0].run_id,"existing-run")
      assert.equal(resumes[0].resolution.need_id,"existing-need")
      assert.deepEqual(errors,[])
      await page.close(); continue
    }
    if (scenario === "workspace-draft") {
      await page.evaluate(() => {
        localStorage.setItem("ineffable.chat.workspace.first", "00000000-0000-0000-0000-000000000002")
        localStorage.setItem("ineffable.chat.runtime-selection-draft.first", JSON.stringify({version:1,modelProfileId:"vision",sandboxEnvironmentId:"",workspaceId:"deleted-team"}))
      })
      await page.getByRole("button", {name:"Select first",exact:true}).click()
      await page.getByRole("button", {name:"Select other",exact:true}).click()
      await page.getByRole("button", {name:"Select first",exact:true}).click()
      await page.reload()
      assert.equal(await page.getByRole("button", {name:/^Workspace:/}).count(), 0)
      await composer.fill("USER_SCOPE_AFTER_OLD_BINDING")
      await composer.press("Enter")
      await waitUntil(() => sends.length === 1, "stale workspace preferences must not block ordinary sends")
      assert.equal(sends[0].conversation_id,"first")
      assert.deepEqual(errors, [])
      await page.close(); continue
    }
    if (scenario === "attachment") {
      await chooseModel("No model selected", "Vision")
      await composer.fill("Please review shipping")
      const transfer = await page.evaluateHandle(() => {
        const data = new DataTransfer()
        data.items.add(new File(["name,amount\nShipping,12\n"], "report.csv", { type: "text/csv" }))
        return data
      })
      await composer.dispatchEvent("drop", { dataTransfer: transfer, bubbles: true })
      await waitUntil(() => !!finishAttachment, "generic drop must upload the exact file content")
      assert.equal(await page.getByRole("button", { name: "Send", exact: true }).isDisabled(), true)
      finishAttachment()
      await page.getByText("report.csv", { exact: true }).waitFor()
      await composer.press("Enter")
      await waitUntil(() => !!releaseCreate, "attachment must follow the new conversation admission")
      releaseCreate()
      await waitUntil(() => sends.length === 1, "send must include the saved attachment")
      assert.deepEqual(sends[0].images ?? [], [])
      assert.match(sends[0].content, /\[report\.csv\]\(workspace:\/\/00000000-0000-0000-0000-000000000001\/00000000-0000-0000-0003-000000000001\/00000000-0000-0000-0004-000000000001\)/)
      const message = page.locator('[data-user-message-text]').getByText("Please review shipping", { exact: true })
      await message.waitFor()
      await message.evaluate(node => {
        const range = document.createRange()
        range.selectNodeContents(node)
        window.getSelection().removeAllRanges()
        window.getSelection().addRange(range)
      })
      await page.getByRole("button", { name: "Quote in composer", exact: true }).click()
      assert.equal(await page.locator("[data-composer-quote] [data-quote-preview-text]").textContent(), "Please review shipping")
      assert.deepEqual(errors, [])
      await page.close(); continue
    }
    if (scenario === "sandbox-attachments") {
      await chooseModel("No model selected", "Vision")
      await page.getByRole("button", {name:/No Sandbox/}).click()
      await page.getByRole("option", {name:/Sandbox B/}).click()
      await page.evaluate(() => Object.defineProperty(crypto, "randomUUID", { configurable: true, value: undefined }))
      const dialog=page.getByRole("dialog", {name:"Add attachments"})
      const showAttachments=async () => {
        await page.getByRole("button", {name:"Add attachments or run commands",exact:true}).click()
        await page.getByRole("listbox", {name:"Conversation commands"}).getByRole("option", {name:"Add attachments",exact:true}).click()
      }
      machineStatus = "offline"
      await page.getByRole("button", {name:/Choose a Sandbox environment: Sandbox B/}).click()
      await page.getByRole("option", {name:/Sandbox B.*Offline/}).waitFor()
      await page.keyboard.press("Escape")
      await showAttachments()
      const picker = dialog.getByRole("combobox", {name:"Choose Sandbox"})
      await picker.waitFor()
      assert.doesNotMatch(await picker.innerText(), /Sandbox A/, "an offline choice cannot select the last remaining machine instead")
      assert.equal(listedPath, undefined)
      await page.keyboard.press("Escape")
      machineStatus = "online"
      await page.getByRole("button", {name:/Choose a Sandbox environment: Sandbox B/}).click()
      await page.getByRole("option", {name:/Sandbox B.*Ready/}).waitFor()
      await page.keyboard.press("Escape")
      const openAttachments=async () => {
        await showAttachments()
        await dialog.getByRole("option", {name:"reports",exact:true}).click()
        assert.match(await dialog.getByRole("combobox", {name:"Choose Sandbox"}).innerText(), /Sandbox B/)
      }
      await openAttachments()
      await dialog.getByRole("option", {name:"report.csv",exact:true}).click()
      await waitUntil(()=>releaseCopy,"the picker observes the remote upload receipt")
      await page.keyboard.press("Escape")
      await dialog.waitFor({state:"hidden"})
      releaseCopy()
      assert.equal(await page.getByText("report.csv", {exact:true}).count(),0,"closing the picker drops any late draft update")
      await openAttachments()
      await dialog.getByRole("option", {name:"report.csv",exact:true}).click()
      await dialog.waitFor({state:"hidden",timeout:6000}).catch(async error => {
        console.error("Sandbox attachment picker",await dialog.innerText(),[...copies.values()],errors)
        throw error
      })
      await page.locator("[data-workspace-file-tags]").getByText("report.csv", {exact:true}).waitFor()
      assert.equal(copies.size,1,"reopening and picking the same pending file reuses its upload request")
      await openAttachments()
      await dialog.getByRole("option", {name:"photo.png",exact:true}).click()
      await page.getByRole("button", {name:"Remove attachment",exact:true}).waitFor()
      await page.evaluate(() => { delete crypto.randomUUID })
      await composer.fill("Review both Sandbox attachments")
      await composer.press("Enter")
      await waitUntil(()=>releaseCreate,"the new conversation must reserve both attachments")
      releaseCreate()
      await waitUntil(()=>sends.length===1,"the normal send must include both saved versions")
      assert.equal(sends[0].images[0].version_id,remoteImage.version_id)
      assert.ok(sends[0].content.includes(`[report.csv](workspace://${personal}/${remoteDocument.object_id}/${remoteDocument.version_id})`))
      assert.equal(uploads+browserFileUploads,0,"machine attachments never use the browser byte upload endpoints")
      assert.deepEqual(errors,[])
      await page.close(); continue
    }
    if(scenario==="session-helper") await page.getByRole("button",{name:"Create through session",exact:true}).click()
    else {
      await chooseModel("No model selected", "Vision")
      if(scenario==="normal") {
        const add=page.getByRole("button",{name:"Add attachments or run commands",exact:true})
        const menu=page.getByRole("listbox",{name:"Conversation commands",exact:true})
        const addOptions = ["Reference a file or conversation", "Goal", "Plan mode", "Add attachments"]
        for(const width of [1200,390,320]) {
          await page.setViewportSize({width,height:900})
          await add.click()
          await menu.waitFor()
          await menu.evaluate(el=>Promise.all(el.getAnimations().map(animation=>animation.finished)))
          const addGroup=menu.getByRole("group",{name:"Add",exact:true})
          assert.equal(await addGroup.getByRole("option").count(), addOptions.length)
          for (const name of addOptions) await addGroup.getByRole("option", { name, exact: true }).waitFor()
          assert.ok(await menu.evaluate(el=>{const r=el.getBoundingClientRect();return r.left>=0&&r.right<=innerWidth}),"attachment menu must fit mobile viewport")
          if(process.env.IMAGE_MENU_SCREENSHOT_DIR) await page.screenshot({path:`${process.env.IMAGE_MENU_SCREENSHOT_DIR}/menu-${width}.png`})
          await page.keyboard.press("Escape")
          await menu.waitFor({state:"hidden"})
          assert.ok(await composer.evaluate(el=>el===document.activeElement),"Escape leaves focus in the composer")
        }
        await page.setViewportSize({width:1200,height:900})
        await composer.fill("/attach")
        await menu.getByRole("option",{name:"Add attachments",exact:true,selected:true}).waitFor()
        await composer.press("Enter")
        const dialog=page.getByRole("dialog")
        await dialog.waitFor()
        assert.equal(await composer.inputValue(), "", "the exact command only consumes its own token")
        await dialog.getByRole("button",{name:"Online spaces",exact:true}).click()
        await dialog.getByRole("option",{name:"saved.png",exact:true}).click()
        await dialog.waitFor({state:"hidden"})
        await page.getByRole("button",{name:"Remove attachment",exact:true}).click()
        assert.equal(uploads+copies.size,0,"choosing a Workspace image references the saved version directly")
        await add.click()
        await menu.getByRole("option",{name:"Add attachments",exact:true}).click()
        const chooser=page.waitForEvent("filechooser")
        await dialog.getByRole("button",{name:"Choose from this device",exact:true}).click()
        await (await chooser).setFiles({name:"original.png",mimeType:"image/png",buffer:png})
      } else await page.locator('input[type="file"]').setInputFiles({name:"original.png",mimeType:"image/png",buffer:png})
      await page.locator('img').first().waitFor()
      if(scenario==="normal" && process.env.IMAGE_MENU_SCREENSHOT_DIR) {
        await page.waitForFunction(()=>document.querySelector('img')?.getAttribute('src')?.startsWith('blob:'))
        await page.getByRole("listbox",{name:"Conversation commands",exact:true}).waitFor({state:"hidden"})
        await page.screenshot({path:`${process.env.IMAGE_MENU_SCREENSHOT_DIR}/attachment.png`})
      }
      await composer.fill(scenario === "image-only" ? "" : "ORIGINAL_SEND")
      await composer.press("Enter")
    }
    const deadline=Date.now()+10000
    while(!releaseCreate && Date.now()<deadline)await new Promise(r=>setTimeout(r,20))
    if (!releaseCreate) console.error(scenario, await page.locator("body").innerText(), errors)
    assert.ok(releaseCreate,"creation must be in flight")
    if(scenario==="remount") {
      holdRefresh=true
      const originalComposer = await composer.elementHandle()
      await page.getByRole("button",{name:"Refresh account",exact:true}).click()
      await waitUntil(()=>releaseRefresh,"refresh must be in flight")
      assert.equal(await originalComposer.evaluate(element => element.isConnected), true, "background refresh preserves composer and in-flight submission")
      holdRefresh=false;releaseRefresh()
      await composer.waitFor()
    }
    if(["late-ack","logout-ack","session-ack"].includes(scenario)) {
      releaseCreate()
      await waitUntil(()=>releaseSend,"send must be in flight")
      if(scenario==="logout-ack") {
        await page.getByRole("button",{name:"Logout",exact:true}).click()
        await composer.waitFor({state:"detached"})
        const before=await page.evaluate(()=>JSON.stringify({...localStorage}))
        releaseSend()
        await page.waitForTimeout(200)
        assert.equal(await page.evaluate(()=>JSON.stringify({...localStorage})),before,"late SSE must not write storage after logout")
        assert.deepEqual(errors,[])
        await page.close();continue
      }
    }
    if(scenario==="session-ack") {
      await page.evaluate(()=>{
        localStorage.setItem("ineffable.auth.session_id","replacement-session")
        localStorage.setItem("ineffable.auth.access_token","replacement-token")
        window.dispatchEvent(new StorageEvent("storage",{key:"ineffable.auth.access_token",newValue:"replacement-token"}))
      })
      await page.waitForFunction(()=>document.querySelector('[data-session]')?.textContent==="replacement-session")
      await composer.waitFor()
    }
    if(["new-draft","late-ack","session-ack"].includes(scenario))await page.getByRole("button",{name:"New conversation",exact:true}).click()
    else if(!idleInput) await page.getByRole("button",{name:"Select other",exact:true}).click()
    if(scenario!=="session-helper" && !idleInput) {
      await composer.fill("NEW_DRAFT")
      await page.locator('input[type="file"]').setInputFiles({name:"new.png",mimeType:"image/png",buffer:png})
      await page.waitForFunction(()=>document.querySelector('img')?.getAttribute('src')?.startsWith('blob:'))
    }
    if(["new-draft","late-ack","session-ack"].includes(scenario)) {
      await chooseModel("Vision", "Vision B")
      const sandboxButton=page.getByRole("button",{name:/No Sandbox/})
      await sandboxButton.click()
      await page.getByRole("option",{name:/Sandbox B/}).click()
    }
    if(["late-ack","session-ack"].includes(scenario)) releaseSend()
    else releaseCreate()
    if(scenario!=="session-helper") {
      const deadline=Date.now()+10000
      while(!sends.length&&Date.now()<deadline)await new Promise(r=>setTimeout(r,20))
      assert.equal(sends.length,1,"original authorized send must continue")
      assert.equal(sends[0].conversation_id,"created")
      assert.equal(sends[0].images[0].version_id,"00000000-0000-0000-0002-000000000001")
      if(scenario==="late-ack") {
        await page.waitForFunction(()=>localStorage.getItem("ineffable.chat.model.created")==="vision")
      } else if (scenario === "lost-ack") {
        await page.waitForFunction(() => document.querySelector("[data-selection]")?.textContent === "created")
      } else await page.waitForTimeout(150)
      assert.equal(await composer.inputValue(),idleInput?"":"NEW_DRAFT")
      assert.equal(await page.getByRole("button",{name:"Remove attachment",exact:true}).count(),idleInput?0:1,"new image draft must survive old acknowledgement")
      if(idleInput) {
        await page.locator('[data-chat-row-key="message:message"] img').waitFor()
        assert.equal(await page.locator('[data-chat-row-key="message:message"]').count(),1,"the received message retains its image before claim")
        assert.equal(await page.getByRole("button",{name:"Clear",exact:true}).count(),0,"idle image input does not enter the visible queue")
      }
      assert.equal(uploads,idleInput?1:2)
      assert.equal(await page.getByText("OLD_STREAM_OUTPUT",{exact:true}).count(),0)
    } else await page.waitForTimeout(200)
    assert.equal(await page.locator('[data-selection]').textContent(),idleInput?"created":["new-draft","late-ack","session-ack"].includes(scenario)?"new":"other")
    if(["new-draft","late-ack","session-ack"].includes(scenario)) {
      const readRecent=()=>page.evaluate(()=>[localStorage.getItem("ineffable.chat.model.new"),localStorage.getItem("ineffable.chat.sandbox.new")])
      assert.deepEqual(await readRecent(),["vision-b","sandbox-b"])
      await page.reload()
      await page.getByTitle("Vision B",{exact:true}).waitFor()
      assert.deepEqual(await readRecent(),["vision-b","sandbox-b"],"reload must preserve newer preferences")
    }
    assert.equal(await page.locator('input[type="file"]').count(),1,"conversation changes retain one attachment input")
    assert.deepEqual(errors,[])
    await page.close()
  }
  console.log("actual sidebar/session delayed creation and image draft isolation checks passed")
} finally {await browser?.close();await server.close()}
