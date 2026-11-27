import assert from "node:assert/strict"
import { existsSync } from "node:fs"
import { chromium } from "playwright-core"
import { createServer } from "vite"
import { installShellFixture } from "./shell-performance-fixture.mjs"

const executablePath = [process.env.CHROME_PATH, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/chromium"].find(path => path && existsSync(path))
const server = await createServer({ logLevel: "error", server: { host: "127.0.0.1", port: 0, watch: null, hmr: false } })
let browser
try {
  await server.listen()
  const root = "http://127.0.0.1:" + server.httpServer.address().port
  browser = await chromium.launch({ executablePath })
  const page = await browser.newPage({ viewport: { width: 1280, height: 850 } })
  const fixture = await installShellFixture(page, false)
  await page.addInitScript(() => localStorage.setItem("ineffable.ui.language", "en-US"))
  const alpha = { id: "alpha", title: "Alpha chat", status: "active", current_run: null }
  const beta = { id: "beta", title: "Beta chat", status: "active", current_run: { id: "beta-run", status: "failed", execution_epoch: 3, version: 4 } }
  const old = { id: "old", title: "From last year", status: "active", current_run: null }
  const list = [alpha, beta]
  const updates = []
  const search = []
  let releaseSlow
  let slowStarted
  const slowGate = new Promise(resolve => { releaseSlow = resolve })
  const started = new Promise(resolve => { slowStarted = resolve })
  const hits = (rows, snippet = null) => rows.map(it => ({ ...it, archived: it.status === "archived", pinned: !!it.sidebar_pinned, snippet }))
  await page.route("**/gateway/v1/conversations/list*", route => route.fulfill({ json: { conversations: list } }))
  await page.route("**/gateway/v1/conversations/get*", route => {
    const id = new URL(route.request().url()).searchParams.get("conversation_id")
    return route.fulfill({ json: [...list, old].find(item => item.id === id) })
  })
  await page.route("**/gateway/v1/conversations/messages*", route => {
    const id = new URL(route.request().url()).searchParams.get("conversation_id")
    const messages = id === beta.id ? [{ id: "beta-input", conversation_id: id, message_seq: 1, role: "user",
      message_type: "input", content: "Read beta transcript", metadata_json: {}, created_at: "2026-10-01T00:00:00Z" }] : []
    return route.fulfill({ json: { messages, page: { has_older: false } } })
  })
  await page.route("**/gateway/v1/conversations/*/pending-inputs*", route => route.fulfill({ json: { pending_inputs: [] } }))
  await page.route("**/gateway/v1/conversations/*/sidebar", route => {
    const id = new URL(route.request().url()).pathname.split("/").at(-2)
    const action = route.request().postDataJSON()
    updates.push([id, action])
    const item = list.find(it => it.id === id)
    if (action.action === "read") Object.assign(item, { read_run_id: action.run_id, read_execution_epoch: action.execution_epoch })
    if (action.action === "pin") item.sidebar_pinned = action.pinned
    if (action.action === "restore") item.status = "active"
    return route.fulfill({ json: { ok: true } })
  })
  await page.route("**/gateway/v1/conversations/rename", route => {
    const { conversation_id, title } = route.request().postDataJSON()
    const item = list.find(it => it.id === conversation_id)
    item.title = title
    return route.fulfill({ json: item })
  })
  await page.route("**/gateway/v1/conversations/archive", route => {
    const item = list.find(it => it.id === route.request().postDataJSON().conversation_id)
    item.status = "archived"
    return route.fulfill({ json: item })
  })
  await page.route("**/gateway/v1/conversations/search", async route => {
    const { query, cursor, archived } = route.request().postDataJSON()
    search.push([query, archived, cursor])
    if (query === "slow") { slowStarted(); await slowGate }
    const matches = archived ? hits(list.filter(it => it.status === "archived")) :
      query === "phrase" && !cursor ? hits([old], "A phrase inside the message") : []
    await route.fulfill({ json: { matches, next_cursor: query === "phrase" && !cursor ? "next" : null } }).catch(() => {})
  })
  await page.goto(root + "/chat/alpha")
  const nav = page.getByRole("navigation", { name: "Conversations", exact: true })
  const item = title => nav.getByRole("treeitem").filter({ hasText: title })
  const betaRow = () => item(beta.title)
  const menuAction = name => page.getByRole("menuitem", { name, exact: true }).click()
  const rightClick = async () => { await betaRow().click({ button: "right" }); await page.getByRole("menu").waitFor() }
  await betaRow().waitFor()
  await betaRow().hover()
  await betaRow().getByRole("button", { name: /actions/i }).click()
  await menuAction("Pin session")
  await page.waitForFunction(() => document.querySelector('[data-dsh-session-list] [role=treeitem]')?.textContent.includes("Beta chat"))
  assert.equal(new URL(page.url()).pathname,"/chat/alpha")
  await betaRow().focus()
  await page.keyboard.press("Shift+F10")
  await Promise.all([page.waitForResponse(response => response.url().endsWith("/beta/sidebar")), menuAction("Mark as read")])
  assert.deepEqual(updates.at(-1), ["beta", { action: "read", run_id: "beta-run", execution_epoch: 3 }])
  await rightClick()
  assert.equal(await page.getByRole("menuitem", { name: "Mark as read" }).count(), 0)
  await menuAction("Rename")
  const dialog = page.getByRole("dialog")
  await dialog.getByRole("textbox").fill("Renamed beta")
  await dialog.getByRole("button", { name: /save/i }).click()
  await item("Renamed beta").waitFor()
  await rightClick()
  await menuAction("Archive session")
  await betaRow().waitFor({ state: "detached" })
  await nav.getByRole("button", { name: "View options" }).click()
  await menuAction("Archived only")
  await betaRow().waitFor()
  await rightClick()
  await menuAction("Unarchive session")
  await betaRow().waitFor({ state: "detached" })
  await nav.getByRole("button", { name: "View options" }).click()
  await menuAction("Hide archived")
  await nav.getByRole("button", { name: /Search conversations/i }).click()
  const input = nav.getByRole("searchbox")
  await input.fill("slow")
  await started
  await input.fill("phrase")
  await item("A phrase inside the message").waitFor()
  releaseSlow()
  await nav.getByRole("button", { name: "Load more" }).click()
  await nav.getByRole("button", { name: "Load more" }).waitFor({ state: "detached" })
  assert.ok(search.some(([q, , cursor]) => q === "phrase" && cursor === "next"))
  await item("From last year").click()
  await page.waitForURL(root + "/chat/old")
  await item("From last year").waitFor()
  await betaRow().click()
  await page.getByText("Read beta transcript", { exact: true }).waitFor()
  await page.getByRole("button", { name: "Plugins", exact: true }).first().click()
  await page.waitForURL(root + "/plugins")
  beta.current_run = { ...beta.current_run, execution_epoch: 4, version: 5 }
  await nav.getByRole("button", { name: "View options" }).click()
  await Promise.all([page.waitForResponse(r => r.url().includes("/conversations/list")), menuAction("Refresh")])
  await rightClick()
  await page.getByRole("menuitem", { name: "Mark as read" }).waitFor()
  assert.ok(!updates.some(([, value]) => value.action === "read" && value.execution_epoch === 4))
  await page.keyboard.press("Escape")
  const nextReceipt = page.waitForRequest(r => r.url().endsWith("/beta/sidebar") && r.postDataJSON().action === "read")
  await betaRow().click()
  assert.deepEqual((await nextReceipt).postDataJSON(), { action: "read", run_id: "beta-run", execution_epoch: 4 })
  assert.deepEqual(fixture.errors, [])
  console.log("Sidebar: hover, keyboard, unread epoch, pin, rename, archive/restore, paged body search, stale query and old-session navigation passed")
} finally { await browser?.close(); await server.close() }
