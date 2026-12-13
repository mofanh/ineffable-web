import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { installShellFixture, team, workspace } from "./shell-performance-fixture.mjs"

export async function verifyPackageServices(context, base) {
  const page = await context.newPage()
  const fixture = await installShellFixture(page, false)
  const root = "/gateway/v1/plugins/packages"
  const id = "fixture.inventory"
  const action = "inventory.count"
  const operation = {
    title: "Count entries", description: "Only the sizes are included.", handler: "internal",
    input: "DirectoryRef", output: "FileCounts", surfaces: ["page", "tool"],
    bindings: { files: { import: "sizes", argument: "directory" } },
  }
  const manifest = {
    api_version: 2, version: "1.0.0", id, name: "Inventory", publisher: "fixture", description: "Inventory",
    dependencies: [], permissions: ["compute", "agent.tools", "workspace.metadata"],
    actions: ["internal", "private"], slots: ["page", "sidebar"],
    imports: { sizes: { from: "builtin", service: "workspace.directory@1", method: "list_metadata" } },
    operations: {
      [action]: operation,
      "inventory.private": { ...operation, title: "Tool only", handler: "private", surfaces: ["tool"] },
    },
  }
  const installed = {
    manifest, digest: "a".repeat(64), revision: randomUUID(), approved: true,
    enabled: true, active: true, binding: "first", config: {},
  }
  const receipts = []
  let drop
  let inject
  let stale
  let showRecent = false
  let revoked = false
  let membership = true
  let directoryAccess = true
  let checked = 0
  let holdGet
  let holdPost
  let holdSpaces
  let resolveSlow
  let started
  const waiting = new Promise(resolve => { started = resolve })
  const delay = new Promise(resolve => { resolveSlow = resolve })
  const folder = (workspace_id, name) => ({ workspace_id, kind: "folder", id: randomUUID(), name, path: name })
  page.setDefaultTimeout(12000)
  await page.route("**/gateway/v1/workspaces/list", route => {
    const workspaces = [...(membership ? [{ id: workspace, name: "One" }] : []), { id: team, name: "Two" }]
    const send = () => route.fulfill({ json: { workspaces } })
    if (!holdSpaces) return send()
    holdSpaces(send)
    holdSpaces = undefined
  })
  await page.route("**/gateway/v1/workspaces/*/directory?*", async route => {
    const url = new URL(route.request().url())
    const workspace_id = url.pathname.split("/").at(-2)
    if (workspace_id === team) {
      started()
      await delay
      return route.fulfill({ json: { workspace_id, objects: [folder(team, "Slow")] } })
    }
    const root = !url.searchParams.get("path")
    if (!root && !directoryAccess) return route.fulfill({ status: 403, json: { error: "denied" } })
    const more = root && !url.searchParams.has("cursor")
    return route.fulfill({ json: {
      workspace_id, next_cursor: more ? "page-two" : null,
      objects: root && !more ? [folder(workspace, "Invoices")] : [],
    } })
  })
  await page.route("**" + root + "**", async route => {
    const request = route.request()
    const path = new URL(request.url()).pathname.slice(root.length)
    if (!path) return route.fulfill({ json: { admin: false, available: [], installed: [installed] } })
    if (path.endsWith("/module")) {
      const submit = inject ? { action: "internal", label: "Bypass", input: "none" } : undefined
      return route.fulfill({ json: { revision: installed.revision, digest: installed.digest,
        web: 'state => state.result || state.directory || state.binding ? null : (' +
          JSON.stringify({ api_version: 1, title: "Inventory", body: "", submit }) + ')' } })
    }
    // Other tabs can fill the entire recent window before the first receipt
    // reaches the UI. Also check explicit redaction of a recent receipt.
    if (path.endsWith("/receipts")) return route.fulfill({ json: {
      receipts: Array.from({ length: 10 }, (_, index) => (showRecent || revoked) && index === 0
        ? (revoked ? { ...receipts[0], result: null, steps: [] } : receipts[0]) : ({
        operation_id: randomUUID(), action: "configure", revision: installed.revision,
        status: "succeeded", result: {}, created_at: new Date().toISOString(),
      })),
    } })
    if (path.startsWith("/receipts/")) {
      checked++
      const receipt = receipts.find(row => path === "/receipts/" + row.operation_id)
      assert.ok(receipt)
      if (holdGet) {
        holdGet(() => route.fulfill({ json: receipt }))
        holdGet = undefined
        return
      }
      return route.fulfill({ json: revoked ? { ...receipt, result: null, steps: [] } : receipt })
    }
    assert.equal(path, "/" + id + "/invoke")
    const requestBody = request.postDataJSON()
    const { operation_id, revision, binding } = requestBody
    assert.deepEqual(requestBody, { action, revision: installed.revision, binding: installed.binding, operation_id,
      input: { directory: { workspace_id: workspace, path: "Invoices" } } })
    const receipt = {
      operation_id, plugin_id: id, action, revision, binding, status: "succeeded",
      created_at: new Date().toISOString(), result: { files: 2, bytes: 17, empty: 1 },
      steps: [{ provider: id, version: "1.0.0", operation: action, elapsed_ms: 12, valid: true }],
    }
    receipts.unshift(receipt)
    if (holdPost) {
      holdPost(() => route.fulfill({ json: receipt }))
      holdPost = undefined
      return
    }
    if (drop) return route.abort()
    if (stale) {
      installed.binding = "replacement"
      await page.evaluate(() => window.dispatchEvent(new Event("focus")))
      await page.locator("[data-package-workspace]").filter({ visible: true }).waitFor()
    }
    return route.fulfill({ json: receipt })
  })

  await page.goto(base + "/plugins?page=" + id)
  const select = page.locator("[data-package-workspace]")
  const submit = page.locator("[data-package-operation]")
  const output = page.locator("[data-package-service-result] [data-package-output]")
  const refresh = () => page.evaluate(() => window.dispatchEvent(new Event("focus")))
  const enter = async () => {
    await select.selectOption(workspace)
    await page.getByRole("button", { name: "Next page" }).click()
    await page.locator('[data-package-folder="Invoices"]').click()
    await page.getByText("/Invoices", { exact: true }).waitFor()
    await submit.waitFor()
    assert.equal(await submit.count(), 1)
  }
  await select.selectOption(team)
  await waiting
  await enter()
  await submit.click()
  resolveSlow()
  await output.waitFor()
  assert.deepEqual(await output.locator("dd").allTextContents(), ["2", "17", "1"])
  await output.locator("[data-package-steps] summary").click()
  await output.getByText("12 ms", { exact: true }).waitFor()
  assert.equal(await page.locator('[data-package-folder="Slow"]').count(), 0)
  // Background refresh must replace the data without collapsing an open row.
  showRecent = true
  const refreshRows = async () => {
    const response = page.waitForResponse(r => new URL(r.url()).pathname.endsWith("/" + id + "/receipts"))
    await refresh()
    assert.equal((await (await response).json()).receipts[0].operation_id, receipts[0].operation_id)
  }
  await refreshRows()
  const row = page.locator('details:has(> [data-package-receipt="' + receipts[0].operation_id + '"])')
  await row.locator(":scope > summary").click()
  await row.locator("[data-package-steps] summary").click()
  await row.getByText("12 ms", { exact: true }).waitFor()
  await refreshRows()
  await row.getByText("12 ms", { exact: true }).waitFor()
  await row.locator(":scope > summary").click()
  showRecent = false
  const refreshHistory = async () => {
    const response = page.waitForResponse(r => new URL(r.url()).pathname.endsWith("/" + id + "/receipts"))
    await page.locator("[data-package-history-refresh]").click()
    assert.equal((await (await response).json()).receipts[0].result, null)
  }
  // Hold the old exact read. A manual refresh must start another GET without
  // first waiting for the stale authorized response.
  const exact = new Promise(resolve => { holdGet = resolve })
  await refresh()
  const releaseExact = await exact
  revoked = true
  await refreshHistory()
  await output.waitFor({ state: "hidden" })
  await page.locator("[data-package-service-result] [data-package-result-hidden]").waitFor()
  await releaseExact()
  await page.waitForLoadState("networkidle")
  assert.equal(await page.locator("[data-package-steps]").count(), 0)
  revoked = false
  await refresh()
  await output.getByText("12 ms", { exact: true }).waitFor()

  // An authorized POST can also arrive after a later catalog invalidation.
  // Mounting the result then must recheck its operation, not reuse the body.
  const submitResponse = new Promise(resolve => { holdPost = resolve })
  await submit.click()
  const releasePost = await submitResponse
  revoked = true
  await refreshHistory()
  const postLookup = page.waitForResponse(r => new URL(r.url()).pathname.endsWith("/receipts/" + receipts[0].operation_id))
  await releasePost()
  assert.equal((await (await postLookup).json()).result, null)
  await page.locator("[data-package-service-result] [data-package-result-hidden]").waitFor()
  assert.equal(await page.locator("[data-package-steps]").count(), 0)
  revoked = false
  drop = true
  await submit.click()
  const verify = page.getByRole("button", { name: "Check receipt" })
  await verify.waitFor()
  await page.reload()
  const reads = checked
  const byNumber = new Promise(resolve => { holdGet = resolve })
  await verify.click()
  const releaseChecked = await byNumber
  revoked = true
  await refreshHistory()
  const verification = page.waitForResponse(async r =>
    new URL(r.url()).pathname.endsWith("/receipts/" + receipts[0].operation_id) && (await r.json()).result === null)
  await releaseChecked()
  await verification
  await page.locator("[data-package-result-hidden]:visible").first().waitFor()
  assert.equal(await page.locator("[data-package-output]").count(), 0)
  assert.equal(checked, reads + 2)
  assert.equal(receipts.length, 3)
  revoked = false
  await refresh()
  await page.locator("[data-package-output]:visible").first().waitFor()
  await enter()
  const oldSpaces = new Promise(resolve => { holdSpaces = resolve })
  await refresh()
  const releaseSpaces = await oldSpaces
  membership = false
  revoked = true
  await refresh()
  await submit.waitFor({ state: "detached" })
  await releaseSpaces()
  await page.waitForLoadState("networkidle")
  await page.locator("[data-package-result-hidden]").first().waitFor()
  assert.equal(await page.getByText("/Invoices", { exact: true }).count(), 0)
  assert.equal(await select.inputValue(), "")
  assert.equal(await select.locator('option[value="' + workspace + '"]').count(), 0)
  membership = true
  revoked = false
  await refresh()
  await select.locator('option[value="' + workspace + '"]').waitFor({ state: "attached" })
  assert.equal(await select.inputValue(), "")
  await enter()
  directoryAccess = false
  await refresh()
  await submit.waitFor({ state: "detached" })
  assert.equal(await select.inputValue(), "")
  directoryAccess = true
  drop = false
  stale = true
  await enter()
  await submit.click()
  await page.waitForFunction(() => document.querySelector("[data-package-workspace]")?.value === "")
  assert.equal(await page.locator("[data-package-output]").count(), 0)
  assert.equal(receipts.length, 4)
  inject = true
  installed.binding = "undeclared-action"
  await refresh()
  await page.getByText("Could not load in this tab", { exact: false }).waitFor()
  assert.equal(await submit.count(), 0)
  assert.deepEqual(fixture.errors, [])
  assert.deepEqual(fixture.unexpected, [])
  await page.close()
}
