import assert from "node:assert/strict"
import { existsSync } from "node:fs"
import { chromium } from "playwright-core"
import { createServer } from "vite"
const executablePath = [process.env.CHROME_PATH, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/chromium"].find(p => p && existsSync(p))
assert.ok(executablePath)
const server = await createServer({ root: process.cwd(), logLevel: "error", server: { host: "127.0.0.1", port: 0 } })
let browser
try {
  await server.listen()
  browser = await chromium.launch({ executablePath, headless: true })
  const page = await browser.newPage()
  const errors=[]; page.on("pageerror", error => errors.push(error.message))
  await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/scripts/sandbox-delivery-fixture.html`)
  const sandbox = page.getByRole("button", { name: /^选择 Sandbox 环境: Remote A$/ })
  await sandbox.waitFor()
  assert.equal(await page.getByRole("status").filter({ hasText: /结果待确认|正在回传沙箱结果/ }).count(), 0,
    "a brief result delivery must not appear as a warning above an idle composer")
  await sandbox.click()
  await page.getByRole("option", { name: /Remote A/ }).getByText("正在回传沙箱结果（1 条）", { exact: true }).waitFor()
  await page.keyboard.press("Escape")
  const delayed = page.getByRole("status").filter({ hasText: "沙箱结果回传积压" })
  await page.evaluate(() => window.deliveryFixture.update({ pending_results: 2, oldest_pending_seconds: 60, inspection_failed: false }))
  await delayed.waitFor()
  await page.evaluate(() => window.deliveryFixture.select("b"))
  await delayed.waitFor({ state:"hidden" })
  await page.evaluate(() => window.deliveryFixture.select("a"))
  await delayed.waitFor()
  await page.evaluate(() => window.deliveryFixture.update({ pending_results: 0, oldest_pending_seconds: 0, inspection_failed: false }))
  await delayed.waitFor({ state:"hidden" })
  assert.deepEqual(errors,[])
  console.log("Sandbox delivery browser checks passed: brief delivery, backlog, environment switch, and recovery")
} finally {
  await browser?.close()
  await server.close()
}
