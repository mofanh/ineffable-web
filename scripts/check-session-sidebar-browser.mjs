import assert from "node:assert/strict"
import { existsSync } from "node:fs"
import { chromium } from "playwright-core"
import { createServer, preview } from "vite"
import { installShellFixture } from "./shell-performance-fixture.mjs"

const executablePath = [process.env.CHROME_PATH, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/chromium"].find(path => path && existsSync(path))
const production = process.argv.includes("--production")
const server = production
  ? await preview({ preview: { host: "127.0.0.1", port: 0 } })
  : await createServer({ logLevel: "error", server: { host: "127.0.0.1", port: 0, watch: null, hmr: false } })

function observeMotion() {
  const motion = window.sidebarMotion = { moves: [], exits: [], searches: [] }
  const animate = Element.prototype.animate
  Element.prototype.animate = function (keyframes, options) {
    if (this.dataset.rowKey && keyframes.some?.(frame => frame.transform)) motion.moves.push(this.dataset.rowKey)
    if (this.matches('[role="treeitem"]') && this.parentElement?.getAttribute("aria-hidden") === "true") {
      motion.exits.push({ inert: this.inert, title: this.textContent })
    }
    return animate.call(this, keyframes, options)
  }
  document.addEventListener("transitionrun", event => {
    if (event.propertyName === "max-width" && event.target.querySelector('input[role="searchbox"]')) {
      motion.searches.push(event.propertyName)
    }
  })
}

async function checkScrollHandoff(page, nav) {
  const scroller = page.locator("[data-sidebar-list-area]")
  await scroller.getByRole("treeitem").last().waitFor()
  const measures = () => scroller.evaluate(list => {
    const viewport = list.closest("[data-sidebar-scrollport]")
    const header = list.previousElementSibling
    return {
      outer: viewport.scrollTop, outerLimit: viewport.scrollHeight - viewport.clientHeight,
      inner: list.scrollTop, innerLimit: list.scrollHeight - list.clientHeight,
      headerGap: header.getBoundingClientRect().top - viewport.getBoundingClientRect().top,
      fits: list.closest('[data-slot="conversation-navigation"]').scrollWidth <=
        list.closest('[data-slot="conversation-navigation"]').clientWidth + 1,
    }
  })
  const initial = await measures()
  assert.ok(initial.outerLimit > 80 && initial.innerLimit > 350, JSON.stringify(initial))
  assert.ok(initial.fits, "sidebar fits even when the list displays a classic scrollbar")
  const thumb = () => scroller.evaluate(list => getComputedStyle(list, "::-webkit-scrollbar-thumb").backgroundColor)
  assert.equal(await scroller.evaluate(list => getComputedStyle(list, "::-webkit-scrollbar").width), "5px")
  assert.equal(await thumb(), "rgba(0, 0, 0, 0)", "the scrollbar is hidden before hover")
  const bounds = await scroller.boundingBox()
  await page.mouse.move(bounds.x + 50, bounds.y + 24)
  assert.notEqual(await thumb(), "rgba(0, 0, 0, 0)", "hovering the portaled rows reveals the scrollbar")
  await page.mouse.wheel(0, 60)
  await page.waitForFunction(() => document.querySelector("[data-sidebar-scrollport]").scrollTop >= 59)
  assert.equal((await measures()).inner, 0, "the panel entrances scroll away first")
  await page.mouse.wheel(0, initial.outerLimit)
  await page.waitForFunction(() => document.querySelector("[data-sidebar-list-area]").scrollTop > 0)
  const docked = await measures()
  assert.ok(Math.abs(docked.outer - docked.outerLimit) < 2 && Math.abs(docked.headerGap) < 2, JSON.stringify(docked))
  await page.mouse.wheel(0, docked.innerLimit)
  await page.waitForFunction(() => {
    const list = document.querySelector("[data-sidebar-list-area]")
    return list.scrollHeight - list.clientHeight - list.scrollTop < 2
  })
  const last = await scroller.getByRole("treeitem").last().boundingBox()
  const list = await scroller.boundingBox()
  const viewport = await page.locator("[data-sidebar-scrollport]").boundingBox()
  const visibleTop = Math.max(list.y, viewport.y)
  const visibleBottom = Math.min(list.y + list.height, viewport.y + viewport.height)
  assert.ok(last && last.y >= visibleTop - 1 && last.y + last.height <= visibleBottom + 1,
    "the last conversation fits in the visible scroller")
  await page.mouse.wheel(0, -60)
  await page.waitForFunction(inner => document.querySelector("[data-sidebar-list-area]").scrollTop < inner, docked.innerLimit)
  assert.ok(Math.abs((await measures()).outer - docked.outerLimit) < 2, "scrolling back moves the rows before the toolbar")
  const openSearch = nav.getByRole("button", { name: /Search conversations/i })
  await openSearch.click()
  await nav.getByRole("searchbox").fill("No matching conversation")
  await nav.getByRole("searchbox").press("Escape")
  assert.equal(await openSearch.evaluate(button => button === document.activeElement), true)
  assert.ok(Math.abs((await measures()).headerGap) < 2, "search keeps the toolbar docked")
  await page.mouse.move(bounds.x + 50, bounds.y + 24)
  await page.mouse.wheel(0, -(initial.outerLimit + initial.innerLimit))
  await page.waitForFunction(() => document.querySelector("[data-sidebar-scrollport]").scrollTop === 0)
  assert.equal((await measures()).inner, 0)
  await page.mouse.click(700, 100)
  await page.waitForFunction(() => {
    const list = document.querySelector("[data-sidebar-list-area]")
    return getComputedStyle(list, "::-webkit-scrollbar-thumb").backgroundColor === "rgba(0, 0, 0, 0)"
  })
}

function typography(locator) {
  return locator.evaluate(element => {
    const { fontFamily, fontSize, fontWeight, lineHeight } = getComputedStyle(element)
    return { fontFamily, fontSize, fontWeight, lineHeight }
  })
}

let browser
try {
  if (!production) await server.listen()
  const root = "http://127.0.0.1:" + server.httpServer.address().port
  browser = await chromium.launch({ executablePath, ignoreDefaultArgs: ["--hide-scrollbars"], args: ["--disable-features=OverlayScrollbar"] })
  const page = await browser.newPage({ viewport: { width: 1280, height: 850 } })
  const fixture = await installShellFixture(page, false)
  await page.addInitScript(() => localStorage.setItem("ineffable.ui.language", "en-US"))
  await page.addInitScript(observeMotion)
  const alpha = { id: "alpha", title: "Alpha chat", status: "active", current_run: null }
  const beta = { id: "beta", title: "Beta chat", status: "active", current_run: { id: "beta-run", status: "failed", execution_epoch: 3, version: 4 } }
  const old = { id: "old", title: "From last year", status: "active", current_run: { id: "old-run", status: "failed", execution_epoch: 2, version: 3 } }
  const list = [alpha, beta]
  const all = [alpha, beta, old]
  const updates = []
  const search = []
  let releaseSlow
  let slowStarted
  const slowGate = new Promise(resolve => { releaseSlow = resolve })
  const started = new Promise(resolve => { slowStarted = resolve })
  const hits = (rows, snippet = null) => rows.map(it => ({ ...it, archived: it.status === "archived", pinned: !!it.sidebar_pinned, snippet }))
  await page.route("**/gateway/v1/conversations/list*", route => route.fulfill({ json: { conversations: old.sidebar_pinned ? [old, ...list] : list } }))
  await page.route("**/gateway/v1/conversations/get*", route => {
    const id = new URL(route.request().url()).searchParams.get("conversation_id")
    return route.fulfill({ json: all.find(item => item.id === id) })
  })
  await page.route("**/gateway/v1/conversations/messages*", route => {
    const id = new URL(route.request().url()).searchParams.get("conversation_id")
    const messages = id === beta.id ? [{ id: "beta-input", conversation_id: id, message_seq: 1, role: "user",
      run_id: "beta-run", message_type: "input", content: "Read beta transcript", metadata_json: {}, created_at: "2026-10-01T00:00:00Z" }] : []
    return route.fulfill({ json: { messages, page: { has_older: false } } })
  })
  await page.route("**/gateway/v1/conversations/*/pending-inputs*", route => route.fulfill({ json: { pending_inputs: [] } }))
  await page.route("**/gateway/v1/conversations/*/sidebar", route => {
    const id = new URL(route.request().url()).pathname.split("/").at(-2)
    const action = route.request().postDataJSON()
    updates.push([id, action])
    const item = all.find(it => it.id === id)
    if (action.action === "read") Object.assign(item, { read_run_id: action.run_id, read_execution_epoch: action.execution_epoch })
    if (action.action === "unread") Object.assign(item, { read_run_id: null, read_execution_epoch: null })
    if (action.action === "pin") item.sidebar_pinned = action.pinned
    if (action.action === "restore") item.status = "active"
    return route.fulfill({ json: { ok: true } })
  })
  await page.route("**/gateway/v1/conversations/rename", route => {
    const { conversation_id, title } = route.request().postDataJSON()
    const item = all.find(it => it.id === conversation_id)
    item.title = title
    return route.fulfill({ json: item })
  })
  await page.route("**/gateway/v1/conversations/archive", route => {
    const item = all.find(it => it.id === route.request().postDataJSON().conversation_id)
    item.status = "archived"
    return route.fulfill({ json: item })
  })
  await page.route("**/gateway/v1/conversations/search", async route => {
    const { query, cursor, archived } = route.request().postDataJSON()
    search.push([query, archived, cursor])
    if (query === "slow") { slowStarted(); await slowGate }
    const matches = archived ? hits(all.filter(it => it.status === "archived"), query ? "Archive excerpt" : null) :
      query === "phrase" && !cursor ? hits([old], "A phrase inside the message") : []
    await route.fulfill({ json: { matches, next_cursor: query === "phrase" && !cursor ? "next" : null } }).catch(() => {})
  })
  await page.goto(root + "/chat/new")
  const nav = page.getByRole("navigation", { name: "Conversations", exact: true })
  const item = title => nav.getByRole("treeitem").filter({ hasText: title })
  const betaRow = () => item(beta.title)
  const menuAction = name => page.getByRole("menuitem", { name, exact: true }).click()
  const rightClick = async () => { await betaRow().click({ button: "right" }); await page.getByRole("menu").waitFor() }
  await betaRow().waitFor()
  const titleType = await typography(item(beta.title).getByText(beta.title, { exact: true }))
  assert.match(titleType.fontFamily, /^-apple-system,.*PingFang SC.*Microsoft YaHei/, "the workbench inherits DSH's platform font stack")
  assert.deepEqual([titleType.fontSize, titleType.lineHeight, titleType.fontWeight], ["14px", "20px", "400"])
  const directoryTitle = nav.getByText("Working directories", { exact: true })
  assert.ok(await directoryTitle.evaluate(label => label.scrollWidth <= label.clientWidth + 1),
    "the default expanded sidebar leaves room for the full section title")
  const searchButton = nav.getByRole("button", { name: /Search conversations/i })
  const searchField = nav.locator('input[role="searchbox"]')
  const fieldBefore = await searchField.elementHandle()
  assert.equal(await searchField.isDisabled(), true)
  assert.equal(await page.evaluate(() => window.sidebarMotion.moves.length), 0, "no animation on the initial list load")
  await searchButton.click()
  await page.waitForFunction(() => window.sidebarMotion.searches.length === 1)
  assert.equal(await searchField.evaluate((field, original) => field === original && document.activeElement === field, fieldBefore), true)
  assert.deepEqual(await typography(searchField), { ...titleType, fontSize: "13px", lineHeight: "18px" })
  assert.equal(await nav.getByRole("button", { name: "View options" }).count(), 0)
  await searchField.dispatchEvent("keydown", { key: "Escape", isComposing: true, bubbles: true })
  assert.equal(await searchField.isEnabled(), true, "Escape in an IME session preserves the search")
  await searchField.press("ArrowDown")
  assert.equal(await item(alpha.title).evaluate(row => row === document.activeElement), true)
  await nav.getByRole("button", { name: "Clear search" }).press("Escape")
  assert.equal(await searchField.isDisabled(), true)
  assert.equal(await searchButton.evaluate(button => button === document.activeElement), true)
  const alphaTitle = item(alpha.title).getByText(alpha.title, { exact: true })
  await page.evaluate(({ title, search }) => {
    title.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 }))
    search.click()
  }, { title: await alphaTitle.elementHandle(), search: await searchButton.elementHandle() })
  await page.waitForTimeout(360)
  assert.equal(new URL(page.url()).pathname, "/chat/new", "opening search cancels a pending title click")
  assert.equal(await searchField.isEnabled(), true)
  await searchField.press("Escape")
  await searchButton.click()
  await alphaTitle.click()
  await page.waitForURL(root + "/chat/alpha")
  assert.equal(await searchField.isDisabled(), true, "clicking a title closes empty search and opens the conversation")
  await betaRow().getByText(beta.title, { exact: true }).dblclick()
  await page.getByRole("dialog").waitFor()
  assert.equal(new URL(page.url()).pathname,"/chat/alpha","renaming a background title keeps the current conversation")
  const platformShortcut = await page.evaluate(() => /Mac|iPhone|iPad/.test(navigator.platform) ? "Meta" : "Control")
  await page.keyboard.press(platformShortcut + "+Alt+N")
  await page.keyboard.press(platformShortcut + "+Alt+A")
  assert.equal(new URL(page.url()).pathname, "/chat/alpha", "an open modal owns the shortcut context")
  assert.equal(alpha.status, "active")
  await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click()
  await betaRow().hover()
  await betaRow().getByRole("button", { name: "Pin session", exact: true }).waitFor()
  await betaRow().getByRole("button", { name: "Archive session", exact: true }).waitFor()
  await betaRow().getByRole("button", { name: /actions/i }).click()
  const betaElement = await betaRow().elementHandle()
  await menuAction("Pin session")
  await page.waitForFunction(() => document.querySelector('[data-dsh-session-list] [data-row-key^="session:"]')?.textContent.includes("Beta chat"))
  await page.waitForFunction(() => window.sidebarMotion.moves.includes("session:beta"))
  assert.equal(await betaRow().evaluate((row, original) => row === original, betaElement), true, "reordering preserves the row's DOM")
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
  assert.equal(new URL(page.url()).pathname, "/chat/alpha", "archiving another conversation keeps the current view")
  assert.ok(await page.evaluate(() => window.sidebarMotion.exits.some(exit => exit.inert && exit.title.includes("Renamed beta"))))
  const viewOptions = nav.getByRole("button", { name: "View options" })
  await viewOptions.click()
  const triggerBounds = await viewOptions.boundingBox()
  const menuBounds = await page.getByRole("menu").boundingBox()
  assert.ok(menuBounds && Math.abs(menuBounds.x + menuBounds.width - triggerBounds.x - triggerBounds.width) < 2,
    "the options menu aligns with the trigger " + JSON.stringify({ menuBounds, triggerBounds }))
  assert.deepEqual(await typography(page.getByRole("menuitem", { name: "Archived only", exact: true })), {
    ...titleType, fontSize: "13px",
  }, "the portaled menu uses the workbench font")
  await menuAction("Show archived")
  await betaRow().waitFor()
  await item(alpha.title).waitFor()
  await betaRow().click()
  assert.equal(new URL(page.url()).pathname, "/chat/alpha", "archived rows stay read-only")
  await viewOptions.click()
  await menuAction("Archived only")
  await nav.getByRole("button", { name: /Search conversations/i }).click()
  await nav.getByRole("searchbox").fill("excerpt")
  await item("Archive excerpt").waitFor()
  await nav.getByRole("searchbox").press("Escape")
  await betaRow().waitFor()
  await rightClick()
  await menuAction("Unarchive session")
  await betaRow().waitFor({ state: "detached" })
  await nav.getByRole("button", { name: "View options" }).click()
  await menuAction("Hide archived")
  await page.goto(root + "/chat/new")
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
  const oldRow = () => item("From last year")
  await oldRow().hover()
  await oldRow().getByRole("button", { name: /actions/i }).click()
  await menuAction("Mark as read")
  assert.deepEqual(updates.at(-1), ["old", { action: "read", run_id: "old-run", execution_epoch: 2 }])
  await oldRow().click({ button: "right" })
  await menuAction("Pin session")
  await nav.getByRole("searchbox").press("Escape")
  await oldRow().waitFor()
  assert.equal(new URL(page.url()).pathname, "/chat/new")
  await oldRow().click()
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
  await page.getByRole("tab", { name: "Trajectory", exact: true }).click()
  beta.current_run = { ...beta.current_run, execution_epoch: 5, version: 6 }
  await nav.getByRole("button", { name: "View options" }).click()
  await Promise.all([page.waitForResponse(r => r.url().includes("/conversations/list")), menuAction("Refresh")])
  await rightClick()
  await page.getByRole("menuitem", { name: "Mark as read" }).waitFor()
  assert.ok(!updates.some(([, value]) => value.action === "read" && value.execution_epoch === 5))
  await page.keyboard.press("Escape")
  const fromDialogue = page.waitForRequest(r => r.url().endsWith("/beta/sidebar") && r.postDataJSON().execution_epoch === 5)
  await page.getByRole("tab", { name: /^(Dialogue|Conversation|Chat)$/ }).click()
  await fromDialogue
  await rightClick()
  await Promise.all([
    page.waitForResponse(response => response.url().endsWith("/beta/sidebar") && response.request().postDataJSON().action === "unread"),
    menuAction("Mark as unread"),
  ])
  await rightClick()
  await page.getByRole("menuitem", { name: "Mark as read" }).waitFor()
  assert.deepEqual(updates.at(-1), ["beta", { action: "unread", run_id: "beta-run", execution_epoch: 5 }])
  await page.keyboard.press("Escape")
  await page.emulateMedia({ reducedMotion: "reduce" })
  const beforeReduced = await page.evaluate(() => structuredClone(window.sidebarMotion))
  await searchButton.click()
  assert.equal(await searchField.evaluate(field => getComputedStyle(field).transitionDuration), "0s")
  await searchField.press("Escape")
  await rightClick()
  await menuAction("Unpin session")
  await betaRow().waitFor()
  await page.waitForFunction(() => {
    const order = Array.from(document.querySelectorAll("[data-row-key]"), row => row.dataset.rowKey)
    return order.indexOf("session:beta") > order.indexOf("session:alpha")
  })
  assert.deepEqual(await page.evaluate(() => window.sidebarMotion), beforeReduced, "reduced motion skips search and list animations")
  const cancelled = { id: "cancelled", title: "Cancelled chat", status: "active",
    current_run: { id: "cancelled-run", status: "cancelled", execution_epoch: 6, version: 7 },
    read_run_id: "cancelled-run", read_execution_epoch: 6 }
  list.push(cancelled)
  all.push(cancelled)
  await page.goto(root + "/chat/cancelled")
  const cancelledRow = item(cancelled.title)
  await cancelledRow.click({ button: "right" })
  await page.getByRole("menuitem", { name: "Mark as unread", exact: true }).waitFor()
  await page.keyboard.press("Escape")
  await page.getByRole("menu").waitFor({ state: "hidden" })
  await cancelledRow.focus()
  await Promise.all([
    page.waitForResponse(response => response.url().endsWith("/cancelled/sidebar") && response.request().postDataJSON().action === "unread"),
    page.keyboard.press(platformShortcut + "+Shift+U"),
  ])
  assert.deepEqual(updates.at(-1), ["cancelled", { action: "unread", run_id: "cancelled-run", execution_epoch: 6 }])

  const long = await browser.newPage({ viewport: { width: 1280, height: 660 } })
  await installShellFixture(long, false)
  const conversations = Array.from({ length: 60 }, (_, i) => ({ id: "chat-" + i, title: "Conversation " + i, status: "active" }))
  const older = { id: "earlier", title: "Earlier conversation", status: "active",
    current_run: { id: "earlier-run", status: "streaming", execution_epoch: 1, version: 1 } }
  const oldest = { id: "earliest", title: "Earliest conversation", status: "active" }
  const releaseEarlier = Promise.withResolvers()
  const readCursors = []
  await long.route("**/gateway/v1/conversations/list*", async route => {
    const query = new URL(route.request().url()).searchParams
    assert.equal(query.get("limit"), "100")
    const cursor = query.get("cursor")
    if (cursor) {
      readCursors.push(cursor)
      if (cursor === "previous-page") {
        await releaseEarlier.promise
        return route.fulfill({ json: { conversations: [older], has_more: true, has_more_active: true, next_cursor: "earliest-page" } })
      }
      assert.equal(cursor, "earliest-page", "automatic loading stops before the archive suffix")
      return route.fulfill({ json: { conversations: [oldest], has_more: true, has_more_active: false, next_cursor: "archived-page" } })
    }
    const observedIds = new Set(query.get("observed_ids")?.split(","))
    return route.fulfill({ json: { conversations, has_more: true, has_more_active: true, next_cursor: "previous-page",
      observed_conversations: [older, oldest].filter(row => observedIds.has(row.id)) } })
  })
  await long.route("**/gateway/v1/conversations/search", route => route.fulfill({ json: { matches: [], next_cursor: null } }))
  await long.goto(root + "/chat/new")
  const longNav = long.getByRole("navigation", { name: "Conversations", exact: true })
  const longRows = longNav.locator('[data-row-key^="session:"]')
  const more = longNav.getByRole("button", { name: /^Show \d+ more sessions$/ })
  await longNav.getByRole("button", { name: "Show 55 more sessions", exact: true }).waitFor()
  assert.equal(await longRows.count(), 5)
  await more.press("Enter")
  await longNav.getByRole("button", { name: "Show 50 more sessions", exact: true }).waitFor()
  assert.equal(await longRows.count(), 10)
  await longNav.getByRole("button", { name: /Search conversations/i }).click()
  const longSearch = longNav.getByRole("searchbox")
  await longSearch.fill("Conversation 59")
  await longNav.getByRole("treeitem").getByText("Conversation 59", { exact: true }).waitFor()
  await longSearch.press("Escape")
  assert.equal(await longRows.count(), 10, "search sees folded rows and preserves the browsing expansion")
  for (let count = 10; count < conversations.length; count += 5) await more.click()
  const less = longNav.getByRole("button", { name: "Show less", exact: true })
  assert.equal(await less.getAttribute("aria-expanded"), "true")
  assert.equal(await longRows.count(), conversations.length)
  await long.mouse.click(700, 100)
  await long.waitForFunction(() => {
    const list = document.querySelector("[data-sidebar-list-area]")
    return getComputedStyle(list, "::-webkit-scrollbar-thumb").backgroundColor === "rgba(0, 0, 0, 0)"
  })
  await long.locator("[data-sidebar-scrollport]").evaluate(viewport => { viewport.scrollTop = 0 })
  await long.locator("[data-sidebar-list-area]").evaluate(list => { list.scrollTop = 0 })
  await checkScrollHandoff(long, longNav)
  await less.click()
  assert.equal(await longRows.count(), 5)
  assert.equal(await longNav.getByRole("button", { name: "Load more conversations", exact: true }).count(), 0)
  assert.deepEqual(readCursors, ["previous-page"], "the first page remains interactive while an older page is in flight")
  releaseEarlier.resolve()
  const expandedCount = longNav.getByRole("button", { name: "Show 57 more sessions", exact: true })
  await expandedCount.waitFor()
  assert.deepEqual(readCursors, ["previous-page", "earliest-page"])
  older.current_run = { ...older.current_run, status: "cancelled", version: 2 }
  await longNav.getByRole("button", { name: "View options" }).click()
  await Promise.all([long.waitForResponse(response => new URL(response.url()).searchParams.get("observed_ids")?.split(",").includes(older.id)),
    long.getByRole("menuitem", { name: "Refresh", exact: true }).click()])
  await expandedCount.waitFor()
  await longNav.getByRole("button", { name: /Search conversations/i }).click()
  await longSearch.fill(older.title)
  await longNav.getByRole("treeitem").getByText(older.title, { exact: true }).click({ button: "right" })
  await long.getByRole("menuitem", { name: "Mark as read", exact: true }).waitFor()
  await long.close()

  const archiveRemainder = await browser.newPage({ viewport: { width: 1280, height: 850 } })
  const archiveFixture = await installShellFixture(archiveRemainder, false)
  const active = { id: "last-active", title: "Last active session", status: "active" }
  const archived = { id: "first-archive", title: "Recently archived", status: "archived" }
  const olderArchive = { id: "older-archive", title: "Older archived session", status: "archived" }
  let activeContinuation = "before-archive"
  let legacyListResponse = false
  let headRevision = 0
  const continuations = new Map()
  function holdPage(cursor, response) {
    const started = Promise.withResolvers()
    const release = Promise.withResolvers()
    const held = { started, release, response, reads: 0 }
    continuations.set(cursor, held)
    return { started: started.promise, get reads() { return held.reads }, async finish() {
      const delivered = archiveRemainder.waitForResponse(result => new URL(result.url()).searchParams.get("cursor") === cursor)
      release.resolve()
      await (await delivered).finished()
    } }
  }
  const lateSuccess = holdPage("before-archive", { json: {
    conversations: [{ id: "stale-active", title: "Stale active session", status: "active" }],
    has_more: true, has_more_active: true, next_cursor: "stale-cursor",
  } })
  await archiveRemainder.route("**/gateway/v1/conversations/list*", async route => {
    const params = new URL(route.request().url()).searchParams
    const cursor = params.get("cursor")
    if (cursor) {
      const held = continuations.get(cursor)
      assert.ok(held, "expected an active conversation continuation")
      held.reads++
      held.started.resolve()
      await held.release.promise
      return route.fulfill(held.response)
    }
    return route.fulfill({ json: {
      conversations: activeContinuation ? [active] : [active, archived],
      has_more: true,
      ...(legacyListResponse ? {} : { has_more_active: activeContinuation !== null }),
      next_cursor: activeContinuation ?? "archive-remainder",
    } })
  })
  await archiveRemainder.route("**/gateway/v1/conversations/search", route => {
    const { cursor, archived: archivedOnly } = route.request().postDataJSON()
    assert.equal(archivedOnly, true)
    return route.fulfill({ json: {
      matches: hits([cursor ? olderArchive : archived]), next_cursor: cursor ? null : "next-archive",
    } })
  })
  await archiveRemainder.goto(root + "/chat/new")
  const archiveNav = archiveRemainder.getByRole("navigation", { name: "Conversations", exact: true })
  const loadActive = archiveNav.getByRole("button", { name: "Load more conversations", exact: true })
  const archiveOptions = archiveNav.getByRole("button", { name: "View options" })
  async function refreshActivePage(cursor) {
    activeContinuation = cursor
    active.title = "Active session revision " + ++headRevision
    await archiveOptions.click()
    await archiveRemainder.getByRole("menuitem", { name: "Refresh", exact: true }).click()
    await archiveNav.getByText(active.title, { exact: true }).waitFor()
  }
  await lateSuccess.started
  assert.equal(await loadActive.count(), 0, "paging has no global button even with active pages to read")
  await refreshActivePage(null)
  await lateSuccess.finish()

  await archiveOptions.click()
  await archiveRemainder.getByRole("menuitem", { name: "Archived only", exact: true }).click()
  await archiveNav.getByText(archived.title, { exact: true }).waitFor()
  await archiveNav.getByRole("button", { name: "Load more", exact: true }).click()
  await archiveNav.getByText(olderArchive.title, { exact: true }).waitFor()
  await archiveOptions.click()
  await archiveRemainder.getByRole("menuitem", { name: "Hide archived", exact: true }).click()
  await archiveNav.getByText(active.title, { exact: true }).waitFor()
  assert.equal(await archiveNav.getByText("Stale active session", { exact: true }).count(), 0)
  assert.equal(await loadActive.count(), 0, "a late active page cannot reopen an exhausted list")

  const lateFailure = holdPage("late-failure", { status: 503, json: { error: "Obsolete page failed" } })
  const currentFailure = holdPage("current-failure", { status: 503, json: { error: "Current page failed" } })
  await refreshActivePage("late-failure")
  await lateFailure.started
  await refreshActivePage(null)
  await refreshActivePage("current-failure")
  await currentFailure.started
  await lateFailure.finish()
  await refreshActivePage("current-failure")
  await currentFailure.finish()
  await archiveRemainder.getByText("Current page failed", { exact: true }).waitFor()
  await archiveRemainder.waitForLoadState("networkidle")
  assert.equal(currentFailure.reads, 1, "an obsolete request cannot restart the current page and a failure stops the loop")
  assert.deepEqual(await archiveRemainder.evaluate(() => window.__shellNotifications.map(item => item.title)),
    ["Current page failed"], "only the current continuation can show an error")
  const recovered = { id: "recovered", title: "Read on manual refresh", status: "active" }
  const retry = holdPage("retry", { json: { conversations: [recovered], has_more: false } })
  await refreshActivePage("retry")
  await retry.started
  await retry.finish()
  await archiveNav.getByText(recovered.title, { exact: true }).waitFor()

  activeContinuation = null
  legacyListResponse = true
  await archiveRemainder.reload()
  await archiveNav.getByText(active.title, { exact: true }).waitFor()
  assert.equal(await loadActive.count(), 0, "a mixed page ending in archives proves older gateways have no active continuation")
  assert.deepEqual(archiveFixture.errors, [])
  await archiveRemainder.close()

  const restorePage = await browser.newPage({ viewport: { width: 1280, height: 850 } })
  const restoreFixture = await installShellFixture(restorePage, false)
  const recentActive = Array.from({ length: 200 }, (_, index) => ({
    id: "active-" + index, title: "Active conversation " + index, status: "active",
    updated_at: new Date(Date.UTC(2025, 0, 1, 0, -index)).toISOString(),
  }))
  const restoredDirectory = { id: "restored-directory", environment_id: "machine", path: "old", title: "Earlier project" }
  const oldArchive = { id: "old-archive", title: "Old archive outside loaded pages", status: "archived",
    working_directory_id: restoredDirectory.id, updated_at: "2020-01-01T00:00:00Z" }
  await restorePage.route("**/gateway/v1/conversations/list*", route => {
    const params = new URL(route.request().url()).searchParams
    const offset = Number(params.get("cursor") ?? params.get("offset"))
    const ordered = oldArchive.status === "archived" ? [...recentActive, archived, oldArchive] : [...recentActive, oldArchive, archived]
    const conversations = ordered.slice(offset, offset + 100)
    const lookahead = ordered[offset + 100]
    const observedIds = new Set(params.get("observed_ids")?.split(","))
    const observedConversations = ordered.filter(item => observedIds.has(item.id) && !conversations.includes(item))
    return route.fulfill({ json: {
      conversations, working_directories: [restoredDirectory],
      has_more: Boolean(lookahead), has_more_active: Boolean(lookahead && lookahead.status === "active"),
      next_cursor: lookahead ? String(offset + 100) : null, observed_conversations: observedConversations,
    } })
  })
  await restorePage.route("**/gateway/v1/conversations/search", route => {
    const { cursor, archived: archivedOnly } = route.request().postDataJSON()
    assert.equal(archivedOnly, true)
    const hasOldArchive = oldArchive.status === "archived"
    return route.fulfill({ json: {
      matches: hits(cursor && hasOldArchive ? [oldArchive] : [archived]),
      next_cursor: !cursor && hasOldArchive ? "older-archive" : null,
    } })
  })
  await restorePage.route("**/gateway/v1/conversations/old-archive/sidebar", route => {
    assert.deepEqual(route.request().postDataJSON(), { action: "restore" })
    oldArchive.status = "active"
    return route.fulfill({ json: { ok: true } })
  })
  await restorePage.route("**/gateway/v1/conversations/get*", route => {
    assert.equal(new URL(route.request().url()).searchParams.get("conversation_id"), oldArchive.id)
    assert.equal(oldArchive.status, "active")
    return route.fulfill({ json: oldArchive })
  })
  await restorePage.goto(root + "/chat/new")
  const restoreNav = restorePage.getByRole("navigation", { name: "Conversations", exact: true })
  const restoreOptions = restoreNav.getByRole("button", { name: "View options" })
  const restoreMore = restoreNav.getByRole("button", { name: "Load more conversations", exact: true })
  const restoreRow = restoreNav.getByRole("treeitem").getByText(oldArchive.title, { exact: true })
  await restoreNav.getByRole("button", { name: "Show 195 more sessions", exact: true }).waitFor()
  await restoreOptions.click()
  await restorePage.getByRole("menuitem", { name: "Archived only", exact: true }).click()
  await restoreNav.getByRole("button", { name: "Load more", exact: true }).click()
  await restoreRow.click({ button: "right" })
  await restorePage.getByRole("menuitem", { name: "Unarchive session", exact: true }).click()
  await restoreRow.waitFor({ state: "hidden" })
  await restoreOptions.click()
  await restorePage.getByRole("menuitem", { name: "Hide archived", exact: true }).click()
  await restoreRow.waitFor()
  assert.equal(await restoreMore.count(), 0, "restoring the last session makes it visible without reopening pagination")
  assert.deepEqual(restoreFixture.errors, [])
  await restorePage.close()

  const grouped = await browser.newPage({ viewport: { width: 1280, height: 850 } })
  const directoryFixture = await installShellFixture(grouped, false)
  await grouped.addInitScript(observeMotion)
  await grouped.addInitScript(() => localStorage.setItem("ineffable.chat.sandbox.new", "recent"))
  const rootDirectory = { id: "root", environment_id: "machine", path: ".", title: "Home machine", created_at: "2026-11-20T00:00:00Z" }
  const projectDirectory = { id: "project", environment_id: "machine", path: "project", title: "Project directory", created_at: "2026-11-20T00:00:00Z" }
  const directories = [rootDirectory, projectDirectory]
  const directoryConversations = [
    { id: "project-chat", title: "Project conversation", status: "active", working_directory_id: "project" },
    { id: "follow-up-chat", title: "Follow-up", status: "active", working_directory_id: "project" },
    { id: "default-chat", title: "Default conversation", status: "active" },
  ]
  await grouped.route("**/gateway/v1/conversations/list*", route =>
    route.fulfill({ json: { conversations: directoryConversations, working_directories: directories } }))
  await grouped.route("**/gateway/v1/sandbox/environments*", route => route.fulfill({ json: {
    environments: [
      { environment_id: "machine", provider_id: "provider", status: "ready", environment_type: "local" },
      { environment_id: "recent", provider_id: "recent-provider", status: "ready", environment_type: "local" },
    ],
    providers: [
      { provider_id: "provider", display_name: "Home machine", status: "online" },
      { provider_id: "recent-provider", display_name: "Recent machine", status: "online" },
    ],
  } }))
  await grouped.route("**/gateway/v1/conversations/preferences", route => route.fulfill({ json: {
    timezone: "UTC", version: 1, defaults_json: { model_profile_id: "model", sandbox: { environment_id: "recent" } },
  } }))
  await grouped.route("**/gateway/v1/conversations/get*", route => {
    const id = new URL(route.request().url()).searchParams.get("conversation_id")
    return route.fulfill({ json: directoryConversations.find(item => item.id === id) })
  })
  await grouped.route("**/gateway/v1/conversations/messages*", route => route.fulfill({ json: { messages: [], page: { has_older: false } } }))
  await grouped.route("**/gateway/v1/conversations/events*", route => route.fulfill({ json: { events: [], next_seq: 0 } }))
  await grouped.route("**/gateway/v1/conversations/*/pending-inputs*", route => route.fulfill({ json: { pending_inputs: [] } }))
  const paths = new Map()
  let createCount = 0
  let creationChecks = 0
  let rootHasProject = false
  await grouped.route("**/gateway/v1/sandbox/execution-requests/file", route => {
    const { environment_id, operation, replay_semantics, idempotency_key } = route.request().postDataJSON()
    assert.equal(environment_id, "machine")
    if (operation.operation === "create_dir") {
      createCount++
      assert.equal(idempotency_key.length > 0, true)
      assert.equal(replay_semantics, "no_replay")
      assert.equal(operation.path, "src/docs/demo")
      return route.fulfill({ json: { environment_id, execution_session_id: "folder-create" } })
    }
    assert.equal(operation.operation, "list_dir")
    const execution_session_id = "folder-" + paths.size
    paths.set(execution_session_id, operation.path)
    return route.fulfill({ json: { environment_id, execution_session_id } })
  })
  await grouped.route("**/gateway/v1/sandbox/execution-sessions/folder-*", route => {
    const execution_session_id = new URL(route.request().url()).pathname.split("/").at(-1)
    if (execution_session_id === "folder-create") {
      return route.fulfill({ json: {
        environment_id: "machine", execution_session_id,
        status: ++creationChecks === 1 ? "recoverable_disconnected" : "completed",
        metadata_json: { result: { kind: "create_dir", path: "src/docs/demo" } },
      } })
    }
    const path = paths.get(execution_session_id)
    const entries = path === "." ? [{ path: "/home/fixture/.home", name: ".home", is_dir: true, size_bytes: 0 }] : []
    if (rootHasProject && path === ".") entries.push(
      { path: "/home/fixture/src", name: "src", is_dir: true, size_bytes: 0 },
      { path: "/home/fixture/other", name: "other", is_dir: true, size_bytes: 0 },
      { path: "/home/fixture/notes.txt", name: "notes.txt", is_dir: false, size_bytes: 1 },
    )
    return route.fulfill({ json: {
      environment_id: "machine", execution_session_id, status: "completed",
      metadata_json: { result: { kind: "list_dir", entries } },
    } })
  })
  await grouped.route("**/gateway/v1/conversations/working-directories", route => {
    assert.deepEqual(route.request().postDataJSON(), { environment_id: "machine", path: "src", title: "src" })
    const directory = { id: "src", ...route.request().postDataJSON() }
    directories.push(directory)
    return route.fulfill({ json: directory })
  })
  await grouped.route("**/gateway/v1/conversations/working-directories/src", route => {
    if (route.request().method() === "PATCH") {
      directories.at(-1).title = route.request().postDataJSON().title
      return route.fulfill({ json: directories.at(-1) })
    }
    directories.pop()
    return route.fulfill({ json: { ok: true } })
  })
  await grouped.goto(root + "/chat/new")
  const groups = grouped.getByRole("navigation", { name: "Conversations", exact: true })
  const folder = name => groups.getByRole("treeitem", { name, exact: true })
  const firstRow = groups.locator('[data-row-key="session:project-chat"]')
  const secondRow = groups.locator('[data-row-key="session:follow-up-chat"]')
  const defaultFolder = groups.locator('[data-row-key="workspace:default"]')
  await defaultFolder.waitFor()
  const [sessionBounds, defaultBounds] = await Promise.all([secondRow.boundingBox(), defaultFolder.boundingBox()])
  assert.equal(defaultBounds.y - sessionBounds.y - sessionBounds.height, 4,
    "the last session in a directory is followed by only the DSH group margin")
  const projectFolder = groups.locator('[data-row-key="workspace:project"]')
  const folderColors = row => row.locator('svg[data-icon^="dsw-icon-folder-"]').evaluate(icon => {
    const reference = document.createElement("span")
    reference.style.color = "var(--dsw-alias-state-business-primary)"
    icon.parentElement.append(reference)
    const colors = { actual: getComputedStyle(icon).color, accent: getComputedStyle(reference).color }
    reference.remove()
    return colors
  })
  for (const row of [projectFolder, defaultFolder]) {
    const { actual, accent } = await folderColors(row)
    assert.equal(actual, accent, "every expanded directory uses the blue accent")
  }
  await projectFolder.click()
  assert.equal(await firstRow.count(), 0, "collapsed session rows leave the interactive list")
  assert.equal(await projectFolder.getAttribute("aria-expanded"), "false")
  await grouped.mouse.move(800, 100)
  const collapsed = await folderColors(projectFolder)
  assert.notEqual(collapsed.actual, collapsed.accent)
  await grouped.waitForFunction(() => window.sidebarMotion.moves.includes("workspace:default"))
  await grouped.waitForFunction(() => window.sidebarMotion.exits.some(exit => exit.inert && exit.title.includes("Project conversation")))
  await defaultFolder.evaluate(async row => { await Promise.allSettled(row.getAnimations().map(animation => animation.finished)) })
  await projectFolder.press("ArrowRight")
  await firstRow.waitFor()
  await grouped.waitForFunction(() => window.sidebarMotion.moves.filter(key => key === "workspace:default").length >= 2)
  await defaultFolder.press("ArrowLeft")
  await grouped.waitForFunction(() => window.sidebarMotion.exits.some(exit => exit.inert && exit.title.includes("Default conversation")))
  await defaultFolder.press("ArrowRight")
  await groups.locator('[data-row-key="session:default-chat"]').waitFor()

  await groups.getByRole("button", { name: "View options" }).click()
  await grouped.getByRole("menuitem", { name: "By directory tree", exact: true }).click()
  await grouped.emulateMedia({ reducedMotion: "reduce" })
  const motionBeforeReduced = await grouped.evaluate(() => window.sidebarMotion)
  await folder("Home machine").press("ArrowLeft")
  assert.equal(await folder("Project directory").count(), 0, "folding a directory hides its descendants")
  await folder("Home machine").press("ArrowRight")
  await groups.getByText("Project conversation", { exact: true }).waitFor()
  assert.deepEqual(await grouped.evaluate(() => window.sidebarMotion), motionBeforeReduced, "directory folding respects reduced motion")
  await grouped.emulateMedia({ reducedMotion: "no-preference" })
  const platformModifier = await grouped.evaluate(() => /Mac|iPhone|iPad/.test(navigator.platform) ? "Meta" : "Control")
  await grouped.keyboard.press(platformModifier + "+Alt+K")
  const groupSearch = groups.getByRole("searchbox")
  await groupSearch.waitFor()
  await grouped.waitForFunction(field => document.activeElement === field, await groupSearch.elementHandle())
  await groupSearch.press("Escape")
  await groups.getByRole("button", { name: "View options" }).click()
  await grouped.getByRole("menuitem", { name: "Manual", exact: true }).click()
  await secondRow.dragTo(firstRow, { targetPosition: { x: 40, y: 3 } })
  const manualOrder = () => Array.from(document.querySelectorAll('[data-row-key="session:project-chat"], [data-row-key="session:follow-up-chat"]'), row => row.dataset.rowKey).join() ===
    "session:follow-up-chat,session:project-chat"
  await grouped.waitForFunction(manualOrder)
  await grouped.reload()
  await grouped.waitForFunction(manualOrder)
  await groups.getByRole("button", { name: "Add working directory", exact: true }).click()
  const picker = grouped.getByRole("dialog", { name: "Add working directory" })
  const address = picker.getByRole("textbox", { name: "Directory path" })
  const hiddenFolder = picker.getByRole("button", { name: ".home", exact: true })
  await picker.getByRole("button", { name: "Show hidden folders in this directory" }).waitFor()
  assert.equal(await hiddenFolder.count(), 0, "a hidden-only root has an explicit disclosure")
  const initialReads = paths.size
  await picker.getByRole("button", { name: "Show hidden folders", exact: true }).click()
  await hiddenFolder.waitFor()
  await picker.getByRole("button", { name: "Hide hidden folders", exact: true }).click()
  await hiddenFolder.waitFor({ state: "hidden" })
  assert.equal(paths.size, initialReads, "showing hidden directories uses the current authorized page")
  const edit = picker.getByRole("button", { name: "Enter path", exact: true })
  const trail = picker.getByRole("navigation", { name: "Directory path" })
  const crumb = name => trail.getByRole("button", { name, exact: true })
  const column = dir => picker.locator(`[data-directory-column="${dir}"]`)
  await edit.click()
  await address.fill("../")
  await address.press("Enter")
  await picker.getByText("Already at the top of this location.").waitFor()
  assert.equal(paths.size, initialReads, "going up at the root does not issue an invalid request")
  await edit.click()
  await address.fill(".home")
  await address.press("Enter")
  await picker.getByRole("button", { name: "Parent directory" }).waitFor()
  await picker.getByText("No subdirectories. Select this directory or create a folder.").waitFor()
  rootHasProject = true
  await picker.getByRole("button", { name: "Parent directory" }).click()
  const folderFilter = picker.getByRole("searchbox", { name: "Filter this folder" })
  await column(".").getByText("notes.txt").waitFor()
  assert.equal(await column(".").getByRole("button", { name: "notes.txt" }).count(), 0)
  await folderFilter.fill("SrC")
  assert.equal(await column(".").getByRole("button", { name: "other" }).count(), 0)
  await column(".").getByRole("button", { name: "src", exact: true }).click({ timeout: 10000 }).catch(async error => {
    throw new Error(JSON.stringify({
      picker: await picker.count() ? await picker.innerText() : await grouped.locator("body").innerText(),
      requests: directoryFixture.requests.slice(-12).map(request => request.path),
      errors: directoryFixture.errors,
    }), { cause: error })
  })
  const acceptDirectory = picker.getByRole("button", { name: "Open", exact: true })
  const emptyListing = dir => column(dir).getByText("No subdirectories. Select this directory or create a folder.")
  await emptyListing("src").waitFor()
  assert.equal(await crumb("src").getAttribute("aria-current"), "page")
  assert.equal(await folderFilter.inputValue(), "")
  await column(".").getByRole("button", { name: "other" }).click()
  await emptyListing("other").waitFor()
  await picker.getByRole("button", { name: "Back", exact: true }).click()
  await emptyListing("src").waitFor()
  await picker.getByRole("button", { name: "Forward", exact: true }).click()
  await emptyListing("other").waitFor()
  await column(".").getByRole("button", { name: "src" }).click()
  await emptyListing("src").waitFor()
  const previousReads = paths.size
  await edit.click()
  await address.fill("../other")
  await address.press("Enter")
  await picker.getByRole("alert").filter({ hasText: "relative path" }).waitFor()
  assert.equal(await acceptDirectory.isDisabled(), true, "typed paths must be opened before selection")
  assert.equal(paths.size, previousReads, "invalid paths stay local")
  await address.fill("./src/docs/")
  await address.press("Enter")
  await crumb("docs").waitFor()
  await emptyListing("src/docs").waitFor()
  assert.equal(await picker.locator("[data-directory-column]").count(), 3)
  await picker.getByRole("button", { name: "New folder" }).click()
  const name = picker.getByRole("textbox", { name: "Folder name" })
  await name.fill("demo")
  await name.press("Enter")
  await picker.getByRole("button", { name: "Check creation status" }).click()
  await crumb("demo").waitFor()
  await emptyListing("src/docs/demo").waitFor()
  assert.equal(createCount, 1, "recovery observes the same pending create exactly once")
  assert.equal(await picker.locator("[data-directory-column]").count(), 3, "deep paths keep only three columns")
  assert.equal(await column(".").count(), 0)
  await edit.click()
  assert.equal(await address.inputValue(), "src/docs/demo")
  await address.press("Escape")
  await crumb("src").click()
  await emptyListing("src").waitFor()
  assert.equal(await crumb("src").getAttribute("aria-current"), "page")
  await acceptDirectory.click()
  await picker.waitFor({ state: "hidden" })
  await folder("src").waitFor()
  await folder("src").click({ button: "right" })
  await grouped.getByRole("menuitem", { name: "Rename", exact: true }).click({ timeout: 10000 }).catch(async error => {
    throw new Error(JSON.stringify({ body: await grouped.locator("body").innerText(), errors: directoryFixture.errors }), { cause: error })
  })
  const renameDirectory = grouped.getByRole("dialog", { name: "Rename working directory" })
  await renameDirectory.getByRole("textbox").fill("Source directory")
  await renameDirectory.getByRole("button", { name: /save/i }).click()
  await grouped.getByRole("button", { name: /Sandbox.*Home machine/i }).waitFor()
  await folder("Source directory").click({ button: "right" })
  await grouped.getByRole("menuitem", { name: "Remove working directory" }).click()
  await grouped.getByRole("dialog", { name: "Remove working directory" }).getByRole("button", { name: "Remove working directory" }).click()
  await folder("Source directory").waitFor({ state: "detached" })
  await grouped.getByRole("button", { name: /Sandbox.*Recent machine/i }).waitFor()
  await firstRow.click()
  await grouped.waitForURL(root + "/chat/project-chat")
  await folder("Project directory").hover()
  await groups.getByRole("button", { name: "New session in Project directory", exact: true }).click()
  await grouped.waitForURL(root + "/chat/new")
  const createdConversations = []
  await grouped.route("**/gateway/v1/conversations/create", route => {
    const request = route.request().postDataJSON()
    const created = { ...request, id: `directory-draft-${createdConversations.length + 1}`, status: "active" }
    createdConversations.push(created)
    directoryConversations.push(created)
    return route.fulfill({ json: created })
  })
  await grouped.route("**/gateway/v1/conversations/send", route => route.fulfill({ status: 409, json: { error: "fixture send ended" } }))
  const composer = grouped.locator('[data-slot="conversation-workbench"] textarea, [data-slot="dsh-workbench"] textarea').first()
  async function sendDraft(message) {
    await composer.fill(message)
    const sent = grouped.waitForResponse(response => response.url().endsWith("/conversations/send"))
    await composer.press("Enter")
    return (await sent).request().postDataJSON()
  }
  const request = await sendDraft("Send a task to the working directory")
  assert.equal(createdConversations[0].working_directory_id, "project")
  assert.equal(request.conversation_id, createdConversations[0].id)
  assert.equal(request.sandbox.environment_id, "machine", "the selected directory wins over the recent and preferred Sandbox defaults")

  await firstRow.click()
  await grouped.waitForURL(root + "/chat/project-chat")
  await grouped.getByRole("heading", { name: "Project conversation", exact: true }).waitFor()
  await grouped.mouse.move(800, 100)
  const defaultNew = defaultFolder.getByRole("button", { name: "New session in Default directory", exact: true })
  assert.equal(await defaultNew.isVisible(), false, "the default group's action is hidden at rest")
  await defaultFolder.hover()
  await defaultNew.waitFor()
  assert.equal(await defaultFolder.locator('button[aria-haspopup="menu"]').count(), 0)
  await grouped.mouse.move(800, 100)
  await defaultFolder.focus()
  await grouped.keyboard.press("Tab")
  assert.equal(await defaultNew.evaluate(button => button === document.activeElement), true, "the default group's action is keyboard accessible")
  await grouped.keyboard.press("Enter")
  await grouped.waitForURL(root + "/chat/new")
  assert.equal(await defaultFolder.getAttribute("aria-expanded"), "true", "starting a draft does not fold the group")
  assert.equal(createdConversations.length, 1, "opening a draft does not create a conversation")
  await grouped.getByRole("button", { name: /Sandbox.*Recent machine/i }).waitFor()
  const defaultRequest = await sendDraft("Send a task without a working directory")
  assert.equal(createdConversations[1].working_directory_id ?? null, null, "the default group does not inherit the previously selected directory")
  assert.equal(defaultRequest.conversation_id, createdConversations[1].id)
  assert.equal(defaultRequest.sandbox.environment_id, "recent")
  assert.deepEqual(directoryFixture.errors, [])
  await grouped.close()

  const touch = await browser.newPage({ hasTouch: true, viewport: { width: 390, height: 850 } })
  await installShellFixture(touch, false)
  await touch.route("**/gateway/v1/conversations/search", r => r.fulfill({ json: { matches: hits([old], "Touch search excerpt"), next_cursor: null } }))
  await touch.route("**/gateway/v1/conversations/get*", r => r.fulfill({json: old}))
  await touch.goto(root + "/chat/new")
  const opener = touch.locator("[data-sidebar-opener]")
  const drawer = touch.getByRole("dialog")
  await opener.tap()
  const touchNav = drawer.getByRole("navigation", { name: "Conversations", exact: true })
  const touchSearch = touchNav.getByRole("button", { name: /Search conversations/i })
  const touchField = touchNav.getByRole("searchbox")
  await touchSearch.tap()
  await touchField.press("Escape")
  assert.equal(await drawer.isVisible(), true, "Escape closes search before closing the drawer")
  await touchSearch.tap()
  await touchField.fill("Touch")
  await touchNav.getByRole("treeitem").filter({hasText: "Touch search excerpt"}).getByRole("button", { name: /actions/i }).tap()
  await touch.getByRole("menuitem", {name: "Rename"}).waitFor()
  await touch.close()
  assert.deepEqual(fixture.errors, [])
  console.log("Sidebar: hover, keyboard, unread epoch, pin, rename, archive/restore, paged body search, stale query and old-session navigation passed")
  console.log("Sidebar: in-place search, keyboard focus, row motion, reduced motion and long-list scroll handoff passed")
  console.log("Sidebar: directory icon color, group motion, directory tree, picker, bound and unbound drafts, persisted drag order and automatic older pages passed")
} finally { await browser?.close(); await server.close() }
