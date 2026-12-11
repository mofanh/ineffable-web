import assert from "node:assert/strict"
import { existsSync } from "node:fs"
import { chromium } from "playwright-core"
import { createServer } from "vite"
import { installShellFixture } from "./shell-performance-fixture.mjs"

const executablePath = [process.env.CHROME_PATH, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/chromium"].find(path => path && existsSync(path))
assert.ok(executablePath, "Chrome required")
const conversation = "81000000-0000-4000-8000-000000000001"
const run = "81000000-0000-4000-8000-000000000002"
const nextRun = "81000000-0000-4000-8000-000000000003"
const proposals = ["Initial proposal", "Verified proposal", "Dismissible proposal"].map((title, index) => ({
  id: `81000000-0000-4000-8000-00000000000${index + 4}`,
  plan_revision: 1,
  markdown: `# ${title}\n\n- Inspect the **report**.`,
}))
const path = `/gateway/v1/conversations/${conversation}/planning`
const date = "2026-12-02T11:00:00Z"
const record = (id, order, role, message_type, content, metadata_json) => ({ id, run_id: run, role, message_type, content, metadata_json,
  conversation_id: conversation, timeline_unit_id: `message:${id}`, canonical_seq: order, timeline_seq: order, message_seq: order, created_at: date })
let stage = 0, epoch = 1, currentRun = run, status = "awaiting_human", dismissedReview, mode = { active: true, pending: null, entered: true, revision: 1 }
let showHistoricalPlan = false
const emitted = [], streams = new Set(), decisions = [], sends = [], switches = []
const need = () => ({ kind: "approval", action: "plan_review", need_id: `plan-review:${proposals[stage].id}`, payload: proposals[stage] })
let releaseInitialHistory
const initialHistory = new Promise(resolve => { releaseInitialHistory = resolve })
let releaseFirstDecision
const firstDecision = new Promise(resolve => { releaseFirstDecision = resolve })
let recordFirstSubmission
const firstSubmission = new Promise(resolve => { recordFirstSubmission = resolve })
const view = () => ({ id: conversation, title: "Plan and execute", last_message_at: date, current_run_id: currentRun,
  current_run: { id: currentRun, status, version: epoch, execution_epoch: epoch, lifecycle_seq: epoch,
    is_live: status === "streaming", is_streaming: status === "streaming", accepts_guided_input: false,
    pending_need: status === "awaiting_human" ? need() : null } })
let todo = null
function publishTodo(seq, items) {
  todo = { run_id: run, seq, items }
  const frame = { type: "event", event: { event: "conversation.todo_changed", stream: "chat", scope: "main", run_id: run, seq,
    ts_ms: Date.parse(date), metadata: { conversation_id: conversation, conversation_run_id: run, execution_epoch: 3 } } }
  emitted.push(frame)
  for (const response of streams) response.write(`data: ${JSON.stringify(frame)}\n\n`)
}
const server = await createServer({ logLevel: "error", server: { host: "127.0.0.1", port: 0, watch: null, hmr: false, ws: false }, plugins: [{
  name: "conversation-planning-fixture",
  configureServer(vite) {
    vite.middlewares.use((req, response, next) => {
      if (!req.url.startsWith("/gateway/v1/conversations/subscribe?")) return next()
      response.writeHead(200, { "Content-Type": "text/event-stream" }); response.write(": connected\n\n")
      streams.add(response); response.on("close", () => streams.delete(response))
    })
  },
}] })
let browser
try {
  await server.listen()
  browser = await chromium.launch({ executablePath, headless: true })
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } })
  const fixture = await installShellFixture(page, false, { leftOpen: false })
  const route = (suffix, handler) => page.route(`**${suffix}`, handler)
  await route("/conversations/list?*", r => r.fulfill({ json: { conversations: [view()] } }))
  await route("/conversations/get?*", r => r.fulfill({ json: view() }))
  await route("/conversations/messages?*", async r => {
    await initialHistory
    return r.fulfill({ json: { next_seq: emitted.at(-1)?.event.seq ?? 0, page: { has_older: false }, messages: [
      record("input", 1, "user", "input", "Plan the report", {}),
      ...proposals.slice(0, stage + 1).map((plan, index) => record(plan.id, index + 2, "system", "plan_review", "", { plan_review: plan, plan_review_dismissed: plan.id === dismissedReview })),
      ...(showHistoricalPlan ? [
        { ...record("historical-plan", 5, "assistant", "tool_call", "", { tool_calls: [{
          id: "old-plan", name: "update_plan", input: { explanation: "Check the original evidence.", plan: [{ step: "Read the original report", status: "pending" }] },
        }] }), run_id: nextRun, timeline_unit_id: `run:${nextRun}` },
        { ...record("historical-result", 6, "tool", "tool_result", "Plan updated", { tool_call_id: "old-plan", tool_name: "update_plan", settlement_status: "succeeded" }),
          run_id: nextRun, timeline_unit_id: `run:${nextRun}` },
      ] : []),
    ] } })
  })
  await route("/conversations/subscribe?*", r => r.continue())
  await route("/conversations/events?*", r => {
    const after = Number(new URL(r.request().url()).searchParams.get("after_seq") ?? 0)
    const events = emitted.filter(event => event.event.seq > after)
    return r.fulfill({ json: { events, next_seq: events.at(-1)?.event.seq ?? after } })
  })
  await route("/observations/access?*", r => r.fulfill({ json: { allowed: false } }))
  await route(path, r => {
    if (r.request().method() === "GET") return r.fulfill({ json: { mode, todo } })
    const { active } = r.request().postDataJSON()
    switches.push(active)
    mode = { ...mode, active, revision: mode.revision + 1 }
    return r.fulfill({ json: mode })
  })
  await route(path + "/reviews/*", r => {
    assert.equal(r.request().headers().authorization, "Bearer fixture-token")
    const review = proposals.find(plan => r.request().url().endsWith(plan.id))
    return r.fulfill({ json: review })
  })
  await route(path + "/reviews/*/dismiss", r => {
    assert.equal(r.request().url().split("/").at(-2), proposals[stage].id)
    dismissedReview = proposals[stage].id
    status = "cancelled"
    epoch++
    return r.fulfill({ json: { dismissed: true } })
  })
  await route("/runs/resume", async r => {
    const { run_id, resolution } = r.request().postDataJSON()
    decisions.push(resolution)
    assert.equal(run_id, run)
    const needId = need().need_id
    assert.equal(resolution.need_id, needId)
    if (decisions.length === 1) {
      recordFirstSubmission(resolution)
      await firstDecision
    }
    epoch++
    if (resolution.kind === "plan_feedback") stage = 1
    else { mode = { ...mode, active: false, revision: 2 }; status = "streaming" }
    return r.fulfill({ json: { accepted: true, run_id, conversation_id: conversation, need_id: needId, execution_epoch: epoch, run_state: "streaming" } })
  })
  await route("/conversations/send", r => {
    const request = r.request().postDataJSON()
    sends.push(request.content)
    return r.fulfill({ contentType: "text/event-stream", body: `data: ${JSON.stringify({ status: "queued", message_id: "next-input", conversation_id: conversation, pending_id: 1, input_request_id: request.input_request_id })}\n\n` })
  })
  const origin = `http://127.0.0.1:${server.httpServer.address().port}`
  const url = `${origin}/chat/${conversation}`
  const composer = page.locator(".chat-composer-input")
  const planHint = "Describe your task to generate a plan"
  const planOption = page.getByRole("option", { name: "Plan mode", exact: true })
  const planButton = page.getByRole("button", { name: "Plan mode", exact: true })
  const draftPlan = page.locator(".chat-composer-editor [data-chat-composer-command=plan]")
  const draftHint = page.locator(".chat-composer-editor .chat-command-hint")

  await page.goto(`${origin}/chat`)
  await composer.waitFor()
  assert.equal(await planButton.count(), 0, "A new conversation has no separate Plan mode button")
  await composer.fill("/pl")
  await planOption.click()
  await draftPlan.waitFor()
  assert.equal(await composer.inputValue(), "/plan ", "Selecting /plan leaves its prefix in the draft")
  assert.equal(await draftPlan.innerText(), "/plan")
  assert.equal(await draftHint.innerText(), planHint)
  assert.deepEqual([switches, sends], [[], []], "Completing a command only edits the draft")
  await composer.fill("")
  await draftHint.waitFor({ state: "hidden" })

  await page.goto(url)
  const card = index => page.locator(`[data-plan-review="${proposals[index].id}"]`)
  const revise = card(0).getByRole("button", { name: "Keep planning" })
  await revise.waitFor().catch(async error => {
    console.error({ errors: fixture.errors, description: (await page.locator("body").innerText()).slice(-600) })
    throw error
  })
  assert.equal(await card(0).count(), 1)
  await card(0).getByRole("heading", { name: "Initial proposal", exact: true }).waitFor()
  const waiting = card(0).getByRole("status").filter({ hasText: "Awaiting review" })
  await waiting.waitFor()
  assert.equal(await waiting.evaluate(node => !node.closest("button")), true)
  assert.match(await card(0).getByRole("button", { name: "Open plan", exact: true }).evaluate(button =>
    button.getAttribute("aria-describedby").split(" ").map(id => document.getElementById(id)?.textContent).join(" ")),
  /Initial proposal.*Awaiting review/)
  assert.ok(await page.locator("[data-plan-review-composer]").isVisible())
  assert.equal(await page.locator(".chat-composer-send").count(), 0)
  assert.equal(await planButton.count(), 0)
  await page.locator('[data-slot="resource-dock"] [data-plan-preview]').getByText("report", { exact: true }).waitFor()
  assert.equal(page.url(), url)
  await card(0).getByRole("textbox", { name: /Revision feedback/ }).fill("Include evidence")
  const revised = page.waitForResponse(r => r.url().endsWith("/runs/resume") && r.ok())
  await Promise.all([page.waitForRequest(r => r.url().endsWith("/runs/resume")), revise.click()])
  const submitted = await firstSubmission
  assert.equal(submitted.kind, "plan_feedback")
  assert.equal(submitted.feedback, "Include evidence")
  releaseInitialHistory()
  await page.getByText("Plan the report", { exact: true }).waitFor()
  assert.equal(await revise.isDisabled(), true, "hydrating history cannot re-enable an in-flight decision")
  releaseFirstDecision()
  await revised
  await page.reload()
  const approve = card(1).getByRole("button", { name: "Approve and execute" })
  await approve.waitFor()
  await card(0).getByRole("button", { name: "Open plan" }).waitFor()
  await Promise.all([page.waitForResponse(r => r.url().endsWith("/runs/resume")), approve.click()])
  assert.equal(decisions[1].approved, true)
  await composer.waitFor()
  await page.getByPlaceholder(planHint).waitFor({ state: "hidden" })
  await page.getByRole("button", { name: "Hide resource", exact: true }).click()
  const longTask = "Write the verification notes for the report and record all reviewed evidence, failed checks, and remaining questions."
  publishTodo(10, ["Read the report", "Verify evidence", longTask].map(content => ({ content, status: "pending" })))
  const checklist = page.locator("[data-execution-checklist]")
  const checklistToggle = checklist.getByRole("button", { name: /^To-dos/ })
  const assertDockPosition = async () => {
    const { gap, left, right } = await checklist.evaluate(panel => {
      const panelRect = panel.getBoundingClientRect()
      const input = panel.parentElement.querySelector(".chat-composer-card").getBoundingClientRect()
      return { gap: input.top - panelRect.bottom, left: panelRect.left - input.left, right: input.right - panelRect.right }
    })
    assert.ok(Math.abs(gap - 6) < 1, `Checklist must sit just above the input, saw a ${gap}px gap`)
    assert.ok(Math.abs(left - 16) < 1 && Math.abs(right - 16) < 1, `Checklist must be inset from both sides of the input, saw ${left}px and ${right}px`)
  }
  await checklistToggle.getByText("3 pending", { exact: true }).waitFor()
  assert.equal(await checklistToggle.getAttribute("aria-expanded"), "false")
  assert.equal(await checklist.getByRole("listitem").count(), 0)
  await assertDockPosition()
  await checklistToggle.press("Enter")
  await checklist.getByText("Verify evidence").waitFor()
  publishTodo(11, [
    { content: "Read the report", status: "completed" },
    { content: "Verify evidence", status: "in_progress" },
    { content: longTask, status: "pending" },
  ])
  await checklistToggle.getByText("1 completed · 1 in progress · 1 pending", { exact: true }).waitFor()
  assert.equal(await checklistToggle.getAttribute("aria-expanded"), "true", "Live updates preserve disclosure within the same run")
  for (const [status, label, dot] of [["completed", "Completed", "done"], ["in_progress", "In progress", "ongoing"], ["pending", "Pending", "idle"]]) {
    await checklist.locator(`[data-status="${status}"]`).getByRole("img", { name: label }).locator(`[data-state="${dot}"]`).waitFor()
  }
  status = "completed"
  await page.reload()
  await checklistToggle.waitFor()
  assert.equal(await checklistToggle.getAttribute("aria-expanded"), "false")
  await page.setViewportSize({ width: 390, height: 844 })
  await checklistToggle.click()
  await checklist.getByText("Verify evidence").waitFor()
  await assertDockPosition()
  assert.equal(await checklist.getByText(longTask, { exact: true }).evaluate(label => label.scrollWidth > label.clientWidth), true)
  await page.setViewportSize({ width: 1400, height: 900 })
  currentRun = nextRun
  await page.reload()
  await page.getByText("Plan the report", { exact: true }).waitFor()
  await checklist.waitFor({ state: "hidden" })
  assert.equal(await planButton.count(), 0)
  await composer.fill("/plan")
  await planOption.waitFor()
  await composer.press("Enter")
  assert.equal(await composer.inputValue(), "/plan ")
  await composer.press("Enter")
  await page.getByPlaceholder(planHint).waitFor()
  await page.waitForFunction(() => document.querySelector(".chat-composer-input")?.value === "")
  await composer.fill("/plan off")
  await composer.press("Enter")
  await page.getByPlaceholder(planHint).waitFor({ state: "hidden" })
  assert.deepEqual(switches, [true, false])
  await composer.fill("/pl")
  await planOption.waitFor()
  await composer.press("Tab")
  assert.equal(await composer.inputValue(), "/plan ")
  await page.keyboard.insertText("Inspect the appendix")
  await draftHint.waitFor({ state: "hidden" })
  await Promise.all([page.waitForResponse(r => r.url().endsWith("/conversations/send")), composer.press("Enter")])
  assert.deepEqual(sends, ["/plan Inspect the appendix"])
  stage = 2
  status = "awaiting_human"
  epoch++
  mode = { ...mode, active: true, revision: mode.revision + 1 }
  await page.reload()
  await page.locator(`[data-plan-preview="${proposals[2].id}"]`).getByRole("heading", { name: "Dismissible proposal" }).waitFor()
  await Promise.all([page.waitForResponse(r => r.url().endsWith("/dismiss") && r.ok()), card(2).getByRole("button", { name: "Dismiss and reply" }).click()])
  await page.reload()
  await card(2).getByText("Review dismissed", { exact: true }).waitFor()
  assert.equal(await card(2).getByRole("button", { name: "Approve and execute" }).count(), 0)
  await card(2).getByRole("button", { name: "Open plan" }).click()
  await page.locator(`[data-plan-preview="${proposals[2].id}"]`).getByRole("heading", { name: "Dismissible proposal" }).waitFor()
  currentRun = nextRun
  status = "completed"
  epoch++
  todo = null
  showHistoricalPlan = true
  await page.reload()
  const historical = page.locator(`[data-execution-checklist="${nextRun}"]`)
  await historical.getByText("Check the original evidence.", { exact: true }).waitFor()
  await historical.locator('[data-status="pending"]').getByText("Read the original report", { exact: true }).waitFor()
  assert.equal(await page.locator("[data-execution-checklist]").count(), 1)
  assert.deepEqual(fixture.errors, [])
  console.log("Plan mode, automatic right sidebar preview, decisions, dismissed history and live/reloaded checklist passed")
} finally {
  await browser?.close()
  for (const response of streams) response.end()
  await server.close()
}
