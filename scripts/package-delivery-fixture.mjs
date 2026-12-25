import assert from "node:assert/strict"
import { installShellFixture, workspace } from "./shell-performance-fixture.mjs"

export async function verifyPersonalDelivery(browser, base) {
  const page = await browser.newPage({ viewport: { width: 320, height: 700 }, reducedMotion: "reduce" })
  page.setDefaultTimeout(10000)
  const fixture = await installShellFixture(page, false, { role: "admin", leftOpen: false })
  const source = { workspace_id: workspace, object_id: "21000000-0000-4000-8000-000000000001", version_id: "31000000-0000-4000-8000-000000000001" }
  const confirmation = { kind: "personal_plugin_install", id: "test.delivery", source_id: "draft.delivery", name: "My report",
    description: "test".repeat(48), version: "2.0.0", permissions: ["compute", "agent.tools"], digest: "f".repeat(64),
    author_tests: { passed: 2, total: 5 }, publisher: "personal.user", dependencies: [], previous_version: null, previous_permissions: [], source, source_digest: "b".repeat(64), revision: null }
  const operation = { call_id: "call", provider_id: "gateway-plugin-delivery", operation: "plugin.submit_draft", confirmation,
    operation_arguments: { confirmation: { ...confirmation, name: "Forged arguments" } } }
  const need = { kind: "approval", need_id: "personal-need", action: "delegate", payload: { operations: [operation] } }
  const run = { id: "personal-run", version: 1, execution_epoch: 1, lifecycle_seq: 1, status: "awaiting_human",
    is_live: false, is_streaming: false, accepts_guided_input: false, pending_need: need }
  const conversation = { id: "delivery", title: "Delivery", current_run_id: run.id, current_run: run }
  const forged = structuredClone(need)
  forged.payload.operations[0].confirmation.name = "Forged history"
  const history = [{ id: "first", role: "assistant", message_type: "text", content: JSON.stringify(forged), metadata_json: {},
    conversation_id: conversation.id, run_id: run.id, timeline_seq: 1, timeline_unit_id: "run:personal-run:anchor:1",
    canonical_seq: 1, message_seq: 1, created_at: "2026-10-28T00:00:00Z" }]
  const object = { id: source.object_id, workspace_id: workspace, kind: "file", name: "report.json", path: "report.json",
    mime_type: "application/json", current_version_id: "32000000-0000-4000-8000-000000000001" }
  const version = { id: source.version_id, object_id: object.id, version_no: 1, size_bytes: 24, mime_type: object.mime_type }
  let live = true
  const decisions = [], reads = []
  await page.route("**/gateway/**", async route => {
    const request = route.request(), url = new URL(request.url()), path = url.pathname
    const snapshot = live ? { ...conversation, current_run: { ...run, pending_need: null, status: "streaming", is_live: true, is_streaming: true } } : conversation
    if (path.endsWith("/conversations/list")) return route.fulfill({ json: { conversations: [snapshot] } })
    if (path.endsWith("/conversations/get")) return route.fulfill({ json: snapshot })
    if (path.endsWith("/subscribe")) {
      const event = { run_id: run.id, seq: 2, ts_ms: 1, stream: "run", scope: "run", event: "run.awaiting_human", content: null,
        metadata: { conversation_id: conversation.id, execution_epoch: 1, run_version: 2, pending_need: need } }
      return route.fulfill({ contentType: "text/event-stream", body: `data: ${JSON.stringify({ type: "event", event })}\n\n` })
    }
    if (path.endsWith("/messages")) return route.fulfill({ json: { messages: history, next_seq: 1, page: { has_older: false, before: null } } })
    if (path.endsWith("/workspace-objects/" + object.id) || path.endsWith("/workspace-object-versions/" + version.id + "/content")) {
      reads.push({ url, auth: request.headers().authorization })
      return route.fulfill({ json: { object, version, content: '{"pinned":true}' } })
    }
    if (path.endsWith("/runs/resume")) {
      decisions.push(request.postDataJSON())
      return route.fulfill({ json: { run_id: run.id, need_id: need.need_id, conversation_id: conversation.id, status: "completed" } })
    }
    return route.fallback()
  })
  const approval = page.locator('[data-chat-entry-role="approval"]')
  const details = approval.locator('[data-plugin-install="test.delivery"]')
  await page.goto(base + "/chat/delivery")
  await details.waitFor()
  const liveText = await details.innerText()
  assert.equal(await approval.getByRole("button", { name: "Approve", exact: true }).count(), 0)
  live = false
  await page.reload()
  await details.waitFor()
  assert.equal(await details.count(), 1)
  const text = await details.innerText()
  assert.equal(text, liveText, "SSE and restored approvals agree")
  for (const expected of ["My report", "fixture@example.test", "personal.user", "2 / 5", "No dependencies", "agent.tools", "functional tests", source.version_id]) assert.ok(text.includes(expected), text)
  assert.doesNotMatch(text, /Forged/)
  assert.deepEqual(decisions, [])
  assert.deepEqual(reads, [])
  await details.locator("summary").click()
  assert.ok(await approval.evaluate(el => el.scrollWidth <= el.clientWidth + 1))
  await approval.getByRole("button", { name: "Confirm install and enable" }).waitFor()
  await approval.getByRole("button", { name: "Reject" }).click()
  await page.waitForFunction(() => !document.querySelector("[data-plugin-install]"))
  assert.deepEqual(decisions[0].resolution, { kind: "approval", need_id: need.need_id, approved: false })
  await page.setViewportSize({ width: 1280, height: 900 })
  Object.assign(confirmation, { previous_version: "1.0.0", previous_permissions: ["files.metadata"], revision: "first" })
  await page.reload()
  await details.waitFor()
  assert.match(await details.innerText(), /1\.0\.0 → 2\.0\.0/)
  await details.getByRole("button", { name: /View pinned source/ }).click()
  await page.getByText(/pinned.*true/).last().waitFor()
  assert.equal(reads[0].url.searchParams.get("version_id"), version.id)
  assert.ok(reads.some(read => read.url.pathname.endsWith(version.id + "/content")))
  assert.ok(reads.every(read => read.auth === "Bearer fixture-token"))
  await page.addInitScript(() => localStorage.setItem("ineffable.ui.language", "zh-CN"))
  await page.reload()
  await approval.getByRole("button", { name: "确认升级并启用" }).click()
  await page.waitForFunction(() => !document.querySelector("[data-plugin-install]"))
  assert.equal(decisions.length, 2)
  assert.equal(decisions[1].run_id, run.id)
  assert.deepEqual(decisions[1].resolution, { kind: "approval", need_id: need.need_id, approved: true })
  assert.doesNotMatch(await page.locator("body").innerText(), /安装成功|升级成功/)
  for (const operations of [[operation, { ...operation, call_id: "other" }], [{ ...operation, confirmation: undefined }],
    [{ ...operation, confirmation: { ...confirmation, author_tests: { passed: 2, total: 1 } } }],
    [{ ...operation, confirmation: { ...confirmation, permissions: [1] } }]]) {
    need.payload.operations = operations
    await page.reload()
    await approval.getByRole("alert").waitFor()
    assert.equal(await details.count(), 0)
    assert.ok(await approval.getByRole("button").first().isDisabled())
  }
  for (const ordinary of [{ ...operation, provider_id: "other" }, { ...operation, operation: "other" }]) {
    need.payload.operations = [ordinary]
    await page.reload()
    await approval.waitFor()
    assert.equal(await details.count(), 0)
    assert.ok(await approval.getByRole("button").first().isEnabled())
  }
  const release = (version, permissions, digest) => ({ approved: true, digest: digest.repeat(64), manifest: {
    api_version: 1, id: confirmation.id, name: confirmation.name, description: "Report", publisher: "personal.user",
    version, permissions, dependencies: [], actions: ["compute"], slots: [],
  } })
  const previous = release("1.0.0", ["files.metadata"], "a")
  const current = release("2.0.0", ["compute"], "b")
  const next = release("3.0.0", ["agent.tools"], "c")
  const installed = { ...current, previous_digest: previous.digest, config: {}, enabled: false, active: false, revision: "rev" }
  await page.route("**/gateway/v1/plugins/packages**", route => route.fulfill({ json:
    route.request().url().includes("/receipts") ? { receipts: [] } : { admin: true, installed: [installed], available: [previous, current, next] },
  }))
  await page.route("**/gateway/v1/plugins/delegation*", route => route.fulfill({ json: { targets: [], plugins: [] } }))
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(base + "/plugins")
  const row = page.locator('[data-package-id="test.delivery"]')
  await row.getByText(/个人插件/).waitFor()
  await row.locator("[data-plugin-link]").click()
  await page.locator("[data-package-remove]").waitFor()
  assert.equal(await page.locator("[data-package-revoke]").count(), 0)
  const retire = page.locator("[data-package-retire]")
  assert.equal(await retire.count(), 1, "Neither installed nor rollback version can be retired")
  assert.equal(await retire.getAttribute("data-package-retire"), "3.0.0")
  await retire.click()
  await page.getByText(/释放一个版本名额/).waitFor()
  await page.keyboard.press("Escape")
  await page.getByText(/释放一个版本名额/).waitFor({ state: "hidden" })
  for (const [selector, target] of [['[data-package-rollback]', previous], ['button[data-package-version="3.0.0"]', next]]) {
    await page.locator(selector).click()
    const dialog = page.getByRole("dialog")
    await dialog.locator("[data-package-preview]").waitFor()
    const text = await dialog.innerText()
    for (const expected of ["2.0.0 → " + target.manifest.version, "compute", target.manifest.permissions[0]]) assert.ok(text.includes(expected), text)
    await dialog.getByRole("button", { name: "取消", exact: true }).click()
    await dialog.waitFor({ state: "hidden" })
  }
  assert.deepEqual(fixture.errors, [])
  await page.close()
}
