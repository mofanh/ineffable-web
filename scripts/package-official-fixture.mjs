import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { installShellFixture } from "./shell-performance-fixture.mjs"

const root = "/gateway/v1/plugins/packages"
const im = {
  manifest: { api_version: 1, id: "ineffable.im", publisher: "ineffable", name: "Messaging",
    description: "Bot management", version: "1.1.0", dependencies: [], permissions: ["channels.manage"],
    actions: [], slots: ["detail"] }, digest: "a".repeat(64),
}
const qq = {
  manifest: { ...im.manifest, id: "ineffable.qq", name: "QQ", description: "A QQ bot",
    channel: { transport: "qqbot" }, dependencies: [im.manifest.id], permissions: ["channels.adapter"] },
  digest: "b".repeat(64),
}
const updated = { manifest: { ...qq.manifest, version: "1.2.0" }, digest: "c".repeat(64) }
const feishu = {
  manifest: { ...qq.manifest, id: "ineffable.feishu", name: "Feishu", description: "Feishu bot", channel: { transport: "lark" } },
  digest: "e".repeat(64),
}
const onebot = {
  manifest: { ...qq.manifest, id: "ineffable.onebot", name: "OneBot", description: "OneBot adapter", channel: { transport: "onebot_v11" } },
  digest: "f".repeat(64),
}
const install = row => ({ ...row, approved: true, enabled: true, active: true, revision: randomUUID(),
  config: {}, previous_digest: null, issue: null })

async function botLogo(container, id) {
  return container.locator(`img[data-bot-logo="${id}"]`).evaluate(async image => {
    await image.decode()
    if (!image.src.startsWith("data:image/svg+xml") || !image.naturalWidth || image.alt !== "" ||
        !image.getBoundingClientRect().width) throw new Error("Expected a visible, bundled, decorative bot logo")
    return image.src
  })
}

export async function verifyOfficialPackages(context, base) {
  const page = await context.newPage()
  page.setDefaultTimeout(10000)
  const fixture = await installShellFixture(page, false, { role: "admin", leftOpen: false })
  const changes = [], receipts = []
  let installed = [], admin = true, reads = 0, downloads = 0
  let store = { tag: "pack-1", registry_digest: "1".repeat(64), max_install: 8, packages: [im, qq, feishu, onebot],
    runtime_supported: false, source: "bundled", warning: "official_download_failed" }
  await page.route("**/gateway/v1/plugins/delegation*", route => route.fulfill({ json: { targets: [], plugins: [] } }))
  await page.route("**" + root + "?manifest_version=3", route => route.fulfill({ json: {
    admin, installed, available: (admin ? installed : [im, qq]).map(row => ({ ...row, approved: true })),
  } }))
  await page.route("**" + root + "/official?manifest_version=3", route => {
    assert.equal(admin, true)
    assert.equal(route.request().method(), "GET")
    if (++reads === 1) return route.fulfill({ status: 503, json: { error: "temporarily unavailable" } })
    return route.fulfill({ json: store })
  })
  await page.route("**" + root + "/*/module?*", route => {
    const url = new URL(route.request().url())
    const id = url.pathname.split("/").at(-2)
    const row = installed.find(item => item.manifest.id === id)
    if (!row?.active || row.revision !== url.searchParams.get("revision")) return route.fulfill({ status: 409, json: {} })
    return route.fulfill({ json: { digest: row.digest, revision: row.revision,
      web: '() => ({ api_version:1, title:"Bots", body:"" })' } })
  })
  await page.route("**" + root + "/*/receipts", route => route.fulfill({ json: { receipts } }))
  await page.route("**" + root + "/change?manifest_version=3", route => {
    const body = route.request().postDataJSON()
    const target = changes.length ? updated : qq
    assert.match(body.operation_id, /^[a-f0-9-]{36}$/)
    assert.deepEqual(body, {
      id: qq.manifest.id, digest: target.digest, revision: installed.find(item => item.manifest.id === qq.manifest.id)?.revision ?? null,
      operation_id: body.operation_id, action: "install",
      official: { registry_digest: store.registry_digest, dependencies: changes.length ? [] : [{ id: im.manifest.id, digest: im.digest }] },
    })
    if (++downloads === 1) return route.fulfill({ status: 503, json: { error: "official_download_failed" } })
    changes.push(body)
    installed = [installed[0] ?? install(im), install(target)]
    const receipt = { operation_id: body.operation_id, plugin_id: body.id, action: "install", status: "succeeded",
      revision: installed[1].revision, result: {}, created_at: new Date().toISOString() }
    receipts.unshift(receipt)
    return route.fulfill({ json: receipt })
  })
  await page.goto(base + "/plugins")
  await page.locator("[data-official-catalog]").waitFor()
  assert.equal(reads, 0)
  await page.locator("[data-package-options]").click()
  await page.locator("[data-package-upload]").click()
  const dialog = page.getByRole("dialog")
  await dialog.getByText(/Node\.js 24 and process isolation on a macOS or Linux Gateway host/).waitFor()
  const cancel = dialog.getByRole("button", { name: "Cancel", exact: true })
  for (const [name, hint] of [["plugins.zip", "Extract the ZIP"], ["publisher.json", "publisher.json only identifies"]]) {
    await dialog.locator("input[type=file]").setInputFiles({ name, mimeType: "application/json", buffer: Buffer.from("{}") })
    await dialog.getByText(hint, { exact: false }).waitFor()
    assert.ok(await dialog.locator("[data-package-submit]").isDisabled())
  }
  await cancel.click()
  await page.getByRole("button", { name: "Add plugin", exact: true }).click()
  await page.getByText(/Could not load official plugins/).waitFor()
  const retry = page.getByRole("button", { name: "Retry", exact: true })
  await retry.click()
  const start = page.locator('[data-official-install="ineffable.qq"]')
  const qqRow = page.locator('[data-official-id="ineffable.qq"]')
  const imRow = page.locator('[data-official-id="ineffable.im"]')
  await page.locator('[data-official-source="bundled"]').waitFor()
  const botGroup = page.locator("[data-official-bots]")
  await botGroup.getByRole("heading", { name: "Messaging bots (IM)" }).waitFor()
  assert.equal(await botGroup.locator("[data-official-id]").count(), 4)
  const qqLogo = await botLogo(qqRow, qq.manifest.id)
  const imLogo = await botLogo(imRow, im.manifest.id)
  const feishuLogo = await botLogo(botGroup.locator('[data-official-id="ineffable.feishu"]'), feishu.manifest.id)
  const onebotLogo = await botLogo(botGroup.locator('[data-official-id="ineffable.onebot"]'), onebot.manifest.id)
  assert.equal(new Set([qqLogo, imLogo, feishuLogo, onebotLogo]).size, 4)
  const sizes = await botGroup.locator("img[data-bot-logo]").evaluateAll(images => images.map(image => {
    const { width, height } = image.getBoundingClientRect()
    return [width, height]
  }))
  assert.deepEqual(sizes, Array(4).fill([22, 22]), "all four catalog logos use the same visible frame")
  await imRow.locator("img[data-bot-logo]").evaluate(image => { image.src = "data:image/svg+xml,invalid" })
  await imRow.locator('[data-plugin-link] [aria-hidden="true"] > svg').waitFor()
  assert.ok(await imRow.getByRole("link", { name: "Messaging", exact: true }).isVisible())
  assert.ok(await botLogo(qqRow, qq.manifest.id) === qqLogo)
  assert.equal(await botGroup.getByRole("link", { name: "Manage bots" }).getAttribute("href"), "/channels")
  const filter = page.getByRole("combobox", { name: "Filter plugins" })
  assert.equal(await filter.locator('option[value="available"]').textContent(), "Not installed")
  await filter.selectOption("installed")
  await page.getByText("No matching plugins", { exact: true }).waitFor()
  await filter.selectOption("available")
  await qqRow.waitFor()
  assert.equal(await page.locator("[data-official-id]").count(), store.packages.length)
  await filter.selectOption("all")
  const fallback = /Gateway cannot run plugins.*Node\.js 24.*macOS or Linux/
  const missingNode = /Node\.js 24.*INEFFABLE_PLUGIN_NODE.*absolute path/
  const missingIsolator = /sandbox-exec on macOS.*bubblewrap and prlimit on Linux/
  const issues = [
    [undefined, fallback],
    ["unsupported_platform", /Deploy Gateway on macOS or Linux/],
    ["missing_node", missingNode],
    ["missing_isolator", missingIsolator],
    ["unknown_reason", fallback],
  ]
  for (const [runtime_issue, hint] of issues) {
    if (runtime_issue) {
      store = { ...store, runtime_issue }
      await retry.click()
    }
    await page.getByText(hint).waitFor()
    assert.ok(await start.isDisabled())
    assert.ok(await imRow.getByRole("button").isDisabled())
    assert.equal(await imRow.getByRole("status").innerText(), "Not installed")
    assert.equal(await qqRow.getByRole("status").innerText(), "Not installed")
  }
  assert.equal(downloads, 0)
  store = { ...store, runtime_supported: true, runtime_issue: null }
  await retry.click()
  await page.locator('[data-official-install="ineffable.qq"]:enabled').waitFor()
  assert.equal(reads, issues.length + 2)
  assert.equal(await page.getByText(fallback).count(), 0)
  assert.equal(await imRow.getByRole("status").innerText(), "Available")
  assert.equal(await qqRow.getByRole("status").innerText(), "Also installs Messaging")
  await page.getByRole("searchbox").fill("qq")
  assert.equal(await page.locator("[data-official-id]").count(), 1)
  await page.locator('[data-plugin-link="official:ineffable.qq"]').click()
  await page.locator('[data-plugin-detail="official:ineffable.qq"]').waitFor()
  assert.ok(await botLogo(page.locator("[data-plugin-detail]"), qq.manifest.id) === qqLogo)
  await page.getByText(/channels\.adapter/).waitFor()
  await start.click()
  await dialog.locator('[data-official-dependency="ineffable.im"]').getByText(/channels\.manage/).waitFor()
  assert.ok(await botLogo(dialog.locator("[data-package-preview]"), qq.manifest.id) === qqLogo)
  assert.ok(await botLogo(dialog.locator("[data-official-dependency]"), im.manifest.id) === imLogo)
  const submit = dialog.locator('[data-package-submit="install"]')
  installed = [{ ...install(im), active: false, enabled: false }]
  await page.evaluate(() => window.dispatchEvent(new Event("focus")))
  await dialog.getByText(/The version or approval changed/).waitFor()
  assert.ok(await submit.isDisabled())
  assert.equal(await dialog.getByText(/Dependencies to install and enable together/).count(), 0)
  await cancel.click()
  await page.getByText(/Enable Messaging before installing/).waitFor()
  assert.equal(await start.count(), 0)
  assert.equal(changes.length, 0)
  installed = []
  await page.evaluate(() => window.dispatchEvent(new Event("focus")))
  await start.click()
  await dialog.getByText(im.digest).waitFor()
  await dialog.getByText(qq.digest).waitFor()
  await submit.click()
  await dialog.getByText(/The official package download failed/).waitFor()
  assert.equal(changes.length, 0)
  await submit.click()
  await page.locator('[data-plugin-detail="package:ineffable.qq"]').waitFor()
  assert.ok(await botLogo(page.locator("[data-plugin-detail]"), qq.manifest.id) === qqLogo)
  await page.locator('a[href="/channels?adapter=ineffable.qq"]').waitFor()
  assert.equal(changes.length, 1)
  await page.getByRole("button", { name: "Back to plugins", exact: true }).click()
  await page.locator('[data-official-id="ineffable.qq"]').waitFor()
  assert.equal(await page.getByRole("searchbox").inputValue(), "qq")
  store = { ...store, packages: [im, updated], source: "github", tag: "pack-2", registry_digest: "2".repeat(64),
    warning: null, runtime_supported: false, runtime_issue: "missing_isolator" }
  const refresh = page.getByRole("button", { name: "Refresh", exact: true })
  await refresh.click()
  await page.locator('[data-official-source="github"]').waitFor()
  assert.ok(await botLogo(qqRow, qq.manifest.id) === qqLogo)
  await page.getByText(missingIsolator).waitFor()
  assert.ok(await start.isDisabled())
  assert.equal(await qqRow.getByRole("status").innerText(), "Version 1.1.0 installed.")
  store = { ...store, runtime_supported: true, runtime_issue: null }
  await refresh.click()
  await qqRow.getByText(/Upgrade available/).waitFor()
  assert.equal(await page.getByText(missingIsolator).count(), 0)
  await page.getByRole("button", { name: "Upgrade", exact: true }).click()
  await dialog.getByText(/1\.1\.0 → 1\.2\.0/).waitFor()
  assert.equal(await dialog.locator("[data-official-dependency]").count(), 0)
  await submit.click()
  await page.locator('[data-plugin-detail="package:ineffable.qq"]').getByText("1.2.0", { exact: true }).waitFor()
  assert.equal(changes.length, 2)

  installed = [{ ...installed[0], enabled: false, active: false }, { ...installed[1], active: false }]
  await page.goto(base + "/plugins?catalog=official")
  await qqRow.getByText("Service paused. Check dependencies and approval.", { exact: true }).waitFor()
  assert.equal(await start.count(), 0)
  await qqRow.locator('[data-plugin-link="official:ineffable.qq"]').click()
  await page.getByRole("link", { name: "View Messaging", exact: true }).click()
  const toggle = page.locator('[data-plugin-detail="package:ineffable.im"]').getByRole("switch")
  await toggle.waitFor()
  assert.equal(await toggle.getAttribute("aria-checked"), "false")

  // Seven direct dependencies share one more missing package. Reusing it leaves exactly eight installs.
  const dependencies = Array.from({ length: 7 }, (_, index) => ({
    manifest: { ...im.manifest, name: "Provider " + index, id: "example.provider" + index, dependencies: [im.manifest.id] },
    digest: String(index).repeat(64),
  }))
  const bundle = { manifest: { ...qq.manifest, dependencies: dependencies.map(row => row.manifest.id) }, digest: "d".repeat(64) }
  installed = []
  store = { ...store, registry_digest: "3".repeat(64), packages: [im, ...dependencies, bundle] }
  await page.goto(base + "/plugins?catalog=official")
  await qqRow.getByText(/up to 8 plugins at once, including dependencies/).waitFor()
  assert.equal(await start.count(), 0)
  installed = [install(im)]
  await refresh.click()
  await start.click()
  await dialog.locator("[data-official-dependency]").first().waitFor()
  assert.equal(await dialog.locator("[data-official-dependency]").count(), 7)
  assert.equal(await dialog.locator('[data-official-dependency="ineffable.im"]').count(), 0)
  assert.ok(await submit.isEnabled())
  installed = []
  await page.evaluate(() => window.dispatchEvent(new Event("focus")))
  await dialog.getByText(/up to 8 plugins at once, including dependencies/).waitFor()
  assert.ok(await submit.isDisabled())
  await cancel.click()
  installed = [install(im)]
  store = { ...store, max_install: 7 }
  await refresh.click()
  await qqRow.getByText(/up to 7 plugins at once, including dependencies/).waitFor()
  assert.equal(await start.count(), 0)
  assert.equal(changes.length, 2)
  const previousReads = reads
  admin = false
  installed = []
  await page.goto(base + "/plugins?catalog=official")
  await page.locator('[data-package-install="ineffable.qq"]').waitFor()
  assert.equal(await page.locator("[data-official-catalog]").count(), 0)
  assert.equal(reads, previousReads)
  assert.deepEqual(fixture.errors, [])
  assert.deepEqual(fixture.unexpected, [])
  await context.close()
}
