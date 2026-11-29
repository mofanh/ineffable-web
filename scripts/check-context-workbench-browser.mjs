import assert from "node:assert/strict"
import { existsSync, mkdtempSync, rmSync } from "node:fs"
import { chromium } from "playwright-core"
import { createServer } from "vite"
import { installShellFixture } from "./shell-performance-fixture.mjs"

const executablePath = [
  process.env.CHROME_PATH,
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/chromium",
].find(path => path && existsSync(path))
assert.ok(executablePath)
const conversation = "a0000000-0000-4000-8000-000000000101"
const other = "a0000000-0000-4000-8000-000000000102"
const run = "a0000000-0000-4000-8000-000000000103"
const injection = "a0000000-0000-4000-8000-000000000104"
const compaction = "a0000000-0000-4000-8000-000000000105"
const manual = "a0000000-0000-4000-8000-000000000106"
const earlier = "a0000000-0000-4000-8000-000000000107"
const date = "2026-11-30T08:00:00Z"
const streams = new Set()
const eventLog = []
let seq = 10
let completed = false
const records = []
const cacheDir = mkdtempSync("node_modules/.vite-context-qa-")
const server = await createServer({
  cacheDir,
  plugins: [{
    name: "context-workbench-fixture",
    configureServer(vite) {
      vite.middlewares.use((req, res, next) => {
        const url = new URL(req.url, "http://localhost")
        if (url.pathname !== "/gateway/v1/conversations/subscribe") return next()
        res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache" })
        res.write(": connected\n\n")
        if (url.searchParams.get("conversation_id") === conversation) streams.add(res)
        res.on("close", () => streams.delete(res))
      })
    },
  }],
  server: { host: "127.0.0.1", port: 0, hmr: false, ws: false, watch: null },
})
function emit(event, metadata = {}) {
  const envelope = { type: "event", event: {
    run_id: run, seq: ++seq, ts_ms: Date.parse(date), stream: "agentic", scope: "run", event,
    metadata: { conversation_id: conversation, conversation_run_id: run, execution_epoch: 1, ...metadata },
  } }
  eventLog.push(envelope)
  for (const response of streams) response.write("data: " + JSON.stringify(envelope) + "\n\n")
  return seq
}
function publish(id, kind, data, summaryAvailable = false) {
  records.push({
    id, kind, data, anchor_message_seq: 1, conversation_id: conversation, run_id: run, execution_epoch: 1,
    summary_available: summaryAvailable,
    seq: emit(kind === "injection" ? "agent.context.prepared" : "agent.compaction.applied", {
      event_id: id, anchor_message_seq: 1, agent_event_data: data, summary_available: summaryAvailable,
    }),
  })
}

let browser
try {
  await server.listen()
  const origin = "http://127.0.0.1:" + server.httpServer.address().port
  browser = await chromium.launch({ executablePath, headless: true })
  const page = await browser.newPage({ viewport: { width: 1500, height: 900 } })
  const fixture = await installShellFixture(page, false)
  const selected = { id: conversation, title: "Context workbench", last_message_at: date, updated_at: date }
  const independent = { id: other, title: "Other conversation", last_message_at: date, updated_at: date }
  const currentRun = () => ({
    id: run, execution_epoch: 1, version: completed ? 2 : 1, status: completed ? "completed" : "streaming",
    is_streaming: !completed, is_live: !completed,
  })
  const requestedCompactions = []
  let manualRecord
  let summaries = 0
  let includeEarlier = false
  let earlierReads = 0
  await page.route("**/gateway/v1/conversations/list*", route => route.fulfill({
    json: { conversations: [{ ...selected, current_run_id: run, current_run: currentRun() }, independent] },
  }))
  await page.route("**/gateway/v1/conversations/get?*", route => route.fulfill({
    json: route.request().url().includes(other) ? independent : { ...selected, current_run_id: run, current_run: currentRun() },
  }))
  await page.route(url => url.pathname.endsWith("/conversations/messages"), route => {
    const id = new URL(route.request().url()).searchParams.get("conversation_id")
    const message = {
      id: "fixture-input", conversation_id: id, role: "user", message_type: "input",
      content: id === conversation ? "Check context provenance" : "Independent context",
      created_at: date, updated_at: date, message_seq: 1, canonical_seq: 1,
      timeline_seq: 1, timeline_unit_id: "message:fixture-input", metadata_json: {},
    }
    const answer = { ...message, id: "fixture-output", role: "assistant", message_type: "output",
      content: "Task complete", run_id: run, run_status: "completed", message_seq: 2, canonical_seq: 2,
      timeline_seq: 2, timeline_unit_id: "run:" + run + ":anchor:1",
    }
    return route.fulfill({ json: {
      messages: id === conversation && completed ? [message, answer] : [message],
      context_records: id === conversation ? records : [],
      context_record_cursor: id === conversation && includeEarlier
        ? { from_anchor: 0, until_anchor: null, through_seq: seq, before_anchor: 1, before_seq: records[0].seq }
        : undefined,
      next_seq: id === conversation ? seq : 0, page: { has_older: false },
    } })
  })
  await page.route("**/gateway/v1/conversations/context-records?*", route => {
    const params = new URL(route.request().url()).searchParams
    assert.equal(params.get("conversation_id"), conversation)
    assert.equal(params.get("before_seq"), String(records[0].seq))
    assert.equal(route.request().headers().authorization, "Bearer fixture-token")
    earlierReads++
    return route.fulfill({ json: {
      records: [
        { id: earlier, kind: "compaction", data: { tokens_before: 7000, tokens_after: 3000 },
          seq: 5, anchor_message_seq: 1, conversation_id: conversation, run_id: run, summary_available: false },
      ],
      next: null,
    } })
  })
  await page.route("**/gateway/v1/conversations/events?*", route => {
    const query = new URL(route.request().url()).searchParams
    const events = query.get("conversation_id") === conversation
      ? eventLog.filter(envelope => envelope.event.seq > Number(query.get("after_seq") ?? 0)) : []
    return route.fulfill({ json: { events, next_seq: events.at(-1)?.event.seq ?? Number(query.get("after_seq") ?? 0) } })
  })
  await page.route("**/gateway/v1/conversations/*/pending-inputs*", route => route.fulfill({ json: { pending_inputs: [] } }))
  await page.route("**/gateway/v1/conversations/run-observations/access?*", route => route.fulfill({ json: { allowed: false } }))
  await page.route("**/gateway/v1/conversations/compaction-summary?*", route => {
    const params = new URL(route.request().url()).searchParams
    assert.equal(params.get("conversation_id"), conversation)
    assert.equal(params.get("record_id"), compaction)
    assert.equal(route.request().headers().authorization, "Bearer fixture-token")
    summaries++
    return route.fulfill({ json: { summary: "## Preserved decision\n\nUse the exact dated report.", truncated: true } })
  })
  await page.route("**/gateway/v1/conversations/run-nodes?*", route => {
    const params = new URL(route.request().url()).searchParams
    assert.equal(params.get("conversation_id"), conversation)
    assert.equal(params.get("run_id"), run)
    return route.fulfill({ json: { nodes: [
      { seq: 8, execution_epoch: 1, id: "auto_compact_execute", turn: 1, stage: "before_model", duration_ms: 4, outcome: "succeeded" },
    ], next_seq: null } })
  })
  await page.route("**/gateway/v1/conversations/compact", route => {
    assert.equal(route.request().method(), "POST")
    assert.equal(route.request().headers().authorization, "Bearer fixture-token")
    const body = route.request().postDataJSON()
    assert.equal(body.conversation_id, conversation)
    assert.match(body.request_id, /^[0-9a-f-]{36}$/)
    assert.deepEqual(Object.keys(body).sort(), ["conversation_id", "request_id"])
    requestedCompactions.push(body)
    if (manualRecord) {
      assert.equal(body.request_id, requestedCompactions[0].request_id)
      return route.fulfill({ json: manualRecord })
    }
    manualRecord = {
      id: manual, conversation_id: conversation, run_id: null, seq: ++seq, anchor_message_seq: 2,
      kind: "compaction", data: { manual: true, changed: true, tokens_before: 5000, tokens_after: 1000 },
      summary_available: false,
    }
    records.push(manualRecord)
    // The result commits, but the first response is lost before the client can observe it.
    return route.abort("failed")
  })
  // Real EventSource-compatible HTTP transport, with an independently served history snapshot.
  await page.route("**/gateway/v1/conversations/subscribe?*", route => route.continue())
  await page.goto(origin + "/chat/" + conversation)
  await page.getByText("Check context provenance", { exact: true }).waitFor()
  const composer = page.locator('[data-slot="chat-workbench"] textarea').first()
  const compactOption = page.getByRole("option", { name: /\/compact Compact conversation history/ })
  await composer.fill("/compact")
  assert.equal(await compactOption.getAttribute("aria-disabled"), "true", "manual compaction is unavailable for an active run")
  await composer.press("Enter")
  assert.equal(requestedCompactions.length, 0)
  await composer.fill("")
  const started = Date.now()
  while (streams.size === 0) {
    assert.ok(Date.now() - started < 10_000, "the browser subscribed to this conversation")
    await new Promise(resolve => setTimeout(resolve, 40))
  }
  const injected = page.locator('[data-context-record="' + injection + '"]')
  const compacted = page.locator('[data-context-record="' + compaction + '"]')
  publish(injection, "injection", { turn: 1, sources: [{ kind: "system_policy" }, { kind: "tool_catalog" }], source_count: 2 })
  await injected.getByText("Context injected", { exact: true }).waitFor()
  await injected.locator("summary").click()
  await injected.getByText("System instructions", { exact: true }).waitFor()
  await injected.getByText("Tool catalog", { exact: true }).waitFor()
  publish(compaction, "compaction", { turn: 1, tokens_before: 24500, tokens_after: 13000 }, true)
  const summaryLink = compacted.getByRole("button", { name: /Context compacted.*Open summary/ })
  await summaryLink.click()
  const summary = page.locator('[data-slot="resource-dock"] [data-compaction-preview="' + compaction + '"]')
  await summary.getByRole("heading", { name: "Preserved decision" }).waitFor()
  await summary.getByText("This preview shows the beginning of a longer summary.").waitFor()
  assert.equal(summaries, 1)
  assert.equal(new URL(page.url()).pathname, "/chat/" + conversation)

  completed = true
  emit("run.completed", { run_version: 2, run_state: "completed" })
  await page.getByText("Task complete", { exact: true }).waitFor()
  assert.equal(await injected.count(), 1, "canonical handoff does not duplicate the live injection")
  assert.equal(await compacted.count(), 1, "canonical handoff does not duplicate the live compaction")
  await page.reload()
  await injected.waitFor()
  assert.equal(await compacted.count(), 1)
  await page.getByRole("tab", { name: "Trajectory", exact: true }).click()
  const trajectory = page.locator('[data-slot="conversation-trajectory"]')
  await trajectory.getByText("Context compacted", { exact: true }).first().click()
  await trajectory.getByRole("button", { name: "Node execution" }).click()
  await trajectory.getByText("auto_compact_execute", { exact: true }).waitFor()
  await trajectory.getByText("4 ms", { exact: true }).waitFor()

  await page.getByRole("tab", { name: "Chat", exact: true }).click()
  await page.evaluate(() => Object.defineProperty(window.crypto, "randomUUID", { value: undefined, configurable: true }))
  await composer.fill("/compact")
  assert.equal(await compactOption.getAttribute("aria-disabled"), "false")
  await composer.press("Enter")
  assert.equal(await composer.inputValue(), "/compact", "unsupported browsers preserve the command")
  assert.equal(requestedCompactions.length, 0)
  await page.waitForFunction(() => window.__shellNotifications.some(item => item.description?.includes("This browser lacks a feature")))
  await page.evaluate(() => { delete window.crypto.randomUUID })
  await composer.press("Enter")
  await page.waitForFunction(() => window.__shellNotifications.filter(item => item.title === "Could not compact context").length === 2)
  await composer.fill("/compact")
  await composer.press("Enter")
  const manualRow = page.locator('[data-context-record="' + manual + '"]')
  await manualRow.getByText("Context compacted manually", { exact: true }).waitFor()
  assert.equal(requestedCompactions.length, 2)
  assert.equal(await page.getByText("/compact", { exact: true }).count(), 0, "the command never becomes a user message")
  includeEarlier = true
  await page.reload()
  await manualRow.waitFor()
  assert.equal(await manualRow.count(), 1)
  const loadOlder = page.getByRole("button", { name: "Show earlier context records" })
  await loadOlder.click()
  const earlierRow = page.locator('[data-context-record="' + earlier + '"]')
  await earlierRow.waitFor()
  assert.equal(earlierReads, 1)
  assert.equal(await loadOlder.count(), 0)
  assert.equal(await injected.count(), 1)

  await page.getByRole("treeitem").filter({ hasText: independent.title }).click()
  await page.getByText("Independent context", { exact: true }).waitFor()
  assert.equal(await summary.isVisible(), false, "the preview belongs to its source conversation")
  assert.equal(await compacted.isVisible(), false)
  assert.equal(await earlierRow.isVisible(), false)
  assert.deepEqual(fixture.errors, [])
  console.log("live context, paged recovery, private preview, node trajectory, and manual compaction retry passed")
} finally {
  for (const response of streams) response.end()
  await browser?.close()
  await server.close()
  rmSync(cacheDir, { recursive: true, force: true })
}
