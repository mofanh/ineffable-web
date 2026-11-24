// Exercise the document and navigation contracts against a disposable, authenticated Gateway.
import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { existsSync } from "node:fs"
import { chromium } from "playwright-core"

const base = new URL(process.env.WORKBENCH_SMOKE_URL).origin
const executablePath = [process.env.CHROME_PATH, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/chromium"].find(path => path && existsSync(path))
const browser = await chromium.launch({ executablePath, headless: true })
try {
  const page = await browser.newPage({ viewport: { width: 1580, height: 930 } })
  const errors = [], sends = [], remoteImages = []
  page.on("pageerror", error => errors.push(error.message))
  page.on("request", request => {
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
  const initial = await file(name, "# First document\n\n[Other](" + other.object.name + ")\n\n![Network image][tracking]\n\n[tracking]: https://example.invalid/tracker.png")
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
  assert.equal(await dock.locator("img[src*='tracker.png']").count(), 0)
  await dock.getByRole("button", { name: "Add to conversation" }).click()
  const ref = page.locator("[data-slot=chat-workbench] a").filter({ hasText: name })
  assert.equal(new URL(await ref.getAttribute("href"), base).href, pinned)
  await dock.getByRole("button", { name: "Other", exact: true }).click()
  await dock.getByRole("heading", { name: "Other document" }).waitFor()
  await select(b)
  await page.waitForURL("**/chat")
  await page.goBack()
  await dock.getByRole("heading", { name: "First document" }).waitFor()
  assert.equal(await page.evaluate(() => window.history.state.usr.ineffableResourceOwner.conversation), a.id)
  await select(b)
  assert.equal(await dock.getByRole("heading", { name: "First document" }).count(), 0)
  await select(a)
  await dock.getByRole("link", { name: /open current/i }).click()
  await dock.getByRole("button", { name: "Edit file", exact: true }).click()
  const editor = dock.locator(".cm-content")
  await editor.fill("# Unsaved revision")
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
  const deletion = await page.request.delete(gateway + "workspace-objects/" + initial.object.id, { headers: { ...headers, "X-Workspace-Id": space } })
  assert.ok(deletion.ok())
  await page.evaluate(() => window.dispatchEvent(new Event("focus")))
  await editor.waitFor({ state: "detached" })
  assert.equal(await dock.getByText("Concurrent revision", { exact: false }).count(), 0)
  assert.deepEqual(remoteImages, [])
  assert.deepEqual(sends, [])
  assert.deepEqual(errors, [])
  console.log("Authorized Markdown, exact-version drafts, conversation history, conflict discard and revoked content passed.")
} finally {
  await browser.close()
}
