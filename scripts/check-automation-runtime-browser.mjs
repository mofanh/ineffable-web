import { editRuleFromCardAndList } from "./workbench-automation-live.mjs"
import { verifyAutomationEdits } from "./workbench-automation-editing.mjs"
import assert from "node:assert/strict"
import { existsSync } from "node:fs"
import { chromium } from "playwright-core"
import { createServer } from "vite"
import { installShellFixture } from "./shell-performance-fixture.mjs"
const executablePath = [process.env.CHROME_PATH, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/chromium"].find((p) => p && existsSync(p))
assert.ok(executablePath)
const server = await createServer({ root: process.cwd(), logLevel: "error", server: { host: "127.0.0.1", port: 0 } })
let browser

async function chooseModel(page, name) {
  await page.getByRole("button", { name: /^Choose a model:/ }).click()
  const picker = page.getByRole("dialog", { name: "Choose a model", exact: true })
  await picker.getByRole("button", { name: /^Model / }).click()
  await picker.getByRole("option", { name, exact: true }).click()
}

try {
  await server.listen()
  browser = await chromium.launch({ executablePath, headless: true })
  const page = await browser.newPage()
  const errors = []
  page.on("pageerror", (error) => errors.push(error.message))
  let saved
  const calls = []
  await page.route("**/gateway/v1/**", async (route) => {
    const request = route.request()
    calls.push(request.url())
    let body = {}
    if (request.url().includes("models/profiles")) body = { profiles: [{ id: "model-a", display_name: "Model A" }, { id: "model-b", display_name: "Model B" }] }
    else if (request.url().includes("workspaces/list")) body = { workspaces: [{ id: "workspace-a", name: "Workspace A" }, { id: "workspace-b", name: "Workspace B" }] }
    else if (request.url().includes("capability-exposure/policy")) body = { capability_exposure_policy: { policy: { allowed_modes: ["smart", "clean", "full", "custom"], exposure_budget: { max_count: 12 } } } }
    else if (request.url().includes("sandbox/environments")) {
      const scope = request.headers()["x-tenant-id"]
      const suffix = scope === "workspace-b" ? "b" : "a"
      body = { providers: [{ provider_id: "provider", status: "online", display_name: `Sandbox ${suffix.toUpperCase()}` }], environments: [{ environment_id: `sandbox-${suffix}`, provider_id: "provider", status: "ready" }] }
    } else if (request.url().includes("capability-catalog")) {
      assert.equal(request.headers()["x-tenant-id"], new URL(request.url()).searchParams.get("sandbox_environment_id") === "sandbox-a" ? "workspace-a" : "workspace-b")
      body = { items: Array.from({ length: 20 }, (_, i) => ({ key: { provider_id: "backend", capability_id: `tool-${i}` }, name: `Tool ${i}`, family: "workspace.files", provider_name: "Backend", model_tool_name: `tool_${i}`, description: "Test tool" })) }
    } else if (request.method() === "PATCH") { saved = request.postDataJSON(); body = { automation: {} } }
    await route.fulfill({ json: body })
  })
  await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/scripts/automation-runtime-fixture.html`)
  await page.getByText("Model A", { exact: true }).waitFor()
  await page.getByText("Sandbox A", { exact: true }).waitFor()
  await Promise.all([page.waitForResponse((r) => r.request().method() === "PATCH"), page.getByRole("button", { name: "Save fixture" }).click()])
  assert.equal(saved.runtime_config.capability_exposure.custom.capabilities.length, 20)
  assert.deepEqual(saved.runtime_config.capability_exposure.custom.discovery_scope, { kind: "disabled" })
  await chooseModel(page, "Model B")
  await page.getByText("Workspace A", { exact: true }).click()
  await page.getByRole("option", { name: "Workspace B" }).click()
  const current = JSON.parse(await page.locator("[data-config]").textContent())
  assert.equal(current.model_profile_id, "model-b")
  assert.equal(current.workspace_id, "workspace-b")
  assert.equal(current.sandbox, null)
  assert.equal(current.capability_exposure.custom.capabilities.length, 20)
  assert.ok(calls.length < 20, "configuration rerenders must not cause request loops")
  assert.deepEqual(errors, [])
  // Saves lock the editor; new and existing targets share the ordinary create API.
  const editorPage = await browser.newPage()
  editorPage.on("pageerror", (error) => console.error(error.message))
  await editorPage.addInitScript(() => {
    localStorage.setItem("ineffable.auth.access_token", "test-token")
    localStorage.setItem("ineffable.auth.session_id", "test-session")
    localStorage.setItem("ineffable.auth.access_expires_at", String(Date.now() / 1000 + 3600))
  })
  const config = saved.runtime_config
  const automations = ["A", "B"].map((name) => ({ id: name, revision: 1, name, message: "Task", conversation_id: "conversation-a", status: "active", trigger_kind: "manual", trigger_spec: {}, runtime_config: config }))
  const creations=[]
  let createFailure = null
  let createAttempts = 0
  let releaseSave
  let saveStarted = false
  let uncertainToggle = false, runAttempts = 0
  const historyReads = []
  const failedRun = { id: "failed-run", automation_id: "A", user_id: "actor", conversation_id: "conversation-a", status: "failed", error: "Workspace access was revoked", created_at: "2026-10-03T00:00:00Z" }
  const earlierRun = { ...failedRun, id: "earlier-run", error: null, status: "completed", created_at: "2026-10-02T00:00:00Z" }
  await editorPage.route("**/gateway/v1/**", async (route) => {
    const url = route.request().url()
    let body = {}
    if (url.endsWith("/automations") && route.request().method() === "POST") {
      createAttempts++
      if (createFailure === "validation") return route.fulfill({status:400,json:{error:"Invalid timezone"}})
      if (createFailure === "network") return route.abort("failed")
      const payload=route.request().postDataJSON();creations.push(payload)
      body={automation:{id:`new-${creations.length}`,...payload,conversation_id:payload.conversation_id??"created-conversation",status:"active"}}
      automations.push(body.automation)
    }
    else if (url.endsWith("/run") && route.request().method() === "POST") {
      runAttempts++
      if (runAttempts === 1) return route.abort("failed")
      body = { conversation_id: "conversation-a", input_receipt: { status: "queued" } }
    } else if (route.request().method() === "PATCH") {
      if (uncertainToggle) {
        assert.equal(route.request().postDataJSON().expected_revision, automations[0].revision)
        automations[0].status = "inactive"
        return route.abort("failed")
      }
      saveStarted = true
      await new Promise((resolve) => { releaseSave = resolve })
      body = { automation: automations[0] }
    } else if (url.includes("auth/me")) body = { user: { id: "actor", display_name: "Actor" }, workspaces: [] }
    else if (url.endsWith("/runs")) {
      const id = new URL(url).pathname.split("/").at(-2)
      historyReads.push(id)
      body = { runs: id === "A" ? [failedRun, earlierRun] : runAttempts > 1 ? [{ ...earlierRun, id: "manual-b", automation_id: "B", status: "queued" }] : [] }
    } else if (new URL(url).pathname.endsWith("/automations")) {
      assert.equal(new URL(url).searchParams.get("recent_run_limit"), "1", "overview requests only one recent run per task")
      body = { automations, runs: [failedRun] }
    }
    else if (url.includes("conversations/list")) body = { conversations: [{id:"conversation-a",title:"Existing conversation"}] }
    else if (url.includes("models/profiles")) body = { profiles: [{ id: "model-a", display_name: "Model A" }] }
    else if (url.includes("workspaces/list")) body = { workspaces: [] }
    else if (url.includes("sandbox/environments")) body = {
      providers: [{ provider_id: "provider", status: "online", display_name: "Sandbox A" }],
      environments: [{ environment_id: "sandbox-a", provider_id: "provider", status: "ready" }],
    }
    else if (url.includes("capability-catalog")) body = { items: [] }
    else if (url.includes("capability-exposure/policy")) body = { capability_exposure_policy: { policy: { allowed_modes: ["smart", "custom"], exposure_budget: { max_count: 12 } } } }
    await route.fulfill({ json: body })
  })
  await editorPage.goto(`http://127.0.0.1:${server.httpServer.address().port}/scripts/automation-runtime-fixture.html?page`)
  const list = editorPage.locator('[data-slot="automation-list"]')
  const rowA = list.locator('[data-slot="automation-item"]').filter({ has: editorPage.getByRole("button", { name: "A", exact: true }) })
  const rowB = list.locator('[data-slot="automation-item"]').filter({ has: editorPage.getByRole("button", { name: "B", exact: true }) })
  await rowA.getByText("Last run failed", { exact: true }).waitFor()
  assert.equal(await list.locator('[data-slot="automation-run"]').count(), 0, "closed tasks do not render run histories")
  assert.deepEqual(historyReads, [], "the overview never fetches per-task history")
  const status = editorPage.getByRole("group", { name: "Task status" })
  await status.getByRole("button", { name: "Paused", exact: true }).click()
  await editorPage.getByText("No paused tasks", { exact: true }).waitFor()
  await status.getByRole("button", { name: "Enabled", exact: true }).click()
  await rowB.waitFor()
  const search = editorPage.getByPlaceholder("Search by task name or instruction")
  await search.fill("Missing task")
  await editorPage.getByText("No matching tasks", { exact: true }).waitFor()
  await search.fill("  ")
  await status.getByRole("button", { name: "All", exact: true }).click()
  await rowA.getByRole("button", { name: "A", exact: true }).click()
  await rowA.getByRole("button", { name: "Run records", exact: true }).click()
  await rowA.getByText("Workspace access was revoked", { exact: true }).waitFor()
  assert.deepEqual(historyReads, ["A"])
  assert.equal(await rowA.locator('[data-slot="automation-run"]').count(), 2)
  assert.equal(await rowA.getByRole("button", { name: "View conversation", exact: true }).count(), 2)
  await Promise.all([
    editorPage.waitForResponse(response => response.url().endsWith("/automations/A/runs")),
    editorPage.getByRole("button", { name: "Refresh automations", exact: true }).click(),
  ])
  assert.deepEqual(historyReads, ["A", "A"], "refresh revalidates only the open run history")
  await rowA.getByRole("button", { name: "Rule", exact: true }).click()
  await rowA.getByText("Model A", { exact: true }).waitFor()
  await rowA.getByText("Sandbox A", { exact: true }).waitFor()
  assert.equal(await rowA.getByRole("button", { name: "Runtime configuration", exact: true }).count(), 0)
  await rowA.getByRole("button", { name: "Task actions", exact: true }).click()
  await editorPage.getByRole("menuitem", { name: "Edit", exact: true }).click()
  await editorPage.locator("#automation-name").fill("A changed")
  await editorPage.locator('button[type="submit"][form="automation-edit-form"]').click()
  await editorPage.waitForFunction(() => document.querySelector('button[form="automation-edit-form"]')?.disabled === true)
  assert.ok(saveStarted)
  assert.equal(await editorPage.getByRole("button", {name:"Cancel",exact:true}).isDisabled(),true)
  const response = editorPage.waitForResponse((r) => r.request().method() === "PATCH")
  releaseSave()
  await response
  await editorPage.getByRole("dialog",{name:/^(Edit|Create) automation$/}).waitFor({state:"hidden"})
  await rowB.getByRole("button", { name: "B", exact: true }).click()
  const rowBMenu = rowB.getByRole("button", { name: "Task actions", exact: true })
  await rowBMenu.click()
  await editorPage.getByRole("menuitem", { name: "Edit", exact: true }).click()
  await editorPage.locator("#automation-name").fill("B draft")
  assert.equal(await editorPage.locator("#automation-name").inputValue(),"B draft")
  await editorPage.keyboard.press("Escape")
  await rowBMenu.and(editorPage.locator(":focus")).waitFor()
  await rowBMenu.press("Enter")
  await editorPage.getByRole("menuitem", { name: "Edit", exact: true }).press("Enter")
  await editorPage.getByRole("dialog", { name: "Edit automation" }).waitFor()
  await editorPage.keyboard.press("Escape")
  await editorPage.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Task actions")
  assert.equal(await rowBMenu.evaluate(el => document.activeElement === el), true)
  for (const existing of [false,true]) {
    await editorPage.getByRole("button",{name:"Create automation",exact:true}).click()
    await editorPage.locator("#automation-name").fill(existing?"Existing target":"New target")
    await editorPage.locator("#automation-message").fill("Read history and save notes in Workspace")
    if(existing) {
      await editorPage.getByRole("combobox").filter({hasText:"Create a new conversation"}).click()
      await editorPage.getByRole("option",{name:"Existing conversation",exact:true}).click()
    }
    await chooseModel(editorPage, "Model A")
    await Promise.all([editorPage.waitForResponse(r=>r.url().endsWith("/automations")&&r.request().method()==="POST"),editorPage.locator('button[form="automation-edit-form"]').click()])
    await editorPage.getByRole("dialog",{name:/^(Edit|Create) automation$/}).waitFor({state:"hidden"})
    assert.equal(creations.at(-1).conversation_id,existing?"conversation-a":undefined)
    assert.equal(creations.at(-1).runtime_config.model_profile_id,"model-a")
  }
  assert.equal(creations.length,2)
  for (const failure of ["validation", "network"]) {
    await editorPage.getByRole("button",{name:"Create automation",exact:true}).click()
    await editorPage.locator("#automation-name").fill("Keep my draft")
    await editorPage.locator("#automation-message").fill("Read history")
    await chooseModel(editorPage, "Model A")
    createFailure = failure
    const save = editorPage.locator('button[form="automation-edit-form"]')
    await save.click()
    await editorPage.getByRole("button",{name:"Cancel",exact:true}).waitFor()
    await editorPage.waitForFunction(() => ![...document.querySelectorAll("button")].find(b => b.textContent === "Cancel")?.disabled)
    assert.equal(await editorPage.locator("#automation-name").inputValue(),"Keep my draft")
    assert.equal(await save.isDisabled(),failure === "network")
    if (failure === "validation") {
      createFailure = null
      await editorPage.locator("#automation-name").fill("Corrected draft")
      await save.click()
      await editorPage.getByRole("dialog",{name:"Create automation",exact:true}).waitFor({state:"hidden"})
      assert.equal(creations.at(-1).name,"Corrected draft")
    } else {
      assert.equal(createAttempts,5,"a lost response must not cause an automatic create retry")
      await editorPage.getByRole("button",{name:"Cancel",exact:true}).click()
    }
  }
  uncertainToggle = true
  await rowA.getByRole("button", { name: "Task actions", exact: true }).click()
  await editorPage.getByRole("menuitem", { name: "Pause", exact: true }).click()
  await editorPage.getByText("The request result is not confirmed. Refresh and verify before acting again.", { exact: false }).waitFor()
  await editorPage.getByRole("button", { name: "Refresh automations", exact: true }).click()
  await rowA.getByText("Paused", { exact: true }).waitFor()
  assert.equal(await rowA.getByRole("button", { name: "Run now", exact: true }).count(), 0, "paused tasks show the enable action without a disabled quick run")
  await status.getByRole("button", { name: "Paused", exact: true }).click()
  assert.equal(await rowB.count(), 0)
  await rowA.getByRole("button", { name: "Task actions", exact: true }).click()
  assert.equal(await editorPage.getByRole("menuitem", { name: "Enable", exact: true }).isEnabled(), true)
  await editorPage.keyboard.press("Escape")
  await status.getByRole("button", { name: "All", exact: true }).click()
  await rowB.getByRole("button", { name: "Run now", exact: true }).click()
  const actionError = editorPage.getByText("Operation failed", { exact: true })
  await actionError.waitFor()
  await editorPage.getByRole("button", { name: "Verify result", exact: true }).click()
  await editorPage.getByRole("alertdialog").getByRole("button", { name: "Confirm", exact: true }).click()
  assert.equal(runAttempts, 1, "verifying must never replay an unknown run request")
  await rowB.getByRole("button", { name: "Run records", exact: true }).click()
  await rowB.getByText("No runs yet", { exact: true }).waitFor()
  await rowB.getByRole("button", { name: "Run now", exact: true }).click()
  await rowB.locator('[data-slot="automation-run"]').getByText("Queued", { exact: true }).waitFor()
  await actionError.waitFor({ state: "hidden" })
  await editorPage.getByText("Follow queue and execution progress in the linked conversation.", { exact: false }).waitFor()
  assert.equal(await editorPage.getByText("Automation started", { exact: true }).count(), 0)
  await editorPage.close()
  // Exercise actual mobile page contents, including translated actions and long
  // unbroken identifiers; an outer card clipping overflow is not sufficient.
  for (const language of ["en-US", "zh-CN"]) for (const width of [320, 390, 600, 767, 1440]) {
    const touch = width < 768
    const height = width === 767 ? 390 : 844
    const mobile = await browser.newPage({ viewport: { width, height }, locale: language, isMobile: touch, hasTouch: touch })
    const docked = width >= 1024
    const mobileFixture = await installShellFixture(mobile, docked, { leftOpen: false })
    await mobile.addInitScript(language => {
      localStorage.setItem("ineffable.ui.language", language)
    }, language)
    const longName = "WorkspaceAutomationWithLongUnbrokenName".repeat(3)
    const runs = ["completed", "failed"].map(status => ({ id: status, automation_id: "mobile", conversation_id: "conversation", status, created_at: "2026-10-30T08:00:00Z", ...(status === "failed" ? { error: "WorkspaceAccessWasRevokedByOwner".repeat(5) } : {}) }))
    if (width === 390) {
      runs.push(...Array.from({ length: 12 }, (_, index) => ({ ...runs[0], id: `older-${index}` })))
    }
    await mobile.route(url => url.pathname === "/gateway/v1/automations", route => {
      assert.equal(route.request().method(), "GET", "mobile layout checks must not mutate automation data")
      return route.fulfill({ json: {
        automations: [{ id: "mobile", name: longName, message: "LongTaskInstructions".repeat(20), conversation_id: "LongConversationIdentifier".repeat(3), status: "active", trigger_kind: "interval", trigger_spec: { interval_minutes: 60 }, next_run_at: "2026-10-30T08:00:00Z", runtime_config: { model_profile_id: "LongModelIdentifier".repeat(4), workspace_id: null, sandbox: null, capability_exposure: { mode: "smart" } } }],
        runs: runs.slice(0, 1),
      } })
    })
    await mobile.route("**/gateway/v1/automations/mobile/runs", route => route.fulfill({ json: { runs } }))
    await mobile.route("**/gateway/v1/workspaces/list", route => route.fulfill({ json: { workspaces: [] } }))
    let resolvePage
    const testLoadingFocus = width === 390 && language === "en-US"
    if (testLoadingFocus) {
      const loading = new Promise(resolve => { resolvePage = resolve })
      await mobile.route(url => url.pathname === "/src/pages/agent-products/automation-page.tsx", async route => {
        await loading
        await route.continue()
      })
    }
    await mobile.goto(`http://127.0.0.1:${server.httpServer.address().port}/automation`, { waitUntil: "commit" })
    const surface = mobile.locator('[data-slot="resource-workbench"]')
    const header = surface.locator('[data-slot="app-page-header"]')
    const navigation = surface.locator('[data-slot="workbench-page-navigation"]')
    const opener = navigation.locator('[data-sidebar-opener]')
    if (testLoadingFocus) {
      await surface.getByRole("status", { name: "Loading page", exact: true }).waitFor()
      await opener.press("Enter")
      await mobile.getByRole("dialog").waitFor()
      resolvePage()
    }
    const item = mobile.locator('[data-slot="automation-item"]')
    await item.getByText(longName, { exact: true }).waitFor()
    if (testLoadingFocus) {
      await mobile.keyboard.press("Escape")
      await mobile.getByRole("dialog").waitFor({ state: "hidden" })
      await opener.and(mobile.locator(":focus")).waitFor()
    }
    await mobile.waitForLoadState("networkidle")
    await mobile.evaluate(() => document.fonts.ready)
    const title = language === "zh-CN" ? "自动任务" : "Automation"
    const heading = header.getByRole("heading", { name: title, level: 1, exact: true })
    assert.equal(await heading.count(), 1)
    assert.equal(await surface.getByText(title, { exact: true }).count(), 1, "only the page heading names the current page")
    const createTitle = language === "zh-CN" ? "新建自动任务" : "Create automation"
    const create = header.getByRole("button", { name: createTitle, exact: true })
    assert.equal(await create.count(), 1)
    assert.equal(await opener.count(), touch ? 1 : 0)
    if (touch) {
      const [entry, titleBox, createBox] = await Promise.all([opener.boundingBox(), heading.boundingBox(), create.boundingBox()])
      assert.ok(entry.x < 16 && entry.y < 12 && entry.width >= 44 && entry.height >= 44, "the drawer control is a touch target at the top left")
      assert.ok(createBox.y >= titleBox.y - 1 && createBox.y < titleBox.y + titleBox.height, "creation is in the mobile title row")
      await create.tap()
      const editor = mobile.getByRole("dialog", { name: createTitle, exact: true })
      const close = editor.getByRole("button", { name: language === "zh-CN" ? "关闭" : "Close", exact: true })
      const body = editor.locator('[data-slot="app-dialog-body"]')
      const save = editor.getByRole("button", { name: language === "zh-CN" ? "保存任务" : "Save automation", exact: true })
      await close.and(mobile.locator(":focus")).waitFor()
      const bounds = await editor.boundingBox()
      assert.ok(Math.abs(bounds.x) <= 1 && Math.abs(bounds.y) <= 1 && Math.abs(bounds.width - width) <= 1 && Math.abs(bounds.height - height) <= 1, "the mobile editor fills the viewport")
      await body.evaluate(el => { el.scrollTop = el.scrollHeight })
      assert.ok(await body.evaluate(el => el.scrollTop > 0), "the form scrolls within the editor")
      const saveBounds = await save.boundingBox()
      assert.ok(saveBounds.y + saveBounds.height <= height + 1 && saveBounds.height >= 44, "the save action stays in reach")
      await close.tap()
      await editor.waitFor({ state: "hidden" })
      await create.and(mobile.locator(":focus")).waitFor()
      assert.equal(await item.getByRole("button", { name: language === "zh-CN" ? "立即运行" : "Run now", exact: true }).count(), 0)
      const actions = item.getByRole("button", { name: language === "zh-CN" ? "任务操作" : "Task actions", exact: true })
      await actions.tap()
      await mobile.getByRole("menuitem", { name: language === "zh-CN" ? "立即运行" : "Run now", exact: true }).waitFor()
      await mobile.getByRole("menuitem", { name: language === "zh-CN" ? "编辑" : "Edit", exact: true }).tap()
      const editing = mobile.getByRole("dialog", { name: language === "zh-CN" ? "编辑自动任务" : "Edit automation", exact: true })
      await editing.getByRole("button", { name: language === "zh-CN" ? "取消" : "Cancel", exact: true }).tap()
      await editing.waitFor({ state: "hidden" })
      await actions.and(mobile.locator(":focus")).waitFor()
    }
    assert.equal(await mobile.locator('[data-slot="chat-workbench"]').isVisible(), false, "global automation route hides, but retains, conversation")
    assert.equal(await mobile.getByRole("button", { name: language === "zh-CN" ? "返回会话与资源" : "Show conversation and resource", exact: true }).count(), 0, "global pages do not expose contextual split controls")
    if (docked) {
      const pageWidth = await mobile.locator('[data-slot="resource-workbench"]').evaluate(element => element.getBoundingClientRect().width)
      assert.ok(pageWidth > 1000, "desktop automation uses the global content surface, not a narrow contextual panel")
    }
    const tooling = mobile.locator('[data-slot="automation-toolbar"]')
    assert.equal(await tooling.locator("input").count(), 1, "the same search input serves all widths")
    const checkRow = () => item.evaluate((element) => element.scrollWidth <= element.clientWidth + 1)
    assert.equal(await checkRow(), true, "collapsed task fits the content width")
    await item.getByRole("button", { name: longName, exact: true }).click()
    assert.equal(await checkRow(), true, "expanded rule fits the content width")
    assert.equal(await item.getByText(longName, { exact: true }).evaluate(el => getComputedStyle(el).textOverflow), "clip", "expanded task names wrap instead of being truncated")
    await item.getByRole("button", { name: language === "zh-CN" ? "运行记录" : "Run records", exact: true }).click()
    await item.locator('[data-slot="automation-run"]').nth(1).waitFor()
    assert.equal(await item.locator('[data-slot="automation-run"]').count(), runs.length, "all run records remain available")
    assert.ok(await item.evaluate(element => {
      const box = element.getBoundingClientRect()
      return element.scrollWidth <= element.clientWidth + 1 && [...element.querySelectorAll('button, [data-slot="badge"]')].filter(control => control.checkVisibility()).every(control => {
        const bounds = control.getBoundingClientRect()
        return bounds.width > 0 && bounds.left >= box.left && bounds.right <= box.right + 1
      })
    }), "task actions, runtime configuration and run statuses fit the card")
    assert.ok(await mobile.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), "automation page fits the phone viewport")
    if (width === 390) {
      await item.locator('[data-slot="automation-run"]').last().scrollIntoViewIfNeeded()
      assert.ok(await surface.locator('[data-slot="app-page-scroll"]').evaluate(el => el.scrollTop > 0), "the long history scrolls within the page")
      assert.ok(await opener.evaluate(el => {
        const bounds = el.getBoundingClientRect()
        return bounds.top >= 0 && bounds.bottom <= innerHeight
      }), "navigation remains visible while reading the history")
      await opener.press("Enter")
      await mobile.getByRole("dialog").waitFor()
      await mobile.keyboard.press("Escape")
      await mobile.getByRole("dialog").waitFor({ state: "hidden" })
      await opener.and(mobile.locator(":focus")).waitFor()
      const historyLength = await mobile.evaluate(() => history.length)
      await opener.tap()
      await mobile.getByRole("dialog").getByRole("button", { name: title, exact: true }).tap()
      await mobile.getByRole("dialog").waitFor({ state: "hidden" })
      assert.equal(await mobile.evaluate(() => history.length), historyLength, "reselecting the current page does not add a history entry")
      await navigation.getByRole("button", { name: language === "zh-CN" ? "返回会话" : "Return to conversation", exact: true }).tap()
      await mobile.locator('[data-slot="chat-workbench"]').waitFor()
    }
    assert.deepEqual(mobileFixture.errors, [])
    assert.deepEqual(mobileFixture.unexpected, [])
    console.log(`PASS automation layout: ${language} ${width}px`)
    await mobile.close()
  }
  const workbench = await browser.newPage({ viewport: { width: 1560, height: 900 }, timezoneId: "Asia/Shanghai" })
  const shell = await installShellFixture(workbench, false)
  const conversation = { id: "aa000000-0000-4000-8000-000000000001", title: "Schedule conversation" }
  const initialRule = { id: "bb000000-0000-4000-8000-000000000001", conversation_id: conversation.id, revision: 3,
    name: "Weekday summary", message: "Write my summary", status: "active", trigger_kind: "interval",
    trigger_spec: { interval_minutes: 60 }, runtime_config: config }
  const at = "2026-11-24T06:10:00Z"
  const run = { id: "occurrence", conversation_id: conversation.id, automation_id: initialRule.id, status: "completed", created_at: at }
  const input = { message_id: "scheduled", conversation_id: conversation.id, phase: "accepted", kind: "pre_input",
    automation_source: { automation_id: initialRule.id, occurrence_id: run.id, name: initialRule.name } }
  const messages = [{ id: input.message_id, conversation_id: conversation.id, message_seq: 1, canonical_seq: 1, timeline_seq: 1,
    timeline_unit_id: "message:scheduled", created_at: at, role: "user", message_type: "input", content: initialRule.message, metadata_json: { input_progress: input } }]
  await workbench.route("**/gateway/v1/conversations/list*", route => route.fulfill({ json: { conversations: [conversation] } }))
  await workbench.route("**/gateway/v1/conversations/get?*", route => route.fulfill({ json: conversation }))
  await workbench.route(url => ["/gateway/v1/conversations/messages", "/workbench/v1/session/history"].includes(url.pathname),
    route => route.fulfill({ json: { messages, page: { has_older: false } } }))
  await verifyAutomationEdits(workbench, "http://127.0.0.1:" + server.httpServer.address().port, initialRule, run, editRuleFromCardAndList)
  assert.deepEqual(shell.errors, [])
  await workbench.close()
  console.log("automation runtime browser checks passed")
} finally { await browser?.close(); await server.close() }
