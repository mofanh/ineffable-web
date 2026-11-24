import assert from "node:assert/strict"
import { existsSync } from "node:fs"
import { chromium } from "playwright-core"
import { preview } from "vite"
import { installShellFixture, team, workspace } from "./shell-performance-fixture.mjs"

const executablePath = [process.env.CHROME_PATH, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/chromium"].find(p => p && existsSync(p))
assert.ok(executablePath)
const server = await preview({ preview: { host: "127.0.0.1", port: 0 } })
const browser = await chromium.launch({ executablePath, headless: true })
try {
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 } })
  const fixture = await installShellFixture(page, false)
  const ids = ["a0000000-0000-4000-8000-000000000001", "b0000000-0000-4000-8000-000000000002"]
  const conversations = ids.map((id, i) => ({ id, title: "Resource owner " + (i ? "B" : "A"), updated_at: "2026-11-23T00:00:00Z" }))
  await page.route("**/gateway/v1/conversations/list*", route => route.fulfill({ json: { conversations } }))
  await page.route("**/gateway/v1/conversations/get?*", route => route.fulfill({ json: conversations.find(row => route.request().url().includes(row.id)) }))
  await page.route("**/workbench/v1/session/history*", route => route.fulfill({ json: { messages: [], display_entries: [], has_more: false } }))
  await page.route("**/workbench/v1/session/follow*", route => route.fulfill({ json: { messages: [], has_more: false, timeline: [], conversation: conversations[0] } }))
  await page.route("**/gateway/v1/sandbox/environments*", route => route.fulfill({ json: { providers: [{ provider_id: "p", display_name: "Test machine", status: "online" }], environments: [{ provider_id: "p", environment_id: "e", environment_type: "local", status: "online" }] } }))
  let reads = 0
  const handles = new Map()
  await page.route("**/gateway/v1/sandbox/execution-requests/file", async route => {
    const { operation } = route.request().postDataJSON()
    const id = "s-" + ++reads
    handles.set(id, operation)
    await route.fulfill({ json: { environment_id: "e", execution_session_id: id, status: "queued" } })
  })
  await page.route("**/gateway/v1/sandbox/execution-sessions/s-*", route => {
    const id = route.request().url().split("/").pop()
    const op = handles.get(id)
    const result = op.operation === "list_dir" ? { kind: "list_dir", entries: [{ name: "report.md", path: "/test/report.md", is_dir: false, size_bytes: 12 }] } : { kind: "read_file", content: "Machine content", metadata: { truncated: false } }
    return route.fulfill({ json: { execution_session_id: id, environment_id: "e", status: "completed", metadata_json: { result } } })
  })
  await page.goto(server.resolvedUrls.local[0] + "chat")
  const openByText = text => page.getByText(text, { exact: true }).first().click()
  await openByText(conversations[0].title)
  await page.locator('[data-slot="workbench-conversation-header"] button[aria-label="Resources"], [data-slot="workbench-conversation-header"] button[aria-label="工作区"], [data-slot="workbench-conversation-header"] button[aria-label="Workspace"]').first().click()
  const dock = page.locator('[data-slot="resource-dock"]')
  await dock.getByRole("link", { name: "Personal", exact: true }).waitFor()
  assert.equal(await page.locator('[data-slot="workspace-navigation"]').count(), 0)
  await dock.getByRole("link", { name: "Test machine", exact: false }).click()
  await dock.getByRole("link", { name: "report.md" }).click()
  await dock.getByText("Machine content", { exact: true }).waitFor()
  assert.ok(reads >= 2)
  await openByText(conversations[1].title)
  await page.waitForURL("**/chat")
  assert.equal(await page.getByText("Machine content").count(), 0)
  await openByText(conversations[0].title)
  await dock.getByText("Machine content", { exact: true }).waitFor()
  await page.reload()
  await dock.getByText("Machine content", { exact: true }).waitFor()
  assert.ok(!fixture.requests.some(r => /conversations\/(create|send)$/.test(r.path)))
  assert.deepEqual(fixture.errors, [])
  assert.ok(team !== workspace)
  console.log("DSH Files, machine reads, independent conversation layouts and reload passed.")
} finally { await browser.close(); await server.httpServer.close() }
