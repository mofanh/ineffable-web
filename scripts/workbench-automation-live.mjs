// Run only with an explicitly selected disposable model profile and two test accounts.
import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"

async function changeInterval(page, form, url, label, status) {
  await form.getByRole("combobox", { name: "Choose an interval" }).click()
  await page.getByRole("option", { name: label, exact: true }).click()
  const saved = page.waitForResponse(r => r.url() === url && r.request().method() === "PATCH")
  await form.getByRole("button", { name: "Save automation", exact: true }).click()
  const response = await saved
  assert.equal(response.status(), status)
  assert.ok(Number.isSafeInteger(response.request().postDataJSON().expected_revision))
  return response.json()
}

export async function editRuleFromCardAndList(page, base, rule) {
  const url = base + "/gateway/v1/automations/" + rule.id
  const name = rule.name
  const chat = base + "/chat/" + rule.conversation_id
  const dock = page.locator('[data-slot="resource-dock"]')
  const display = dock.locator('[data-automation-document="' + rule.id + '"]')
  const editor = dock.getByRole("region", { name: "Edit automation", exact: true })
  const editButton = { name: "Edit automation", exact: true }
  await page.goto(chat)
  const card = page.locator("[data-user-message-text]").filter({ has: page.locator("[data-automation-instruction] summary").filter({ hasText: name }) })
  await card.getByRole("button", { name: "Open schedule", exact: true }).click()
  await display.getByText("Every 60 minutes", { exact: true }).waitFor()
  await display.getByRole("button", editButton).click()
  const first = await changeInterval(page, editor, url, "Every 30 minutes", 200)
  assert.equal(first.automation.revision, rule.revision + 1)
  assert.equal(first.automation.trigger_spec.interval_minutes, 30)
  await display.getByText("Every 30 minutes", { exact: true }).waitFor()
  assert.equal(page.url(), chat)

  await page.getByRole("button", { name: "Automation", exact: true }).click()
  const item = page.locator('[data-slot="automation-item"]').filter({ hasText: name })
  await item.getByText("Every 30 minutes", { exact: true }).waitFor()
  await item.getByRole("button", { name: "Task actions", exact: true }).click()
  await page.getByRole("menuitem", { name: "Edit", exact: true }).click()
  const dialog = page.getByRole("dialog", { name: "Edit automation" })
  const second = await changeInterval(page, dialog, url, "Every 3 hours", 200)
  assert.equal(second.automation.revision, first.automation.revision + 1)
  await dialog.waitFor({ state: "hidden" })
  await item.getByText("Every 180 minutes", { exact: true }).waitFor()
  await item.getByRole("button", { name, exact: true }).click()
  await item.getByRole("button", { name: "Run records", exact: true }).click()
  await item.getByRole("button", { name: "View conversation", exact: true }).first().click()
  await page.waitForURL(chat)
  await display.getByText("Every 180 minutes", { exact: true }).waitFor()

  return { chat, display, editor, editButton, second }
}

export async function checkAutomationResource(owner, other, base, profile) {
  const { page, headers } = owner
  const endpoint = base + "/gateway/v1/automations"
  const name = "Workbench schedule " + randomUUID()
  const creation = await page.request.post(endpoint, { headers, data: {
    name, message: "Reply with the word ready.", trigger_kind: "interval", trigger_spec: { interval_minutes: 60 },
    runtime_config: { model_profile_id: profile, workspace_id: null, sandbox: null, capability_exposure: { mode: "smart" } },
  } })
  assert.equal(creation.status(), 201)
  const { automation: rule } = await creation.json()
  const url = endpoint + "/" + rule.id
  try {
    const started = await page.request.post(url + "/run", { headers })
    assert.ok(started.ok(), "Triggering the test automation returned " + started.status())
    const { chat, display, editor, editButton, second } = await editRuleFromCardAndList(page, base, rule)
    await display.getByRole("button", editButton).click()
    const changed = await page.request.patch(url, { headers, data: { trigger_spec: { interval_minutes: 15 }, expected_revision: second.automation.revision } })
    assert.ok(changed.ok())
    await changeInterval(page, editor, url, "Every 30 minutes", 409)
    await editor.getByText("This rule has changed. Cancel and reopen the editor before saving.", { exact: true }).waitFor()
    assert.equal(await editor.getByRole("button", { name: "Save automation", exact: true }).isDisabled(), true)
    await editor.getByRole("button", { name: "Cancel", exact: true }).click()
    await display.getByText("Every 15 minutes", { exact: true }).waitFor()
    assert.equal((await other.page.request.get(url, { headers: other.headers })).status(), 404)
    assert.equal((await other.page.request.patch(url, { headers: other.headers, data: { expected_revision: 0, trigger_spec: { interval_minutes: 5 } } })).status(), 404)
    assert.equal(page.url(), chat)
    console.log("Automation passed: real occurrence card, inline and global schedule edits, stale revision and other-account denial.")
  } finally {
    const deletion = await page.request.delete(url, { headers })
    assert.ok(deletion.ok(), "Archiving the disposable rule returned " + deletion.status())
  }
}
