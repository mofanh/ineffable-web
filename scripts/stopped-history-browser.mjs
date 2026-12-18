import assert from "node:assert/strict"

// Exercise the product's history loader, both windows and trajectory navigation.
// A cancelled run predates the current completed run and has no final text.
export async function checkStoppedHistory(page, { origin, conversation, run, date }) {
  const stopped = "a0000000-0000-4000-8000-000000000201"
  const record = "a0000000-0000-4000-8000-000000000202"
  const common = { conversation_id: conversation, created_at: date, updated_at: date }
  const input = (seq, content) => ({
    ...common, id: `input-${seq}`, role: "user", message_type: "input", content, metadata_json: {},
    message_seq: seq, canonical_seq: seq, timeline_seq: seq, timeline_unit_id: `message:input-${seq}`,
  })
  const steps = Array.from({length: 60}, (_, index) => {
    const turn = index + 1
    const call = { id: `read-${turn}`, name: "workspace.read", input: { path: `notes/file-${turn}.md` } }
    const row = { ...common, run_id: stopped, run_status: "cancelled", timeline_seq: 2, timeline_unit_id: `run:${stopped}:anchor:2` }
    const meta = { response_to_message_seq: 1, response_to_message_id: "input-1",
      transcript_segment: { id: `${stopped}:1:${turn}`, turn, execution_epoch: 1 } }
    return [
      { ...row, id: call.id, role: "assistant", message_type: "tool_call", content: "", canonical_seq: 2*turn,
        message_seq: 2*turn, metadata_json: { ...meta, tool_calls: [call] } },
      { ...row, id: `result-${turn}`, role: "tool", message_type: "tool_result", canonical_seq: 2*turn+1,
        message_seq: 2*turn+1, content: turn === 51 ? "Missing workspace ID" : "Read complete",
        metadata_json: { ...meta, tool_call_id: call.id, tool_name: call.name, settlement_status: turn === 51 ? "failed" : "succeeded" } },
    ]
  })
  const tail = [input(122, "Next request"), {
    ...common, id: "last", role: "assistant", message_type: "output", run_id: run, run_status: "completed",
    timeline_seq: 123, timeline_unit_id: `run:${run}:anchor:123`, canonical_seq: 123, message_seq: 123,
    content: "Newer answer", metadata_json: { response_to_message_seq: 122, response_to_message_id: "input-122",
      assistant_phase: "final_answer", transcript_segment: { id: `${run}:1:1`, turn: 1, execution_epoch: 1 } },
  }]
  let singlePage = false
  let holdNext = true
  let release
  let requestStart
  const held = new Promise(resolve => { release = resolve })
  const requested = new Promise(resolve => { requestStart = resolve })
  const boundaries = []
  await page.route(url => url.pathname.endsWith("/conversations/messages"), async route => {
    const before = new URL(route.request().url()).searchParams.get("before")
    const end = singlePage ? 28 : before ? Number(before) : steps.length
    const start = end <= 50 ? 0 : end - 5
    boundaries.push(end)
    if (holdNext && end === 50) {
      holdNext = false
      requestStart()
      await held
      return route.abort()
    }
    return route.fulfill({ json: {
      messages: [...(start === 0 ? [input(1, "Long task")] : []), ...steps.slice(start,end).flat(), ...(before ? [] : tail)],
      context_records: before ? [] : [{ id: record, kind: "compaction", seq: 650, conversation_id: conversation,
        run_id: stopped, execution_epoch: 1, anchor_message_seq: 1, summary_available: false,
        data: { turn: singlePage ? 2 : 58, tokens_before: 7000, tokens_after: 3000 } }],
      next_seq: 700, page: { has_older: start > 0, before: start ? String(start) : null },
    } })
  })
  const fold = page.locator('button[data-chat-turn-state="cancelled"]')
  const tools = page.locator("[data-tool-call-id]")
  const older = page.getByRole("button", { name: "Earlier messages", exact: true })
  const marker = page.locator(`[data-context-record="${record}"]`)
  await page.goto(origin + "/chat/" + conversation)
  for (let pass = 0; pass < 2; pass++) {
    if (pass) await page.reload()
    await page.getByText("Newer answer", { exact: true }).waitFor()
    await fold.waitFor()
    assert.equal(await fold.innerText(), "Stopped")
    assert.equal(await fold.getAttribute("aria-expanded"), "false")
    assert.equal(await tools.count(), 0)
    assert.equal(await marker.count(), 0)
    const first = boundaries.length
    await older.click()
    if (!pass) {
      await page.getByRole("button", {name: "Stop loading"}).waitFor()
      await requested
      await page.getByRole("button", { name: "Stop loading" }).click()
      release()
      await older.waitFor()
      assert.deepEqual(boundaries.slice(first), [55, 50])
    } else {
      await older.waitFor({ state: "detached" })
      await page.getByText("Long task", { exact: true }).waitFor()
      assert.deepEqual(boundaries.slice(first), [55, 50], "one click reaches the preceding input across folded pages")
    }
    await fold.filter({hasText:"Some actions failed"}).waitFor()
    assert.equal(await fold.getAttribute("aria-expanded"), "false")
    assert.equal(await tools.count(), 0)
    await fold.click()
    if (pass) {
      // The error belongs to step 51, beyond the first virtual window.
      await fold.hover()
      for (let i = 0; i < 12 && !await tools.filter({hasText:"Missing workspace ID"}).count(); i++) {
        await page.mouse.wheel(0, 300)
        await page.waitForTimeout(80)
      }
    }
    await tools.filter({hasText:"Missing workspace ID"}).waitFor()
    if (!pass) {
      assert.equal(await tools.count(), 10, "stop keeps the pages already accepted")
      assert.equal(await marker.count(), 1)
      await older.click()
      await older.waitFor({state:"detached"})
      assert.deepEqual(boundaries.slice(first), [55, 50, 50], "resume uses the last accepted cursor")
    }
    await page.getByText("Long task", {exact:true}).waitFor()
    assert.equal(await fold.getAttribute("aria-expanded"), "true")
    assert.ok(await tools.count() < 60, "expanded details are windowed")
    await fold.click()
    assert.equal(await tools.count(), 0)
  }
  const trajectory = page.locator('[data-slot="conversation-trajectory"]')
  for (const initial of [false, true]) {
    if (initial) {
      // No earlier scroll or page fetch has released tail following. The
      // folded page fits the viewport, but the revealed steps overflow it.
      singlePage = true
      await page.reload()
      await fold.waitFor()
      assert.equal(await fold.getAttribute("aria-expanded"), "false")
      assert.ok(await page.locator("[data-chat-scroll-region]").evaluate(n=>n.scrollHeight===n.clientHeight))
    }
    await page.getByRole("tab", { name:"Trajectory", exact:true }).click()
    if (!initial) {
      await trajectory.locator('tr[data-kind="tool"]').first().hover()
      await page.mouse.wheel(0, 5000)
    }
    await trajectory.getByText("Context compacted", { exact:true }).click()
    await trajectory.getByRole("button", { name:"Chat", exact:true }).click()
    await marker.waitFor()
    assert.equal(await fold.getAttribute("aria-expanded"), "true")
    // Allow layout, resize observations and the bounded anchor correction to settle.
    await page.evaluate(async () => {
      for (let frame = 0; frame < 20; frame++) await new Promise(requestAnimationFrame)
    })
    assert.ok(await marker.evaluate(node => {
      const view = node.closest("[data-chat-scroll-region]").getBoundingClientRect()
      const bounds = node.getBoundingClientRect()
      return bounds.height > 0 && bounds.top >= view.top - 1 && bounds.bottom <= view.bottom + 1
    }), "the target stays in view after expansion")
  }
  console.log("stopped history reload, paging, failure disclosure and compaction navigation passed")
}
