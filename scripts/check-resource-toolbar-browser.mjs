import assert from "node:assert/strict"
import { existsSync } from "node:fs"
import { chromium } from "playwright-core"
import { createServer } from "vite"
import { openWorkspaceRoot, installShellFixture, workspace, apiRequests } from "./shell-performance-fixture.mjs"

const executablePath = [process.env.CHROME_PATH, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/chromium"].find(path => path && existsSync(path))
assert.ok(executablePath, "Chrome is required")
const server = await createServer({ logLevel: "error", server: { host: "127.0.0.1", port: 0, watch: null, hmr: false } })
let browser
try {
  await server.listen()
  browser = await chromium.launch({ executablePath, headless: true, ignoreDefaultArgs: ["--hide-scrollbars"], args: ["--disable-features=OverlayScrollbar"] })
  for (const language of ["en-US", "zh-CN"]) for (const theme of ["light", "dark"]) {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" })
    const fixture = await installShellFixture(page, false)
    await page.addInitScript(({ language, theme }) => {
      localStorage.setItem("ineffable.ui.language", language)
      localStorage.setItem("theme", theme)
    }, { language, theme })
    const folders = "reports/2026/team/weekly/notes"
    const object = { id: "20000000-0000-4000-8000-000000000101", workspace_id: workspace, kind: "file", name: "File 99.md", path: folders + "/File 99.md", mime_type: "text/markdown", current_version_id: "version" }
    const version = { id: object.current_version_id, object_id: object.id, version_no: 1, size_bytes: 8, mime_type: object.mime_type }
    await page.route(url => url.pathname === "/gateway/v1/workspace-objects/" + object.id, route => route.fulfill({ json: { object: object, version } }))
    await page.route(url => url.pathname === "/gateway/v1/workspace-object-versions/" + version.id + "/content", route => route.fulfill({ json: { object: object, version, content: "ORIGINAL" } }))
    await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/chat`)
    await openWorkspaceRoot(page)
    await page.locator('[data-slot="resource-workbench"]').getByRole("button", { name: "File 99.md", exact: true }).first().click()
    const resource = page.locator('[data-slot="resource-workbench"]')
    const labels = await page.evaluate(async () => {
      const { i18n } = await import("/src/lib/i18n/i18n.ts")
      return Object.fromEntries(["edit", "discard", "save", "openFolder"].map(key => [key, i18n.t(`workspace.actions.${key}`)]))
    })
    await resource.getByRole("button", { name: labels.edit, exact: true }).click()
    const editor = resource.locator('.cm-content[contenteditable="true"]').first()
    await editor.fill("UNSAVED_RESOURCE_TOOLBAR")
    const identity = await editor.elementHandle()
    const handle = await page.locator('[data-side="rightbar"]').boundingBox()
    await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2)
    await page.mouse.down()
    await page.mouse.move(1400, handle.y + handle.height / 2, { steps: 8 })
    await page.mouse.up()
    await page.waitForFunction(() => Math.round(document.querySelector('[data-slot="resource-workbench"]').getBoundingClientRect().width) === 300)
    assert.equal(Math.round((await resource.boundingBox()).width), 300)
    for (const width of [1440, 1024, 390, 320, 1440]) {
      await page.setViewportSize({ width, height: 900 })
      // The editor/separator was the last interacted surface. Crossing a
      // breakpoint must retain that resource, not require a hidden chat-header
      // Workspace button (nor silently switch the active pane to chat).
      await resource.waitFor({ state: "visible" })
      for (const name of [labels.save, labels.discard]) {
        const button = resource.getByRole("button", { name, exact: true })
        assert.ok(await button.isEnabled(), name)
        assert.equal(await button.locator("svg").count(), 1, "icon-only actions retain a visible icon")
        assert.ok(await button.evaluate(node => {
          const r = node.getBoundingClientRect(), panel = node.closest('[data-slot="resource-workbench"]').getBoundingClientRect()
          return r.width > 0 && r.left >= panel.left && r.right <= panel.right + 1
        }), `${width}: ${name} stays inside the actual resource column`)
      }
      assert.ok(await resource.locator("[data-workspace-resource-actions] > span").isVisible(), "save/dirty status stays visible even in the 300px pane")
      assert.ok(await identity.evaluate(node => node.isConnected && node.textContent.includes("UNSAVED_RESOURCE_TOOLBAR")), "resize preserves exact editor DOM and draft")
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
    }
    const folderMenu = resource.getByRole("button", { name: labels.openFolder, exact: true })
    await folderMenu.click()
    for (const folder of folders.split("/")) {
      const item = page.getByRole("menuitem", { name: folder, exact: true })
      assert.ok(await item.isVisible(), folder + " is reachable from the clipped document path")
    }
    const directoryRead = page.waitForRequest(request => {
      const url = new URL(request.url())
      return url.pathname.endsWith("/directory") && url.searchParams.get("path") === folders
    })
    await page.getByRole("menuitem", { name: "notes", exact: true }).click()
    await directoryRead
    await resource.locator("[data-dockkit-tab]").getByText(object.name, { exact: true }).click()
    await editor.waitFor()
    assert.match(await editor.textContent(), /UNSAVED_RESOURCE_TOOLBAR/, "navigating the path keeps the file draft")
    await resource.getByRole("button", { name: labels.discard, exact: true }).click()
    assert.equal(await resource.getByRole("button", { name: labels.save, exact: true }).count(), 0, "discard uses existing local dirty-state owner")
    assert.equal(apiRequests(fixture.requests).filter(request => request.method !== "GET").length, 0, "presentation/resize/discard never write or stop")
    assert.deepEqual(fixture.errors, [])
    assert.deepEqual(fixture.unexpected, [])
    await page.close()
  }
  console.log("Resource toolbar: 300px pane, EN/ZH light/dark, usable parent folders, stable drafts and no implicit mutations passed")
} finally { await browser?.close(); await server.close() }
