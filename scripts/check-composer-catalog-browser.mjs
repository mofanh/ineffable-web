import assert from "node:assert/strict"
import { existsSync } from "node:fs"
import { createServer } from "vite"
import { chromium } from "playwright-core"
import { checkGoalPlan, goalWithPlan } from "./goal-plan-browser.mjs"
const executablePath = [process.env.CHROME_PATH, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/chromium"].find(path => path && existsSync(path))
assert.ok(executablePath)
const server = await createServer({ root: process.cwd(), logLevel: "error", server: { host: "127.0.0.1", port: 0, watch: null, hmr: false } })
let browser
try {
  await server.listen()
  browser = await chromium.launch({ executablePath, headless: true })
  for (const scenario of ["reasoning-desktop", "reasoning-mobile", "service-ownership", "model-failure",
    "sandbox-refresh", "sandbox-inactive", "sandbox-offline", "sandbox-rejected", "selection-during-load", "session-during-load", "model-malformed", "sandbox-malformed",
    "skill-reference", "goal-command", "goal-plan", "goal-limit-edit", "goal-start-recovery", "goal-start-fast-completion", "goal-start-retry",
    "goal-start-existing", "goal-start-existing-retry", "goal-edit-image-retry"]) {
    if (process.env.GOAL_TEST_SCENARIO && scenario !== process.env.GOAL_TEST_SCENARIO) continue
    const reasoning = scenario.startsWith("reasoning-")
    const skillReference = scenario === "skill-reference"
    const offline = scenario === "sandbox-offline"
    const goalCommand = scenario === "goal-command"
    const goalPlan = scenario === "goal-plan"
    const goalImageRetry = scenario === "goal-edit-image-retry"
    const goalLimitEdit = scenario === "goal-limit-edit"
    const goalStartRecovery = scenario.startsWith("goal-start-")
    const existingConversation = scenario.startsWith("goal-start-existing")
    const fastGoal = goalStartRecovery && scenario !== "goal-start-recovery"
    const retryGoalStart = goalStartRecovery && scenario.endsWith("-retry")
    let loseReceiptReads = retryGoalStart ? 2 : 0
    let releaseGoalStart
    const delayedGoalStart = scenario === "goal-start-recovery" ? new Promise(resolve => { releaseGoalStart = resolve }) : null
    const newConversation = skillReference || (goalStartRecovery && !existingConversation)
    const mobile = scenario === "reasoning-mobile"
    const page = await browser.newPage({ viewport: { width: scenario === "reasoning-desktop" || goalCommand ? 1280 : 390, height: 844 }, hasTouch: mobile })
    const errors = [], sends = []
    page.on("pageerror", error => errors.push(error.message))
    await page.addInitScript(scenario => {
      localStorage.setItem("ineffable.auth.access_token", "catalog-token")
      localStorage.setItem("ineffable.auth.session_id", "catalog-session")
      localStorage.setItem("ineffable.auth.access_expires_at", String(Date.now() / 1000 + 3600))
      localStorage.setItem("ineffable.auth.workspace_id", ["goal-command", "goal-edit-image-retry"].includes(scenario) ? "00000000-0000-0000-0000-000000000010" : "personal")
      localStorage.setItem("ineffable.chat.new_conversation_draft", "true")
      if (!sessionStorage.getItem("cold-reasoning-reload")) {
        localStorage.setItem("ineffable.chat.model.first", "model-one")
      }
      localStorage.setItem("ineffable.chat.model.other", "model-two")
      if (scenario.startsWith("sandbox-") || scenario === "skill-reference") localStorage.setItem("ineffable.chat.sandbox.first", "environment")
      if (scenario === "sandbox-offline") localStorage.setItem("ineffable.chat.sandbox.first", "00000000-0000-0000-0000-000000000020")
      if (scenario === "skill-reference" || scenario.startsWith("goal-start-")) {
        localStorage.setItem("ineffable.chat.model.new", "model-one")
      }
      if (scenario === "skill-reference") {
        localStorage.setItem("ineffable.chat.sandbox.new", "environment")
      }
    }, scenario)
    let failModels = scenario === "model-failure", missingModels = false, modelReads = 0, releaseModels
    let movedPreference = false, coldHistoryGate, coldHistoryStarted = false
    let nextModels = scenario === "model-malformed" ? { body: { profiles: {} } } : null
    let nextSandbox = scenario === "sandbox-malformed" ? { body: { environments: [] } } : null
    const scoped = (id, scope) => ({ id, display_name: "Shared model", usable: true, service: { id: scope + "-service", name: "Connection", scope } })
    const profiles = scenario === "service-ownership" ? { profiles: [scoped("model-one", "platform"), scoped("model-two", "personal")] } : { profiles: [{ id: "model-one", display_name: "Model One", enabled: true }, { id: "model-two", display_name: "Model Two", enabled: true }] }
    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l9sAAAAASUVORK5CYII=", "base64")
    const image = {
      workspace_id: "00000000-0000-0000-0000-000000000010", object_id: "00000000-0000-0000-0000-000000000001",
      version_id: "00000000-0000-0000-0000-000000000002", mime_type: "image/png",
      width: 1, height: 1, size_bytes: png.length,
    }
    const secondImage = { ...image, version_id: "00000000-0000-0000-0000-000000000003" }
    let uploads = 0
    if (goalCommand || goalImageRetry) profiles.profiles[0].supports_vision = true
    if (reasoning) {
      profiles.profiles[0].reasoning = { efforts: ["off", "none", "low", "high"], default_effort: "low" }
      for (const index of [3, 4, 5]) profiles.profiles.push({ id: `model-${index}`, display_name: `Model ${index}`, enabled: true })
    }
    const sandbox = {
      providers: [{
        provider_id: "provider", display_name: "Device", status: "online",
        ...(scenario === "sandbox-refresh" ? {
          result_delivery: { pending_results: 2, oldest_pending_seconds: 60, inspection_failed: false },
        } : {}),
      }],
      environments: [{ environment_id: "environment", provider_id: "provider", status: "ready" }],
    }
    if (scenario === "sandbox-inactive") {
      for (const [index, days] of [60, 90].entries()) {
        const id = `old-${index}`
        sandbox.providers.push({ provider_id: id, provider_type: "local_daemon", display_name: "local-daemon",
          status: "offline", last_seen_at: new Date(Date.now() - days * 86400000).toISOString() })
        sandbox.environments.push({ environment_id: id, provider_id: id, status: "offline" })
      }
    }
    if (offline) {
      sandbox.environments[0].environment_id = "00000000-0000-0000-0000-000000000020"
      // A stale heartbeat can make an online-looking row unavailable to execute.
      sandbox.execution_availability = { [sandbox.environments[0].environment_id]: "offline", other: "ready" }
      sandbox.providers.push({ provider_id: "other", display_name: "Other machine", status: "online" })
      sandbox.environments.push({ environment_id: "other", provider_id: "other", status: "ready" })
    }
    const previousGoal = scenario === "goal-start-existing-retry" || goalLimitEdit || goalImageRetry ? {
      id: "prior-goal", revision: 7, conversation_id: "first", objective: "Verify the report",
      state: goalLimitEdit ? "blocked" : goalImageRetry ? "active" : "completed", armed: false, rounds_started: goalLimitEdit ? 8 : 3, round_limit: 8,
      active_run_id: null, reason: null, reason_code: goalLimitEdit ? "round_limit" : null,
    } : null
    let createdTitle, goal = goalPlan ? goalWithPlan : previousGoal
    const goalUpdates = []
    const goalReceipts = new Map()
    const goalHistory = []
    function recordGoalCommand(request) {
      if (!request.command_id) return
      goalReceipts.set(request.command_id, request)
      const id = request.command_id
      goalHistory.push({
        id, conversation_id: "first", canonical_seq: goalHistory.length + 1,
        timeline_seq: goalHistory.length + 1, timeline_unit_id: `message:${id}`,
        role: "system", message_type: "goal_control", content: "", created_at: "2026-12-02T11:00:00Z",
        metadata_json: {
          goal_command: { text: request.change.action === "show" ? "/goal" : `/goal ${request.change.objective}` },
          goal_snapshot: goal,
        },
      })
    }
    const conversation = id => ({ id, title: id === "first" ? createdTitle ?? id : id, current_run: null })
    await page.route("**/gateway/v1/**", async route => {
      const { pathname: path, searchParams } = new URL(route.request().url())
      let body = { items: [], profiles: [], environments: [], providers: [], pending_inputs: [], events: [], next_seq: 0 }
      if (path.endsWith("/send")) {
        const payload = route.request().postDataJSON(); sends.push(payload)
        if (scenario === "sandbox-rejected" && sends.length === 1) {
          sandbox.providers[0].status = "offline"
          return route.fulfill({ status: 503, json: { reason: "selected_sandbox_not_ready", error: "selected sandbox is currently unavailable" } })
        }
        return route.fulfill({ contentType: "text/event-stream", body: `data: ${JSON.stringify({ status: "queued", pending_id: sends.length, queue_len: sends.length, conversation_id: payload.conversation_id, message_id: `input-${sends.length}`, input_request_id: payload.input_request_id, ...(reasoning || skillReference ? { canonical_seq: sends.length + 3 } : {}) })}\n\n` })
      }
      if (path.endsWith("/subscribe")) return route.fulfill({ contentType: "text/event-stream", body: ": heartbeat\n\n" })
      if (path.endsWith("auth/me")) body = { user: { id: "owner", status: "active", role: "user" }, workspaces: [{ id: goalCommand || goalImageRetry ? image.workspace_id : "personal", name: "Personal", workspace_type: "personal" }] }
      else if (path.endsWith("conversations/list")) {
        const ids = newConversation && createdTitle === undefined ? ["other"] : ["first", "other"]
        body = { conversations: ids.map(conversation) }
      } else if (path.endsWith("conversations/create") && newConversation) {
        createdTitle = route.request().postDataJSON().title
        body = conversation("first")
      } else if (path.endsWith("conversations/preferences")) body = { timezone: "Asia/Shanghai", version: 0, defaults_json: {} }
      else if (path.endsWith("/sandbox/tool-permissions")) body = { environments: [] }
      else if (/^\/gateway\/v1\/conversations\/[^/]+\/tool-permissions$/.test(path)) body = { read_only: false, revision: 0, sandbox_environment_id: null, full_access: null }
      else if (path.endsWith("conversations/get")) body = conversation(searchParams.get("conversation_id"))
      else if (path.endsWith("/images") && (goalCommand || goalImageRetry)) body = { image: ++uploads === 1 ? image : secondImage }
      else if (path.endsWith("/image-preview") && (goalCommand || goalImageRetry)) return route.fulfill({ contentType: "image/png", body: png })
      else if (path.includes("/first/goal/commands/")) {
        if (loseReceiptReads > 0) {
          loseReceiptReads--
          return route.abort("failed")
        }
        body = goalReceipts.has(path.split("/").at(-1)) ? { goal } : null
      }
      else if (path.endsWith("/goal") && (goalCommand || goalPlan || goalLimitEdit || goalStartRecovery || goalImageRetry || offline)) {
        if (!path.endsWith("/first/goal")) return route.fulfill({ json: null })
        if (route.request().method() === "PUT") {
          const request = route.request().postDataJSON()
          if (request.change.action === "show") {
            recordGoalCommand(request)
            return route.fulfill({ json: goal })
          }
          goalUpdates.push(request)
          if (goalImageRetry && goalUpdates.length === 1) return route.abort("failed")
          const receipt = goalReceipts.get(request.command_id)
          if (receipt) {
            assert.deepEqual(request, receipt, "a lost reply replays the exact operation")
            return route.fulfill({ json: goal })
          }
          const expected = goal ? { id: goal.id, revision: goal.revision } : null
          if (JSON.stringify(request.expected) !== JSON.stringify(expected)) {
            return route.fulfill({ status: 409, json: { error: "conversation_goal_changed" } })
          }
          if (request.change.action === "edit" && goal) {
            goal = { ...goal, revision: goal.revision + 1,
              objective: request.change.objective, round_limit: request.change.round_limit,
              agent_round_limit: request.change.agent_round_limit ?? null }
          } else {
            const revision = (goal?.revision ?? 0) + 1
            goal = {
              id: `goal-${revision}`, revision, conversation_id: "first", objective: request.change.objective,
              state: fastGoal ? "completed" : "active", armed: !fastGoal, rounds_started: fastGoal ? 1 : 0, round_limit: 256,
              active_run_id: null, reason: null, reason_code: null,
            }
          }
          recordGoalCommand(request)
          if (goalStartRecovery && goalUpdates.length === 1) {
            await delayedGoalStart
            return route.abort("failed")
          }
        }
        body = goal ?? null
      }
      else if (path.endsWith("/messages")) {
        const forConversation = searchParams.get("conversation_id")
        const reasoningConversation = reasoning && forConversation === "first"
        const messages = reasoningConversation ? [{
          id: "reasoning-answer", conversation_id: "first", canonical_seq: 2,
          timeline_seq: 2, timeline_unit_id: "message:reasoning-answer", role: "assistant",
          model_profile_id: "model-one", message_type: "text",
          content: "Earlier answer", created_at: "2026-12-02T11:00:00Z",
        }] : []
        if (forConversation === "first") messages.push(...goalHistory)
        if (skillReference && forConversation === "first") {
          messages.push(...sends.map((payload, index) => ({
            id: `input-${index + 1}`, conversation_id: forConversation, canonical_seq: index + 4,
            timeline_seq: index + 4, timeline_unit_id: `message:input-${index + 1}`,
            role: "user", message_type: "text", content: payload.content, created_at: "2026-12-02T11:00:00Z",
            metadata_json: { input_request_id: payload.input_request_id },
          })))
        }
        body = { messages, next_seq: 0, page: { has_older: false, before: null } }
        if (reasoningConversation) {
          if (coldHistoryGate) {
            coldHistoryStarted = true
            await coldHistoryGate
          }
          if (sends.length > 0 && !movedPreference) {
            messages.push({
              ...messages[0],
              id: "previous-history-update", timeline_unit_id: "message:previous-history-update",
              canonical_seq: 3, timeline_seq: 3, content: "Previous reply loaded",
            })
          }
          body.latest_input_runtime_preference = {
            canonical_seq: movedPreference ? 5 : 1,
            model_profile_id: "model-one",
            reasoning_effort: movedPreference ? "high" : null,
            sandbox_environment_id: null,
          }
        }
      }
      else if (path.endsWith("conversations/capability-catalog") && skillReference) {
        body = { items: [], skills: searchParams.get("sandbox_environment_id") === "environment" ? [{
          key: { provider_id: "remote-sandbox", capability_id: "sandbox:environment:filesystem:fixture" },
          name: "directory-overview", description: "Inspect a directory", provider_name: "Device", source: "remote",
        }, {
          key: { provider_id: "remote-sandbox", capability_id: "builtin:sandbox-office" },
          name: "sandbox-office", description: "Edit an Office document", provider_name: "Device", source: "remote",
        }] : [] }
      }
      else if (path.endsWith("models/profiles")) {
        modelReads++
        if (["selection-during-load", "session-during-load"].includes(scenario) && modelReads === 1) await new Promise(resolve => { releaseModels = resolve })
        if (failModels) return route.fulfill({ status: 503, json: { error: "catalog unavailable" } })
        const response = nextModels; nextModels = null
        body = response ? response.body : missingModels ? { profiles: [] } : route.request().headers().authorization?.includes("new-catalog-token") ? { profiles: [{ id: "new-model", display_name: "New Session Model", enabled: true }] } : profiles
      } else if (path.endsWith("sandbox/environments")) {
        const response = nextSandbox; nextSandbox = null
        if (response?.gate) { response.started(); await response.gate }
        if (response?.status) return route.fulfill({ status: response.status, json: { error: "directory read failed" } })
        body = response && "body" in response ? response.body : response?.empty ? { providers: [], environments: [] } : sandbox
      } else if (path.endsWith("/observations/access")) body = { allowed: false }
      await route.fulfill({ json: body })
    })
    const wait = async (condition, label) => {
      const deadline = Date.now() + 8000
      while (!condition() && Date.now() < deadline) await page.waitForTimeout(10)
      assert.ok(condition(), label)
    }
    const send = async text => {
      await page.locator("textarea").fill(text)
      await page.locator("textarea").press("Enter")
      await page.waitForFunction(() => document.querySelector("textarea")?.getAttribute("aria-busy") === "false")
    }
    await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/scripts/image-send-fixture.html`)
    if (!newConversation) {
      await page.getByRole("button", { name: "Select first", exact: true }).click()
      await page.waitForFunction(() => document.querySelector("[data-selection]")?.textContent === "first")
    }
    const modelPicker = page.getByRole("button", { name: /Choose a model:/ })
    const modelRow = page.getByRole("button", { name: /^Model / })
    const openModelList = async () => {
      await modelPicker.click()
      await modelRow.click()
    }
    const sandboxPicker = page.getByRole("button", { name: /Choose a Sandbox environment:/ })
    const notifications = page.locator("[data-slot=toast]")
    const reconnectNotice = notifications.filter({ hasText: /Reconnect the original machine/ })
    const verifyQuietOfflineSelection = async () => {
      await sandboxPicker.click()
      const machine = page.getByRole("option", { name: /Device.*Offline/ })
      await machine.waitFor()
      assert.equal(await machine.getAttribute("aria-selected"), "true")
      await page.keyboard.press("Escape")
      await machine.waitFor({ state: "hidden" })
      assert.equal(await page.getByText(/The selected machine is offline/).count(), 0)
      assert.equal(await page.getByRole("button", { name: "Refresh machine status" }).count(), 0)
    }
    if (reasoning) {
      const effortRow = page.getByRole("button", { name: /^Reasoning effort/ })
      const current = modelPicker.filter({ hasText: "Model One" })
      await current.click()
      await effortRow.click()
      const effortList = page.getByRole("listbox", { name: "Reasoning effort" })
      await effortList.waitFor()
      assert.deepEqual(await effortList.getByRole("option").allTextContents(), ["Default (Low)", "Off", "Off (none)", "Low", "High"])
      await page.keyboard.press("Escape")
      assert.equal(await effortRow.evaluate(row => row === document.activeElement), true)
      await page.keyboard.press("Escape")
      await page.waitForFunction(button => button === document.activeElement, await current.elementHandle())
      await page.locator("textarea").fill("/model")
      await page.locator("textarea").press("Enter")
      const search = page.getByRole("combobox", { name: "Search models…" })
      await search.waitFor()
      await page.waitForFunction(expectFocus => {
        const active = document.activeElement
        return (active?.getAttribute("aria-label") === "Search models…") === expectFocus
      }, !mobile)
      assert.equal(sends.length, 0)
      await page.keyboard.press("Escape")
      await effortRow.click()
      await effortList.getByRole("option", { name: "High", exact: true }).click()
      await current.filter({ has: page.getByText("High", { exact: true }) }).waitFor()
      await send("selected high")
      await wait(() => sends.length === 1, "reasoning level reaches send request")
      assert.equal(sends[0].model_profile_id, "model-one")
      assert.equal(sends[0].runtime_overrides.reasoning_effort, "high")
      await page.getByText("Previous reply loaded", { exact: true }).waitFor()
      await send("still high while the first input is queued")
      await wait(() => sends.length === 2, "another message can queue")
      assert.equal(sends[1].runtime_overrides.reasoning_effort, "high", "earlier history cannot undo an accepted effort")
      movedPreference = true
      await page.getByRole("button", { name: "Select other", exact: true }).click()
      await modelPicker.filter({ hasText: "Model Two" }).waitFor()
      await page.evaluate(() => {
        localStorage.removeItem("ineffable.chat.model.first")
        localStorage.removeItem("ineffable.chat.runtime-selection-draft.first")
        sessionStorage.setItem("cold-reasoning-reload", "true")
      })
      let releaseColdHistory
      coldHistoryGate = new Promise(resolve => { releaseColdHistory = resolve })
      await page.reload()
      await page.getByRole("button", { name: "Select first", exact: true }).click()
      await wait(() => coldHistoryStarted, "cold conversation requests its latest preferences")
      const textarea = page.locator("textarea")
      await textarea.fill("restore high before sending")
      const sendButton = page.locator("button.chat-composer-send")
      assert.equal(await sendButton.isDisabled(), true, "a cold conversation waits for its stored selection")
      await textarea.press("Enter")
      assert.equal(sends.length, 2, "keyboard submission also waits for restoration")
      assert.equal(await textarea.inputValue(), "restore high before sending")
      coldHistoryGate = null
      releaseColdHistory()
      await page.getByRole("button", { name: /Choose a model: Model One · Reasoning effort High/ }).waitFor()
      assert.equal(await sendButton.isEnabled(), true)
      await send("restore high before sending")
      await wait(() => sends.length === 3, "restored conversation sends normally")
      assert.equal(sends[2].runtime_overrides.reasoning_effort, "high")
      await openModelList()
      await page.getByRole("option", { name: "Model Two", exact: true }).click()
      await modelPicker.filter({ hasText: "Model Two" }).click()
      assert.equal(await effortRow.count(), 0, "a model without levels omits the effort menu")
      await modelRow.click()
      await page.getByRole("option", { name: "Model Two", exact: true }).waitFor()
      await page.keyboard.press("Escape")
      await page.keyboard.press("Escape")
      await send("new model, provider default")
      await wait(() => sends.length === 4, "another model submits")
      assert.equal(sends[3].model_profile_id, "model-two")
      assert.equal(sends[3].runtime_overrides.reasoning_effort, undefined, "changing model cannot reuse its prior effort")
    } else if (goalCommand) {
      await modelPicker.filter({ hasText: "Model One" }).waitFor()
      const input = page.getByRole("textbox", { name: "Conversation message" })
      const goalOption = page.getByRole("option", { name: /^Goal/ })
      const goalToken = page.locator('[data-chat-composer-command="goal"]')
      await page.getByRole("button", { name: "Add attachments or run commands" }).click()
      await goalOption.click()
      await goalToken.waitFor()
      assert.equal(await input.inputValue(), "/goal ")
      assert.equal(await goalToken.textContent(), "/goal")
      assert.equal(await page.getByRole("dialog").count(), 0)
      assert.deepEqual(goalUpdates, [])
      await input.press("Enter")
      await page.locator("[data-slot=toast-title]").getByText("This conversation has no goal yet.", { exact: true }).waitFor()
      assert.equal(sends.length, 0)
      await input.fill("/go")
      await goalOption.waitFor()
      assert.equal(await goalToken.count(), 0, "partial commands are plain text")
      await input.press("Tab")
      assert.equal(await input.inputValue(), "/goal ")
      await goalToken.waitFor()
      for (const text of ["/goalpost", "mention /goal"]) {
        await input.fill(text)
        assert.equal(await goalToken.count(), 0, "ordinary text does not highlight a command")
      }
      await input.fill("")
      await input.pressSequentially("/goal Verify the report")
      await goalToken.waitFor()
      assert.equal(await goalToken.textContent(), "/goal", "the objective stays outside the highlight")
      assert.equal(await input.inputValue(), "/goal Verify the report")
      const upload = page.waitForResponse(response => response.url().endsWith("/images") && response.ok())
      await page.locator('input[type="file"]').setInputFiles({ name: "report.png", mimeType: "image/png", buffer: png })
      await upload
      await page.waitForFunction(() => document.querySelector("button.chat-composer-send")?.disabled === false)
      await input.press("Enter")
      await page.locator("[data-conversation-goal]").getByText("Verify the report", { exact: true }).waitFor()
      assert.equal(goalUpdates.length, 1)
      assert.equal(goalUpdates[0].change.objective, "Verify the report")
      assert.equal(goalUpdates[0].change.action, "start")
      assert.equal(goalUpdates[0].change.round_limit, undefined, "the service owns the start limit")
      assert.deepEqual(goalUpdates[0].images, [image])
      await page.locator("[data-conversation-goal]").getByText("0 / 256 rounds", { exact: true }).waitFor()
      const goalRows = page.locator('[data-chat-entry-role="goal-command"]')
      await goalRows.filter({ hasText: "Verify the report" }).waitFor()
      await page.reload()
      await page.getByRole("button", { name: "Select first", exact: true }).click()
      await goalRows.filter({ hasText: "Verify the report" }).getByText("In progress · 0 / 256 rounds").waitFor()
      await goalRows.filter({ hasText: "This conversation has no goal yet." }).waitFor()
      assert.equal(sends.length, 0)
    } else if (goalPlan) {
      await checkGoalPlan(page, snapshot => { goal = snapshot }, goalUpdates)
      assert.equal(sends.length, 0)
    } else if (goalImageRetry) {
      await modelPicker.filter({ hasText: "Model One" }).waitFor()
      const input = page.locator("textarea")
      await input.fill("/goal edit Review the attached version")
      const attach = async name => {
        const upload = page.waitForResponse(response => response.url().endsWith("/images") && response.ok())
        await page.locator('input[type="file"]').setInputFiles({ name, mimeType: "image/png", buffer: png })
        await upload
        await page.waitForFunction(() => document.querySelector("button.chat-composer-send")?.disabled === false)
      }
      await attach("prior.png")
      await input.press("Enter")
      await page.locator("[data-slot=toast-title]").filter({ hasText: /^Goal action failed$/ }).waitFor()
      await page.getByRole("button", { name: "Remove attachment" }).click()
      await attach("replacement.png")
      await input.press("Enter")
      await wait(() => goalUpdates.length === 2, "the changed attachment submits a new request")
      assert.deepEqual(goalUpdates.map(update => update.images), [[image], [secondImage]])
      assert.notEqual(goalUpdates[0].command_id, goalUpdates[1].command_id)
      await page.locator("[data-conversation-goal]").getByText("Review the attached version", { exact: true }).waitFor()
      assert.equal(sends.length, 0)
    } else if (goalLimitEdit) {
      const goalCard = page.locator("[data-conversation-goal]")
      const resume = goalCard.getByRole("button", { name: "Resume goal" })
      await resume.waitFor()
      assert.equal(await resume.isDisabled(), true)
      await goalCard.getByRole("button", { name: "Edit goal" }).click()
      const limit = goalCard.getByRole("spinbutton", { name: "Round limit" })
      assert.equal(await limit.inputValue(), "8")
      assert.equal(await limit.getAttribute("max"), "1024")
      await limit.fill("1025")
      assert.equal(await limit.evaluate(input => input.validity.rangeOverflow), true)
      await goalCard.getByRole("button", { name: "Save", exact: true }).click()
      assert.equal(goalUpdates.length, 0, "values above the cap are not submitted")
      const agentLimit = goalCard.getByRole("spinbutton", { name: "Agent may raise to" })
      await limit.fill("16")
      await agentLimit.fill("15")
      assert.equal(await agentLimit.evaluate(input => input.validity.rangeUnderflow), true)
      await agentLimit.fill("32")
      await goalCard.getByRole("button", { name: "Save", exact: true }).click()
      await resume.waitFor()
      assert.equal(await resume.isEnabled(), true)
      await goalCard.getByRole("button", { name: "Edit goal" }).click()
      assert.equal(await agentLimit.inputValue(), "32")
      await agentLimit.fill("")
      await limit.fill("1024")
      await goalCard.getByRole("button", { name: "Save", exact: true }).click()
      await resume.waitFor()
      assert.equal(await resume.isEnabled(), true)
      assert.deepEqual(goalUpdates.map(request => request.change), [
        { action: "edit", objective: previousGoal.objective, round_limit: 16, agent_round_limit: 32 },
        { action: "edit", objective: previousGoal.objective, round_limit: 1024, agent_round_limit: 1024 },
      ])
    } else if (goalStartRecovery) {
      await modelPicker.filter({ hasText: "Model One" }).waitFor()
      const input = page.getByRole("textbox", { name: "Conversation message" })
      const command = "/goal Verify the report"
      const nextDraft = delayedGoalStart ? "Add a follow-up" : ""
      await input.fill(command)
      await input.press("Enter")
      if (delayedGoalStart) {
        await wait(() => goalUpdates.length === 1, "the goal was submitted")
        await input.fill(nextDraft)
        releaseGoalStart()
      }
      if (retryGoalStart) {
        await page.locator("[data-slot=toast-title]").filter({ hasText: /^Goal action failed$/ }).waitFor()
        assert.equal(await page.locator("[data-selection]").textContent(), existingConversation ? "first" : "new")
        if (existingConversation) {
          await page.getByRole("button", { name: "Select other", exact: true }).click()
          await page.waitForFunction(() => document.querySelector("[data-selection]")?.textContent === "other")
          await page.getByRole("button", { name: "Select first", exact: true }).click()
          await page.waitForFunction(() => document.querySelector("[data-selection]")?.textContent === "first")
          await modelPicker.filter({ hasText: "Model One" }).waitFor()
        }
        assert.equal(await input.inputValue(), command, "the unconfirmed draft can be retried")
        await input.press("Enter")
      }
      await page.waitForFunction(() => document.querySelector("[data-selection]")?.textContent === "first")
      if (existingConversation) await page.waitForFunction(() => document.querySelector("textarea")?.value === "")
      assert.equal(await input.inputValue(), nextDraft, "confirmation removes only the submitted draft")
      if (fastGoal) {
        await input.fill("/goal ")
        await input.press("Enter")
        await page.locator("[data-slot=toast-title]").getByText("Completed · 1 / 256 rounds", { exact: true }).waitFor()
      } else {
        await page.locator("[data-conversation-goal]").getByText("Verify the report", { exact: true }).waitFor()
      }
      assert.equal(goalUpdates.length, retryGoalStart ? 2 : 1)
      const expected = previousGoal ? { id: previousGoal.id, revision: previousGoal.revision } : null
      assert.deepEqual(goalUpdates.map(request => request.expected), Array(goalUpdates.length).fill(expected),
        "recovery preserves the first-start precondition, including when replacing a completed goal")
      assert.equal(goal.rounds_started, fastGoal ? 1 : 0)
      assert.equal(sends.length, 0)
    } else if (skillReference) {
      await modelPicker.filter({ hasText: "Model One" }).waitFor()
      await sandboxPicker.filter({ hasText: "Device" }).waitFor()
      const input = page.locator("textarea")
      const visible = page.locator(".chat-composer-editor [data-chat-skill-reference]")
      await input.fill("/directory")
      await page.getByRole("option", { name: "directory-overview" }).waitFor()
      await input.press("Enter")
      await visible.waitFor()
      assert.equal(await input.inputValue(), "/directory-overview ")
      await input.press("End")
      await page.keyboard.insertText("查看当前目录")
      assert.equal(await input.inputValue(), "/directory-overview 查看当前目录")
      await input.press("Enter")
      await wait(() => sends.length === 1, "the inline skill draft sends through normal conversation input")
      assert.equal(createdTitle, "/directory-overview 查看当前目录", "the conversation title uses the visible skill name")
      assert.equal(sends[0].conversation_id, "first")
      assert.equal(sends[0].content, "[directory-overview]($<remote-sandbox::sandbox:environment:filesystem:fixture>) 查看当前目录")
      assert.equal(sends[0].sandbox.environment_id, "environment")
      assert.equal(sends[0].sandbox.required, true, "an explicit remote skill requires its original machine")
      const message = page.locator("[data-user-message-text]").filter({ hasText: "查看当前目录" })
      await message.locator("[data-chat-skill-reference]").waitFor()
      assert.equal(await message.textContent(), "/directory-overview 查看当前目录")
      await page.reload()
      await page.getByRole("button", { name: "Select first", exact: true }).click()
      await message.locator("[data-chat-skill-reference]").waitFor()
      assert.equal(await message.textContent(), "/directory-overview 查看当前目录", "restored history uses the same display name")
      await sandboxPicker.filter({ hasText: "Device" }).waitFor()
      await input.fill("/sandbox-office")
      await page.getByRole("option", { name: "sandbox-office" }).waitFor()
      await input.press("Enter")
      await visible.waitFor()
      await input.press("End")
      await page.keyboard.insertText("Edit the report")
      await input.press("Enter")
      await wait(() => sends.length === 2, "built-in Office skills use the selected online machine")
      assert.equal(sends[1].content, "[sandbox-office]($<remote-sandbox::builtin:sandbox-office>) Edit the report")
      assert.deepEqual(sends[1].sandbox, { environment_id: "environment", required: true })
      await send("Inspect $<remote-sandbox::sandbox:other:filesystem:fixture>")
      await reconnectNotice.waitFor()
      assert.equal(sends.length, 2, "a discovered skill cannot switch to another machine")
    } else if (scenario === "service-ownership") {
      await openModelList()
      const platform = page.getByRole("group", { name: "Connection · Platform", exact: true })
      const personal = page.getByRole("group", { name: "Connection · Personal", exact: true })
      assert.equal(await platform.getByRole("option", { name: "Shared model · Platform · Connection" }).textContent(), "Shared model")
      await personal.getByRole("option", { name: "Shared model · Personal · Connection" }).click()
      await send("use my own model")
      await wait(() => sends.length === 1, "personal model selected")
      assert.equal(sends[0].model_profile_id, "model-two")
    } else if (scenario === "model-failure") {
      await modelPicker.filter({ hasText: "Selected model not yet confirmed" }).waitFor()
      await wait(() => modelReads > 0, "initial model directory request")
      await send("keep my draft")
      await page.getByText("Could not load models. Try again.", { exact: true }).waitFor()
      assert.equal(sends.length, 0)
      assert.equal(await page.locator("textarea").inputValue(), "keep my draft")
      await openModelList()
      const alert = page.getByRole("alert").filter({ hasText: "Could not load models" })
      await alert.waitFor()
      failModels = false
      await alert.getByRole("button", { name: "Retry", exact: true }).click()
      await page.getByRole("option", { name: /Model One/ }).waitFor()
      await page.keyboard.press("Escape")
      await page.keyboard.press("Escape")
      await send("recovered")
      await wait(() => sends.length === 1, "recovered model can send")
      assert.equal(sends[0].model_profile_id, "model-one")
      missingModels = true
      await openModelList()
      const unavailable = page.getByRole("option", { name: /The selected model is unavailable/ })
      await unavailable.waitFor()
      assert.equal(await unavailable.isDisabled(), true)
      await page.keyboard.press("Escape")
      await page.keyboard.press("Escape")
      await send("confirmed missing model")
      assert.equal(sends.length, 1, "a successful empty directory must reject the removed selection")
    } else if (scenario === "sandbox-rejected") {
      await sandboxPicker.filter({ hasText: "Device" }).waitFor()
      await send("Inspect a file")
      await reconnectNotice.waitFor()
      await verifyQuietOfflineSelection()
      assert.equal(await page.locator("textarea").inputValue(), "Inspect a file")
      await send("Explain what a file is")
      await wait(() => sends.length === 2, "an explicit pre-admission rejection permits editing the draft")
      assert.notEqual(sends[0].input_request_id, sends[1].input_request_id)
      assert.equal(sends[1].content, "Explain what a file is")
    } else if (offline) {
      const id = sandbox.environments[0].environment_id
      await sandboxPicker.filter({ hasText: "Device" }).waitFor()
      await verifyQuietOfflineSelection()
      await send("What is a CPU?")
      await wait(() => sends.length === 1, "ordinary input is accepted with an authorized offline selection")
      assert.deepEqual(sends[0].sandbox, { environment_id: id, required: false })
      await send("/goal Check a report")
      await notifications.filter({ hasText: /This goal requires the selected machine/ }).waitFor()
      assert.equal(goalUpdates.length, 0)
      await send("Edit $<remote-sandbox::builtin:sandbox-office>")
      await reconnectNotice.waitFor()
      assert.equal(sends.length, 1, "built-in Office also requires a connected machine")
      await reconnectNotice.locator("[data-slot=toast-close]").click()
      await reconnectNotice.waitFor({ state: "detached" })
      const message = `Inspect [report.txt](dsh-resource://sandbox-file/${id}/report.txt)`
      await page.locator("textarea").fill(message)
      const input = page.getByRole("textbox", { name: "Conversation message" })
      await input.press("Enter")
      await reconnectNotice.waitFor()
      assert.equal(sends.length, 1)
      sandbox.providers[0].status = "busy"
      sandbox.execution_availability[id] = "ready"
      await sandboxPicker.click()
      await page.getByRole("option", { name: /Device.*Ready/ }).waitFor()
      await page.keyboard.press("Escape")
      assert.match(await input.innerText(), /report[.]txt/, "the machine reference stays visible")
      await input.press("Enter")
      await wait(() => sends.length === 2, "the reference is still in the draft after reconnecting")
      assert.deepEqual(sends[1].sandbox, { environment_id: id, required: true })
      assert.equal(sends[1].content, message)
      for (const projection of [{ [id]: "unavailable" }, {}]) {
        sandbox.execution_availability = projection
        await sandboxPicker.click()
        const unavailable = page.getByRole("option", { name: /The selected environment is unavailable/ })
        await unavailable.waitFor()
        assert.equal(await unavailable.isDisabled(), true)
        await page.keyboard.press("Escape")
        await send("Preserve this draft")
        assert.equal(sends.length, 2, "a visible team machine without execution access cannot be used offline")
        assert.equal(await page.locator("textarea").inputValue(), "Preserve this draft")
      }
    } else if (scenario === "sandbox-inactive") {
      const openMachines = async () => {
        await Promise.all([page.waitForResponse(response => response.url().endsWith("/sandbox/environments")), sandboxPicker.click()])
        await page.getByRole("option", { name: /Device/ }).waitFor()
      }
      const oldMachines = page.getByRole("option", { name: /local-daemon/ })
      const search = page.getByRole("searchbox", { name: "Search Sandbox environments" })
      await sandboxPicker.filter({ hasText: "Device" }).waitFor()
      await openMachines()
      assert.equal(await oldMachines.count(), 0)
      await search.fill("local-daemon")
      await oldMachines.nth(1).waitFor()
      assert.notEqual(await oldMachines.first().innerText(), await oldMachines.last().innerText(), "search results include last contact")
      await search.fill("  ")
      assert.equal(await oldMachines.count(), 0)
      await search.fill("local-daemon")
      await oldMachines.last().click()
      await openMachines()
      await oldMachines.first().waitFor()
      assert.equal(await oldMachines.count(), 1)
      assert.equal(await oldMachines.first().getAttribute("aria-selected"), "true")
      await page.keyboard.press("Escape")
      await send("Keep the archived device preference")
      await wait(() => sends.length === 1, "the selected offline environment keeps its identity")
      assert.equal(sends[0].sandbox.environment_id, "old-1")
      await openMachines()
      await page.getByRole("option", { name: /Device/ }).click()
      await openMachines()
      assert.equal(await oldMachines.count(), 0)
      await page.keyboard.press("Escape")
      sandbox.providers[1].status = "online"
      sandbox.environments[1].status = "ready"
      sandbox.providers[2].display_name = "Named machine"
      await openMachines()
      await page.getByRole("option", { name: /Named machine/ }).waitFor()
      assert.equal(await oldMachines.count(), 1)
      await page.keyboard.press("Escape")
      // Trust the server's heartbeat projection even when the provider still says online.
      sandbox.execution_availability = { environment: "ready", "old-0": "offline", "old-1": "offline" }
      await openMachines()
      await oldMachines.first().waitFor({ state: "hidden" })
      await search.fill("local-daemon")
      await oldMachines.first().waitFor()
      assert.equal(await oldMachines.count(), 1)
      await page.keyboard.press("Escape")
      sandbox.providers[1].status = "offline"
      sandbox.environments[1].status = "offline"
      sandbox.providers[1].last_seen_at = new Date().toISOString()
      sandbox.providers[2].display_name = "local-daemon"
      sandbox.providers[2].last_seen_at = "unknown"
      await openMachines()
      await oldMachines.nth(1).waitFor()
      await page.keyboard.press("Escape")
    } else if (scenario === "sandbox-refresh") {
      await sandboxPicker.filter({ hasText: "Device" }).waitFor()
      const deliveryWarning = /Delivering Sandbox results|Sandbox result delivery|Result pending confirmation/i
      const composerWarnings = await page.getByText(deliveryWarning).count()
      await Promise.all([
        page.waitForResponse(response => response.url().endsWith("/sandbox/environments")),
        sandboxPicker.click(),
      ])
      const environmentOption = page.getByRole("option", { name: /Device/ })
      await environmentOption.waitFor()
      assert.deepEqual({
        composer: composerWarnings,
        environment: await environmentOption.getByText(deliveryWarning).count(),
      }, { composer: 0, environment: 0 }, "device-wide result delivery metrics do not appear in the conversation")
      await page.keyboard.press("Escape")
      let release, started
      const gate = new Promise(resolve => { release = resolve })
      const pending = new Promise(resolve => { started = resolve })
      nextSandbox = { gate, started, status: 503 }
      await sandboxPicker.click(); await pending; await page.keyboard.press("Escape")
      await send("send while a healthy snapshot refreshes")
      await wait(() => sends.length === 1, "pending background refresh must not revoke the successful snapshot")
      assert.equal(sends[0].sandbox.environment_id, "environment")
      release()
      await page.waitForTimeout(100)
      await send("send after transient refresh failure")
      await wait(() => sends.length === 2, "transient directory failure retains prior healthy snapshot")
      nextSandbox = { status: 403 }
      await sandboxPicker.click()
      await page.getByRole("alert").filter({ hasText: "Could not load environments" }).waitFor()
      await page.keyboard.press("Escape")
      await send("denied directory")
      assert.equal(sends.length, 2, "403 revokes the directory snapshot instead of retaining it")
      nextSandbox = { empty: true }
      await sandboxPicker.click()
      await page.getByRole("option", { name: /The selected environment is unavailable/ }).waitFor()
      await page.keyboard.press("Escape")
      await send("confirmed missing environment")
      assert.equal(sends.length, 2)
      await page.getByText("The selected environment is unavailable. Choose another environment.", { exact: true }).last().waitFor()
    } else if (scenario.endsWith("-malformed")) {
      const model = scenario === "model-malformed"
      const picker = model ? modelPicker : sandboxPicker
      const failure = model ? "Could not load models" : "Could not load environments"
      const unconfirmed = model ? "Selected model not yet confirmed" : "Selected environment not yet confirmed"
      const label = model ? "Model One" : "Device"
      await picker.filter({ hasText: unconfirmed }).waitFor()
      await send("draft survives invalid initial catalog")
      assert.equal(sends.length, 0, "a malformed initial catalog is unknown, not confirmed empty")
      assert.equal(await page.locator("textarea").inputValue(), "draft survives invalid initial catalog")
      // Opening the menu retries the initial malformed response using the same resource.
      await (model ? openModelList() : picker.click())
      await page.getByRole("option", { name: new RegExp(label) }).waitFor()
      await page.keyboard.press("Escape")
      if (model) await page.keyboard.press("Escape")
      await page.locator("textarea").fill("draft survives malformed refresh")
      const invalidBodies = model ? [
        {}, null, { profiles: {} }, { profiles: [null] },
        { profiles: [{ id: {}, display_name: "Broken" }] },
        { profiles: [{ id: "model-one", display_name: {} }] },
        { profiles: [{ id: "model-one", display_name: "Model One", service: { id: {}, name: "Broken", scope: "personal" } }] },
        { profiles: [{ id: "model-one", display_name: "Model One", reasoning: { efforts: {} } }] },
      ] : [
        { environments: [] }, null, { providers: {}, environments: [] },
        { providers: [], environments: {} }, { providers: [null], environments: [] },
        { providers: [], environments: [null] },
        { providers: [{ ...sandbox.providers[0], display_name: {} }], environments: sandbox.environments },
        { providers: sandbox.providers, environments: [{ ...sandbox.environments[0], environment_id: {} }] },
      ]
      for (const body of invalidBodies) {
        if (model) nextModels = { body }
        else nextSandbox = { body }
        await Promise.all([
          page.waitForResponse(response => response.url().includes(model ? "/models/profiles" : "/sandbox/environments")),
          model ? openModelList() : picker.click(),
        ])
        await page.getByRole("alert").filter({ hasText: failure }).waitFor()
        await page.getByRole("option", { name: new RegExp(label) }).waitFor()
        await page.keyboard.press("Escape")
        if (model) await page.keyboard.press("Escape")
        assert.equal(await page.locator("textarea").inputValue(), "draft survives malformed refresh")
        await picker.filter({ hasText: label }).waitFor()
        assert.equal(await page.getByText("Unable to open this page", { exact: true }).count(), 0)
      }
      await send("validated snapshot still works after invalid refreshes")
      await wait(() => sends.length === 1, "last valid snapshot remains usable")
      assert.equal(sends[0].model_profile_id, "model-one")
      if (!model) assert.equal(sends[0].sandbox.environment_id, "environment")
    } else if (scenario === "session-during-load") {
      await wait(() => Boolean(releaseModels), "old session catalog is held")
      await page.evaluate(() => {
        localStorage.setItem("ineffable.auth.session_id", "new-catalog-session")
        localStorage.setItem("ineffable.auth.access_token", "new-catalog-token")
        window.dispatchEvent(new StorageEvent("storage", { key: "ineffable.auth.access_token" }))
      })
      await page.waitForFunction(() => document.querySelector("[data-session]")?.textContent === "new-catalog-session")
      await openModelList()
      await page.getByRole("option", { name: /New Session Model/ }).waitFor()
      releaseModels()
      await page.waitForTimeout(100)
      assert.equal(await page.getByRole("option", { name: /Model One/ }).count(), 0, "a late old-session catalog cannot repopulate the current picker")
      assert.equal(await page.getByRole("option", { name: /New Session Model/ }).count(), 1)
    } else {
      await wait(() => Boolean(releaseModels), "first catalog is held")
      await page.getByRole("button", { name: "Select other", exact: true }).click()
      await page.waitForFunction(() => document.querySelector("[data-selection]")?.textContent === "other")
      releaseModels()
      await modelPicker.filter({ hasText: "Model Two" }).waitFor()
      await send("selection stays with the current conversation")
      await wait(() => sends.length === 1, "current selection can send")
      assert.equal(sends[0].conversation_id, "other")
      assert.equal(sends[0].model_profile_id, "model-two")
    }
    assert.deepEqual(errors, [])
    console.log(`${scenario}: actual Sidebar catalog and send checks passed`)
    await page.close()
  }
} finally { await browser?.close(); await server.close() }
