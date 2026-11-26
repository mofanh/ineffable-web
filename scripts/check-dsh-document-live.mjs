// Exercise the document and navigation contracts against a disposable, authenticated Gateway.
import assert from "node:assert/strict"
import { checkDocumentAccess } from "./check-dsh-document-access.mjs"
import { randomUUID } from "node:crypto"
import { existsSync } from "node:fs"
import { chromium } from "playwright-core"

const base = new URL(process.env.WORKBENCH_SMOKE_URL).origin
const executablePath = [process.env.CHROME_PATH, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/chromium"].find(path => path && existsSync(path))
const browser = await chromium.launch({ executablePath, headless: true })
try {
  const page = await browser.newPage({ viewport: { width: 1580, height: 930 } })
  const errors = [], sends = [], remoteImages = [], crossSpaceReads = []
  const crossSpace = randomUUID()
  page.on("pageerror", error => errors.push(error.message))
  page.on("request", request => {
    if (request.url().includes("/gateway/") && (request.url().includes(crossSpace) || request.headers()["x-workspace-id"] === crossSpace)) crossSpaceReads.push(request.url())
    if (new URL(request.url()).pathname.endsWith("/conversations/send")) sends.push(request)
  })
  await page.route("https://example.invalid/tracker.png", route => { remoteImages.push(route.request().url()); return route.abort() })
  await page.addInitScript(() => localStorage.setItem("ineffable.ui.language", "en-US"))
  await page.goto(base + "/login")
  await page.locator("input[type=email]").fill(process.env.WORKBENCH_SMOKE_OWNER_EMAIL)
  await page.locator("input[type=password]").fill(process.env.WORKBENCH_SMOKE_OWNER_PASSWORD)
  const login = page.waitForResponse(r => r.url().endsWith("/gateway/v1/auth/login"))
  await page.locator("button[type=submit]").click()
  const { tokens } = await (await login).json()
  await page.locator("[data-slot=dsh-workbench]").waitFor()
  const gateway = base + "/gateway/v1/"
  const headers = { Authorization: "Bearer " + tokens.access_token }
  const spaces = await (await page.request.get(gateway + "workspaces/list", { headers })).json()
  const space = spaces.workspaces.find(item => item.workspace_type === "personal").id
  async function create(path, data) {
    const response = await page.request.post(gateway + path, { headers, data })
    assert.ok(response.ok(), path + " " + response.status())
    return response.json()
  }
  const id = randomUUID().slice(0, 8)
  const a = await create("conversations/create", { title: "Documents A " + id })
  const b = await create("conversations/create", { title: "Documents B " + id })
  const file = (name, content) => create("workspaces/" + space + "/files", { name, content, mime_type: "text/markdown" })
  const other = await file("other-" + id + ".md", "# Other document")
  const name = "review-" + id + ".md"
  const initial = await file(name, "# First document\n\n[Other](" + other.object.name + ")\n\n![Network image][tracking]\n\n[tracking]: https://example.invalid/tracker.png\n\n![Other space][space]\n\n[space]: workspace://" + crossSpace + "/" + randomUUID() + "/" + randomUUID() + "\n\n![Network shorthand][protocol]\n\n[protocol]: //example.invalid/tracker.png")
  const current = base + "/workspace/" + space + "/objects/" + initial.object.id
  const pinned = current + "?version=" + initial.version.id
  const dock = page.locator("[data-slot=resource-dock]")
  await page.reload()
  async function select(conversation) {
    await page.getByText(conversation.title, { exact: true }).first().click()
    await page.waitForFunction(id => window.history.state?.usr?.ineffableResourceOwner?.conversation === id, conversation.id)
  }
  await select(a)
  await page.goto(pinned)
  await dock.getByRole("heading", { name: "First document" }).waitFor()
  await dock.getByRole("link", { name: "Network image" }).waitFor()
  await dock.getByRole("link", { name: "Network shorthand" }).waitFor()
  await dock.getByRole("button", { name: "Other space" }).waitFor()
  assert.equal(await dock.locator("img[src*='tracker.png']").count(), 0)
  await dock.getByRole("button", { name: "Add to conversation" }).click()
  const ref = page.locator("[data-slot=chat-workbench] a").filter({ hasText: name })
  assert.equal(new URL(await ref.getAttribute("href"), base).href, pinned)
  await dock.getByRole("button", { name: "Other", exact: true }).click()
  await dock.getByRole("heading", { name: "Other document" }).waitFor()
  await select(b)
  await page.waitForURL("**/chat")
  assert.equal(await ref.count(), 0, "B starts with its own input")
  await page.goBack()
  await dock.getByRole("heading", { name: "First document" }).waitFor()
  assert.equal(await page.evaluate(() => window.history.state.usr.ineffableResourceOwner.conversation), a.id)
  assert.equal(new URL(await ref.getAttribute("href"), base).href, pinned, "A restores its own draft")
  await select(b)
  assert.equal(await dock.getByRole("heading", { name: "First document" }).count(), 0)
  await select(a)
  await dock.getByRole("link", { name: /open current/i }).click()
  await dock.getByRole("button", { name: "Edit file", exact: true }).click()
  const editor = dock.locator(".cm-content")
  await editor.fill("# Unsaved revision")
  const tabs = page.locator("[data-dockkit-tab]")
  const pinnedStat = url => url.pathname.endsWith("/stat") && url.searchParams.get("version_id") === initial.version.id
  const gone = route => route.fulfill({ status: 410, json: { error: "Historical bytes purged" } })
  await page.route(pinnedStat, gone)
  await ref.click()
  await dock.getByRole("button", { name: "Retry", exact: true }).waitFor()
  await page.unroute(pinnedStat, gone)
  await tabs.getByText(name, { exact: true }).first().click()
  await editor.waitFor()
  assert.match(await editor.innerText(), /Unsaved revision/, "an inaccessible fixed version must preserve the authorized live draft")
  const update = await page.request.patch(gateway + "workspace-objects/" + initial.object.id + "/content", {
    headers: { ...headers, "X-Workspace-Id": space },
    data: { content: "# Concurrent revision", expected_version_id: initial.version.id, mime_type: "text/markdown" },
  })
  assert.ok(update.ok())
  const conflict = page.waitForResponse(r => r.request().method() === "PATCH" && r.url().includes(initial.object.id))
  await dock.getByRole("button", { name: "Save", exact: true }).click()
  assert.equal((await conflict).status(), 409)
  assert.match(await editor.innerText(), /Unsaved revision/)
  await dock.getByRole("button", { name: /reload/i }).first().click()
  await page.getByRole("alertdialog").getByRole("button", { name: /reload/i }).click()
  await page.waitForFunction(() => document.querySelector(".cm-content")?.textContent.includes("Concurrent revision"))
  assert.doesNotMatch(await editor.innerText(), /Unsaved revision/)
  // Restore a saved DSH comparison with two views on the same live document.
  await page.evaluate(({ conversation, resource }) => {
    const key = Object.keys(localStorage).find(key => key.startsWith("dsh.sidebar-right.v1.") && key.endsWith(conversation))
    const saved = JSON.parse(localStorage.getItem(key))
    const surface = Object.values(saved.bySession)[0]
    const layout = surface.layout
    const first = layout.nodes[layout.rootId]
    const tab = Object.values(layout.tabs).find(tab => tab.contentId === resource)
    const second = "pane" + ++surface.minted
    const copy = "tab" + ++surface.minted
    const root = "split" + ++surface.minted
    first.activeTabId = tab.id
    layout.tabs[copy] = { ...tab, id: copy }
    layout.nodes[second] = { kind: "pane", host: "dock", id: second, tabs: [copy], activeTabId: copy }
    layout.nodes[root] = { kind: "split", id: root, axis: "row", children: [first.id, second], sizes: [0.5, 0.5] }
    layout.rootId = root
    layout.mode = "fullscreen"
    localStorage.setItem(key, JSON.stringify(saved))
  }, { conversation: a.id, resource: "dsh-resource://workspace-file/" + space + "/" + initial.object.id })
  await page.reload()
  const panes = dock.locator("[data-dockkit-pane]")
  await panes.nth(1).getByRole("heading", { name: "Concurrent revision" }).waitFor()
  await panes.first().getByRole("button", { name: "Edit file", exact: true }).click()
  await panes.nth(1).locator(".cm-content").fill("# Draft at confirmation")
  const version = (await update.json()).version.id
  const latest = await page.request.patch(gateway + "workspace-objects/" + initial.object.id + "/content", {
    headers: { ...headers, "X-Workspace-Id": space },
    data: { content: "# Server changed again", expected_version_id: version, mime_type: "text/markdown" },
  })
  assert.ok(latest.ok())
  const savedConflict = page.waitForResponse(r => r.request().method() === "PATCH" && r.url().includes(initial.object.id))
  await panes.first().getByRole("button", { name: "Save", exact: true }).click()
  assert.equal((await savedConflict).status(), 409)
  const body = url => !url.searchParams.has("version_id") && (
    url.pathname === "/gateway/v1/workspace-objects/" + initial.object.id ||
    (url.pathname === "/workbench/v1/workspace/stat" && url.searchParams.get("object_id") === initial.object.id)
  )
  let started, release
  const reading = new Promise(resolve => { started = resolve })
  const resume = new Promise(resolve => { release = resolve })
  const hold = async route => { started(); await resume; await route.continue() }
  await page.route(body, hold)
  await panes.first().getByRole("button", { name: /reload/i }).first().click()
  await page.getByRole("alertdialog").getByRole("button", { name: /reload/i }).click()
  await Promise.race([reading, new Promise((_, reject) => { const timer = setTimeout(() => reject(Error("discard did not read the latest version")), 15000); timer.unref() })])
  await panes.nth(1).locator(".cm-content").fill("# Typed after confirmation")
  const returned = page.waitForResponse(r => body(new URL(r.url())))
  release()
  await returned
  await page.unroute(body, hold)
  await panes.first().locator(".cm-content").waitFor()
  for (const pane of await panes.all()) assert.match(await pane.locator(".cm-content").innerText(), /Typed after confirmation/)
  // Typing back the exact clean baseline still supersedes a discard already in flight.
  await panes.first().getByRole("button", { name: /reload/i }).first().click()
  let baselineRead, allowRead
  const waiting = new Promise(resolve => { baselineRead = resolve })
  const allow = new Promise(resolve => { allowRead = resolve })
  const holdClean = async route => { baselineRead(); await allow; await route.continue() }
  await page.route(body, holdClean)
  await page.getByRole("alertdialog").getByRole("button", { name: /reload/i }).click()
  await Promise.race([waiting, new Promise((_, reject) => { const timer = setTimeout(() => reject(Error("second discard did not read metadata")), 15000); timer.unref() })])
  await panes.nth(1).locator(".cm-content").fill("# Concurrent revision")
  const baselineResponse = page.waitForResponse(r => body(new URL(r.url())))
  allowRead()
  await baselineResponse
  await page.unroute(body, holdClean)
  await panes.first().locator(".cm-content").waitFor()
  for (const pane of await panes.all()) assert.match(await pane.locator(".cm-content").innerText(), /Concurrent revision/)
  const deletion = await page.request.delete(gateway + "workspace-objects/" + initial.object.id, { headers: { ...headers, "X-Workspace-Id": space } })
  assert.ok(deletion.ok())
  await page.evaluate(() => window.dispatchEvent(new Event("focus")))
  await page.waitForFunction(() => !document.querySelector(".cm-content"))
  assert.equal(await dock.getByText("Concurrent revision", { exact: false }).count(), 0)
  assert.equal(await tabs.filter({ hasText: name }).count(), 0, "object denial clears both active and background tab labels")
  await checkDocumentAccess({ page, gateway, headers, space, conversation: a, file, id, dock })
  assert.deepEqual(crossSpaceReads, [])
  assert.deepEqual(remoteImages, [])
  assert.deepEqual(sends, [])
  assert.deepEqual(errors, [])
  console.log("Authorized Markdown, exact-version drafts, conversation history, concurrent discard in two panes and revoked content passed.")
} finally {
  await browser.close()
}
