// Run only from the Gateway test harness. No API mocking or persisted token files.
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { createInterface } from "node:readline"
import { preview } from "vite"
import { chromium } from "playwright-core"

// The Rust driver closes stdin after sending the second frame. Vite must not exit on EOF.
process.env.CI = "true"
const lines = createInterface({ input: process.stdin })[Symbol.asyncIterator]()
const read = async () => JSON.parse((await lines.next()).value)
const { gateway, token, digest, dir } = await read()
assert.match(gateway, /^http:\/\/127\.0\.0\.1:\d+$/)
const task = JSON.parse(readFileSync(dir + "/case.json", "utf8"))
const bundle = readFileSync(dir + "/bundle.json")
const { manifest } = JSON.parse(JSON.parse(bundle).payload)
const root = "/gateway/v1/plugins/packages"
const serve = outDir => preview({ configFile: false, logLevel: "error", build: { outDir },
  preview: { host: "127.0.0.1", port: 0, proxy: { "/gateway": { target: gateway, changeOrigin: true } } } })
const server = await serve(process.env.PACKAGE_WEB_DIST || "dist")
const previous = process.env.PACKAGE_WEB_LEGACY_DIST && await serve(process.env.PACKAGE_WEB_LEGACY_DIST)
const origin = "http://127.0.0.1:" + server.httpServer.address().port
const legacy = previous && "http://127.0.0.1:" + previous.httpServer.address().port
let browser
try {
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })
  const context = await browser.newContext({ viewport: { width: 1280, height: 860 } })
  const { sid, exp } = JSON.parse(Buffer.from(token.split(".")[1], "base64url"))
  assert(sid && exp)
  await context.addInitScript(({ origin, legacy, sid, exp, token }) => {
    if (![origin, legacy].includes(location.origin) || self !== top) return
    localStorage.setItem("ineffable.auth.access_token", token)
    localStorage.setItem("ineffable.auth.session_id", sid)
    localStorage.setItem("ineffable.auth.access_expires_at", String(exp))
    localStorage.setItem("ineffable.ui.language", "zh-CN")
  }, { origin, legacy, sid, exp, token })
  const page = await context.newPage()
  const errors = []
  page.setDefaultTimeout(14000)
  page.on("pageerror", e => errors.push(e.name))
  page.on("response", r => {
    const path = new URL(r.url()).pathname
    if (r.status() >= 400 && path.startsWith("/gateway/")) console.error(path, r.status())
    if (path === `${root}/${task.id}/module`) errors.push("Unexpected module fetch")
  })
  const post = path => page.waitForResponse(r => new URL(r.url()).pathname === root + path && r.request().method() === "POST")
  const older = legacy && await context.newPage()
  if (older) {
    older.on("pageerror", e => errors.push(e.name))
    await older.goto(legacy + "/plugins?page=file-report")
    await older.locator('[data-package-page="file-report"]').waitFor()
  }
  await page.goto(origin + "/plugins")
  await page.locator("[data-package-options]").click()
  await page.locator("[data-package-upload]").click()
  const modal = page.getByRole("dialog")
  await modal.locator("input[type=file]").setInputFiles({ name: "bundle.json", mimeType: "application/json", buffer: bundle })
  await modal.locator('[data-package-submit="inspect"]').click()
  await modal.getByText(digest).waitFor()
  const change = post("/change")
  await modal.locator('[data-package-submit="install"]').click()
  assert.equal((await (await change).json()).status, "succeeded")
  await modal.waitFor({ state: "hidden" })
  if (older) {
    const response = older.waitForResponse(r => r.url() === legacy + root)
    await older.reload()
    const catalog = await (await response).json()
    assert.equal(catalog.incompatible.installed, 1)
    assert(![...catalog.available, ...catalog.installed].some(row => row.manifest.api_version === 3))
    const rootPage = older.locator('[data-package-page="file-report"]')
    await rootPage.locator('input[type="file"]').setInputFiles({ name: "test.txt", mimeType: "text/plain", buffer: Buffer.from("abc") })
    await rootPage.locator('button[type="submit"]').click()
    assert.deepEqual(JSON.parse(await rootPage.locator("[data-package-result]").textContent()), { files: 1, bytes: 3, empty: [] })
    console.error("Old tab refreshed and called v2 after v3 activation")
  }
  await page.goto(origin + "/plugins?page=" + encodeURIComponent(task.id))

  async function run(step) {
    const form = page.locator(`[data-package-form="${step.action}"]`)
    for (const [key, value] of Object.entries(step.input)) {
      if (typeof value === "boolean") {
        if (value) await form.getByRole("switch").nth(manifest.operations[step.action].input.required.filter(k => typeof step.input[k] === "boolean").indexOf(key)).click()
      } else await form.locator(`[name="${key}"]`).fill(String(value))
    }
    const response = post("/" + task.id + "/invoke")
    await form.locator('button[type="submit"]').click()
    const receipt = await (await response).json()
    assert.equal(receipt.status, "succeeded")
    assert.deepEqual(receipt.result, step.expected)
    const result = page.locator(`[data-package-current] [data-package-receipt="${receipt.operation_id}"]`)
    for (const [key, value] of Object.entries(step.expected)) {
      assert.equal(await result.locator(`[data-package-value="${key}"]`).textContent(), String(value))
    }
    assert.deepEqual(errors, [])
    process.stdout.write(JSON.stringify(receipt.operation_id) + "\n")
  }
  await run(task.page)
  const tools = await read()
  await page.setViewportSize({ width: 390, height: 844 })
  await page.reload()
  await run(task.after)
  for (const op of tools) await page.locator(`[data-package-receipt="${op}"]`).waitFor({ state: "attached" })
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
  assert.deepEqual(errors, [])
} finally {
  await browser?.close()
  if (previous) await previous.close()
  await server.close()
  process.stdin.destroy()
}
