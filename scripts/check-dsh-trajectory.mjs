import assert from "node:assert/strict"
import { existsSync } from "node:fs"
import { chromium } from "playwright-core"
import { preview } from "vite"
import { installShellFixture } from "./shell-performance-fixture.mjs"

const executablePath = [process.env.CHROME_PATH, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/chromium"].find(path => path && existsSync(path))
const server = await preview({ preview: { host: "127.0.0.1", port: 0 } })
const browser = await chromium.launch({ executablePath, headless: true })
const origin = "http://127.0.0.1:" + server.httpServer.address().port
try {
  const page = await browser.newPage({ viewport: { width: 1512, height: 914 } })
  const fixture = await installShellFixture(page, false)
  const id = "a0000000-0000-4000-8000-000000000001"
  const run = "c0000000-0000-4000-8000-000000000003"
  const date = "2026-11-24T06:10:00Z"
  const conversation = { id, title: "Review the workspace report", updated_at: date }
  const row = (seq, role, type, content, meta = {}) => ({
    id: "message-" + seq, conversation_id: id, role, content, message_type: type, run_id: role === "user" ? null : run,
    created_at: date, updated_at: date, message_seq: seq, canonical_seq: seq, timeline_seq: role === "user" ? 1 : 2,
    timeline_unit_id: role === "user" ? "message:user" : "run:" + run + ":anchor:1",
    run_status: "completed", run_started_at: date, run_completed_at: "2026-11-24T06:10:04Z", run_duration_ms: 4000,
    metadata_json: { scope: "main", ...meta },
  })
  const messages = [
    row(1, "user", "input", "Compare the two reports."),
    row(2, "assistant", "tool_call", "", { tool_calls: [{ id: "read-42", name: "workspace.read", input: { path: "report.md" } }] }),
    row(3, "tool", "tool_result", '{"lines":17,"marker":"ledger-result"}', { tool_call_id: "read-42", tool_name: "workspace.read", settlement_status: "succeeded" }),
    row(4, "assistant", "output", "The report contains 17 lines."),
  ]
  const observedWrites = []
  page.on("request", req => { if (req.method() === "POST" && /\/session\/prompt|\/conversations\/send/.test(req.url())) observedWrites.push(req.url()) })
  await page.route("**/gateway/v1/conversations/list*", route => route.fulfill({ json: { conversations: [conversation] } }))
  await page.route("**/gateway/v1/conversations/get?*", route => route.fulfill({ json: conversation }))
  await page.route("**/workbench/v1/session/history*", route => route.fulfill({ json: { messages, page: { has_older: false } } }))
  await page.route("**/gateway/v1/conversations/run-observations/access*", route => route.fulfill({ json: { allowed: false } }))
  await page.route("**/gateway/v1/plugins/agent-evolution?*", route => route.fulfill({ json: { eligible: false, iteration_requested: false, candidates: [] } }))
  await page.goto(origin + "/chat")
  await page.locator('button:has([data-icon="dsw-icon-new-chat-outline-medium"])').waitFor()
  assert.ok(await page.locator('svg[data-dsh-icon-sprite] symbol#dsw-icon-panel-left-outline-regular').count())
  const sidebar = page.getByRole("navigation", { name: "Conversations", exact: true })
  const chosen = sidebar.getByRole("treeitem").filter({ hasText: conversation.title })
  await chosen.click()
  await page.getByText("The report contains 17 lines.", { exact: true }).first().waitFor()
  const composer = page.locator('[data-slot="chat-workbench"] textarea').first()
  await composer.fill("Keep this draft")
  await page.getByRole("tab", { name: "Trajectory", exact: true }).click()
  const ledger = page.locator("[data-slot=conversation-trajectory]")
  await ledger.getByRole("toolbar", { name: "Trajectory toolbar" }).waitFor()
  const tool = ledger.locator('tr[data-kind="tool"]')
  await tool.waitFor()
  assert.equal(await tool.count(), 1)
  await ledger.getByRole("button", { name: "Collapse calls" }).click()
  await tool.waitFor({ state: "hidden" })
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
  if (process.env.WORKBENCH_TRAJECTORY_SCREENSHOT) await page.screenshot({ path: process.env.WORKBENCH_TRAJECTORY_SCREENSHOT })
  await ledger.locator("[data-trajectory-actions] button").first().click()
  assert.equal(await composer.inputValue(), "Keep this draft")
  assert.equal(await ledger.count(), 0)
  await page.locator("[data-sidebar-toggle]").click()
  await page.getByRole("button", { name: "Open sidebar", exact: true }).click()
  await chosen.waitFor()
  await chosen.focus()
  await page.keyboard.press("Enter")
  assert.equal(await composer.inputValue(), "Keep this draft")
  await page.getByRole("button", { name: "More", exact: true }).click()
  await page.getByRole("menuitem", { name: "Settings" }).waitFor()
  await page.keyboard.press("Escape")
  assert.deepEqual(observedWrites, [])
  assert.deepEqual(fixture.errors, [])
  console.log("DSH navigation, keyboard session selection, call folding, payload/result search, record inspection and draft return passed.")
} finally {
  await browser.close()
  await server.httpServer.close()
}
