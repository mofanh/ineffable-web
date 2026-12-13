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
  let revoked = false
  let membership = true
  let directoryAccess = true
  let checked = 0
  let resolveSlow
  let started
  const waiting = new Promise(resolve => { started = resolve })
  const delay = new Promise(resolve => { resolveSlow = resolve })
  const folder = (workspace_id, name) => ({ workspace_id, kind: "folder", id: randomUUID(), name, path: name })
  page.setDefaultTimeout(12000)
  await page.route("**/gateway/v1/workspaces/list", route => route.fulfill({ json: {
    workspaces: [...(membership ? [{ id: workspace, name: "One" }] : []), { id: team, name: "Two" }],
  } }))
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
      receipts: Array.from({ length: 10 }, (_, index) => revoked && index === 0
        ? { ...receipts[0], result: null, steps: [] } : ({
        operation_id: randomUUID(), action: "configure", revision: installed.revision,
        status: "succeeded", result: {}, created_at: new Date().toISOString(),
      })),
    } })
    if (path.startsWith("/receipts/")) {
      checked++
      const receipt = receipts.find(row => path === "/receipts/" + row.operation_id)
      assert.ok(receipt)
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
  revoked = true
  await page.locator("[data-package-history-refresh]").click()
  await output.waitFor({ state: "hidden" })
  await page.locator("[data-package-service-result] [data-package-result-hidden]").waitFor()
  assert.equal(await page.locator("[data-package-steps]").count(), 0)
  revoked = false
  drop = true
  await submit.click()
  const verify = page.getByRole("button", { name: "Check receipt" })
  await verify.waitFor()
  await page.reload()
  const reads = checked
  await verify.click()
  await page.locator("[data-package-output]:visible").first().waitFor()
  assert.equal(checked, reads + 1)
  assert.equal(receipts.length, 2)
  await enter()
  membership = false
  revoked = true
  await refresh()
  await submit.waitFor({ state: "detached" })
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
  assert.equal(receipts.length, 3)
  inject = true
  installed.binding = "undeclared-action"
  await refresh()
  await page.getByText("Could not load in this tab", { exact: false }).waitFor()
  assert.equal(await submit.count(), 0)
  assert.deepEqual(fixture.errors, [])
  assert.deepEqual(fixture.unexpected, [])
  await page.close()
}
