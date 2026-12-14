// Explicitly run against a disposable deployment with freshly provisioned
// admin and member accounts. This test revokes a release for the deployment.
import assert from "node:assert/strict"
import { mkdtemp, readFile, readdir, stat, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { chromium } from "playwright-core"

for (const key of ["BASE_URL", "ADMIN_EMAIL", "ADMIN_PASSWORD", "MEMBER_EMAIL", "MEMBER_PASSWORD", "BUNDLE_DIR"]) {
  assert.ok(process.env[key], "Missing " + key)
}
const base = process.env.BASE_URL.replace(/\/$/, "")
const root = "/gateway/v1/plugins/packages"
const bundles = process.env.BUNDLE_DIR
const errors = []
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })
const dir = await mkdtemp(join(tmpdir(), "ineffable-reports-"))
const files = ["input.bin", "empty.txt", "numbers.csv"]
const source = [Buffer.from([0, 255, 1, 2]), Buffer.from(""), Buffer.from("x,y\n1,2\n")]
const expected = { files: files.length, bytes: source.reduce((n, b) => n + b.length, 0), empty: ["empty.txt"] }

function checkPage(page) {
  page.on("pageerror", error => errors.push(error.message))
  page.setDefaultTimeout(20000)
}
async function login(role) {
  const context = await browser.newContext({ locale: "en-US", viewport: { width: 1440, height: 960 } })
  const page = await context.newPage()
  checkPage(page)
  await page.goto(base + "/login")
  await page.locator("input[type=email]").fill(process.env[role + "_EMAIL"])
  await page.locator("input[type=password]").fill(process.env[role + "_PASSWORD"])
  await page.locator("form button[type=submit]").click()
  await page.waitForURL(url => url.pathname !== "/login")
  await catalog(page)
  return page
}

async function catalog(page) {
  // Finish leaving the old document before observing its replacement. A
  // mutation can still be refreshing the previous document's catalog.
  await page.goto("about:blank")
  const loaded = page.waitForResponse(r => new URL(r.url()).pathname === root && r.ok())
  await page.goto(base + "/plugins")
  const data = await (await loaded).json()
  await page.locator("[data-package-options]").waitFor()
  return data
}
const row = (page, id) => page.locator('[data-package-id="' + id + '"]')
const open = (page, id) => page.locator('[data-plugin-link="package:' + id + '"]').click()
const ready = (page, id) => page.locator('[data-package-id="' + id + '"][data-package-ready="true"]').waitFor()
const main = page => page.locator('[data-package-page="file-report"]')
const confirm = page => page.getByRole("alertdialog").getByRole("button").last().click()
const install = page => page.locator('[data-package-submit="install"]').click()
async function write(page, action, trigger) {
  const completed = page.waitForResponse(response => {
    if (new URL(response.url()).pathname !== root + "/change") return false
    return response.request().postDataJSON().action === action
  })
  await trigger()
  const response = await completed
  if (!response.ok()) throw new Error(action + " refused: " + response.status() + " " + (await response.text()).slice(0, 300))
  const receipt = await response.json()
  assert.equal(receipt.status, "succeeded")
  assert.equal(receipt.operation_id, response.request().postDataJSON().operation_id)
  console.log(JSON.stringify({ action, id: response.request().postDataJSON().id, operation: receipt.operation_id }))
}

async function verifyBuiltins(page) {
  const loading = page.waitForResponse(response => new URL(response.url()).pathname === root && response.ok())
  const { installed } = await catalog(page)
  const catalogResponse = await loading
  const headers = { authorization: await catalogResponse.request().headerValue("authorization") }
  const url = catalogResponse.url()
  const compact = await page.request.get(new URL("list", url).href, { headers })
  assert.equal(compact.status(), 200)
  const ids = installed.map(item => item.manifest.id).sort()
  assert.deepEqual((await compact.json()).plugins.map(row => row.id).sort(), ids)
  assert.deepEqual(installed.map(row => row.builtin).sort(), ["loop", "machine", "sandbox", "space", "subagents", "web"])
  await page.getByRole("combobox", { name: "Filter plugins" }).selectOption("builtin")
  for (const { manifest, digest, revision, enabled, active } of installed) {
    assert.ok(enabled && active)
    const link = page.locator('[data-host-package="' + manifest.id + '"] [data-plugin-link]')
    await link.click()
    await page.locator("[data-plugin-detail]").waitFor()
    assert.equal(await page.locator("[data-package-remove], [data-package-revoke], [data-package-rollback]").count(), 0)
    await page.goBack()
    await link.waitFor()
    for (const action of ["disable", "uninstall", "revoke", "install"]) {
      const denied = await page.request.post(url + "/change", { headers, data: {
        action, id: manifest.id, operation_id: crypto.randomUUID(), digest, revision: action === "revoke" ? null : revision,
      } })
      assert.equal(denied.status(), 403, action + " " + manifest.id)
    }
  }
  assert.deepEqual((await catalog(page)).installed, installed)
  console.log("Six native detail pages verified. All 24 lifecycle requests were refused by the server.")
}

async function upload(page, id, filename) {
  const bundle = JSON.parse(await readFile(join(bundles, filename), "utf8"))
  const { manifest } = JSON.parse(bundle.payload)
  assert.equal(manifest.id, id)
  await page.locator("[data-package-options]").click()
  await page.locator("[data-package-upload]").click()
  const dialog = page.getByRole("dialog")
  await dialog.locator("input[type=file]").setInputFiles(join(bundles, filename))
  const preview = page.waitForResponse(response => new URL(response.url()).pathname === root + "/inspect")
  await dialog.locator('[data-package-submit="inspect"]').click()
  const inspected = await preview
  if (!inspected.ok()) throw new Error(filename + " failed inspection: " + inspected.status() + " " + (await inspected.text()).slice(0, 300))
  const release = await inspected.json()
  assert.deepEqual(release.manifest, manifest)
  await dialog.getByText(release.digest, { exact: true }).waitFor()
  if (manifest.channel?.endpoints) await dialog.getByText(manifest.channel.endpoints.base, { exact: true }).waitFor()
  await write(page, "install", () => install(page))
  await dialog.waitFor({ state: "hidden" })
  await page.locator('[data-package-id="' + id + '"][data-package-version="' + manifest.version + '"]').waitFor()
  await ready(page, id)
  return release
}

async function report(page, inputDir = dir, names = files) {
  const metadata = await Promise.all(names.map(async name => ({ name, size: (await stat(join(inputDir, name))).size })))
  await main(page).locator('input[type=file]').setInputFiles(names.map(name => join(inputDir, name)))
  const completed = page.waitForResponse(response => new URL(response.url()).pathname === root + "/file-report/invoke")
  await main(page).locator('button[type=submit]').click()
  const response = await completed
  assert.equal(response.ok(), true)
  const receipt = await response.json()
  const body = response.request().postDataJSON()
  assert.deepEqual(body.input, { files: metadata })
  assert.equal(body.revision, await main(page).getAttribute("data-package-revision"))
  assert.equal(receipt.status, "succeeded")
  assert.equal(receipt.operation_id, body.operation_id)
  await page.waitForFunction(expected => {
    const node = document.querySelector("[data-package-result]")
    return node && JSON.stringify(JSON.parse(node.innerText)) === JSON.stringify(expected)
  }, receipt.result)
  assert.deepEqual(JSON.parse(await main(page).locator("[data-package-result]").innerText()), receipt.result)
  for (let i = 0; i < files.length; i++) assert.deepEqual(await readFile(join(dir, files[i])), source[i])
  console.log(JSON.stringify({ action: "report", revision: body.revision, operation: receipt.operation_id, result: receipt.result }))
  return receipt
}

try {
  for (let i = 0; i < files.length; i++) await writeFile(join(dir, files[i]), source[i])
  const admin = await login("ADMIN")
  const member = await login("MEMBER")
  const first = await catalog(admin)
  assert.equal(first.admin, true)
  assert.equal(first.available.some(release => release.manifest.id === "file-report"), false, "requires a fresh test deployment")
  await verifyBuiltins(admin)
  const other = await catalog(member)
  assert.equal(other.admin, false)
  await verifyBuiltins(member)
  await member.locator("[data-package-options]").click()
  await member.getByRole("menuitem").first().waitFor()
  assert.equal(await member.locator("[data-package-upload]").count(), 0)
  await member.keyboard.press("Escape")
  // A successful upload must reveal the new item even from a filtered list.
  await admin.getByRole("combobox", { name: "Filter plugins" }).selectOption("builtin")
  const v1 = await upload(admin, "file-report", "report.json")
  await open(admin, "file-report")
  const field = admin.locator("[data-package-config]")
  await field.fill(JSON.stringify({ title: "My report" }))
  await write(admin, "configure", () => admin.locator("form:has([data-package-config]) button[type=submit]").click())
  await admin.getByRole("button", { name: "My report", exact: true }).first().waitFor()
  await admin.locator('a[href="/plugins?page=file-report"]').first().click()
  const result = await report(admin)
  assert.deepEqual(result.result, expected)
  if (process.env.REAL_FILES_DIR) {
    const path = process.env.REAL_FILES_DIR
    const names = (await readdir(path, { withFileTypes: true })).filter(file => file.isFile() && file.name.endsWith(".sql"))
      .map(file => file.name).sort()
    assert.ok(names.length > 0 && names.length <= 500)
    const inventory = async () => {
      const sums = { files: names.length, bytes: 0, empty: [] }
      for (const file of names) {
        const count = (await readFile(join(path, file))).length
        sums.bytes += count
        if (count === 0) sums.empty.push(file)
      }
      return sums
    }
    const verified = await inventory()
    assert.deepEqual((await report(admin, path, names)).result, verified)
    assert.deepEqual(await inventory(), verified)
    console.log(JSON.stringify({ verifiedSql: verified }))
  }
  await admin.reload()
  const receipt = admin.locator('[data-package-receipt="' + result.operation_id + '"]')
  await receipt.waitFor({ state: "attached" })
  await receipt.locator("..").locator("summary").click()
  assert.deepEqual(JSON.parse(await receipt.locator("pre").innerText()), expected)
  const tab = await admin.context().newPage()
  checkPage(tab)
  await catalog(tab)
  await ready(tab, "file-report")
  const memberCatalog = await catalog(member)
  assert.equal(memberCatalog.installed.some(row => row.manifest.id === "file-report"), false)
  // Navigation restores the member's built-in filter from the detail checks.
  await member.getByRole("combobox", { name: "Filter plugins" }).selectOption("available")
  await member.locator('[data-package-install="file-report"]').click()
  await write(member, "install", () => install(member))
  await ready(member, "file-report")
  await open(member, "file-report")
  assert.notEqual(JSON.parse(await member.locator("[data-package-config]").inputValue()).title, "My report")
  await member.locator('a[href="/plugins?page=file-report"]').first().click()
  await main(member).waitFor()
  await write(tab, "disable", () => row(tab, "file-report").getByRole("switch").click())
  await main(admin).waitFor({ state: "hidden" })
  await main(member).waitFor()
  await row(tab, "file-report").locator('[role=switch][aria-checked=false]').waitFor()
  await write(tab, "enable", () => row(tab, "file-report").getByRole("switch").click())
  await main(admin).waitFor()
  const v2 = await upload(tab, "file-report", "report-v2.json")
  assert.notEqual(v2.digest, v1.digest)
  await admin.reload()
  const updated = await report(admin)
  assert.equal(updated.result.version, "2.0.0")
  assert.deepEqual((await report(member)).result, expected)
  await open(tab, "file-report")
  await tab.locator("[data-package-rollback]").click()
  await write(tab, "rollback", () => install(tab))
  await tab.getByRole("dialog").waitFor({ state: "hidden" })
  await admin.reload()
  assert.deepEqual((await report(admin)).result, expected)
  await tab.locator('[data-package-revoke="' + v1.manifest.version + '"]').click()
  await write(tab, "revoke", () => confirm(tab))
  await main(admin).waitFor({ state: "hidden" })
  await member.reload()
  await member.getByText("This plugin page is unavailable.", { exact: false }).waitFor()
  for (const page of [member, tab]) {
    await catalog(page)
    await open(page, "file-report")
    await page.locator("[data-package-remove]").click()
    await write(page, "uninstall", () => confirm(page))
    await page.locator("[data-package-remove]").waitFor({ state: "hidden" })
  }
  await catalog(admin)
  const activity = "ineffable.conversation-activity"
  await upload(admin, activity, "conversation-activity.json")
  await open(admin, activity)
  await admin.locator('input[name="page_size"]').fill("17")
  await write(admin, "configure", () => admin.locator('form:has(input[name="page_size"]) button[type=submit]').click())
  assert.equal((await catalog(admin)).installed.find(entry => entry.manifest.id === activity).config.page_size, 17)
  await open(admin, activity)
  assert.equal(await admin.locator('input[name="page_size"]').inputValue(), "17")
  await catalog(admin)
  await upload(admin, "subagent-codex", "subagent-codex.json")
  await open(admin, "subagent-codex")
  await admin.getByRole("button", { name: "Set up runner", exact: true }).waitFor()
  await catalog(admin)
  for (const plugin of ["subagent-codex", activity]) {
    await write(admin, "disable", () => row(admin, plugin).getByRole("switch", { checked: true }).click())
    await write(admin, "enable", () => row(admin, plugin).getByRole("switch", { checked: false }).click())
    await ready(admin, plugin)
    await open(admin, plugin)
    await admin.locator("[data-package-remove]").click()
    await write(admin, "uninstall", () => confirm(admin))
    assert.ok(!(await catalog(admin)).installed.some(entry => entry.manifest.id === plugin))
  }
  for (const name of ["im", "qq", "feishu", "onebot"]) {
    const id = "ineffable." + name
    await upload(admin, id, name + ".json")
    await open(admin, id)
    await admin.locator('a[href^="/channels"]').first().click()
    await admin.waitForURL(url => url.pathname === "/channels")
    if (name !== "im") {
      const create = admin.locator('[data-channel-create="' + id + '"]')
      await create.waitFor()
      assert.equal((await create.innerText()).trim(), { feishu: "Connect Feishu bot", qq: "Connect QQ bot", onebot: "Connect OneBot" }[name])
      await create.click()
      const editor = admin.getByRole("dialog")
      const next = editor.getByRole("button", { name: "Next", exact: true })
      await next.click()
      await editor.getByRole("textbox", { name: "Bot name" }).fill("Credential form review")
      if (name !== "onebot") await editor.getByRole("button", { name: "Existing credentials" }).click()
      if (await next.isDisabled()) {
        await editor.getByRole("button", { name: /^Choose a model:/ }).click()
        await admin.locator('[role="option"]:enabled').first().click()
      }
      await next.click()
      if (name !== "onebot") {
        const mode = editor.getByRole("combobox", { name: "Receive messages via" })
        assert.equal(await mode.inputValue(), "stream")
        assert.equal(await editor.locator("input[type=password]").count(), 1)
        await mode.selectOption("webhook")
      }
      assert.equal(await editor.locator("input[type=password]").count(), { feishu: 3, qq: 1, onebot: 0 }[name])
      await editor.getByRole("button", { name: "Close", exact: true }).click()
    }
    await catalog(admin)
  }
  // A broken module fetch in one tab must not turn into a second activation.
  await catalog(admin)
  const id = "ineffable.im"
  await ready(admin, id)
  const isolated = await admin.context().newPage()
  checkPage(isolated)
  let requests = 0
  await isolated.route("**/plugins/packages/ineffable.im/module?*", route => {
    requests++
    return requests === 1 ? route.abort("failed") : route.continue()
  })
  const before = await catalog(isolated)
  await open(isolated, id)
  await isolated.getByRole("button", { name: "Reload plugin in this tab" }).click()
  await isolated.locator('a[href="/plugins?page=ineffable.im"]').first().waitFor()
  assert.equal(requests, 2)
  const revision = data => data.installed.find(entry => entry.manifest.id === id).revision
  assert.equal(revision(await catalog(admin)), revision(before))
  await isolated.close()

  // Deliver the install to the real Gateway and discard only its response.
  await catalog(member)
  let submitted = 0
  let committed
  await member.route("**/plugins/packages/change", async route => {
    submitted++
    const response = await route.fetch()
    committed = await response.json()
    await route.abort("failed")
  })
  await member.locator('[data-package-install="ineffable.im"]').click()
  await install(member)
  const verify = member.getByRole("button", { name: "Check receipt", exact: true })
  await verify.waitFor()
  assert.equal(committed.status, "succeeded")
  const read = member.waitForResponse(r => new URL(r.url()).pathname === root + "/receipts/" + committed.operation_id)
  await verify.click()
  const recovered = await (await read).json()
  assert.equal(recovered.revision, committed.revision)
  assert.equal(recovered.status, "succeeded")
  assert.equal(submitted, 1)
  await member.unroute("**/plugins/packages/change")
  assert.equal(revision(await catalog(member)), committed.revision)
  await ready(member, id)
  console.log(JSON.stringify({ recoveredInstall: committed.operation_id, submitted, requests }))
  assert.deepEqual(errors, [])
  console.log("Live package installation, report, receipt, account and release lifecycle passed. No bot was contacted.")
} finally {
  await browser.close()
  await rm(dir, { recursive: true, force: true })
}
