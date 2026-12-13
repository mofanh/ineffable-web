// Reopen the completed, approved package runs in a disposable deployment.
// This test only looks up receipts. It sends no prompts and runs no tools.
import assert from "node:assert/strict"
import { chromium } from "playwright-core"

for (const key of ["BASE_URL", "ADMIN_EMAIL", "ADMIN_PASSWORD", "PACKAGE_CONVERSATION", "PACKAGE_RECEIPTS"]) {
  assert.ok(process.env[key], "Missing " + key)
}
const base = new URL(process.env.BASE_URL)
assert.ok(["127.0.0.1", "localhost", "[::1]"].includes(base.hostname))
const expected = process.env.PACKAGE_RECEIPTS.split(",")
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH })
try {
  const page = await browser.newPage({ locale: "en-US", viewport: { width: 1440, height: 1100 } })
  page.setDefaultTimeout(20000)
  const root = "/gateway/v1/plugins/packages/receipts/"
  const requests = []
  const errors = []
  page.on("pageerror", error => errors.push(error.name))
  page.on("request", request => {
    const { pathname } = new URL(request.url())
    if (pathname.startsWith(root)) requests.push([request.method(), pathname.slice(root.length)])
  })
  await page.goto(new URL("/login", base).href)
  await page.locator("input[type=email]").fill(process.env.ADMIN_EMAIL)
  await page.locator("input[type=password]").fill(process.env.ADMIN_PASSWORD)
  await page.locator("form button[type=submit]").click()
  await page.waitForURL(url => url.pathname !== "/login")
  await page.goto(new URL("/chat/" + process.env.PACKAGE_CONVERSATION, base).href)
  await page.getByRole("button", { name: /Completed in / }).click()
  await page.getByRole("button", { name: "Tools called" }).click()
  const rows = page.locator("[data-tool-call-id]")
  await rows.first().waitFor()
  const verified = []
  for (const row of await rows.all()) {
    await row.click()
    const control = row.locator("..").locator("[data-package-tool-receipt]")
    if (!await control.count()) continue
    const id = await control.getAttribute("data-package-tool-receipt")
    assert.ok(expected.includes(id))
    assert.equal(requests.length, verified.length, "expanding a tool must not read protected steps")
    assert.equal(await control.locator("[data-package-steps]").count(), 0)
    const read = page.waitForResponse(response => new URL(response.url()).pathname === root + id)
    await control.getByRole("button", { name: "Check receipt" }).click()
    const response = await read
    assert.ok(response.ok())
    const data = await response.json()
    assert.equal(data.operation_id, id)
    assert.equal(data.status, "succeeded")
    assert.ok(data.steps?.length)
    const details = control.locator("[data-package-steps]")
    await details.locator("summary").click()
    const lines = await details.locator("li").allTextContents()
    assert.equal(lines.length, data.steps.length)
    data.steps.forEach((step, index) => {
      for (const part of [step.provider, step.operation, step.version, step.elapsed_ms + " ms"]) {
        assert.ok(lines[index].includes(part))
      }
      assert.equal(step.valid, true)
    })
    verified.push(id)
    console.log(JSON.stringify({ operation: id, action: data.action, steps: data.steps.length }))
    await control.getByRole("button", { name: "Hide receipt" }).click()
    await row.click()
  }
  assert.deepEqual(verified.sort(), [...expected].sort())
  assert.deepEqual(requests.map(([method]) => method), expected.map(() => "GET"))
  assert.deepEqual(errors, [])
  console.log("Historical tool details verified by operation ID.")
} finally {
  await browser.close()
}
