import assert from "node:assert/strict"
import { existsSync } from "node:fs"
import { openSettings } from "./workbench-resource-browser.mjs"
import { openWorkspaceRoot, waitForShell } from "./shell-performance-fixture.mjs"
import { chromium } from "playwright-core"
import { createServer } from "vite"
const executablePath = [process.env.CHROME_PATH, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/chromium"].find(p => p && existsSync(p))
const server = await createServer({ root: process.cwd(), logLevel: "error", server: { host: "127.0.0.1", port: 0, watch: null, hmr: false } })
let browser
try {
  await server.listen(); browser = await chromium.launch({ executablePath, headless: true })
  const page = await browser.newPage({ viewport: { width: 1500, height: 950 } })
  page.setDefaultTimeout(10000)
  const errors = []; page.on("pageerror", e => errors.push(e.message))
  page.on("console", message => { if (message.type() === "error" && /Maximum update depth/.test(message.text())) errors.push(message.text()) })
  const team = { id: "00000000-0000-0000-0000-000000000002", name: "Team lifecycle", workspace_type: "team", owner_user_id: "actor", status: "active" }
  const personal = { ...team, id: "00000000-0000-0000-0000-000000000001", name: "Personal", workspace_type: "personal" }
  let archived = false, left = false, denied = false, failRefresh = false, soleOwner = true, role = "owner", siteRole = "user", created = 0, invites = 0, loseCreate = false
  const actions = []
  let accessFailure = 0, rejectSave = false, accessRequests = 0, revokeAfterRestore = false, releaseStat
  const space = () => ({ ...team, status: archived ? "archived" : "active", archived_at: archived ? "2026-09-29T00:00:00Z" : null })
  const id = n => "20000000-0000-4000-8000-" + String(n).padStart(12, "0")
  const entries = Object.fromEntries(["a", "b", "gone", "notes", "sub"].map((name, index) => [name, id(index + 1)]))
  const nameOf = object => Object.keys(entries).find(name => entries[name] === object)
  const headOf = name => name === "a" ? id(11) : id(12)
  const oldVersion = id(10)
  const file = name => ({ id: entries[name], workspace_id: team.id, kind: "file", name: name + ".txt", path: name + ".txt", mime_type: "text/plain", current_version_id: headOf(name) })
  const folder = (name, path = name) => ({ id: entries[name], workspace_id: team.id, kind: "folder", name, path })
  const version = (name, versionId) => ({ id: versionId, object_id: entries[name], version_no: versionId === oldVersion ? 0 : 1, size_bytes: 24, mime_type: "text/plain" })
  await page.addInitScript(() => {
    document.cookie = "sidebar_state=true; path=/"
    localStorage.setItem("ineffable.ui.language", "en-US")
    localStorage.setItem("ineffable.auth.access_token", "fixture-token")
    localStorage.setItem("ineffable.auth.session_id", "fixture-session")
    localStorage.setItem("ineffable.auth.access_expires_at", String(Date.now() / 1000 + 3600))
    localStorage.setItem("ineffable.chat.new_conversation_draft", "true")
  })
  await page.route("**/gateway/v1/**", async route => {
    const url = new URL(route.request().url()), path = url.pathname, method = route.request().method()
    let body = { conversations: [], invitations: [], objects: [], profiles: [], providers: [], services: [], environments: [], items: [], next_cursor: null }
    if (path.endsWith("auth/me")) {
      if (failRefresh) return route.fulfill({ status: 503, json: { error: "refresh offline" } })
      body = { user: { id: "actor", email: "actor@example.com", display_name: "Fixture owner", role: siteRole, status: "active" }, workspaces: [personal, ...(!archived && !left ? [team] : [])] }
    } else if (path.endsWith("/capability-exposure/policy")) {
      body = { selection: { mode: "smart" }, capability_exposure_policy: { policy: { allowed_modes: ["smart"], exposure_budget: { max_count: 24 } } } }
    } else if (path.endsWith("/conversations/preferences")) {
      body = { timezone: "UTC", version: 1, defaults_json: {} }
    } else if (path.endsWith("/access")) {
      accessRequests++
      if (accessFailure) return route.fulfill({ status: accessFailure, json: { error: "access refresh failed" } })
      if (left) return route.fulfill({ status: 403, json: { error: "membership removed" } })
      body = { workspace: space(), membership: { user_id: "actor", role, status: "active" }, can_write: !archived && role !== "viewer", can_manage_members: !archived && ["owner", "admin"].includes(role), can_archive: !archived && role === "owner", can_restore: archived && role === "owner", can_leave: role !== "owner" || !soleOwner, last_owner: role === "owner" && soleOwner }
    } else if (path === "/gateway/v1/workspaces/directory") body = { entries: !left && (url.searchParams.get("status") === "archived") === archived ? [{ workspace: space(), role }] : [] }
    else if (path.endsWith("/members")) body = { members: [{ id: "owner-row", user_id: "actor", role, status: "active" }, { id: "member-row", user_id: "next-owner", role: soleOwner ? "member" : "owner", status: "active" }] }
    else if (path.endsWith("/members/next-owner") && method === "PATCH") { soleOwner = false; body = { membership: { user_id: "next-owner", role: "owner" } } }
    else if (path.endsWith("/directory") && url.searchParams.get("path") === "gone") return route.fulfill({ status: 404, json: { error: "private directory detail" } })
    else if (path.endsWith("/directory")) body = { objects: url.searchParams.get("path") === "notes" ? [folder("sub", "notes/sub")] : [folder("gone"), folder("notes"), file("a"), file("b")], next_cursor: null }
    else if (path.endsWith("/workspaces/create") && method === "POST") { created++; if (loseCreate) return route.abort("failed"); body = { workspace: team } }
    else if (path.endsWith("/invitations") && method === "POST") { invites++; body = { invitation: { id: "invited", email: "guest@example.com", role: "member", status: "pending" }, invite_url: "https://example.com/invite/one", email_error: "mail offline" } }
    else if (/\/(archive|restore|leave)$/.test(path)) {
      const action = path.split("/").at(-1); actions.push(action)
      if (denied) return route.fulfill({ status: 403, json: { error: "permission changed" } })
      if (action === "archive") archived = true
      if (action === "restore") archived = false
      if (action === "leave") left = true
      body = { workspace: space() }
    } else if (path.endsWith("/stat")) {
      await new Promise(resolve => { releaseStat = resolve })
      return route.fulfill({ status: 403, json: { error: "A membership removed" } })
    } else if (path.includes("/workspace-object-versions/")) {
      if (left) return route.fulfill({ status: 403, json: { error: "membership removed" } })
      const versionId = path.split("/workspace-object-versions/")[1].split("/")[0]
      const objectId = versionId === headOf("b") ? "b" : "a"
      body = { object: file(objectId), version: version(objectId, versionId), content: versionId === oldVersion ? "Private historical text" : "Content " + objectId.toUpperCase() }
    } else if (path.endsWith("/restore-version")) {
      left = revokeAfterRestore; body = { object: file("a"), version: { id: id(13), version_no: 3 } }
    } else if (path.includes("/workspace-objects/")) {
      if (rejectSave && method !== "GET") {
        left = role !== "viewer"
        return route.fulfill({ status: 403, json: { error: "write refused" } })
      }
      const id = nameOf(path.split("/workspace-objects/")[1].split("/")[0])
      const head = version(id, file(id).current_version_id)
      body = path.endsWith("/versions") ? { object: file(id), versions: [head, version(id, oldVersion)] } : { object: file(id), version: head }
    } else if (path.endsWith("/raw")) return route.fulfill({ contentType: "text/plain", body: "retained bytes" })
    await route.fulfill({ json: body })
  })
  const origin = `http://127.0.0.1:${server.httpServer.address().port}`
  const dock = page.locator('[data-slot="resource-dock"]')
  const openRoot = async () => {
    await page.goto(origin + "/chat/new")
    // A restored tab can change its provisional "Files" title as metadata arrives.
    await waitForShell(page)
    await openWorkspaceRoot(page, team.name)
  }
  const openFile = async () => {
    await openRoot()
    await dock.getByRole("button", { name: "a.txt", exact: true }).first().click()
  }
  const openDirectory = async (...names) => {
    await openRoot()
    const [first, ...rest] = names
    const row = dock.getByRole("button", { name: first, exact: true }).first()
    await row.hover()
    await row.locator("..").getByRole("button", { name: new RegExp(first + ".*actions|actions.*" + first, "i") }).click()
    await page.getByRole("menuitem", { name: "Open folder" }).click()
    for (const name of rest) await dock.getByRole("button", { name, exact: true }).first().click()
  }
  const closeChangedFile = async (name, action = "Discard changes") => {
    const tabs = dock.locator("[data-dockkit-tab]")
    const object = entries[name.split(".")[0]]
    const unnamed = tabs.filter({ has: page.locator('[title="dsh-resource://workspace-file/' + team.id + '/' + object + '"]') })
    const tab = tabs.filter({ hasText: name }).or(unnamed).first()
    await tab.locator("[data-dockkit-tab-close]").click()
    await page.getByRole("dialog", { name: "Unsaved changes", exact: true }).getByRole("button", { name: action, exact: true }).click()
  }
  const openAction = async name => {
    if (!await page.getByRole("menuitem", { name, exact: true }).isVisible()) await page.getByRole("button", { name: "File actions", exact: true }).click()
    await page.getByRole("menuitem", { name, exact: true }).click()
  }
  const sidebar = () => page.locator('[data-slot="conversation-navigation"]').first()
  await page.goto(`${origin}/settings`)
  await page.getByRole("heading", { name: "Settings", exact: true }).waitFor()
  const settings = page.locator('[data-slot="settings-overlay"]')
  await settings.getByRole("combobox", { name: "Appearance", exact: true }).click()
  await page.getByRole("option", { name: "Dark", exact: true }).click()
  await page.waitForFunction(() => document.documentElement.classList.contains("dark"))
  assert.equal(await settings.getByText("Appearance", { exact: true }).count(), 1, "appearance has one home in General")
  assert.equal(await sidebar().getByText("Archived spaces", { exact: true }).count(), 0)
  for (const path of ["/models", "/channels", "/agent-nodes", "/system/users"]) assert.equal(await sidebar().locator(`a[href="${path}"]`).count(), 0)
  assert.equal(await page.locator('a[href="/system/users"]').count(), 0)
  for (const path of ["/account", "/channels", "/agent-nodes"]) assert.ok(await settings.locator(`a[href="${path}"]`).count())
  const modelsTab = settings.getByRole("button", { name: "Models", exact: true })
  await modelsTab.click()
  await settings.locator('a[href="/models"]').waitFor()
  siteRole = "admin"; await page.reload(); await page.locator('a[href="/system/users"]').waitFor()
  assert.equal(await sidebar().locator('a[href="/system/users"]').count(), 0); siteRole = "user"
  role = "viewer"
  await openDirectory("gone")
  await dock.getByText("The requested resource was not found.", { exact: true }).waitFor()
  assert.ok(page.url().endsWith("/chat/new"))
  assert.equal(await dock.getByText("private directory detail").count(), 0)
  assert.equal(await dock.getByText("You can view files in this space, but cannot edit them.").count(), 0)
  role = "owner"
  await openFile(); await page.getByText("Content A", { exact: true }).waitFor()
  accessFailure = 503
  await page.evaluate(() => window.dispatchEvent(new Event("focus")))
  await page.getByText("Permissions could not be refreshed. Writes are paused. Please retry.", { exact: false }).waitFor()
  assert.equal(await page.getByText("Content A", { exact: true }).count(), 1)
  assert.equal(await page.getByRole("button", { name: "Edit file", exact: true }).count(), 0)
  await page.waitForTimeout(300)
  assert.deepEqual(errors, [], "temporary permission errors must not cause a header render loop")
  accessFailure = 0
  await page.getByRole("button", { name: "Retry", exact: true }).click()
  await page.getByRole("button", { name: "Edit file", exact: true }).waitFor()
  await page.getByRole("button", { name: "Edit file", exact: true }).click()
  await page.locator('.cm-content[contenteditable="true"]').fill("Draft after downgrade")
  role = "viewer"
  rejectSave = true
  await page.getByRole("button", { name: "Save", exact: true }).click()
  await page.getByRole("button", { name: "Export draft", exact: true }).waitFor()
  await dock.getByText("Content A", { exact: true }).waitFor()
  assert.equal(await page.getByText("The requested resource was not found.", { exact: true }).count(), 0)
  await closeChangedFile("a.txt")
  role = "owner"; rejectSave = false
  await openFile()
  await page.getByRole("button", { name: "Edit file", exact: true }).click()
  await page.locator('.cm-content[contenteditable="true"]').fill("")
  rejectSave = true
  const accessesBefore = accessRequests
  await page.getByRole("button", { name: "Save", exact: true }).click()
  await page.getByRole("button", { name: "Export draft", exact: true }).waitFor()
  await dock.locator("[data-dockkit-tab]").filter({ hasText: "a.txt" }).waitFor({ state: "hidden" })
  assert.ok(accessRequests > accessesBefore, "object denial must refresh shared access")
  assert.equal(await page.locator('.cm-content[contenteditable="true"]').count(), 0)
  assert.equal(await dock.getByText("Content A", { exact: true }).count(), 0)
  const revokedDraft = page.waitForEvent("download")
  await page.getByRole("button", { name: "Export draft", exact: true }).click()
  const draft = await revokedDraft
  assert.ok(draft.suggestedFilename())
  let draftBytes = 0
  for await (const chunk of await draft.createReadStream()) draftBytes += chunk.length
  assert.equal(draftBytes, 0, "the user's empty draft is still exportable")
  await closeChangedFile("a.txt")
  rejectSave = false; left = false
  await openFile(); await page.getByText("Content A", { exact: true }).waitFor()
  await openAction("Version history")
  await page.getByRole("button", { name: /v0/ }).click()
  await page.getByText("Private historical text", { exact: true }).waitFor()
  revokeAfterRestore = true
  await page.getByRole("button", { name: "Restore this version", exact: true }).click()
  await page.getByRole("button", { name: "Restore version", exact: true }).click()
  await page.getByText("Private historical text", { exact: true }).waitFor({ state: "hidden" })
  await dock.locator("[data-dockkit-tab]").filter({ hasText: "a.txt" }).waitFor({ state: "hidden" })
  assert.equal(await page.getByText("Content A", { exact: true }).count(), 0)
  left = false; revokeAfterRestore = false
  await openFile(); await page.getByText("Content A", { exact: true }).waitFor()
  page.once("dialog", dialog => dialog.accept("folder"))
  await openAction("Move to…")
  while (!releaseStat) await page.waitForTimeout(10)
  await dock.locator("[data-dockkit-tab]").filter({ hasText: team.name }).first().click()
  await page.locator('[data-slot="workspace-files-navigation"]').getByRole("button", { name: "b.txt", exact: true }).click()
  await page.getByText("Content B", { exact: true }).waitFor()
  await page.getByRole("button", { name: "Edit file", exact: true }).click()
  await page.locator('.cm-content[contenteditable="true"]').fill("B draft")
  const lateDenial = page.waitForResponse(response => response.url().includes("/stat"))
  releaseStat(); await lateDenial; await page.waitForTimeout(100)
  assert.equal(await page.locator('.cm-content[contenteditable="true"]').textContent(), "B draft")
  assert.equal(await page.getByText("A membership removed", { exact: true }).count(), 0)
  await closeChangedFile("b.txt")
  await openFile(); await page.getByText("Content A", { exact: true }).waitFor()
  assert.equal(await dock.getByText("a.txt", { exact: true }).count() > 0, true)
  await openDirectory("notes", "sub")
  await dock.locator("header nav").getByText("sub", { exact: true }).waitFor()
  await dock.locator("header nav").getByRole("button", { name: "Open folder", exact: true }).click()
  await page.getByRole("menuitem", { name: "notes", exact: true }).click()
  await dock.locator("header nav").getByText("notes", { exact: true }).waitFor()
  await dock.getByRole("button", { name: "sub", exact: true }).waitFor()
  assert.ok(page.url().endsWith("/chat/new"))
  assert.equal(await page.getByRole("button", { name: "Up one level", exact: true }).count(), 0)
  assert.equal(await page.getByRole("heading", { name: team.name, exact: true }).count(), 0)
  await openFile(); await page.getByText("Content A", { exact: true }).waitFor()
  await page.evaluate(() => { window.__resourceBeforeRefresh = document.querySelector('[data-slot="resource-workbench"] > div') })
  assert.equal(await page.evaluate(() => Boolean(window.__resourceBeforeRefresh)), true, "capture the routed resource host, not the new outer main; permission reload may replace the page loading branch")
  await openAction("Archive space")
  await page.getByRole("alertdialog").getByRole("button", { name: "Cancel", exact: true }).click()
  assert.deepEqual(actions, [])
  await openAction("Archive space")
  await page.getByRole("alertdialog").getByRole("button", { name: "Archive space", exact: true }).click()
  await page.getByRole("button", { name: "File actions", exact: true }).click()
  await page.getByRole("menuitem", { name: "Restore space", exact: true }).waitFor()
  assert.ok(page.url().endsWith("/chat/new"))
  assert.equal(await page.getByRole("button", { name: "Edit file", exact: true }).count(), 0)
  assert.equal(await page.evaluate(() => window.__resourceBeforeRefresh.isConnected && window.__resourceBeforeRefresh === document.querySelector('[data-slot="resource-workbench"] > div')), true)
  await page.getByText("You are the last owner. Restore the space before managing ownership.", { exact: true }).waitFor()
  denied = true
  await openAction("Restore space")
  await page.getByRole("alertdialog").getByRole("button", { name: "Restore space", exact: true }).click()
  await page.getByText("permission changed", { exact: true }).waitFor()
  assert.equal(archived, true); denied = false
  await page.goto(`${origin}/team-spaces/archived`)
  await page.getByRole("button", { name: team.name, exact: true }).first().waitFor()
  assert.ok(page.url().endsWith("/team-spaces?status=archived"))
  await page.reload(); await page.getByRole("button", { name: team.name, exact: true }).first().click()
  await page.locator('[data-slot="workspace-files-navigation"]').getByRole("button", { name: "a.txt", exact: true }).click()
  await page.getByText("Content A", { exact: true }).waitFor()
  await openAction("Restore space")
  await page.getByRole("alertdialog").getByRole("button", { name: "Restore space", exact: true }).click()
  await page.getByRole("button", { name: "Edit file", exact: true }).waitFor()
  const teamName = team.name
  team.name = "工作空间".repeat(300)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(`${origin}/team-spaces/${team.id}/members`)
  // Resolve the mobile header and measure it together because the shell can replace it during navigation.
  await page.waitForFunction(name => {
    const header = document.querySelector('[data-slot="app-page-header"]')
    const scrollport = header?.closest('[data-slot="app-page-scroll"]')
    return header?.textContent.includes(name) && scrollport &&
      header.offsetHeight * 2 > scrollport.clientHeight && getComputedStyle(header).position === "static"
  }, team.name)
  await page.locator('select[aria-label*="next-owner"]').click({ trial: true })
  team.name = teamName
  await page.setViewportSize({ width: 1500, height: 950 })
  await page.goto(`${origin}/team-spaces/${team.id}/members`)
  await page.locator('select[aria-label*="next-owner"]').selectOption("owner")
  assert.equal(soleOwner, true)
  await page.getByRole("alertdialog").getByRole("button", { name: "Confirm", exact: true }).click()
  await page.waitForFunction(() => document.querySelector('select[aria-label*="next-owner"]')?.value === "owner")
  assert.equal(soleOwner, false)
  role = "viewer"; await page.reload(); await page.getByText("next-owner", { exact: true }).waitFor()
  assert.equal(await page.getByRole("button", { name: "Send invitation", exact: true }).count(), 0)
  assert.equal(await page.locator('select[aria-label*="next-owner"]').isDisabled(), true)
  await openFile(); await page.getByText("Content A", { exact: true }).waitFor()
  assert.equal(await page.getByRole("button", { name: "Edit file", exact: true }).count(), 0)
  role = "owner"; await openFile()
  await page.getByRole("button", { name: "Edit file", exact: true }).click()
  await page.locator('.cm-content[contenteditable="true"]').fill("My unsaved draft")
  await closeChangedFile("a.txt", "Cancel")
  await openSettings(page, "Fixture owner")
  await modelsTab.click()
  await settings.locator('a[href="/models"]').click()
  await page.waitForURL(origin + "/models")
  await page.getByRole("button", { name: "Continue draft", exact: true }).click()
  assert.ok((await page.locator(".cm-content").textContent()).includes("My unsaved draft"))
  await openAction("Archive space")
  await page.getByRole("alertdialog").getByRole("button", { name: "Archive space", exact: true }).click()
  await page.getByRole("button", { name: "Export draft", exact: true }).waitFor()
  const draftDownload = page.waitForEvent("download")
  await page.getByRole("button", { name: "Export draft", exact: true }).click()
  assert.equal((await draftDownload).suggestedFilename(), "a.txt")
  await closeChangedFile("a.txt")
  await openSettings(page, "Fixture owner")
  await modelsTab.click()
  await settings.locator('a[href="/models"]').click()
  await page.waitForURL(`${origin}/models`)
  await openSettings(page, "Fixture owner")
  await page.getByRole("heading", { name: "Settings", exact: true }).waitFor()
  assert.equal(await page.evaluate(() => localStorage.getItem("ineffable.auth.workspace_id")), personal.id, "browsing and lifecycle actions never replace execution workspace")
  archived = false
  await page.goto(`${origin}/team-spaces/new`)
  await page.locator("#team-workspace-name").fill("Team lifecycle")
  await page.locator('[data-slot="resource-workbench"] button[type="submit"]').click()
  await page.waitForURL(`${origin}/team-spaces/${team.id}/members`)
  assert.equal(created, 1)
  await page.locator('main input[type="email"]').fill("guest@example.com")
  await page.getByRole("button", { name: "Send invitation", exact: true }).click()
  await page.getByText("The invitation was created, but the email was not delivered. You can share the invitation link below.", { exact: true }).waitFor()
  assert.equal(invites, 1); assert.equal(created, 1)
  loseCreate = true
  await page.goto(`${origin}/team-spaces/new`)
  await page.locator("#team-workspace-name").fill("Uncertain create")
  await page.locator('[data-slot="resource-workbench"] button[type="submit"]').click()
  await page.waitForFunction(() => document.querySelector('[data-slot="resource-workbench"] button[type="submit"]')?.disabled)
  await page.getByText("The submission result is unknown. Check the list before creating again.", { exact: true }).waitFor()
  assert.equal(created, 2)
  for (const width of [320, 390, 768, 1200]) {
    await page.setViewportSize({ width, height: 900 })
    await page.goto(`${origin}/settings`)
    await page.getByRole("heading", { name: "Settings", exact: true }).waitFor()
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `settings fits ${width}px`)
    if (process.env.INTERACTION_SCREENSHOTS) await page.screenshot({ path: `/tmp/interaction-settings-${width}.png` })
  }
  await page.setViewportSize({ width: 1500, height: 950 })
  await openDirectory("notes", "sub")
  await dock.locator("header nav").getByText("sub", { exact: true }).waitFor()
  if (process.env.INTERACTION_SCREENSHOTS) await page.screenshot({ path: "/tmp/interaction-directory.png" })
  await openFile(); await openAction("Leave space")
  await page.getByRole("alertdialog").getByRole("button", { name: "Leave space", exact: true }).click()
  await page.waitForFunction(() => !document.querySelector('.cm-content[contenteditable="true"]')); await page.waitForURL(origin + "/chat/new"); assert.equal(left, true); left = false
  await openFile(); await openAction("Archive space"); failRefresh = true
  await page.getByRole("alertdialog").getByRole("button", { name: "Archive space", exact: true }).click()
  await page.getByText("Action succeeded, but the list could not refresh. Reload the page.", { exact: true }).waitFor()
  assert.equal(archived, true); assert.deepEqual(errors, [])
  console.log("PASS interaction lifecycle: clean sidebar/settings, archive deep links, readonly roles, handoff, dirty navigation, leave, refresh failure")
} finally { await browser?.close(); await server.close() }
