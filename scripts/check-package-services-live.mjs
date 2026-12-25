// Use a disposable, loopback-only Gateway with two isolated accounts and
// the two signed examples. All mutations are performed against that deployment.
import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { join } from "node:path"
import { chromium } from "playwright-core"

for (const name of ["BASE_URL", "ADMIN_EMAIL", "ADMIN_PASSWORD", "USER_EMAIL", "USER_PASSWORD", "BUNDLE_DIR"]) {
  assert.ok(process.env[name], "Missing " + name)
}
const base = new URL(process.env.BASE_URL)
assert.ok(["127.0.0.1", "localhost", "[::1]"].includes(base.hostname))
const root = "/gateway/v1/plugins/packages"
const path = response => new URL(response.url()).pathname
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH })
const errors = []
const provider = "file-report"
const consumer = "empty-file-check"
const report = "file_report.summarize"
const check = "empty_check.inspect"
const capabilities = "/gateway/v1/conversations/capability-catalog"

async function newTab(context) {
  const page = await context.newPage()
  page.setDefaultTimeout(20000)
  page.on("pageerror", error => errors.push(error.name))
  return page
}

async function login(role) {
  const context = await browser.newContext({ locale: "en-US", viewport: { width: 1360, height: 950 } })
  const page = await newTab(context)
  await page.goto(new URL("/login", base).href)
  await page.locator("input[type=email]").fill(process.env[role + "_EMAIL"])
  await page.locator("input[type=password]").fill(process.env[role + "_PASSWORD"])
  await page.locator("form button[type=submit]").click()
  await page.waitForURL(url => url.pathname !== "/login")
  await page.goto("about:blank")
  const load = page.waitForResponse(response => path(response) === root && response.ok())
  await page.goto(new URL("/plugins", base).href)
  const response = await load
  const catalog = await response.json()
  assert.equal(catalog.admin, role === "ADMIN")
  const authorization = await response.request().headerValue("authorization")
  assert.ok(authorization)
  const api = async (url, data, workspace) => {
    const headers = { authorization }
    if (workspace) headers["x-tenant-id"] = workspace
    return page.request.fetch(new URL(url, base).href, { method: data ? "POST" : "GET", data, headers })
  }
  return { context, page, api, catalog }
}

async function change(page, action, click) {
  const writing = page.waitForResponse(r => path(r) === root + "/change" && r.request().postDataJSON().action === action)
  await click()
  const response = await writing
  assert.ok(response.ok(), action + " status " + response.status())
  const receipt = await response.json()
  assert.equal(receipt.status, "succeeded")
  assert.equal(receipt.operation_id, response.request().postDataJSON().operation_id)
  console.log(JSON.stringify({ action, operation: receipt.operation_id }))
}
const row = (page, id) => page.locator('[data-package-id="' + id + '"]')
const ready = (page, id) => page.locator('[data-package-id="' + id + '"][data-package-ready="true"]').waitFor()
const content = (page, id) => page.locator('[data-package-page="' + id + '"]')

async function install(page, id, file, action) {
  await page.locator("[data-package-options]").click()
  await page.locator("[data-package-upload]").click()
  const dialog = page.getByRole("dialog")
  await dialog.locator("input[type=file]").setInputFiles(join(process.env.BUNDLE_DIR, file))
  const read = page.waitForResponse(r => path(r) === root + "/inspect")
  await dialog.locator('[data-package-submit="inspect"]').click()
  const preview = await read
  assert.ok(preview.ok(), "inspect " + id + " status " + preview.status())
  const { manifest } = await preview.json()
  assert.equal(manifest.api_version, 2)
  assert.equal(manifest.id, id)
  await dialog.locator('[data-package-declaration="' + action + '"]').waitFor()
  await change(page, "install", () => dialog.locator('[data-package-submit="install"]').click())
  await dialog.waitFor({ state: "hidden" })
  await ready(page, id)
}

async function workspaceTask(api) {
  const spaces = await api("/gateway/v1/workspaces/list")
  assert.ok(spaces.ok())
  const { workspaces } = await spaces.json()
  const workspace = workspaces.find(row => row.workspace_type === "personal") ?? workspaces[0]
  const write = async (suffix, body) => {
    const response = await api("/gateway/v1/workspaces/" + workspace.id + "/" + suffix, body, workspace.id)
    assert.ok(response.ok(), "workspace " + suffix + " status " + response.status())
    return (await response.json()).object
  }
  const folder = await write("folders", { name: "reconcile-" + randomUUID().slice(0, 8) })
  const inputs = [
    ["receipts.csv", "id,amount\n19,350\n20,170\n"],
    ["备注.md", "两个收据，待复核。"],
    ["settlement.csv", ""],
  ]
  let bytes = 0
  for (const [name, content] of inputs) {
    bytes += Buffer.byteLength(content)
    await write("files", { name, content, parent_id: folder.id })
  }
  const nested = await write("folders", { name: "archive", parent_id: folder.id })
  await write("files", { name: "archived.csv", content: "", parent_id: nested.id })
  return { directory: { workspace_id: workspace.id, path: folder.path }, expected: { files: inputs.length, empty: 1, bytes } }
}

async function open(page, id, directory) {
  await page.locator('[data-plugin-link="package:' + id + '"]').click()
  await page.locator('[data-plugin-detail] a[href="/plugins?page=' + id + '"]').click()
  const main = content(page, id)
  await main.locator("[data-package-workspace]").selectOption(directory.workspace_id)
  await main.locator('[data-package-folder="' + directory.path + '"]').click()
  await main.locator('[data-package-folder="' + directory.path + '/archive"]').waitFor()
}

async function inspectMember(other, directory, original) {
  const { page, api, catalog } = other
  const hidden = await api(root + "/receipts/" + original.operation_id)
  assert.ok([403, 404].includes(hidden.status()))
  for (const id of [provider, consumer]) {
    if (!catalog.installed.some(row => row.manifest.id === id)) {
      await page.getByRole("combobox", { name: "Filter plugins" }).selectOption("available")
      await page.locator('[data-package-install="' + id + '"]').click()
      await change(page, "install", () => page.locator('[data-package-submit="install"]').click())
    }
    await ready(page, id)
  }
  const current = await (await api(root)).json()
  const { revision, binding } = current.installed.find(item => item.manifest.id === consumer)
  assert.notEqual(binding, original.binding)
  const refused = await api(root + "/" + consumer + "/invoke", {
    operation_id: randomUUID(), revision, binding, action: check, input: { directory },
  })
  assert.ok([403, 404].includes(refused.status()), "another workspace must be rejected, got " + refused.status())
  const own = await workspaceTask(api)
  await open(page, consumer, own.directory)
  const main = content(page, consumer)
  assert.equal(await main.locator('option[value="' + directory.workspace_id + '"]').count(), 0)
  let writes = 0
  let saved
  const routePattern = "**" + root + "/" + consumer + "/invoke"
  await page.route(routePattern, async route => {
    writes++
    const response = await route.fetch()
    saved = await response.json()
    await route.abort("failed")
  })
  await main.locator('[data-package-operation="' + check + '"]').click()
  const verify = page.getByRole("button", { name: "Check receipt", exact: true })
  await verify.waitFor()
  assert.equal(saved.status, "succeeded")
  await page.reload()
  // Other user or agent activity can move the pending ID beyond the latest
  // ten receipts. Reconciliation must query the exact ID without another POST.
  const ownRequest = {
    revision, binding, action: check, input: { directory: own.directory },
  }
  for (let i = 0; i < 10; i++) {
    const later = await api(root + "/" + consumer + "/invoke", { ...ownRequest, operation_id: randomUUID() })
    assert.ok(later.ok())
    assert.equal((await later.json()).status, "succeeded")
  }
  const recent = await (await api(root + "/" + consumer + "/receipts")).json()
  assert.equal(recent.receipts.length, 10)
  assert.ok(!recent.receipts.some(receipt => receipt.operation_id === saved.operation_id))
  const recovery = page.waitForResponse(r => path(r) === root + "/receipts/" + saved.operation_id)
  await verify.click()
  const read = await recovery
  assert.equal(read.request().method(), "GET")
  assert.deepEqual((await read.json()).result, { has_empty: true, empty: 1 })
  await page.locator('[data-package-receipt="' + saved.operation_id + '"] [data-package-output="EmptyFileCheck"]:visible').first().waitFor()
  assert.equal(writes, 1)
  await page.unroute(routePattern)
  console.log(JSON.stringify({ recoveredWithOneWrite: saved.operation_id, crossAccountRefused: refused.status() }))
}

async function checkCatalog(account, expected) {
  const response = await account.api(capabilities)
  assert.ok(response.ok(), "A tool-enabled model must be available to both accounts. Status " + response.status())
  const { items } = await response.json()
  for (const [id, operation] of [[provider, report], [consumer, check]]) {
    const matches = items.filter(item => item.key.provider_id === "package/" + id && item.key.capability_id === operation)
    assert.equal(matches.length, expected ? 1 : 0, operation)
  }
}

async function openTools(account) {
  await checkCatalog(account, true)
  const page = await newTab(account.context)
  await page.goto(new URL("/chat/new", base).href)
  const settings = page.getByRole("button", { name: "Run settings", exact: true })
  await settings.click()
  const picker = page.getByTitle("Controls which authorized tools the model sees this turn without expanding access", { exact: true })
  await picker.click()
  await page.getByRole("menuitemradio", { name: "Custom tools", exact: true }).click()
  await picker.filter({ hasText: "Custom tools" }).click()
  const menu = page.getByRole("menu")
  await menu.getByText(report, { exact: true }).waitFor()
  await menu.getByText(check, { exact: true }).waitFor()
  return menu
}

async function invoke(page, id, action, output, directory, expected) {
  const url = root + "/" + id + "/invoke"
  const sent = page.waitForResponse(r => path(r) === url)
  const main = content(page, id)
  await main.locator('[data-package-operation="' + action + '"]').click()
  const response = await sent
  assert.ok(response.ok(), action + " status " + response.status())
  const request = response.request().postDataJSON()
  assert.deepEqual(request.input, { directory })
  assert.equal(request.action, action)
  assert.ok(request.binding)
  assert.equal(request.revision, await main.getAttribute("data-package-revision"))
  const receipt = await response.json()
  assert.equal(receipt.status, "succeeded")
  for (const field of ["binding", "operation_id", "revision", "action"]) assert.equal(receipt[field], request[field])
  assert.deepEqual(receipt.result, expected)
  assert.ok(receipt.steps.length >= (id === provider ? 1 : 2))
  assert.ok(receipt.steps.every(step => step.provider && step.operation && step.version && step.valid && step.elapsed_ms >= 0))
  const result = main.locator('[data-package-service-result="' + receipt.operation_id + '"] [data-package-output="' + output + '"]')
  await result.waitFor()
  await result.locator("[data-package-steps] summary").click()
  assert.equal(await result.locator("[data-package-steps] li").count(), receipt.steps.length)
  assert.deepEqual(await result.locator("dd").allTextContents(), output === "FileCounts"
    ? [expected.files, expected.bytes, expected.empty].map(String) : ["Empty files found", "1"])
  console.log(JSON.stringify({ action, operation: receipt.operation_id, result: receipt.result }))
  await page.reload()
  const restored = main.locator('[data-package-receipt="' + receipt.operation_id + '"]')
  await restored.locator("..").locator(":scope > summary").click()
  await restored.locator('[data-package-output="' + output + '"]').waitFor()
  return request
}

try {
  const admin = await login("ADMIN")
  const { page, api } = admin
  const { directory, expected } = await workspaceTask(api)
  if (!admin.catalog.installed.some(row => row.manifest.id === provider)) await install(page, provider, "report.json", report)
  if (!admin.catalog.installed.some(row => row.manifest.id === consumer)) await install(page, consumer, "empty.json", check)
  await open(page, provider, directory)
  await invoke(page, provider, report, "FileCounts", directory, expected)
  const main = content(page, provider)
  await main.locator("input[type=file]").setInputFiles({ name: "local.csv", mimeType: "text/csv", buffer: Buffer.from("abc") })
  const local = page.waitForResponse(r => path(r) === root + "/" + provider + "/invoke")
  await main.locator("form button[type=submit]").click()
  assert.equal((await local).request().postDataJSON().binding, undefined)
  assert.deepEqual(JSON.parse(await main.locator("[data-package-result]").innerText()), { files: 1, bytes: 3, empty: [] })
  await page.goto(new URL("/plugins", base).href)
  await open(page, consumer, directory)
  const original = await invoke(page, consumer, check, "EmptyFileCheck", directory, { has_empty: true, empty: 1 })
  const other = await login("USER")
  await inspectMember(other, directory, original)
  const adminTools = await openTools(admin)
  const memberTools = await openTools(other)
  const tab = await newTab(admin.context)
  await tab.goto(new URL("/plugins", base).href)
  await ready(tab, provider)
  const toggle = row(tab, provider).getByRole("switch")
  await toggle.click()
  const prompt = tab.getByRole("alertdialog")
  await prompt.getByText(/空文件检查/).waitFor()
  await change(tab, "disable", () => prompt.getByRole("button").last().click())
  await content(page, consumer).waitFor({ state: "hidden" })
  await content(other.page, consumer).waitFor()
  await checkCatalog(admin, false)
  await checkCatalog(other, true)
  await adminTools.waitFor()
  await adminTools.getByText(report, { exact: true }).waitFor({ state: "detached" })
  await adminTools.getByText(check, { exact: true }).waitFor({ state: "detached" })
  await memberTools.getByText(check, { exact: true }).waitFor()
  const stale = await api(root + "/" + consumer + "/invoke", { ...original, operation_id: randomUUID() })
  assert.ok((stale.status() >= 400 && stale.status() < 500) || (stale.ok() && (await stale.json()).status === "failed"))
  const previous = await api(root + "/receipts/" + original.operation_id)
  assert.ok(previous.ok())
  assert.equal((await previous.json()).result ?? null, null)
  await row(tab, provider).locator('[role=switch][aria-checked=false]').waitFor()
  await change(tab, "enable", () => toggle.click())
  await ready(tab, provider)
  await content(page, consumer).waitFor()
  await checkCatalog(admin, true)
  await adminTools.getByText(report, { exact: true }).waitFor()
  await adminTools.getByText(check, { exact: true }).waitFor()
  console.log("Both accounts' tool menus follow the authorized conversation catalog.")
  const changed = await api(root + "/" + consumer + "/invoke", { ...original, operation_id: randomUUID() })
  assert.ok(changed.status() >= 400 && changed.status() < 500, "old binding must be rejected after reactivation")
  await page.goto(new URL("/plugins", base).href)
  await open(page, consumer, directory)
  const recovered = await invoke(page, consumer, check, "EmptyFileCheck", directory, { has_empty: true, empty: 1 })
  assert.notEqual(recovered.operation_id, original.operation_id)
  assert.notEqual(recovered.binding, original.binding)
  assert.deepEqual(errors, [])
  console.log("Signed services passed with real workspace files, local report, receipt recovery, account isolation and provider changes.")
} finally {
  await browser.close()
}
