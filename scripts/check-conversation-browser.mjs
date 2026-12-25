import assert from "node:assert/strict"
import { existsSync } from "node:fs"
import { chromium } from "playwright-core"
import { createServer } from "vite"

const executablePath = [process.env.CHROME_PATH, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/chromium"].find(path => path && existsSync(path))
assert.ok(executablePath, "Chrome required")
const server = await createServer({ root: process.cwd(), logLevel: "error", server: { host: "127.0.0.1", port: 0 } })
let browser
try {
  await server.listen()
  browser = await chromium.launch({ executablePath, headless: true })
  const page = await browser.newPage()
  const errors = []
  page.on("pageerror", error => errors.push(error.message))
  await page.addInitScript(() => {
    localStorage.setItem("ineffable.auth.access_token", "fixture-token")
    localStorage.setItem("ineffable.auth.session_id", "fixture-session")
    localStorage.setItem("ineffable.auth.access_expires_at", String(Date.now() / 1000 + 3600))
    localStorage.setItem("ineffable.chat.new_conversation_draft", "true")
  })
  let retiredCalls = 0
  const creates = []
  const renames = []
  const slowRename = Promise.withResolvers()
  const createdConversations = new Map()
  let releaseCreate
  const holdCreate = () => new Promise(resolve => { releaseCreate = resolve })
  let createGate = holdCreate()
  let rejectFirstCursor = true
  let admittedInput = null
  let releaseFirstSend
  const firstSendGate = new Promise(resolve => { releaseFirstSend = resolve })
  const workspace = "00000000-0000-0000-0000-000000000001"
  const root = { id: "today", title: "2026-09-15", last_message_at: "2026-09-15T10:00:00Z", current_run_id: "failed-root-run", current_run: {id:"failed-root-run",status:"failed",is_streaming:false,is_live:false} }
  const old = { ...root, id: "old", title: "2026-09-14", current_run_id:null, current_run:null }
  const failedInputId = "failed-input"
  const task = { id: "task", title: "Independent task", current_run: null }
  const directory = { id: "weekly", environment_id: "machine-one", path: "projects/weekly", title: "Weekly reports", created_at: "2026-09-14T10:00:00Z" }
  const machines = [
    [directory.environment_id, "Machine One"],
    ["machine-two", "Machine Two"],
  ]
  let permissionPreset
  let failPreferences = false
  let offlineEnvironment = null
  const directoryReads = []
  const directoryMoves = []
  const directories = [directory]
  const moveReceipt = Promise.withResolvers()
  const sidebarReceipt = Promise.withResolvers()
  let failRefresh = false
  let failDirectoryCheck = false
  let staleDirectoryCheck = false
  let directoryChecks = 0
  const sends = []
  const runs = new Map()
  const project = conversation => runs.has(conversation.id) ? {...conversation,current_run_id:runs.get(conversation.id).id,current_run:runs.get(conversation.id)} : conversation
  await page.route("**/gateway/v1/**", async route => {
    const url = new URL(route.request().url())
    const path = url.pathname
    let body = { items: [], profiles: [], environments: [], pending_inputs: [], events: [], next_seq: 0 }
    if (path.endsWith("auth/me")) body = { user: { id: "owner", status: "active", role: "user" }, workspaces: [{ id: workspace, name: "Workspace", workspace_type: "personal" }], current_workspace_id: workspace }
    else if (path.endsWith("conversations/preferences")) {
      if (failPreferences) return route.fulfill({ status: 503, json: { error: "Preferences unavailable" } })
      body = { timezone: "Asia/Shanghai", version: permissionPreset === "read_only" ? 8 : permissionPreset ? 7 : 0,
        defaults_json: { new_conversation_permission: permissionPreset } }
    }
    else if (path.endsWith("/created-1/tool-permissions")) body = { read_only: false, revision: 1, sandbox_environment_id: "machine-two", full_access: true }
    else if (/conversations\/[^/]+\/tool-permissions$/.test(path)) body = {
      read_only: path.includes("/created-"), revision: 1, sandbox_environment_id: null, full_access: null,
    }
    else if (path.endsWith("sandbox/tool-permissions")) body = { environments: [{ environment_id: "machine-two", full_access: false, revision: 0 }] }
    else if (path.endsWith("conversations/list") && failRefresh) {
      failRefresh = false
      return route.fulfill({ status: 500, json: { error: "Refresh failed after move" } })
    }
    else if (path.endsWith("conversations/list")) body = {
      conversations: [root, old, task, ...createdConversations.values()].map(project),
      working_directories: directories,
    }
    else if (path.endsWith("conversations/today")) { retiredCalls++; body = root }
    else if (path.endsWith("conversations/rename")) {
      const payload = route.request().postDataJSON()
      renames.push(payload)
      assert.equal(payload.conversation_id, old.id)
      if (renames.length === 2) return route.fulfill({ status: 500, json: { error: "Title save failed" } })
      if (renames.length === 3) await slowRename.promise
      old.title = payload.title
      body = old
    }
    else if (path.endsWith("sandbox/execution-requests/file")) {
      const { environment_id, operation } = route.request().postDataJSON()
      assert.equal(operation.operation, "list_dir")
      directoryReads.push(environment_id)
      body = { environment_id, execution_session_id: environment_id }
    }
    else if (path.includes("sandbox/execution-sessions/machine-")) {
      const id = path.split("/").at(-1)
      body = { environment_id: id, execution_session_id: id, status: "completed", metadata_json: { result: { kind: "list_dir", entries: [] } } }
    }
    else if (path.endsWith("conversations/working-directories")) {
      const payload = route.request().postDataJSON()
      assert.equal(payload.path, "projects/team")
      body = { ...payload, id: "team" }
      directories.push(body)
    }
    else if (path.endsWith("conversations/old/sidebar")) {
      const payload = route.request().postDataJSON()
      if (payload.action === "move") {
        directoryMoves.push(payload.working_directory_id)
        if (directoryMoves.length === 1) {
          await moveReceipt.promise
          failRefresh = true
        }
        if (directoryMoves.length === 2) await sidebarReceipt.promise
        old.working_directory_id = payload.working_directory_id
        if (directoryMoves.length >= 2 && directoryMoves.length <= 4) {
          failDirectoryCheck = directoryMoves.length === 2
          staleDirectoryCheck = directoryMoves.length === 4
          return route.abort("connectionreset")
        }
      }
      body = old
    }
    else if (path.endsWith("conversations/create")) {
      const payload = route.request().postDataJSON()
      creates.push(payload)
      const id = "created-" + creates.length
      await createGate
      body = { id, title: payload.title, working_directory_id: payload.working_directory_id, current_run: null }
      createdConversations.set(id, body)
    }
    else if (path.endsWith("/events") && url.searchParams.get("conversation_id") === "created-1" && rejectFirstCursor) {
      rejectFirstCursor = false
      return route.fulfill({ status: 503, json: { error: "Cursor temporarily unavailable" } })
    }
    else if (path.endsWith("conversations/get")) {
      const id = url.searchParams.get("conversation_id")
      if (id === old.id && !url.searchParams.has("include_statistics") && directoryMoves.length > 1) {
        directoryChecks++
        if (failDirectoryCheck) return route.fulfill({ status: 503, json: { error: "Directory verification unavailable" } })
        if (staleDirectoryCheck) {
          staleDirectoryCheck = false
          return route.fulfill({ json: { ...old, working_directory_id: directory.id } })
        }
      }
      body = project(createdConversations.get(id) ?? [old, task].find(conversation => conversation.id === id) ?? root)
    }
    else if (path.endsWith("/messages")) {
      const conversationId = url.searchParams.get("conversation_id")
      const messages = [
        { id: "history", conversation_id: conversationId, message_seq: 1, role: "user", message_type: "input", content: "EXISTING_DAILY_HISTORY", metadata_json: { input_progress: { message_id: "history", conversation_id: conversationId, phase: "accepted", kind: "pre_input", task_source: { conversation_id: "old", run_id: "source-run" } } }, created_at: "2026-09-15T10:00:00Z" },
        { id: "result", conversation_id: conversationId, message_seq: 2, role: "system", message_type: "system", content: "Task run status data", metadata_json: { task_result: { conversation_id: "task", run_id: "task-run", outcome: "completed", title: "Task result card" } }, created_at: "2026-09-15T10:00:01Z" },
      ]
      const run = runs.get(conversationId)
      const submission = conversationId === old.id && sends.find(send => send.conversation_id === old.id)
      if (run && submission) {
        messages.push({
          id: failedInputId, conversation_id: conversationId, message_seq: 3, timeline_seq: 3,
          timeline_unit_id: "message:" + failedInputId, role: "user", message_type: "input",
          content: submission.content, created_at: "2026-09-15T10:00:02Z",
          metadata_json: { input_progress: {
            message_id: failedInputId, conversation_id: conversationId, message_seq: 3,
            input_request_id: submission.input_request_id, phase: "accepted", kind: "pre_input",
            run_id: run.id, run_state: run.status, execution_epoch: run.execution_epoch, run_version: run.version,
          } },
        })
      }
      body = { messages, next_seq: 0, page: { has_older: false, before: null } }
    }
    else if (path.endsWith("models/profiles")) body = { profiles: [{ id: "model", display_name: "Model", supports_tool_calls: true, enabled: true }] }
    else if (path.endsWith("sandbox/environments")) body = {
      providers: machines.map(([id, name]) => ({ provider_id: id, display_name: name, status: "online" })),
      environments: machines.map(([id]) => ({ environment_id: id, provider_id: id, status: id === offlineEnvironment ? "offline" : "ready" })),
    }
    else if (path.endsWith("/send")) {
      sends.push(route.request().postDataJSON())
      const payload=sends.at(-1)
      if (payload.conversation_id === "created-3" && sends.filter(send => send.conversation_id === "created-3").length === 1) {
        return route.fulfill({ contentType: "text/event-stream", body: ": receipt unavailable\n\n" })
      }
      runs.set(payload.conversation_id,{id:`new-${payload.conversation_id}`,status:"streaming",is_live:true,is_streaming:true,execution_epoch:1,lifecycle_seq:9,version:1})
      if (payload.conversation_id === "created-1") {
        admittedInput = { conversation_id: payload.conversation_id, input_request_id: payload.input_request_id, message_id: "00000000-0000-0000-0000-000000000004", phase: "queued", kind: "ordinary" }
        await firstSendGate
        return route.fulfill({ contentType: "text/event-stream", body: ": receipt lost\n\n" })
      }
      const messageId = payload.conversation_id === old.id ? failedInputId : `input-${sends.length}`
      return route.fulfill({json:{status:"queued",pending_id:sends.length,message_id:messageId,conversation_id:payload.conversation_id,input_request_id:payload.input_request_id}})
    }
    else if (path.endsWith("/created-1/pending-inputs") && admittedInput) {
      const ids = url.searchParams.get("message_ids")?.split(",") ?? []
      body = {
        pending_inputs: [{ id: 2, message_id: admittedInput.message_id }],
        input_progress: ids.includes(admittedInput.message_id) ? [admittedInput] : [],
      }
    }
    else if (path.endsWith("/subscribe")) {
      const id=url.searchParams.get("conversation_id"),run=runs.get(id)
      assert.ok(run,"only an actual run may be subscribed")
      runs.set(id,{...run,status:"failed",version:2,lifecycle_seq:10,is_live:false,is_streaming:false})
      return route.fulfill({contentType:"text/event-stream",body:`data: ${JSON.stringify({type:"event",event:{seq:10,event:"run.failed",content:"ROOT_FAILURE_FIXTURE",run_id:run.id,metadata:{conversation_id:id,execution_epoch:1,run_version:2}}})}\n\n`})
    }
    else if (path.endsWith("/observations/access")) body = { allowed: false }
    await route.fulfill({ json: body })
  })
  await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/scripts/image-send-fixture.html?navigation`)
  assert.equal(await page.getByRole("button",{name:"Go to today",exact:true}).count(),0)
  const nav = page.getByRole("navigation", { name: "Conversations", exact: true })
  await nav.getByRole("treeitem").filter({ hasText: "2026-09-14" }).click()
  await page.getByText("EXISTING_DAILY_HISTORY", {exact:true}).waitFor()
  assert.equal(await page.locator("textarea").first().getAttribute("readonly"),null)
  const originalViewport = page.viewportSize()
  for (const width of [900, 390]) {
    await page.setViewportSize({ width, height: originalViewport.height })
    const layout = await page.locator('[data-slot="chat-workbench"]').evaluate(workbench => {
      const header = workbench.querySelector(".conversation-header")
      const tabs = workbench.querySelector(".conversation-view-tabs")
      const scrollport = workbench.querySelector("[data-chat-scroll-region]")
      return {
        chromeHeight: tabs.getBoundingClientRect().bottom - header.getBoundingClientRect().top,
        headerBlur: getComputedStyle(header).backdropFilter,
        headerBackground: getComputedStyle(header).backgroundColor,
        tabsBottom: tabs.getBoundingClientRect().bottom,
        scrollTop: scrollport.getBoundingClientRect().top,
      }
    })
    assert.equal(layout.chromeHeight, 76, `${width}px: active conversation header and tabs`)
    assert.equal(layout.scrollTop, layout.tabsBottom, "the scrollport starts below the tabs")
    assert.equal(layout.headerBlur, "none")
    assert.equal(layout.headerBackground, "rgba(0, 0, 0, 0)")
  }
  await page.setViewportSize(originalViewport)
  await page.getByText("Task instruction from another conversation",{exact:true}).waitFor()
  await page.getByText("This run completed",{exact:true}).waitFor()
  const composer=page.locator("textarea").first()
  const directoryPicker = page.getByRole("button", { name: /^Working directory:/ })
  const sandboxPicker = page.getByRole("button", { name: /^Choose a Sandbox environment:/ })
  const currentDirectory = title => sandboxPicker.and(page.locator(`[aria-description="Working directory: ${title}"]`))
  const openDirectory = async title => {
    await (title ? currentDirectory(title) : sandboxPicker).click()
    await directoryPicker.click()
  }
  const directoryLocked = async () => {
    if (await sandboxPicker.isDisabled()) return true
    await sandboxPicker.click()
    await directoryPicker.waitFor()
    const locked = await directoryPicker.isDisabled()
    await page.keyboard.press("Escape")
    return locked
  }
  await sandboxPicker.click()
  await page.getByRole("option", { name: /Machine Two/ }).click()
  offlineEnvironment = "machine-two"
  await openDirectory("Default directory")
  await page.getByRole("option", { name: "Browse and add directory" }).click()
  const offlinePicker = page.getByRole("dialog", { name: "Add working directory" })
  const environment = offlinePicker.getByRole("combobox")
  await environment.waitFor()
  assert.equal(await environment.inputValue(), "", "offline preferred environment must not fall back")
  assert.deepEqual(directoryReads, [])
  assert.equal(await offlinePicker.getByRole("button", { name: "New folder" }).count(), 0)
  await environment.selectOption("machine-one")
  await offlinePicker.getByRole("button", { name: "New folder" }).waitFor()
  await offlinePicker.getByText("No subdirectories. Select this directory or create a folder.").waitFor()
  assert.deepEqual(directoryReads, ["machine-one"])
  offlineEnvironment = null
  await offlinePicker.getByRole("button", { name: "Cancel" }).click()
  await openDirectory("Default directory")
  const weekly = page.getByRole("option", { name: /Weekly reports.*projects\/weekly/ })
  const confirmation = page.getByRole("alertdialog", { name: "Switch execution environments too?" })
  await weekly.click()
  await confirmation.getByRole("button", { name: "Cancel" }).click()
  await sandboxPicker.filter({ hasText: "Machine Two" }).waitFor()
  assert.deepEqual(directoryMoves, [], "cancel leaves the directory and environment unchanged")
  await openDirectory()
  await weekly.click()
  await confirmation.getByRole("button", { name: "Switch to Machine One" }).click()
  await page.getByText("Changing working directory", { exact: true }).waitFor()
  await composer.fill("Hold this draft until the move completes")
  await composer.press("Enter")
  assert.equal(await directoryLocked(), true)
  const modelPicker = page.getByRole("button", { name: /^Choose a model:/ })
  assert.equal(await modelPicker.isDisabled(), true, "runtime preferences lock during a machine change")
  assert.equal(sends.length, 0, "the draft must not be sent to the previous directory")
  const failedRefresh = page.waitForResponse(response => response.url().includes("conversations/list") && response.status() === 500)
  moveReceipt.resolve()
  await failedRefresh
  await currentDirectory("Weekly reports").waitFor()
  await sandboxPicker.filter({ hasText: "Machine One" }).waitFor()
  assert.equal(await modelPicker.isEnabled(), true)
  assert.deepEqual(directoryMoves, [directory.id], "the confirmed move survives a failed list refresh")
  await nav.getByRole("treeitem").filter({ hasText: "2026-09-14" }).click({ button: "right" })
  await page.getByRole("menuitem", { name: /Move to working directory/ }).hover()
  await page.getByRole("menuitem", { name: "Default directory", exact: true }).click()
  await page.getByText("Changing working directory", { exact: true }).waitFor()
  await composer.press("Enter")
  assert.equal(await directoryLocked(), true)
  assert.equal(sends.length, 0, "a move from the sidebar blocks the composer too")
  sidebarReceipt.resolve()
  const verify = page.getByRole("button", { name: "Check directory again" })
  await verify.waitFor()
  await composer.press("Enter")
  assert.equal(sends.length, 0, "unknown commit cannot send under a stale path")
  const beforeVerification = directoryChecks
  failDirectoryCheck = false
  await verify.click()
  await currentDirectory("Default directory").waitFor()
  await verify.waitFor({ state: "hidden" })
  assert.ok(directoryChecks > beforeVerification)
  assert.deepEqual(directoryMoves, [directory.id, null], "verify reads the server without replaying the move")
  await openDirectory()
  const beforeLostReceipt = directoryChecks
  await weekly.click()
  await currentDirectory("Weekly reports").waitFor()
  await page.getByText("Changing working directory", { exact: true }).waitFor({ state: "hidden" })
  assert.ok(directoryChecks > beforeLostReceipt, "a lost acknowledgement is reconciled immediately")
  assert.deepEqual(directoryMoves, [directory.id, null, directory.id])
  await openDirectory()
  await page.getByRole("option", { name: "Default directory", exact: true }).click()
  await verify.waitFor()
  assert.equal(await directoryLocked(), true, "a read that raced a lost write is inconclusive")
  await verify.click()
  await currentDirectory("Default directory").waitFor()
  assert.deepEqual(directoryMoves, [directory.id, null, directory.id, null])
  await page.getByText("Changing working directory", { exact: true }).waitFor({ state: "hidden" })
  await composer.fill("Continue this old conversation")
  await composer.press("Enter")
  const failedInput = page.locator(`[data-chat-row-key="message:${failedInputId}"]`)
  const failureNotice = failedInput.locator('[data-chat-turn-state="failed"]')
  await failureNotice.getByText("Run failed. Check the trace for details.", { exact: true }).waitFor()
  assert.equal(await page.locator('[data-chat-turn-state="failed"]').count(), 1, "one notice on the accepted input when there is no assistant output")
  assert.equal(await failedInput.getByRole("button", { name: "Accepted; execution failed", exact: true }).count(), 0, "no duplicate input warning")
  assert.equal(await failureNotice.getByRole("button", { name: "Try again", exact: true }).count(), 0, "legacy receipt without retry authority")
  assert.equal(await page.getByText(/ROOT_FAILURE_FIXTURE/).count(), 0, "the failure status belongs to the accepted input")
  assert.equal(await page.locator('[data-chat-entry-role="system"]').count(), 1, "the real task result is the only system row")
  assert.equal(sends[0].conversation_id,"old")
  permissionPreset = "full"
  failPreferences = true
  await page.getByRole("button",{name:"New conversation",exact:true}).click()
  await page.waitForFunction(() => document.querySelector("[data-selection]")?.textContent === "new")
  assert.equal(retiredCalls,0)
  const retryPermission = page.getByRole("button", { name: /Permissions unavailable.*Retry/ })
  await retryPermission.waitFor()
  await composer.fill("/plan ")
  await composer.press("Enter")
  await page.getByText("Could not verify permissions. Refresh and try again.", { exact: true }).first().waitFor()
  assert.equal(creates.length, 0, "plan mode cannot create while account permissions are unavailable")
  failPreferences = false
  await retryPermission.click()
  await retryPermission.waitFor({ state: "hidden" })
  await currentDirectory("Default directory").waitFor()
  const reference = "[weekly.md](workspace://00000000-0000-0000-0000-000000000001/00000000-0000-0000-0000-000000000002/00000000-0000-0000-0000-000000000003)"
  await composer.fill("Draft report\n\n" + reference)
  await openDirectory()
  await page.getByRole("option", { name: "Browse and add directory" }).click()
  const browserDialog = page.getByRole("dialog", { name: "Add working directory" })
  const draftEnvironment = browserDialog.getByRole("combobox")
  await draftEnvironment.waitFor()
  if (!await draftEnvironment.inputValue()) await draftEnvironment.selectOption("machine-one")
  const address = browserDialog.getByRole("textbox", { name: "Directory path" })
  await browserDialog.getByRole("button", { name: "Enter path", exact: true }).click()
  await address.fill("projects/team")
  await address.press("Enter")
  await browserDialog.getByRole("navigation", { name: "Directory path" }).getByRole("button", { name: "team", exact: true }).waitFor()
  await browserDialog.getByRole("button", { name: "Open", exact: true }).click()
  await currentDirectory("team").waitFor()
  const selectWeeklyForDraft = async () => {
    const changeMachine = (await sandboxPicker.innerText()).includes("Machine Two")
    await weekly.click()
    if (changeMachine) await confirmation.getByRole("button", { name: "Switch to Machine One" }).click()
  }
  await openDirectory()
  await selectWeeklyForDraft()
  await sandboxPicker.filter({ hasText: "Machine One" }).waitFor()
  await page.locator('[data-permission="standard"]').waitFor()
  await openDirectory("Weekly reports")
  await page.getByRole("option", { name: "Default directory", exact: true }).click()
  await openDirectory("Default directory")
  await selectWeeklyForDraft()
  await sandboxPicker.click()
  await page.getByRole("option", { name: /Machine Two/ }).click()
  await currentDirectory("Weekly reports").waitFor()
  assert.equal(await composer.inputValue(), "Draft report")
  assert.equal(creates.length, 0, "opening the picker and changing settings stay on the draft")
  await page.locator('[data-permission="full"]').waitFor()
  const creating = page.waitForRequest(request => request.url().endsWith("/conversations/create"))
  await composer.press("Enter")
  await page.waitForFunction(() => document.querySelector("textarea")?.getAttribute("aria-busy") === "true")
  assert.equal(await directoryLocked(), true)
  const acceptedPayload = (await creating).postDataJSON()
  assert.equal(acceptedPayload.working_directory_id, directory.id)
  assert.equal(acceptedPayload.permission_default_version, 7)
  assert.equal(acceptedPayload.sandbox_environment_id, "machine-two")
  assert.equal(acceptedPayload.full_access, undefined, "the Gateway resolves the versioned account default")
  permissionPreset = "read_only"
  releaseCreate()
  await page.getByText("Cursor temporarily unavailable", { exact: true }).waitFor()
  await page.waitForFunction(() => document.querySelector("textarea")?.getAttribute("aria-busy") === "false")
  assert.equal(creates.length, 1)
  assert.equal(sends.length, 1, "the cursor failure occurred before sending the draft")
  assert.equal(await directoryLocked(), true, "an allocated conversation keeps its directory on retry")
  assert.equal(await composer.inputValue(), "Draft report")
  const sending = page.waitForRequest(request => request.url().endsWith("/conversations/send"))
  await composer.press("Enter")
  await sending
  await nav.getByRole("treeitem").filter({ hasText: "2026-09-14" }).click()
  await page.waitForFunction(() => document.querySelector("[data-selection]")?.textContent === "old")
  await page.getByRole("button", { name: "Return to existing draft", exact: true }).click()
  await page.waitForFunction(() => document.querySelector("[data-selection]")?.textContent === "new")
  assert.equal(await directoryLocked(), true, "returning to the same draft keeps the submitted directory")
  await page.locator('[data-permission="full"]').waitFor()
  assert.equal(await page.locator("[data-permission]").isDisabled(), true, "retry shows the reserved chat's permissions")
  assert.equal(await composer.inputValue(), "Draft report")
  await composer.press("Enter")
  await page.waitForFunction(() => document.querySelector("[data-selection]")?.textContent === "created-1")
  releaseFirstSend()
  assert.equal(creates.length, 1, "the retry uses the original conversation")
  assert.equal(sends.length, 2, "a lost receipt is reconciled without repeating the send")
  assert.equal(await composer.inputValue(), "", "confirmed admission clears the submitted draft")
  assert.equal(sends[1].conversation_id, "created-1")
  assert.equal(sends[1].content, "Draft report\n\n" + reference)
  assert.equal(sends[1].sandbox.environment_id, "machine-two", "the explicit Sandbox selection still applies")
  await currentDirectory("Weekly reports").waitFor()

  createGate = holdCreate()
  const newChat = page.getByRole("button", { name: "New conversation", exact: true })
  await newChat.click()
  await openDirectory()
  await selectWeeklyForDraft()
  await composer.fill("Another draft")
  const anotherCreate = page.waitForRequest(request => request.url().endsWith("/conversations/create"))
  await composer.press("Enter")
  assert.equal((await anotherCreate).postDataJSON().permission_default_version, 8, "only the next new chat uses the changed account default")
  await newChat.click()
  await openDirectory()
  await page.getByRole("option", { name: "Default directory", exact: true }).click()
  await currentDirectory("Default directory").waitFor()
  const backgroundSend = page.waitForResponse(response => response.url().endsWith("/conversations/send"))
  releaseCreate()
  await backgroundSend
  assert.equal(await page.locator("[data-selection]").textContent(), "new", "the old submission leaves the new draft selected")
  await composer.fill("Unconfirmed draft")
  await composer.press("Enter")
  await page.getByText("Message delivery is unconfirmed", { exact: true }).waitFor()
  assert.equal(await page.locator("[data-selection]").textContent(), "new", "no navigation before admission")
  assert.equal(await composer.inputValue(), "Unconfirmed draft", "an unconfirmed receipt keeps the user's draft")
  assert.deepEqual(sends.map(send => send.conversation_id), ["old", "created-1", "created-2", "created-3"])
  assert.equal(await sandboxPicker.isDisabled(), true, "an unconfirmed input keeps its original execution environment")
  await page.locator('[data-permission="read_only"]').waitFor()
  const replay = page.getByRole("button", { name: "Retry sending the previous message", exact: true })
  await page.route("**/conversations/created-3/tool-permissions", route => route.fulfill({
    status: 503, json: { error: "Permission unavailable" },
  }), { times: 1 })
  await replay.click()
  await page.getByRole("button", { name: /Permissions unavailable.*Retry/ }).waitFor()
  assert.equal(sends.length, 4, "an unverified retry can check the receipt but cannot replay the message")
  await page.getByRole("button", { name: /Permissions unavailable.*Retry/ }).click()
  await page.locator('[data-permission="read_only"]').waitFor()
  await replay.click()
  await page.waitForFunction(() => document.querySelector("[data-selection]")?.textContent === "created-3")
  assert.equal(creates.length, 3, "retry preserves the original conversation")
  assert.equal(sends.length, 5, "only an unconfirmed request is replayed")
  assert.deepEqual(sends[4], sends[3], "retry preserves the exact request identity and payload")
  assert.equal(await composer.inputValue(), "", "only confirmed admission clears the draft")

  await nav.getByRole("treeitem").filter({ hasText: "2026-09-14" }).click()
  await page.getByRole("heading", { name: "2026-09-14", exact: true }).waitFor()
  const editTitle = async () => {
    await page.getByRole("button", { name: "Conversation actions", exact: true }).click()
    await page.getByRole("menuitem", { name: "Edit conversation title", exact: true }).click()
  }
  const titleDialog = page.getByRole("dialog", { name: "Edit conversation title", exact: true })
  const titleInput = titleDialog.getByRole("textbox", { name: "Conversation title", exact: true })
  await editTitle()
  await titleInput.fill("   ")
  assert.equal(await titleDialog.getByRole("button", { name: "Save", exact: true }).isDisabled(), true)
  await titleInput.fill("  Renamed history  ")
  await titleInput.press("Enter")
  await titleDialog.waitFor({ state: "hidden" })
  await page.getByRole("heading", { name: "Renamed history", exact: true }).waitFor()
  assert.deepEqual(renames, [{ conversation_id: "old", title: "Renamed history" }])

  await editTitle()
  await titleInput.fill("Retry title")
  await titleInput.press("Enter")
  await titleDialog.getByRole("alert").waitFor()
  assert.equal(await titleInput.inputValue(), "Retry title", "failed save retains the draft")
  const retry = page.waitForRequest(request => request.url().endsWith("/conversations/rename"))
  await titleInput.press("Enter")
  await retry
  await titleDialog.getByRole("button", { name: "Cancel", exact: true }).click()
  await editTitle()
  await titleInput.fill("New editor draft")
  await titleInput.press("Enter")
  assert.equal(await titleInput.isDisabled(), true)
  assert.equal(renames.length, 3, "a second save waits for the previous write")
  slowRename.resolve()
  await titleDialog.waitFor({ state: "hidden" })
  await page.getByRole("heading", { name: "New editor draft", exact: true }).waitFor()
  assert.equal(renames.length, 4)
  assert.equal(old.title, "New editor draft", "the latest title wins in the stored conversation")
  // Following the current device is an explicit choice for that device only.
  await page.route("**/gateway/v1/conversations/preferences", route => route.fulfill({ json: {
    timezone: "UTC", version: 9, defaults_json: { new_conversation_permission: "standard" },
  } }))
  await page.route("**/gateway/v1/sandbox/tool-permissions", route => route.fulfill({ json: {
    environments: [{ environment_id: "machine-two", full_access: false, revision: 0 },
      { environment_id: "machine-one", full_access: true, revision: 1 }],
  } }))
  await newChat.click()
  await page.waitForFunction(() => document.querySelector("[data-selection]")?.textContent === "new")
  await sandboxPicker.click()
  await page.getByRole("option", { name: /Machine Two/ }).click()
  const standard = page.locator('[data-permission="standard"]')
  await standard.click()
  await page.getByRole("option", { name: "Use Sandbox default (Standard)", exact: true }).click()
  await openDirectory()
  await selectWeeklyForDraft()
  await currentDirectory("Weekly reports").waitFor()
  await standard.click()
  await page.getByRole("option", { name: "Use Sandbox default (Full access)", exact: true }).waitFor()
  await page.keyboard.press("Escape")
  assert.deepEqual(errors, [])
  console.log("ordinary conversation browser checks passed")
} finally {
  await browser?.close()
  await server.close()
}
