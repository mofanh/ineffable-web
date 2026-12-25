import assert from "node:assert/strict"

const evidence = "Validated <mark>report</mark>\n" + "a".repeat(320)
const steps = [
  { title: "Collect receipts", status: "completed", evidence },
  { title: "Review totals", status: "in_progress", evidence: null },
  { title: "Deliver results", status: "pending" },
]
export const goalWithPlan = {
  id: "report", revision: 7, conversation_id: "first", objective: "Verify the report",
  state: "active", armed: true, rounds_started: 3, round_limit: 8, active_run_id: "round-3",
  continuation: { next_action: "Check the remaining receipts" }, reason_code: null, reason: null,
  updated_at: "2026-12-02T11:01:00Z", plan: { version: 1, steps },
}

export async function checkGoalPlan(page, setGoal, updates) {
  const card = page.locator("[data-conversation-goal]")
  const toggle = name => card.getByRole("button", { name, exact: true })
  const list = card.getByRole("list")
  const language = code => page.evaluate(async locale => {
    await (await import("/src/lib/i18n/i18n.ts")).i18n.changeLanguage(locale)
  }, code)
  const composer = page.getByRole("textbox", { name: "Conversation message" })
  await composer.fill("Keep my draft")
  await toggle("Plan 1/3").waitFor()
  assert.equal(await toggle("Plan 1/3").getAttribute("aria-expanded"), "false")
  assert.equal(await list.count(), 0)
  await toggle("Plan 1/3").press("Enter")
  await card.getByText("Check the remaining receipts", { exact: true }).waitFor()
  assert.equal(await list.getByRole("listitem").count(), 3)
  for (const label of ["Completed", "In progress", "Pending", "Evidence"]) {
    await list.getByText(label, { exact: true }).waitFor()
  }
  assert.ok((await list.textContent()).includes(evidence))
  assert.equal(await list.locator("mark, a, button, input").count(), 0, "plain text and no step controls")
  assert.ok(await list.evaluate(el => el.scrollHeight > el.clientHeight && el.scrollWidth <= el.clientWidth))
  assert.ok(await card.evaluate(el => el.scrollWidth <= el.clientWidth), "no horizontal overflow in the mobile dock")

  const current = {
    ...goalWithPlan, updated_at: "2026-12-02T11:02:00Z",
    plan: { version: 2, steps: [steps[0], { ...steps[1], status: "completed", evidence: "Totals match" },
      { ...steps[2], status: "in_progress" }] },
  }
  setGoal(current)
  await toggle("Plan 2/3").waitFor()
  assert.equal(await toggle("Plan 2/3").getAttribute("aria-expanded"), "true")
  await list.getByText("Totals match").waitFor()
  // A second poll starts only after the prior response has been consumed.
  const poll = () => page.waitForResponse(response => response.url().endsWith("/first/goal") && response.request().method() === "GET")
  setGoal({ ...goalWithPlan, updated_at: current.updated_at })
  await poll()
  await poll()
  assert.equal(await toggle("Plan 2/3").count(), 1, "an older plan cannot overwrite same-revision progress")
  assert.equal(await composer.inputValue(), "Keep my draft")
  await page.setViewportSize({ width: 1200, height: 840 })
  await language("zh-CN")
  await toggle("计划 2/3").waitFor()
  await list.getByText("进行中", { exact: true }).waitFor()
  assert.equal(await list.getByText("验收依据", { exact: true }).count(), 2)
  await language("en-US")
  await page.setViewportSize({ width: 320, height: 640 })

  const finished = {
    ...current, revision: 8, state: "completed", armed: false, active_run_id: null, continuation: null,
    plan: { version: 3, steps: [...current.plan.steps.slice(0, 2),
      { ...steps[2], status: "completed", evidence: "Delivered report" }] },
  }
  setGoal(finished)
  await toggle("Plan 3/3").waitFor()
  await card.getByText(goalWithPlan.objective, { exact: true }).waitFor()
  assert.ok(await card.evaluate(el => el.scrollWidth <= el.clientWidth), "completed goal fits at 320px")
  await list.getByText("Delivered report").waitFor()
  assert.equal(await card.getByRole("status").innerText(), "Completed")
  assert.equal(await card.getByRole("button", { name: /Resume|Pause|Edit/ }).count(), 0)
  await page.getByRole("button", { name: "Select other", exact: true }).click()
  await card.waitFor({ state: "detached" })
  await page.getByRole("button", { name: "Select first", exact: true }).click()
  await toggle("Plan 3/3").waitFor()
  assert.equal(await list.count(), 0, "return to a compact completed goal")
  assert.deepEqual(updates, [], "reading the plan never changes the goal")
  await composer.fill("/goal Prepare a new report")
  await composer.press("Enter")
  await card.getByText("Prepare a new report", { exact: true }).waitFor()
  assert.equal(updates.length, 1)
  assert.deepEqual(updates[0].expected, { id: finished.id, revision: finished.revision })
  assert.equal(await card.getByRole("button", { name: /^Plan / }).count(), 0, "legacy reply has no plan")

  const replacement = await (await poll()).json()
  assert.notEqual(replacement.id, finished.id)
  assert.equal(replacement.revision, finished.revision + 1)
  setGoal(current)
  assert.deepEqual(await (await poll()).json(), current, "a late poll returns the preceding goal")
  await poll()
  assert.equal(await card.getByText(replacement.objective, { exact: true }).count(), 1,
    "a previous goal cannot replace the newer conversation revision")
  assert.equal(await card.getByRole("button", { name: /^Plan / }).count(), 0)
}
