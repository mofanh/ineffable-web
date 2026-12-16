import assert from "node:assert/strict"
import { existsSync } from "node:fs"
import { chromium } from "playwright-core"
import { createServer } from "vite"
import { installShellFixture, workspace } from "./shell-performance-fixture.mjs"

const chrome = [process.env.CHROME_PATH, "/usr/bin/chromium", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"]
  .find(path => path && existsSync(path))
assert.ok(chrome)
const server = await createServer({ root: process.cwd(), logLevel: "error", server: { host: "127.0.0.1", port: 0 } })
const a = "11111111-1111-4111-8111-111111111111"
const b = "22222222-2222-4222-8222-222222222222"
const acceptedConversation = "66666666-6666-4666-8666-666666666666"
const objectId = "33333333-3333-4333-8333-333333333333"
const pinnedVersion = "44444444-4444-4444-8444-444444444444"
const latestVersion = "55555555-5555-4555-8555-555555555555"
const time = "2026-12-10T00:00:00Z"
const fileName = "verified.txt"
const exactVersion = "Exact older file body"
const uri = `workspace://${workspace}/${objectId}/${pinnedVersion}`
const reference = `[${fileName}](${uri})`
const sessions = [a, b].map((id, i) => ({ id, title: `History fixture ${i + 1}`, status: "active", last_message_at: time }))
const textFor = id => id === a ? "A latest input" : "B latest input"
const message = (id, seq, content) => ({
  id: id + "-" + seq, conversation_id: id, role: "user", message_type: "input", content,
  created_at: time, updated_at: time, canonical_seq: seq, timeline_seq: seq, timeline_unit_id: id + "-turn-" + seq,
})
let browser

try {
  await server.listen()
  const base = "http://127.0.0.1:" + server.httpServer.address().port
  browser = await chromium.launch({ executablePath: chrome, headless: true })
  const page = await browser.newPage({ viewport: { width: 1440, height: 920 } })
  const fixture = await installShellFixture(page, false)
  let uploadStarted = []
  let releaseFirstBatch
  let firstBatch = new Promise(resolve => { releaseFirstBatch = resolve })
  let failOnce = true, olderReads = 0, exactReads = 0
  const creations = []
  const storedPermissions = new Map()
  const creating = Promise.withResolvers()
  const releaseCreate = Promise.withResolvers()
  const directories = ["Research", "Plugin"].map((title, index) => ({
    id: "directory-" + index, environment_id: "environment-" + index, path: "/projects/" + title, title, created_at: time,
  }))
  const reviewDirectory = { ...directories[1], id: "review", path: "/projects/Review", title: "Review" }
  let createTarget = acceptedConversation
  const retryConversation = "66666666-6666-4666-8666-666666666667"
  const pluginConversation = "66666666-6666-4666-8666-666666666668"
  const simultaneous = new Map()
  const admittedInputs = new Map()
  let releaseReceipt
  const receiptBar = new Promise(resolve => { releaseReceipt = resolve })
  const sendAttempts = []
  let dropNextSend = false
  let observeSend
  await page.route("**/gateway/v1/**", async route => {
    const url = new URL(route.request().url())
    const path = url.pathname
    const source = url.searchParams.get("conversation_id")
    if (path.endsWith("/conversations/create") && route.request().method() === "POST") {
      const payload = route.request().postDataJSON()
      creations.push(payload)
      storedPermissions.set(createTarget, {
        read_only: !!payload.read_only, revision: 1, full_access: payload.full_access ?? null,
        sandbox_environment_id: payload.full_access === undefined ? null : payload.sandbox_environment_id,
      })
      creating.resolve()
      await releaseCreate.promise
      const created = { id: createTarget, title: "Accepted before refresh", status: "active", last_message_at: time }
      if (!sessions.some(session => session.id === createTarget)) sessions.push(created)
      return route.fulfill({ json: created })
    }
    if (path.endsWith("/conversations/send") && route.request().method() === "POST") {
      const submitted = route.request().postDataJSON()
      sendAttempts.push(submitted)
      if (dropNextSend) {
        dropNextSend = false
        observeSend?.(submitted)
        return route.abort()
      }
      const race = simultaneous.get(submitted.conversation_id)
      if (race) {
        const attempt = race[sendAttempts.filter(row => row.conversation_id === submitted.conversation_id).length - 1]
        attempt.started.resolve(submitted)
        await attempt.reply.promise
      }
      admittedInputs.set(submitted.conversation_id, submitted)
      observeSend?.(submitted)
      if (race || [retryConversation, pluginConversation].includes(submitted.conversation_id)) {
        return route.fulfill({ json: {
          input_request_id: submitted.input_request_id, conversation_id: submitted.conversation_id, canonical_seq: 1,
          message_id: message(submitted.conversation_id, 1, submitted.content).id,
          pending_id: 1, status: "consumed",
        } })
      }
      await receiptBar
      return route.abort().catch(() => {})
    }
    if (path.endsWith("/conversations/list")) return route.fulfill({ json: { conversations: sessions, working_directories: [...directories, reviewDirectory] } })
    if (path.endsWith("/conversations/get")) return route.fulfill({ json: sessions.find(row => row.id === source) ?? null })
    if (path.endsWith("/conversations/messages")) {
      const acceptedInput = admittedInputs.get(source)
      if (acceptedInput) {
        return route.fulfill({ json: { messages: [{
          ...message(source, source === a ? 3 : 1, acceptedInput.content),
          metadata_json: { input_request_id: acceptedInput.input_request_id },
        }], page: { has_older: false } } })
      }
      if (url.searchParams.has("before")) {
        olderReads++
        return route.fulfill({ json: { messages: [message(source, 1, "A paged input")], page: { has_older: false } } })
      }
      return route.fulfill({ json: { messages: [message(source, 2, textFor(source))],
        page: { has_older: source === a, before: source === a ? "older-a" : null } } })
    }
    if (path.endsWith("/pending-inputs")) return route.fulfill({ json: { pending_inputs: [] } })
    if (path.endsWith("/events")) return route.fulfill({ json: { events: [], next_seq: 0 } })
    if (path.endsWith("/subscribe")) return route.fulfill({ contentType: "text/event-stream", body: ": ready\n\n" })
    if (path.endsWith("/automations")) return route.fulfill({ json: { automations: [], runs: [] } })
    const target = path.match(/\/conversations\/([^/]+)\/tool-permissions$/)?.[1]
    if (storedPermissions.has(target)) return route.fulfill({ json: storedPermissions.get(target) })
    if (path.endsWith("/sandbox/tool-permissions")) return route.fulfill({ json: {
      environments: [{ environment_id: "environment-1", revision: 1, full_access: false }],
    } })
    if (path.endsWith("/sandbox/environments")) return route.fulfill({ json: {
      providers: directories.map(dir => ({ provider_id: dir.id, display_name: dir.title + " machine", status: "online" })),
      environments: directories.map(dir => ({ provider_id: dir.id, environment_id: dir.environment_id, status: "ready" })),
    } })
    if (path.endsWith("/plugins/builtins")) return route.fulfill({ json: { deployment: {}, subagent: {} } })
    if (path.endsWith("/plugins/delegation")) return route.fulfill({ json: { plugins: [], targets: [] } })
    if (path.endsWith("/plugins/workbench")) return route.fulfill({ json: { available: [], installed: [],
      sources: [{ source: "workspace", enabled: true }, { source: "sandbox", enabled: true }] } })
    if (path.endsWith("/attachments") && route.request().method() === "POST") {
      const name = url.searchParams.get("name")
      uploadStarted.push(name)
      if (name.startsWith("queued-")) await firstBatch
      if (name === "retry.txt" && failOnce) {
        failOnce = false
        return route.fulfill({ status: 503, json: { error: "Upload fixture failed" } })
      }
      const index = uploadStarted.lastIndexOf(name) + 1
      const id = `77777777-7777-4777-8777-${String(index).padStart(12, "0")}`
      return route.fulfill({ json: { file: { workspaceId: workspace, objectId: id, versionId: pinnedVersion, label: name } } })
    }
    if (path === "/gateway/v1/workspace-objects/" + objectId || path.endsWith("/" + pinnedVersion + "/content")) {
      const content = path.endsWith("/content")
      const version = content ? pinnedVersion : url.searchParams.get("version_id")
      if (version) assert.equal(version, pinnedVersion)
      if (content) exactReads++
      return route.fulfill({ json: { object: { id: objectId, workspace_id: workspace, path: fileName,
        name: fileName, kind: "file", mime_type: "text/plain", current_version_id: latestVersion },
        version: { id: version ?? latestVersion, object_id: objectId, version_no: version ? 1 : 2, mime_type: "text/plain", size_bytes: exactVersion.length },
        ...(content ? { content: exactVersion } : {}) } })
    }
    return route.fallback()
  })
  const input = page.getByRole("textbox", { name: "Conversation message", exact: true })
  const upload = page.locator('[data-slot="chat-workbench"] input[type=file]').first()
  const row = id => page.locator(`[data-row-key="session:${id}"]`)
  const go = async id => {
    await row(id).press("Enter")
    await page.waitForURL("**/chat/" + id)
    await input.waitFor()
  }
  const add = files => upload.setInputFiles(files.map(name => ({ name, mimeType: "text/plain", buffer: Buffer.from(name) })))
  const tags = page.locator("[data-workspace-file-tags]")
  const paste = async value => input.evaluate((node, text) => {
    const clipboardData = new DataTransfer()
    clipboardData.setData("text/plain", text)
    node.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData }))
  }, value)

  await page.goto(base + "/chat/" + a)
  await page.getByText(textFor(a), { exact: true }).waitFor()
  await input.press("ArrowUp")
  assert.equal(await input.inputValue(), textFor(a))
  await input.press("ArrowDown")
  assert.equal(await input.inputValue(), "")
  await input.dispatchEvent("compositionstart")
  await input.press("ArrowUp")
  assert.equal(await input.inputValue(), "")
  await input.dispatchEvent("compositionend")
  await input.fill("My draft")
  await input.press("ArrowUp")
  assert.equal(await input.inputValue(), "My draft")
  await paste(reference)
  await tags.getByRole("button", { name: fileName, exact: true }).click()
  await page.getByText(exactVersion, { exact: true }).waitFor()
  await page.reload()
  await tags.getByRole("button", { name: fileName, exact: true }).waitFor()
  await page.getByText(exactVersion, { exact: true }).waitFor()
  assert.match(await input.inputValue(), /My draft/)
  assert.equal(exactReads, 2, "saved Dock reload reads the pinned version")

  await upload.setInputFiles({ name: "too-large.txt", mimeType: "text/plain", buffer: Buffer.alloc(33 * 1024 * 1024) })
  let files = page.getByRole("list", { name: "Add attachments" })
  await files.getByRole("alert").filter({ hasText: "32 MiB" }).waitFor()
  assert.deepEqual(uploadStarted, [])
  await files.getByRole("button", { name: "Remove" }).click()
  await add(["retry.txt"])
  await files.getByRole("alert").waitFor()
  await files.getByRole("button", { name: "Retry" }).click()
  await tags.getByRole("button", { name: "retry.txt", exact: true }).waitFor()

  const five = Array.from({ length: 5 }, (_, i) => `queued-${i}.txt`)
  await add(five)
  await files.getByText("Waiting to upload").waitFor()
  assert.equal(uploadStarted.filter(name => name.startsWith("queued-")).length, 4)
  await go(b)
  assert.equal(await files.count(), 0)
  assert.equal(await tags.getByRole("button", { name: five[0], exact: true }).count(), 0)
  await go(a)
  await files.getByText(five[4], { exact: true }).waitFor()
  releaseFirstBatch()
  for (const name of five) await tags.getByRole("button", { name, exact: true }).waitFor()
  assert.equal(uploadStarted.filter(name => name.startsWith("queued-")).length, 5)
  console.log("H01/H04/H05 ordinary upload, oversize, retry, FIFO and A/B ownership; H02/H03 saved draft and exact Dock version")

  await go(b)
  await page.getByText(textFor(b), { exact: true }).waitFor()
  await input.press("ArrowUp")
  assert.equal(await input.inputValue(), textFor(b))
  await input.press("ArrowDown")
  const box = await row(a).boundingBox()
  assert.ok(box)
  async function dragToDock() {
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await page.mouse.down()
    await page.mouse.move(box.x + box.width + 50, box.y + box.height / 2, { steps: 8 })
    const zone = page.locator('[data-slot="conversation-drop-zone"]')
    await zone.waitFor()
    const drop = await zone.boundingBox()
    assert.ok(drop)
    await page.mouse.move(drop.x + drop.width / 2, drop.y + drop.height / 2, { steps: 12 })
    await page.mouse.up()
    await zone.waitFor({ state: "hidden" })
  }
  await dragToDock()
  const preview = page.locator(`[data-conversation-document="${a}"]`)
  await preview.getByText(textFor(a), { exact: true }).waitFor()
  await preview.getByRole("button", { name: /earlier|older/i }).click()
  await preview.getByText("A paged input", { exact: true }).waitFor()
  assert.equal(olderReads, 1)
  assert.ok(page.url().endsWith("/chat/" + b))
  await dragToDock()
  assert.equal(await preview.count(), 1, "dropping twice focuses the existing resource")
  const previewTab = page.getByRole("tab", { name: /History fixture 1/ })
  await previewTab.locator("[data-dockkit-tab-close]").click()
  await preview.waitFor({ state: "hidden" })
  await row(a).and(page.locator(":focus")).waitFor()
  console.log("H06 scoped history recall and IME; H07 native drag, authorized transcript pagination and stable tab identity")

  await page.goto(base + "/chat/new")
  await input.waitFor()
  const sandbox = page.getByRole("button", { name: /^Choose a Sandbox environment:/ })
  const openDirectory = async () => {
    await sandbox.click()
    await page.getByRole("button", { name: /^Working directory:/ }).click()
  }
  const currentDirectory = title => sandbox.and(page.locator(`[aria-description="Working directory: ${title}"]`))
  const permissions = page.getByRole("combobox", { name: "Permissions for future runs" })
  const settings = page.getByRole("button", { name: "Run settings", exact: true })
  const iteration = page.getByRole("switch", { name: /Node iteration/ })
  await settings.click()
  await iteration.click()
  assert.equal(await iteration.isChecked(), true)
  assert.equal(await page.getByRole("dialog", { name: "Run settings" }).getByText("Unavailable", { exact: true }).count(), 0,
    "a new draft has no effective iteration mode until the Gateway confirms it")
  await page.getByRole("link", { name: "Manage plugins" }).waitFor()
  await page.keyboard.press("Escape")
  await permissions.filter({ hasText: "Standard" }).click()
  assert.equal(await page.getByRole("option", { name: "Full access", exact: true }).isDisabled(), true)
  await page.getByRole("option", { name: "Read-only", exact: true }).click()
  await openDirectory()
  await page.getByRole("option", { name: /Research.*projects/ }).click()
  await input.fill("Ordinary unsent draft")
  await paste(reference)
  await tags.getByRole("button", { name: fileName, exact: true }).click()
  await page.getByText(exactVersion, { exact: true }).waitFor()
  const readsBefore = exactReads
  await page.reload()
  await page.getByText(exactVersion, { exact: true }).waitFor()
  assert.equal(exactReads, readsBefore + 1)
  assert.match(await input.inputValue(), /Ordinary unsent draft/)
  await tags.getByRole("button", { name: fileName, exact: true }).waitFor()
  const beforePlugin = admittedInputs.size
  await page.goto(base + "/plugins")
  await page.getByRole("button", { name: "Plugin installation options" }).click()
  await page.getByRole("menuitem", { name: "Create a plugin with Agent" }).click()
  await page.waitForURL("**/chat/new")
  await input.waitFor()
  assert.match(await input.inputValue(), /Ineffable workbench plugin.*schema_version.*task_mailboxes/)
  assert.equal(await tags.getByRole("button", { name: fileName, exact: true }).count(), 0)
  await currentDirectory("Default directory").waitFor()
  await openDirectory()
  await page.getByRole("option", { name: /^Plugin.*projects/ }).click()
  await settings.click()
  assert.equal(await iteration.isChecked(), false)
  await iteration.click()
  await iteration.click()
  await page.keyboard.press("Escape")
  await permissions.filter({ hasText: "Standard" }).click()
  await page.getByRole("option", { name: "Read-only", exact: true }).click()
  await input.fill("Edited plugin instructions")
  await page.reload()
  await input.waitFor()
  assert.equal(await input.inputValue(), "Edited plugin instructions")
  await currentDirectory("Plugin").waitFor()
  await settings.click()
  await page.getByText(/This draft is read-only/).waitFor()
  assert.equal(await iteration.isChecked(), false)
  await page.keyboard.press("Escape")
  const navigation = page.getByRole("navigation", { name: "Conversations", exact: true })
  await navigation.getByRole("treeitem", { name: "Plugin", exact: true }).hover()
  const pluginInput = await input.elementHandle()
  await navigation.getByRole("button", { name: "New session in Plugin", exact: true }).click()
  await page.waitForFunction(() => history.state?.usr?.directoryDraft)
  await currentDirectory("Plugin").waitFor()
  // Both drafts show "Plugin". Wait for the new editor before checking its text.
  await page.waitForFunction(previous => !previous.isConnected, pluginInput)
  await input.waitFor()
  assert.equal(await input.inputValue(), "", "explicit directory starts an independent empty draft")
  await page.goBack()
  await input.waitFor()
  assert.equal(await input.inputValue(), "Edited plugin instructions")
  await input.fill("")
  await page.reload()
  await input.waitFor()
  assert.equal(await input.inputValue(), "", "cleared plugin template stays cleared")
  assert.equal(admittedInputs.size, beforePlugin)
  await page.getByRole("button", { name: "New session", exact: true }).filter({ hasText: "New Session" }).click()
  await currentDirectory("Research").waitFor()
  assert.match(await input.inputValue(), /Ordinary unsent draft/)
  await page.goBack()
  await currentDirectory("Plugin").waitFor()
  // A same-URL reload retains history.state and correctly restores the preset.
  // Leave that history entry before opening the ordinary, unscoped draft.
  await page.goBack()
  await page.waitForURL("**/plugins")
  await page.goto(base + "/chat/new")
  await input.waitFor()
  assert.match(await input.inputValue(), /Ordinary unsent draft/)
  await tags.getByRole("button", { name: fileName, exact: true }).waitFor()
  await page.goto(base + "/automation")
  await page.getByRole("button", { name: "Create from chat", exact: true }).click()
  await page.waitForURL("**/chat/new")
  assert.match(await input.inputValue(), /Help me create an automated task/)
  await input.fill("Edited automation instructions")
  await page.reload()
  await input.waitFor()
  assert.equal(await input.inputValue(), "Edited automation instructions")
  await page.goBack()
  await page.getByRole("button", { name: "Create from chat", exact: true }).waitFor()
  await page.goto(base + "/chat/new")
  await input.waitFor()
  assert.match(await input.inputValue(), /Ordinary unsent draft/)
  assert.equal(fixture.requests.filter(request => request.method === "POST" && request.path.endsWith("/automations")).length, 0)
  console.log("H02/H03 new draft and exact-resource reload; H12 separate editable automation draft and no write before send")

  const submitBeforeReceipt = async (conversation) => {
    const observed = new Promise(resolve => { observeSend = resolve })
    const outgoing = page.waitForRequest(request => request.method() === "POST" && request.url().endsWith("/conversations/send"))
    await input.press("Enter")
    await outgoing
    const submitted = await observed
    assert.equal(submitted.conversation_id, conversation)
  }
  const received = page.locator("[data-user-message-text]")
  await tags.getByRole("button", { name: /remove/i }).click()
  await input.fill("Send once across a reload")
  const submitting = submitBeforeReceipt(acceptedConversation)
  await creating.promise
  await settings.click()
  await page.getByRole("link", { name: "Manage plugins" }).click()
  await page.getByRole("button", { name: "Plugin installation options" }).click()
  await page.getByRole("menuitem", { name: "Create a plugin with Agent" }).click()
  await page.waitForURL("**/chat/new")
  await currentDirectory("Default directory").waitFor()
  await page.getByRole("button", { name: "New session", exact: true }).filter({ hasText: "New Session" }).click()
  await currentDirectory("Research").waitFor()
  assert.equal(await input.isEditable(), false, "returning to a pending creation cannot double-submit")
  await input.press("Enter")
  releaseCreate.resolve()
  await submitting
  assert.equal(sendAttempts.at(-1).agent_iteration_requested, true)
  assert.equal(creations.length, 1)
  assert.equal(creations.at(-1).read_only, true, "the original permission reaches Gateway")
  assert.equal(creations.at(-1).working_directory_id, directories[0].id)
  assert.equal(creations.at(-1).full_access, undefined)
  assert.equal(creations.at(-1).sandbox_environment_id, undefined)
  assert.equal(sendAttempts.at(-1).sandbox.environment_id, directories[0].environment_id)
  await page.reload()
  await page.waitForURL("**/chat/" + acceptedConversation)
  await received.getByText("Send once across a reload", { exact: true }).waitFor()
  await input.waitFor()
  assert.equal(await input.inputValue(), "")
  assert.equal(sendAttempts.length, 1)
  console.log("H02 new draft: hard reload after durable admission recovers the original input once")

  await page.goto(base + "/chat/" + a)
  await input.fill("Saved conversation input across a reload")
  await submitBeforeReceipt(a)
  await page.reload()
  await received.getByText("Saved conversation input across a reload", { exact: true }).waitFor()
  await page.waitForFunction(() => {
    const editor = document.querySelector("textarea")
    return editor && editor.value === ""
  })
  releaseReceipt()
  assert.equal(sendAttempts.length, 2)
  console.log("H02 saved conversation: hard reload keeps its admitted input and clears the submitted draft")

  createTarget = retryConversation
  dropNextSend = true
  await page.goto(base + "/chat/new")
  await input.fill("Original request that never reached Gateway")
  await submitBeforeReceipt(retryConversation)
  await page.reload()
  const retry = page.getByRole("button", { name: "Retry sending the previous message" })
  await retry.waitFor()
  assert.equal(await input.inputValue(), "Original request that never reached Gateway")
  await input.fill("A newer unsent edit")
  await retry.click()
  await page.waitForURL("**/chat/" + retryConversation)
  await received.getByText("Original request that never reached Gateway", { exact: true }).waitFor()
  assert.equal(await input.inputValue(), "A newer unsent edit")
  assert.equal(sendAttempts.length, 4)
  assert.deepEqual(sendAttempts[2], sendAttempts[3], "retry replays the same target, request ID, body and preferences")
  console.log("H02 lost before admission: explicit retry replays the frozen request and keeps newer draft text")

  createTarget = pluginConversation
  const recent = () => page.evaluate(() => localStorage.getItem("ineffable.chat.sandbox.new"))
  const beforePreset = await recent()
  await page.goto(base + "/plugins")
  await page.getByRole("button", { name: "Plugin installation options" }).click()
  await page.getByRole("menuitem", { name: "Create a plugin with Agent" }).click()
  await page.waitForURL("**/chat/new")
  await openDirectory()
  await page.getByRole("option", { name: /^Plugin.*projects/ }).click()
  const chooseFull = async () => {
    await permissions.filter({ hasText: "Standard" }).click()
    await page.getByRole("option", { name: "Full access", exact: true }).click()
    const dialog = page.getByRole("alertdialog", { name: "Enable full access?" })
    await dialog.getByText(/Plugin machine/).waitFor()
    await dialog.getByRole("button", { name: "Enable full access" }).click()
    await permissions.filter({ hasText: "Full access" }).waitFor()
  }
  await chooseFull()
  await openDirectory()
  await page.getByRole("option", { name: /^Review.*projects/ }).click()
  await permissions.filter({ hasText: "Full access" }).waitFor()
  await openDirectory()
  await page.getByRole("option", { name: /Research.*projects/ }).click()
  const switchMachine = page.getByRole("alertdialog", { name: "Switch execution environments too?" })
  await switchMachine.getByRole("button", { name: "Switch to Research machine" }).click()
  await currentDirectory("Research").waitFor()
  await permissions.filter({ hasText: "Standard" }).click()
  assert.equal(await page.getByRole("option", { name: "Full access", exact: true }).isDisabled(), true)
  await page.keyboard.press("Escape")
  await openDirectory()
  await page.getByRole("option", { name: /^Plugin.*projects/ }).click()
  await switchMachine.getByRole("button", { name: "Switch to Plugin machine" }).click()
  await currentDirectory("Plugin").waitFor()
  await chooseFull()
  await input.fill("Prepare the workbench manifest")
  await input.press("Enter")
  await page.waitForURL("**/chat/" + pluginConversation)
  assert.equal(sendAttempts.at(-1).agent_iteration_requested, undefined)
  assert.equal(sendAttempts.at(-1).sandbox.environment_id, directories[1].environment_id)
  assert.equal(creations.at(-1).sandbox_environment_id, directories[1].environment_id)
  assert.equal(creations.at(-1).full_access, true)
  assert.equal(creations.at(-1).read_only, undefined)
  assert.equal(sendAttempts.at(-1).sandbox.full_access, undefined)
  assert.equal(await recent(), beforePreset, "preset ACK does not change the ordinary draft environment")
  console.log("H12 preset submission keeps machine and iteration choices local to the new conversation")

  for (const winner of [0, 1]) {
    createTarget = "66666666-6666-4666-8666-66666666667" + winner
    const race = [0, 1].map(() => ({ started: Promise.withResolvers(), reply: Promise.withResolvers() }))
    simultaneous.set(createTarget, race)
    await page.goto(base + "/chat/new")
    await input.waitFor()
    await page.evaluate(() => {
      window.admittedDrafts = []
      window.addEventListener("ineffable:draft:accepted", e => window.admittedDrafts.push(e.detail.conversationId))
    })
    const switchToPlugin = async () => {
      await settings.click()
      await page.getByRole("link", { name: "Manage plugins" }).click()
      await page.getByRole("button", { name: "Plugin installation options" }).click()
      await page.getByRole("menuitem", { name: "Create a plugin with Agent" }).click()
      await page.waitForURL("**/chat/new")
      await page.waitForFunction(() => history.state?.usr?.pluginDraftSession)
    }
    const restoreOrdinary = async () => {
      await page.getByRole("button", { name: "New session", exact: true }).filter({ hasText: "New Session" }).click()
      await page.waitForFunction(() => !history.state?.usr?.pluginDraftSession)
    }
    await permissions.click()
    await page.getByRole("option", { name: "Read-only", exact: true }).click()
    await input.fill("Two requests for one input")
    await input.press("Enter")
    const first = await race[0].started.promise
    await switchToPlugin()
    await restoreOrdinary()
    await retry.click()
    const second = await race[1].started.promise
    assert.deepEqual(second, first)
    await switchToPlugin()
    race[winner].reply.resolve()
    await page.waitForFunction(() => window.admittedDrafts.length === 1)
    await restoreOrdinary()
    await openDirectory()
    await page.getByRole("option", { name: /Research.*projects/ }).click()
    await input.fill("Unrelated new draft")
    await permissions.click()
    await page.getByRole("option", { name: "Read-only", exact: true }).click()
    await settings.click()
    await iteration.click()
    assert.equal(await iteration.isChecked(), true)
    const late = page.waitForResponse(response => response.url().endsWith("/conversations/send"))
    race[1 - winner].reply.resolve()
    await (await late).finished()
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    assert.deepEqual(await page.evaluate(() => window.admittedDrafts), [createTarget])
    assert.equal(await iteration.isChecked(), true)
    await page.keyboard.press("Escape")
    assert.match(await permissions.innerText(), /Read-only/)
    assert.equal(await input.inputValue(), "Unrelated new draft")
    assert.equal(await sandbox.getAttribute("aria-description"), "Working directory: Research")
  }
  assert.deepEqual(fixture.errors, [])
  console.log("H12 original and retry ACK in either order transfer a draft exactly once")
} finally {
  await browser?.close()
  await server.close()
}
