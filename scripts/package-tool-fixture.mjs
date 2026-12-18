import assert from "node:assert/strict"
import { installShellFixture } from "./shell-performance-fixture.mjs"

export async function verifyToolReceipt(browser, port) {
  const page = await browser.newPage({ viewport: { width: 390, height: 920 }, locale: "en-US", reducedMotion: "reduce" })
  const fixture = await installShellFixture(page, false)
  page.setDefaultTimeout(10000)
  const root = "/gateway/v1/plugins/packages"
  const operation = "40000000-0000-4000-8000-000000000004"
  const receipt = {
    operation_id: operation, plugin_id: "test.report", action: "fixture.summary", revision: "first", binding: "signed",
    status: "succeeded", result: { files: 4, bytes: 41, empty: 0 },
    steps: [{ operation: "fixture.summary", provider: "test.report", version: "1.0.0", elapsed_ms: 37, valid: true }],
  }
  const installed = {
    approved: true, active: true, enabled: true, revision: receipt.revision, binding: receipt.binding, digest: "f".repeat(64), config: {},
    manifest: {
      api_version: 2, id: receipt.plugin_id, name: "Report", dependencies: [], actions: ["compute"], slots: [], permissions: ["compute", "agent.tools"],
      operations: { "fixture.summary": { title: "Summary", handler: "compute", surfaces: ["tool"], output: "FileCounts" } },
    },
  }
  let calls = 0
  let revoked = false
  let delayed
  await page.route("**" + root + "**", route => {
    const request = route.request()
    const path = new URL(request.url()).pathname.slice(root.length)
    const other = request.headers().authorization === "Bearer fixture-token-b"
    if (!path) return route.fulfill({ json: { admin: false, available: [], installed: other ? [] : [installed] } })
    if (path.endsWith("/module")) return route.fulfill({ json: {
      web: '() => ({api_version:1, title:"Report", body:""})', revision: installed.revision, digest: installed.digest,
    } })
    assert.equal(path, "/receipts/" + operation)
    assert.equal(request.method(), "GET")
    assert.equal(other, false)
    calls++
    if (delayed) {
      delayed(route)
      delayed = undefined
      return
    }
    return route.fulfill({ json: revoked ? { ...receipt, result: null, steps: [] } : receipt })
  })
  const url = "http://127.0.0.1:" + port + "/scripts/tool-action-fixture.html?receipts"
  const toggle = page.locator('[data-package-tool-receipt="' + operation + '"] button')
  const details = page.locator("[data-package-steps]")
  const row = page.locator('[data-tool-call-id="unknown"]')
  for (const mode of ["settled", "history"]) {
    await page.goto(url)
    await page.getByRole("button", { name: mode, exact: true }).click()
    await page.locator('[data-tool-call-id="long-output"]').click()
    assert.equal(await toggle.count(), 0, "a malformed identity must not create an action")
    await row.click()
    await toggle.waitFor()
    const before = calls
    await toggle.click()
    await details.locator("summary").click()
    await details.getByText("37 ms", { exact: true }).waitFor()
    assert.equal(calls, before + 1, "only a user request reopens a tool receipt")
    const old = new Promise(resolve => { delayed = resolve })
    await page.evaluate(() => window.dispatchEvent(new Event("focus")))
    const held = await old
    revoked = true
    await page.evaluate(() => window.dispatchEvent(new Event("focus")))
    await page.locator("[data-package-result-hidden]").waitFor()
    await held.fulfill({ json: receipt })
    await page.waitForLoadState("networkidle")
    assert.equal(await details.count(), 0)
    revoked = false
    await page.evaluate(() => window.dispatchEvent(new Event("focus")))
    await details.getByText("37 ms", { exact: true }).waitFor()
    await toggle.click()
  }
  const held = new Promise(resolve => { delayed = resolve })
  await toggle.click()
  const route = await held
  const nextSession = page.waitForResponse(response => new URL(response.url()).pathname === root &&
    response.request().headers().authorization === "Bearer fixture-token-b")
  await page.evaluate(() => {
    localStorage.setItem("ineffable.auth.session_id", "fixture-session-b")
    localStorage.setItem("ineffable.auth.access_token", "fixture-token-b")
    window.dispatchEvent(new StorageEvent("storage", { key: "ineffable.auth.access_token" }))
  })
  await nextSession
  await route.fulfill({ json: receipt })
  await page.waitForLoadState("networkidle")
  assert.equal(await details.count(), 0)
  assert.equal(await page.locator("[data-package-output]").count(), 0)
  assert.deepEqual(fixture.errors, [])
  await page.close()
}
