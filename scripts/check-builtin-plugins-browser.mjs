import assert from "node:assert/strict"
import { existsSync } from "node:fs"
import { chromium } from "playwright-core"
import { createServer, preview } from "vite"
import { builtinPackages, countPath, installShellFixture, team } from "./shell-performance-fixture.mjs"

const executablePath = [
  process.env.CHROME_PATH,
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
].find((path) => path && existsSync(path))
assert.ok(executablePath)
const production = process.argv.includes("--production")
const address = { host: "127.0.0.1", port: 0 }
const server = production ? await preview({ preview: address }) : await createServer({ logLevel: "error", server: address })
const deployment = {
  subagent_depth: 2, subagent_concurrency: 4, subagent_wait_ms: 30000,
  tool_parallel: 4, max_turns: 30,
  sandbox_enabled: true, command_timeout_seconds: 30, terminal_yield_ms: 1000, terminal_output_bytes: 16000,
}
const settingsPath = "/gateway/v1/plugins/builtins"
const longTask = { default_round_limit: 19, todo_allow_parallel: false, todo_reminder_interval_steps: 7 }
const webPath = `${settingsPath}/web`
const environmentPath = "/gateway/v1/sandbox/environments"
const catalogPath = "/gateway/v1/conversations/capability-catalog"
const delegationPath = "/gateway/v1/plugins/delegation"
const source = "https://github.com/ineffable-test/subagent-codex"
const release = {
  installations: [],
  release_url: `${source}/releases/tag/v1.0.0`,
  manifest_digest: "sha256:" + "b".repeat(64),
  manifest: {
    package: { id: "subagent-codex", version: "1.0.0", protocol_version: 1, digest: "sha256:" + "a".repeat(64) },
    display_name: "Codex", tool_name: "subagent_codex", description: "Delegate a task to Codex in the selected Sandbox.",
  },
}

async function openRunner(page) {
  await page.locator("[data-package-options]").click()
  await page.locator("[data-runner-setup]").click()
}

async function checkPluginFilters(search, filter, height) {
  const [field, picker] = await Promise.all([search.boundingBox(), filter.boundingBox()])
  assert.equal(field.height, height, "plugin search hit area")
  assert.equal(picker.height, height, "plugin filter hit area")
  assert.equal(field.y, picker.y, "search and filter align")
  assert.ok(field.x + field.width < picker.x)
  assert.ok(await filter.evaluate(el => {
    const rect = el.getBoundingClientRect()
    const arrow = el.parentElement.querySelector("svg")
    if (!arrow?.checkVisibility({ visibilityProperty: true, opacityProperty: true })) return false
    const icon = arrow.getBoundingClientRect()
    return rect.right <= document.documentElement.clientWidth && rect.right - icon.right >= 8 &&
      document.elementFromPoint(icon.x + icon.width / 2, icon.y + icon.height / 2) === el
  }), "the inset arrow is visible and its center targets the native picker")
}

const packagePath = "/gateway/v1/plugins/packages"
const sampleManifest = { api_version: 1, id: "example.activity", version: "1.0.0", name: "Daily activity",
  publisher: "example", description: "Active tasks", permissions: ["workbench.views"], actions: ["describe_workbench"],
  dependencies: [], slots: ["detail"], workbench_views: [{ id: "tasks", name: "Tasks", source: "background_tasks" }] }
function workbenchRelease(manifest) {
  return { manifest, digest: manifest.id.padEnd(64, "a"), approved: true }
}
function installedView(manifest, revision, enabled = true, page_size = 10) {
  return { ...workbenchRelease(manifest), revision, enabled, active: enabled, config: { page_size }, previous_digest: null, issue: null }
}
async function mockModules(page, installed) {
  await page.route("**" + packagePath + "/*/receipts", route => route.fulfill({ json: { receipts: [] } }))
  await page.route("**" + packagePath + "/*/module?*", route => {
    const url = new URL(route.request().url())
    const row = installed().find(item => item.manifest.id === url.pathname.split("/").at(-2))
    if (!row?.active || row.revision !== url.searchParams.get("revision")) return route.fulfill({ status: 409, json: {} })
    return route.fulfill({ json: {
      digest: row.digest, revision: row.revision, web: '() => ({ api_version: 1, title: "Daily", body: "" })',
    } })
  })
}

async function setup(page, role = "user") {
  const fixture = await installShellFixture(page, false, { leftOpen: false, role })
  const catalogScopes = []
  let machineState = "online"
  const writes = []
  const pluginActions = []
  const pluginInspections = []
  const pluginInstalls = []
  let installation
  let planned
  let dropPluginChange = false
  const path = "/gateway/v1/plugins/workbench"
  await page.route("**" + path, route => {
    assert.equal(route.request().method(), "GET", "unsigned installations must never be submitted")
    return route.fulfill({ json: { exports: [], sources: [] } })
  })
  let installPolls = 0
  let installError
  let unavailable = false
  let taskPolicy = longTask
  let targetName = "Home machine"
  let preference = { revision: 3, max_concurrency: null }
  let web = {
    revision: 2,
    search_provider: role === "admin" ? "deepseek_search_api" : "disabled",
    fetch_provider: "direct",
    deepseek_search_max_results: 20,
    searxng_configured: false,
  }
  const webSaves = [], webProbes = []
  await page.route(`**${webPath}`, (route) => {
    const request = route.request()
    if (request.method() === "GET") return route.fulfill({ json: web })
    assert.equal(role, "admin")
    assert.equal(request.method(), "PUT")
    assert.ok(request.headers()["idempotency-key"])
    const write = request.postDataJSON()
    webSaves.push(write)
    if (write.expected_revision !== web.revision) return route.fulfill({ status: 409, json: { error: "revision changed" } })
    const { change } = write
    assert.equal(change.plugin, "providers")
    const endpoint = change.searxng_endpoint
    web = {
      revision: web.revision + 1,
      search_provider: change.search_provider ?? web.search_provider,
      fetch_provider: change.fetch_provider,
      deepseek_search_max_results: change.deepseek_search_max_results ?? web.deepseek_search_max_results,
      searxng_configured: endpoint === undefined ? web.searxng_configured : Boolean(endpoint),
      searxng_endpoint: endpoint === undefined ? web.searxng_endpoint : endpoint ? endpoint + "/search" : undefined,
    }
    return route.fulfill({ json: web })
  })
  await page.route(`**${webPath}/searxng/test`, (route) => {
    const request = route.request()
    assert.equal(role, "admin")
    assert.equal(request.method(), "POST")
    assert.ok(request.headers()["idempotency-key"])
    const probe = request.postDataJSON()
    webProbes.push(probe)
    if (probe.endpoint === "http://searxng:8080/redirect") {
      return route.fulfill({ json: { reachable: false, error: "upstream", status_code: 302 } })
    }
    return route.fulfill({ json: { reachable: true, error: null, status_code: null } })
  })
  await page.route(`**${settingsPath}`, (route) => route.fulfill(unavailable
    ? { status: 503, json: { error: "Deployment settings are temporarily unavailable" } }
    : { json: { deployment, subagent: preference, long_task: taskPolicy } }))
  await page.route(`**${settingsPath}/subagents`, (route) => {
    const request = route.request()
    assert.equal(request.method(), "PUT")
    const payload = request.postDataJSON()
    writes.push(payload)
    if (payload.expected_revision !== preference.revision) {
      return route.fulfill({ status: 409, json: { error: "Settings revision changed" } })
    }
    preference = { revision: preference.revision + 1, max_concurrency: payload.max_concurrency }
    return route.fulfill({ json: preference })
  })
  await page.route(`**${delegationPath}/inspect`, (route) => {
    assert.equal(route.request().method(), "POST")
    const body = route.request().postDataJSON()
    assert.equal(body.source, source)
    if (role === "user") assert.deepEqual(body, { source })
    pluginInspections.push(body)
    const preview = planned ? { ...release,
      manifest: { ...release.manifest, package: { ...release.manifest.package, version: "1.1.0" } },
      release_url: source + "/releases/tag/v1.1.0",
      installations: [{ provider_id: "home", revision: installation.revision, action: planned }],
    } : installation ? { ...release, installations: [
      { provider_id: "home", revision: installation.revision, action: "repair" },
    ] } : release
    return route.fulfill({ json: preview })
  })
  await page.route(`**${delegationPath}`, (route) => {
    const request = route.request()
    if (request.method() === "GET") {
      if (installation?.state === "installing" && ++installPolls >= 2) {
        installation = { ...installation, revision: "installed", state: "installed", installed_on_sandbox: true }
      } else if (installation?.state === "removing") {
        installation = undefined
      }
      return route.fulfill({ json: {
        plugins: installation ? [installation] : [],
        targets: [
          { provider_id: "home", environment_id: "home-env", display_name: targetName, supported: true, online: true },
          { provider_id: "offline", display_name: "Offline machine", supported: true, online: false },
        ],
      } })
    }
    const body = request.postDataJSON()
    if (request.method() === "POST") {
      const proxyUrl = pluginInspections.at(-1)?.proxy_url
      assert.deepEqual(body, {
        provider_id: "home", release_url: planned ? source + "/releases/tag/v1.1.0" : release.release_url,
        manifest_digest: release.manifest_digest,
        ...(installation ? { expected_revision: installation.revision } : {}),
        ...(proxyUrl ? { proxy_url: proxyUrl } : {}),
      })
      pluginInstalls.push(body)
      if (installError) return route.fulfill(installError)
      installPolls = 0
      installation = {
        provider_id: "home", plugin_id: release.manifest.package.id, manifest_json: release.manifest,
        host_active: true, release_url: body.release_url, revision: "pending", enabled: installation?.enabled ?? true, state: "installing",
      }
    } else {
      assert.equal(request.method(), "PUT")
      assert.equal(body.revision, installation.revision)
      assert.equal(body.provider_id, installation.provider_id)
      assert.equal(body.plugin_id, installation.plugin_id)
      pluginActions.push(body.action)
      installation = {
        ...installation, revision: body.action, enabled: body.action === "enable",
        state: body.action === "remove" ? "removing" : "installed",
      }
    }
    if (dropPluginChange) {
      dropPluginChange = false
      return route.abort()
    }
    return route.fulfill({ json: installation })
  })
  await page.route(`**${environmentPath}*`, (route) => {
    const url = new URL(route.request().url())
    const shared = url.searchParams.get("workspace_id") === team
    const name = shared ? "Team server" : "Home machine"
    if (machineState === "removed") return route.fulfill({ json: { providers: [], environments: [] } })
    return route.fulfill({ json: {
      providers: [{ provider_id: "runner", display_name: name, provider_type: "local_daemon", runtime_kind: "local_daemon", status: machineState === "viewer" ? "online" : machineState }],
      environments: [{ environment_id: shared ? "team-env" : "home-env", provider_id: "runner", environment_type: "local", status: "ready" }],
      ...(machineState === "viewer" ? { execution_availability: { "team-env": "unavailable" } } : {}),
    } })
  })
  await page.route(`**${catalogPath}*`, (route) => {
    const request = route.request()
    const environment = new URL(request.url()).searchParams.get("sandbox_environment_id")
    catalogScopes.push({ environment, workspace: request.headers()["x-tenant-id"] ?? null })
    if (machineState === "offline") return route.fulfill({ json: { items: [
      { key: { provider_id: "gateway-workspace", capability_id: "read" }, name: "Read workspace", provider_name: "Workspace" },
    ] } })
    return route.fulfill({ json: {
      skills: environment ? [{ key: { provider_id: "remote-sandbox", capability_id: "report" }, name: "Report skill", provider_name: "Runner" }] : [],
      items: [
        ...(environment ? [{ key: { provider_id: "runner", capability_id: "terminal" }, name: "Shell command", provider_name: "Team server" }] : []),
        ...(environment === "team-env" ? [{ key: { provider_id: "delegation-plugin/subagent-codex", capability_id: "subagent_codex" }, name: "subagent_codex", provider_name: "Codex v1.0.1" }] : []),
      ],
    } })
  })
  return {
    ...fixture, writes, catalogScopes, pluginActions, pluginInspections, pluginInstalls, webSaves, webProbes,
    setMachineState: value => { machineState = value },
    planRelease: action => { planned = action },
    changeRevision: revision => { installation = { ...installation, revision } },
    losePluginChange: () => { dropPluginChange = true },
    bumpWebRevision: () => { web = { ...web, revision: web.revision + 1 } },
    changePreference: (next) => { preference = next },
    setInstallError: (error) => { installError = error },
    setUnavailable: (next) => { unavailable = next },
    setTaskPolicy: (next) => { taskPolicy = next },
    markPluginMissing: () => { installation = { ...installation, installed_on_sandbox: false } },
    renameTarget: (name) => { targetName = name },
  }
}

let browser
try {
  if (!production) await server.listen()
  const base = "http://127.0.0.1:" + server.httpServer.address().port
  browser = await chromium.launch({ executablePath, headless: true })
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  const fixture = await setup(page)
  await page.goto(base + "/plugins")
  const settings = page.getByRole("main").filter({ has: page.getByRole("heading", { name: "Plugins", exact: true }) })
  const detail = page.getByRole("main").filter({ has: page.locator("[data-plugin-detail]") })
  const backToList = page.getByRole("button", { name: "Back to plugins", exact: true })
  const subagents = settings.getByRole("link", { name: /^Subagents/ })
  await subagents.waitFor()
  assert.equal(await settings.getByRole("link", { name: /SearXNG/ }).count(), 0)
  await settings.getByRole("link", { name: "Web search and fetch", exact: true }).click()
  await page.getByRole("heading", { name: "Web search and fetch", exact: true }).waitFor()
  await page.locator("dd").getByText("Read public webpages directly", { exact: true }).waitFor()
  await page.locator("dd").getByText("Off", { exact: true }).waitFor()
  assert.equal(await page.getByRole("combobox", { name: "Web search provider" }).count(), 0)
  assert.equal(await page.getByRole("textbox", { name: "SearXNG address" }).count(), 0)
  assert.equal(await page.getByRole("button", { name: "Test connection" }).count(), 0)
  await page.goBack()
  await subagents.waitFor()
  const titleTypography = await settings.getByRole("heading", { name: "Plugins", exact: true }).evaluate((title) => {
    const { fontSize, lineHeight, fontWeight } = getComputedStyle(title)
    return [fontSize, lineHeight, fontWeight]
  })
  assert.deepEqual(titleTypography, ["20px", "28px", "500"], "the workbench title uses its shared type scale")
  const refreshDimensions = await settings.getByRole("button", { name: "Refresh", exact: true }).evaluate((button) => ({
    height: button.offsetHeight,
    fontSize: getComputedStyle(button).fontSize,
    glyph: button.querySelector("svg").getBoundingClientRect().width,
  }))
  assert.deepEqual(refreshDimensions, { height: 32, fontSize: "13px", glyph: 13 }, "toolbar sizing keeps the hit area")
  const iconDimensions = await subagents.locator("svg").first().evaluate((svg) => ({
    glyph: svg.getBoundingClientRect().width,
    frame: svg.parentElement.offsetWidth,
  }))
  assert.deepEqual(iconDimensions, { glyph: 22, frame: 48 }, "plugin artwork has its own size")
  assert.equal(await page.locator('[data-slot="resource-workbench"]').getByText("Plugins", { exact: true }).count(), 1)
  await page.waitForLoadState("networkidle")
  assert.ok(countPath(fixture.requests, environmentPath) <= 1, "plugin index does not add to the shell's environment warmup")
  assert.equal(countPath(fixture.requests, catalogPath), 0, "plugin index does not query capabilities")
  const search = settings.getByRole("searchbox")
  const task = settings.getByRole("link", { name: "Long tasks", exact: true })
  for (const term of ["Goal", "/plan", "长任务"]) {
    await search.fill(term)
    await task.waitFor()
    assert.equal(await settings.locator('[data-host-package="ineffable.builtin.long-task"]').count(), 1)
  }
  fixture.setTaskPolicy(null)
  await task.click()
  await page.waitForURL(base + "/plugins?plugin=long-task")
  await detail.getByRole("heading", { name: "Long tasks", exact: true }).waitFor()
  await detail.getByText(/Long task settings are temporarily unavailable/).waitFor()
  assert.equal(await detail.locator("dd").count(), 0)
  fixture.setTaskPolicy(longTask)
  await detail.getByRole("button", { name: "Retry", exact: true }).click()
  await detail.getByText("After 7 steps without an update", { exact: true }).waitFor()
  assert.deepEqual(await detail.locator("dd").allTextContents().then(values => values.slice(-3)), ["19", "Disabled", "After 7 steps without an update"])
  assert.deepEqual(await detail.locator("code").allTextContents(), ["/goal", "/plan"])
  assert.equal(await detail.locator("input, [role=switch]").count(), 0)
  assert.equal(await detail.getByRole("button", { name: /uninstall|remove|disable/i }).count(), 0)
  await backToList.click()
  await task.and(page.locator(":focus")).waitFor()
  assert.equal(await search.inputValue(), "长任务")
  await search.fill("not-found-plugin")
  await settings.getByText("No matching plugins", { exact: true }).waitFor()
  await search.fill("")
  const filter = settings.getByRole("combobox", { name: "Filter plugins" })
  await checkPluginFilters(search, filter, 32)
  await search.press("Tab")
  assert.ok(await filter.evaluate(el => el === document.activeElement))
  await filter.selectOption("installed")
  await subagents.waitFor({ state: "hidden" })
  await filter.selectOption("all")
  await subagents.waitFor()
  await settings.getByRole("button", { name: "Plugin installation options" }).click()
  await page.locator("[data-runner-setup]").waitFor()
  assert.equal(await page.getByRole("menuitem", { name: /Paste workbench plugin JSON|Import plugin manifest/ }).count(), 0)
  await page.keyboard.press("Escape")
  await page.getByRole("menu").waitFor({ state: "hidden" })
  await openRunner(page)
  const installer = page.getByRole("dialog", { name: "Set up runner", exact: true })
  assert.equal(await installer.getByRole("textbox", { name: "Download proxy (optional)" }).count(), 0)
  await installer.getByText("Which delegation packages are supported?").click()
  await installer.getByText(/ineffable-plugin.json and ineffable-plugin-runner/).waitFor()
  await installer.getByRole("textbox", { name: "Plugin link" }).fill(source)
  await installer.getByRole("button", { name: "Check link" }).click()
  await installer.getByText("Codex · v1.0.0", { exact: true }).waitFor()
  const target = installer.getByRole("combobox", { name: "Personal Sandbox" })
  assert.equal(await target.inputValue(), "home")
  assert.equal(await target.getByRole("option", { name: "Offline machine" }).count(), 0)
  fixture.setInstallError({ status: 404, json: { error: "plugin_release_not_found" } })
  await installer.getByRole("button", { name: "Install and enable" }).click()
  await installer.getByText("GitHub release not found. Check the link, version, and whether it is public.", { exact: true }).waitFor()
  assert.equal(await installer.getByRole("textbox", { name: "Plugin link" }).inputValue(), source)
  await installer.getByRole("button", { name: "Check link" }).click()
  await installer.getByText("Codex · v1.0.0", { exact: true }).waitFor()
  fixture.setInstallError({ status: 504, json: { error: "plugin_release_download_timeout" } })
  await installer.getByRole("button", { name: "Install and enable" }).click()
  await installer.getByText("Downloading the plugin timed out. Try again.", { exact: true }).waitFor()
  assert.equal(await target.inputValue(), "home")
  fixture.setInstallError(undefined)
  await installer.getByRole("button", { name: "Install and enable" }).click()
  await installer.waitFor({ state: "hidden" })
  await settings.getByRole("status").getByText("Installing", { exact: true }).waitFor()
  await settings.getByRole("switch", { name: "Codex", exact: true, checked: true }).click()
  const details = settings.getByRole("link", { name: "Codex", exact: true })
  await details.click()
  assert.equal(new URL(page.url()).searchParams.get("plugin"), "delegation:home:" + release.manifest.package.id)
  await detail.locator("[data-plugin-availability]").getByText(/Choose this machine/).waitFor()
  const updateDialog = page.getByRole("dialog", { name: "Check for updates" })
  for (const plan of ["not_newer", "update"]) {
    fixture.planRelease(plan)
    await detail.getByRole("button", { name: "Check for updates" }).click()
    if (plan === "update") fixture.changeRevision("changed-after-open")
    await updateDialog.getByRole("button", { name: "Check link" }).click()
    if (plan === "not_newer") {
      await updateDialog.getByText(/Downgrades/).waitFor()
      assert.equal(await updateDialog.getByRole("button", { name: "Install and enable" }).isDisabled(), true)
      await updateDialog.getByRole("button", { name: "Cancel" }).click()
    } else {
      await updateDialog.getByText(/Stays off/).waitFor()
      await updateDialog.getByRole("button", { name: "Confirm update" }).click()
      await updateDialog.waitFor({ state: "hidden" })
      assert.equal(fixture.pluginInstalls.at(-1).expected_revision, "changed-after-open")
      await detail.getByRole("switch", { name: "Codex", checked: false }).and(page.locator(":enabled")).waitFor()
    }
  }
  fixture.planRelease(undefined)
  await backToList.click()
  await settings.getByRole("switch", { name: "Codex", exact: true, checked: false }).click()
  await settings.getByRole("switch", { name: "Codex", exact: true, checked: true }).waitFor()
  const originalViewport = page.viewportSize()
  await page.setViewportSize({ width: 320, height: 760 })
  fixture.renameTarget("Home machine in a workspace with a very long installation target name for mobile")
  fixture.markPluginMissing()
  await settings.getByRole("button", { name: "Refresh", exact: true }).click()
  const missingPlugin = settings.getByRole("status").getByText("Installation not detected", { exact: true })
  await missingPlugin.waitFor()
  assert.equal(await missingPlugin.evaluate(node => !node.closest("button, .line-clamp-2")), true)
  assert.equal(page.url(), base + "/plugins", "quick toggles stay on the list")
  await details.click()
  await detail.getByRole("button", { name: "Remove", exact: true }).waitFor()
  assert.equal(await detail.evaluate(el => el.scrollWidth <= el.clientWidth + 1), true)
  assert.ok((await detail.getByRole("switch").boundingBox()).height < 24, "mobile tap area preserves the switch aspect ratio")
  await detail.getByRole("button", { name: "Remove", exact: true }).click()
  const removal = page.getByRole("alertdialog", { name: "Remove Codex?" })
  fixture.losePluginChange()
  await removal.getByRole("button", { name: "Remove", exact: true }).click()
  await page.getByText(/This plugin is unavailable/).waitFor()
  await backToList.click()
  await settings.locator("[data-delegation-plugin]").waitFor({ state: "detached" })
  await page.setViewportSize(originalViewport)
  assert.deepEqual(fixture.pluginActions, ["disable", "enable", "remove"])
  await subagents.click()
  await page.getByRole("heading", { name: "Subagents", exact: true }).waitFor()
  const limit = page.getByRole("spinbutton", { name: "My concurrency limit" })
  const save = page.getByRole("button", { name: "Save", exact: true })
  assert.equal(await save.isDisabled(), true)
  await limit.fill("2")
  await save.click()
  await page.getByText("Subagent settings saved", { exact: true }).waitFor()
  assert.deepEqual(fixture.writes, [{ expected_revision: 3, max_concurrency: 2 }])
  assert.equal(await limit.inputValue(), "2")
  assert.equal(await save.isDisabled(), true)

  fixture.changePreference({ revision: 5, max_concurrency: 3 })
  await limit.fill("1")
  await save.click()
  await page.getByText("This setting was updated. Reload it before editing again.", { exact: true }).waitFor()
  assert.equal(await save.isDisabled(), true)
  const retry = page.getByRole("button", { name: "Retry", exact: true })
  fixture.setUnavailable(true)
  await retry.click()
  await page.getByText("Deployment settings are temporarily unavailable", { exact: true }).waitFor()
  fixture.setUnavailable(false)
  await retry.first().click()
  await page.waitForFunction(() => document.querySelector("main input[type=number]")?.value === "3")
  assert.deepEqual(fixture.writes.at(-1), { expected_revision: 4, max_concurrency: 1 })

  await page.getByRole("button", { name: "Back to plugins", exact: true }).click()
  const shareWrites = []
  const project = { name: "Project", enabled: false, read_only: true }
  await page.route("**/gateway/v1/sandbox/environments/home-env/directory-shares", route => {
    if (route.request().method() === "PUT") {
      const write = route.request().postDataJSON()
      shareWrites.push(write)
      project.enabled = write.enabled
    }
    return route.fulfill({ json: { revision: (project.enabled ? "b" : "a").repeat(64), directories: [project] } })
  })
  const permissionWrites = []
  let homePermission = { environment_id: "home-env", full_access: false, revision: 5 }
  await page.route("**/gateway/v1/sandbox/tool-permissions", route => {
    if (route.request().method() === "GET") return route.fulfill({ json: { environments: [homePermission] } })
    assert.equal(route.request().method(), "PUT")
    const write = route.request().postDataJSON()
    permissionWrites.push(write)
    homePermission = { ...write, revision: write.revision + 1 }
    return route.fulfill({ json: homePermission })
  })
  await settings.getByRole("link", { name: /^Sandbox and terminal/ }).click()
  const environment = page.getByRole("combobox", { name: "Execution environment" })
  await environment.waitFor()
  await page.waitForLoadState("networkidle")
  assert.equal(fixture.catalogScopes.length, 0, "opening Sandbox detail does not query capabilities")
  const preview = page.getByRole("button", { name: "View available capabilities" })
  await preview.click()
  await page.getByText("No capabilities in this scope", { exact: true }).waitFor()
  await preview.click()
  await page.getByRole("combobox", { name: "Environment source" }).selectOption(team)
  await environment.getByRole("option", { name: "Team server" }).waitFor({ state: "attached" })
  await environment.selectOption({ label: "Team server" })
  const approvalMode = page.getByRole("combobox", { name: "Default approval mode" })
  await page.getByText(/You can only set defaults/).waitFor()
  assert.equal(await approvalMode.isDisabled(), true)
  await preview.click()
  await page.getByText("Shell command", { exact: true }).waitFor()
  await page.getByText("Report skill", { exact: true }).waitFor()
  await page.getByText("subagent_codex", { exact: true }).waitFor()
  await page.getByText("Codex v1.0.1", { exact: true }).waitFor()
  assert.deepEqual(fixture.catalogScopes.at(-1), { environment: "team-env", workspace: team })
  const refreshMachine = page.getByRole("button", { name: "Refresh machine status" })
  fixture.setMachineState("offline")
  await refreshMachine.click()
  await page.getByText(/Chat remains available/).waitFor()
  await page.getByText("Read workspace", { exact: true }).waitFor()
  assert.equal(await page.getByText("Report skill", { exact: true }).count(), 0)
  assert.equal(await page.getByText("Shell command", { exact: true }).count(), 0)
  assert.equal(await environment.inputValue(), "team-env")
  assert.deepEqual(fixture.catalogScopes.at(-1), { environment: "team-env", workspace: team })
  fixture.setMachineState("viewer")
  await refreshMachine.click()
  await page.getByText(/Check your access to this machine/).waitFor()
  assert.equal(await preview.isDisabled(), true)
  assert.equal(await environment.getByRole("option", { name: "Team server" }).isDisabled(), true)
  assert.equal(await page.getByText("Read workspace", { exact: true }).count(), 0)
  fixture.setMachineState("removed")
  await refreshMachine.click()
  await environment.getByRole("option", { name: "Team server" }).waitFor({ state: "detached" })
  await page.getByText(/Check your access to this machine/).waitFor()
  assert.equal(await preview.isDisabled(), true)
  assert.equal(await page.getByText("Read workspace", { exact: true }).count(), 0)
  assert.equal(await environment.inputValue(), "team-env")
  fixture.setMachineState("busy")
  await refreshMachine.click()
  await page.getByText("Shell command", { exact: true }).waitFor()
  fixture.setMachineState("online")
  await page.getByRole("combobox", { name: "Environment source" }).selectOption("")
  await environment.selectOption({ label: "Home machine" })
  await approvalMode.selectOption("full")
  const confirmAccess = page.getByRole("alertdialog", { name: "Enable full access?" })
  await confirmAccess.getByText(/Home machine/).waitFor()
  await confirmAccess.getByRole("button", { name: "Cancel" }).click()
  assert.deepEqual(permissionWrites, [])
  assert.equal(await approvalMode.inputValue(), "standard")
  await approvalMode.selectOption("full")
  await confirmAccess.getByRole("button", { name: "Enable full access" }).click()
  await page.waitForFunction(() => document.querySelector('main select:enabled option[value="full"]:checked'))
  await page.getByText("Default approval mode saved", { exact: true }).first().waitFor()
  assert.deepEqual(permissionWrites, [{ environment_id: "home-env", full_access: true, revision: 5 }])
  await approvalMode.selectOption("standard")
  await page.waitForFunction(() => document.querySelector('main select:enabled option[value="standard"]:checked'))
  assert.deepEqual(permissionWrites.at(-1), { environment_id: "home-env", full_access: false, revision: 6 })
  await page.getByRole("button", { name: "Shared host folders" }).click()
  const connect = page.getByRole("button", { name: "Connect folder", exact: true })
  const shareConfirm = page.getByRole("alertdialog", { name: "Connect folder · Project" })
  await connect.click()
  await shareConfirm.getByText(/Read only/).waitFor()
  await shareConfirm.getByRole("button", { name: "Cancel" }).click()
  assert.deepEqual(shareWrites, [])
  await connect.click()
  await shareConfirm.getByRole("button", { name: "Connect folder" }).click()
  await page.getByRole("button", { name: "Disconnect folder", exact: true }).waitFor()
  assert.deepEqual(shareWrites, [{ name: "Project", enabled: true, revision: "a".repeat(64) }])
  await page.getByText("No delegation plugins are available to this conversation in the selected environment", { exact: true }).waitFor()
  assert.equal(await page.getByText("Codex v1.0.1", { exact: true }).count(), 0)

  await page.goBack()
  await subagents.waitFor()
  await subagents.click()
  assert.equal(await limit.inputValue(), "3")
  await backToList.click()
  fixture.changePreference({ revision: 6, max_concurrency: 4 })
  await settings.getByRole("button", { name: "Refresh", exact: true }).click()
  await subagents.click()
  await page.waitForFunction(() => document.querySelector("main input[type=number]")?.value === "4")
  assert.deepEqual(fixture.errors, [])
  assert.deepEqual(fixture.unexpected, [])
  assert.deepEqual(fixture.webSaves, [])

  const admin = await browser.newPage({ viewport: { width: 390, height: 760 }, isMobile: true, hasTouch: true })
  const managedWeb = await setup(admin, "admin")
  await admin.goto(base + "/plugins")
  await openRunner(admin)
  const adminInstaller = admin.getByRole("dialog", { name: "Set up runner", exact: true })
  const proxy = adminInstaller.getByRole("textbox", { name: "Download proxy (optional)" })
  const checkLink = adminInstaller.getByRole("button", { name: "Check link", exact: true })
  const checkedRelease = adminInstaller.getByText("Codex · v1.0.0", { exact: true })
  await adminInstaller.getByRole("textbox", { name: "Plugin link" }).fill(source)
  await proxy.fill("http://first-proxy.example:3128")
  await checkLink.click()
  await checkedRelease.waitFor()
  const installProxy = "https://second-proxy.example:8443"
  await proxy.fill(installProxy)
  await checkedRelease.waitFor({ state: "hidden" })
  await checkLink.click()
  await checkedRelease.waitFor()
  await adminInstaller.getByRole("button", { name: "Install and enable" }).click()
  await adminInstaller.waitFor({ state: "hidden" })
  assert.deepEqual(managedWeb.pluginInspections, [
    { source, proxy_url: "http://first-proxy.example:3128" },
    { source, proxy_url: installProxy },
  ])
  assert.equal(managedWeb.pluginInstalls.at(-1).proxy_url, installProxy)
  await admin.getByRole("switch", { name: "Codex", checked: true }).and(admin.locator(":enabled")).waitFor()
  await openRunner(admin)
  assert.equal(await proxy.inputValue(), "")
  await adminInstaller.getByRole("textbox", { name: "Plugin link" }).fill(source)
  await proxy.fill(installProxy)
  await checkLink.click()
  await checkedRelease.waitFor()
  managedWeb.setInstallError({ status: 403, json: { error: "plugin_release_proxy_forbidden" } })
  await adminInstaller.getByRole("button", { name: "Reinstall" }).click()
  await adminInstaller.getByText("Only platform administrators can specify a download proxy.", { exact: true }).waitFor()
  await proxy.waitFor({ state: "hidden" })
  await checkLink.click()
  await checkedRelease.waitFor()
  assert.deepEqual(managedWeb.pluginInspections.at(-1), { source })
  managedWeb.setInstallError(undefined)
  await adminInstaller.getByRole("button", { name: "Cancel" }).click()
  await admin.getByRole("link", { name: "Web search and fetch", exact: true }).click()
  const searchProvider = admin.getByRole("combobox", { name: "Web search provider" })
  const fetchProvider = admin.getByRole("combobox", { name: "Web fetch provider" })
  const saveWeb = admin.getByRole("button", { name: "Save", exact: true })
  const endpoint = admin.getByRole("textbox", { name: "SearXNG address" })
  const testConnection = admin.getByRole("button", { name: "Test connection", exact: true })
  const searxngSettings = admin.getByRole("button", { name: "SearXNG instance settings", exact: true })
  const choose = async (control, name) => {
    await control.click()
    await admin.getByRole("option", { name, exact: true }).click()
  }
  const saveAndWait = async () => {
    const [response] = await Promise.all([
      admin.waitForResponse((response) => response.url().endsWith(webPath) && response.request().method() === "PUT"),
      saveWeb.click(),
    ])
    assert.equal(response.status(), 200)
    await saveWeb.and(admin.locator(":disabled")).waitFor()
  }
  await searchProvider.getByText("DeepSeek Search API", { exact: true }).waitFor()
  assert.equal(await saveWeb.isDisabled(), true)
  const maxResults = admin.getByRole("spinbutton", { name: "Maximum results per query" })
  assert.equal(await maxResults.inputValue(), "20")
  await maxResults.fill("21")
  assert.equal(await saveWeb.isDisabled(), true)
  await maxResults.fill("8")
  await saveAndWait()
  assert.deepEqual(managedWeb.webSaves.at(-1), {
    expected_revision: 2,
    change: { plugin: "providers", fetch_provider: "direct", deepseek_search_max_results: 8 },
  })
  assert.equal(await endpoint.count(), 0)
  await choose(searchProvider, "SearXNG")
  await admin.waitForURL(base + "/plugins?plugin=web")
  assert.equal(await endpoint.inputValue(), "")
  assert.equal(await testConnection.isDisabled(), true)
  assert.equal(await saveWeb.isDisabled(), true)
  const writesBeforeProbe = managedWeb.webSaves.length
  await endpoint.fill("http://searxng:8080/redirect")
  await testConnection.click()
  await admin.getByRole("status").filter({ hasText: "Enter the final search URL and test again." }).waitFor()
  await endpoint.fill("http://searxng:8080")
  await testConnection.click()
  await admin.getByRole("status").filter({ hasText: "Connected to SearXNG" }).waitFor()
  assert.deepEqual(managedWeb.webProbes, [{ endpoint: "http://searxng:8080/redirect" }, { endpoint: "http://searxng:8080" }])
  assert.equal(managedWeb.webSaves.length, writesBeforeProbe)
  await choose(fetchProvider, "DeepSeek Fetch API")
  await saveAndWait()
  assert.equal(managedWeb.webSaves.length, writesBeforeProbe + 1)
  assert.deepEqual(managedWeb.webSaves.at(-1), {
    expected_revision: 3,
    change: {
      plugin: "providers", search_provider: "searxng", fetch_provider: "deepseek_fetch_api",
      searxng_endpoint: "http://searxng:8080",
    },
  })
  assert.equal(await endpoint.inputValue(), "http://searxng:8080/search")
  const body = admin.getByRole("main")
  assert.equal(await body.evaluate((element) => element.scrollWidth <= element.clientWidth + 1), true)
  await admin.reload()
  await searchProvider.getByText("SearXNG", { exact: true }).waitFor()
  await fetchProvider.getByText("DeepSeek Fetch API", { exact: true }).waitFor()
  assert.equal(await endpoint.inputValue(), "http://searxng:8080/search")
  await endpoint.fill("")
  await admin.getByText("Enter a SearXNG address.", { exact: true }).waitFor()
  assert.equal(await saveWeb.isDisabled(), true)
  await endpoint.fill("http://searxng:8080/search")
  await choose(searchProvider, "DeepSeek Search API")
  assert.equal(await maxResults.inputValue(), "8")
  await choose(searchProvider, "Automatic")
  await endpoint.waitFor({ state: "hidden" })
  assert.equal(await searxngSettings.getAttribute("aria-expanded"), "false")
  await searxngSettings.click()
  await endpoint.fill("http://backup:8080")
  await saveAndWait()
  assert.deepEqual(managedWeb.webSaves.at(-1), {
    expected_revision: 4,
    change: {
      plugin: "providers", search_provider: "automatic", fetch_provider: "deepseek_fetch_api",
      searxng_endpoint: "http://backup:8080",
    },
  })
  await admin.reload()
  await searchProvider.getByText("Automatic", { exact: true }).waitFor()
  await fetchProvider.getByText("DeepSeek Fetch API", { exact: true }).waitFor()
  assert.equal(await searxngSettings.getAttribute("aria-expanded"), "false")
  assert.equal(await saveWeb.isDisabled(), true)
  await choose(searchProvider, "SearXNG")
  assert.equal(await endpoint.inputValue(), "http://backup:8080/search")
  await endpoint.fill("http://other:8080")
  managedWeb.bumpWebRevision()
  await saveWeb.click()
  const conflict = admin.getByText("This setting was updated. Reload it before editing again.", { exact: true })
  await conflict.waitFor()
  await testConnection.click()
  await admin.getByRole("status").filter({ hasText: "Connected to SearXNG" }).waitFor()
  assert.equal(await conflict.isVisible(), true)
  assert.equal(await saveWeb.isDisabled(), true)
  const failedProbe = Promise.withResolvers()
  await admin.route(`**${webPath}/searxng/test`, async (route) => {
    await failedProbe.promise
    await route.fulfill({ status: 503, json: { error: "SearXNG connection tests are busy" } })
  }, { times: 1 })
  await testConnection.click()
  const reloadWeb = admin.getByRole("button", { name: "Retry", exact: true })
  assert.equal(await reloadWeb.isDisabled(), true)
  failedProbe.resolve()
  await admin.getByText("SearXNG connection tests are busy", { exact: true }).waitFor()
  assert.equal(await conflict.isVisible(), true)
  await reloadWeb.click()
  await searchProvider.getByText("Automatic", { exact: true }).waitFor()
  await choose(searchProvider, "SearXNG")
  assert.equal(await endpoint.inputValue(), "http://backup:8080/search")
  await saveAndWait()
  assert.deepEqual(managedWeb.webSaves.at(-1), {
    expected_revision: 6,
    change: { plugin: "providers", search_provider: "searxng", fetch_provider: "deepseek_fetch_api" },
  })
  await endpoint.fill("")
  await choose(searchProvider, "DeepSeek Search API")
  assert.equal(await endpoint.inputValue(), "")
  await saveAndWait()
  assert.deepEqual(managedWeb.webSaves.at(-1), {
    expected_revision: 7,
    change: {
      plugin: "providers", search_provider: "deepseek_search_api", fetch_provider: "deepseek_fetch_api",
      searxng_endpoint: "",
    },
  })
  await endpoint.waitFor({ state: "hidden" })
  await choose(searchProvider, "SearXNG")
  assert.equal(await endpoint.inputValue(), "")
  assert.equal(await saveWeb.isDisabled(), true)
  assert.deepEqual(managedWeb.errors, [])
  await admin.close()

  for (const [width, language, theme] of [[320, "zh-CN", "dark"], [390, "en-US", "light"]]) {
    const compact = await browser.newPage({ viewport: { width, height: 760 }, colorScheme: theme, isMobile: true, hasTouch: true })
    const spec = await setup(compact)
    await compact.addInitScript((locale) => localStorage.setItem("ineffable.ui.language", locale), language)
    await compact.goto(base + "/chat/new")
    const opener = compact.locator("[data-sidebar-opener]:visible")
    const drawer = compact.getByRole("dialog")
    const pluginsTitle = language === "zh-CN" ? "插件" : "Plugins"
    const backTitle = language === "zh-CN" ? "返回插件" : "Back to plugins"
    await opener.tap()
    await drawer.getByRole("button", { name: pluginsTitle, exact: true }).tap()
    await compact.waitForURL(base + "/plugins")
    await drawer.waitFor({ state: "hidden" })
    await opener.and(compact.locator(":focus")).waitFor()
    const pluginRows = compact.locator("[data-builtin-plugin]")
    await pluginRows.last().waitFor()
    const filter = compact.getByRole("combobox", { name: language === "zh-CN" ? "筛选插件" : "Filter plugins" })
    await filter.selectOption("source")
    await checkPluginFilters(compact.getByRole("searchbox"), filter, 44)
    await filter.selectOption("all")
    await pluginRows.last().waitFor()
    const addTitle = language === "zh-CN" ? "配置执行器" : "Set up runner"
    await compact.getByRole("button", { name: language === "zh-CN" ? "插件安装选项" : "Plugin installation options" }).tap()
    const choices = compact.getByRole("menu")
    await choices.getByRole("menuitem").last().waitFor()
    const menuBox = await choices.boundingBox()
    assert.ok(menuBox.x >= 0 && menuBox.x + menuBox.width <= width)
    assert.ok(await choices.getByRole("menuitem").evaluateAll(items => [2, 3].includes(items.length) &&
      items.every(item => item.offsetHeight >= 44 && item.scrollWidth <= item.clientWidth)))
    await compact.keyboard.press("Escape")
    await choices.waitFor({ state: "hidden" })
    await openRunner(compact)
    const addDialog = compact.getByRole("dialog", { name: addTitle })
    assert.ok((await addDialog.boundingBox()).width <= width, "installer fits the mobile viewport")
    await addDialog.getByRole("button", { name: language === "zh-CN" ? "取消" : "Cancel", exact: true }).tap()
    await addDialog.waitFor({ state: "hidden" })
    const refresh = compact.getByRole("button", { name: language === "zh-CN" ? "刷新" : "Refresh", exact: true })
    assert.deepEqual(await refresh.evaluate((button) => ({
      width: button.offsetWidth,
      height: button.offsetHeight,
      glyph: button.querySelector("svg").getBoundingClientRect().width,
    })), { width: 44, height: 44, glyph: 16 }, "icon-only refresh keeps its touch target and a visible glyph")
    const { rowHeights, rightEdge, viewportEdge } = await pluginRows.evaluateAll((rows) => ({
      rowHeights: rows.map((item) => item.offsetHeight),
      rightEdge: Math.max(...rows.map((item) => item.getBoundingClientRect().right)),
      viewportEdge: rows[0].closest("main").getBoundingClientRect().right,
    }))
    assert.ok(rowHeights.every((height) => height <= 68), `plugin summaries fit compact rows at ${width}px: ${rowHeights.join(", ")}`)
    assert.ok(rightEdge <= viewportEdge + 1, `plugin rows stay within the ${width}px viewport`)
    const row = compact.getByRole("link", { name: language === "zh-CN" ? /^子智能体/ : /^Subagents/ })
    await row.tap()
    const header = compact.locator('[data-slot="app-page-header"]')
    const back = header.getByRole("button", { name: backTitle, exact: true })
    await back.and(compact.locator(":focus")).waitFor()
    assert.ok((await back.boundingBox()).y < (await header.getByRole("heading").boundingBox()).y, "the back action precedes the plugin title")
    await back.tap()
    await compact.waitForURL(base + "/plugins")
    await row.and(compact.locator(":focus")).waitFor()
    await compact.goBack()
    await compact.waitForURL(base + "/chat/new")
    await compact.goto(base + "/plugins?plugin=long-task")
    const taskPage = compact.getByRole("main").filter({ has: compact.locator('[data-plugin-detail="long-task"]') })
    await taskPage.getByText(language === "zh-CN" ? "连续 7 步未更新时" : "After 7 steps without an update", { exact: true }).waitFor()
    assert.ok(await taskPage.evaluate(main => main.scrollWidth <= main.clientWidth), "long tasks fit compact viewports")
    await compact.goto(base + "/plugins?plugin=sandbox")
    const title = language === "zh-CN" ? "Sandbox 与终端" : "Sandbox and terminal"
    const pageMain = compact.getByRole("main").filter({ has: compact.getByRole("heading", { name: title, exact: true }) })
    const environmentControl = pageMain.getByRole("combobox").last()
    const deploymentHeading = pageMain.getByRole("heading", { name: language === "zh-CN" ? "部署配置" : "Deployment settings" })
    await environmentControl.waitFor()
    assert.ok((await environmentControl.boundingBox()).y < (await deploymentHeading.boundingBox()).y, "environment controls precede deployment settings")
    assert.equal(await pageMain.evaluate((el) => el.scrollWidth <= el.clientWidth + 1), true)
    await pageMain.getByRole("button", { name: backTitle, exact: true }).tap()
    await compact.waitForURL(base + "/plugins")
    assert.deepEqual(spec.writes, [])
    assert.deepEqual(spec.errors, [])
    assert.deepEqual(spec.unexpected, [])
    await compact.close()
  }
  const scoped = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  const scopedFixture = await setup(scoped)
  const observedScopes = []
  let selected = "home-env"
  let toolName = "unrelated_tool"
  await scoped.route("**/gateway/v1/conversations/preferences*", route => route.fulfill({
    json: { timezone: "UTC", version: 1, defaults_json: { model_profile_id: "model", sandbox: { environment_id: selected } } },
  }))
  await scoped.route("**" + delegationPath, route => route.fulfill({ json: {
    targets: [{ provider_id: "home", environment_id: "home-env", display_name: "Home", online: true, supported: true }],
    plugins: [{ provider_id: "home", plugin_id: release.manifest.package.id, manifest_json: release.manifest,
      host_active: true, release_url: release.release_url, enabled: true, state: "installed", installed_on_sandbox: true, revision: "snapshot" }],
  } }))
  await scoped.route("**" + catalogPath + "*", route => {
    const query = new URL(route.request().url()).searchParams
    observedScopes.push([query.get("sandbox_environment_id"), query.get("model_profile_id")])
    return route.fulfill({ json: { items: [
      { key: { provider_id: "delegation-plugin/subagent-codex", capability_id: toolName } },
      { key: { provider_id: "delegation-plugin/another", capability_id: "subagent_codex" } },
    ] } })
  })
  const signedCodex = {
    manifest: { api_version: 1, id: "subagent-codex", name: "Codex", description: "Native delegation",
      publisher: "fixture", version: "1.0.0", slots: ["detail"], permissions: ["delegation.execute"],
      dependencies: [], actions: ["describe"], delegation: release.manifest },
    digest: "a".repeat(64), approved: true, enabled: true, active: true, revision: "signed-revision",
    config: {}, previous_digest: null, issue: null,
  }
  await scoped.route("**/plugins/packages?manifest_version=3", route => route.fulfill({ json: {
    admin: false, available: [], installed: [...builtinPackages(), signedCodex],
  } }))
  await scoped.route("**/plugins/packages/subagent-codex/module?*", route => route.fulfill({ json: {
    revision: signedCodex.revision, digest: signedCodex.digest,
    web: '() => ({api_version:1,title:"Codex",body:"Signed runner instructions"})',
  } }))
  await scoped.route("**/plugins/packages/subagent-codex/receipts", route => route.fulfill({ json: { receipts: [] } }))
  await scoped.goto(base + "/plugins")
  await scoped.locator('[data-package-id="subagent-codex"][data-package-ready="true"]').waitFor()
  const codexDetails = scoped.getByRole("link", { name: "Codex", exact: true })
  assert.equal(await codexDetails.count(), 1)
  await codexDetails.click()
  await scoped.getByText("Signed runner instructions", { exact: true }).waitFor()
  await scoped.getByRole("button", { name: "Set up runner", exact: true }).waitFor()
  await scoped.locator('[data-delegation-plugin="home:subagent-codex"]').waitFor()
  const availability = scoped.locator("[data-plugin-availability]")
  await availability.getByText(/Absent from current catalog/).waitFor()
  assert.deepEqual(observedScopes.at(-1), ["home-env", "model"])
  toolName = "subagent_codex"
  await availability.getByRole("button", { name: "Check again" }).click()
  await availability.getByText(/In current catalog/).waitFor()
  const beforeSwitch = observedScopes.length
  selected = "different-machine"
  await scoped.reload()
  assert.equal(new URL(scoped.url()).searchParams.get("plugin"), "package:" + release.manifest.package.id)
  await availability.getByText(/uses a different environment/).waitFor()
  assert.equal(observedScopes.length, beforeSwitch, "mismatched environments never inherit another machine's tools")
  selected = "home-env"
  await scoped.evaluate(() => sessionStorage.setItem("ineffable.composer-draft.v1.fixture-session.options.new:0", JSON.stringify({ readOnly: true })))
  await scoped.reload()
  assert.equal(new URL(scoped.url()).searchParams.get("plugin"), "package:" + release.manifest.package.id)
  await availability.getByText(/This draft is read-only/).waitFor()
  assert.equal(observedScopes.length, beforeSwitch, "read-only drafts cannot claim executable plugins")
  assert.deepEqual(scopedFixture.errors, [])
  await scoped.close()

  const history = await browser.newPage({ viewport: { width: 390, height: 720 }, isMobile: true, hasTouch: true })
  const historyFixture = await setup(history)
  const files = "/gateway/v1/plugins/workbench"
  let space = { source: "workspace", enabled: true, revision: "source-rev" }
  const machines = ["alpha", "beta"].map(provider_id => ({ provider_id, environment_id: provider_id + "-env",
    display_name: "Machine " + provider_id, online: true, supported: true }))
  await history.route("**" + delegationPath, route => route.fulfill({ json: {
    targets: machines,
    plugins: machines.map(({ provider_id }) => ({ provider_id, plugin_id: release.manifest.package.id,
      manifest_json: release.manifest, release_url: release.release_url, enabled: true, state: "installed",
      host_active: false, installed_on_sandbox: true, revision: "revision-" + provider_id })),
  } }))
  let firstEnabled = true
  await history.route("**" + files, route => route.fulfill({ json: { sources: [space], exports: [] } }))
  const historyViews = () => Array.from({ length: 20 }, (_, n) =>
    installedView({ ...sampleManifest, id: "fixture.daily-" + n, name: "Daily activity " + n },
      n !== 0 || firstEnabled ? "installed-" + n : "new-revision", n !== 0 || firstEnabled))
  await history.route("**" + packagePath + "?manifest_version=3", route => route.fulfill({ json: {
    admin: false, installed: [...builtinPackages(), ...historyViews()], available: historyViews().map(row => workbenchRelease(row.manifest)),
  } }))
  await mockModules(history, historyViews)
  await history.route("**" + files + "/sources/workspace", route => {
    assert.equal(route.request().method(), "PUT")
    assert.deepEqual(route.request().postDataJSON(), { revision: space.revision, enabled: false })
    space = { ...space, enabled: false, revision: "source-rev2" }
    return route.fulfill({ json: space })
  })
  const delayedToggle = Promise.withResolvers()
  const toggleStarted = Promise.withResolvers()
  await history.route("**" + packagePath + "/change?manifest_version=3", async route => {
    const { action, id, revision, operation_id } = route.request().postDataJSON()
    assert.deepEqual([action, id, revision], ["disable", "fixture.daily-0", "installed-0"])
    toggleStarted.resolve()
    await delayedToggle.promise
    firstEnabled = false
    return route.fulfill({ json: { status: "succeeded", action, operation_id, revision: "new-revision" } })
  })
  await history.goto(base + "/plugins")
  const input = history.getByRole("searchbox")
  const kind = history.getByRole("combobox", { name: "Filter plugins" })
  await input.fill("daily")
  await kind.selectOption("installed")
  const last = history.getByRole("link", { name: "Daily activity 19", exact: true })
  const scroll = history.locator('[data-slot="app-page-scroll"]:visible')
  const readTop = () => scroll.evaluate(el => el.scrollTop)
  await last.scrollIntoViewIfNeeded()
  const listTop = await readTop()
  assert.ok(listTop > 0)
  await last.tap()
  const active = history.locator('[data-plugin-detail="package:fixture.daily-19"]')
  await active.waitFor()
  assert.equal(await readTop(), 0)
  await history.reload()
  await active.waitFor()
  await history.goBack()
  await last.and(history.locator(":focus")).waitFor()
  assert.equal(await input.inputValue(), "daily")
  assert.equal(await kind.inputValue(), "installed")
  assert.equal(await readTop(), listTop)
  await history.goForward()
  await active.waitFor()
  const back = history.getByRole("button", { name: "Back to plugins", exact: true })
  await back.tap()
  await last.and(history.locator(":focus")).waitFor()
  await history.locator('[data-package-id="fixture.daily-0"]').getByRole("switch").tap()
  await toggleStarted.promise
  await last.tap()
  const rows = history.getByRole("spinbutton", { name: "Rows per page" })
  assert.equal(await rows.isDisabled(), true, "single in-flight change blocks overlapping writes")
  const refreshed = history.waitForResponse(response => response.url().endsWith(packagePath + "?manifest_version=3"))
  delayedToggle.resolve()
  await refreshed
  await active.getByRole("switch").and(history.locator(":enabled")).waitFor()
  await rows.fill("17")
  const reread = history.waitForResponse(response => response.url().endsWith(packagePath + "?manifest_version=3"))
  await history.evaluate(() => window.dispatchEvent(new Event("online")))
  await reread
  assert.equal(await rows.inputValue(), "17", "a catalog refresh preserves the current revision's draft")
  await back.tap()
  await history.locator('[data-package-id="fixture.daily-0"]').getByRole("switch", { checked: false }).waitFor()
  await input.fill("")
  await kind.selectOption("source")
  await history.locator('[data-workbench-source="workspace"]').getByRole("link").tap()
  await history.getByText(/Only affects your account/).waitFor()
  const sourceDetail = history.locator('[data-plugin-detail="source:workspace"]')
  await sourceDetail.getByRole("switch", { checked: true }).tap()
  await sourceDetail.getByRole("switch", { checked: false }).waitFor()
  await back.tap()
  await history.locator('[data-workbench-source="workspace"]').getByRole("switch", { checked: false }).waitFor()
  await kind.selectOption("installed")
  await input.fill("Codex")
  const links = history.getByRole("link", { name: "Codex", exact: true })
  assert.equal(await links.count(), 1)
  await links.tap()
  await history.locator("dd").getByText("Machine alpha", { exact: true }).waitFor()
  await history.locator("dd").getByText("Machine beta", { exact: true }).waitFor()
  assert.equal(await history.locator("[data-delegation-plugin]").count(), 2)
  const beta = history.locator('[data-delegation-plugin="beta:subagent-codex"]')
  await beta.getByText(/Runner not authorized/).first().waitFor()
  assert.equal(await beta.getByRole("button", { name: "Remove", exact: true }).isEnabled(), true)
  assert.equal(await beta.getByRole("button", { name: "Reinstall", exact: true }).isEnabled(), false)
  assert.equal(new URL(history.url()).searchParams.get("plugin"), "delegation:alpha:" + release.manifest.package.id)
  await history.goto(base + "/plugins?plugin=delegation:unknown:subagent-codex")
  await history.getByText(/This plugin is unavailable/).waitFor()
  assert.equal(await history.locator("[data-plugin-detail]").count(), 0)
  await back.tap()
  await history.waitForURL(base + "/plugins")
  assert.equal(await input.inputValue(), "")
  assert.equal(await kind.inputValue(), "all")
  assert.deepEqual(historyFixture.errors, [])
  assert.deepEqual(historyFixture.unexpected, [])
  await history.close()

  const revoked = await browser.newPage()
  const revocation = await setup(revoked)
  await revoked.route("**" + packagePath + "?manifest_version=3", route => route.fulfill({ json: {
    admin: false, available: [], installed: builtinPackages().filter(row => row.builtin !== "long-task"),
  } }))
  await revoked.goto(base + "/plugins?plugin=long-task")
  await revoked.getByText(/This plugin is unavailable/).waitFor()
  assert.equal(countPath(revocation.requests, settingsPath), 0, "a deep link cannot load withdrawn settings")
  await revoked.getByRole("button", { name: "Back to plugins", exact: true }).click()
  await revoked.getByRole("link", { name: /^Subagents/ }).waitFor()
  assert.equal(await revoked.getByRole("link", { name: "Long tasks", exact: true }).count(), 0)
  await revoked.unroute("**" + packagePath + "?manifest_version=3")
  await revoked.reload()
  await revoked.getByRole("link", { name: "Long tasks", exact: true }).waitFor()
  await revoked.close()

  const slow = await browser.newPage({ viewport: { width: 390, height: 760 }, isMobile: true, hasTouch: true })
  await setup(slow)
  let releaseSettings
  const settingsRead = new Promise(resolve => { releaseSettings = resolve })
  await slow.route(`**${settingsPath}`, async route => { await settingsRead; await route.fallback() })
  await slow.goto(base + "/plugins?plugin=subagents")
  await slow.getByRole("button", { name: "Back to plugins", exact: true }).tap()
  await slow.waitForURL(base + "/plugins")
  releaseSettings()
  await slow.getByRole("link", { name: /^Subagents/ }).and(slow.locator(":focus")).waitFor()
  await slow.close()

  const native = await browser.newPage()
  const nativeFixture = await setup(native)
  const nativePath = "/gateway/v1/plugins/workbench"
  const conversation = "ea11ec23-80f0-440d-8cb4-eaca88522d2f"
  const manifest = {
    ...sampleManifest, id: "ineffable.conversation-activity", name: "Conversation activity", slots: ["detail", "activity"],
    workbench_views: [
      { id: "tasks", name: "Background tasks", source: "background_tasks" },
      { id: "children", name: "Children", source: "subagents" },
      { id: "mailboxes", name: "Mailboxes", source: "task_mailboxes" },
    ],
  }
  const customManifest = {
    ...sampleManifest, id: "fixture.review-queue", name: "Review queue plugin",
    workbench_views: [{ id: "tasks", name: "Review queue", source: "background_tasks" }],
  }
  const oldManifest = { schema_version: 1, id: customManifest.id, version: "1.0.0",
    name: customManifest.name, description: "Old", views: customManifest.workbench_views }
  let installed
  let custom
  let revision = 0
  const saveResponse = Promise.withResolvers()
  const saveStarted = Promise.withResolvers()
  await native.route("**" + nativePath, route => {
    assert.equal(route.request().method(), "GET")
    return route.fulfill({ json: { exports: [oldManifest], sources: [] } })
  })
  await native.route("**" + packagePath + "?manifest_version=3", route => route.fulfill({ json: {
    admin: false, available: [manifest, customManifest].map(workbenchRelease), installed: [...builtinPackages(), installed, custom].filter(Boolean),
  } }))
  await mockModules(native, () => [installed, custom].filter(Boolean))
  await native.route("**" + packagePath + "/change?manifest_version=3", async route => {
    const body = route.request().postDataJSON()
    const { id, action, operation_id, config } = body
    const definition = id === manifest.id ? manifest : customManifest
    const current = id === manifest.id ? installed : custom
    assert.equal(body.digest, workbenchRelease(definition).digest)
    assert.equal(body.revision, current?.revision ?? null)
    if (action === "configure") {
      assert.deepEqual(config, { page_size: 3 })
      saveStarted.resolve()
      await saveResponse.promise
    }
    const next = action === "uninstall" ? undefined : installedView(definition, String(++revision),
      action !== "disable", config?.page_size ?? current?.config.page_size)
    if (id === manifest.id) installed = next
    else custom = next
    return route.fulfill({ json: { operation_id, status: "succeeded", action, revision: next?.revision } })
  })
  let bundledViewReads = 0
  await native.route(`**${nativePath}/${manifest.id}/views/tasks?*`, route => {
    bundledViewReads++
    return route.fulfill({ json: { items: [], next: null } })
  })
  let viewReads = 0
  await native.route(`**${nativePath}/${customManifest.id}/views/tasks?*`, route => {
    viewReads++
    const query = new URL(route.request().url()).searchParams
    assert.equal(query.get("conversation_id"), conversation)
    if (!custom?.enabled || query.get("revision") !== custom.revision) return route.fulfill({ status: 404, json: { error: "disabled" } })
    return route.fulfill({ json: { items: [{ id: "job", title: "Verified fixture job", status: "completed" }], next: null } })
  })
  const tasks = Array.from({ length: 4 }, (_, index) => ({
    id: String(index + 1), title: `Panel task ${index + 1}`, status: "completed", operation: "command",
    started_at: "2026-12-10T10:00:00Z", updated_at: "2026-12-10T10:00:01Z",
  }))
  await native.route("**/gateway/v1/conversations/activity?*", route => {
    const params = new URL(route.request().url()).searchParams
    assert.equal(params.get("conversation_id"), conversation)
    const operation = params.get("operation")
    const rows = params.get("group") === "commands" && operation === "command" ? tasks : []
    const limit = Number(params.get("limit"))
    const offset = Number(params.get("offset"))
    return route.fulfill({ json: {
      operation, items: rows.slice(offset, offset + limit), total: rows.length,
      next: offset + limit < rows.length ? offset + limit : null, environment: null,
    } })
  })
  await native.route("**/gateway/v1/conversations/list*", route => route.fulfill({ json: { conversations: [{ id: conversation, title: "Native fixture" }] } }))
  await native.route("**/gateway/v1/conversations/get*", route => route.fulfill({ json: { id: conversation, title: "Native fixture" } }))
  await native.route("**/gateway/v1/conversations/messages*", route => route.fulfill({ json: { messages: [], page: { has_older: false } } }))
  // The active conversation also reads its event cursor and iteration status.
  // An unhandled read creates a real error notification above the view picker.
  const conversationRead = (path, body) => native.route("**/gateway/v1/" + path + "?*", route => {
    const request = route.request()
    if (request.method() !== "GET" || new URL(request.url()).searchParams.get("conversation_id") !== conversation) {
      return route.fallback()
    }
    return route.fulfill({ json: body })
  })
  await conversationRead("conversations/events", { events: [], next_seq: null })
  await conversationRead("plugins/agent-evolution", {
    conversation_id: conversation, requested: false, effective_mode: "disabled", definition_usage: 0,
    policy: { max_definitions: 0, allow_definition_recomposition: false },
    definitions: [], evaluations: [], suggestions: [], default_history: [], trial_history: [],
    effective_selection: { owner_user_id: "user", source: "system" },
    runtime_labs: [], runtime_lab_components: [], actions: [],
    runtime_lab_quote: { available: false, requires_confirmation: true, max_components: 0,
      allowed_component_kinds: [], charged_credits: 0, reserved_credits: 0, active_cloud_sandboxes: 0 },
  })
  await native.route("**/gateway/v1/conversations/*/pending-inputs*", route => route.fulfill({ json: { pending_inputs: [] } }))
  await native.goto(base + "/plugins")
  const manage = native.locator("[data-workbench-plugins]")
  const nativeDetail = native.getByRole("main").filter({ has: native.locator("[data-plugin-detail]") })
  const plug = manage.locator('[data-package-id="ineffable.conversation-activity"]')
  await native.getByRole("button", { name: "Add plugin", exact: true }).click()
  const legacy = native.getByRole("menuitem", { name: /Export old manifest/ })
  const href = await legacy.getAttribute("href")
  assert.deepEqual(JSON.parse(decodeURIComponent(href.split(",")[1])), oldManifest)
  assert.equal(await native.locator("[data-package-upload]").count(), 0)
  await native.keyboard.press("Escape")
  await plug.getByRole("link", { name: "Conversation activity", exact: true }).click()
  const availableUrl = native.url()
  assert.equal(new URL(availableUrl).searchParams.get("plugin"), "package:" + manifest.id)
  await native.goBack()
  const installApproved = async id => {
    await manage.locator('[data-package-install="' + id + '"]').click()
    await native.locator('[data-package-preview="' + id + '"]').waitFor()
    await native.locator('[data-package-submit="install"]').click()
    await native.locator('[data-package-id="' + id + '"][data-package-ready="true"]').waitFor()
  }
  await installApproved(manifest.id)
  await plug.getByRole("link", { name: "Conversation activity", exact: true }).click()
  assert.equal(native.url(), availableUrl)
  await nativeDetail.getByRole("spinbutton", { name: "Rows per page" }).fill("3")
  await nativeDetail.getByRole("button", { name: "Save", exact: true }).click()
  await saveStarted.promise
  assert.equal(await nativeDetail.getByRole("spinbutton", { name: "Rows per page" }).isDisabled(), true)
  const changed = native.waitForResponse(response => response.url().endsWith(packagePath + "?manifest_version=3"))
  saveResponse.resolve()
  await changed
  assert.equal(installed.config.page_size, 3)
  await native.goto(base + `/chat/${conversation}`)
  const views = native.getByRole("button", { name: "More conversation views" })
  const sessionPanel = native.getByRole("button", { name: "Session panel", exact: true })
  const panel = native.locator("[data-session-panel]")
  const panelTask = (index) => panel.getByText(`Panel task ${index}`, { exact: true })
  await sessionPanel.click()
  const more = panel.getByRole("button", { name: "Show 1 more", exact: true })
  await more.waitFor()
  assert.equal(await views.count(), 0)
  assert.equal(await panelTask(4).count(), 0)
  await more.click()
  await panelTask(4).waitFor()
  await panel.getByRole("button", { name: "Collapse", exact: true }).click()
  await more.waitFor()
  assert.equal(await panelTask(4).count(), 0)
  installed = { ...installed, enabled: false, active: false, revision: String(++revision) }
  await native.reload()
  await sessionPanel.click()
  await panelTask(4).waitFor()
  assert.equal(await views.count(), 0)
  assert.equal(bundledViewReads, 0)
  await native.goto(base + "/plugins")
  await plug.getByRole("switch", { name: "Conversation activity", exact: true, checked: false }).click()
  await plug.getByRole("switch", { name: "Conversation activity", exact: true, checked: true }).waitFor()
  assert.equal(await plug.count(), 1)
  await plug.getByRole("link", { name: "Conversation activity", exact: true }).click()
  await nativeDetail.getByRole("button", { name: "Uninstall", exact: true }).click()
  await native.getByRole("alertdialog").getByRole("button", { name: "Uninstall", exact: true }).click()
  await native.locator("[data-package-remove]").waitFor({ state: "hidden" })
  assert.equal(installed, undefined)

  await native.getByRole("button", { name: "Back to plugins", exact: true }).click()
  await installApproved(customManifest.id)
  await manage.getByRole("switch", { name: "Review queue plugin", exact: true, checked: true }).waitFor()
  await native.goto(base + `/chat/${conversation}`)
  await views.click()
  await native.getByRole("menuitemcheckbox", { name: "Review queue", exact: true }).click()
  await native.locator("[data-workbench-plugin-view]").getByText("Verified fixture job").waitFor()
  const readsBeforeDisable = viewReads
  custom = { ...custom, enabled: false, active: false, revision: String(++revision) }
  await views.waitFor({ state: "hidden", timeout: 12000 })
  await native.locator("[data-workbench-plugin-view]").waitFor({ state: "detached" })
  assert.equal(viewReads, readsBeforeDisable + 1)
  assert.deepEqual(nativeFixture.unexpected, [])
  assert.deepEqual(nativeFixture.errors, [])
  await native.close()
  console.log("Built-in plugin browser checks passed")
} finally {
  await browser?.close()
  if (production) await new Promise(resolve => server.httpServer.close(resolve))
  else await server.close()
}
