import assert from "node:assert/strict"

export async function verifyAutomationEdits(page, base, initialRule, run, editFromBothSurfaces) {
  let rule = initialRule
  let readStatus = 200
  let writeStatus = 200
  let pending
  let heldReceipt, heldDetail
  let archived = false
  const writes = []
  const list = base + "/gateway/v1/automations"
  const overview = list + "?recent_run_limit=1"
  const url = list + "/" + rule.id
  const ok = json => ({ json })
  const failure = status => ({ status, json: { error: "Fixture HTTP " + status } })
  await page.route(overview, route => route.fulfill(readStatus === 200 ? ok({ automations: archived ? [] : [rule], runs: archived ? [] : [run] }) : failure(readStatus)))
  await page.route(url + "/runs", route => route.fulfill(archived ? failure(404) : ok({ runs: [run] })))
  await page.route(url, async route => {
    if (route.request().method() === "GET") {
      const response = archived ? failure(404) : readStatus === 200 ? ok({ automation: rule }) : failure(readStatus)
      if (heldDetail) await heldDetail
      return route.fulfill(response)
    }
    if (route.request().method() === "DELETE") {
      archived = true
      return route.fulfill(ok({ automation: { ...rule, revision: rule.revision + 1, status: "archived" } }))
    }
    const { expected_revision, ...patch } = route.request().postDataJSON()
    writes.push(patch)
    if (pending) await pending
    if (writeStatus !== 200) return route.fulfill(failure(writeStatus))
    if (expected_revision !== rule.revision) return route.fulfill(failure(409))
    rule = { ...rule, ...patch, revision: rule.revision + 1 }
    const receipt = ok({ automation: rule })
    if (heldReceipt) await heldReceipt
    return route.fulfill(receipt)
  })
  const { editor, display, editButton, chat } = await editFromBothSurfaces(page, base, initialRule)
  const name = editor.getByRole("textbox", { name: "Name", exact: true })
  const save = editor.getByRole("button", { name: "Save automation" })
  const open = () => display.getByRole("button", editButton).click()
  const listPage = async () => {
    await page.getByRole("button", { name: "Automation", exact: true }).click()
    await page.getByRole("heading", { name: "Automation", exact: true }).waitFor()
    await page.locator('[data-slot="resource-dock"]').waitFor({ state: "detached" })
  }
  const conversation = async () => {
    await page.locator('[data-slot="conversation-navigation"]').getByText("Schedule conversation", { exact: true }).first().click()
    await page.waitForURL(chat)
  }
  const returnToRule = async () => {
    await conversation()
    await page.getByRole("button", { name: "Open schedule", exact: true }).click()
  }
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
  await name.fill("Timezone guard")
  await editor.getByPlaceholder("Asia/Shanghai").fill("")
  await closeRule()
  await dialog.getByRole("button", { name: "Save", exact: true }).click()
  await dialog.waitFor({ state: "hidden" })
  assert.equal(await editor.getByPlaceholder("Asia/Shanghai").inputValue(), "")
  assert.equal(writes.length, before + 1)
  await editor.getByPlaceholder("Asia/Shanghai").fill("UTC")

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
  readStatus = writeStatus = 200
  await page.reload()
  await open()
  await name.fill("Saved while away")
  const tabFor = title => dock.locator("[data-dockkit-tab]").filter({ hasText: title })
  await tabFor(rule.name).locator("[data-dockkit-tab-close]").click()
  heldReceipt = new Promise(resolve => { release = resolve })
  const closingRequest = page.waitForRequest(req => req.url() === url && req.method() === "PATCH")
  await dialog.getByRole("button", { name: "Save", exact: true }).click()
  await closingRequest
  await page.goBack()
  await page.locator('[data-slot="automation-item"]').first().waitFor()
  const closeAck = patchReceived()
  release()
  heldReceipt = undefined
  assert.equal((await closeAck).status(), 200)
  await conversation()
  await page.locator("[data-automation-instruction] summary").waitFor()
  assert.equal(await tabFor("Acknowledged revision").count(), 0)
  await page.getByRole("button", { name: "Open schedule", exact: true }).click()
  await display.getByRole("heading", { name: "Saved while away" }).waitFor()
  await open()
  await name.fill("Fresh edit after returning")
  await saveForm()

  await open()
  await name.fill("Earlier accepted edit")
  heldReceipt = new Promise(resolve => { release = resolve })
  const firstWrite = page.waitForRequest(req => req.url() === url && req.method() === "PATCH")
  await save.click()
  await firstWrite
  await listPage()
  rule = { ...rule, revision: rule.revision + 1, name: "Newer server revision" }
  let releaseRead
  heldDetail = new Promise(resolve => { releaseRead = resolve })
  const newerRead = page.waitForRequest(req => req.url() === url && req.method() === "GET")
  await returnToRule()
  await newerRead
  const earlierAck = patchReceived()
  release()
  heldReceipt = undefined
  assert.equal((await earlierAck).status(), 200)
  releaseRead()
  heldDetail = undefined
  await display.getByRole("heading", { name: "Newer server revision" }).waitFor()

  // Another browser revokes access. A failed retry cannot restore the rule
  // from a PATCH that the server processed before the denial.
  await open()
  await name.fill("Accepted before access changed")
  heldReceipt = new Promise(resolve => { release = resolve })
  const preDenial = page.waitForRequest(req => req.url() === url && req.method() === "PATCH")
  await save.click()
  await preDenial
  await listPage()
  readStatus = 404
  await returnToRule()
  const retry = dock.getByRole("button", { name: "Retry", exact: true })
  await retry.waitFor()
  readStatus = 503
  heldDetail = new Promise(resolve => { releaseRead = resolve })
  const retryRead = page.waitForRequest(req => req.url() === url && req.method() === "GET")
  await retry.click()
  await retryRead
  const preDenialAck = patchReceived()
  release()
  heldReceipt = undefined
  assert.equal((await preDenialAck).status(), 200)
  const unavailable = page.waitForResponse(r => r.url() === url && r.status() === 503)
  releaseRead()
  heldDetail = undefined
  await unavailable
  await retry.waitFor()
  assert.equal(await display.isVisible(), false)
  const failedList = page.waitForResponse(r => r.url() === overview && r.status() === 503)
  await listPage()
  await failedList
  assert.equal(await page.locator('[data-slot="automation-item"]').count(), 0)
  readStatus = 200
  await returnToRule()
  await display.getByRole("heading", { name: rule.name }).waitFor()

  // The server processes PATCH first. A newer DELETE completes in another view
  // before the browser receives the older successful reply.
  await open()
  await name.fill("Superseded receipt")
  heldReceipt = new Promise(resolve => { release = resolve })
  const editingRequest = page.waitForRequest(req => req.url() === url && req.method() === "PATCH")
  await save.click()
  await editingRequest
  await listPage()
  const item = page.locator('[data-slot="automation-item"]').first()
  const openArchive = async () => {
    await item.getByRole("button", { name: "Task actions", exact: true }).press("Enter")
    await page.getByRole("menuitem", { name: "Archive", exact: true }).press("Enter")
  }
  const confirmation = page.getByRole("alertdialog").or(page.getByRole("dialog")).filter({ hasText: /Archive/ })
  await openArchive()
  await confirmation.getByRole("button", { name: "Cancel", exact: true }).press("Enter")
  await item.locator('button[aria-controls]:focus').waitFor()
  await openArchive()
  await confirmation.getByRole("button", { name: "Archive", exact: true }).press("Enter")
  await item.waitFor({ state: "hidden" })
  await page.getByRole("button", { name: "Create automation", exact: true }).and(page.locator(":focus")).waitFor()
  heldDetail = new Promise(resolve => { releaseRead = resolve })
  const recheck = page.waitForRequest(req => req.url() === url && req.method() === "GET")
  await returnToRule()
  await recheck
  const deferredAck = patchReceived()
  release()
  heldReceipt = undefined
  assert.equal((await deferredAck).status(), 200)
  const rejectedRead = page.waitForResponse(r => r.url() === url && r.request().method() === "GET" && r.status() === 404)
  releaseRead()
  heldDetail = undefined
  await rejectedRead
  await dock.getByRole("button", { name: "Retry", exact: true }).waitFor()
  assert.equal(await display.isVisible(), false)
  readStatus = 503
  const listUnavailable = page.waitForResponse(r => r.url() === overview && r.status() === 503)
  await listPage()
  await listUnavailable
  assert.equal(await page.locator('[data-slot="automation-item"]').count(), 0)
  console.log("PASS automation precision, retained drafts, save while leaving, newer reads, conflicts, archive and access loss during a save")
}
