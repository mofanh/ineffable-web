import assert from "node:assert/strict"
import { existsSync, realpathSync } from "node:fs"
import { chromium } from "playwright-core"
import { createServer } from "vite"
import { image, installShellFixture } from "./shell-performance-fixture.mjs"

const executablePath = [process.env.CHROME_PATH, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/chromium"]
  .find(path => path && existsSync(path))
assert.ok(executablePath, "Chrome required")
const parent = "ed22aa01-1111-4444-8888-012345678901"
const child = "ed22aa01-1111-4444-8888-012345678902"
const run = "ed22aa01-1111-4444-8888-012345678903"
const environment = "ed22aa01-1111-4444-8888-012345678904"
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
  const reads = []
  const versionReads = []
  let showReport = false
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
    parentDetail.subagent_activity = { running: stopped ? 0 : 1, queued: 0, attention: 0 }
    if (path.endsWith("/sandbox/environments")) json = {
      providers: [{ provider_id: "mac", display_name: "Review machine", status: "online" }],
      environments: [{ provider_id: "mac", environment_id: environment, status: "ready", environment_type: "local" }],
    }
    else if (path.endsWith("/conversations/capability-catalog")) json = {
      items: [{ key: { provider_id: "delegation-plugin/static", capability_id: "static_review" },
        provider_name: "Static review", model_tool_name: "static_review", name: "Static review",
        description: "Independent review", kind: "command_execution" }],
    }
    else if (path.endsWith("/workspace-objects/" + image.object_id)) {
      versionReads.push(url.searchParams.get("version_id"))
      return route.fallback()
    }
    else if (path.endsWith("/plugins/delegation")) json = {
      targets: [{ provider_id: "mac", online: true, supported: true }],
      plugins: [{ provider_id: "mac", plugin_id: "review", enabled: false, state: "installed",
        manifest_json: { package: { id: "review" }, tool_name: "review_code", display_name: "Review plugin" } }],
    }
    else if (path.endsWith("/sandbox/execution-requests/file")) {
      const body = request.postDataJSON()
      reads.push([body.environment_id, body.operation.operation, body.operation.path])
      json = { environment_id: environment, execution_session_id: "file-attempt" }
    }
    else if (path.endsWith("/sandbox/execution-sessions/file-attempt")) json = {
      environment_id: environment, execution_session_id: "file-attempt", status: "completed",
      metadata_json: { result: { kind: "read_file", content: "Verified output", metadata: { truncated: false } } },
    }
    else if (path.endsWith("/run-observations/access")) json = { allowed: false }
    else if (path.endsWith("/conversations/list")) json = { conversations: [parentDetail], has_more: false, working_directories: [] }
    else if (path.endsWith("/conversations/get")) json = id === child ? {
      ...childDetail, admission: admission(), current_run_id: run,
      current_run: stopped ? { ...currentRun, status: "cancelled", version: 2, lifecycle_seq: 2,
        is_live: false, is_streaming: false, accepts_guided_input: false } : currentRun,
    } : parentDetail
    else if (path.endsWith("/messages")) json = {
      latest_input_runtime_preference: id === child ? {
        canonical_seq: 1, model_profile_id: "model", sandbox_environment_id: environment,
      } : null,
      messages: showReport && id === parent ? [{
        id: "report", timeline_unit_id: "message:report", timeline_seq: 1, canonical_seq: 1, conversation_id: parent, message_seq: 1, role: "user", message_type: "input",
        content: "Completion receipt", created_at: time,
        metadata_json: { input_progress: { conversation_id: parent, message_id: "report", message_seq: 1,
          kind: "pre_input", phase: "accepted", run_id: run, run_state: "completed", execution_epoch: 1, run_version: 2, agent_report: {
            task_id: child, child_conversation_id: child, name: "Review materials", content: "Report body",
          } } },
      }, {
        id: "answer", timeline_seq: 2, canonical_seq: 2, timeline_unit_id: "run:" + run + ":anchor:2", conversation_id: parent, message_seq: 2, role: "assistant", message_type: "output",
        run_id: run, run_status: "completed", sandbox_environment_id: environment, created_at: time,
        metadata_json: { assistant_phase: "final_answer", transcript_segment: { id: run + ":1:1", turn: 1, execution_epoch: 1 } },
        content: "[Review file](/private/tmp/review.py) [Relative](tests/review.py) [Blocked](../outside.py) [Site](https://example.com/guide.py)" +
          " [Other sandbox](dsh-resource://sandbox-file/" + child + "/wrong.py)" +
          " [Delivered image](workspace://" + image.workspace_id + "/" + image.object_id + "/" + image.version_id + ")",
      }] : [{
      id: id + "-reply", conversation_id: id, message_seq: 1, role: "assistant", message_type: "output",
      content: id === child ? "Review already started" : "Parent delegated review", created_at: time,
    }], page: { has_older: false } }
    else if (path.endsWith("/events")) json = { events: [], next_seq: 0 }
    else if (path.endsWith("/subscribe")) return route.fulfill({ contentType: "text/event-stream", body: ": ready\n\n" })
    else if (path.endsWith("/plugins/agent-evolution")) json = { eligible: false, iteration_requested: false, candidates: [] }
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
      assert.equal(body.model_profile_id, "model")
      assert.equal(body.sandbox.environment_id, environment)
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
  await page.locator(`[data-subagent-activity="${parent}"]`).waitFor()
  const panel = page.locator("[data-session-panel]")
  const panelButton = page.getByRole("button", { name: "Session panel", exact: true })
  await panelButton.click()
  await panel.getByRole("button", { name: "Open child conversation in sidebar" }).click()
  await page.getByText("Review already started", { exact: true }).first().waitFor()
  assert.equal(new URL(page.url()).pathname, "/chat/" + parent)
  await page.reload()
  await page.getByText("Parent delegated review", { exact: true }).waitFor()
  await panelButton.click()
  await panel.locator(`[data-child-conversation="${child}"]`).click()
  await page.locator("[data-subagent-heading]").getByRole("heading", { name: childDetail.title }).waitFor()
  await page.getByText("Review already started", { exact: true }).first().waitFor()
  assert.equal(new URL(page.url()).pathname, "/chat/" + child)
  await page.locator(`[data-row-key="session:${parent}"]`).waitFor()
  assert.equal(await page.locator(`[data-row-key="session:${child}"]`).count(), 0)
  await page.reload()
  await page.getByRole("button", { name: "Return to parent conversation", exact: true }).waitFor()
  await page.getByText("Review already started", { exact: true }).first().waitFor()
  assert.equal(new URL(page.url()).pathname, "/chat/" + child)
  assert.equal(await page.locator(`[data-row-key="session:${child}"]`).count(), 0)

  await page.getByRole("button", { name: "Run settings", exact: true }).click()
  await page.locator("[data-delegation-availability]").getByText("Disabled for this account").waitFor()
  await page.locator("[data-delegation-availability]").getByText("Static review").waitFor()
  await page.keyboard.press("Escape")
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
  showReport = true
  await page.reload()
  const report = page.locator(`[data-agent-report="${child}"]`)
  await page.getByRole("link", { name: "Review file" }).waitFor()
  const summary = page.locator("[data-chat-turn-summary][aria-expanded=false]")
  await summary.first().click()
  await page.locator("[data-chat-process-toggle]:not([data-chat-turn-summary])[aria-expanded=false]").first().click()
  await report.locator("summary").click()
  await report.getByRole("button", { name: "Open child conversation in sidebar" }).click()
  await page.getByText("Review already started", { exact: true }).first().waitFor()
  assert.equal(new URL(page.url()).pathname, "/chat/" + parent)
  assert.equal(await page.getByRole("link", { name: "Site" }).getAttribute("href"), "https://example.com/guide.py")
  await Promise.all([
    page.waitForResponse(response => response.url().includes(image.object_id) && response.url().includes("version_id=")),
    page.getByRole("link", { name: "Delivered image" }).click(),
  ])
  assert.ok(versionReads.length && versionReads.every(id => id === image.version_id))
  await page.getByRole("link", { name: "Other sandbox" }).click()
  assert.equal(await page.getByRole("alertdialog").count(), 0)
  await page.getByRole("link", { name: "Blocked" }).click()
  assert.equal(await page.getByRole("alertdialog").count(), 0)
  await page.getByRole("link", { name: "Relative" }).click()
  const dialog = page.getByRole("alertdialog")
  await dialog.getByText(/tests\/review.py/).waitFor()
  await page.keyboard.press("Escape")
  await page.getByRole("link", { name: "Review file" }).click()
  await dialog.getByText(/private\/tmp\/review.py/).waitFor()
  await dialog.getByText(/Review machine/).waitFor()
  assert.deepEqual(reads, [])
  await dialog.getByRole("button", { name: "Open file" }).click()
  await page.getByText("Verified output").first().waitFor()
  assert.deepEqual(reads, [[environment, "read_file", "/private/tmp/review.py"]])
  assert.equal(new URL(page.url()).pathname, "/chat/" + parent)
  // A confirmation displayed for this turn cannot follow a history navigation.
  await page.getByRole("link", { name: "Relative" }).click()
  await dialog.getByText(/tests\/review.py/).waitFor()
  await page.evaluate(id => {
    window.history.pushState({}, "", "/chat/" + id)
    window.dispatchEvent(new PopStateEvent("popstate"))
  }, child)
  await page.locator("[data-subagent-heading]").waitFor()
  await dialog.getByRole("button", { name: "Open file" }).click()
  await dialog.waitFor({ state: "hidden" })
  assert.deepEqual(reads, [[environment, "read_file", "/private/tmp/review.py"]])
  assert.deepEqual(errors, [])
  console.log("Subagent activity, sidebar, inherited runtime, plugin availability, queue, guide, stop, report and file delivery passed.")
} finally {
  await browser?.close()
  await server.close()
}
