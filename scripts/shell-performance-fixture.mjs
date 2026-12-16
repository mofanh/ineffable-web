export const workspace = "10000000-0000-4000-8000-000000000001"
export const team = "10000000-0000-4000-8000-000000000002"
export const imageId = "20000000-0000-4000-8000-000000000001"
const version = "30000000-0000-4000-8000-000000000001"
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l9sAAAAASUVORK5CYII=", "base64")
export const image = { workspace_id: workspace, object_id: imageId, version_id: version, mime_type: "image/png", width: 1, height: 1, size_bytes: png.length }
const workspaces = [{ id: workspace, name: "Personal", workspace_type: "personal" }, { id: team, name: "Team", workspace_type: "team" }]
const object = { id: imageId, workspace_id: workspace, kind: "file", parent_id: null, name: "sample.png", path: "sample.png", mime_type: "image/png", current_version_id: version, updated_at: "2026-09-23T00:00:00Z" }

export async function installShellFixture(page, open, { leftOpen = true, role = "user" } = {}) {
  const requests = [], errors = [], unexpected = []
  page.on("request", request => requests.push({ path: new URL(request.url()).pathname, method: request.method(), auth: request.headers().authorization }))
  page.on("pageerror", error => errors.push(error.message))
  await page.addInitScript(({ open, leftOpen }) => {
    if (window.top !== window) return
    if (typeof leftOpen === "boolean") {
      document.cookie = `sidebar_state=${leftOpen}; path=/`
      localStorage.setItem("ineffable.ui.navigation.user.open", String(leftOpen))
    }
    window.__shellRenders = { shell: 0, navigation: 0, files: 0, chat: 0 }
    window.__shellFocusReturnReads = 0
    window.__shellLongTasks = []
    window.__shellNotifications = []
    window.addEventListener("ineffable:app-notification", event => window.__shellNotifications.push(event.detail))
    new PerformanceObserver(list => window.__shellLongTasks.push(...list.getEntries().map(e => e.duration))).observe({ type: "longtask" })
    localStorage.setItem("ineffable.auth.access_token", "fixture-token")
    localStorage.setItem("ineffable.auth.session_id", "fixture-session")
    localStorage.setItem("ineffable.auth.access_expires_at", String(Date.now() / 1000 + 3600))
    localStorage.setItem("ineffable.chat.new_conversation_draft", "true")
    localStorage.setItem("ineffable.ui.right-sidebar.open", String(open))
    localStorage.setItem("ineffable.ui.language", "en-US")
  }, { open, leftOpen })
  await page.route("**/gateway/**", async route => {
    const request = route.request(), path = new URL(request.url()), p = path.pathname
    const second = request.headers().authorization === "Bearer fixture-token-b"
    let body
    if (request.method() !== "GET") unexpected.push(`${request.method()} ${p}`)
    if (p.endsWith("/auth/me")) body = { user: { id: second ? "user-b" : "user", email: "fixture@example.test", display_name: second ? "Second owner" : "Fixture owner", role, status: "active" }, workspaces, current_workspace_id: workspace }
    else if (p.endsWith("/conversations/list")) body = { conversations: [] }
    else if (p.endsWith("/channel-connections")) body = []
    else if (p.endsWith("/access")) body = { workspace: workspaces.find(item => item.id === p.split("/").at(-2)), membership: { role: "owner" }, can_write: true }
    else if (p.endsWith("/directory")) {
      const id = p.split("/").at(-2)
      body = { workspace_id: id, next_cursor: null, objects: [object, ...Array.from({ length: 100 }, (_, i) => ({ id: "20000000-0000-4000-8000-" + String(i + 2).padStart(12, "0"), workspace_id: id, kind: "file", parent_id: null, name: `File ${i}.md`, path: `File ${i}.md`, created_at: "2026-09-23T00:00:00Z", updated_at: "2026-09-23T00:00:00Z" }))] }
    } else if (p.endsWith("/workspace-invitations/incoming")) body = { invitations: [] }
    else if (p.endsWith("/models/profiles")) body = { profiles: [{ id: "model", display_name: "Fixture model", input_modalities: ["text", "image"] }] }
    else if (p.endsWith("/sandbox/environments")) body = { providers: [], environments: [] }
    else if (p.endsWith("/sandbox/tool-permissions")) body = { environments: [] }
    else if (p.endsWith("/conversations/capability-catalog")) body = { items: [] }
    else if (p.endsWith("/plugins/packages")) body = { admin: false, available: [], installed: builtinPackages() }
    else if (p.endsWith("/plugins/workbench")) body = { available: [], installed: [] }
    else if (p.endsWith("/conversations/activity") && path.searchParams.get("group") === "active_commands") body = { items: [], total: 0, next: null }
    else if (p.endsWith("/capability-exposure/policy")) body = { selection: { mode: "smart" }, capability_exposure_policy: { policy: { allowed_modes: ["smart"], exposure_budget: { max_count: 24 } } } }
    else if (p.endsWith("/conversations/preferences")) body = { timezone: "UTC", version: 1, defaults_json: {} }
    else if (request.method() === "GET" && /^\/gateway\/v1\/conversations\/[^/]+\/goal$/.test(p)) body = null
    else if (request.method() === "GET" && /^\/gateway\/v1\/conversations\/[^/]+\/tool-permissions$/.test(p)) body = { read_only: false, revision: 0, sandbox_environment_id: null, full_access: null }
    else if (request.method() === "GET" && /^\/gateway\/v1\/conversations\/[^/]+\/planning$/.test(p)) {
      body = { mode: { revision: 0, active: false, pending: null, entered: false }, todo: null }
    } else if (p === "/gateway/v1/workspace-objects/" + imageId) body = { object, version: { id: version, object_id: imageId, version_no: 1, size_bytes: png.length, mime_type: "image/png" } }
    else if (p.endsWith("/versions")) body = { object, versions: [{ id: version, version_no: 1 }] }
    else if (p.endsWith("/image")) body = { image }
    else if (p.endsWith("/image-preview") || p.endsWith("/raw")) return route.fulfill({ contentType: "image/png", body: png })
    else { unexpected.push(p); return route.fulfill({ status: 404, json: { error: "Unexpected fixture API" } }) }
    // Keep concurrent initialization calls in flight long enough to measure coalescing.
    await new Promise(resolve => setTimeout(resolve, 80))
    await route.fulfill({ json: body })
  })
  return { requests, errors, unexpected }
}

export const apiRequests = requests => requests.filter(r => r.path.startsWith("/gateway/"))
export const countPath = (requests, suffix) => requests.filter(r => r.path.endsWith(suffix)).length

export async function waitForShell(page) {
  await page.locator("[data-sidebar-toggle]").waitFor({ state: "attached" })
  await page.locator('[data-slot="workbench-conversation-header"]').waitFor({ state: "attached" })
  await page.waitForLoadState("networkidle")
}

export async function openWorkspaceRoot(page, name = "Personal") {
  const dock = page.locator('[data-slot="resource-dock"]')
  const opener = page.locator('[data-slot="workbench-conversation-header"]').getByRole("button", { name: /^(Workspace|Resources|工作区|资源)$/ })
  // An already-open dock can be restored directly after a reload.
  await dock.or(opener).filter({ visible: true }).first().waitFor()
  if (!await dock.isVisible()) {
    await opener.click()
    await dock.waitFor()
  }
  const locations = dock.getByRole("button", { name, exact: true })
  if (!await locations.isVisible()) {
    const startFiles = dock.locator('[data-sidebar-right-guide-entry="files"]').filter({ visible: true }).first()
    const files = dock.locator('[data-dockkit-tab]').filter({ hasText: "Files" }).first()
    if (await startFiles.isVisible()) await startFiles.click()
    else if (await files.isVisible()) await files.click()
    if (!await locations.isVisible()) {
      const back = dock.getByRole("button", { name: /^(Files|文件)$/ })
      if (await back.count()) await back.first().click()
    }
  }
  await locations.click()
}

export async function measureToggle(page) {
  return page.evaluate(async () => {
    window.__shellRenders = { shell: 0, navigation: 0, files: 0, chat: 0 }
    window.__shellFocusReturnReads = 0
    window.__shellLongTasks = []
    const samples = []
    let firstFrameMs = 0, previous = performance.now()
    const start = previous
    const done = new Promise(resolve => {
      const frame = timestamp => {
        if (!samples.length) firstFrameMs = performance.now() - start
        samples.push(timestamp - previous)
        previous = timestamp
        if (timestamp - start < 600) requestAnimationFrame(frame)
        else resolve()
      }
      requestAnimationFrame(frame)
    })
    document.querySelector("[data-sidebar-toggle]").click()
    await done
    const values = samples.slice(1).sort((a, b) => a - b)
    return { renders: window.__shellRenders, focusReturnReads: window.__shellFocusReturnReads, firstFrameMs, frames: samples.length, p95: values[Math.ceil(values.length * .95) - 1], max: Math.max(...values), longTasks: window.__shellLongTasks,
      gap: document.querySelector("[data-rightbar-col]").previousElementSibling.getBoundingClientRect().left }
  })
}

export function builtinPackages() {
  return ["subagents", "web", "long-task", "loop", "sandbox", "machine", "space"].map(builtin => ({
    builtin, enabled: true, active: true, approved: true, config: {}, revision: "host-" + builtin,
    manifest: { api_version: 1, id: "ineffable.builtin." + builtin, publisher: "ineffable",
      name: builtin, version: "1.0.0", description: builtin, slots: ["detail"], actions: ["settings"],
      permissions: [], dependencies: [] },
  }))
}
