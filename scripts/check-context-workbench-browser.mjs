import assert from "node:assert/strict"
import { checkStoppedHistory } from "./stopped-history-browser.mjs"
import { existsSync, mkdtempSync, rmSync } from "node:fs"
import { chromium } from "playwright-core"
import { createServer } from "vite"
import { installShellFixture, workspace } from "./shell-performance-fixture.mjs"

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
const ruleObject = "a0000000-0000-4000-8000-000000000108"
const ruleVersion = "a0000000-0000-4000-8000-000000000109"
const newVersion = "a0000000-0000-4000-8000-000000000110"
const legacyInjection = "a0000000-0000-4000-8000-000000000111"
const unretainedInjection = "a0000000-0000-4000-8000-000000000112"
const requestId = `${run}:main:model:1`
const systemItem = "stable_prefix:sha256:system"
const toolItem = "dynamic_tail:sha256:tools"
const ruleItem = "dynamic_tail:sha256:rule"
const ruleName = "工作区约定.md"
const sandboxRuleItem = "dynamic_tail:sha256:sandbox-project-rule"
const sandboxRulePath = "/home/fixture/project/crates/agentic/AGENTS.md"
const sandboxRuleVersion = "d1".repeat(32)
const sandboxRuleBody = "Sandbox project rule snapshot"
const runtimeItem = "prompt_history:2"
const runtimeOffset = 6
const workdirText = "Current working directory: /示例/项目📁"
const sandboxText = "Writes are available within the workspace."
const removedSection = "sandbox:previous"
let runtimeBody = "Runtime context update"
const runtimeSections = []
for (const [id, content] of [["working-directory:current", workdirText], ["sandbox:policy", sandboxText]]) {
  runtimeBody += `\n\n[${id}]\n`
  const start = Buffer.byteLength(runtimeBody)
  runtimeBody += content
  runtimeSections.push({ id, start, end: Buffer.byteLength(runtimeBody) })
}
const clippedSectionStart = Buffer.byteLength(runtimeBody) + 1
runtimeSections.push({ id: "approval:policy", start: clippedSectionStart, end: clippedSectionStart + 20 })
const actualBody = "<rule>Use the frozen context for this request.</rule>"
const adjacentBody = "Adjacent observation item"
const date = "2026-11-30T08:00:00Z"
const responseToInput = { response_to_message_seq: 1, response_to_message_id: "fixture-input",
  transcript_segment: { id: `${run}:1:1`, turn: 1, execution_epoch: 1 } }
const afterCompaction = { ...responseToInput, transcript_segment: { id: `${run}:1:2`, turn: 2, execution_epoch: 1 } }
const progressText = "Checked the project structure."
const reasoning = "Inspect the workspace using its configured tools."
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
function emit(event, metadata = {}, content) {
  const envelope = { type: "event", event: {
    run_id: run, seq: ++seq, ts_ms: Date.parse(date), stream: content ? "chat" : "agentic", scope: content ? "main" : "run", event,
    content, role: content ? "assistant" : undefined,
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
  let versionReads = 0
  let includeEarlier = false
  let earlierReads = 0
  const bodyReads = []
  let bodyMode = "ready"
  let observationAllowed = true
  let denyManifest = false
  let manifestGate
  let bodyHold
  function holdBody() {
    let release
    let started
    const gate = new Promise(resolve => { release = resolve })
    const received = new Promise(resolve => { started = resolve })
    bodyMode = "held"
    bodyHold = { gate, started }
    return { received, release }
  }
  const rule = { id: ruleObject, workspace_id: workspace, kind: "file", name: "default.md", path: "system/rules/default.md",
    mime_type: "text/markdown", current_version_id: newVersion }
  const latestRule = { id: newVersion, object_id: ruleObject, version_no: 2, size_bytes: 13, mime_type: rule.mime_type }
  const usedRule = { ...latestRule, id: ruleVersion, version_no: 1, size_bytes: Buffer.byteLength("# Rule used for this turn") }
  await page.route(url => url.pathname === `/gateway/v1/workspace-objects/${ruleObject}`, route => {
    const version = new URL(route.request().url()).searchParams.get("version_id") === ruleVersion ? usedRule : latestRule
    return route.fulfill({ json: { object: rule, version } })
  })
  await page.route(`**/gateway/v1/workspace-object-versions/${ruleVersion}/content`, route => {
    assert.equal(route.request().headers()["x-tenant-id"], workspace)
    assert.equal(route.request().headers().authorization, "Bearer fixture-token")
    versionReads++
    return route.fulfill({ json: { object: rule, version: usedRule, content: "# Rule used for this turn" } })
  })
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
    const progress = { ...message, id: "fixture-progress", role: "assistant", message_type: "output",
      content: progressText, run_id: run, run_status: "completed", run_duration_ms: 11000, message_seq: 2, canonical_seq: 2,
      timeline_seq: 2, timeline_unit_id: `run:${run}:anchor:2`,
      metadata_json: { ...responseToInput, assistant_phase: "commentary", reasoning_content: reasoning },
    }
    const answer = { ...progress, id: "fixture-output", content: "Task complete", message_seq: 3, canonical_seq: 3,
      metadata_json: { ...afterCompaction, assistant_phase: "final_answer" } }
    return route.fulfill({ json: {
      messages: id === conversation && completed ? [message, progress, answer] : [message],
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
        { id: legacyInjection, kind: "injection", data: { sources: [{ kind: "runtime_instruction" }] },
          seq: 6, anchor_message_seq: 1, conversation_id: conversation, run_id: null, summary_available: false },
        { id: unretainedInjection, kind: "injection", data: { model_request_id: "earlier-run:main:model:1",
          sources: [{ kind: "runtime_context_update", observation_item_id: null, observation_item_offset: null }] },
          seq: 7, anchor_message_seq: 1, conversation_id: conversation, run_id: "a0000000-0000-4000-8000-000000000113", execution_epoch: 1, summary_available: false },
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
  await page.route("**/gateway/v1/conversations/run-observations/access?*", route => observationAllowed
    ? route.fulfill({ json: { conversation_id: new URL(route.request().url()).searchParams.get("conversation_id"), allowed: true } })
    : route.fulfill({ status: 403, json: { error: "observation_forbidden" } }))
  await page.route("**/gateway/v1/conversations/run-observations?*", async route => {
    const query = Object.fromEntries(new URL(route.request().url()).searchParams)
    assert.equal(route.request().headers().authorization, "Bearer fixture-token")
    assert.equal(query.conversation_id, conversation)
    assert.equal(query.run_id, run)
    if (!query.section) {
      if (manifestGate) {
        const gate = manifestGate
        manifestGate = null
        await gate
        return route.fulfill({ status: 403, json: { error: "observation_forbidden" } })
      }
      if (denyManifest) return route.fulfill({ status: 403, json: { error: "observation_forbidden" } })
      if (bodyMode === "catalog" && !query.cursor) return route.fulfill({ json: {
        conversation_id: conversation, run_id: run, next_cursor: "matching-request",
        records: [{ seq: 1, execution_epoch: 0, request_id: requestId, stage: "prepared", attempt: 0,
          data: { tool_exposure: [{ name: "wrong-epoch", bytes: 100, source: "core" }] } }],
      } })
      if (bodyMode === "catalog") assert.equal(query.cursor, "matching-request")
      return route.fulfill({ json: {
        run_id: run, conversation_id: conversation, execution_epoch: 1, status: "completed", coverage: "partial",
        records: [[0, requestId, "wrong-epoch"], [1, "other-request", "wrong-request"], [1, requestId, "tools"]]
          .map(([epoch, id, name], index) => ({ seq: index + 1, execution_epoch: epoch, request_id: id, stage: "prepared", attempt: 0,
            data: { total_tools: 1, tool_exposure: [{ name, bytes: 512, source: "core", content_hash: "hash" }] } })),
      } })
    }
    assert.equal(query.request_id, requestId)
    assert.equal(query.execution_epoch, "1")
    assert.equal(query.section, "input")
    assert.equal(query.attempt, "0")
    const offset = Number(query.item_offset)
    bodyReads.push(offset)
    const mode = bodyMode
    if (mode === "denied") return route.fulfill({ status: 403, json: { error: "observation_forbidden" } })
    if (mode === "held") {
      const { gate, started } = bodyHold
      started(route.request())
      await gate
    }
    const items = [
      { id: systemItem, kind: "SystemPolicy", body: actualBody, redacted: true, truncated: true, comparable: true },
      { id: "dynamic_tail:sha256:neighbor", kind: "ToolCatalog", body: adjacentBody, comparable: true },
      { id: ruleItem, body: "Workspace rule snapshot", comparable: true },
      { id: sandboxRuleItem, body: sandboxRuleBody, comparable: true },
      { id: "prompt_history:0", body: "Old snapshot", kind: "RuntimePromptUpdate", comparable: false },
      { id: "prompt_history:1", body: "Previous snapshot", kind: "RuntimePromptUpdate", comparable: false },
      { id: runtimeItem, kind: "RuntimePromptUpdate", comparable: false, body: runtimeBody, truncated: true,
        context_update: { after_message_count: 0, sections: runtimeSections, removed_ids: [removedSection], truncated: false } },
    ]
    if (mode === "catalog") items[1] = { id: toolItem, kind: "ToolCatalog", body: "Redacted", redacted: true, comparable: true }
    try {
      await route.fulfill({ json: { request_id: requestId, execution_epoch: 1, section: "input",
        coverage: mode === "expired" ? "expired" : "partial", items: items.slice(offset, offset + 2), next_item_offset: null } })
    } catch (error) {
      if (mode !== "held" || !route.request().failure()) throw error
    }
  })
  await page.route("**/gateway/v1/plugins/agent-evolution?*", route => route.fulfill({ json: {
    conversation_id: new URL(route.request().url()).searchParams.get("conversation_id"),
    requested: false, effective_mode: "disabled", definition_usage: 0,
    policy: { max_definitions: 0, allow_definition_recomposition: false }, definitions: [], actions: [],
  } }))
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
      { seq: 8, execution_epoch: 1, id: "auto_compact_execute", turn: 2, stage: "before_model", duration_ms: 4, outcome: "succeeded" },
    ], next_seq: null } })
  })
  await page.route("**/gateway/v1/conversations/compact", route => {
    assert.equal(route.request().method(), "POST")
    assert.equal(route.request().headers().authorization, "Bearer fixture-token")
    const body = route.request().postDataJSON()
    assert.equal(body.conversation_id, conversation)
    assert.match(body.request_id, /^[0-9a-f-]{36}$/)
    assert.equal(body.model_profile_id, "model")
    assert.deepEqual(Object.keys(body).sort(), ["conversation_id", "model_profile_id", "request_id"])
    requestedCompactions.push(body)
    if (manualRecord) {
      assert.equal(body.request_id, requestedCompactions[0].request_id)
      return route.fulfill({ json: manualRecord })
    }
    manualRecord = {
      id: manual, conversation_id: conversation, run_id: null, seq: ++seq, anchor_message_seq: 3,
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
  const compactOption = page.getByRole("option", { name: "Compact conversation history", exact: true })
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
  const assistant = page.locator('[data-chat-entry-role="assistant"]')
  const completedFold = assistant.locator('[data-chat-process-toggle][data-chat-turn-summary]')
  const injectionGroup = assistant.locator("[data-process-group] [data-chat-process-toggle]").first()
  const openInjection = injected.locator("summary")
  const systemSource = injected.getByRole("button", { name: "Context injection · System instructions" })
  const toolSource = injected.getByRole("button", { name: "Context injection · Tool catalog" })
  const ruleSource = injected.getByRole("button", { name: `Context injection · ${ruleName}`, exact: true })
  const sandboxRuleSource = injected.getByRole("button", { name: `Context injection · ${sandboxRulePath}`, exact: true })
  const runtimeSource = injected.getByRole("button", { name: "Context injection · Runtime context", exact: true })
  const injectionBody = injected.locator("[data-context-injection-body]")
  publish(injection, "injection", { turn: 1, model_request_id: requestId, sources: [
    { kind: "system_policy", observation_item_id: systemItem }, { kind: "tool_catalog", observation_item_id: toolItem }, {
    kind: "workspace_rule", source_name: ruleName, observation_item_id: ruleItem,
    workspace_file: { workspace_id: workspace, object_id: ruleObject, version_id: ruleVersion },
  }, { kind: "sandbox_project_rule", source_name: sandboxRulePath, source_version: sandboxRuleVersion, observation_item_id: sandboxRuleItem },
  { kind: "runtime_context_update", observation_item_id: runtimeItem, observation_item_offset: runtimeOffset }], source_count: 5 })
  await injected.getByText("Context injected", { exact: true }).waitFor()
  assert.equal(await injected.getByText("Tool catalog", { exact: true }).isVisible(), false)
  await openInjection.focus()
  await openInjection.press("Enter")
  await injected.getByText("System instructions", { exact: true }).waitFor()
  await injected.getByText("Tool catalog", { exact: true }).waitFor()
  assert.equal(bodyReads.length, 0, "only opening a source reads its body")
  const liveDisclosure = await openInjection.elementHandle()
  emit("model.reasoning.delta", responseToInput, reasoning)
  await assistant.waitFor()
  assert.ok(await liveDisclosure.evaluate(el => el.isConnected && el === document.activeElement && el.parentElement.open),
    "the first assistant update preserves the disclosure being inspected")
  const selectedSource = injected.getByText("Tool catalog", { exact: true })
  await selectedSource.evaluate(el => {
    document.activeElement.blur()
    const range = document.createRange()
    range.selectNodeContents(el)
    const selection = window.getSelection()
    selection.removeAllRanges()
    selection.addRange(range)
  })
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  assert.ok(await liveDisclosure.evaluate(el => el.isConnected && document.activeElement !== el && el.parentElement.open),
    "a text selection keeps the standalone context disclosure mounted after it loses focus")
  assert.equal(await page.evaluate(() => window.getSelection().toString()), "Tool catalog")
  await page.evaluate(() => window.getSelection().removeAllRanges())
  await assistant.locator(injected).waitFor()
  assert.equal(await injected.count(), 1, "the live injection moves into its assistant process")
  emit("model.text.delta", { ...responseToInput, assistant_phase: "commentary" }, progressText)
  const progressRow = assistant.getByText(progressText, { exact: true })
  await progressRow.waitFor()
  publish(compaction, "compaction", { turn: 2, tokens_before: 24500, tokens_after: 13000 }, true)
  const summaryLink = compacted.getByRole("button", { name: /Context compacted.*Open summary/ })
  async function checkCompactionPosition(completed) {
    await summaryLink.waitFor()
    const start = await progressRow.boundingBox()
    const marker = await compacted.boundingBox()
    assert.ok(start && marker && start.y + start.height <= marker.y, "compaction follows the previous step")
    if (completed) {
      const answer = await assistant.getByText("Task complete", { exact: true }).boundingBox()
      assert.ok(answer && marker.y + marker.height <= answer.y, "compaction precedes the response it prepared")
    }
  }
  await checkCompactionPosition(false)
  await summaryLink.click()
  const summary = page.locator('[data-slot="resource-dock"] [data-compaction-preview="' + compaction + '"]')
  await summary.getByRole("heading", { name: "Preserved decision" }).waitFor()
  await summary.getByText("This preview shows the beginning of a longer summary.").waitFor()
  assert.equal(summaries, 1)
  assert.equal(new URL(page.url()).pathname, "/chat/" + conversation)
  // Leaving focus in the process deliberately defers automatic folding.
  await composer.focus()

  completed = true
  emit("assistant.snapshot", { ...responseToInput, assistant_phase: "commentary", reasoning_content: reasoning,
    canonical_reconciliation: true, canonical_message_seq: 2, transcript_segment_complete: true }, progressText)
  emit("assistant.snapshot", { ...afterCompaction, assistant_phase: "final_answer",
    canonical_reconciliation: true, canonical_message_seq: 3, transcript_segment_complete: true }, "Task complete")
  emit("run.completed", { run_version: 2, run_state: "completed", canonical_message_seq_end: 3, canonical_reconcile_message_seq_end: 3 })
  await page.getByText("Task complete", { exact: true }).waitFor()
  await completedFold.waitFor()
  assert.equal(await completedFold.getAttribute("aria-expanded"), "false")
  assert.equal(await injected.count(), 0, "completed context is folded with the rest of the process")
  assert.equal(await compacted.count(), 1, "canonical handoff does not duplicate the live compaction")
  await checkCompactionPosition(true)
  await page.reload()
  await completedFold.getByText(/Completed in/).waitFor()
  await checkCompactionPosition(true)
  assert.equal(await injected.count(), 0, "history restores the same default presentation")
  await completedFold.click()
  await injectionGroup.click()
  await assistant.locator(injected).waitFor()
  const [groupBounds, injectionBounds] = await Promise.all([injectionGroup.boundingBox(), openInjection.boundingBox()])
  assert.ok(groupBounds && injectionBounds)
  assert.equal(Math.round(injectionBounds.y - groupBounds.y - groupBounds.height), 8,
    "context injection starts one detail gap below the expanded process title")
  assert.equal(await injected.count(), 1, "history and live records keep one stable identity")
  assert.equal(await injected.getByText("Tool catalog", { exact: true }).isVisible(), false)
  await openInjection.press("Enter")
  await injected.getByText("Tool catalog", { exact: true }).waitFor()
  assert.equal(await injected.getByText("Context injection", { exact: true }).count(), 5)
  assert.equal(bodyReads.length, 0, "refresh and opening the source list do not read private bodies")
  await systemSource.press("Enter")
  await injectionBody.getByText(actualBody, { exact: true }).waitFor()
  assert.deepEqual(bodyReads, [0])
  await injectionBody.getByText("Sensitive fields hidden", { exact: true }).waitFor()
  await injectionBody.getByText("Content truncated", { exact: true }).waitFor()
  assert.equal(await injected.getByText(adjacentBody, { exact: true }).count(), 0, "only the referenced item is displayed")
  await systemSource.click()
  await ruleSource.click()
  await injectionBody.getByText("Workspace rule snapshot", { exact: true }).waitFor()
  await sandboxRuleSource.getByTitle(`${sandboxRulePath} · Version ${sandboxRuleVersion.slice(0, 12)}`).waitFor()
  await sandboxRuleSource.click()
  await injectionBody.getByText(`Version ${sandboxRuleVersion}`, { exact: true }).waitFor()
  await injectionBody.getByText(sandboxRuleBody, { exact: true }).waitFor()
  await runtimeSource.click()
  const runtime = injected.locator("[data-runtime-context-update]")
  await runtime.locator('[data-context-section="working-directory:current"]').getByText(workdirText, { exact: true }).waitFor()
  await runtime.locator('[data-context-section="sandbox:policy"]').getByText(sandboxText, { exact: true }).waitFor()
  await runtime.locator('[data-context-section="approval:policy"]').getByText("This section's text was not retained.").waitFor()
  await runtime.locator("[data-removed-context-sections]").getByText(removedSection, { exact: true }).waitFor()
  assert.equal(await injectionBody.getByText("Workspace rule snapshot", { exact: true }).isVisible(), true)
  assert.deepEqual(bodyReads, [0, 2, 3, runtimeOffset], "each source opens its own request-local snapshot")
  const file = injected.getByRole("button", { name: `${ruleName} · Open exact version`, exact: true })
  await page.setViewportSize({ width: 390, height: 850 })
  const navigationDrawer = page.getByRole("dialog").filter({ has: page.locator("[data-sidebar-toggle]") })
  if (await navigationDrawer.isVisible()) {
    await page.keyboard.press("Escape")
    await navigationDrawer.waitFor({ state: "hidden" })
  }
  await file.waitFor()
  assert.ok(await injected.evaluate(row => row.scrollWidth <= row.clientWidth + 1), "sources fit the narrow conversation pane")
  await page.setViewportSize({ width: 1500, height: 900 })
  await openInjection.click()
  await injectionBody.first().waitFor({ state: "detached" })
  await openInjection.click()
  assert.equal(await systemSource.getAttribute("aria-expanded"), "false", "collapsing the source list releases its body")
  await toolSource.click()
  await injected.getByText("No injection content is available.", { exact: true }).waitFor()
  assert.equal(await injected.getByText(adjacentBody, { exact: true }).count(), 0, "a mismatched observation cannot supply a source")
  await toolSource.click()
  const forbidden = injectionBody.getByText("You don't have access to this injection content.", { exact: true })
  await systemSource.click()
  await injectionBody.getByText(actualBody, { exact: true }).waitFor()
  bodyMode = "denied"
  await toolSource.click()
  await forbidden.nth(1).waitFor()
  assert.equal(await forbidden.count(), 2, "denial clears every opened body in the conversation")
  assert.equal(await page.getByText(actualBody, { exact: true }).count(), 0)
  await systemSource.click()
  await toolSource.click()

  const closedBody = holdBody()
  await systemSource.click()
  const closedRequest = await closedBody.received
  const closedFailure = page.waitForEvent("requestfailed", { predicate: request => request === closedRequest })
  await systemSource.click()
  await closedFailure
  const readsBeforeReopen = bodyReads.length
  bodyMode = "denied"
  await systemSource.click()
  await forbidden.waitFor()
  closedBody.release()
  assert.equal(bodyReads.length, readsBeforeReopen + 1, "reopening authorizes a new request")
  assert.equal(await page.getByText(actualBody, { exact: true }).count(), 0, "a closed request cannot restore revoked text")
  await systemSource.click()

  bodyMode = "ready"
  await systemSource.click()
  await injectionBody.getByText(actualBody, { exact: true }).waitFor()
  observationAllowed = false
  await forbidden.waitFor({ timeout: 15_000 })
  assert.equal(await page.getByText(actualBody, { exact: true }).count(), 0, "the visible body rechecks access without another click")
  observationAllowed = true
  await systemSource.click()
  bodyMode = "expired"
  await systemSource.click()
  await injected.getByText("The injection content has expired.", { exact: true }).waitFor()
  await systemSource.click()
  bodyMode = "ready"
  await file.click()
  await page.locator('[data-slot="resource-dock"]').getByRole("heading", { name: "Rule used for this turn" }).waitFor()
  assert.equal(await ruleSource.isVisible(), true, "opening the file retains the original source name")
  assert.equal(versionReads, 1)
  assert.equal(new URL(page.url()).pathname, "/chat/" + conversation)
  await completedFold.click()
  assert.equal(await injected.count(), 0)
  assert.equal(await page.getByText("Task complete", { exact: true }).isVisible(), true, "the final answer remains readable")
  assert.equal(await compacted.count(), 1)
  await summaryLink.click()
  await summary.getByRole("heading", { name: "Preserved decision" }).waitFor()
  assert.equal(await completedFold.getAttribute("aria-expanded"), "false", "opening the summary keeps the process folded")
  await page.getByRole("tab", { name: "Trajectory", exact: true }).click()
  const trajectory = page.locator('[data-slot="conversation-trajectory"]')
  const beforeSelection = bodyReads.length
  await trajectory.getByText("Context injected", { exact: true }).first().click()
  const panel = trajectory.locator("#trajectory-detail-panel")
  const trajectoryInjection = panel.locator(injected)
  await trajectoryInjection.getByText("Context sources · 5", { exact: true }).waitFor()
  await trajectoryInjection.getByText(workdirText, { exact: true }).waitFor()
  assert.deepEqual(bodyReads.slice(beforeSelection), [runtimeOffset], "one click reveals the current update without loading all sources")
  await trajectoryInjection.getByRole("button", { name: "Context injection · System instructions" }).click()
  await trajectoryInjection.getByText(actualBody, { exact: true }).waitFor()
  assert.equal(await trajectory.locator(injected).count(), 1, "no duplicate disclosure below the ledger")
  await trajectoryInjection.getByRole("button", { name: "Context injection · Tool catalog" }).click()
  await trajectoryInjection.getByText("No injection content is available.", { exact: true }).waitFor()
  assert.equal(await trajectoryInjection.getByText(adjacentBody, { exact: true }).count(), 0)
  bodyMode = "catalog"
  await trajectoryInjection.getByRole("button", { name: "Context injection · System instructions" }).click()
  await trajectoryInjection.getByRole("button", { name: "Context injection · Tool catalog" }).click()
  const exposure = trajectoryInjection.locator("[data-tool-exposure]")
  await trajectoryInjection.getByRole("button", { name: /Next/ }).click()
  await exposure.getByText("tools", { exact: true }).waitFor()
  assert.equal(await exposure.getByText(/wrong-epoch|wrong-request/).count(), 0)
  bodyMode = "ready"
  await trajectoryInjection.getByRole("button", { name: "Context injection · Runtime context", exact: true }).click()
  await trajectoryInjection.locator('[data-context-section="working-directory:current"]').getByText(workdirText, { exact: true }).waitFor()
  assert.equal(bodyReads.at(-1), runtimeOffset)
  await trajectory.locator("#trajectory-detail-raw").click()
  await trajectoryInjection.getByText(runtimeBody, { exact: true }).waitFor()
  await trajectoryInjection.getByRole("button", { name: "View model input" }).click()
  await trajectoryInjection.locator('[data-observation-detail="input"]').getByText(actualBody, { exact: true }).waitFor()
  assert.equal(bodyReads.at(-1), 0, "the preview starts with the pinned request, not the selected source offset")
  await trajectory.locator("#trajectory-detail-overview").click()
  await trajectoryInjection.locator("[data-runtime-context-update]").waitFor()
  const calls = trajectory.getByRole("button", { name: "Model calls", exact: true })
  await calls.click()
  const model = trajectory.locator("[data-run-observation-panel]")
  const prepared = model.locator('[data-observation-seq="3"]')
  await prepared.locator("summary").first().click()
  await prepared.locator("[data-tool-exposure] summary").click()
  await prepared.locator("[data-tool-exposure] code").filter({ hasText: /^tools$/ }).waitFor()
  await calls.click()
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 830 })
    await trajectoryInjection.getByText(workdirText, { exact: true }).waitFor()
    assert.ok(await panel.evaluate(el => el.clientWidth > 0 && el.scrollWidth <= el.clientWidth + 1),
      "source list and recorded update fit the mobile inspector")
  }
  await page.setViewportSize({ width: 1500, height: 900 })
  bodyMode = "expired"
  await trajectoryInjection.getByRole("button", { name: "Context injection · System instructions" }).click()
  await trajectoryInjection.getByText("The injection content has expired.", { exact: true }).waitFor()
  bodyMode = "ready"
  await calls.click()
  await prepared.locator("summary").first().click()
  await prepared.locator("[data-tool-exposure] summary").click()
  await prepared.locator("[data-tool-exposure] code").waitFor()
  bodyMode = "denied"
  await trajectoryInjection.getByRole("button", { name: "View model input" }).click()
  await trajectoryInjection.getByText("You don't have access to this injection content.", { exact: true }).waitFor()
  await trajectory.locator("[data-observation-revoked]").waitFor()
  assert.equal(await trajectory.locator("[data-tool-exposure]").count(), 0, "denied preview clears the open model panel")
  await calls.click()
  const reselectInjection = async () => {
    await trajectory.getByText("Context compacted", { exact: true }).first().click()
    await trajectoryInjection.waitFor({ state: "hidden" })
    await trajectory.getByText("Context injected", { exact: true }).first().click()
    await trajectoryInjection.getByText(workdirText, { exact: true }).waitFor()
    assert.equal(await trajectory.locator("#trajectory-detail-overview").getAttribute("aria-selected"), "true")
  }
  bodyMode = "ready"
  await reselectInjection()
  const oldPreview = holdBody()
  await trajectoryInjection.getByRole("button", { name: "View model input" }).click()
  const oldPreviewRequest = await oldPreview.received
  const aborted = page.waitForEvent("requestfailed", { predicate: request => request === oldPreviewRequest })
  denyManifest = true
  await calls.click()
  await trajectory.locator("[data-observation-revoked]").waitFor()
  await trajectoryInjection.getByText("You don't have access to this injection content.", { exact: true }).waitFor()
  await aborted
  await calls.click()
  bodyMode = "ready"
  denyManifest = false
  await reselectInjection()
  bodyMode = "expired"
  await trajectoryInjection.getByRole("button", { name: "View model input" }).click()
  await trajectoryInjection.locator("[data-observation-detail]").getByText("Records have expired", { exact: true }).waitFor()
  oldPreview.release()
  assert.equal(await trajectoryInjection.getByText(actualBody, { exact: true }).count(), 0)
  bodyMode = "ready"

  // Reopening after revocation must not join a pending list from the previous access revision.
  await trajectory.locator("#trajectory-detail-overview").click()
  await trajectoryInjection.getByText(workdirText, { exact: true }).waitFor()
  let releaseManifest
  manifestGate = new Promise(resolve => { releaseManifest = resolve })
  const pendingList = page.waitForRequest(request => {
    const url = new URL(request.url())
    return url.pathname.endsWith("/run-observations") && !url.searchParams.has("section")
  })
  await calls.click()
  const oldList = await pendingList
  bodyMode = "denied"
  await trajectoryInjection.getByRole("button", { name: "View model input" }).click()
  await trajectory.locator("[data-observation-revoked]").waitFor()
  await calls.click()
  bodyMode = "ready"
  await reselectInjection()
  await calls.click()
  await prepared.waitFor()
  const finishedList = page.waitForEvent("requestfinished", { predicate: request => request === oldList })
  releaseManifest()
  await finishedList
  await prepared.locator("summary").first().click()
  await prepared.locator("[data-tool-exposure] summary").click()
  await prepared.locator("[data-tool-exposure] code").waitFor()
  await calls.click()
  await trajectory.getByRole("button", { name: "Chat", exact: true }).click()
  await completedFold.waitFor()
  await page.getByRole("tab", { name: "Trajectory", exact: true }).click()
  await trajectory.getByText("Context compacted", { exact: true }).first().click()
  await trajectory.getByRole("button", { name: "Node execution" }).click()
  await trajectory.getByText("auto_compact_execute", { exact: true }).waitFor()
  await trajectory.getByText("4 ms", { exact: true }).waitFor()

  // Make the preceding and following text each taller than the scroller.
  // Neither the beginning of this reply nor its tail shows the marker.
  const longReply = await page.addStyleTag({ content: '[data-chat-entry-role="assistant"] [data-web-node-row] { min-height: 120vh }' })
  await trajectory.getByRole("button", { name: "Chat", exact: true }).click()
  await compacted.waitFor()
  await page.waitForFunction(id => {
    const marker = document.querySelector('[data-context-record="' + id + '"]')
    const scroller = marker?.closest("[data-chat-scroll-region]")
    if (!scroller) return false
    const bounds = marker.getBoundingClientRect(), view = scroller.getBoundingClientRect()
    return bounds.height > 0 && bounds.top >= view.top - 1 && bounds.bottom <= view.bottom + 1
  }, compaction, { timeout: 5_000 })
  await longReply.evaluate(node => node.remove())
  await page.getByRole("button", { name: /Choose a model:/ }).click()
  await page.getByRole("button", { name: /^Model / }).click()
  await page.getByRole("option", { name: /^Fixture model/ }).click()
  await page.keyboard.press("Escape")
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
  await compactOption.waitFor({ state: "hidden" })
  assert.equal(await page.getByText("/compact", { exact: true }).count(), 0, "the command never becomes a user message")
  includeEarlier = true
  await page.reload()
  await manualRow.waitFor()
  assert.equal(await manualRow.count(), 1)
  const loadOlder = page.getByRole("button", { name: "Show earlier context records" })
  await loadOlder.click()
  const earlierRow = page.locator('[data-context-record="' + earlier + '"]')
  await earlierRow.waitFor()
  const legacy = page.locator(`[data-context-record="${legacyInjection}"]`)
  await legacy.locator("summary").click()
  await legacy.getByText("No injection content is available.", { exact: true }).waitFor()
  const unretained = page.locator(`[data-context-record="${unretainedInjection}"]`)
  await unretained.locator("summary").click()
  await unretained.getByText("No injection content is available.", { exact: true }).waitFor()
  assert.equal(await unretained.getByRole("button", { name: "Context injection · Runtime context", exact: true }).count(), 0)
  assert.equal(earlierReads, 1)
  assert.equal(await loadOlder.count(), 0)
  await completedFold.click()
  await injectionGroup.click()
  assert.equal(await injected.count(), 1)
  await openInjection.click()
  const previousBody = holdBody()
  await systemSource.click()
  const previousRequest = await previousBody.received
  const previousFailure = page.waitForEvent("requestfailed", { predicate: request => request === previousRequest })
  await page.getByRole("treeitem").filter({ hasText: independent.title }).click()
  await page.getByText("Independent context", { exact: true }).waitFor()
  await previousFailure
  previousBody.release()
  assert.equal(await page.getByText(actualBody, { exact: true }).count(), 0, "a late body does not enter another conversation")
  assert.equal(await summary.isVisible(), false, "the preview belongs to its source conversation")
  assert.equal(await compacted.isVisible(), false)
  assert.equal(await earlierRow.isVisible(), false)
  // A malformed successful response is retryable and cannot disclose another conversation's snapshot.
  const accessRoute = "**/gateway/v1/conversations/run-observations/access?*"
  await page.route(accessRoute, route => route.fulfill({ json: { conversation_id: other, allowed: true } }))
  bodyMode = "ready"
  const readsBeforeRetry = bodyReads.length
  await page.goto(origin + "/chat/" + conversation)
  await completedFold.waitFor()
  await page.getByRole("tab", { name: "Trajectory", exact: true }).click()
  await trajectory.getByText("Context injected", { exact: true }).first().click()
  await trajectoryInjection.getByRole("status").filter({ hasText: "Could not load the injection content." }).waitFor()
  assert.equal(bodyReads.length, readsBeforeRetry)
  await page.route(accessRoute, route => route.fulfill({ json: { conversation_id: conversation, allowed: true } }))
  await trajectoryInjection.getByRole("button", { name: "Retry", exact: true }).click()
  await trajectoryInjection.getByText(workdirText, { exact: true }).waitFor()
  await checkStoppedHistory(page, { origin, conversation, run, date })
  assert.deepEqual(fixture.errors, [])
  console.log("injection snapshot disclosure, authorization, live handoff, exact rule version, paged recovery, trajectory, and compaction passed")
} finally {
  for (const response of streams) response.end()
  await browser?.close()
  await server.close()
  rmSync(cacheDir, { recursive: true, force: true })
}
