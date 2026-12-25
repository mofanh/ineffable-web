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
const { gateway, token, digest, dir, review } = await read()
assert.match(gateway, /^http:\/\/127\.0\.0\.1:\d+$/)
const task = review?.delivery ? { id: review.delivery.id, page: JSON.parse(readFileSync(dir + "/check.json", "utf8")) }
  : JSON.parse(readFileSync(dir + "/case.json", "utf8"))
const bundle = review?.delivery ? null : readFileSync(dir + "/bundle.json")
const { manifest } = bundle ? JSON.parse(JSON.parse(bundle).payload) : JSON.parse(readFileSync(dir + "/draft.json", "utf8"))
const root = "/gateway/v1/plugins/packages"
const serve = outDir => preview({ configFile: false, logLevel: "error", build: { outDir },
  preview: { host: "127.0.0.1", port: 0, proxy: { "/gateway": { target: gateway, changeOrigin: true } } } })
const server = await serve(process.env.PACKAGE_WEB_DIST || "dist")
const previous = !review && process.env.PACKAGE_WEB_LEGACY_DIST && await serve(process.env.PACKAGE_WEB_LEGACY_DIST)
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
  async function install() {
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
  }

  async function openPlugin() {
    await page.goto(origin + "/plugins?page=" + encodeURIComponent(task.id))
  }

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
  async function openReceipt(op) {
    const receipt = page.locator(`[data-package-receipt="${op}"]`)
    const item = page.locator("details").filter({ has: receipt })
    await item.locator(":scope > summary").click()
    await receipt.waitFor()
    return receipt
  }
  if (review?.delivery) {
    const { delivery, conversation, run: runId } = review
    const decisions = []
    page.on("request", request => {
      if (new URL(request.url()).pathname === "/gateway/v1/runs/resume" && request.method() === "POST") decisions.push(request.postDataJSON())
    })
    await page.goto(origin + "/chat/" + conversation)
    const approval = page.locator(`[data-plugin-install="${task.id}"]`)
    await approval.waitFor()
    await page.setViewportSize({ width: 390, height: 844 })
    await page.reload()
    await approval.waitFor()
    const card = await approval.textContent()
    assert.ok(card.includes(delivery.name) && card.includes(delivery.publisher))
    assert.ok(delivery.author_tests ? card.includes(`${delivery.author_tests.passed} / ${delivery.author_tests.total}`) : card.includes("未提供自测结果"))
    assert.equal(await approval.evaluate(el => el.scrollWidth <= el.clientWidth + 1), true)
    assert.equal(decisions.length, 0)
    const resumed = page.waitForResponse(r => new URL(r.url()).pathname === "/gateway/v1/runs/resume" && r.request().method() === "POST")
    await page.getByRole("button", { name: delivery.previous_version ? "确认升级并启用" : "确认安装并启用" }).click()
    assert.equal((await resumed).status(), 200)
    assert.equal(decisions.length, 1)
    assert.equal(decisions[0].run_id, runId)
    assert.equal(decisions[0].resolution.approved, true)
    process.stdout.write(JSON.stringify(runId) + "\n")
    const [invocation] = await read()
    const links = page.locator(`[data-chat-row-key^="approval-${runId}:"] [data-personal-plugin="${task.id}"]`)
    await links.getByRole("link", { name: "管理个人插件" }).waitFor({ timeout: 8000 })
    assert.ok((await links.innerText()).includes(delivery.version))
    assert.ok(await links.evaluate(el => el.scrollWidth <= el.clientWidth + 1))
    await links.getByRole("link", { name: "打开插件" }).click()
    await page.waitForURL(url => url.pathname === "/plugins" && url.searchParams.get("page") === task.id)
    await run(task.page)
    await openReceipt(invocation)
    console.error("Restored private install card, approved, inspected real invocation and page result", runId)
  } else if (review) {
    assert.equal(task.id, "private-todo")
    assert.equal(review.failed.length, 5)
    assert.equal(new Set(review.failed).size, 5)
    const requests = []
    page.on("request", request => {
      if (request.method() !== "POST") return
      const path = new URL(request.url()).pathname
      if (path === `${root}/${task.id}/invoke`) requests.push(request.postDataJSON().action)
      if (/\/(conversations\/send|runs\/resume|pending-inputs\/resume)$/.test(path)) requests.push(path)
    })
    await page.goto(origin + "/chat/" + encodeURIComponent(review.conversation))
    const notices = page.locator('[data-chat-turn-state="failed"]').filter({ hasText: "本轮执行中断" })
    await notices.first().waitFor()
    await page.reload()
    await notices.first().waitFor()
    // Initial hydration may only include the last five requests. Traverse the
    // real history control before checking all four distinct interrupted runs.
    const earlier = page.getByRole("button", { name: "更早消息", exact: true })
    if (await earlier.isVisible()) await earlier.click()
    await notices.nth(3).waitFor()
    // The fifth rejected tool belonged to a renewed run that explained the failure.
    assert.equal(await notices.count(), 4, "one interruption per failed run, not per failed tool")
    await page.setViewportSize({ width: 390, height: 844 })
    await notices.last().getByRole("button", { name: "重新尝试" }).click()
    const confirmation = page.getByRole("alertdialog")
    await confirmation.getByText(/已执行的操作可能再次执行/).waitFor()
    await confirmation.getByRole("button", { name: "取消" }).click()
    await confirmation.waitFor({ state: "hidden" })
    assert.deepEqual(requests, [], "reload and cancelling retry must never dispatch a request")
    await openPlugin()
    await run({ action: "todo.list", input: { include_done: true },
      expected: { version: 2, items: "1. [ ] 保留原待办\n2. [ ] 恢复后新增" } })
    for (const op of [...review.failed, review.stopped]) {
      const receipt = await openReceipt(op)
      assert.match(await receipt.textContent(), op === review.stopped ? /已中断，请核对实际结果/ : /失败/)
      assert.equal(await receipt.locator("[data-package-output], [data-package-steps]").count(), 0)
    }
    const success = await openReceipt(review.succeeded)
    assert.equal(await success.locator('[data-package-value="title"]').textContent(), "恢复后新增")
    assert.deepEqual(requests, ["todo.list"], "history must not reissue a failed request")
    console.error("Four interruptions, cancelled retry, one Stop, five failed receipts without results, one new result")
  } else {
    await install()
    await openPlugin()
    await run(task.page)
    const tools = await read()
    await page.setViewportSize({ width: 390, height: 844 })
    await page.reload()
    await run(task.after)
    for (const op of tools) await openReceipt(op)
  }
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
  assert.deepEqual(errors, [])
} finally {
  await browser?.close()
  if (previous) await previous.close()
  await server.close()
  process.stdin.destroy()
}
