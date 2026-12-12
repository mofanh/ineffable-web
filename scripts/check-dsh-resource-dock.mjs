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
  const environment = "50000000-0000-4000-8000-000000000001"
  const workingDirectory = {
    id: "70000000-0000-4000-8000-000000000001",
    title: "Repository",
    environment_id: environment,
    path: "projects/repo",
  }
  const conversations = ids.map((id, i) => ({
    id, title: "Resource owner " + (i ? "B" : "A"), updated_at: "2026-11-23T00:00:00Z",
    working_directory_id: i ? null : workingDirectory.id,
  }))
  await page.route("**/gateway/v1/conversations/list*", route => route.fulfill({
    json: { conversations, working_directories: [workingDirectory] },
  }))
  await page.route("**/gateway/v1/conversations/get?*", route => route.fulfill({ json: conversations.find(row => route.request().url().includes(row.id)) }))
  await page.route("**/gateway/v1/conversations/messages?*", route => route.fulfill({ json: { messages: [], next_seq: 0, page: { has_older: false } } }))
  await page.route("**/gateway/v1/conversations/events?*", route => route.fulfill({ json: { events: [], next_seq: 0 } }))
  await page.route("**/gateway/v1/conversations/*/pending-inputs*", route => route.fulfill({ json: { pending_inputs: [] } }))
  await page.route("**/gateway/v1/conversations/run-observations/access?*", route => route.fulfill({ json: { allowed: false } }))
  await page.route("**/gateway/v1/plugins/agent-evolution?*", route => route.fulfill({ json: { eligible: false, iteration_requested: false, candidates: [] } }))
  await page.route("**/workbench/v1/session/history*", route => route.fulfill({ json: { messages: [], display_entries: [], has_more: false } }))
  await page.route("**/workbench/v1/session/follow*", route => route.fulfill({ json: { messages: [], has_more: false, timeline: [], conversation: conversations[0] } }))
  const otherEnvironment = "50000000-0000-4000-8000-000000000002"
  const terminalId = "60000000-0000-4000-8000-000000000001"
  await page.route("**/gateway/v1/sandbox/environments*", route => route.fulfill({ json: {
    providers: [
      { provider_id: "p", display_name: "Test machine", status: "online" },
      { provider_id: "p-team", display_name: "Test machine", status: "online" },
    ],
    environments: [
      { provider_id: "p", environment_id: environment, environment_type: "local", status: "ready" },
      { provider_id: "p-team", environment_id: otherEnvironment, workspace_id: team, environment_type: "local", status: "ready" },
    ].filter(env => !new URL(route.request().url()).searchParams.has("workspace_id") || env.workspace_id === team),
  } }))
  const launches = []
  let holdLaunch = false
  let releaseLaunch
  await page.route("**/gateway/v1/conversations/terminal", async route => {
    launches.push(route.request().postDataJSON())
    if (holdLaunch) await new Promise(resolve => { releaseLaunch = resolve })
    await route.fulfill({ json: { environment_id: environment, execution_session_id: terminalId, status: "queued" } })
  })
  await page.route("**/gateway/v1/sandbox/execution-sessions/" + terminalId + "*", route => route.fulfill({
    json: {
      environment_id: environment, execution_session_id: terminalId, status: "completed",
      metadata_json: { result: {
        kind: "terminal", status: "exited", output_tail: "Fixture terminal", next_cursor: 16,
        cursor_generation: 1, cursor_gap: false, exit_code: 0, tty: true,
      } },
    },
  }))
  await page.route("**/gateway/v1/sandbox/terminals/attach", route => route.fulfill({
    json: { ticket: "60000000-0000-4000-8000-000000000002", auto_acquire: false },
  }))
  await page.routeWebSocket("**/gateway/v1/sandbox/terminals/stream", socket => {
    socket.onMessage(message => {
      if (JSON.parse(message).type === "consumed") {
        socket.close()
        return
      }
      socket.send(JSON.stringify({
        type: "output", sequence: 1, text: "Fixture terminal", reset: true, complete: true,
        position: { cursor: 16, generation: 1 },
        state: { status: "exited", exit_code: 0, cols: 120, rows: 40, tty: true, writable: false, control_available: false },
      }))
    })
  })
  const objectId = "20000000-0000-4000-8000-000000000088"
  const current = "30000000-0000-4000-8000-000000000089"
  const delivered = "30000000-0000-4000-8000-000000000088"
  const object = { id: objectId, workspace_id: team, current_version_id: current, name: "weekly.md", path: "reports/weekly.md", kind: "file", mime_type: "text/markdown" }
  const reports = {
    id: "20000000-0000-4000-8000-000000000087",
    workspace_id: team, name: "reports", path: "reports", kind: "folder", parent_id: null,
  }
  const teamAccess = `**/gateway/v1/workspaces/${team}/access`
  let teamCanWrite = true
  await page.route(teamAccess, route => route.fulfill({ json: {
    workspace: { id: team, name: "Team", workspace_type: "team" },
    membership: { role: teamCanWrite ? "owner" : "member" },
    can_write: teamCanWrite,
  } }))
  const createdFile = {
    ...object, id: "20000000-0000-4000-8000-000000000091", name: "deferred.md", path: "deferred.md",
    parent_id: null, current_version_id: "30000000-0000-4000-8000-000000000091",
  }
  const releaseCreate = Promise.withResolvers()
  let createdFileExists = false
  await page.route(`**/gateway/v1/workspaces/${team}/files`, async route => {
    assert.equal(route.request().postDataJSON().name, createdFile.name)
    await releaseCreate.promise
    createdFileExists = true
    return route.fulfill({ json: { object: createdFile, version: {
      id: createdFile.current_version_id, object_id: createdFile.id, version_no: 1,
      size_bytes: 0, mime_type: createdFile.mime_type,
    } } })
  })
  const teamDirectoryReads = []
  await page.route(`**/gateway/v1/workspaces/${team}/directory?*`, route => {
    const path = new URL(route.request().url()).searchParams.get("path")
    teamDirectoryReads.push(path)
    const objects = path === "reports" ? [{ ...object, parent_id: reports.id }] : createdFileExists ? [reports, createdFile] : [reports]
    return route.fulfill({ json: { objects, next_cursor: null } })
  })
  const paragraphs = Array.from({ length: 65 }, (_, index) => "## Section " + (index + 1) + "\n\nReview notes for this section.").join("\n\n")
  const jumpLink = "[Jump to delivered section](workspace://" + team + "/" + objectId + "/" + delivered + "#section-15)"
  const markdown = id => (id === delivered ? "# Delivered report" : "# Current report\n\n" + jumpLink) + "\n\n" + paragraphs
  const version = id => ({ id, object_id: objectId, version_no: id === current ? 2 : 1, size_bytes: Buffer.byteLength(markdown(id)), mime_type: "text/markdown" })
  const lookedUp = []
  const bodies = []
  let deliveredForbidden = false
  await page.route(url => url.pathname === "/gateway/v1/workspace-objects/" + objectId || (url.pathname === "/workbench/v1/workspace/stat" && url.searchParams.get("object_id") === objectId), route => {
    const id = new URL(route.request().url()).searchParams.get("version_id") || current
    lookedUp.push(id)
    if (deliveredForbidden && id === delivered) return route.fulfill({ status: 403, json: { error: "Access denied" } })
    return route.fulfill({ json: { object, version: version(id) } })
  })
  await page.route(url => url.pathname.startsWith("/gateway/v1/workspace-object-versions/") || url.pathname === "/workbench/v1/workspace/content", route => {
    const url = new URL(route.request().url())
    const id = url.searchParams.get("version_id") ?? url.pathname.split("/").at(-2)
    bodies.push(id)
    return route.fulfill({ json: { object, version: version(id), content: markdown(id) } })
  })
  let reads = 0
  const handles = new Map()
  const machineFile = "/test/projects/repo/notes/report.md"
  let machineContent = "Machine content"
  await page.route("**/gateway/v1/sandbox/execution-requests/file", async route => {
    const { operation } = route.request().postDataJSON()
    const id = "s-" + ++reads
    handles.set(id, operation)
    await route.fulfill({ json: { environment_id: environment, execution_session_id: id, status: "queued" } })
  })
  await page.route("**/gateway/v1/sandbox/execution-sessions/s-*", route => {
    const id = route.request().url().split("/").pop()
    const op = handles.get(id)
    const result = op.operation === "list_dir"
      ? { kind: "list_dir", entries: op.path === workingDirectory.path
        ? [{ name: "notes", path: "/test/projects/repo/notes", is_dir: true, size_bytes: 0 }]
        : [{ name: "report.md", path: machineFile, is_dir: false, size_bytes: 12 }] }
      : { kind: "read_file", content: machineContent, metadata: { truncated: false } }
    return route.fulfill({ json: { execution_session_id: id, environment_id: environment, status: "completed", metadata_json: { result } } })
  })
  await page.goto(server.resolvedUrls.local[0] + "chat")
  const openByText = text => page.getByText(text, { exact: true }).first().click()
  const opener = page.locator('[data-slot="workbench-conversation-header"]').getByRole("button", { name: "Resources", exact: true })
  const dock = page.locator('[data-slot="resource-dock"]')
  const locations = dock.locator("[data-file-locations]").filter({ visible: true })
  const pathbar = dock.locator("[data-resource-pathbar]").filter({ visible: true })
  const guide = dock.locator("[data-sidebar-right-guide]")
  const strip = page.locator("[data-dockkit-strip]")
  const startTab = dock.getByRole("tab", { name: /^Start(?: Close tab)?$/ })
  const terminalEntry = guide.getByRole("button", { name: "New terminal", exact: true })
  const terminalOption = page.getByRole("menuitem", { name: "Test machine 00000001", exact: true })
  const filesEntry = guide.locator('[data-sidebar-right-guide-entry="files"]')
  const hide = strip.getByRole("button", { name: "Hide resource", exact: true })
  const assertPaneFocus = () => page.waitForFunction(() => document.activeElement?.matches("[data-dockkit-pane-active]"))
  await opener.press("Enter")
  await guide.waitFor()
  assert.ok(await startTab.evaluate(tab => document.activeElement === tab), "opening places keyboard focus in the resource pane")
  assert.ok(await terminalEntry.isDisabled(), "a draft does not create a terminal without a conversation")
  assert.equal(launches.length, 0)
  await filesEntry.press("Enter")
  const online = locations.getByRole("region", { name: "Online spaces", exact: true })
  await online.getByRole("button", { name: "Personal", exact: true }).waitFor()
  await online.getByRole("button", { name: "Team", exact: true }).waitFor()
  await locations.getByRole("region", { name: "Machine directories", exact: true }).waitFor()
  assert.equal(await pathbar.locator("[data-path-label]").getAttribute("title"), "File locations")
  assert.equal(reads, 0, "showing locations does not read machine directories")
  await assertPaneFocus()
  assert.equal(await startTab.count(), 0, "the files entry replaces Start without leaving the draft")
  assert.equal(new URL(page.url()).pathname, "/chat/new")
  await hide.click()
  await opener.waitFor()
  assert.ok(await opener.evaluate(button => document.activeElement === button), "hiding returns keyboard focus to the resource opener")
  await openByText(conversations[0].title)
  await page.waitForURL("**/chat/" + ids[0])
  await opener.click()
  await startTab.waitFor()
  assert.equal(await startTab.getAttribute("aria-selected"), "true")
  assert.equal(await dock.locator("[data-dockkit-add-tab]").count(), 0, "a pane with Start already open has no add button")
  assert.equal(await startTab.locator("[data-dockkit-tab-close]").count(), 0, "the sole Start tab stays in the pane")
  assert.equal(await opener.count(), 0, "the open control has moved out of the conversation header")
  await strip.getByRole("button", { name: "Split pane", exact: true }).click()
  await startTab.nth(1).waitFor()
  const idlePane = dock.locator("[data-dockkit-pane]:not([data-dockkit-pane-active])")
  const paneId = await idlePane.getAttribute("data-dockkit-pane")
  const fromPane = dock.locator(`[data-dockkit-pane="${paneId}"]`)
  const fromFilesEntry = fromPane.locator('[data-sidebar-right-guide-entry="files"]')
  const shortcut = await fromFilesEntry.getAttribute("aria-keyshortcuts")
  assert.match(shortcut, /^(Meta|Control)\+Alt\+P$/)
  await fromFilesEntry.focus()
  await page.keyboard.press(shortcut)
  await fromPane.getByRole("button", { name: "Personal", exact: true }).waitFor()
  await assertPaneFocus()
  assert.equal(await startTab.count(), 1, "the other pane keeps its own Start page")
  await startTab.click()
  await fromPane.getByRole("button", { name: "Team", exact: true }).press("Enter")
  await fromPane.locator('[data-slot="workspace-files-navigation"]').waitFor()
  assert.equal(await startTab.count(), 1, "opening a directory replaces the file locations in its own pane")
  const reportsFolder = fromPane.getByRole("button", { name: "reports", exact: true })
  await reportsFolder.click()
  const weekly = fromPane.getByRole("button", { name: "weekly.md", exact: true })
  await weekly.waitFor()
  const expandedTeamTree = await weekly.elementHandle()
  const directoryTab = fromPane.getByRole("tab", { name: /^Team(?: Close tab)?$/ })
  await startTab.click()
  teamCanWrite = false
  const previewAccess = page.waitForResponse(teamAccess)
  const readsBeforePreview = teamDirectoryReads.length
  await weekly.press("Enter")
  await previewAccess
  await fromPane.getByRole("heading", { name: "Current report", exact: true }).waitFor()
  assert.equal(await startTab.count(), 1, "a file opens beside its directory tab in the originating pane")
  const previewTab = fromPane.getByRole("tab", { name: /^weekly\.md/ })
  await directoryTab.click()
  await fromPane.getByText("You can view files in this space, but cannot edit them.", { exact: true }).waitFor()
  assert.equal(await reportsFolder.getAttribute("aria-expanded"), "true")
  await weekly.waitFor()
  assert.ok(await expandedTeamTree.evaluate(node => node.isConnected), "returning to the directory preserves the expanded branch")
  assert.equal(teamDirectoryReads.length, readsBeforePreview, "access revalidation does not reload the directory")
  teamCanWrite = true
  await page.evaluate(() => window.dispatchEvent(new Event("focus")))
  const createRequest = page.waitForRequest(`**/gateway/v1/workspaces/${team}/files`)
  await fromPane.getByRole("button", { name: "Create in Team", exact: true }).click()
  page.once("dialog", dialog => dialog.accept(createdFile.name))
  await page.getByRole("menuitem", { name: "New file", exact: true }).click()
  const creating = await createRequest
  await previewTab.click()
  releaseCreate.resolve()
  await (await creating.response()).finished()
  await dock.getByText(createdFile.name, { exact: true }).waitFor({ state: "attached" })
  assert.equal(await previewTab.getAttribute("aria-selected"), "true", "a late create receipt must not change the selected file")
  await directoryTab.click()
  await fromPane.getByRole("button", { name: createdFile.name, exact: true }).waitFor()
  await previewTab.click()
  const closedReader = await fromPane.locator("[data-resource-scroll]").filter({ visible: true }).elementHandle()
  await previewTab.hover()
  await previewTab.locator("[data-dockkit-tab-close]").click()
  assert.equal(await closedReader.evaluate(node => node.isConnected), false, "closing the tab releases its retained reader")
  await fromPane.locator("[data-dockkit-tab]").hover()
  await fromPane.locator("[data-dockkit-tab-close]").click()
  await fromPane.waitFor({ state: "detached" })
  await startTab.nth(1).waitFor({ state: "detached" })
  await guide.getByRole("button", { name: "More tools", exact: true }).click()
  const plugins = page.getByRole("menuitem", { name: "Browse plugins", exact: true })
  assert.equal(await plugins.getAttribute("href"), "/plugins")
  await plugins.click()
  await page.waitForURL("**/plugins")
  await page.goBack()
  await page.waitForURL("**/chat/" + ids[0])
  await startTab.waitFor()

  holdLaunch = true
  await terminalEntry.click()
  await page.getByRole("menuitem", { name: "Test machine · Team 00000002", exact: true }).waitFor()
  const startRequest = page.waitForRequest(request => new URL(request.url()).pathname.endsWith("/conversations/terminal"))
  await terminalOption.click()
  await startRequest
  await openByText(conversations[1].title)
  await page.waitForURL("**/chat/" + ids[1])
  await opener.click()
  await startTab.waitFor()
  holdLaunch = false
  releaseLaunch()
  assert.equal(await dock.locator("[data-sandbox-terminal]").count(), 0)
  await page.goBack()
  await page.waitForURL("**/chat/" + ids[0])
  await startTab.waitFor()
  await terminalEntry.click()
  await terminalOption.click()
  await dock.locator("[data-sandbox-terminal]").waitFor()
  assert.equal(await startTab.count(), 0, "a terminal replaces the Start tab that opened it")
  assert.deepEqual(launches, [
    { conversation_id: ids[0], environment_id: environment },
    { conversation_id: ids[0], environment_id: environment },
  ])
  await dock.getByRole("button", { name: "New tab", exact: true }).press("Enter")
  await startTab.waitFor()
  await assertPaneFocus()
  await filesEntry.focus()
  await page.keyboard.press(shortcut)
  await dock.getByRole("button", { name: "Personal", exact: true }).waitFor()
  await assertPaneFocus()
  assert.equal(await startTab.count(), 0, "the file shortcut reuses the active Start slot")
  const historyLength = await page.evaluate(() => history.length)
  assert.equal(await page.locator('[data-slot="workspace-navigation"]').count(), 0)
  await openVersion(page, team, objectId, delivered)
  await dock.getByRole("heading", { name: "Delivered report" }).waitFor()
  const reader = dock.locator("[data-resource-scroll]").filter({ visible: true })
  await pathbar.getByText("Differs from current version", { exact: true }).waitFor()
  const deliveredTab = dock.locator("[data-dockkit-tab]").getByText("weekly.md · v1", { exact: true })
  const position = 640
  const assertReadingPosition = async offset => page.waitForFunction(expected =>
    [...document.querySelectorAll("[data-resource-scroll]")].some(node => node.clientHeight > 0 && node.scrollTop === expected), offset)
  assert.equal(await pathbar.locator("[data-path-label]").getAttribute("title"), object.path)
  assert.equal(await pathbar.getByRole("button", { name: "Edit file", exact: true }).count(), 0)
  const pathbarTop = (await pathbar.boundingBox()).y
  assert.equal((await strip.boundingBox()).height, 38)
  assert.equal((await pathbar.boundingBox()).height, 38)
  await reader.evaluate((node, offset) => { node.scrollTop = offset }, position)
  await assertReadingPosition(position)
  const deliveredReader = await reader.elementHandle()
  const deliveredReads = () => [lookedUp.filter(id => id === delivered).length, bodies.filter(id => id === delivered).length]
  const readOnce = deliveredReads()
  assert.equal((await pathbar.boundingBox()).y, pathbarTop, "only the document scrolls under its fixed pathbar")
  await dock.getByRole("button", { name: /open current/i }).click()
  await dock.getByRole("heading", { name: "Current report" }).waitFor()
  await pathbar.getByRole("button", { name: "Edit file", exact: true }).waitFor()
  await assertReadingPosition(0)
  await deliveredTab.click()
  await dock.getByRole("heading", { name: "Delivered report" }).waitFor()
  await assertReadingPosition(position)
  assert.ok(await deliveredReader.evaluate(node => node.isConnected), "returning from the current version preserves the same preview body")
  assert.deepEqual(deliveredReads(), readOnce, "switching versions does not request the retained document again")
  await hide.click()
  await dock.waitFor({ state: "hidden" })
  await opener.click()
  await assertReadingPosition(position)
  assert.ok(await deliveredReader.evaluate(node => node.isConnected), "hiding the sidebar preserves its visited document bodies")
  assert.deepEqual(deliveredReads(), readOnce, "opening the sidebar keeps the retained file without a new read")
  const chipRect = await deliveredTab.boundingBox()
  await page.mouse.move(chipRect.x + chipRect.width / 2, chipRect.y + chipRect.height / 2)
  await page.mouse.down()
  await page.mouse.move(420, 330, { steps: 12 })
  await page.mouse.up()
  const floatingDoc = dock.locator("[data-dockkit-float]")
  await floatingDoc.getByRole("heading", { name: "Delivered report" }).waitFor()
  assert.ok(await deliveredReader.evaluate((node, offset) => node.closest("[data-dockkit-float]") && node.scrollTop === offset, position))
  await floatingDoc.getByRole("button", { name: "Dock", exact: true }).click()
  await floatingDoc.waitFor({ state: "detached" })
  await deliveredTab.click()
  await assertReadingPosition(position)
  assert.ok(await deliveredReader.evaluate(node => node.isConnected), "docking the float keeps the original reader")
  assert.deepEqual(deliveredReads(), readOnce, "moving a tab between a pane and a float does not reload it")

  const currentTab = dock.locator("[data-dockkit-tab]").getByText("weekly.md", { exact: true })
  const currentTabId = await dock.getByRole("tab", { name: /^weekly\.md(?: Close tab)?$/ }).getAttribute("data-dockkit-tab")
  await currentTab.click()
  await dock.getByRole("button", { name: "Jump to delivered section" }).click()
  await dock.getByRole("heading", { name: "Delivered report" }).waitFor()
  await page.waitForFunction(() => {
    const body = [...document.querySelectorAll("[data-resource-scroll]")].find(node => node.clientHeight > 0)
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
  const deliveredTabId = await dock.getByRole("tab", { name: /^weekly\.md · v1/ }).getAttribute("data-dockkit-tab")
  const currentLookups = lookedUp.filter(id => id === current).length
  await page.reload()
  await dock.getByRole("heading", { name: "Delivered report" }).waitFor()
  await assertReadingPosition(laterPosition)
  assert.equal(lookedUp.filter(id => id === current).length, currentLookups, "an unvisited restored tab stays unloaded")
  assert.equal(await page.evaluate(key => JSON.parse(localStorage.getItem(key)).offset, positionKey), laterPosition)
  const hiddenPosition = 1950
  await reader.evaluate((node, offset) => new Promise(resolve => {
    node.addEventListener("scrollend", event => event.stopImmediatePropagation(), { capture: true })
    node.addEventListener("scroll", () => resolve(), { once: true })
    node.scrollTop = offset
  }), hiddenPosition)
  await dock.locator(`[data-dockkit-tab="${currentTabId}"]`).click()
  await dock.getByRole("heading", { name: "Current report" }).waitFor()
  await page.reload()
  await dock.getByRole("heading", { name: "Current report" }).waitFor()
  await dock.locator(`[data-dockkit-tab="${deliveredTabId}"]`).click()
  await dock.getByRole("heading", { name: "Delivered report" }).waitFor()
  await assertReadingPosition(hiddenPosition)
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
  await dock.locator(`[data-dockkit-tab="${currentTabId}"]`).click()
  await dock.getByRole("heading", { name: "Current report" }).waitFor()
  deliveredForbidden = true
  const denied = page.waitForResponse(response => new URL(response.url()).searchParams.get("version_id") === delivered && response.status() === 403)
  await page.evaluate(address => {
    window.dispatchEvent(new CustomEvent("ineffable:workspace-document:refresh", { detail: address }))
  }, "dsh-resource://workspace-file/" + team + "/" + objectId + "/" + delivered)
  await denied
  await dock.getByText("Delivered report", { exact: true }).waitFor({ state: "detached" })
  await dock.locator(`[data-dockkit-tab="${deliveredTabId}"]`).click()
  await dock.getByRole("status").filter({ hasText: "File reference is unavailable or access was denied" }).waitFor()
  deliveredForbidden = false
  await dock.getByRole("button", { name: "Retry", exact: true }).click()
  await dock.getByRole("heading", { name: "Delivered report" }).waitFor()
  await assertReadingPosition(refreshedPosition)
  assert.ok(lookedUp.includes(delivered) && lookedUp.includes(current))
  assert.equal(await page.evaluate(() => history.length), historyLength)
  await pathbar.getByRole("button", { name: "Files", exact: true }).click()
  const currentDirectory = locations.getByRole("button", { name: "Repository Current working directory", exact: true })
  await currentDirectory.waitFor()
  const machineScope = locations.getByRole("combobox", { name: "Environment source", exact: true })
  const scopedMachines = page.waitForResponse(response => {
    const url = new URL(response.url())
    return url.pathname.endsWith("/sandbox/environments") && url.searchParams.get("workspace_id") === team
  })
  await machineScope.selectOption(team)
  await scopedMachines
  await currentDirectory.waitFor({ state: "detached" })
  await locations.getByRole("button", { name: "Test machine Ready", exact: true }).waitFor()
  await machineScope.selectOption("")
  await currentDirectory.click()
  const notes = dock.getByRole("button", { name: "notes", exact: true })
  await notes.waitFor()
  assert.equal(await pathbar.locator("[data-path-label]").getAttribute("title"), workingDirectory.path)
  const refreshDirectory = page.waitForRequest("**/gateway/v1/sandbox/execution-requests/file")
  await pathbar.getByRole("button", { name: "Refresh", exact: true }).click()
  assert.deepEqual((await refreshDirectory).postDataJSON().operation, {
    operation: "list_dir", path: workingDirectory.path, limit: 100,
  })
  await notes.click()
  const report = dock.getByRole("button", { name: "report.md", exact: true })
  await report.waitFor()
  assert.equal(await notes.getAttribute("aria-expanded"), "true")
  assert.equal(await pathbar.locator("[data-path-label]").getAttribute("title"), workingDirectory.path)
  assert.equal(await pathbar.getByRole("button", { name: "Parent directory", exact: true }).count(), 0)
  await notes.click()
  await report.waitFor({ state: "detached" })
  assert.equal(await notes.getAttribute("aria-expanded"), "false")
  await notes.click()
  await report.click()
  await dock.getByText("Machine content", { exact: true }).waitFor()
  assert.equal(await pathbar.locator("[data-path-label]").getAttribute("title"), machineFile)
  assert.equal(await reader.locator("[data-document-markdown]").count(), 1)
  assert.equal(await dock.getByRole("tab", { name: /^Files/ }).count(), 1, "opening a file keeps its directory tab")
  const machineReader = await reader.elementHandle()
  await dock.getByRole("tab", { name: /^Files/ }).click()
  await report.waitFor()
  assert.equal(await notes.getAttribute("aria-expanded"), "true", "the opened Sandbox directory retains its expanded folders")
  await dock.getByRole("tab", { name: /^report\.md(?: Close tab)?$/ }).click()
  await dock.getByText("Machine content", { exact: true }).waitFor({ state: "visible" })
  assert.ok(await machineReader.evaluate(node => node.isConnected), "the Sandbox file keeps its existing read window")
  assert.deepEqual([...handles.values()].map(op => [op.operation, op.path]), [
    ["list_dir", workingDirectory.path],
    ["list_dir", workingDirectory.path],
    ["list_dir", "/test/projects/repo/notes"],
    ["list_dir", "/test/projects/repo/notes"],
    ["read_file", machineFile],
  ])
  machineContent = "Machine content after refresh"
  const rereadMachine = page.waitForRequest("**/gateway/v1/sandbox/execution-requests/file")
  await pathbar.getByRole("button", { name: "Refresh", exact: true }).click()
  assert.deepEqual((await rereadMachine).postDataJSON().operation, {
    operation: "read_file", path: machineFile, offset: 1, limit: 200,
  })
  await dock.getByText(machineContent, { exact: true }).waitFor()
  assert.equal(new URL(page.url()).pathname, "/chat/" + ids[0])
  assert.equal(await page.evaluate(() => history.length), historyLength)
  await openByText(conversations[1].title)
  await page.waitForURL("**/chat/" + ids[1])
  assert.equal(await page.getByText(machineContent, { exact: true }).count(), 0)
  await page.goBack()
  await page.waitForURL("**/chat/" + ids[0])
  await dock.getByText(machineContent, { exact: true }).waitFor()
  await page.goForward()
  await page.waitForURL("**/chat/" + ids[1])
  await page.goBack()
  await page.waitForURL("**/chat/" + ids[0])
  await page.evaluate(id => localStorage.setItem("ineffable.chat.conversation_id", id), ids[1])
  await page.reload()
  await dock.getByText(machineContent, { exact: true }).waitFor()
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
  let blockedLookups = 0
  await page.route("**/gateway/v1/conversations/get?*" + blocked + "*", route => {
    const transient = ++blockedLookups === 1
    return route.fulfill({
      status: transient ? 503 : 404,
      json: { error: transient ? "Conversation lookup unavailable" : "Conversation not found" },
    })
  })
  await page.goto(new URL("/chat/" + blocked, page.url()).href)
  const retryLookup = page.getByRole("button", { name: "Retry" })
  await retryLookup.waitFor()
  assert.equal(await page.locator("[data-slot=chat-workbench]").isVisible(), false)
  await retryLookup.click()
  await page.waitForURL("**/chat/new")
  assert.equal(blockedLookups, 2)
  assert.equal(await dock.isVisible(), false, "a missing conversation cannot restore its resource dock")
  assert.ok(!fixture.requests.some(r => /conversations\/(create|send)$/.test(r.path)))
  assert.deepEqual(fixture.errors, [])
  assert.ok(team !== workspace)
  console.log("DSH Start, Files, Sandbox terminal, plugin entry, versioned reading and session resource ownership passed.")
} finally { await browser.close(); await server.httpServer.close() }
