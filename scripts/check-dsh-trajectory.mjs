import assert from "node:assert/strict"
import { existsSync, mkdtempSync, rmSync } from "node:fs"
import { chromium } from "playwright-core"
import { createServer, preview } from "vite"
import { installShellFixture, image } from "./shell-performance-fixture.mjs"

const executablePath = [process.env.CHROME_PATH, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/chromium"].find(path => path && existsSync(path))
const development = process.argv.includes("--development")
const listen = { host: "127.0.0.1", port: 0 }
const cacheDir = development ? mkdtempSync("node_modules/.vite-dsh-qa-") : undefined

const server = development
  ? await createServer({ cacheDir, server: { ...listen, watch: null, hmr: false } })
  : await preview({ preview: listen })
if (development) await server.listen()
const browser = await chromium.launch({ executablePath, headless: true })
const origin = "http://127.0.0.1:" + server.httpServer.address().port
try {
  const page = await browser.newPage({ viewport: { width: 1512, height: 914 } })
  const fixture = await installShellFixture(page, false)
  const id = "a0000000-0000-4000-8000-000000000001"
  const run = "c0000000-0000-4000-8000-000000000003"
  const exposure = "e0000000-0000-4000-8000-000000000004"
  const previewHost = exposure + ".preview.localhost"
  const ticket = "ephemeral-browser-test"
  let sessions = 0
  await page.route("**/gateway/v1/sandbox/exposures/" + exposure + "/session", route => {
    assert.equal(route.request().method(), "POST")
    sessions++
    return route.fulfill({ json: { launch_url: "http://" + previewHost + "/?__ineffable_preview_ticket=" + ticket, expires_at: "2099-01-01" } })
  })
  await page.route(url => url.hostname === previewHost, route => route.fulfill({ contentType: "text/html", body: "<h1>Home preview</h1>" }))
  const date = "2026-11-24T06:10:00Z"
  const usage = { total_tokens: 25_400, input_tokens: 25_000, output_tokens: 400, estimated: false, partial: false,
    cache: { read_tokens: 19_800, input_tokens: 25_000, write_tokens: 250, write_input_tokens: 25_000, uncached_tokens: 4_950, partial: false },
  }
  const conversation = { id, title: "Review the workspace report", updated_at: date }
  const statistics = {
    ...usage, rounds: 1, steps: 3, input_tokens: 25_000, output_tokens: 400,
    average_output_tokens_per_second: 119, average_generation_tokens_per_second: 146,
    model_time_ms: 163_000, tool_time_ms: 21_700, average_first_token_ms: 4_400,
    context: { input_tokens: 24_000, window_tokens: 240_000,
      input_estimate: { system_tokens: 1_600, tool_tokens: 3_200, message_tokens: 12_000 } },
    cache: { ...usage.cache, partial: true },
    recent_runs: { [run]: usage },
    recent_model_attempts: [
      { run_id: run, epoch: 1, turn: 1, request_id: run + ":1:model:1", attempt: 1,
        status: "failed", latency_ms: 650, error_code: "model_rate_limited", metrics: null, output_tokens: null },
      { run_id: run, epoch: 1, turn: 1, request_id: run + ":1:model:1", attempt: 2,
        status: "completed", latency_ms: 3400, error_code: null, output_tokens: 68,
        metrics: { turn: 1, started_at_ms: Date.parse(date), elapsed_ms: 4800, first_token_ms: 1400 } },
    ],
  }
  const other = { id: "a0000000-0000-4000-8000-000000000002", title: "Independent review", updated_at: date }
  const row = (seq, role, type, content, meta = {}) => ({
    id: "message-" + seq, conversation_id: id, role, content, message_type: type, run_id: role === "user" ? null : run,
    created_at: date, updated_at: date, message_seq: seq, canonical_seq: seq, timeline_seq: role === "user" ? 1 : 2,
    timeline_unit_id: role === "user" ? "message:user" : "run:" + run + ":anchor:1",
    run_status: "completed", run_started_at: date, run_completed_at: "2026-11-24T06:10:04Z", run_duration_ms: 4000,
    metadata_json: { scope: "main", ...meta },
  })
  const segment = turn => ({ transcript_segment: { id: run + ":1:" + turn, execution_epoch: 1, turn } })
  const nextImage = { ...image, version_id: "30000000-0000-4000-8000-000000000002" }
  const messages = [
    row(1, "user", "input", "Compare the two reports.", { images: [image, nextImage] }),
    row(2, "assistant", "tool_call", "", { ...segment(1), tool_calls: [{ id: "read-42", name: "workspace.read", input: { path: "report.md" } }] }),
    row(3, "tool", "tool_result", '{"lines":17,"marker":"ledger-result"}', { ...segment(1), tool_call_id: "read-42", tool_name: "workspace.read", settlement_status: "succeeded", duration_ms: 2750 }),
    row(4, "assistant", "tool_call", "", { ...segment(2), tool_calls: [{ id: "read-42", name: "workspace.read", input: { path: "comparison.md" } }] }),
    row(5, "tool", "tool_result", "second invocation result", { ...segment(2), tool_call_id: "read-42", tool_name: "workspace.read", settlement_status: "succeeded" }),
    row(6, "assistant", "output", "The report contains 17 lines.\n\n[Home service](http://" + previewHost + "/)", segment(3)),
  ]
  const toolScenarioMessages = structuredClone(messages)
  const olderConversationMessages = Array.from({ length: 35 }, (_, index) => {
    const seq = index + 1
    const id = `history-${seq}`
    return {
      ...row(seq, "user", "input", `Historical request ${seq}\n\nSecond paragraph for the reading anchor.\n\nThird paragraph for scrolling.`),
      id, conversation_id: other.id, timeline_seq: seq, timeline_unit_id: "message:" + id,
    }
  })
  const historicalRun = "d0000000-0000-4000-8000-000000000006"
  olderConversationMessages.push({
    ...row(36, "assistant", "output", "Historical answer without timing."),
    conversation_id: other.id, timeline_seq: 36, timeline_unit_id: "run:" + historicalRun + ":anchor:35",
    run_id: historicalRun, run_started_at: null, run_completed_at: null, run_duration_ms: null,
  })
  let heldStatisticsRequest = false
  let releaseOldStatistics
  const oldStatisticsResponse = new Promise(resolve => { releaseOldStatistics = resolve })
  let denyOriginal = false
  await page.route("**/gateway/v1/workspace-invitations/incoming*", route => route.fulfill({ json: { invitations: [
    { invitation: { status: "pending" } }, { invitation: { status: "accepted" } },
  ] } }))
  const pixels = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l9sAAAAASUVORK5CYII=", "base64")
  await page.route(url => ["/workbench/v1/workspace/preview", "/gateway/v1/workspace-object-versions/" + image.version_id + "/image-preview"].includes(url.pathname), route => route.fulfill({ contentType: "image/png", body: pixels }))
  await page.route(url => url.pathname === "/workbench/v1/workspace/raw" || url.pathname.endsWith("/raw"), route => denyOriginal && (new URL(route.request().url()).searchParams.get("version_id") === image.version_id || route.request().url().includes("/"+image.version_id+"/raw"))
    ? route.fulfill({ status: 403, json: { error: "forbidden" } }) : route.fulfill({ contentType: "image/png", body: pixels }))
  await page.route(url => url.pathname === "/workbench/v1/workspace/stat" || url.pathname === "/gateway/v1/workspace-objects/" + image.object_id, route => {
    const versionId = new URL(route.request().url()).searchParams.get("version_id") ?? nextImage.version_id
    return route.fulfill({ json: {
    object: { id: image.object_id, workspace_id: image.workspace_id, current_version_id: nextImage.version_id, kind: "file", name: "image.png", path: "reports/image.png", mime_type: "image/png" },
    version: { id: versionId, object_id: image.object_id, version_no: versionId === nextImage.version_id ? 2 : 1, mime_type: "image/png", size_bytes: pixels.length },
    } })
  })
  await page.addInitScript(() => {
    window.revokedImageUrls = []
    window.deniedConversationReads = []
    window.addEventListener("ineffable:conversation-denied", event => window.deniedConversationReads.push(event.detail.conversation))
    window.copiedMessage = ""
    Object.defineProperty(navigator, "clipboard", { value: {
      writeText: async text => { window.copiedMessage = text },
    } })
    const revoke = URL.revokeObjectURL.bind(URL)
    URL.revokeObjectURL = url => { window.revokedImageUrls.push(url); revoke(url) }
  })
  const observedWrites = []
  page.on("request", req => { if (req.method() === "POST" && /\/session\/prompt|\/conversations\/send/.test(req.url())) observedWrites.push(req.url()) })
  await page.route("**/gateway/v1/conversations/list*", route => route.fulfill({ json: { conversations: [conversation, other] } }))
  await page.route("**/gateway/v1/conversations/get?*", async route => {
    const params = new URL(route.request().url()).searchParams
    if (params.get("conversation_id") === other.id) return route.fulfill({ json: other })
    if (params.get("include_statistics") !== "true") return route.fulfill({ json: conversation })
    if (!heldStatisticsRequest) {
      heldStatisticsRequest = true
      await oldStatisticsResponse
      return route.fulfill({ status: 404, json: { error: "conversation not found" } })
    }
    return route.fulfill({ json: { ...conversation, statistics } })
  })
  let retryHistory = []
  let failRetryPage = true
  await page.route(url => ["/workbench/v1/session/history","/gateway/v1/conversations/messages"].includes(url.pathname), route => {
    const requested = new URL(route.request().url()).searchParams.get("conversation_id")
    const before = new URL(route.request().url()).searchParams.get("before")
    if (before === "earlier-model-retries" && failRetryPage) return route.fulfill({ status: 503, json: { error: "response unavailable" } })
    if (before === "earlier-model-retries") return route.fulfill({ json: { messages: [], model_retry_events: retryHistory.slice(2) } })
    return route.fulfill({ json: { messages: requested === other.id ? olderConversationMessages : messages, page: { has_older: false },
      ...(retryHistory.length && requested === id ? { model_retry_events: retryHistory.slice(0, 2), model_retry_cursor: "earlier-model-retries" } : {}) } })
  })
  await page.route("**/gateway/v1/conversations/run-observations/access*", route => route.fulfill({ json: { allowed: false } }))
  await page.route("**/gateway/v1/plugins/agent-evolution?*", route => route.fulfill({ json: { eligible: false, iteration_requested: false, candidates: [] } }))
  await page.goto(origin + "/chat")
  await page.locator('button:has([data-icon="dsw-icon-new-chat-outline-medium"])').waitFor()
  assert.ok(await page.locator('svg[data-dsh-icon-sprite] symbol#dsw-icon-panel-left-outline-regular').count())
  const sidebar = page.getByRole("navigation", { name: "Conversations", exact: true })
  const chosen = sidebar.getByRole("treeitem").filter({ hasText: conversation.title })
  const otherRow = sidebar.getByRole("treeitem").filter({ hasText: other.title })
  const stats = page.getByRole("group", { name: "Conversation statistics", exact: true })
  const composer = page.locator('[data-slot="chat-workbench"] textarea').first()
  async function assertStatisticsRow() {
    const { row, buttons } = await stats.evaluate(element => ({
      row: element.getBoundingClientRect().toJSON(),
      buttons: Array.from(element.querySelectorAll("button"), button => button.getBoundingClientRect().toJSON()),
    }))
    assert.equal(buttons.length, 3, "all three statistics remain available")
    for (const button of buttons) {
      assert.ok(Math.abs(button.y - buttons[0].y) <= 1, "statistics stay on one row")
      assert.ok(button.width >= 14 && button.left >= row.left - 1 && button.right <= row.right + 1,
        "each statistics button fits inside the composer")
    }
  }
  const firstStatisticsRead = page.waitForRequest(request => {
    const url = new URL(request.url())
    return url.pathname.endsWith("/conversations/get") && url.searchParams.get("conversation_id") === id &&
      url.searchParams.get("include_statistics") === "true"
  })
  try {
    await chosen.click()
    await firstStatisticsRead
    await otherRow.click()
    await page.getByText("Historical answer without timing.", { exact: true }).waitFor()
    await page.locator("[data-chat-turn-summary]").filter({ hasText: /^Completed$/ }).waitFor()
    await chosen.click()
    await page.getByText("The report contains 17 lines.", { exact: true }).first().waitFor()
    await stats.getByRole("button", { name: /Session statistics.*146 tok\/s/ }).waitFor({ timeout: 5000 })
    await composer.fill("Keep this draft")
  } finally {
    releaseOldStatistics()
  }
  const activityButton = stats.getByRole("button", { name: /Session statistics.*146 tok\/s/ })
  await activityButton.press("Enter")
  const activityDetails = page.getByRole("dialog", { name: "Session statistics", exact: true })
  await activityDetails.getByText("Average time to first token (TTFT)", { exact: true }).waitFor()
  await activityDetails.getByText("21.7 sec", { exact: true }).waitFor()
  await activityDetails.getByText("146 tok/s", { exact: true }).waitFor()
  await activityDetails.getByText("Runs 1 · steps 3", { exact: true }).waitFor()
  await activityDetails.evaluate(node => Promise.all(node.getAnimations().map(animation => animation.finished.catch(() => {}))))
  const triggerBox = await activityButton.boundingBox()
  const detailBox = await activityDetails.boundingBox()
  assert.ok(Math.abs(triggerBox.x - detailBox.x) <= 1 &&
    Math.abs(triggerBox.y - detailBox.y - detailBox.height - 8) <= 1 && detailBox.width >= 299,
  "activity details anchor above the button and align their left edges")
  await stats.getByRole("button", { name: /Conversation usage.*25\.4K tok.*Cache hit 79\.2%/ }).click()
  await activityDetails.waitFor({ state: "hidden" })
  const usageDetails = page.getByRole("dialog", { name: "Conversation usage", exact: true })
  await usageDetails.getByText("25,400 tok", { exact: true }).waitFor()
  await usageDetails.getByText("19,800", { exact: true }).waitFor()
  await usageDetails.getByText("250", { exact: true }).waitFor()
  await usageDetails.getByText("The hit rate covers requests with cache reporting.", { exact: true }).waitFor()
  await page.keyboard.press("Escape")
  await usageDetails.waitFor({ state: "hidden" })
  const usedContext = stats.getByRole("button", { name: "Context occupancy 10%", exact: true })
  const [arc, track] = (await usedContext.locator(".conversation-context-ring-fill").getAttribute("stroke-dasharray"))
    .split(" ").map(Number)
  assert.ok(Math.abs(arc / track - 0.1) < 0.001, "the context ring reflects the measured occupancy")
  await usedContext.click()
  const contextDetails = page.getByRole("dialog", { name: "Context occupancy", exact: true })
  await contextDetails.getByText("10% · 24K / 240K", { exact: true }).waitFor()
  await contextDetails.getByText("240,000", { exact: true }).waitFor()
  await contextDetails.getByText("System prompt", { exact: true }).waitFor()
  assert.equal(await contextDetails.locator(".conversation-context-bar span").count(), 3)
  await page.keyboard.press("Escape")
  await contextDetails.waitFor({ state: "hidden" })
  assert.deepEqual(await page.evaluate(() => window.deniedConversationReads), [], "an abandoned read cannot revoke the current resource scope")
  assert.equal(await composer.inputValue(), "Keep this draft", "an abandoned read cannot discard the new draft")
  await page.locator('[data-chat-turn-summary]').filter({ hasText: /Completed in 4/ }).waitFor()
  const retry = page.locator("[data-model-attempts] summary")
  const completedSummary = page.locator("button[data-chat-turn-summary]").filter({ hasText: /Completed in 4/ })
  assert.equal(await retry.count(), 0, "recovered retries unfold with their model step")
  await completedSummary.click()
  await retry.filter({ hasText: /Model request retried \(1\)/ }).click()
  await page.getByText("The model service is rate limited. Try again later.", { exact: true }).waitFor()
  await retry.click()
  await completedSummary.click()
  assert.equal(await page.locator('[data-answer-run-usage]').count(), 1, "a completed run has one usage reading")
  await page.locator("[data-answer-run-usage]").click()
  const runUsage = page.getByRole("dialog", { name: "Run token usage", exact: true })
  await runUsage.getByText("4,950", { exact: true }).waitFor()
  await page.keyboard.press("Escape")
  await runUsage.waitFor({ state: "hidden" })
  assert.equal(await page.locator('[data-chat-entry-role="user"] time').getAttribute("datetime"), date)
  await page.getByRole("button", { name: "Copy message", exact: true }).click()
  assert.equal(await page.evaluate(() => window.copiedMessage), "Compare the two reports.")
  const chatTab = page.getByRole("tab", { name: "Chat", exact: true })
  const trajectoryTab = page.getByRole("tab", { name: "Trajectory", exact: true })
  const commandMenu = page.getByRole("listbox", { name: "Conversation commands", exact: true })
  await composer.fill("/tr")
  await commandMenu.getByRole("option", { name: "Open trajectory", exact: true }).waitFor()
  await composer.press("Enter")
  assert.equal(await trajectoryTab.getAttribute("aria-selected"), "true")
  assert.equal(await composer.inputValue(), "")
  await chatTab.click()
  await page.getByRole("button", { name: "Add attachments or run commands", exact: true }).click()
  await commandMenu.getByRole("option", { name: "Reference a file or conversation", exact: true }).click()
  await page.waitForFunction(node => node === document.activeElement && node.value === "@", await composer.elementHandle())
  await composer.press("Escape")
  await composer.fill("Keep this draft")
  const composerElement = await composer.elementHandle()
  const composerBox = await composer.boundingBox()
  await chatTab.press("ArrowRight")
  assert.equal(await trajectoryTab.getAttribute("aria-selected"), "true")
  assert.equal(await trajectoryTab.evaluate(button => document.activeElement === button), true)
  await composer.waitFor()
  assert.equal(await composerElement.evaluate(node => node === document.querySelector('[data-slot="chat-workbench"] textarea')), true)
  const traceComposerBox = await composer.boundingBox()
  for (const axis of ["x", "y", "width", "height"]) {
    assert.ok(Math.abs(composerBox[axis] - traceComposerBox[axis]) <= 1, `trajectory composer ${axis} stays in place`)
  }
  await composer.fill("Draft edited while inspecting the trajectory")
  assert.equal(await composer.inputValue(), "Draft edited while inspecting the trajectory")
  await composer.fill("Keep this draft")
  await composerElement.dispose()
  await otherRow.click()
  await page.waitForURL(origin + "/chat/" + other.id)
  assert.equal(await chatTab.getAttribute("aria-selected"), "true")
  assert.equal(await stats.count(), 0, "the next conversation has no borrowed statistics")
  const scroller = page.locator("[data-chat-scroll-region]")
  const scrollport = await scroller.elementHandle()
  await page.waitForFunction(node => node.scrollHeight > 2000 &&
    node.scrollHeight - node.scrollTop - node.clientHeight < 20, scrollport)
  await scroller.hover()
  await page.mouse.wheel(0, -1400)
  await page.waitForFunction(node => node.scrollTop > 0 &&
    node.scrollHeight - node.scrollTop - node.clientHeight > 500, scrollport)
  const anchor = await scrollport.evaluate(node => {
    const top = node.getBoundingClientRect().top
    const row = [...node.querySelectorAll("[data-chat-entry-role='user']")].find(item => item.getBoundingClientRect().bottom > top + 1)
    return { key: row.dataset.chatRowKey, offset: row.getBoundingClientRect().top - top }
  })
  async function assertReadingPosition() {
    await scroller.waitFor()
    assert.equal(await scrollport.evaluate(node => node === document.querySelector("[data-chat-scroll-region]")), true)
    await page.waitForFunction(({ key, offset }) => {
      const node = document.querySelector("[data-chat-scroll-region]")
      const row = [...node.querySelectorAll("[data-chat-row-key]")].find(item => item.dataset.chatRowKey === key)
      return row && Math.abs(row.getBoundingClientRect().top - node.getBoundingClientRect().top - offset) <= 2
    }, anchor, { timeout: 5000 }).catch(async error => {
      const actual = await scrollport.evaluate((node, key) => {
        const top = node.getBoundingClientRect().top
        const history = [...node.querySelectorAll("[data-chat-entry-role='user']")]
        const expected = history.find(item => item.dataset.chatRowKey === key)
        return { scrollTop: node.scrollTop, firstVisible: history.find(item => item.getBoundingClientRect().bottom > top + 1)?.dataset.chatRowKey,
          offset: expected ? expected.getBoundingClientRect().top - top : null }
      }, anchor.key)
      throw new Error(`Reading anchor ${JSON.stringify(anchor)}, observed ${JSON.stringify(actual)}`, { cause: error })
    })
  }
  await trajectoryTab.click()
  await scroller.waitFor({ state: "hidden" })
  await chatTab.click()
  await assertReadingPosition()
  await trajectoryTab.click()
  await chosen.click()
  await page.waitForURL(origin + "/chat/" + conversation.id)
  assert.equal(await trajectoryTab.getAttribute("aria-selected"), "true")
  await otherRow.click()
  await page.waitForURL(origin + "/chat/" + other.id)
  assert.equal(await trajectoryTab.getAttribute("aria-selected"), "true")
  await chatTab.click()
  await assertReadingPosition()
  await page.getByRole("button", { name: "Latest message", exact: true }).click()
  await page.waitForFunction(node => node.scrollHeight - node.scrollTop - node.clientHeight < 20, scrollport)
  await trajectoryTab.click()
  await chosen.click()
  await page.waitForURL(origin + "/chat/" + conversation.id)
  await otherRow.click()
  await page.waitForURL(origin + "/chat/" + other.id)
  const historyLedger = page.locator("[data-slot=conversation-trajectory]")
  await historyLedger.locator('tr[data-kind="user"]').nth(8).click()
  await historyLedger.locator("[data-trajectory-actions] button").first().press("Enter")
  await page.getByRole("button", { name: "Latest message", exact: true }).waitFor()
  await page.waitForFunction(node => {
    const row = node.querySelector('[data-chat-row-key="message:history-9"]')
    return row && Math.abs(row.getBoundingClientRect().top - node.getBoundingClientRect().top) < 2
  }, scrollport)
  const navigation = page.getByRole("navigation", { name: "Turn navigation", exact: true })
  const turn12 = navigation.getByRole("button", { name: /Historical request 12 / })
  await turn12.press("Enter")
  await page.waitForFunction(node => {
    const row = node.querySelector('[data-chat-row-key="message:history-12"]')
    return row && Math.abs(row.getBoundingClientRect().top - node.getBoundingClientRect().top) < 2
  }, scrollport)
  await turn12.and(navigation.locator('button[aria-current="location"]')).waitFor()
  await turn12.press("End")
  assert.match(await page.locator(":focus").getAttribute("aria-label"), /Historical request 35 /)
  await scrollport.dispose()
  await trajectoryTab.click()
  await chosen.click()
  await page.waitForURL(origin + "/chat/" + conversation.id)
  assert.equal(await trajectoryTab.getAttribute("aria-selected"), "true")
  const ledger = page.locator("[data-slot=conversation-trajectory]")
  await ledger.getByRole("toolbar", { name: "Trajectory toolbar" }).waitFor()
  const tool = ledger.locator('tr[data-kind="tool"]')
  await tool.first().waitFor()
  assert.equal(await tool.count(), 2, "two execution steps may reuse one protocol call ID")
  await ledger.locator('tr[data-kind="message"]').first().click()
  await ledger.getByRole("tab", { name: "Summary", exact: true }).click()
  await ledger.getByText("20.0 tok/s", { exact: true }).waitFor()
  await ledger.getByText("TTFT", { exact: true }).waitFor()
  await ledger.getByRole("button", { name: "Collapse calls" }).click()
  await tool.first().waitFor({ state: "hidden" })
  await ledger.getByRole("button", { name: "Expand calls" }).click()
  const search = ledger.getByRole("searchbox", { name: "Search trajectory" })
  await search.fill("ledger-result")
  await tool.waitFor()
  assert.equal(await ledger.locator('tr[data-kind="user"]').count(), 0)
  await tool.click()
  await ledger.getByRole("tab", { name: "Payload", exact: true }).click()
  await ledger.getByRole("tabpanel").getByText("report.md", { exact: false }).first().waitFor()
  await ledger.getByRole("tab", { name: "Result", exact: true }).click()
  await ledger.getByRole("tabpanel").getByText("ledger-result", { exact: false }).first().waitFor()
  await search.fill("")
  await ledger.locator('tr[data-kind="message"]').nth(1).click()
  await ledger.getByRole("tab", { name: "Preview", exact: true }).click()
  await ledger.getByRole("button", { name: /workspace.read.*comparison.md/ }).click()
  await ledger.getByRole("tab", { name: "Payload", exact: true }).click()
  await ledger.getByRole("tabpanel").getByText("comparison.md", { exact: false }).waitFor()
  if (process.env.WORKBENCH_TRAJECTORY_SCREENSHOT) await page.screenshot({ path: process.env.WORKBENCH_TRAJECTORY_SCREENSHOT })
  await ledger.locator("[data-trajectory-actions] button").first().press("Enter")
  await page.waitForFunction(node => document.activeElement === node, await chatTab.elementHandle())
  assert.equal(await composer.inputValue(), "Keep this draft")
  assert.equal(await ledger.count(), 0)
  async function findComparisonTool() {
    const assistant = page.locator('[data-chat-entry-role="assistant"]').last()
    const toggle = assistant.locator("[data-chat-process-toggle]").first()
    await toggle.waitFor()
    if (await toggle.getAttribute("aria-expanded") === "false") await toggle.click()
    for (const group of await assistant.locator("[data-process-group] [data-chat-process-toggle]").all()) {
      if (await group.getAttribute("aria-expanded") === "false") await group.click()
    }
    const call = assistant.locator("[data-tool-call-id]").filter({ hasText: "comparison.md" })
    await call.waitFor()
    const details = call.locator("..").locator('[data-slot="collapsible-content"]')
    return { call, details, inspect: details.getByRole("button", { name: "Inspect", exact: true }) }
  }
  const { call: secondTool, details: toolDetails, inspect } = await findComparisonTool()
  assert.equal(await inspect.count(), 0, "a folded tool must not carry its own trajectory button")
  await secondTool.click()
  await toolDetails.evaluate(node => Promise.all(node.getAnimations().map(animation => animation.finished)))
  await secondTool.hover()
  const inspectButton = await inspect.elementHandle()
  await page.waitForFunction(node => getComputedStyle(node).opacity === "1", inspectButton)
  assert.equal(await inspect.locator("use").getAttribute("href"), "#dsw-icon-inspect-outline-regular")
  assert.equal(await page.locator("symbol#dsw-icon-inspect-outline-regular").count(), 1)
  const revealedHeight = await toolDetails.evaluate(node => node.offsetHeight)
  await page.mouse.move(1, 1)
  await page.waitForFunction(node => getComputedStyle(node).opacity === "0", inspectButton)
  assert.equal(await toolDetails.evaluate(node => node.offsetHeight), revealedHeight, "revealing Inspect must not shift the tool details")
  await secondTool.focus()
  await page.keyboard.press("Tab")
  await page.waitForFunction(node => document.activeElement === node && getComputedStyle(node).opacity === "1", inspectButton)
  await inspect.press("Enter")
  await ledger.locator('tr[data-kind="tool"][data-selected="true"]').waitFor()
  await ledger.getByRole("tab", { name: "Payload", exact: true }).click()
  await ledger.getByRole("tabpanel").getByText("comparison.md", { exact: false }).waitFor()
  await ledger.locator('tr[data-kind="user"]').click()
  await ledger.getByRole("tab", { name: "Preview", exact: true }).click()
  const previews = ledger.getByRole("img", { name: "Image preview" })
  await previews.nth(1).waitFor()
  const thumbnail = previews.first()
  await thumbnail.waitFor()
  const blobUrl = await thumbnail.getAttribute("src")
  await thumbnail.click()
  const dialog = page.getByRole("dialog")
  await dialog.getByRole("link", { name: /download/i }).waitFor()
  const conversationUrl = page.url()
  const resourceRead = page.waitForRequest(request => {
    const url = new URL(request.url())
    return url.searchParams.get("version_id") === image.version_id &&
      (url.pathname === "/gateway/v1/workspace-objects/" + image.object_id || url.pathname === "/workbench/v1/workspace/stat")
  })
  await dialog.getByRole("button", { name: "Open in workspace" }).click()
  await resourceRead
  await dialog.waitFor({ state: "hidden" })
  await page.locator('[data-slot="resource-dock"]').getByRole("img").first().waitFor()
  assert.equal(page.url(), conversationUrl)
  denyOriginal = true
  await thumbnail.click()
  await ledger.getByRole("button", { name: /unavailable.*retry/i }).waitFor()
  await dialog.waitFor({ state: "hidden" })
  assert.equal(await previews.count(), 1, "denying the first version preserves its accessible successor")
  assert.notEqual(await previews.first().getAttribute("src"), blobUrl)
  await page.waitForFunction(url => window.revokedImageUrls.includes(url), blobUrl)
  await page.getByRole("tab", { name: "Chat", exact: true }).click()
  assert.equal(await composer.inputValue(), "Keep this draft")
  await page.locator("[data-sidebar-toggle]").click()
  await page.getByRole("button", { name: "Open sidebar", exact: true }).click()
  await chosen.waitFor()
  await chosen.focus()
  await page.keyboard.press("Enter")
  assert.equal(await composer.inputValue(), "Keep this draft")
  await page.getByRole("button", { name: "Fixture owner" }).click()
  await page.getByRole("menuitem", { name: "Settings", exact: true }).waitFor()
  await page.getByRole("menuitem", { name: /invitation.*\(1\)/i }).waitFor()
  await page.keyboard.press("Escape")
  assert.equal(sessions, 0, "rendering a message does not open a private service")
  const link = page.getByRole("link", { name: "Home service", exact: true })
  await link.click()
  const dock = page.locator('[data-slot="resource-dock"]')
  await dock.frameLocator("iframe").getByRole("heading", { name: "Home preview" }).waitFor()
  assert.equal(page.url(), conversationUrl)
  assert.equal(await dock.getByRole("link", { name: "Open in new window" }).getAttribute("href"), "/sandbox-preview/" + exposure)
  await link.click()
  assert.equal(await dock.locator("[data-dockkit-tab]").filter({ hasText: "Web app preview" }).count(), 1)
  assert.equal(sessions, 1)
  assert.ok(!await page.evaluate(s => Object.values(localStorage).some(value => value.includes(s)), ticket))
  for (const message of messages) if (message.run_id) message.run_status = "failed"
  messages.find(message => message.role === "tool").metadata_json.settlement_status = "not_started"
  await page.reload()
  await stats.getByRole("button", { name: /Conversation usage.*25\.4K tok/ }).waitFor()
  await page.getByRole("tab", { name: "Trajectory", exact: true }).click()
  await ledger.locator('tr[data-kind="message"]').last().click()
  await ledger.getByRole("tab", { name: "Summary", exact: true }).click()
  await ledger.getByRole("tabpanel").getByText("Failed", { exact: true }).waitFor()
  await tool.first().click()
  await ledger.getByRole("tab", { name: "Summary", exact: true }).click()
  await ledger.getByRole("tabpanel").getByText("Not started", { exact: true }).waitFor()
  assert.notEqual(await tool.first().getAttribute("data-error"), "true", "a settled unstarted call is not a failed tool")
  const agent = "f0000000-0000-4000-8000-000000000005"
  const command = "f0000000-0000-4000-8000-000000000006"
  const delegation = "f0000000-0000-4000-8000-000000000008"
  let commandVisible = true
  let delegationStatus = "running"
  let delegationVisible = true
  let runningActivity = { count: 0, pending: false }
  let delayedActivity
  const completedChild = { id: agent, run_id: run, title: "Review source notes", status: "completed", started_at: date, updated_at: date }
  await page.route(`**/gateway/v1/conversations/*/children/${agent}`, route => {
    assert.equal(route.request().method(), "GET")
    return route.fulfill({ json: { child: completedChild, can_control: false, next_before: null,
      messages: [{ sequence: 1, role: "assistant", content: "Child review is available.", truncated: false }] } })
  })
  await page.route("**/gateway/v1/sandbox/execution-sessions/interrupt", route => {
    assert.deepEqual(route.request().postDataJSON(), { execution_session_id: delegation })
    delegationStatus = "interrupted"
    return route.fulfill({ json: { execution_session_id: delegation, status: delegationStatus } })
  })
  await page.route("**/gateway/v1/conversations/activity?*", async route => {
    const params = new URL(route.request().url()).searchParams
    const child = params.get("group") === "children"
    const summary = params.get("group") === "active_commands"
    if (summary && delayedActivity) await delayedActivity
    const background = commandVisible && params.get("group") === "commands"
    const delegated = delegationVisible && (params.get("group") === "commands" || (params.get("group") === "active_commands" && delegationStatus === "running"))
    const commandRows = [
      ...(background ? [{ id: command, run_id: run, title: "Read preview service status", status: "exited", started_at: date, updated_at: "2026-11-24T06:10:02Z",
        result: params.get("focus") === command ? "Preview service is ready." : null, exit_code: 0 }] : []),
      ...(delegated ? [{ id: delegation, run_id: run, title: "subagent_codex", operation: "delegation_plugin", package: { id: "subagent-codex", version: "1.0.1", digest: "fixture" },
        status: delegationStatus, started_at: date, updated_at: date, result: delegationStatus === "interrupted" ? "Delegation cancelled." : null }] : []),
    ].filter(row => !params.get("focus") || row.id === params.get("focus"))
    return route.fulfill({ json: {
      items: child ? [completedChild] :
        commandRows,
      total: child ? 1 : commandRows.length, next: null, environment: null,
      ...(summary ? { running_activity: runningActivity } : {}),
    } })
  })
  if (await page.locator('[data-slot="resource-workbench"]').isVisible()) {
    await page.getByRole("button", { name: "Hide resource", exact: true }).click()
  }
  const sessionPanel = page.getByRole("button", { name: "Session panel", exact: true })
  const indicator = sessionPanel.locator(".session-panel-running-indicator")
  assert.equal(await sessionPanel.isDisabled(), true)
  const externalActivity = page.waitForResponse(response =>
    new URL(response.url()).searchParams.get("group") === "active_commands" && response.ok())
  await chatTab.click()
  assert.equal((await (await externalActivity).json()).total, 1)
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  assert.equal(await indicator.count(), 0, "external Codex does not light the session panel button")
  assert.equal(await sessionPanel.textContent(), "", "the header icon has no numeric badge")
  await sessionPanel.click()
  const dockedPanel = page.locator("[data-session-panel-docked]")
  const subagents = dockedPanel.locator("section").filter({ has: page.getByRole("heading", { name: /^Subagents/ }) })
  const backgroundTasks = dockedPanel.locator("section").filter({ has: page.getByRole("heading", { name: /^Background tasks/ }) })
  await subagents.getByText("Review source notes", { exact: true }).waitFor()
  await subagents.getByText("External tasks (1)", { exact: true }).waitFor()
  await subagents.getByText("subagent_codex", { exact: true }).waitFor()
  assert.equal(await backgroundTasks.getByText("subagent_codex", { exact: true }).count(), 0)
  const readingBounds = await page.locator("[data-chat-reading-message]").boundingBox()
  const dockedBounds = await page.locator("[data-session-panel-docked]").boundingBox()
  assert.ok(dockedBounds.x - (readingBounds.x + readingBounds.width) >= 38, "docked activity stays beside the reading width")
  const commandRow = backgroundTasks.getByRole("button", { name: /Read preview service status/ })
  assert.equal(await page.getByText("Preview service is ready.", { exact: true }).count(), 0)
  await commandRow.press("Enter")
  await page.getByText("Preview service is ready.", { exact: true }).waitFor()
  await page.getByText("Exit code 0", { exact: true }).waitFor()
  commandVisible = false
  await page.getByText("Preview service is ready.", { exact: true }).waitFor({ state: "hidden", timeout: 10_000 })
  await commandRow.waitFor({ state: "hidden" })
  await subagents.getByRole("button", { name: /subagent_codex/ }).click()
  await page.getByText("subagent-codex v1.0.1", { exact: true }).waitFor()
  await page.getByRole("button", { name: "Stop delegation", exact: true }).click()
  await page.getByText("Delegation cancelled.", { exact: true }).waitFor()
  assert.equal(await page.getByRole("button", { name: "Stop delegation", exact: true }).count(), 0)
  delegationVisible = false
  runningActivity = { count: 2, pending: false }
  await sessionPanel.click()
  await page.locator("[data-session-panel-docked]").waitFor({ state: "hidden" })
  await indicator.waitFor()
  assert.equal(await sessionPanel.textContent(), "")
  assert.equal(await sessionPanel.getAttribute("aria-description"), "Running tasks (2)")
  const [buttonBox, indicatorBox] = await Promise.all([sessionPanel.boundingBox(), indicator.boundingBox()])
  assert.equal(indicatorBox.width, 6)
  assert.equal(indicatorBox.height, 6)
  assert.ok(indicatorBox.x > buttonBox.x + buttonBox.width / 2 && indicatorBox.y < buttonBox.y + buttonBox.height / 2)
  await page.getByRole("tab", { name: "Trajectory", exact: true }).click()
  await indicator.waitFor({ state: "hidden" })
  runningActivity = { count: 0, pending: false }
  const refreshActivity = Promise.withResolvers()
  delayedActivity = refreshActivity.promise
  const refreshing = page.waitForRequest(request => new URL(request.url()).searchParams.get("group") === "active_commands")
  try {
    await chatTab.click()
    await refreshing
    assert.equal(await indicator.count(), 0, "the previous blue dot does not flash while activity refreshes")
  } finally {
    delayedActivity = undefined
    refreshActivity.resolve()
  }
  const readingWidth = page.locator("[data-chat-reading-message]")
  const inputCard = page.locator('[data-slot="chat-workbench"] [data-slot="input-group"]')
  const startGrip = page.locator('[data-chat-width-handle="start"]')
  const endGrip = page.locator('[data-chat-width-handle="end"]')
  const columnWidth = (await page.locator("[data-conversation-views]").boundingBox()).width
  const defaultWidth = Math.max(680, Math.min(columnWidth * 0.64, 880))
  const maximumWidth = columnWidth - 176
  assert.ok(maximumWidth > 880, "the desktop fixture can drag wider than the automatic maximum")
  const draftNode = await composer.elementHandle()
  const draftText = await composer.inputValue()
  async function dragReadingWidth(grip, distance) {
    await grip.waitFor()
    const box = await grip.boundingBox()
    const scroll = await page.locator("div.chat-scroll-body").boundingBox()
    const point = { x: box.x + box.width / 2, y: Math.max(box.y, scroll.y) + 12 }
    assert.ok(await grip.evaluate((element, { x, y }) => document.elementFromPoint(x, y) === element, point),
      "the handle sits in an uncovered reading gutter")
    await page.mouse.move(point.x, point.y)
    await page.mouse.down()
    await page.mouse.move(point.x + distance, point.y, { steps: 8 })
    await page.mouse.up()
  }
  async function assertReadingAxis(expectedWidth) {
    const [message, card] = await Promise.all([readingWidth.boundingBox(), inputCard.boundingBox()])
    assert.ok(Math.abs(card.width - message.width - 32) < 1, "the composer stays 32px wider")
    assert.ok(Math.abs(card.x + card.width / 2 - message.x - message.width / 2) < 1, "both surfaces share a center")
    if (expectedWidth !== undefined) {
      assert.ok(Math.abs(message.width - expectedWidth) < 1, `reading width ${message.width}px, expected ${expectedWidth}px`)
    }
  }
  await assertReadingAxis(defaultWidth)
  const widenPastLimit = Math.ceil((maximumWidth - defaultWidth) / 2) + 20
  await dragReadingWidth(endGrip, widenPastLimit)
  await assertReadingAxis(maximumWidth)
  assert.equal(await endGrip.getAttribute("aria-valuemax"), String(Math.round(maximumWidth)))
  assert.ok(await draftNode.evaluate((node, value) => node.isConnected && node.value === value, draftText))
  await sessionPanel.click()
  const floatingPanel = page.locator('[data-slot="popover-content"] [data-session-panel]')
  await floatingPanel.getByText("Review source notes", { exact: true }).waitFor()
  assert.equal(await page.locator("[data-session-panel-docked]").count(), 0, "widening the reading area can undock activity")
  await page.keyboard.press("Escape")
  await floatingPanel.waitFor({ state: "hidden" })
  await dragReadingWidth(startGrip, Math.ceil((maximumWidth - 640) / 2) + 20)
  await assertReadingAxis(640)
  await startGrip.dblclick()
  await assertReadingAxis(defaultWidth)
  await dragReadingWidth(endGrip, widenPastLimit)
  await page.setViewportSize({ width: 1060, height: 914 })
  await endGrip.waitFor({ state: "hidden" })
  await assertReadingAxis(640)
  await page.setViewportSize({ width: 300, height: 844 })
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" })
  await page.waitForFunction(() => document.body.hasAttribute("data-ds-dark-theme"))
  await endGrip.waitFor({ state: "hidden" })
  await assertReadingAxis()
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
  await sessionPanel.click()
  const panel = page.locator("[data-session-panel]")
  await panel.getByText("Review source notes", { exact: true }).waitFor()
  const panelBounds = await panel.locator("xpath=ancestor::*[@data-slot='popover-content']").boundingBox()
  assert.ok(panelBounds.x >= -1 && panelBounds.x + panelBounds.width <= 301, "session panel fits a narrow phone")
  await panel.locator("section").filter({ hasText: "Review source notes" }).getByRole("button", { name: "Open in sidebar", exact: true }).click()
  await page.locator('[data-slot="resource-workbench"]').getByText("Child review is available.").waitFor()
  assert.equal(page.url(), conversationUrl)
  const earlierAnswerTime = "2026-11-24T06:10:02Z"
  messages[5].created_at = earlierAnswerTime
  messages.push(
    { ...row(7, "user", "guided_input", "Please include a conclusion."), timeline_seq: 7, timeline_unit_id: "message:guided" },
    { ...row(8, "assistant", "output", "Review complete.", segment(4)), timeline_seq: 8, timeline_unit_id: "run:" + run + ":anchor:7" },
  )
  for (const message of messages) if (message.run_id) message.run_status = "completed"
  await page.setViewportSize({ width: 1512, height: 914 })
  await page.reload()
  const earlierAnswer = page.locator('[data-chat-entry-role="assistant"]').filter({ hasText: "The report contains 17 lines." })
  const lastAnswer = page.locator('[data-chat-entry-role="assistant"]').filter({ hasText: "Review complete." })
  await lastAnswer.locator("[data-answer-run-usage]").waitFor()
  const resourcePane = page.locator('[data-slot="resource-workbench"]')
  await resourcePane.getByText("Child review is available.", { exact: true }).waitFor()
  await assertReadingAxis()
  assert.ok((await readingWidth.boundingBox()).width < maximumWidth, "the open resource panel constrains the preferred width")
  await resourcePane.getByRole("button", { name: "Hide resource", exact: true }).click()
  await resourcePane.waitFor({ state: "hidden" })
  await assertReadingAxis(maximumWidth)
  await startGrip.press("Home")
  await page.getByRole("button", { name: "Resources", exact: true }).click()
  await resourcePane.getByText("Child review is available.", { exact: true }).waitFor()
  await lastAnswer.locator("[data-chat-turn-summary]").filter({ hasText: /Completed in 4/ }).waitFor()
  await earlierAnswer.locator("time").waitFor()
  assert.equal(await earlierAnswer.locator("time").getAttribute("datetime"), earlierAnswerTime)
  assert.equal(await earlierAnswer.locator("[data-chat-turn-summary]").filter({ hasText: /Completed in / }).count(), 0)
  assert.equal(await earlierAnswer.getByRole("button", { name: "Branch into a new conversation", exact: true }).count(), 0)
  await lastAnswer.getByRole("button", { name: "Branch into a new conversation", exact: true }).waitFor()
  assert.equal(await page.locator("[data-answer-run-usage]").count(), 1)
  statistics.cache = { read_tokens: 0, input_tokens: 25_000, partial: false }
  await page.reload()
  await stats.getByRole("button", { name: /Conversation usage.*Cache hit 0%/ }).waitFor()
  await usedContext.waitFor()
  statistics.context = { input_tokens: 2501, window_tokens: null }
  await page.reload()
  const unknownWindow = stats.getByRole("button", { name: /Context occupancy.*2\.5K tok/ })
  assert.ok(await unknownWindow.locator(".conversation-context-ring-track").getAttribute("stroke-dasharray"))
  await page.setViewportSize({ width: 1220, height: 914 })
  await resourcePane.waitFor()
  await page.waitForFunction(() => document.querySelector("[data-conversation-statistics]")?.clientWidth <= 430)
  await assertStatisticsRow()
  await unknownWindow.click()
  await contextDetails.getByText("2,501", { exact: true }).waitFor()
  await contextDetails.getByText("Unrecorded", { exact: true }).waitFor()
  await page.setViewportSize({ width: 1512, height: 914 })
  delete statistics.cache
  statistics.context = { input_tokens: 0, window_tokens: 240_000 }
  await page.reload()
  const emptyContext = stats.getByRole("button", { name: "Context occupancy 0%", exact: true })
  await emptyContext.waitFor()
  assert.equal(await emptyContext.locator(".conversation-context-ring-fill").count(), 0)
  await stats.getByRole("button", { name: "Conversation usage 25.4K tok · Cache hit —", exact: true }).click()
  await usageDetails.getByText("—", { exact: true }).waitFor()
  await usageDetails.getByText("No cache-read counts are recorded.", { exact: true }).waitFor()
  statistics.cache = { read_tokens: 0, input_tokens: 0, partial: true }
  statistics.context = { input_tokens: 2501, window_tokens: 2000 }
  await page.setViewportSize({ width: 300, height: 844 })
  await page.reload()
  await page.locator('[data-slot="resource-workbench"]').getByRole("button", { name: "Conversations", exact: true }).click()
  await stats.getByRole("button", { name: "Context occupancy >100%", exact: true }).waitFor()
  await assertStatisticsRow()
  await stats.getByRole("button", { name: "Conversation usage 25.4K tok · Cache hit —", exact: true }).click()
  await usageDetails.getByText("A hit rate requires a positive reported input count.", { exact: true }).waitFor()
  assert.equal(await usageDetails.getByText("0", { exact: true }).count(), 2)
  const trigger = "f0000000-0000-4000-8000-000000000077"
  const failingInput = { ...row(1, "user", "input", "Try the unavailable model"),
    id: trigger, timeline_unit_id: "message:" + trigger }
  messages.splice(0, messages.length, failingInput)
  statistics.recent_model_attempts = [1, 2].map(attempt => ({
    run_id: run, run_epoch: 2, run_status: "failed", trigger_message_id: trigger,
    epoch: 2, turn: 1, request_id: run + ":2:model:1", attempt, status: "failed",
    latency_ms: 600, metrics: null, output_tokens: null, error_code: "model_upstream_unavailable",
  }))
  statistics.recent_model_attempts.unshift({ ...statistics.recent_model_attempts[0], epoch: 1, request_id: run + ":1:model:1" })
  await page.setViewportSize({ width: 1512, height: 914 })
  await page.reload()
  const anchored = page.locator("[data-model-attempt-anchor]")
  await anchored.locator("summary").filter({ hasText: "Model request retried (1)" }).waitFor()
  assert.equal(await anchored.count(), 1, "only the accepted run epoch appears at the authenticated input anchor")
  assert.equal(await anchored.locator('[data-chat-turn-state="failed"]').count(), 0, "retry details do not repeat the legacy failure heading")
  const failureNotice = page.locator('[data-chat-turn-state="failed"]')
  assert.equal(await failureNotice.count(), 1)
  assert.equal(await page.locator('[data-model-attempt-anchor] + [data-chat-turn-state="failed"]').count(), 1,
    "without a response the retry group precedes the trigger failure")
  assert.match(await failureNotice.innerText(), /model service is temporarily unavailable/i)
  await failureNotice.getByText("This turn failed", { exact: true }).waitFor()
  await failureNotice.getByText("model_upstream_unavailable", { exact: true }).waitFor()
  assert.deepEqual(JSON.parse(await failureNotice.locator("code").first().textContent()), { attempt: 2, latency_ms: 600 })
  await anchored.locator("summary").click()
  await anchored.getByText("Attempt 2", { exact: true }).waitFor()
  assert.equal(await page.locator('[data-chat-entry-role="assistant"]').count(), 0)
  await trajectoryTab.click()
  await ledger.locator('tr[data-kind="message"]').click()
  const failedStep = ledger.locator("[data-model-attempts]")
  await failedStep.locator("summary").click()
  await failedStep.getByText("Attempt 2", { exact: true }).waitFor()
  assert.deepEqual(observedWrites, [])

  messages.push({ ...row(2, "assistant", "output", "Partial response before failure.", segment(1)), run_status: "failed" })
  statistics.recent_model_attempts = statistics.recent_model_attempts.slice(1).map(attempt => ({
    ...attempt, epoch: 1, run_epoch: 1, request_id: run + ":1:model:1",
  }))
  await page.reload()
  await chatTab.click()
  const failedAssistant = page.locator('[data-chat-entry-role="assistant"]').filter({ hasText: "Partial response before failure." })
  await failedAssistant.locator("[data-model-attempts] summary").filter({ hasText: "Model request retried (1)" }).waitFor()
  assert.equal(await failureNotice.count(), 1, "the run has only one failure explanation")
  await failedAssistant.locator('[data-chat-turn-state="failed"]').getByText(/model service is temporarily unavailable/i).waitFor()
  await failedAssistant.locator("[data-model-attempts] summary").click()
  await failedAssistant.getByText("Attempt 2", { exact: true }).waitFor()

  statistics.recent_model_attempts = statistics.recent_model_attempts.map(attempt => ({
    ...attempt, error_code: "model_request_timeout", latency_ms: 60000, output_tokens: 0, message: "private-provider-body",
  }))
  await page.reload()
  await chatTab.click()
  await failureNotice.getByText(/model service request timed out/i).waitFor()
  await failureNotice.getByText("model_request_timeout", { exact: true }).waitFor()
  assert.deepEqual(JSON.parse(await failureNotice.locator("code").first().textContent()),
    { attempt: 2, latency_ms: 60000, output_tokens: 0 })
  assert.ok(!(await failureNotice.innerText()).includes("private-provider-body"))
  await page.setViewportSize({ width: 360, height: 844 })
  assert.ok(await failureNotice.evaluate(el => el.scrollWidth <= el.clientWidth + 1), "inline JSON wraps on narrow screens")
  await page.setViewportSize({ width: 1512, height: 914 })

  statistics.recent_model_attempts = statistics.recent_model_attempts.map(attempt => ({ ...attempt, run_epoch: 2 }))
  await page.reload()
  await chatTab.click()
  await failedAssistant.getByText("Run failed. Check the trace for details.", { exact: true }).waitFor()
  assert.equal(await failedAssistant.locator('summary[data-chat-turn-state="failed"]').count(), 0,
    "a prior epoch's retries cannot take over the current failure status")

  statistics.recent_model_attempts = []
  await page.reload()
  await chatTab.click()
  await failedAssistant.getByText("Run failed. Check the trace for details.", { exact: true }).waitFor()
  assert.equal(await failedAssistant.locator("[data-model-attempts]").count(), 0, "a failure without attempts keeps its status")

  // The statistics tail has already moved past this step. Its scoped retry
  // history crosses an event-page boundary, delivered newest first.
  function retryEvent(seq, event, values) {
    return { run_id: run, seq, stream: "agentic", scope: "run", event, ts_ms: Date.now(),
      metadata: { conversation_id: id, source_run_id: run, execution_epoch: 1, run_status: "failed",
        trigger_message_id: trigger, agent_event_data: { turn: 1, model_request_id: run + ":1:model:1", model_attempt: 1, ...values } } }
  }
  const cause = { failure_category: "model_request_timeout", latency_ms: 60000 }
  retryHistory = [
    retryEvent(4, "model.attempt.settled", { ...cause, status: "failed", model_attempt: 2, output_tokens: 0 }),
    retryEvent(3, "model.attempt.settled", { ...cause, status: "failed" }),
    retryEvent(2, "model.retry.started", {}),
    retryEvent(1, "model.retry.scheduled", { ...cause, max_retries: 2, http_status: 504, delay_ms: 500 }),
  ]
  await page.reload()
  await chatTab.click()
  await failedAssistant.locator("[data-model-attempts] summary").click()
  await failedAssistant.getByText("Attempt 2", { exact: true }).waitFor()
  failRetryPage = false
  await page.getByRole("button", { name: "Reload model retry history" }).click()
  await failedAssistant.getByText(/HTTP 504.*Retry delay 500 ms/).waitFor()
  assert.equal(await failedAssistant.locator("[data-model-attempts] li").count(), 2)
  assert.equal(await page.locator("[data-retry-phase]").count(), 0)
  assert.equal(await failureNotice.count(), 1)
  retryHistory = []

  const commandCall = "inspect-command"
  const commandInput = { command: "pwd", description: "Check the report directory", cwd: "/reports", profile: "fixture-profile" }
  const commandResult = { command: "pwd", cwd: "/reports", status: "exited", exit_code: 0,
    stdout: "/reports\n", session_id: "fixture-terminal-handle", cursor_generation: 17 }
  const childCall = commandCall
  const childMetadata = { ...segment(2), scope: "sub", subagent_id: "child-fixture", subagent_name: "Fixture helper" }
  const childInput = { command: "pwd", description: "Check the reference directory", cwd: "/references", profile: "child-fixture-profile" }
  const childResult = { ...commandResult, cwd: "/references", stdout: "/references\n", session_id: "child-terminal-handle" }
  messages.splice(0, messages.length,
    row(1, "user", "input", "Where is the report?"),
    row(2, "assistant", "tool_call", "", { ...segment(1),
      tool_calls: [{ id: commandCall, name: "exec_command", input: commandInput }] }),
    row(3, "tool", "tool_result", JSON.stringify(commandResult), { ...segment(1),
      tool_call_id: commandCall, tool_name: "exec_command", settlement_status: "succeeded" }),
    row(4, "assistant", "tool_call", "", { ...childMetadata,
      tool_calls: [{ id: childCall, name: "exec_command", input: childInput }] }),
    row(5, "tool", "tool_result", JSON.stringify(childResult), { ...childMetadata,
      tool_call_id: childCall, tool_name: "exec_command", settlement_status: "succeeded" }),
    row(6, "assistant", "output", "The report directory is ready.", segment(3)),
  )
  statistics.recent_model_attempts = []
  await page.reload()
  await chatTab.click()
  const commandEntry = page.locator('[data-chat-entry-role="assistant"]').filter({ hasText: "The report directory is ready." })
  const commandProcess = commandEntry.locator("[data-chat-process-toggle]").first()
  await commandProcess.waitFor()
  if (await commandProcess.getAttribute("aria-expanded") === "false") await commandProcess.click()
  for (const group of await commandEntry.locator("[data-process-group] [data-chat-process-toggle]").all()) {
    if (await group.getAttribute("aria-expanded") === "false") await group.click()
  }
  const commandCallRow = commandEntry.locator(`[data-tool-call-id$=":tool:${commandCall}"]`)
  await commandCallRow.getByText(commandInput.description, { exact: true }).waitFor()
  await commandCallRow.click()
  const commandDetail = commandCallRow.locator("..")
  await commandDetail.locator("[data-terminal-command]").waitFor()
  assert.doesNotMatch(await commandDetail.innerText(), /fixture-profile|fixture-terminal-handle|cursor_generation/)
  const inspectCommand = commandDetail.getByRole("button", { name: "Inspect", exact: true })
  await page.mouse.move(1, 1)
  assert.equal(await inspectCommand.evaluate(element => getComputedStyle(element).opacity), "1")
  await inspectCommand.click()
  await ledger.locator('tr[data-kind="tool"][data-selected="true"]').filter({ hasText: "exec_command" }).waitFor()
  await ledger.getByRole("tab", { name: "Payload", exact: true }).click()
  await ledger.getByRole("tabpanel").getByText("fixture-profile", { exact: false }).waitFor()
  await ledger.getByRole("tab", { name: "Result", exact: true }).click()
  const terminalResult = ledger.getByRole("tabpanel")
  await terminalResult.getByText("fixture-terminal-handle", { exact: false }).waitFor()
  assert.match(await terminalResult.innerText(), /"?cursor_generation"?\s*:\s*17/)
  await chatTab.click()
  if (await commandProcess.getAttribute("aria-expanded") === "false") await commandProcess.click()
  for (const group of await commandEntry.locator("[data-process-group] [data-chat-process-toggle]").all()) {
    if (await group.getAttribute("aria-expanded") === "false") await group.click()
  }
  const childToggle = commandEntry.getByRole("button", { name: /Fixture helper/ })
  await childToggle.click()
  const childCallRow = childToggle.locator("..").locator(`[data-tool-call-id$=":tool:${childCall}"]`)
  await childCallRow.click()
  const childDetail = childCallRow.locator("..")
  await childDetail.locator("[data-terminal-command]").getByText("/references", { exact: true }).first().waitFor()
  assert.doesNotMatch(await childDetail.innerText(), /child-fixture-profile|child-terminal-handle/)
  await childDetail.getByRole("button", { name: "Inspect", exact: true }).click()
  await ledger.locator('tr[data-kind="tool"][data-selected="true"]').filter({ hasText: "exec_command" }).waitFor()
  await ledger.getByRole("tab", { name: "Payload", exact: true }).click()
  await ledger.getByRole("tabpanel").getByText("child-fixture-profile", { exact: false }).waitFor()
  await ledger.getByRole("tab", { name: "Result", exact: true }).click()
  await ledger.getByRole("tabpanel").getByText("child-terminal-handle", { exact: false }).waitFor()
  assert.deepEqual(observedWrites, [])

  messages.splice(0, messages.length,
    row(1, "user", "input", "First question"),
    row(2, "assistant", "output", "First completed reply", segment(1)),
    { ...row(3, "user", "input", "Later question"), timeline_seq: 3, timeline_unit_id: "message:later" },
    { ...row(4, "assistant", "output", "Later completed reply"),
      run_id: historicalRun, timeline_seq: 4, timeline_unit_id: "run:" + historicalRun + ":anchor:4" },
  )
  statistics.recent_model_attempts = []
  conversation.last_message_at = date
  const forks = new Map()
  const legacyFork = { ...conversation, id: "a0000000-0000-4000-8000-000000000009", title: "Fork of entire conversation" }
  let forkRequests = 0
  let allowDelayedFork
  const delayedFork = new Promise(resolve => { allowDelayedFork = resolve })
  let allowGlobalFork
  const globalFork = new Promise(resolve => { allowGlobalFork = resolve })
  await page.route("**/gateway/v1/conversations/list*", route =>
    route.fulfill({ json: { conversations: [...forks.values(), conversation, other] } }))
  await page.route("**/gateway/v1/conversations/get?*", route => {
    const fork = forks.get(new URL(route.request().url()).searchParams.get("conversation_id"))
    return fork ? route.fulfill({ json: fork }) : route.fallback()
  })
  await page.route(url => ["/workbench/v1/session/history", "/gateway/v1/conversations/messages"].includes(url.pathname), route => {
    const fork = forks.get(new URL(route.request().url()).searchParams.get("conversation_id"))
    if (!fork) return route.fallback()
    const prefix = (fork.id === legacyFork.id ? messages : messages.slice(0, 2)).map(message => {
      const id = fork.id + ":" + message.canonical_seq
      return { ...message, id, conversation_id: fork.id, run_id: null, timeline_unit_id: "message:" + id, metadata_json: {} }
    })
    return route.fulfill({ json: { messages: prefix, page: { has_more: false } } })
  })
  await page.route("**/gateway/v1/conversations/*/fork/*", async route => {
    assert.equal(route.request().method(), "POST")
    assert.equal(new URL(route.request().url()).pathname, `/gateway/v1/conversations/${id}/fork/2`)
    const request = ++forkRequests
    if (request === 1) return route.fulfill({ status: 409, json: { error: "Reply is unavailable." } })
    if (request === 3) await delayedFork
    if (request === 4) await globalFork
    const fork = {
      id: "a0000000-0000-4000-8000-00000000000" + (request + 4),
      title: "Fork of first reply " + request,
      updated_at: date, last_message_at: date,
    }
    forks.set(fork.id, fork)
    await route.fulfill({ json: fork })
  })
  await page.goto(conversationUrl)
  const firstReply = page.locator('[data-chat-entry-role="assistant"]').filter({ hasText: "First completed reply" })
  const forkButton = firstReply.getByRole("button", { name: "Branch into a new conversation", exact: true })
  await forkButton.click()
  await page.waitForFunction(() => window.__shellNotifications.some(notice => notice.title === "Could not branch the conversation"))
  assert.equal(page.url(), conversationUrl)
  const branchSuccess = "Conversation branch created"
  assert.equal(await page.getByText(branchSuccess, { exact: true }).count(), 0)
  await forkButton.click()
  const childId = "a0000000-0000-4000-8000-000000000006"
  await page.waitForURL(origin + "/chat/" + childId)
  await page.getByText(branchSuccess, { exact: true }).waitFor()
  await firstReply.waitFor()
  await page.getByText("Later completed reply", { exact: true }).waitFor({ state: "hidden" })

  await page.route("**/gateway/v1/conversations/archive", route => {
    assert.equal(route.request().postDataJSON().conversation_id, childId)
    const fork = { ...forks.get(childId), status: "archived" }
    forks.set(childId, fork)
    return route.fulfill({ json: fork })
  })
  const childRow = sidebar.getByText(forks.get(childId).title, { exact: true })
  await childRow.click({ button: "right" })
  await page.getByRole("menuitem", { name: "Archive session", exact: true }).click()
  await page.waitForURL(origin + "/chat/new")
  await composer.waitFor()
  assert.equal(await composer.inputValue(), "")
  await firstReply.waitFor({ state: "hidden" })
  await childRow.waitFor({ state: "hidden" })
  assert.equal(await page.evaluate(() => localStorage.getItem("ineffable.chat.conversation_id")), null)

  await sidebar.getByText(conversation.title, { exact: true }).click()
  await page.waitForURL(conversationUrl)
  const delayedRequest = page.waitForRequest(request => request.method() === "POST" && request.url().endsWith("/fork/2"))
  await forkButton.click()
  await delayedRequest
  assert.equal(await forkButton.isDisabled(), true)
  await otherRow.click()
  const otherUrl = origin + "/chat/" + other.id
  await page.waitForURL(otherUrl)
  allowDelayedFork()
  await sidebar.getByText("Fork of first reply 3", { exact: true }).waitFor()
  assert.equal(page.url(), otherUrl, "the completed fork can enter the list without taking over a later selection")

  await sidebar.getByText(conversation.title, { exact: true }).click()
  await page.waitForURL(conversationUrl)
  const globalRequest = page.waitForRequest(request => request.method() === "POST" && request.url().endsWith("/fork/2"))
  await forkButton.click()
  await globalRequest
  await page.getByRole("button", { name: "Automation", exact: true }).click()
  const globalUrl = origin + "/automation"
  await page.waitForURL(globalUrl)
  allowGlobalFork()
  await sidebar.getByText("Fork of first reply 4", { exact: true }).waitFor()
  assert.equal(page.url(), globalUrl, "the reply branch does not take over a global page")
  assert.equal(forkRequests, 4)

  let oldForkCalls = 0
  await page.route("**/gateway/v1/conversations/" + id + "/fork", route => {
    assert.equal(route.request().method(), "POST")
    oldForkCalls++
    forks.set(legacyFork.id, legacyFork)
    return route.fulfill({ json: legacyFork })
  })
  await sidebar.getByText(conversation.title, { exact: true }).click({ button: "right" })
  await page.getByRole("menuitem", { name: "Fork session", exact: true }).click()
  await page.waitForURL(origin + "/chat/" + legacyFork.id)
  await page.getByText("Later completed reply", { exact: true }).waitFor()
  await page.waitForFunction(({ title, description }) => window.__shellNotifications.some(notice =>
    notice.tone === "success" && notice.title === title && notice.description === description),
  { title: branchSuccess, description: legacyFork.title })
  assert.equal(oldForkCalls, 1, "the existing sidebar fork uses the original endpoint")

  messages.splice(1, 1, row(2, "assistant", "output", "", { ...segment(1), images: [nextImage] }))
  await page.goto(conversationUrl)
  const imageReply = page.locator(`[data-chat-row-key="run:${run}:anchor:1"]`)
  await imageReply.getByRole("button", { name: "Branch into a new conversation", exact: true }).waitFor()
  await imageReply.locator("time").waitFor()
  assert.equal(await imageReply.locator("time").getAttribute("datetime"), date)
  assert.equal(await imageReply.getByRole("button", { name: "Copy", exact: true }).count(), 0)

  // Keep the desktop interaction sequence in one document. Chromium only
  // restores desktop pointer capabilities on navigation after touch emulation.
  messages.splice(0, messages.length, ...toolScenarioMessages)
  async function openInspectorWithIdlePointer() {
    await page.reload()
    await chatTab.click()
    const comparison = await findComparisonTool()
    await comparison.call.click()
    await page.mouse.move(1, 1)
    const button = await comparison.inspect.elementHandle()
    await page.waitForFunction(node => matchMedia("(hover: hover)").matches && getComputedStyle(node).opacity === "0", button)
    return button
  }
  const touchInspect = await openInspectorWithIdlePointer()
  const touch = await page.context().newCDPSession(page)
  await touch.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 1 })
  await page.waitForFunction(node => matchMedia("(hover: none)").matches && getComputedStyle(node).opacity === "1", touchInspect)
  await touch.send("Emulation.setTouchEmulationEnabled", { enabled: false })
  await touch.detach()
  await openInspectorWithIdlePointer()

  assert.deepEqual(fixture.errors, [])
  console.log("DSH trajectory, reading layout, exact versions, statistics, and reply branching passed.")
} finally {
  await browser.close()
  if (development) await server.close()
  else await server.httpServer.close()
  if (cacheDir) rmSync(cacheDir, { recursive: true, force: true })
}
