import assert from "node:assert/strict"
import { existsSync } from "node:fs"
import { chromium } from "playwright-core"
import { createServer } from "vite"

const executablePath = [process.env.CHROME_PATH, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/chromium"].find(path => path && existsSync(path))
assert.ok(executablePath, "Chrome required")
const streams = new Set()
const server = await createServer({ root: process.cwd(), logLevel: "error", server: { host: "127.0.0.1", port: 0, watch: null, hmr: false }, plugins: [{
  name: "durable-admission-fixture",
  configureServer(server) { server.middlewares.use((req, res, next) => {
    if (!new URL(req.url, "http://localhost").pathname.endsWith("/subscribe")) return next()
    res.writeHead(200, { "Content-Type": "text/event-stream" }); res.write(": connected\n\n")
    streams.add(res); res.on("close", () => streams.delete(res))
  }) },
}] })
let browser, releaseQueue
try {
  await server.listen(); browser = await chromium.launch({ executablePath, headless: true })
  const page = await browser.newPage({ locale: "en-US", viewport: { width: 1100, height: 850 } }), errors = [], sends = []
  page.on("pageerror", error => errors.push(error.message))
  await page.addInitScript(() => {
    localStorage.setItem("ineffable.auth.access_token", "fixture-token")
    localStorage.setItem("ineffable.auth.session_id", "fixture-session")
    localStorage.setItem("ineffable.auth.access_expires_at", String(Date.now() / 1000 + 3600))
    localStorage.setItem("ineffable.chat.new_conversation_draft", "true")
  })
  let revision = 0, generation = 0, paused = false, queued = false, consuming = false, run = null, messages = [], listCalls = 0, stopCalls = 0, resumes = 0
  let holdQueue = false, staleQueueStarted, holdHistory = false
  const heldHistory = []
  const admission = () => ({ conversation_id: "first", revision, generation, queued_count: queued && !paused ? 1 : 0, held_count: queued && paused ? 1 : 0, consuming_count: consuming ? 1 : 0, queue_paused: paused })
  const conversation = () => ({ id: "first", title: "Admission fixture", current_run_id: run?.id ?? null, current_run: run, admission: admission() })
  const inputMessage = () => ({id:"input",timeline_unit_id:"message:input",timeline_seq:1,conversation_id:"first",role:"user",message_type:"input",message_seq:1,content:"WAITING_INPUT",created_at:"2026-10-28T00:00:00Z",metadata_json:{input_progress:{message_id:"input",conversation_id:"first",message_seq:1,kind:"pre_input",phase:queued?"queued":"received",queued_in_timeline:queued&&!paused,run_id:run?.id??null,run_state:run?.status??null}}})
  const queue = () => ({ hold_reason: paused ? "paused" : null, pending_inputs: queued ? [{ id: 1, message_id: "input", conversation_id: "first", content: "WAITING_INPUT", kind: "pre_input", status: "queued", run_id: null, queued_in_timeline: !paused }] : [], input_progress: [], admission: admission(), can_resume: queued && paused, blocked_by_run_status: null, blocked_by_run_id: null, blocked_by_error_code: null })
  await page.route("**/gateway/**", async route => {
    const path = new URL(route.request().url()).pathname
    if (path.endsWith("/subscribe")) return route.continue()
    let body = { items: [], profiles: [], environments: [], pending_inputs: [], events: [], next_seq: 0 }
    if (path.endsWith("auth/me")) body = { user: { id: "owner", status: "active", role: "user" }, workspaces: [] }
    else if (path.endsWith("conversations/list")) { listCalls++; body = { conversations: [conversation()] } }
    else if (path.endsWith("conversations/preferences")) body = { timezone: "Asia/Shanghai", version: 0, defaults_json: {} }
    else if (path.endsWith("conversations/get")) body = conversation()
    else if (path.endsWith("models/profiles")) body = { profiles: [{ id: "model", display_name: "Model", enabled: true }] }
    else if (path.endsWith("/messages")) {
      body = { messages: (queued && !paused || consuming) ? [inputMessage(),...messages] : messages, next_seq: run?.lifecycle_seq ?? 0, page: { has_older: false, before: null } }
      if (holdHistory) await new Promise(resolve => heldHistory.push(resolve))
    }
    else if (path.endsWith("/observations/access")) body = { allowed: false }
    else if (path.endsWith("/pending-inputs/resume")) {
      const request = new URL(route.request().url())
      assert.equal(Number(request.searchParams.get("generation")), generation)
      assert.equal(Number(request.searchParams.get("head_id")), 1)
      resumes++; paused = false; generation++; revision++; body = { ok: true, released: 1 } }
    else if (path.endsWith("/pending-inputs")) {
      body = structuredClone(queue())
      if (holdQueue) { holdQueue = false; staleQueueStarted?.(); await new Promise(resolve => { releaseQueue = resolve }) }
    } else if (path.endsWith("/stop")) { stopCalls++; paused = true; generation++; revision++; body = { ok: true, cancelled: true } }
    else if (path.endsWith("/send")) {
      const payload = route.request().postDataJSON(); sends.push(payload); queued = true; revision++
      body = { status: "queued", queued_in_timeline: true, pending_id: 1, message_id: "input", conversation_id: "first", input_request_id: payload.input_request_id, admission: admission() }
    }
    await route.fulfill({ json: body })
  })
  await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/scripts/image-send-fixture.html`)
  await page.getByRole("button", { name: "Select first", exact: true }).click()
  const composer = page.locator("textarea")
  await composer.fill("WAITING_INPUT")
  await page.evaluate(() => {
    window.__queueFlashes = 0
    window.__queueObserver = new MutationObserver(() => {
      if ([...document.querySelectorAll("button")].some(button => button.textContent.trim() === "Clear")) window.__queueFlashes++
    })
    window.__queueObserver.observe(document.body, {childList:true,subtree:true})
  })
  holdQueue = true
  const held = new Promise(resolve => { staleQueueStarted = resolve })
  await composer.press("Enter")
  await page.getByRole("button", { name: "Stop", exact: true }).waitFor()
  await page.waitForFunction(() => document.querySelector("textarea")?.getAttribute("aria-busy") === "false")
  assert.equal(sends.length, 1); assert.equal(streams.size, 0, "admission without a run never opens a run SSE")
  assert.equal(run, null)
  await page.locator('[data-chat-row-key="message:input"]').waitFor()
  assert.equal(await page.getByText("WAITING_INPUT",{exact:true}).count(),1,"received input appears once while claim is held")
  assert.equal(await page.getByRole("button",{name:"Clear",exact:true}).count(),0,"idle head must not flash the queue")
  assert.equal(await page.evaluate(() => {
    window.__queueObserver.disconnect()
    return window.__queueFlashes
  }),0,"idle first send must not briefly mount the visible queue")
  // Keep an old unpaused queue GET in flight while Stop commits a newer revision.
  await Promise.race([held, new Promise((_, reject) => setTimeout(() => reject(new Error("background queue GET was not observed")), 8000))])
  await page.getByRole("button", { name: "Stop", exact: true }).click()
  await page.getByRole("button", { name: "Continue", exact: true }).waitFor()
  assert.equal(await page.locator('[data-chat-row-key="message:input"]').count(),0,"paused input returns to queue")
  assert.equal(await page.getByText("WAITING_INPUT",{exact:true}).count(),1,"paused input stays visible in one location")
  assert.equal(await page.getByRole("button",{name:"Clear",exact:true}).count(),1,"paused input retains queue controls")
  assert.equal(stopCalls, 1); assert.equal(run, null, "Stop before claim must not create a run")
  releaseQueue(); await page.waitForTimeout(150)
  assert.equal(await page.getByRole("button", { name: "Continue", exact: true }).count(), 1)
  assert.equal(await page.getByRole("button", { name: "Stop", exact: true }).count(), 0)
  // History arrives while the older paused pending projection is still current.
  holdQueue = true
  const resumeQueueHeld = new Promise(resolve => { staleQueueStarted = resolve })
  const commands = page.getByRole("listbox", { name: "Conversation commands", exact: true })
  await page.locator("textarea").fill("/res")
  await commands.getByRole("option", { name: "Resume queued inputs", exact: true }).waitFor()
  const earlyHistory = page.waitForResponse(r => new URL(r.url()).pathname.endsWith("/messages"))
  await page.locator("textarea").press("Enter")
  await resumeQueueHeld; await earlyHistory
  assert.equal(await page.getByText("WAITING_INPUT",{exact:true}).count(),1,"old pending projection retains the queue until a bubble takes over")
  releaseQueue()
  await page.locator('[data-chat-row-key="message:input"]').waitFor()
  await page.getByRole("button", { name: "Stop", exact: true }).waitFor()
  assert.equal(await page.getByRole("button",{name:"Clear",exact:true}).count(),0)
  assert.equal(resumes, 1)
  // Reverse order: pending is current, but canonical history is held. The
  // input stays in the existing queue until the bounded fresh read completes.
  await page.getByRole("button", { name: "Stop", exact: true }).click()
  await page.getByRole("button", { name: "Continue", exact: true }).waitFor()
  holdHistory = true
  const updatedPending = page.waitForResponse(r => new URL(r.url()).pathname.endsWith("/pending-inputs"))
  await page.getByRole("button", { name: "Continue", exact: true }).click()
  await updatedPending
  const historyDeadline=Date.now()+5000
  while (!heldHistory.length && Date.now()<historyDeadline) await page.waitForTimeout(10)
  assert.ok(heldHistory.length)
  assert.equal(await page.getByText("WAITING_INPUT",{exact:true}).count(),1,"a missing canonical bubble must not hide the only queue row")
  assert.equal(await page.getByRole("button",{name:"Clear",exact:true}).count(),1)
  holdHistory = false; heldHistory.splice(0).forEach(resolve => resolve())
  await page.locator('[data-chat-row-key="message:input"]').waitFor()
  assert.equal(await page.getByText("WAITING_INPUT",{exact:true}).count(),1)
  assert.equal(await page.getByRole("button",{name:"Clear",exact:true}).count(),0)
  // Rebuild from server history and pending snapshots, without a local send flag.
  holdQueue=false
  await page.reload()
  await page.getByRole("button",{name:"Select first",exact:true}).click()
  await page.locator('[data-chat-row-key="message:input"]').waitFor()
  assert.equal(await page.getByText("WAITING_INPUT",{exact:true}).count(),1)
  assert.equal(await page.getByRole("button",{name:"Clear",exact:true}).count(),0)
  // A new draft must still observe a queued conversation, with no fake run.
  await page.getByRole("button", { name: "New conversation", exact: true }).click()
  const before = listCalls
  await page.waitForFunction(() => document.querySelector("[data-selection]")?.textContent === "new")
  const deadline = Date.now() + 8000
  while (listCalls <= before && Date.now() < deadline) await page.waitForTimeout(50)
  assert.ok(listCalls > before, "pending-only background conversation remains observed")
  queued = false; consuming = true; revision++
  // Between claim and the first recorder event, only the consuming fact keeps
  // this background conversation observable.
  const claimedBefore = listCalls
  const claimedDeadline = Date.now() + 12000
  while (listCalls < claimedBefore + 2 && Date.now() < claimedDeadline) await page.waitForTimeout(50)
  assert.ok(listCalls >= claimedBefore + 2, "claimed work without a visible run must remain observed")
  run = { id: "real-run", status: "streaming", version: 1, execution_epoch: 1, lifecycle_seq: 1, is_live: true, is_streaming: true }
  await page.getByRole("button", { name: "Select first", exact: true }).click()
  const connected = Date.now() + 8000
  while (!streams.size && Date.now() < connected) await page.waitForTimeout(20)
  assert.equal(streams.size, 1, "the actual canonical run opens the existing subscription")
  let seq = 1
  const emit = (event, content) => { for (const stream of streams) stream.write(`data: ${JSON.stringify({ type: "event", event: { event, seq: ++seq, run_id: "real-run", stream: "chat", content, scope: "main", metadata: { conversation_id: "first", conversation_run_id: "real-run", execution_epoch: 1, run_version: 1, transcript_segment: { id: "real-run:1:1", turn: 1, execution_epoch: 1 } } } })}\n\n`) }
  emit("run.started", null); emit("model.text.delta", "REAL_EXECUTION_RESULT")
  await page.getByText("REAL_EXECUTION_RESULT", { exact: true }).waitFor()
  await composer.fill("/stop")
  const stopCommand = commands.getByRole("option", { name: "Stop the current run", exact: true })
  await stopCommand.waitFor()
  assert.equal(await stopCommand.getAttribute("aria-disabled"), "false")
  messages = [{ id: "result", conversation_id: "first", run_id: "real-run", role: "assistant", message_type: "text", message_seq: 1, content: "REAL_EXECUTION_RESULT", metadata_json: {}, created_at: "2026-10-25T00:00:00Z" }]
  consuming = false
  run = { ...run, status: "completed", version: 2, lifecycle_seq: seq + 1, is_live: false, is_streaming: false }; revision++
  emit("run.completed", null)
  await page.getByRole("button", { name: "Stop", exact: true }).waitFor({ state: "hidden" })
  await stopCommand.getByText("Unavailable now").waitFor()
  assert.equal(await stopCommand.getAttribute("aria-disabled"), "true")
  await composer.press("Enter")
  await composer.evaluate(node => node.form.requestSubmit())
  assert.equal(await composer.inputValue(), "/stop", "a command that lost eligibility retains its input")
  assert.equal(sends.length, 1, "observing and resuming never resends the original input")
  // A previously accepted request failed after generating text. It stays intact
  // across a fresh load, cancellation and a new, explicitly confirmed request.
  run = { ...run, id: "failed-run", status: "failed", lifecycle_seq: seq + 2 }
  const failedInput = { ...inputMessage(), id: "original", timeline_unit_id: "message:original",
    content: "Inspect the directory", metadata_json: { input_progress: {
      conversation_id: "first", message_id: "original", message_seq: 1, kind: "ordinary", phase: "accepted",
      run_id: run.id, run_state: run.status, execution_epoch: 1, run_version: 2,
      is_run_trigger: true, can_retry_input: true, run_error_code: "model_protocol", input_request_id: "original-request",
    } } }
  messages = [failedInput, { ...messages[0], run_id: run.id, run_status: "failed", message_seq: 2,
    timeline_unit_id: "run:failed-run:anchor:1", timeline_seq: 2, content: "PARTIAL_REPLY" }]
  await composer.fill("")
  await page.reload()
  await page.getByRole("button", { name: "Select first", exact: true }).click()
  const failure = page.locator('[data-chat-turn-state="failed"]')
  await failure.getByText(/model returned an invalid response/).waitFor()
  assert.equal(await failure.count(), 1)
  const retry = failure.getByRole("button", { name: "Try again" })
  const partialHistory = messages
  for (const [run_error_code, expected] of [
    ["model_rate_limited", { code: "model_cooldown", reset_seconds: 184718, reset_time: "51h18m37s" }],
    ["model_rate_limited", { type: "usage_limit_reached", limit_window_minutes: 10080, resets_at: 1798343460, resets_in_seconds: 212455 }],
    ["model_quota_exhausted", { code: "insufficient_quota" }],
  ]) {
    messages = [{ ...failedInput, metadata_json: { input_progress: {
      ...failedInput.metadata_json.input_progress, run_error_code,
      model_limit: { ...expected, message: "private-limit", last_upstream_error: "private-limit" },
    } } }, partialHistory[1]]
    await page.reload()
    await page.getByRole("button", { name: "Select first", exact: true }).click()
    assert.deepEqual(JSON.parse(await failure.locator("code").textContent()), expected)
    assert.doesNotMatch(await failure.innerText(), /private-limit|no quota left|cooling down|7-day usage|estimated retry|model_rate_limited/)
    assert.equal(await retry.count(), 1)
    assert.equal(sends.length, 1)
  }
  messages = [{ ...failedInput, metadata_json: { input_progress: {
    ...failedInput.metadata_json.input_progress, run_error_code: "model_output_limit",
  } } }, partialHistory[1]]
  await page.reload()
  await page.getByRole("button", { name: "Select first", exact: true }).click()
  await failure.getByText("Output token limit reached", { exact: true }).waitFor()
  await failure.getByText(/reply was cut off/).waitFor()
  assert.equal(await failure.locator("code").count(), 0)
  assert.equal(await failure.count(), 1)
  assert.equal(await retry.count(), 1)
  assert.equal(sends.length, 1, "a length stop must not replay the input")
  messages = [{ ...failedInput, metadata_json: { input_progress: {
    ...failedInput.metadata_json.input_progress, run_error_code: "definition_fingerprint_mismatch",
  } } }]
  await page.reload()
  await page.getByRole("button", { name: "Select first", exact: true }).click()
  await failure.getByText(/The agent changed/).waitFor()
  assert.equal(await failure.count(), 1)
  assert.equal(await retry.count(), 1)
  messages = [{ ...failedInput, metadata_json: { input_progress: {
    ...failedInput.metadata_json.input_progress, run_error_code: "run_lease_expired",
  } } }]
  await page.reload()
  await page.getByRole("button", { name: "Select first", exact: true }).click()
  await failure.getByText(/This run was interrupted. Check which actions completed/).waitFor()
  assert.equal(await failure.count(), 1)
  await retry.click()
  const interruptedRetry = page.getByRole("alertdialog")
  await interruptedRetry.getByText(/Actions may run again/).waitFor()
  await interruptedRetry.getByRole("button", { name: "Cancel" }).click()
  assert.equal(sends.length, 1, "recovery and cancelling retry never replay the original operation")
  for (const source of [{ goal_source: { id: "g", round: 1, round_limit: 3, revision: 1 } },
    { agent_report: { task_id: "child", name: "Child", content: "Completed" } }, {}]) {
    messages = [{ ...failedInput, metadata_json: { input_progress: {
      ...failedInput.metadata_json.input_progress, can_retry_input: false, ...source,
    } } }]
    await page.reload()
    await page.getByRole("button", { name: "Select first", exact: true }).click()
    await failure.getByText(/model returned an invalid response/).waitFor()
    assert.equal(await failure.count(), 1)
    assert.equal(await retry.count(), 0, "non-Web triggers cannot be replayed from the conversation")
  }
  messages = partialHistory
  await page.reload()
  await page.getByRole("button", { name: "Select first", exact: true }).click()
  await retry.waitFor()
  await composer.fill("unsent draft")
  await retry.click()
  assert.equal(await composer.inputValue(), "unsent draft")
  assert.equal(await page.getByRole("alertdialog").count(), 0)
  await composer.fill("")
  await retry.click()
  const dialog = page.getByRole("alertdialog")
  await dialog.getByRole("button", { name: "Cancel" }).click()
  assert.equal(sends.length, 1)
  await retry.click()
  const sent = page.waitForResponse(response => response.url().endsWith("/send"))
  await dialog.getByRole("button", { name: "Try again" }).click()
  await sent
  assert.equal(sends.length, 2)
  assert.equal(sends[1].content, failedInput.content)
  assert.ok(sends[1].input_request_id && sends[1].input_request_id !== "original-request")
  assert.equal(await page.getByText("PARTIAL_REPLY", { exact: true }).count(), 1)
  assert.deepEqual(errors, [])
  console.log("durable admission, NULL-run Stop/resume, stale queue GET and canonical SSE handoff checks passed")
} finally { releaseQueue?.(); for (const stream of streams) stream.end(); await browser?.close(); await server.close() }
