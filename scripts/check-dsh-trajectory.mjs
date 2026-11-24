import assert from "node:assert/strict"
import { existsSync, mkdtempSync, rmSync } from "node:fs"
import { chromium } from "playwright-core"
import { createServer, preview } from "vite"
import { installShellFixture, image } from "./shell-performance-fixture.mjs"

const executablePath = [process.env.CHROME_PATH, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/chromium"].find(path => path && existsSync(path))
const development = process.argv.includes("--development")
const listen = { host: "127.0.0.1", port: 0 }
const cacheDir = development ? mkdtempSync("node_modules/.vite-dsh-qa-") : undefined
if (development) process.env.VITE_WORKBENCH_PROFILE = "dsh"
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
  const date = "2026-11-24T06:10:00Z"
  const conversation = { id, title: "Review the workspace report", updated_at: date }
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
    row(3, "tool", "tool_result", '{"lines":17,"marker":"ledger-result"}', { ...segment(1), tool_call_id: "read-42", tool_name: "workspace.read", settlement_status: "succeeded" }),
    row(4, "assistant", "tool_call", "", { ...segment(2), tool_calls: [{ id: "read-42", name: "workspace.read", input: { path: "comparison.md" } }] }),
    row(5, "tool", "tool_result", "second invocation result", { ...segment(2), tool_call_id: "read-42", tool_name: "workspace.read", settlement_status: "succeeded" }),
    row(6, "assistant", "output", "The report contains 17 lines.", segment(3)),
  ]
  let denyOriginal = false
  await page.route("**/gateway/v1/workspace-invitations/incoming*", route => route.fulfill({ json: { invitations: [
    { invitation: { status: "pending" } }, { invitation: { status: "accepted" } },
  ] } }))
  const pixels = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l9sAAAAASUVORK5CYII=", "base64")
  await page.route("**/workbench/v1/workspace/preview?*", route => route.fulfill({ contentType: "image/png", body: pixels }))
  await page.route("**/workbench/v1/workspace/raw?*", route => denyOriginal && new URL(route.request().url()).searchParams.get("version_id") === image.version_id
    ? route.fulfill({ status: 403, json: { error: "forbidden" } }) : route.fulfill({ contentType: "image/png", body: pixels }))
  await page.route("**/workbench/v1/workspace/stat?*", route => route.fulfill({ json: {
    object: { id: image.object_id, workspace_id: image.workspace_id, current_version_id: nextImage.version_id, kind: "file", name: "image.png" },
    version: { id: nextImage.version_id, object_id: image.object_id, version_no: 2 },
  } }))
  await page.addInitScript(() => {
    window.revokedImageUrls = []
    const revoke = URL.revokeObjectURL.bind(URL)
    URL.revokeObjectURL = url => { window.revokedImageUrls.push(url); revoke(url) }
  })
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
  await tool.first().waitFor()
  assert.equal(await tool.count(), 2, "two execution steps may reuse one protocol call ID")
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
  await ledger.locator("[data-trajectory-actions] button").first().click()
  assert.equal(await composer.inputValue(), "Keep this draft")
  assert.equal(await ledger.count(), 0)
  const assistant = page.locator('[data-chat-entry-role="assistant"]').last()
  const toggle = assistant.locator("[data-chat-process-toggle]").first()
  await toggle.waitFor()
  if (await toggle.getAttribute("aria-expanded") === "false") await toggle.click()
  const inspect = assistant.getByRole("button", { name: "View in trajectory", exact: true }).filter({ hasText: "View in trajectory" })
  await inspect.nth(1).click()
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
  assert.match(await dialog.getByRole("link", { name: "Open in workspace" }).getAttribute("href"), new RegExp("version=" + image.version_id))
  await dialog.getByRole("link", { name: /download/i }).waitFor()
  await page.keyboard.press("Escape")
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
  await page.getByRole("button", { name: "More", exact: true }).click()
  await page.getByRole("menuitem", { name: "Settings" }).waitFor()
  await page.keyboard.press("Escape")
  await page.getByRole("button", { name: "Fixture owner" }).click()
  await page.getByRole("menuitem", { name: /invitation.*\(1\)/i }).waitFor()
  await page.keyboard.press("Escape")
  for (const message of messages) if (message.run_id) message.run_status = "failed"
  await page.reload()
  await page.getByRole("tab", { name: "Trajectory", exact: true }).click()
  await ledger.locator('tr[data-kind="message"]').last().click()
  await ledger.getByRole("tab", { name: "Summary", exact: true }).click()
  await ledger.getByRole("tabpanel").getByText("Failed", { exact: true }).waitFor()
  assert.deepEqual(observedWrites, [])
  assert.deepEqual(fixture.errors, [])
  console.log("DSH sidebar, repeated calls, draft return, exact-version image denial and restored run status passed.")
} finally {
  await browser.close()
  if (development) await server.close()
  else await server.httpServer.close()
  if (cacheDir) rmSync(cacheDir, { recursive: true, force: true })
}
