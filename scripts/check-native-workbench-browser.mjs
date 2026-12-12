import assert from "node:assert/strict"
import { existsSync } from "node:fs"
import { readFile } from "node:fs/promises"
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate"
import { chromium } from "playwright-core"
import { createServer } from "vite"
import { builtinPackages, installShellFixture, workspace } from "./shell-performance-fixture.mjs"

const executablePath = [process.env.CHROME_PATH, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/chromium"].find(path => path && existsSync(path))
assert.ok(executablePath)
const server = await createServer({ root: process.cwd(), logLevel: "error", server: { host: "127.0.0.1", port: 0 } })
const conversation = "d022333a-1111-4444-8888-012345678901"
const machine = "a082afed-1111-4444-8888-012345678901"
const command = "f0d2afed-1111-4444-8888-012345678901"
const pwd = "f0d2afed-1111-4444-8888-012345678902"
const delegation = "f0d2afed-1111-4444-8888-012345678903"
const run = "fd90eac0-1111-4444-8888-012345678901"
const doc = "33333333-4444-4444-8888-012345678901"
const version = "44444444-3333-4444-8888-012345678901"
const time = "2026-12-10T10:00:00Z"
const document = zipSync({ "word/document.xml": strToU8('<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Exact DOCX version</w:t></w:r></w:p></w:body></w:document>') })
const mime = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
const object = { id: doc, workspace_id: workspace, kind: "file", path: "brief.docx", name: "brief.docx", current_version_id: version, mime_type: mime, updated_at: time }
const file = { object, version: { id: version, object_id: doc, version_no: 1, mime_type: mime, size_bytes: document.length } }
const identity = { id: conversation, title: "Native workbench receipt", status: "active", last_message_at: time }
const fileUri = "workspace://" + workspace + "/" + doc + "/" + version
const input = { id: "submission-1", conversation_id: conversation, message_seq: 1, role: "user", message_type: "input", content: "Older input [brief.docx](" + fileUri + ")", created_at: time }
const execution = { run_id: run, run_status: "completed", sandbox_environment_id: machine }
const answer = { id: "answer-2", conversation_id: conversation, message_seq: 2, role: "assistant", message_type: "output", content: "Latest canonical answer", created_at: time, ...execution }
const guidance = { id: "submission-3", conversation_id: conversation, message_seq: 3, role: "user", message_type: "input", content: "Check the original file too", created_at: time, run_id: run }
const afterGuidance = [
  { id: "tool-call-4", conversation_id: conversation, message_seq: 4, role: "assistant", message_type: "tool_call", content: "", created_at: time, ...execution,
    metadata_json: { tool_calls: [{ id: "call-4", name: "tools.call", input: {} }] } },
  { id: "tool-result-5", conversation_id: conversation, message_seq: 5, role: "tool", message_type: "tool_result", content: "Completed before Stop", created_at: time, ...execution,
    metadata_json: { tool_call_id: "call-4", tool_name: "tools.call", settlement_status: "succeeded" } },
]
const job = { id: command, title: "Observed shell write", operation: "command", status: "completed", environment: machine, has_workspace_observation: true, started_at: time, updated_at: time }
const readOnly = { ...job, id: pwd, title: "sh -lc pwd" }
const disconnected = { id: delegation, title: "Disconnected Codex task", operation: "delegation_plugin",
  delegation_controls: { can_append: false, can_resume_history: false, can_stop: false },
  status: "recoverable_disconnected", environment: machine, started_at: time, updated_at: time }
const activity = {
  manifest: {
    api_version: 1, id: "ineffable.conversation-activity", version: "1.0.0", publisher: "example",
    name: "Activity", description: "Session activity", dependencies: [], slots: ["detail", "activity"],
    permissions: ["workbench.views"], actions: ["describe_workbench"],
    workbench_views: [{ id: "tasks", name: "Tasks", source: "background_tasks" },
      { id: "children", name: "Subagents", source: "subagents" },
      { id: "mailboxes", name: "Inbox", source: "task_mailboxes" }],
  },
  digest: "c".repeat(64), revision: "activity-1", enabled: true, approved: true, active: true, config: { page_size: 10 },
}
const source = { source: "workspace", enabled: true, revision: null }
let browser
try {
  await server.listen()
  browser = await chromium.launch({ executablePath, headless: true })
  const context = await browser.newContext({ acceptDownloads: true })
  const page = await context.newPage()
  const fixture = await installShellFixture(page, false)
  const serverBase = "http://127.0.0.1:" + server.httpServer.address().port
  let exportedOlderPage = false
  let rawReads = 0
  let runChangesRequests = 0
  let toolOnlyTail = false
  let catalogFailure = false
  let revision = 0
  let delayedEnable
  let loseNextSourceAck = false
  let feedback
  let machineOperation
  const routeNative = target => target.route("**/gateway/v1/**", async route => {
    const request = route.request()
    const url = new URL(request.url())
    const path = url.pathname
    let json
    if (path.endsWith("/conversations/list")) json = { conversations: [identity], working_directories: [] }
    else if (path.endsWith("/conversations/get")) json = identity
    else if (path.endsWith("/messages")) {
      const exportRead = url.searchParams.get("limit") === "24"
      const before = url.searchParams.get("before")
      if (exportRead && before) exportedOlderPage = true
      const recent = toolOnlyTail
        ? [{ ...answer, run_status: "cancelled" }, guidance, ...afterGuidance.map(row => ({ ...row, run_status: "cancelled" }))]
        : [answer]
      json = { messages: !exportRead ? [input, ...recent] : before ? [input] : recent,
        page: { has_older: exportRead && !before, before: exportRead && !before ? "first-message" : null } }
    } else if (path.endsWith("/events")) json = { events: [], next_seq: 0 }
    else if (path.endsWith("/subscribe")) return route.fulfill({ contentType: "text/event-stream", body: ": ready\n\n" })
    else if (path.includes("/agent-iteration")) json = { requested: false, mode: "disabled" }
    else if (path.endsWith("/pending-inputs")) json = { pending_inputs: [] }
    else if (path.endsWith("/sandbox/environments")) json = { providers: [{ provider_id: machine, display_name: "Fixture machine", status: "online" }], environments: [{ environment_id: machine, provider_id: machine, status: "ready" }] }
    else if (path.endsWith("/plugins/packages")) json = { admin: false, available: [], installed: [...builtinPackages(), activity] }
    else if (path.endsWith("/plugins/packages/ineffable.conversation-activity/module")) {
      assert.equal(url.searchParams.get("revision"), activity.revision)
      json = { revision: activity.revision, digest: activity.digest, web: '() => ({ api_version: 1, title: "Activity", body: "" })' }
    }
    else if (path.endsWith("/plugins/workbench")) {
      if (target === page && catalogFailure) return route.fulfill({ status: 503, json: { error: "Catalog unavailable" } })
      json = { exports: [], sources: [source, { source: "sandbox", enabled: true, revision: null }] }
    }
    else if (path.endsWith("/plugins/workbench/sources/workspace")) {
      assert.equal(request.postDataJSON().revision, source.revision)
      source.enabled = request.postDataJSON().enabled
      source.revision = "source-" + ++revision
      json = { ...source }
      if (loseNextSourceAck) {
        loseNextSourceAck = false
        return route.abort("failed")
      }
      if (source.enabled && delayedEnable) {
        delayedEnable.committed.resolve()
        await delayedEnable.response.promise
      }
    } else if (path.endsWith("/plugins/builtins")) json = { deployment: {}, subagent: { revision: 0, max_concurrency: null } }
    else if (path.endsWith("/plugins/delegation")) json = { items: [] }
    else if (path.endsWith("/conversations/activity")) {
      assert.equal(url.searchParams.get("conversation_id"), conversation)
      const focus = url.searchParams.get("focus")
      const group = url.searchParams.get("group")
      const operation = url.searchParams.get("operation")
      if (group === "run_changes") runChangesRequests++
      const commands = [readOnly, job, disconnected].filter(row => (!operation || row.operation === operation) && (!focus || row.id === focus))
      const items = group !== "commands" ? [] : commands.map(row => focus ? {
        ...row, result: row.id === delegation ? "Connection lost before completion" : row.id === pwd ? "/fixture" : "Wrote file",
        workspace_observation: row.id === delegation ? null : { roots: ["/fixture"], truncated: false, changes: row.id === pwd ? [] : [
          { root: 0, path: "review.txt", before: { text: "previous contents", size: 17, digest: "a".repeat(64) }, after: { text: "result contents", size: 15, digest: "b".repeat(64) } },
        ] },
      } : row)
      json = { environment: null, items, next: null, total: items.length, operation }
    } else if (path.endsWith("/sandbox/execution-requests/file")) {
      const accepted = request.postDataJSON()
      assert.equal(accepted.environment_id, machine)
      machineOperation = accepted.operation
      json = { environment_id: machine, execution_session_id: "file-attempt" }
    } else if (path.endsWith("/sandbox/execution-sessions/file-attempt")) {
      assert.equal(machineOperation.operation, "list_dir")
      json = { environment_id: machine, execution_session_id: "file-attempt", status: "completed", metadata_json: {
        result: { kind: "list_dir", entries: [{ path: "/fixture/docs", name: "docs", is_dir: true }] },
      } }
    } else if (path.endsWith("/feedback/0")) {
      if (request.method() === "PUT") feedback = request.postDataJSON()
      json = feedback ?? null
    } else if (path === "/gateway/v1/workspace-objects/" + doc) {
      assert.equal(url.searchParams.get("version_id"), version)
      json = file
    } else if (path.endsWith("/" + version + "/raw")) {
      assert.equal(request.headers()["x-tenant-id"], workspace)
      rawReads++
      return route.fulfill({ body: Buffer.from(document), contentType: mime })
    }
    if (json === undefined) return route.fallback()
    return route.fulfill({ json })
  })
  await routeNative(page)
  const openChat = () => page.goto(serverBase + "/chat/" + conversation)
  await openChat()
  const latestAnswer = page.getByText(answer.content, { exact: true })
  const composer = page.locator("textarea.chat-composer-input, [data-inline-draft] .cm-content").first()
  const quote = page.getByRole("button", { name: "Quote in composer", exact: true })
  const waitForPaint = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  const selectedText = () => page.evaluate(() => document.getSelection().toString())
  const selectAnswer = async () => {
    await latestAnswer.scrollIntoViewIfNeeded()
    await page.evaluate(() => document.getSelection().removeAllRanges())
    const rect = await latestAnswer.evaluate(node => {
      const range = document.createRange()
      range.selectNodeContents(node)
      return range.getBoundingClientRect().toJSON()
    })
    const y = rect.top + rect.height / 2
    await page.mouse.move(rect.left + 1, y)
    await page.mouse.down()
    await page.mouse.move(rect.right - 1, y, { steps: 6 })
    await waitForPaint()
    assert.equal(await selectedText(), answer.content, "exercise a native text selection")
    assert.equal(await quote.count(), 0, "dragging does not move a visible quote button through the transcript")
    await page.mouse.up()
    await quote.waitFor()
    await waitForPaint()
    assert.equal(await quote.count(), 1, "one selection opens exactly one quote button")
  }
  await selectAnswer()
  await page.keyboard.press("Escape")
  await quote.waitFor({ state: "detached" })
  assert.equal(await selectedText(), answer.content, "closing the action preserves the text selection for copying")
  const size = page.viewportSize()
  await page.setViewportSize({ ...size, width: size.width + 20 })
  await page.evaluate(() => document.dispatchEvent(new Event("selectionchange")))
  await waitForPaint()
  assert.equal(await quote.count(), 0, "resizing cannot reopen a dismissed selection quote")
  await page.setViewportSize(size)
  await waitForPaint()

  await selectAnswer()
  await composer.click()
  await quote.waitFor({ state: "detached" })
  await composer.fill("Keep this draft")
  await selectAnswer()
  await page.locator('div[data-chat-scroll-region][data-reading="true"]').dispatchEvent("scroll")
  await quote.waitFor({ state: "detached" })

  await selectAnswer()
  await page.locator("#workbench-trajectory-tab").click()
  await quote.waitFor({ state: "detached" })
  await page.locator("#workbench-chat-tab").click()
  await waitForPaint()
  assert.equal(await quote.count(), 0, "returning to the dialogue does not restore a stale quote button")

  await selectAnswer()
  await quote.click()
  await quote.waitFor({ state: "detached" })
  assert.equal(await selectedText(), "")
  const inline = page.locator("[data-inline-draft] .cm-content")
  const chip = inline.locator("[data-quote-preview]")
  await chip.waitFor()
  assert.equal(await chip.innerText(), answer.content)
  assert.ok((await inline.innerText()).startsWith("Keep this draft"))
  assert.equal(await inline.evaluate(el => el === document.activeElement), true)
  await chip.getByRole("button", { name: "Remove quote" }).click()
  await chip.waitFor({ state: "detached" })
  assert.equal((await inline.innerText()).trim(), "Keep this draft")
  await page.keyboard.press("ControlOrMeta+a")
  await page.keyboard.press("Backspace")
  await page.getByRole("button", { name: "brief.docx", exact: true }).click()
  await page.getByText("Exact DOCX version", { exact: true }).waitFor()

  await page.getByRole("button", { name: "Conversation actions", exact: true }).click()
  const downloading = page.waitForEvent("download")
  await page.getByText("Download conversation ZIP", { exact: true }).click()
  const download = await downloading
  const archived = unzipSync(new Uint8Array(await readFile(await download.path())))
  assert.equal(exportedOlderPage, true)
  assert.deepEqual(JSON.parse(strFromU8(archived["transcript.json"])).messages.map(row => row.id), [input.id, answer.id])
  assert.deepEqual(archived["attachments/" + version + "/brief.docx"], document)

  assert.equal(await page.getByText("Machine changes in this turn", { exact: true }).count(), 0)
  await page.getByRole("button", { name: "Session panel", exact: true }).click()
  const panel = page.locator("[data-session-panel]")
  const subagents = panel.locator("section").filter({ has: page.getByRole("heading", { name: /^Subagents/ }) })
  await subagents.getByRole("button", { name: /Disconnected Codex task/ }).click()
  await subagents.getByText("One-time task. No follow-ups or history resumption.").waitFor()
  await subagents.getByText("Connection lost before completion", { exact: true }).waitFor()
  assert.equal(await subagents.getByRole("button", { name: "Stop delegation", exact: true }).count(), 0,
    "a settled disconnected delegation cannot be interrupted")
  await panel.getByRole("button", { name: /sh -lc pwd/ }).click()
  await panel.getByText("/fixture", { exact: true }).waitFor()
  const changes = panel.getByRole("button", { name: "Machine file changes", exact: true })
  assert.equal(await changes.count(), 0, "a captured observation with zero file changes has no comparison link")
  await panel.getByRole("button", { name: /Observed shell write/ }).click()
  await changes.click()
  await page.locator("[data-machine-changes] summary").click()
  await page.getByText("previous contents", { exact: true }).waitFor()
  await page.getByText("result contents", { exact: true }).waitFor()

  await composer.fill("/feedback")
  await composer.press("Enter")
  await page.getByRole("dialog", { name: "Conversation feedback" }).getByRole("textbox").fill("The source setting is easy to find")
  await page.getByRole("dialog", { name: "Conversation feedback" }).getByRole("button", { name: "Save", exact: true }).click()
  await page.getByText("Feedback saved", { exact: true }).waitFor()
  assert.equal(feedback.note, "The source setting is easy to find")

  await page.getByRole("button", { name: /No Sandbox/ }).click()
  await page.getByRole("option", { name: /Fixture machine/ }).click()
  await composer.fill("@")
  await page.getByRole("button", { name: "Machine directories", exact: true }).click()
  await page.getByRole("option", { name: "docs", exact: true }).click()
  await page.locator("[data-composer-mention]").waitFor()
  assert.match(await composer.innerText(), /@\/fixture\/docs/)
  await context.grantPermissions(["clipboard-read", "clipboard-write"])
  await composer.press("ControlOrMeta+a")
  await composer.press("ControlOrMeta+c")
  assert.match(await page.evaluate(() => navigator.clipboard.readText()), /dsh-resource:\/\/files\/machine\/a082afed.*path=%2Ffixture%2Fdocs/)

  await page.getByRole("button", { name: "brief.docx", exact: true }).click()
  await page.getByText("Exact DOCX version", { exact: true }).waitFor()
  const previousReads = rawReads
  const pluginPage = await context.newPage()
  await installShellFixture(pluginPage, false)
  await routeNative(pluginPage)
  await pluginPage.goto(serverBase + "/plugins")
  const onlineSpaceSwitch = (tab, checked) => tab.locator('[data-workbench-source="workspace"]').getByRole("switch", {
    name: "Online spaces", exact: true, checked,
  })
  catalogFailure = true
  await onlineSpaceSwitch(pluginPage, true).click()
  await onlineSpaceSwitch(pluginPage, false).waitFor()
  await page.getByText("Could not load workbench source settings", { exact: true }).waitFor()
  assert.equal(await page.getByText("Exact DOCX version", { exact: true }).count(), 0)
  catalogFailure = false
  await page.locator('[data-slot="resource-workbench"]').getByRole("button", { name: "Retry", exact: true }).click()
  await page.getByText("Source disabled", { exact: true }).waitFor()
  assert.equal(await page.getByText("Exact DOCX version", { exact: true }).count(), 0)
  assert.equal(rawReads, previousReads)

  delayedEnable = { committed: Promise.withResolvers(), response: Promise.withResolvers() }
  const enableResponse = pluginPage.waitForResponse(response => response.url().endsWith("/sources/workspace") && response.request().method() === "PUT")
  await onlineSpaceSwitch(pluginPage, false).click()
  await delayedEnable.committed.promise
  const winner = await context.newPage()
  await installShellFixture(winner, false)
  await routeNative(winner)
  await winner.goto(serverBase + "/plugins")
  await onlineSpaceSwitch(winner, true).click()
  await onlineSpaceSwitch(winner, false).waitFor()
  await onlineSpaceSwitch(pluginPage, false).waitFor()
  const refreshed = pluginPage.waitForResponse(response => response.url().endsWith("/plugins/workbench") && response.request().method() === "GET")
  delayedEnable.response.resolve()
  await enableResponse
  await refreshed
  await onlineSpaceSwitch(pluginPage, false).waitFor()
  assert.equal(source.enabled, false)

  loseNextSourceAck = true
  await onlineSpaceSwitch(winner, false).click()
  await onlineSpaceSwitch(winner, true).waitFor()
  await page.getByText("Exact DOCX version", { exact: true }).waitFor()
  assert.equal(source.enabled, true, "a lost acknowledgement still revalidates the source in all open tabs")

  catalogFailure = true
  await page.goto(serverBase + "/chat/new")
  await composer.fill("@")
  await page.getByText("Could not load workbench source settings", { exact: true }).waitFor()
  await page.getByRole("button", { name: "Conversations", exact: true }).waitFor()
  assert.equal(await page.getByRole("button", { name: "Files", exact: true }).count(), 0)

  catalogFailure = false
  toolOnlyTail = true
  await openChat()
  await page.getByText("Check the original file too", { exact: true }).waitFor()
  assert.equal(await page.getByText("Machine changes in this turn", { exact: true }).count(), 0)
  await page.getByRole("button", { name: "Session panel", exact: true }).click()
  await panel.getByRole("button", { name: /Observed shell write/ }).waitFor()
  assert.equal(runChangesRequests, 0)
  assert.deepEqual(fixture.errors, [])
  console.log("Native workbench browser checks passed")
} finally {
  await browser?.close()
  await server.close()
}
