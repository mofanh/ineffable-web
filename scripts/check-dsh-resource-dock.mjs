import { openVersion } from "./workbench-resource-browser.mjs"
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
  await page.route("**/gateway/v1/conversations/messages?*", route => route.fulfill({ json: { messages: [], next_seq: 0, page: { has_older: false } } }))
  await page.route("**/gateway/v1/conversations/events?*", route => route.fulfill({ json: { events: [], next_seq: 0 } }))
  await page.route("**/gateway/v1/conversations/*/pending-inputs*", route => route.fulfill({ json: { pending_inputs: [] } }))
  await page.route("**/gateway/v1/conversations/run-observations/access?*", route => route.fulfill({ json: { allowed: false } }))
  await page.route("**/gateway/v1/plugins/agent-evolution?*", route => route.fulfill({ json: { eligible: false, iteration_requested: false, candidates: [] } }))
  await page.route("**/workbench/v1/session/history*", route => route.fulfill({ json: { messages: [], display_entries: [], has_more: false } }))
  await page.route("**/workbench/v1/session/follow*", route => route.fulfill({ json: { messages: [], has_more: false, timeline: [], conversation: conversations[0] } }))
  await page.route("**/gateway/v1/sandbox/environments*", route => route.fulfill({ json: { providers: [{ provider_id: "p", display_name: "Test machine", status: "online" }], environments: [{ provider_id: "p", environment_id: "e", environment_type: "local", status: "online" }] } }))
  const objectId = "20000000-0000-4000-8000-000000000088"
  const current = "30000000-0000-4000-8000-000000000089"
  const delivered = "30000000-0000-4000-8000-000000000088"
  const object = { id: objectId, workspace_id: team, current_version_id: current, name: "weekly.md", path: "reports/weekly.md", kind: "file", mime_type: "text/markdown" }
  const paragraphs = Array.from({ length: 65 }, (_, index) => "## Section " + (index + 1) + "\n\nReview notes for this section.").join("\n\n")
  const jumpLink = "[Jump to delivered section](workspace://" + team + "/" + objectId + "/" + delivered + "#section-15)"
  const markdown = id => (id === delivered ? "# Delivered report" : "# Current report\n\n" + jumpLink) + "\n\n" + paragraphs
  const version = id => ({ id, object_id: objectId, version_no: id === current ? 2 : 1, size_bytes: Buffer.byteLength(markdown(id)), mime_type: "text/markdown" })
  const lookedUp = []
  await page.route(url => url.pathname === "/gateway/v1/workspace-objects/" + objectId || (url.pathname === "/workbench/v1/workspace/stat" && url.searchParams.get("object_id") === objectId), route => {
    const id = new URL(route.request().url()).searchParams.get("version_id") || current
    lookedUp.push(id)
    return route.fulfill({ json: { object, version: version(id) } })
  })
  await page.route(url => url.pathname.startsWith("/gateway/v1/workspace-object-versions/") || url.pathname === "/workbench/v1/workspace/content", route => {
    const url = new URL(route.request().url())
    const id = url.searchParams.get("version_id") ?? url.pathname.split("/").at(-2)
    return route.fulfill({ json: { object, version: version(id), content: markdown(id) } })
  })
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
  await page.waitForURL("**/chat/" + ids[0])
  await page.locator('[data-slot="workbench-conversation-header"]').getByRole("button", { name: "Resources", exact: true }).click()
  const strip = page.locator("[data-dockkit-strip]")
  await strip.getByRole("button", { name: "Hide resource", exact: true }).waitFor()
  const historyLength = await page.evaluate(() => history.length)
  const dock = page.locator('[data-slot="resource-dock"]')
  await dock.getByRole("button", { name: "Personal", exact: true }).waitFor()
  assert.equal(await page.locator('[data-slot="workspace-navigation"]').count(), 0)
  await openVersion(page, team, objectId, delivered)
  await dock.getByRole("heading", { name: "Delivered report" }).waitFor()
  const pathbar = dock.locator("[data-resource-pathbar]")
  const reader = dock.locator("[data-resource-scroll]")
  const deliveredTab = dock.locator("[data-dockkit-tab]").getByText("weekly.md · v1", { exact: true })
  const position = 640
  const assertReadingPosition = async offset => page.waitForFunction(expected => (
    document.querySelector("[data-resource-scroll]")?.scrollTop === expected
  ), offset)
  assert.equal(await pathbar.locator("[data-path-label]").getAttribute("title"), object.path)
  assert.equal(await pathbar.getByRole("button", { name: "Edit file", exact: true }).count(), 0)
  const pathbarTop = (await pathbar.boundingBox()).y
  assert.equal((await strip.boundingBox()).height, 38)
  assert.equal((await pathbar.boundingBox()).height, 38)
  await reader.evaluate((node, offset) => { node.scrollTop = offset }, position)
  await assertReadingPosition(position)
  assert.equal((await pathbar.boundingBox()).y, pathbarTop, "only the document scrolls under its fixed pathbar")
  await dock.getByRole("button", { name: /open current/i }).click()
  await dock.getByRole("heading", { name: "Current report" }).waitFor()
  await pathbar.getByRole("button", { name: "Edit file", exact: true }).waitFor()
  await assertReadingPosition(0)
  await deliveredTab.click()
  await dock.getByRole("heading", { name: "Delivered report" }).waitFor()
  await assertReadingPosition(position)

  const currentTab = dock.locator("[data-dockkit-tab]").getByText("weekly.md", { exact: true })
  await currentTab.click()
  await dock.getByRole("button", { name: "Jump to delivered section" }).click()
  await dock.getByRole("heading", { name: "Delivered report" }).waitFor()
  await page.waitForFunction(() => {
    const body = document.querySelector("[data-resource-scroll]")
    const heading = body?.querySelector('[data-anchor="section-15"]')
    return heading && Math.abs(heading.getBoundingClientRect().top - body.getBoundingClientRect().top) <= 1
  })
  const laterPosition = 2700
  await reader.evaluate((node, offset) => { node.scrollTop = offset }, laterPosition)
  await currentTab.click()
  await dock.getByRole("heading", { name: "Current report" }).waitFor()
  await deliveredTab.click()
  await dock.getByRole("heading", { name: "Delivered report" }).waitFor()
  await assertReadingPosition(laterPosition)
  const positionKey = await page.evaluate(({ version, offset }) => {
    const key = Object.keys(localStorage).find(name => {
      if (!name.startsWith("ineffable.read.")) return false
      const saved = JSON.parse(localStorage.getItem(name))
      return saved?.address?.endsWith("/" + version) && saved.offset === offset
    })
    if (key) localStorage.setItem(key, String(offset))
    return key
  }, { version: delivered, offset: laterPosition })
  assert.ok(positionKey, "a reading offset belongs to the selected version and tab")
  await page.reload()
  await dock.getByRole("heading", { name: "Delivered report" }).waitFor()
  await assertReadingPosition(laterPosition)
  assert.equal(await page.evaluate(key => JSON.parse(localStorage.getItem(key)).offset, positionKey), laterPosition)
  const refreshedPosition = 1450
  await Promise.all([
    page.waitForEvent("framenavigated", { predicate: frame => frame === page.mainFrame() }),
    reader.evaluate((node, offset) => {
      node.addEventListener("scrollend", event => event.stopImmediatePropagation(), { capture: true })
      node.scrollTop = offset
      window.location.reload()
    }, refreshedPosition),
  ])
  await dock.getByRole("heading", { name: "Delivered report" }).waitFor()
  await assertReadingPosition(refreshedPosition)
  const requestedVersion = page.waitForRequest(request => new URL(request.url()).searchParams.get("version_id") === delivered)
  await pathbar.getByRole("button", { name: "Refresh", exact: true }).click()
  await requestedVersion
  await assertReadingPosition(refreshedPosition)
  assert.ok(lookedUp.includes(delivered) && lookedUp.includes(current))
  assert.equal(await page.evaluate(() => history.length), historyLength)
  await pathbar.getByRole("button", { name: "Files", exact: true }).click()
  await dock.getByRole("button", { name: /^Test machine/ }).click()
  await dock.getByRole("button", { name: "report.md" }).click()
  await dock.getByText("Machine content", { exact: true }).waitFor()
  assert.equal(await pathbar.locator("[data-path-label]").getAttribute("title"), "/test/report.md")
  assert.equal(await reader.locator("[data-document-markdown]").count(), 1)
  assert.ok(reads >= 2)
  assert.equal(new URL(page.url()).pathname, "/chat/" + ids[0])
  assert.equal(await page.evaluate(() => history.length), historyLength)
  await openByText(conversations[1].title)
  await page.waitForURL("**/chat/" + ids[1])
  assert.equal(await page.getByText("Machine content").count(), 0)
  await page.goBack()
  await page.waitForURL("**/chat/" + ids[0])
  await dock.getByText("Machine content", { exact: true }).waitFor()
  await page.goForward()
  await page.waitForURL("**/chat/" + ids[1])
  await page.goBack()
  await page.waitForURL("**/chat/" + ids[0])
  await page.evaluate(id => localStorage.setItem("ineffable.chat.conversation_id", id), ids[1])
  await page.reload()
  await dock.getByText("Machine content", { exact: true }).waitFor()
  await openVersion(page, team, objectId, delivered)
  await dock.getByRole("heading", { name: "Delivered report" }).waitFor()
  await assertReadingPosition(refreshedPosition)
  await reader.evaluate((node, conversation) => {
    node.scrollTop = 3300
    window.dispatchEvent(new CustomEvent("ineffable:conversation-denied", {
      detail: { session: "fixture-session", conversation },
    }))
  }, ids[0])
  await dock.waitFor({ state: "detached" })
  assert.ok(await page.evaluate(key => localStorage.getItem(key) === null, positionKey),
    "a denied conversation must not recreate its cleared reading record during unmount")
  const retired = "cccccccc-0000-4000-8000-000000000009"
  const legacy = new URL("/workspace/" + workspace + "/objects/" + retired + "?version=" + team, page.url()).href
  await page.goto(legacy)
  await page.waitForURL(url => url.pathname.startsWith("/chat/"))
  assert.ok(!fixture.requests.some(r => r.path.includes(retired) && r.path.includes("/gateway/")))
  const blocked = "dddddddd-0000-4000-8000-000000000008"
  await page.route("**/gateway/v1/conversations/get?*"+blocked+"*", route => route.fulfill({ status: 404, json: { error: "Conversation not found" } }))
  await page.goto(new URL("/chat/" + blocked, page.url()).href)
  await page.getByRole("button", { name: "Retry" }).waitFor()
  assert.equal(await page.locator("[data-slot=chat-workbench]").isVisible(), false)
  assert.ok(!fixture.requests.some(r => /conversations\/(create|send)$/.test(r.path)))
  assert.deepEqual(fixture.errors, [])
  assert.ok(team !== workspace)
  console.log("DSH Files, versioned document anchors, reading position on reload and revocation, and session resource layouts passed.")
} finally { await browser.close(); await server.httpServer.close() }
