import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { existsSync } from "node:fs"
import { chromium } from "playwright-core"
import { createServer, preview } from "vite"
import { installShellFixture } from "./shell-performance-fixture.mjs"

const executablePath = [process.env.CHROME_PATH, "/usr/bin/google-chrome", "/usr/bin/chromium",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"].find(path => path && existsSync(path))
assert.ok(executablePath)
const production = process.argv.includes("--production")
const address = { host: "127.0.0.1", port: 0 }
const server = production ? await preview({ preview: address }) : await createServer({ logLevel: "error", server: address })
const root = "/gateway/v1/channel-connections"
const packages = "/gateway/v1/plugins/packages"
const runtime = { model_profile_id: "model", workspace_id: null, sandbox: null, capability_exposure: { mode: "smart" } }
const release = (id, name, transport) => ({
  manifest: { api_version: 1, id, publisher: "ineffable-im-local", name, description: name, version: "1.1.0",
    permissions: [transport ? "channels.adapter" : "channels.manage"], dependencies: transport ? ["ineffable.im"] : [],
    slots: ["sidebar", "detail", "page"], actions: transport ? ["normalize_event"] : ["parse_command"],
    channel: transport ? { transport } : undefined },
  digest: (transport ? "b" : "a").repeat(64), enabled: true, approved: true, active: true, revision: randomUUID(), config: {},
})
const im = release("ineffable.im", "Messaging bots")
const qq = release("ineffable.qq", "QQ bot", "qqbot")
const feishu = release("ineffable.feishu", "Feishu bot", "lark")
const connection = (plugin, display_name, owner) => ({
  id: randomUUID(), account_id: plugin === qq ? "1234567" : "cli_fixture", protocol: plugin.manifest.id, display_name,
  package_revision: plugin.revision, adapter_active: true, adapter_profile: plugin.manifest.channel.transport,
  transport_mode: "stream", credential_version: 1, enabled: !!owner, connected: !!owner, owner_external_id: owner,
  qq_stream_replies: false, allowed_private_ids: owner ? [owner] : [], allowed_group_ids: [], notification_sources: [], runtime_config_json: runtime,
})
let browser
try {
  if (!production) await server.listen()
  const origin = "http://127.0.0.1:" + server.httpServer.address().port
  browser = await chromium.launch({ executablePath, headless: true })
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  const fixture = await installShellFixture(page, false, { role: "admin" })
  page.setDefaultTimeout(12000)
  const installed = []
  const rows = []
  const tickets = [], cancelled = [], polls = []
  let checks = 0, installs = 0, bindings = 0, patches = 0
  let issues = [{ code: "scopes", items: ["im:message"], url: "javascript:alert(1)" }]
  let lastFailure = null
  const help = new Date().toISOString()
  await page.route("**/gateway/v1/plugins/delegation*", route => route.fulfill({ json: { targets: [], plugins: [] } }))
  await page.route("**/gateway/v1/workspaces/list*", route => route.fulfill({ json: { workspaces: [] } }))
  await page.route("**/gateway/v1/conversations/preferences*", route => route.fulfill({ json: { defaults_json: runtime } }))
  await page.route("**" + packages + "?manifest_version=3", route => route.fulfill({ json: { admin: true, installed, available: installed } }))
  await page.route("**" + packages + "/official?manifest_version=3", route => route.fulfill({ json: {
    tag: "v1", registry_digest: "f".repeat(64), max_install: 8, packages: [im, qq],
    runtime_supported: true, source: "github", warning: null,
  } }))
  await page.route("**" + packages + "/*/module?*", route => {
    const item = installed.find(r => r.manifest.id === new URL(route.request().url()).pathname.split("/").at(-2))
    return route.fulfill({ json: { revision: item.revision, digest: item.digest,
      web: `() => ({ api_version: 1, title: ${JSON.stringify(item.manifest.name)}, body: "" })` } })
  })
  await page.route("**" + packages + "/change?manifest_version=3", route => {
    const body = route.request().postDataJSON()
    assert.equal(body.action, "install")
    assert.equal(body.id, qq.manifest.id)
    assert.deepEqual(body.official.dependencies, [{ id: im.manifest.id, digest: im.digest }])
    installs++
    installed.push(im, qq)
    return route.fulfill({ json: { operation_id: body.operation_id, revision: qq.revision, status: "succeeded", action: "install" } })
  })
  await page.route("**" + root + "**", route => {
    const req = route.request(), path = new URL(req.url()).pathname.slice(root.length)
    const json = body => route.fulfill({ json: body })
    if (!path) {
      assert.equal(req.method(), "GET")
      return json(rows)
    }
    if (path === "/stream") {
      assert.deepEqual(req.postDataJSON(), { protocol: feishu.manifest.id, package_revision: feishu.revision,
        display_name: "Manual Feishu", runtime_config: runtime, account_id: "cli_fixture", client_secret: "fixture-secret",
        allowed_private_ids: [], allowed_group_ids: [] })
      rows.push(connection(feishu, "Manual Feishu", null))
      return json({ connection: rows.at(-1), token: "" })
    }
    if (path === "/provision") {
      assert.deepEqual(req.postDataJSON(), { protocol: qq.manifest.id, package_revision: qq.revision, display_name: "Private QQ", runtime_config: runtime, enable_for_owner: true })
      const id = randomUUID()
      tickets.push(id)
      return json({ id, url: "https://q.qq.com/qqbot/openclaw/connect.html?task_id=" + id, interval_seconds: 1, expires_in_seconds: 45 })
    }
    if (path.startsWith("/provision/")) {
      const id = path.split("/").at(-1)
      if (req.method() === "DELETE") { cancelled.push(id); return json({ cancelled: true }) }
      assert.equal(req.method(), "POST")
      assert.equal(req.postData(), null)
      polls.push(id)
      if (id === tickets[1]) return json({ status: "expired" })
      if (id === tickets[2]) return json({ status: "denied" })
      const attempt = polls.filter(value => value === id).length
      if (attempt <= 3) return route.fulfill({ status: attempt === 2 ? 429 : 503, json: { message: "temporarily unavailable" } })
      if (attempt === 4) return json({ status: "pending", interval_seconds: 1 })
      rows.push(connection(qq, "Private QQ", "my-id"))
      return json({ status: "created", connection: rows.at(-1) })
    }
    const row = rows.find(item => item.id === path.split("/")[1])
    assert.ok(row, path)
    if (path.endsWith("/check")) {
      assert.equal(req.method(), "POST")
      assert.deepEqual(req.postDataJSON(), { package_revision: row.package_revision, expected_credential_version: row.credential_version })
      checks++
      return json({ issues })
    }
    if (path.endsWith("/binding")) {
      assert.equal(row.protocol, feishu.manifest.id)
      assert.equal(req.method(), "POST")
      assert.deepEqual(req.postDataJSON(), { package_revision: row.package_revision, enable_at_version: row.credential_version })
      bindings++
      return json({ code: "private-code", expires_in_seconds: 60 })
    }
    if (req.method() === "PATCH") {
      const body = req.postDataJSON()
      patches++
      if (body.qq_stream_replies === undefined) {
        assert.equal(body.enabled, !row.enabled)
      } else {
        assert.equal(row.protocol, qq.manifest.id)
        assert.equal(body.enabled, row.enabled)
        assert.equal(body.qq_stream_replies, !row.qq_stream_replies)
        row.qq_stream_replies = body.qq_stream_replies
      }
      assert.deepEqual(body.allowed_private_ids, [row.owner_external_id])
      assert.equal(body.expected_credential_version, row.credential_version)
      assert.equal(body.package_revision, row.package_revision)
      assert.equal(body.transport_mode, undefined)
      assert.equal(body.client_secret, undefined)
      Object.assign(row, { enabled: body.enabled, connected: body.enabled, allowed_private_ids: body.allowed_private_ids,
        credential_version: row.credential_version + 1 })
      return json(row)
    }
    assert.equal(req.method(), "GET")
    return json({ ...row, last_failure: row === rows[0] ? lastFailure : null, contacts: [], chats: [], deliveries: [] })
  })
  const dialog = page.getByRole("dialog")
  const button = name => dialog.getByRole("button", { name, exact: true })
  const bots = page.getByRole("button", { name: "Bots", exact: true })
  await page.goto(origin + "/channels")
  await page.locator("[data-add-bot]").click()
  assert.equal(await dialog.locator("[data-bot-platform]").count(), 3)
  const platformLogos = new Set()
  for (const id of ["ineffable.qq", "ineffable.feishu", "ineffable.onebot"]) {
    const logo = dialog.locator(`[data-bot-platform="${id}"] img[data-bot-logo="${id}"]`)
    await logo.evaluate(image => image.decode())
    assert.ok(await logo.isVisible())
    platformLogos.add(await logo.getAttribute("src"))
  }
  assert.equal(platformLogos.size, 3)
  await dialog.getByRole("link", { name: "Review and install" }).click()
  await page.locator('[data-official-install="ineffable.qq"]').click()
  await dialog.locator('[data-official-dependency="ineffable.im"]').waitFor()
  assert.equal(installs, 0)
  await dialog.locator('[data-package-submit="install"]').click()
  await dialog.locator('[data-bot-platform="ineffable.qq"][aria-pressed=true]').waitFor()
  await button("Next").click()
  assert.equal(installs, 1)
  await dialog.getByText("Fixture model", { exact: true }).waitFor()
  await dialog.getByRole("textbox", { name: "Bot name" }).fill("Private QQ")
  await button("Get QR code").click()
  await dialog.getByRole("img", { name: "Platform authorization QR code" }).waitFor()
  const cancel = page.waitForRequest(r => r.method() === "DELETE" && r.url().endsWith(tickets[0]))
  await button("Back").click()
  await cancel
  await button("Get QR code").click()
  await dialog.getByText(/QR code expired/).waitFor()
  await button("Retry").click()
  await dialog.getByText(/Authorization was denied/).waitFor()
  await button("Retry").click()
  await dialog.getByText(/Checking authorization again/).waitFor()
  // The same ticket must recover from both throttling and an upstream error.
  await page.waitForResponse(response => response.url().endsWith("/provision/" + tickets[3]) && response.status() === 429)
  await dialog.getByText("im:message", { exact: true }).waitFor()
  assert.equal(await dialog.getByRole("link").count(), 0)
  assert.deepEqual(cancelled, [tickets[0]])
  assert.equal(polls.filter(id => id === tickets[3]).length, 5)
  assert.equal(rows.length, 1)
  assert.ok(rows[0].enabled)
  await dialog.getByText("Reply model Fixture model").waitFor()
  assert.doesNotMatch(await dialog.innerText(), /my-id|\/bind|Enable connection|Allow my direct messages/)
  assert.equal(checks, 1)
  assert.equal(await dialog.locator("textarea").count(), 0)
  issues = []
  await button("Check again").click()
  await dialog.getByText(/Available platform checks passed/).waitFor()
  const direct = dialog.getByText(/Send a direct message such as/)
  await direct.waitFor()
  assert.equal(bindings, 0)
  assert.equal(patches, 0)
  // Delivery of a command or failure notice never implies model success.
  Object.assign(rows[0], { last_delivered_at: help, last_help_received_at: help, last_help_delivered_at: help })
  await button("Check again").click()
  await direct.waitFor()
  assert.equal(await dialog.locator("[data-owner-chat]").count(), 0)
  const state = async (status, current = true) => {
    rows[0].last_chat = { status, current, received_at: new Date().toISOString() }
    await button("Check again").click()
    await dialog.locator(`[data-owner-chat="${status}"]`).waitFor()
  }
  await state("held")
  await dialog.getByText(/Message queued/).waitFor()
  assert.equal(await dialog.locator("[data-owner-chat=pending]").count(), 0)
  await state("suspended")
  await dialog.getByText(/Task paused/).waitFor()
  await state("no_reply")
  await dialog.getByText(/completed without a private reply/).waitFor()
  assert.equal(await dialog.locator("[data-owner-chat=delivered]").count(), 0)
  await state("reply_too_long")
  await dialog.getByText(/The reply was too long/).waitFor()
  assert.equal(await dialog.locator("[data-owner-chat=delivered]").count(), 0)
  for (const status of ["pending", "awaiting_human", "failed", "delivery_failed", "model_authentication_failed"]) {
    await state(status)
  }
  await page.reload()
  await dialog.getByText(/Reply model authentication failed/).waitFor()
  await button("Change model").click()
  await dialog.getByText("Fixture model", { exact: true }).waitFor()
  await button("Close").click()
  const card = page.locator("[data-channel]")
  await card.getByText(/Reply model authentication failed/).waitFor()
  assert.ok(await card.locator('img[data-bot-logo="ineffable.qq"]').isVisible())
  await card.getByText("Only me", { exact: true }).waitFor()
  await card.getByRole("button", { name: "Change model" }).waitFor()
  lastFailure = { ...rows[0].last_chat, error_message: "fixture-secret" }
  const history = dialog.locator("[data-owner-chat-history]")
  const details = card.getByRole("button", { name: "Chats and delivery" })
  await details.click()
  await dialog.getByText(/Reply model authentication failed/).waitFor()
  assert.equal(await history.count(), 0, "the current failure must not be shown twice")
  await button("Close").click()
  // A separate authentication failure stays visible even if the latest
  // attempt failed with no generated answer.
  const authFailure = rows[0].last_chat
  rows[0].last_chat = { ...authFailure, status: "failed", received_at: new Date().toISOString() }
  await details.click()
  await dialog.locator("[data-owner-chat=failed]").waitFor()
  await history.locator("summary").waitFor()
  await button("Close").click()
  rows[0].last_chat = authFailure
  await card.locator("[data-channel-setup]").click()
  await state("model_authentication_failed", false)
  lastFailure = { ...lastFailure, current: false }
  await dialog.getByText(/Private chat before settings changed/).waitFor()
  await direct.waitFor()
  rows[0].last_chat = { status: "delivered", current: false, received_at: help }
  await button("Check again").click()
  await dialog.locator("[data-owner-chat]").waitFor({ state: "hidden" })
  await direct.waitFor()
  await state("delivered")
  await dialog.getByText(/The platform accepted the agent/).waitFor()
  // A newer rejection supersedes an earlier successful delivery even when
  // the messaging socket stays connected and a local machine is optional.
  rows[0].runtime_config_json = { ...runtime, sandbox: { environment_id: "private-machine" } }
  rows[0].sandbox_availability = "offline"
  await state("input_rejected")
  await dialog.getByText(/Message rejected/).waitFor()
  await dialog.locator('[data-bot-machine="offline"]').getByText(/Chat remains available/).waitFor()
  assert.equal(await dialog.locator("[data-owner-chat=delivered]").count(), 0)
  assert.equal(rows[0].connected, true)
  rows[0].runtime_config_json.sandbox.required = true
  await state("sandbox_unavailable")
  await dialog.getByText(/The required machine was unavailable/).waitFor()
  await dialog.getByText(/This bot requires an online machine/).waitFor()
  assert.equal(await dialog.locator("[data-owner-chat] .text-emerald-600").count(), 0)
  await button("Edit execution settings").waitFor()
  await button("Back to bots").click()
  await card.locator('[data-bot-machine="offline"]').waitFor()
  await card.getByText("Connected", { exact: true }).waitFor()
  rows[0].sandbox_availability = "ready"
  await details.click()
  await dialog.locator('[data-bot-machine="ready"]').waitFor()
  await dialog.locator("[data-owner-chat=sandbox_unavailable]").waitFor()
  await button("Close").click()
  rows[0].sandbox_availability = "offline"
  await card.getByRole("button", { name: "Edit execution settings" }).click()
  assert.equal(await dialog.getByRole("switch", { name: "Require the selected machine to be online" }).getAttribute("aria-checked"), "true")
  await button("Close").click()
  await card.locator("[data-channel-setup]").click()
  for (const availability of ["unavailable", null, "ready"]) {
    rows[0].sandbox_availability = availability
    await button("Check again").click()
    await dialog.locator(`[data-bot-machine="${availability ?? "unavailable"}"]`).waitFor()
    assert.doesNotMatch(await dialog.innerText(), /private-machine/)
    await dialog.locator("[data-owner-chat=sandbox_unavailable]").waitFor()
  }
  rows[0].runtime_config_json = runtime
  rows[0].sandbox_availability = null
  await state("delivered")
  await dialog.locator('[data-bot-machine="none"]').waitFor()
  // Stay in the wizard. A later private message must replace the successful
  // result automatically, without a click on Check again.
  rows[0].last_chat = { status: "pending", current: true, received_at: new Date().toISOString() }
  await dialog.locator("[data-owner-chat=pending]").waitFor()
  rows[0].last_chat.status = "delivered"
  await dialog.locator("[data-owner-chat=delivered]").waitFor()
  await button("Back to bots").click()
  await page.reload()
  await card.locator("[data-owner-chat=delivered]").waitFor()
  assert.doesNotMatch(await card.innerText(), /authentication failed|Previous private chat failure/)
  await details.click()
  await dialog.locator("[data-owner-chat=delivered]").waitFor()
  await history.getByText(/Previous private chat failure · .+\d/).click()
  await history.getByText(/The reply model used for that message failed authentication/).waitFor()
  assert.doesNotMatch(await dialog.innerText(), /fixture-secret|Change model|Reply model authentication failed/)
  await button("Close").click()
  assert.ok(!patches && !bindings)
  const streaming = dialog.getByRole("switch", { name: "Stream private replies" })
  const edit = card.getByRole("button", { name: "Edit connection" })
  await edit.click()
  assert.equal(await streaming.getAttribute("aria-checked"), "false")
  await dialog.getByText(/Desktop QQ may not display/).waitFor()
  await streaming.click()
  await button("Save").click()
  await dialog.waitFor({ state: "hidden" })
  assert.equal(rows[0].qq_stream_replies, true)
  await page.reload()
  const toggle = page.getByRole("switch", { name: "Toggle Private QQ" })
  await toggle.click()
  await page.getByRole("alertdialog").getByRole("button", { name: "Disable bot" }).click()
  await page.locator('[data-channel] [role="switch"][aria-checked="false"]').waitFor()
  assert.equal(rows[0].enabled, false)
  await toggle.click()
  await page.locator('[data-channel] [role="switch"][aria-checked="true"]').waitFor()
  assert.equal(rows[0].enabled, true)
  await edit.click()
  assert.equal(await streaming.getAttribute("aria-checked"), "true")
  await dialog.getByText("Platform credentials and chat access").click()
  await dialog.locator("textarea").first().fill("")
  await streaming.waitFor({ state: "hidden" })
  await dialog.locator("textarea").first().fill(rows[0].owner_external_id)
  await streaming.click()
  await button("Save").click()
  await dialog.waitFor({ state: "hidden" })
  assert.equal(rows[0].qq_stream_replies, false)
  await bots.waitFor()
  assert.equal(await bots.count(), 1)
  assert.equal(await page.getByRole("button", { name: "QQ bot", exact: true }).count(), 0)
  await bots.click()
  await page.waitForURL(origin + "/channels")
  installed.push(feishu)
  await page.evaluate(() => window.dispatchEvent(new Event("focus")))
  await page.locator('option[value="ineffable.feishu"]').waitFor({ state: "attached" })
  await page.setViewportSize({ width: 320, height: 640 })
  await page.locator("[data-add-bot]").click()
  await dialog.locator('[data-bot-platform="ineffable.feishu"]').click()
  await button("Next").click()
  await dialog.getByRole("textbox", { name: "Bot name" }).fill("Manual Feishu")
  await button("Existing credentials").click()
  await button("Next").click()
  const mode = dialog.getByRole("combobox", { name: "Receive messages via" })
  assert.equal(await mode.inputValue(), "stream")
  await mode.selectOption("webhook")
  assert.equal(await dialog.locator("input[type=password]").count(), 3)
  await dialog.getByRole("textbox", { name: "Bot AppID" }).fill("cli_fixture")
  await dialog.locator("input[type=password]").first().fill("fixture-secret")
  assert.ok(await button("Save").isDisabled())
  await dialog.locator("input[name=encrypt_key]").fill("unused-webhook-key")
  assert.ok(await button("Save").isDisabled())
  await dialog.locator("input[name=verification_token]").fill("unused-webhook-token")
  assert.ok(await button("Save").isEnabled())
  await mode.selectOption("stream")
  assert.equal(await dialog.locator("input[type=password]").count(), 1)
  assert.ok(await button("Save").isEnabled())
  await button("Save").click()
  await dialog.getByText("/bind private-code", { exact: true }).waitFor()
  assert.equal(bindings, 1)
  await page.reload()
  await button("Verify identity").waitFor()
  assert.equal(bindings, 1, "refresh must not create a new verification code")
  await button("Verify identity").click()
  await dialog.getByText("/bind private-code", { exact: true }).waitFor()
  assert.equal(bindings, 2)
  Object.assign(rows[1], { owner_external_id: "feishu-uid", credential_version: 2, allowed_private_ids: ["feishu-uid"], enabled: true, connected: true })
  await button("Check again").click()
  await dialog.getByText(/Test your private chat/).waitFor()
  await direct.waitFor()
  assert.doesNotMatch(await dialog.innerText(), /private-code|feishu-uid|\/help|Allow my direct messages/)
  assert.equal(patches, 4, "only explicit switches and saved stream preferences issue PATCH")
  assert.equal(await dialog.locator('[data-slot="app-dialog-body"]').evaluate(el => el.scrollWidth > el.clientWidth), false)
  assert.equal(await page.evaluate(() => /private-code|task_id|fixture-secret|unused-webhook/.test(JSON.stringify([localStorage, sessionStorage]))), false)
  im.active = false
  await page.evaluate(() => window.dispatchEvent(new Event("focus")))
  await dialog.waitFor({ state: "hidden" })
  await bots.waitFor({ state: "hidden" })
  assert.equal(await page.locator("[data-channel-bind]:enabled").count(), 0)
  assert.deepEqual(fixture.errors, [])
  assert.deepEqual(fixture.unexpected, [])
  // A member never reads the official registry or approves a release for
  // another account. Confirm each available version and return to the wizard.
  const member = await browser.newPage({ viewport: { width: 390, height: 844 } })
  const memberFixture = await installShellFixture(member, false, { leftOpen: false })
  const approved = [{ ...im, active: true }, qq]
  const mine = []
  await member.route("**/gateway/v1/plugins/delegation*", route => route.fulfill({ json: { targets: [], plugins: [] } }))
  await member.route("**" + packages + "?manifest_version=3", route => route.fulfill({ json: { admin: false, available: approved, installed: mine } }))
  await member.route("**" + packages + "/*/receipts", route => route.fulfill({ json: { receipts: [] } }))
  await member.route("**" + packages + "/*/module?*", route => {
    const item = mine.find(r => r.manifest.id === new URL(route.request().url()).pathname.split("/").at(-2))
    return route.fulfill({ json: { revision: item.revision, digest: item.digest,
      web: `() => ({ api_version: 1, title: ${JSON.stringify(item.manifest.name)}, body: "" })` } })
  })
  await member.route("**" + packages + "/change?manifest_version=3", route => {
    const next = approved[mine.length]
    const body = route.request().postDataJSON()
    assert.deepEqual(body, { action: "install", id: next.manifest.id, digest: next.digest,
      revision: null, operation_id: body.operation_id })
    mine.push(next)
    return route.fulfill({ json: { operation_id: body.operation_id, revision: next.revision, status: "succeeded", action: "install" } })
  })
  await member.goto(origin + "/channels")
  await member.locator("[data-add-bot]").click()
  const add = member.getByRole("dialog")
  for (const item of approved) {
    await add.getByRole("link", { name: "Review and install" }).click()
    await member.locator(`[data-package-install="${item.manifest.id}"]`).click()
    await add.locator(`[data-package-preview="${item.manifest.id}"]`).waitFor()
    await add.locator('[data-package-submit="install"]').click()
    await add.locator('[data-bot-platform="ineffable.qq"][aria-pressed=true]').waitFor()
  }
  await add.getByRole("button", { name: "Next", exact: true }).and(add.locator("button:enabled")).waitFor()
  await add.locator('[data-bot-platform="ineffable.feishu"]').click()
  await add.getByText(/Ask an administrator to approve ineffable.feishu/).waitFor()
  assert.equal(mine.length, 2)
  assert.deepEqual(memberFixture.errors, [])
  assert.deepEqual(memberFixture.unexpected, [])
  console.log("Bot onboarding passed", { production, installs, tickets: tickets.length, checks, approvedInstalls: mine.length })
} finally {
  await browser?.close()
  if (production) await new Promise(resolve => server.httpServer.close(resolve))
  else await server.close()
}
