import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { existsSync } from "node:fs"
import { chromium } from "playwright-core"
import { createServer, preview } from "vite"
import { installShellFixture } from "./shell-performance-fixture.mjs"
import { verifyPersonalDelivery } from "./package-delivery-fixture.mjs"
import { verifyPackageServices } from "./package-service-fixture.mjs"
import { verifyOfficialPackages } from "./package-official-fixture.mjs"

const executablePath = [process.env.CHROME_PATH, "/usr/bin/google-chrome", "/usr/bin/chromium",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"].find(path => path && existsSync(path))
assert.ok(executablePath)
const production = process.argv.includes("--production")
const address = { host: "127.0.0.1", port: 0 }
const server = production ? await preview({ preview: address, build: { outDir: process.env.PACKAGE_WEB_DIST || "dist" } }) : await createServer({ logLevel: "error", server: address })
const root = "/gateway/v1/plugins/packages"
const manifest = { api_version: 1, id: "fixture.report", name: "Fixture report", description: "Browser fixture", publisher: "tests",
  version: "1.0.0", dependencies: [], permissions: ["files.metadata", "compute"], actions: ["count"],
  slots: ["page", "detail", "sidebar", "panel", "notification"] }
const release = { manifest, digest: "b".repeat(64), approved: true }
const bundle = { payload: JSON.stringify({ manifest }), signature: "fixture" }
const web = `({config,result}) => ({
  api_version:1, title:config.title || "Report screen",
  body: [typeof window,typeof document,typeof localStorage,typeof Worker,typeof BroadcastChannel].join(",") + "<img src='/probe'>",
  submit:{action:"count",label:"Count",input:"files"}, notification:result ? "Counted" : "", panel:"Report shortcut",
  url:"https://untrusted.invalid", html:"<a href='/probe'>Go</a>"
})`
let installed
let webSource = web
let receipt
let loseNextReceipt = false
let actionCount = 0
let loadingFailure
let rejectChange
let probeCount = 0
const receipts = []
let browser
async function setup(page) {
  const fixture = await installShellFixture(page, false, { role: "admin" })
  page.setDefaultTimeout(10000)
  await page.route("**/gateway/v1/plugins/delegation*", route => route.fulfill({ json: { targets: [], plugins: [] } }))
  await page.route("**/probe", route => { probeCount++; return route.abort() })
  await page.route("**" + root + "**", async route => {
    const request = route.request()
    const path = new URL(request.url()).pathname.slice(root.length)
    const other = request.headers().authorization === "Bearer fixture-token-b"
    if (!path) return route.fulfill({ json: {
      admin: !other, available: installed ? [release] : [], installed: installed && !other ? [installed] : [],
    } })
    if (path === "/inspect") {
      assert.deepEqual(request.postDataJSON(), { bundle })
      return route.fulfill({ json: { ...release, approved: false, revision: null, added_permissions: manifest.permissions } })
    }
    if (path === "/fixture.report/module") {
      assert.equal(other, false)
      assert.ok(installed.active)
      assert.equal(new URL(request.url()).searchParams.get("revision"), installed.revision)
      if (loadingFailure) return route.fulfill({ status: 500, json: { error: "fixture unavailable" } })
      return route.fulfill({ json: { revision: installed.revision, digest: installed.digest, web: webSource } })
    }
    if (path === "/fixture.report/receipts") return route.fulfill({ json: { receipts } })
    if (path.startsWith("/receipts/")) {
      assert.equal(path, "/receipts/" + receipt.operation_id)
      return route.fulfill({ json: receipt })
    }
    assert.ok(["/change", "/fixture.report/invoke"].includes(path))
    const body = request.postDataJSON()
    assert.equal(body.revision, installed?.revision ?? null)
    assert.match(body.operation_id, /^[a-f0-9-]{36}$/)
    const { operation_id, action } = body
    actionCount++
    let result = {}
    const status = rejectChange ? "failed" : "succeeded"
    if (rejectChange) result = { error: rejectChange }
    else if (path === "/change") {
      assert.equal(body.digest, release.digest)
      if (action === "install") assert.deepEqual(body.bundle, bundle)
      installed = { ...release, enabled: action !== "disable", active: action !== "disable", revision: randomUUID(),
        config: body.config ?? installed?.config ?? {}, previous_digest: null, issue: null }
    } else {
      assert.equal(action, "count")
      assert.deepEqual(body.input, { files: [{ name: "empty.txt", size: 0 }, { name: "data.bin", size: 3 }] })
      result = { files: 2, bytes: 3 }
    }
    receipt = { operation_id, action, status, result, revision: installed?.revision, created_at: new Date().toISOString() }
    receipts.unshift(receipt)
    if (loseNextReceipt) {
      loseNextReceipt = false
      return route.abort()
    }
    return route.fulfill({ json: receipt })
  })
  return fixture
}
try {
  if (!production) await server.listen()
  const base = "http://127.0.0.1:" + server.httpServer.address().port
  browser = await chromium.launch({ executablePath, headless: true })
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  const page = await context.newPage()
  const fixture = await setup(page)
  await page.goto(base + "/plugins")
  await page.locator("[data-package-options]").click()
  await page.locator("[data-package-upload]").click()
  const modal = page.getByRole("dialog")
  await modal.locator("input[type=file]").setInputFiles({ name: "sample.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(bundle)) })
  await modal.locator('[data-package-submit="inspect"]').click()
  await modal.getByText(release.digest).waitFor()
  assert.equal(actionCount, 0)
  rejectChange = "startup_failed"
  await modal.locator('[data-package-submit="install"]').click()
  await modal.getByText(/plugin failed to start.*not activated.*Node\.js 24.*process isolation/i).waitFor()
  assert.equal(installed, undefined)
  rejectChange = undefined
  loseNextReceipt = true
  await modal.locator('[data-package-submit="install"]').click()
  await modal.getByRole("button", { name: "Check receipt" }).click()
  await modal.locator('[data-package-receipt="' + receipt.operation_id + '"]').waitFor()
  assert.equal(actionCount, 2, "checking a lost receipt does not reapply the change")
  await modal.getByRole("button", { name: "Cancel", exact: true }).click()
  await page.locator('[data-package-ready="true"]').waitFor()
  const ordinary = page.locator('[data-plugin-link="package:fixture.report"]')
  assert.equal(await ordinary.locator("[data-bot-logo]").count(), 0)
  assert.ok(await ordinary.locator('[aria-hidden="true"] > svg').first().isVisible(), "other plugins keep their icon")
  await page.locator('[data-plugin-link="package:fixture.report"]').click()
  await page.locator("[data-package-config]").fill(JSON.stringify({ title: "Renamed plugin" }))
  await page.locator("form:has([data-package-config]) button[type=submit]").click()
  const shortcut = page.getByRole("button", { name: "Renamed plugin", exact: true })
  await shortcut.click()
  const main = page.locator("[data-package-page]")
  await main.getByText("undefined,undefined,undefined,undefined,undefined<img src='/probe'>", { exact: true }).waitFor()
  assert.equal(await main.locator("img, iframe, script, a[href='/probe']").count(), 0)
  await main.locator("input[type=file]").setInputFiles([
    { name: "empty.txt", mimeType: "text/plain", buffer: Buffer.alloc(0) },
    { name: "data.bin", mimeType: "application/octet-stream", buffer: Buffer.from("abc") },
  ])
  await main.locator("button[type=submit]").click()
  assert.deepEqual(JSON.parse(await main.locator("[data-package-result]").innerText()), { files: 2, bytes: 3 })
  assert.ok(await page.evaluate(() => window.__shellNotifications.some(item => item.description === "Counted")))
  const tab = await page.context().newPage()
  const other = await setup(tab)
  await tab.goto(base + "/plugins")
  const toggle = tab.locator('[data-package-id="fixture.report"] [role=switch]')
  await toggle.click()
  await main.waitFor({ state: "hidden" })
  await shortcut.waitFor({ state: "hidden" })
  await tab.locator('[data-package-id="fixture.report"] [aria-checked=false]').waitFor()
  await toggle.click()
  await main.waitFor()
  await tab.close()
  assert.deepEqual(other.errors, [])
  assert.deepEqual(other.unexpected, [])
  for (const invalid of ["() => {while(true){}}", "() => ({api_version:1,title:'bad',body:'',submit:{label:'Go',input:'none',action:'unknown'}})"]) {
    webSource = invalid
    await page.reload()
    await page.getByText("Could not load in this tab", { exact: true }).waitFor()
    assert.equal(await page.locator('iframe[sandbox="allow-scripts"]').count(), 0)
    webSource = web
    await page.getByRole("button", { name: "Retry", exact: true }).click()
    await main.waitFor()
  }
  webSource = `() => {
    const xhr = new XMLHttpRequest()
    xhr.open("GET", "http://127.0.0.1:${server.httpServer.address().port}/probe", false)
    try { xhr.send() } catch { return { api_version:1, title:"Isolated", body:"Network blocked" } }
    throw Error()
  }`
  await page.reload()
  await main.getByText("Network blocked", { exact: true }).waitFor()
  assert.equal(probeCount, 0)
  loadingFailure = true
  webSource = web
  await page.reload()
  await page.getByText("Could not load in this tab", { exact: true }).waitFor()
  loadingFailure = false
  await page.getByRole("button", { name: "Retry", exact: true }).click()
  await main.waitFor()
  await page.route("**" + root + "/fixture.report/invoke?manifest_version=3", route => route.abort(), { times: 1 })
  await page.route("**" + root + "/receipts/*", route => route.fulfill({ status: 404, json: { error: "receipt not found" } }), { times: 1 })
  await main.locator("input[type=file]").setInputFiles({ name: "test.txt", mimeType: "text/plain", buffer: Buffer.from("x") })
  await main.locator("button[type=submit]").click()
  await page.getByRole("button", { name: "Check receipt" }).click()
  await page.getByRole("button", { name: "Stop waiting" }).click()
  await page.getByRole("alertdialog").getByRole("button", { name: "Stop waiting" }).click()
  await page.getByText("Unconfirmed operation for fixture.report").waitFor()
  assert.equal(await main.locator("button[type=submit]").isEnabled(), true)
  assert.equal(actionCount, 6, "stopping local waiting never repeats the operation")
  const refreshed = page.waitForResponse(response => new URL(response.url()).pathname === root &&
    response.request().headers().authorization === "Bearer fixture-token-b")
  await page.evaluate(() => {
    localStorage.setItem("ineffable.auth.session_id", "fixture-session-b")
    localStorage.setItem("ineffable.auth.access_token", "fixture-token-b")
    window.dispatchEvent(new StorageEvent("storage", { key: "ineffable.auth.access_token" }))
  })
  await refreshed
  await page.getByText("This plugin page is unavailable.", { exact: false }).waitFor()
  await main.waitFor({ state: "hidden" })
  await shortcut.waitFor({ state: "hidden" })
  assert.equal(await page.locator('iframe[sandbox="allow-scripts"]').count(), 0)
  await page.waitForLoadState("networkidle")
  assert.deepEqual(fixture.errors, [])
  assert.deepEqual(fixture.unexpected, [])
  // The adapter is declared by a package that the host has never seen.
  // Secrets are entered on the host page and are absent from plugin state.
  const channels = await context.newPage()
  const channelFixture = await installShellFixture(channels, false)
  const protocol = "custom.encrypted"
  const adapter = {
    ...installed, revision: randomUUID(),
    manifest: { ...manifest, id: protocol, name: "Encrypted", permissions: ["channels.adapter"], channel: { transport: "lark" } },
  }
  const secureView = `() => ({api_version:1,title:"Encrypted",body:"Configure",connection:{fields:["encrypt_key","verification_token"]}})`
  const runtime = { model_profile_id: "model", workspace_id: null, sandbox: null, capability_exposure: { mode: "smart" } }
  let connected
  let bindCount = 0
  let creationCount = 0
  await channels.route("**" + root + "?manifest_version=3", route => route.fulfill({ json: { admin: true, available: [], installed: [adapter] } }))
  await channels.route("**" + root + "/" + protocol + "/module?*", route =>
    route.fulfill({ json: { web: secureView, digest: adapter.digest, revision: adapter.revision } }))
  await channels.route("**/gateway/v1/workspaces/list*", route => route.fulfill({ json: { workspaces: [] } }))
  await channels.route("**/gateway/v1/conversations/preferences*", route =>
    route.fulfill({ json: { timezone: "UTC", version: 1, defaults_json: runtime } }))
  await channels.route("**/gateway/v1/channel-connections", async route => {
    if (route.request().method() === "GET") return route.fulfill({ json: connected ? [connected] : [] })
    creationCount++
    const body = route.request().postDataJSON()
    assert.equal(body.protocol, protocol)
    assert.equal(body.package_revision, adapter.revision)
    assert.equal(body.encrypt_key, "fixture-key")
    assert.equal(body.verification_token, "fixture-token")
    assert.equal(body.client_secret, "fixture-secret")
    connected = { id: randomUUID(), protocol, display_name: body.display_name, account_id: body.account_id,
      owner_external_id: null, adapter_active: true, adapter_profile: "lark", enabled: false, allowed_private_ids: [], allowed_group_ids: [],
      runtime_config_json: runtime, package_revision: adapter.revision }
    await route.fulfill({ json: { connection: connected, token: "" } })
  })
  await channels.route("**/gateway/v1/channel-connections/*/binding", async route => {
    bindCount++
    assert.deepEqual(route.request().postDataJSON(), { package_revision: adapter.revision })
    await route.fulfill({ json: { code: "fixture-binding", expires_in_seconds: 300 } })
  })
  await channels.goto(base + "/channels?adapter=" + protocol)
  await channels.locator('[data-channel-create="' + protocol + '"]').click()
  const editor = channels.getByRole("dialog")
  await editor.getByText("Fixture model", { exact: true }).waitFor().catch(async error => {
    console.error(channelFixture.unexpected, await editor.innerText())
    throw error
  })
  await editor.locator("input").nth(0).fill("My encrypted connection")
  await editor.locator("input").nth(1).fill("cli_fixture")
  await editor.locator("input[type=password]").first().fill("fixture-secret")
  await editor.locator("input[name=encrypt_key]").fill("fixture-key")
  await editor.locator("input[name=verification_token]").fill("fixture-token")
  await editor.getByRole("button", { name: "Save", exact: true }).click()
  await editor.getByText("Webhook callback URL").waitFor()
  assert.ok((await editor.locator("textarea").inputValue()).endsWith("/" + connected.id + "/webhook"))
  assert.equal(await editor.locator("input[type=password]").count(), 0)
  await editor.getByRole("button", { name: "Close", exact: true }).click()
  await channels.locator("[data-channel-bind]").click()
  await editor.getByText("/bind fixture-binding").waitFor()
  adapter.enabled = false
  adapter.active = false
  await channels.evaluate(() => window.dispatchEvent(new Event("focus")))
  await editor.waitFor({ state: "hidden" })
  await channels.locator("[data-channel-bind]:disabled").waitFor()
  assert.equal(creationCount, 1)
  assert.equal(bindCount, 1)
  await channels.waitForLoadState("networkidle")
  assert.deepEqual(channelFixture.errors, [])
  assert.deepEqual(channelFixture.unexpected, [])
  // Only the package is installed. No existing platform connection is imported.
  const pending = [["ineffable.qq", "QQ", "qqbot"], ["ineffable.onebot", "OneBot", "onebot_v11"]]
  const available = pending.map(([id, name, transport], i) => ({
    ...release, digest: String(i + 1).repeat(64), manifest: { ...manifest, id, name, dependencies: ["ineffable.im"],
      permissions: ["channels.adapter"], channel: { transport } },
  }))
  await channels.route("**/gateway/v1/plugins/delegation*", route => route.fulfill({ json: { targets: [], plugins: [] } }))
  await channels.route("**" + root + "?manifest_version=3", route => route.fulfill({ json: { admin: false, available, installed: [] } }))
  await channels.goto(base + "/plugins")
  for (const [id, name] of pending) {
    await channels.locator(`[data-package-install="${id}"]`).click()
    const dialog = channels.getByRole("dialog")
    await dialog.locator("h3").filter({ hasText: name }).waitFor()
    assert.doesNotMatch(await dialog.innerText(), /automatically migrates|callback URLs|WebSocket URLs/)
    await dialog.getByRole("button", { name: "Cancel", exact: true }).click()
    await dialog.waitFor({ state: "hidden" })
  }
  assert.deepEqual(channelFixture.errors, [])
  assert.deepEqual(channelFixture.unexpected, [])
  await verifyPersonalDelivery(browser, base)
  await verifyPackageServices(await browser.newContext({ viewport: { width: 390, height: 844 } }), base)
  await verifyOfficialPackages(await browser.newContext({ viewport: { width: 390, height: 844 } }), base)
  console.log("Signed-package browser fixture passed", { production, actionCount })
} finally {
  await browser?.close()
  if (production) await new Promise(resolve => server.httpServer.close(resolve))
  else await server.close()
}
