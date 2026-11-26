import assert from "node:assert/strict"

export async function verifyAutomationEdits(page, base, initialRule, run, editFromBothSurfaces) {
  let rule = initialRule
  let readStatus = 200
  let writeStatus = 200
  let pending
  const writes = []
  const list = base + "/gateway/v1/automations"
  const url = list + "/" + rule.id
  const ok = json => ({ json })
  const failure = status => ({ status, json: { error: "Fixture HTTP " + status } })
  await page.route(list, route => route.fulfill(readStatus === 200 ? ok({ automations: [rule], runs: [run] }) : failure(readStatus)))
  await page.route(url, async route => {
    if (route.request().method() === "GET") return route.fulfill(readStatus === 200 ? ok({ automation: rule }) : failure(readStatus))
    const { expected_revision, ...patch } = route.request().postDataJSON()
    writes.push(patch)
    if (pending) await pending
    if (writeStatus !== 200) return route.fulfill(failure(writeStatus))
    if (expected_revision !== rule.revision) return route.fulfill(failure(409))
    rule = { ...rule, ...patch, revision: rule.revision + 1 }
    return route.fulfill(ok({ automation: rule }))
  })
  const { editor, display, editButton, chat } = await editFromBothSurfaces(page, base, initialRule)
  const name = editor.getByRole("textbox", { name: "Name", exact: true })
  const save = editor.getByRole("button", { name: "Save automation" })
  const open = () => display.getByRole("button", editButton).click()
  const listPage = () => page.getByRole("button", { name: "Automation", exact: true }).click()
  const conversation = () => page.locator('[data-slot="conversation-navigation"]').getByText("Schedule conversation", { exact: true }).first().click()
  const patchReceived = () => page.waitForResponse(r => r.url() === url && r.request().method() === "PATCH")
  const saveForm = async () => {
    const [ack] = await Promise.all([patchReceived(), save.click()])
    assert.equal(ack.status(), 200)
    await display.waitFor()
  }
  for (const [kind, spec] of [
    ["interval", { interval_seconds: 90, interval_minutes: 99 }],
    ["once", { run_at: "2032-08-01T03:20:00.730123Z" }],
    ["calendar", { frequency: "daily", time: "09:00" }],
  ]) {
    rule = { ...rule, trigger_kind: kind, trigger_spec: spec, revision: rule.revision + 1 }
    await page.reload()
    await open()
    await name.fill("Renamed " + kind)
    await saveForm()
    assert.deepEqual(writes.at(-1), { name: "Renamed " + kind }, "Renaming preserves the exact schedule")
    assert.deepEqual(rule.trigger_spec, spec)
    if (kind === "interval") {
      await display.getByText("Every 90 seconds", { exact: true }).waitFor()
      await open()
      await editor.getByRole("spinbutton", { name: "Custom seconds" }).fill("95")
      await saveForm()
      assert.deepEqual(rule.trigger_spec, { interval_seconds: 95 })
      await display.getByText("Every 95 seconds", { exact: true }).waitFor()
    }
  }
  await open()
  assert.equal(await editor.getByPlaceholder("Asia/Shanghai").inputValue(), "UTC")
  const time = editor.getByPlaceholder("09:00:00")
  const before = writes.length
  for (const value of ["abc", "09:80", "25:00"]) {
    await time.fill(value)
    await save.click()
    await editor.getByText(/Enter a valid 24-hour time/).waitFor()
    assert.equal(await time.inputValue(), value)
  }
  assert.equal(writes.length, before)
  await time.fill("11:15")
  await saveForm()
  assert.deepEqual(rule.trigger_spec, { frequency: "daily", time: "11:15:00", timezone: "UTC" })

  await open()
  await name.fill("Draft across views")
  await listPage()
  await conversation()
  assert.equal(await name.inputValue(), "Draft across views")
  const dock = page.locator('[data-slot="resource-dock"]')
  const ruleTab = dock.locator("[data-dockkit-tab]").filter({ hasText: "Renamed calendar" })
  const closeRule = () => ruleTab.locator("[data-dockkit-tab-close]").click()
  const dialog = page.getByRole("dialog", { name: "Unsaved changes" })
  await closeRule()
  await dialog.getByRole("button", { name: "Cancel" }).click()
  assert.equal(await name.inputValue(), "Draft across views")
  await name.fill("")
  await closeRule()
  await dialog.getByRole("button", { name: "Save", exact: true }).click()
  await editor.getByText("Please check the submitted information.", { exact: true }).waitFor()
  assert.equal(writes.length, before + 1)

  await name.fill("Draft across views")
  let release
  pending = new Promise(resolve => { release = resolve })
  const started = page.waitForRequest(req => req.url() === url && req.method() === "PATCH")
  await save.click()
  await started
  await closeRule()
  assert.equal(await dialog.isVisible(), false)
  await listPage()
  rule = { ...rule, name: "Concurrent owner edit", revision: rule.revision + 1 }
  const conflict = patchReceived()
  release()
  pending = undefined
  assert.equal((await conflict).status(), 409)
  await page.locator('[data-slot="automation-item"]').getByText(rule.name, { exact: true }).waitFor()
  await conversation()
  assert.equal(await name.inputValue(), "Draft across views")
  await editor.getByText(/This rule has changed/).waitFor()
  await editor.getByRole("button", { name: "Cancel", exact: true }).click()
  await display.getByRole("heading", { name: rule.name }).waitFor()

  await open()
  await name.fill("Acknowledged revision")
  readStatus = 503
  await saveForm()
  await display.getByRole("heading", { name: "Acknowledged revision" }).waitFor()
  await listPage()
  await page.locator('[data-slot="automation-item"]').getByText("Acknowledged revision", { exact: true }).waitFor()
  await conversation()
  await display.getByRole("heading", { name: "Acknowledged revision" }).waitFor()
  await open()
  await name.fill("Lost access")
  writeStatus = 404
  readStatus = 404
  const removed = patchReceived()
  await save.click()
  assert.equal((await removed).status(), 404)
  await editor.waitFor({ state: "hidden" })
  assert.equal(await display.isVisible(), false)
  await dock.getByRole("button", { name: "Retry", exact: true }).waitFor()
  assert.equal(page.url(), chat)
  console.log("PASS automation schedule precision, invalid time, retained drafts, delayed conflict, save receipt and lost access")
}
