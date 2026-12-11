import assert from "node:assert/strict"
import { existsSync, realpathSync } from "node:fs"
import { chromium } from "playwright-core"
import { createServer } from "vite"
import { installShellFixture } from "./shell-performance-fixture.mjs"

const executablePath = [process.env.CHROME_PATH, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/chromium"]
  .find(path => path && existsSync(path))
assert.ok(executablePath, "Chrome required")
const parent = "ed22aa01-1111-4444-8888-012345678901"
const child = "ed22aa01-1111-4444-8888-012345678902"
const run = "ed22aa01-1111-4444-8888-012345678903"
const time = "2026-12-11T00:00:00Z"
const parentDetail = { id: parent, title: "Parent work", status: "active", last_message_at: time }
const childDetail = {
  id: child, title: "Review materials", status: "active", last_message_at: time,
  subagent_parent_id: parent, subagent_root_id: parent,
}
const currentRun = { id: run, status: "streaming", version: 1, execution_epoch: 1, lifecycle_seq: 1,
  is_live: true, is_streaming: true, accepts_guided_input: true }
const server = await createServer({ envDir: false, logLevel: "error", server: {
  host: "127.0.0.1", port: 0, fs: { allow: [process.cwd(), realpathSync("node_modules")] },
} })
let browser
try {
  await server.listen()
  browser = await chromium.launch({ executablePath, headless: true })
  const page = await browser.newPage()
  const { errors } = await installShellFixture(page, false)
  let queued = false
  let revision = 0
  let stopped = false
  const operations = []
  const admission = () => ({ conversation_id: child, generation: stopped ? 1 : 0, revision,
    queued_count: queued ? 1 : 0, held_count: 0, consuming_count: 0, queue_paused: stopped })
  const pending = () => ({ id: 1, message_id: "queued-input", conversation_id: child,
    content: "Additional review instruction", kind: "pre_input", seq: 3, status: "queued", created_at: time, updated_at: time })
  await page.route("**/gateway/v1/**", route => {
    const request = route.request()
    const url = new URL(request.url())
    const path = url.pathname
    const id = url.searchParams.get("conversation_id") ?? path.match(/conversations\/([^/]+)\/pending-inputs/)?.[1]
    let json
    if (path.endsWith("/conversations/list")) json = { conversations: [parentDetail], has_more: false, working_directories: [] }
    else if (path.endsWith("/conversations/get")) json = id === child ? {
      ...childDetail, admission: admission(), current_run_id: run,
      current_run: stopped ? { ...currentRun, status: "cancelled", version: 2, lifecycle_seq: 2,
        is_live: false, is_streaming: false, accepts_guided_input: false } : currentRun,
    } : parentDetail
    else if (path.endsWith("/messages")) json = { messages: [{
      id: id + "-reply", conversation_id: id, message_seq: 1, role: "assistant", message_type: "output",
      content: id === child ? "Review already started" : "Parent delegated review", created_at: time,
    }], page: { has_older: false } }
    else if (path.endsWith("/events")) json = { events: [], next_seq: 0 }
    else if (path.endsWith("/subscribe")) return route.fulfill({ contentType: "text/event-stream", body: ": ready\n\n" })
    else if (path.includes("/agent-iteration")) json = { requested: false, mode: "disabled" }
    else if (path.endsWith("/conversations/activity")) {
      const items = id === parent && url.searchParams.get("group") === "children" ? [{
        id: child, child_conversation_id: child, title: childDetail.title, status: stopped ? "cancelled" : "running",
        started_at: time, updated_at: time,
      }] : []
      json = { items, next: null, total: items.length }
    } else if (path.endsWith("/pending-inputs/1/promote") && request.method() === "PATCH") {
      assert.ok(path.includes(child), path)
      operations.push("guide")
      queued = false
      revision++
      json = { pending_input: { ...pending(), kind: "guided", run_id: run } }
    } else if (path.endsWith("/pending-inputs")) {
      json = { pending_inputs: id === child && queued ? [pending()] : [], admission: id === child ? admission() : undefined }
    } else if (path.endsWith("/send")) {
      const body = request.postDataJSON()
      assert.equal(body.conversation_id, child)
      assert.equal(body.content, "Additional review instruction")
      operations.push("queue")
      queued = true
      revision++
      json = { ...pending(), pending_id: 1, input_request_id: body.input_request_id, admission: admission() }
    } else if (path.endsWith("/stop-tree")) {
      assert.deepEqual(request.postDataJSON(), { conversation_id: parent })
      operations.push("tree-stop")
      stopped = true
      revision++
      json = { stopped_runs: 1 }
    }
    return json === undefined ? route.fallback() : route.fulfill({ json })
  })
  await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/chat/${parent}`)
  await page.getByText("Parent delegated review", { exact: true }).waitFor()
  const panel = page.locator("[data-session-panel]")
  const panelButton = page.getByRole("button", { name: "Session panel", exact: true })
  await panelButton.click()
  await panel.locator(`[data-child-conversation="${child}"]`).click()
  await page.locator("[data-subagent-heading]").getByRole("heading", { name: childDetail.title }).waitFor()
  await page.getByText("Review already started", { exact: true }).waitFor()
  assert.equal(new URL(page.url()).pathname, "/chat/" + child)
  await page.locator(`[data-row-key="session:${parent}"]`).waitFor()
  assert.equal(await page.locator(`[data-row-key="session:${child}"]`).count(), 0)
  await page.reload()
  await page.getByRole("button", { name: "Return to parent conversation", exact: true }).waitFor()
  await page.getByText("Review already started", { exact: true }).waitFor()
  assert.equal(new URL(page.url()).pathname, "/chat/" + child)
  assert.equal(await page.locator(`[data-row-key="session:${child}"]`).count(), 0)

  const composer = page.locator("textarea").first()
  await composer.fill("Additional review instruction")
  await composer.press("Enter")
  await page.getByRole("button", { name: "Guide with queued inputs", exact: true }).waitFor()
  const guidance = page.waitForResponse(response => response.request().method() === "PATCH" && response.url().endsWith("/pending-inputs/1/promote"))
  await page.getByRole("button", { name: "Promote to guided input", exact: true }).click()
  assert.ok((await guidance).ok())
  await page.getByRole("button", { name: "Return to parent conversation", exact: true }).click()
  await page.getByText("Parent delegated review", { exact: true }).waitFor()
  await panelButton.click()
  await panel.getByRole("button", { name: "Stop task tree", exact: true }).click()
  await page.getByText("Task tree stop requested", { exact: true }).waitFor()
  assert.deepEqual(operations, ["queue", "guide", "tree-stop"])
  assert.deepEqual(errors, [])
  console.log("Subagent navigation, reload, queue, guide and tree stop passed.")
} finally {
  await browser?.close()
  await server.close()
}
