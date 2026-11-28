import assert from "node:assert/strict"
import { existsSync, mkdirSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { chromium } from "playwright-core"
import { createServer } from "vite"
import { openWorkspaceRoot, installShellFixture, workspace, team } from "./shell-performance-fixture.mjs"

const executablePath = [process.env.CHROME_PATH, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/chromium"].find(path => path && existsSync(path))
assert.ok(executablePath)
const output = join(tmpdir(), "ineffable-workspace-navigation")
mkdirSync(output, { recursive: true })
const server = await createServer({ logLevel: "error", server: { host: "127.0.0.1", port: 0, watch: null, hmr: false } })
let browser
try {
  await server.listen()
  browser = await chromium.launch({ executablePath, headless: true })
  for (const mode of ["owner", "viewer", "archived"]) {
    const canWrite = mode === "owner"
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
    const fixture = await installShellFixture(page, false)
    if (mode === "archived") await page.route("**/gateway/v1/auth/me", route => route.fulfill({ json: { user: { id: "user", email: "fixture@example.test", role: "user", status: "active" }, workspaces: [{ id: team, name: "Team", workspace_type: "team" }] } }))
    const writes = []
    let objects = [{ id: "source", workspace_id: workspace, kind: "file", name: "Source.md", path: "Source.md", parent_id: null, mime_type: "text/markdown", current_version_id: "v1", created_at: "2026-09-23T00:00:00Z", updated_at: "2026-09-23T00:00:00Z" }]
    let releaseContent
    let delayContent = false
    await page.route(`**/gateway/v1/workspaces/${workspace}/access`, route => route.fulfill({ json: { workspace: { id: workspace, name: "Personal", workspace_type: "personal", status: mode === "archived" ? "archived" : "active" }, membership: { role: canWrite ? "owner" : "viewer" }, can_write: canWrite } }))
    await page.route(`**/gateway/v1/workspaces/${workspace}/directory?*`, route => {
      const path = new URL(route.request().url()).searchParams.get("path")
      const parent = path ? objects.find(object => object.path === path && object.kind === "folder")?.id : null
      return route.fulfill({ json: { objects: objects.filter(object => object.parent_id === parent), next_cursor: null } })
    })
    await page.route("**/gateway/v1/workspace-objects/source/content*", async route => {
      if (delayContent) await new Promise(resolve => { releaseContent = resolve })
      await route.fulfill({ json: { object: objects[0], content: "copy source", version: { id: "v1" } } })
    })
    await page.route("**/gateway/v1/workspace-objects/*", async route => {
      const request = route.request(), id = new URL(request.url()).pathname.split("/").at(-1)
      if (!["PATCH", "DELETE"].includes(request.method())) return route.fallback()
      writes.push(request.method())
      const object = objects.find(item => item.id === id)
      if (request.method() === "PATCH") Object.assign(object, request.postDataJSON(), { path: request.postDataJSON().name })
      else objects = objects.filter(item => item.id !== id)
      await route.fulfill({ json: { object } })
    })
    for (const kind of ["files", "folders"]) await page.route(`**/gateway/v1/workspaces/${workspace}/${kind}`, async route => {
      writes.push(`POST ${kind}`)
      const payload = route.request().postDataJSON()
      const object = { ...objects[0], id: `created-${writes.length}`, ...payload, path: payload.name, kind: kind === "files" ? "file" : "folder" }
      objects.push(object)
      await route.fulfill({ json: { object } })
    })
    await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/chat`)
    await page.locator("[data-slot=dsh-workbench]").waitFor()
    await page.waitForLoadState("networkidle")
    assert.equal(fixture.requests.filter(request => request.path.endsWith("/directory")).length, 0)
    if (mode === "archived") {
      await page.route("**/gateway/v1/workspaces/directory?*", route => route.fulfill({ json: { entries: [{ workspace: { id: workspace, name: "Personal", workspace_type: "team", status: "archived" }, role: "viewer" }] } }))
      await page.goto(new URL("/team-spaces?status=archived", page.url()).href)
      await page.getByRole("button", { name: "Personal", exact: true }).click()
    } else await openWorkspaceRoot(page)
    const tree = page.locator('[data-slot="workspace-files-navigation"]')
    const pathbar = page.locator("[data-resource-pathbar]")
    const create = pathbar.getByRole("button", { name: "Create in Personal", exact: true })
    const source = tree.getByRole("button", { name: "Source.md", exact: true })
    await source.waitFor()
    assert.equal(await pathbar.locator("[data-path-label]").getAttribute("title"), "Personal space")
    const refresh = page.waitForRequest(request => new URL(request.url()).pathname === `/gateway/v1/workspaces/${workspace}/directory`)
    await pathbar.getByRole("button", { name: "Refresh", exact: true }).click()
    await refresh
    await source.waitFor()
    if (mode !== "archived") {
      const resource = page.locator('[data-slot="resource-workbench"]')
      const address = page.url()
      const historySize = await page.evaluate(() => history.length)
      for (const width of [1440, 390]) {
        await page.setViewportSize({ width, height: 900 })
        await resource.getByRole("button", { name: "Hide resource", exact: true }).click()
        await resource.waitFor({ state: "hidden" })
        await page.locator("[data-slot=workbench-conversation-header]").getByRole("button", { name: "Resources", exact: true }).click()
        await source.waitFor()
        assert.equal(page.url(), address)
        assert.equal(await page.evaluate(() => history.length), historySize)
      }
      await page.setViewportSize({ width: 1440, height: 900 })
    }
    await page.screenshot({ path: join(output, `${mode}-workspace-root.png`) })
    assert.equal(fixture.requests.filter(request => request.path.includes(team) && request.path.endsWith("/directory")).length, 0, "resource only loads the selected root")
    await tree.getByRole("button", { name: "Actions for Source.md", exact: true }).click()
    assert.equal(await page.getByRole("menuitem", { name: "Rename", exact: true }).count(), canWrite ? 1 : 0)
    await page.keyboard.press("Escape")
    if (canWrite) {
      await create.click()
      page.once("dialog", dialog => dialog.accept("Folder"))
      await page.getByRole("menuitem", { name: "New folder", exact: true }).click()
      const folder = tree.getByRole("button", { name: "Folder", exact: true })
      await folder.waitFor()
      const createdFolder = objects.find(object => object.name === "Folder")
      const child = { ...objects[0], id: "child", name: "Child.md", path: "Folder/Child.md", parent_id: createdFolder.id }
      objects.push(child)
      await folder.click()
      await tree.getByRole("button", { name: "Child.md", exact: true }).waitFor()
      Object.assign(child, { name: "Refreshed.md", path: "Folder/Refreshed.md" })
      await pathbar.getByRole("button", { name: "Refresh", exact: true }).click()
      await tree.getByRole("button", { name: "Refreshed.md", exact: true }).waitFor()
      assert.equal(await folder.getAttribute("aria-expanded"), "true")
      await tree.getByRole("button", { name: "Actions for Folder", exact: true }).click()
      page.once("dialog", dialog => dialog.accept("Renamed"))
      await page.getByRole("menuitem", { name: "Rename", exact: true }).click()
      await tree.getByRole("button", { name: "Renamed", exact: true }).waitFor()
      await tree.getByRole("button", { name: "Actions for Renamed", exact: true }).click()
      await page.getByRole("menuitem", { name: "Delete", exact: true }).click()
      await page.getByRole("alertdialog").getByRole("button", { name: "Delete", exact: true }).click()
      await tree.getByRole("button", { name: "Renamed", exact: true }).waitFor({ state: "hidden" })
      await tree.getByRole("button", { name: "Actions for Source.md", exact: true }).click()
      await page.getByRole("menuitem", { name: "Duplicate", exact: true }).click()
      await page.waitForFunction(() => [...document.querySelectorAll('[data-slot="workspace-files-navigation"] button')].filter(button => button.textContent.includes("Source")).length === 2)
      const before = writes.length
      delayContent = true
      await tree.getByRole("button", { name: "Actions for Source.md", exact: true }).click()
      const contentRequest = page.waitForRequest("**/workspace-objects/source/content*")
      await page.getByRole("menuitem", { name: "Duplicate", exact: true }).click()
      await contentRequest
      await page.locator("[data-dockkit-tab-close]").last().click()
      await tree.waitFor({ state: "hidden" })
      releaseContent()
      await page.waitForLoadState("networkidle")
      assert.equal(writes.length, before, "unmounted file owner cannot continue copy writes")
      assert.deepEqual(writes, ["POST folders", "PATCH", "DELETE", "POST files"])
    } else {
      assert.equal(await create.count(), 0)
      assert.deepEqual(writes, [])
    }
    assert.deepEqual(fixture.errors, [])
    await page.close()
  }
  console.log("Workspace navigation passed: lazy selected root, resource CRUD/copy, viewer/archived deep-link restrictions and unmount fencing")
} finally { await browser?.close(); await server.close() }
