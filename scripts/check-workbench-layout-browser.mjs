import assert from "node:assert/strict"
import { existsSync, mkdirSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { chromium } from "playwright-core"
import { createServer, preview } from "vite"
import { openWorkspaceRoot, installShellFixture, apiRequests, workspace } from "./shell-performance-fixture.mjs"

const production = process.argv.includes("--production")
const executablePath = [process.env.CHROME_PATH, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/chromium"].find(path => path && existsSync(path))
assert.ok(executablePath, "Chrome is required")
const server = production ? await preview({ preview: { host: "127.0.0.1", port: 0 } }) : await createServer({ root: process.cwd(), logLevel: "error", server: { host: "127.0.0.1", port: 0, watch: null, hmr: false } })
const output = join(tmpdir(), `ineffable-conversation-workbench-${production ? "production" : "development"}`)
mkdirSync(output, { recursive: true })
let browser
try {
  if (!production) await server.listen()
  const url = `http://127.0.0.1:${server.httpServer.address().port}`
  browser = await chromium.launch({ executablePath, headless: true })
  for (const language of ["en-US", "zh-CN"]) for (const dark of [false, true]) {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
    const fixture = await installShellFixture(page, false)
    await page.addInitScript(({ language, dark }) => {
      localStorage.setItem("ineffable.ui.language", language)
      localStorage.setItem("theme", dark ? "dark" : "light")
    }, { language, dark })
    const longTitle = `Alpha task: ${"Review workspace structure and execution results — ".repeat(8)}`
    const conversations = [{ id: "alpha", title: longTitle, current_run: null }, { id: "beta", title: "Beta task", current_run: null }, ...Array.from({ length: 30 }, (_, index) => ({ id: `older-${index}`, title: `Earlier task ${index}`, current_run: null }))]
    await page.route("**/gateway/v1/conversations/list*", route => route.fulfill({ json: { conversations } }))
    await page.route("**/gateway/v1/conversations/get*", route => route.fulfill({ json: conversations.find(item => item.id === new URL(route.request().url()).searchParams.get("conversation_id")) }))
    await page.route("**/gateway/v1/conversations/*/pending-inputs*", route => route.fulfill({ json: { pending_inputs: [] } }))
    await page.route("**/gateway/v1/conversations/messages*", route => route.fulfill({ json: { messages: [], page: { has_older: false, before: null } } }))
    await page.route("**/gateway/v1/conversations/events?*", route => {
      const id = new URL(route.request().url()).searchParams.get("conversation_id")
      if (route.request().method() !== "GET" || !conversations.some(item => item.id === id)) return route.fallback()
      return route.fulfill({ json: { events: [], next_seq: null } })
    })
    await page.route("**/gateway/v1/conversations/run-observations/access*", route => route.fulfill({ json: { allowed: false } }))
    await page.route("**/gateway/v1/plugins/agent-evolution?*", route => route.fulfill({ json: {
      conversation_id: new URL(route.request().url()).searchParams.get("conversation_id"),
      requested: false, effective_mode: "disabled", definition_usage: 0,
      policy: { max_definitions: 0, allow_definition_recomposition: false },
      definitions: [], evaluations: [], suggestions: [], default_history: [], trial_history: [],
      effective_selection: { owner_user_id: "user", source: "system" },
      runtime_labs: [], runtime_lab_components: [], actions: [],
      runtime_lab_quote: { available: false, requires_confirmation: true, max_components: 0,
        allowed_component_kinds: [], charged_credits: 0, reserved_credits: 0, active_cloud_sandboxes: 0 },
    } }))
    const zh = language === "zh-CN"
    const chat = page.locator('[data-slot="chat-workbench"]')
    const resource = page.locator('[data-slot="resource-workbench"]')
    const nav = page.getByRole("navigation", { name: zh ? "会话" : "Conversations", exact: true })
    const composer = chat.locator("textarea").first()
    const textObject = { id: "20000000-0000-4000-8000-000000000101", workspace_id: workspace, kind: "file", name: "File 99.md", path: "notes/File 99.md", mime_type: "text/markdown", current_version_id: "text-version" }
    const version = { id: textObject.current_version_id, object_id: textObject.id, version_no: 1, size_bytes: 15, mime_type: textObject.mime_type }
    await page.route(url => url.pathname === "/gateway/v1/workspace-objects/" + textObject.id, route => route.fulfill({ json: { object: textObject, version } }))
    await page.route(url => url.pathname === "/gateway/v1/workspace-object-versions/" + version.id + "/content", route => route.fulfill({ json: { object: textObject, version, content: "WORKSPACE_DRAFT" } }))
    await page.goto(url + "/chat/alpha")
    await composer.waitFor().catch(async error => {
      throw new Error(JSON.stringify({ url: page.url(), errors: fixture.errors, body: (await page.locator("body").innerText()).slice(0, 900) }), { cause: error })
    })
    const header = chat.locator('[data-slot="workbench-conversation-header"]')
    const titleMenu = header.getByRole("button", { name: zh ? "会话操作" : "Conversation actions", exact: true })
    assert.equal(await header.count(), 1)
    await titleMenu.focus()
    await page.keyboard.press("Enter")
    await page.getByRole("menu").waitFor()
    await page.getByRole("menuitem", { name: zh ? "复制会话 ID" : "Copy conversation ID", exact: true }).waitFor()
    await page.keyboard.press("Escape")
    await page.waitForFunction(button => document.activeElement === button, await titleMenu.elementHandle())
    const editTitleName = zh ? "编辑对话标题" : "Edit conversation title"
    await page.keyboard.press("Enter")
    const editTitle = page.getByRole("menuitem", { name: editTitleName, exact: true })
    await page.waitForFunction(button => document.activeElement === button, await editTitle.elementHandle())
    await page.keyboard.press("Tab")
    await page.getByRole("menu").waitFor({ state: "hidden" })
    const renameDialog = page.getByRole("dialog", { name: editTitleName, exact: true })
    assert.equal(await renameDialog.count(), 0, "Tab leaves the menu without activating an action")
    assert.ok(await header.evaluate(node => node.contains(document.activeElement) && document.activeElement.getAttribute("aria-haspopup") !== "menu"),
      "Tab continues to the next header control")
    await titleMenu.press("Enter")
    await editTitle.press("Enter")
    await renameDialog.waitFor()
    await page.keyboard.press("Escape")
    await renameDialog.waitFor({ state: "hidden" })
    await page.waitForFunction(button => document.activeElement === button, await titleMenu.elementHandle())
    const searchButton = nav.getByRole("button", { name: zh ? "搜索历史对话…" : "Search conversations…" })
    await searchButton.click()
    const search = nav.getByRole("searchbox")
    await search.fill("B")
    assert.equal(await nav.getByRole("treeitem").count(), 1)
    assert.ok(await nav.getByRole("treeitem").getByText("Beta task", { exact: true }).isVisible())
    await search.press("Escape")
    await searchButton.waitFor()
    await page.waitForFunction(button => document.activeElement === button, await searchButton.elementHandle())
    assert.equal(await nav.getByRole("treeitem", { selected: true }).count(), 1)
    const treeScroll = page.locator("[data-sidebar-scrollport]")
    await treeScroll.waitFor()
    const newChat = page.locator('button:has([data-icon="dsw-icon-new-chat-outline-medium"])').first()
    const top = (await newChat.boundingBox()).y
    await treeScroll.evaluate(node => { node.scrollTop = node.scrollHeight })
    assert.ok((await newChat.boundingBox()).y === top)
    await treeScroll.evaluate(node => { node.scrollTop = 0 })
    assert.equal(await page.evaluate(() => document.documentElement.classList.contains("dark")), dark)
    assert.equal(await page.locator("textarea").count(), 1)
    await composer.fill("KEEP_CONVERSATION_DRAFT")
    const originalComposer = await composer.elementHandle()
    const resourceHistory = await page.evaluate(() => history.length)
    await page.waitForLoadState("networkidle")
    const before = apiRequests(fixture.requests).length
    await page.locator("[data-sidebar-toggle]").click()
    await page.locator("[data-sidebar-toggle]").click()
    assert.deepEqual(apiRequests(fixture.requests).slice(before), [])
    assert.equal(fixture.requests.filter(request => request.path.endsWith("/directory")).length, 0)
    await openWorkspaceRoot(page)
    await resource.getByRole("button", { name: "File 99.md", exact: true }).first().click()
    const editor = resource.locator('.cm-content[contenteditable="true"]').first()
    await resource.getByRole("button", { name: zh ? "编辑文件" : "Edit file", exact: true }).click()
    await editor.fill("UNSAVED_WORKSPACE_DRAFT")
    assert.equal(new URL(page.url()).pathname, "/chat/alpha")
    assert.equal(await page.evaluate(() => history.length), resourceHistory)
    assert.ok(await originalComposer.evaluate(node => node.isConnected && node.value === "KEEP_CONVERSATION_DRAFT"))
    const docTab = page.locator('[data-dockkit-tab][aria-selected="true"]').last()
    await docTab.hover()
    await docTab.locator("[data-dockkit-tab-close]").click()
    const dirtyDialog = page.getByRole("dialog")
    await dirtyDialog.waitFor()
    await dirtyDialog.getByRole("button", { name: zh ? "取消" : "Cancel", exact: true }).click()
    await dirtyDialog.waitFor({ state: "hidden" })
    assert.equal(await editor.textContent(), "UNSAVED_WORKSPACE_DRAFT")
    await page.screenshot({ path: join(output, language + "-" + (dark ? "dark" : "light") + "-desktop.png") })
    const beta = nav.getByRole("treeitem").filter({ hasText: "Beta task" })
    await beta.click()
    await page.waitForURL(url + "/chat/beta")
    await resource.waitFor({ state: "hidden" })
    assert.ok(!await page.getByText("UNSAVED_WORKSPACE_DRAFT", { exact: true }).isVisible())
    await page.goBack()
    await page.waitForURL(url + "/chat/alpha")
    await editor.waitFor()
    assert.equal(await editor.textContent(), "UNSAVED_WORKSPACE_DRAFT")
    assert.equal(await composer.inputValue(), "KEEP_CONVERSATION_DRAFT")
    await page.setViewportSize({ width: 390, height: 900 })
    await resource.waitFor()
    await resource.getByRole("button", { name: zh ? "会话" : "Conversations", exact: true }).click()
    await composer.waitFor()
    await header.locator("[data-sidebar-opener]").click()
    await nav.waitFor()
    await page.keyboard.press("Escape")
    await nav.waitFor({ state: "hidden" })
    await page.screenshot({ path: join(output, language + "-" + (dark ? "dark" : "light") + "-mobile.png") })
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
    await page.setViewportSize({ width: 1440, height: 900 })
    await newChat.click()
    await page.waitForURL(url + "/chat/new")
    await resource.waitFor({ state: "hidden" })
    assert.equal(await composer.inputValue(), "")
    assert.deepEqual(apiRequests(fixture.requests).filter(request => request.method !== "GET"), [])
    assert.deepEqual(fixture.errors, [])
    assert.deepEqual(fixture.unexpected, [])
    await page.close()
  }
  console.log("DSH desktop and mobile layout, session navigation, isolated drafts, tab close and shared reading surface passed.")
} finally {
  await browser?.close()
  if (production) await new Promise(resolve => server.httpServer.close(resolve))
  else await server.close()
}
