// Exercise the built DSH client against a disposable Gateway and a caller-authorized test environment.
import assert from "node:assert/strict"
import { existsSync } from "node:fs"
import { randomUUID } from "node:crypto"
import { chromium } from "playwright-core"

const origin = new URL(process.env.WORKBENCH_SMOKE_URL).origin
const chrome = [
  process.env.CHROME_PATH,
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/chromium",
].find((p) => p && existsSync(p))
const browser = await chromium.launch({ executablePath: chrome, headless: true })
try {
  async function login(account) {
    const page = await browser.newPage({ viewport: { width: 1540, height: 980 } })
    await page.addInitScript(() => localStorage.setItem("ineffable.ui.language", "en-US"))
    await page.goto(origin + "/login")
    await page.locator("input[type=email]").fill(process.env["WORKBENCH_SMOKE_" + account + "_EMAIL"])
    await page.locator("input[type=password]").fill(process.env["WORKBENCH_SMOKE_" + account + "_PASSWORD"])
    const pending = page.waitForResponse((r) => r.url().endsWith("/gateway/v1/auth/login"))
    await page.locator("button[type=submit]").click()
    const { tokens } = await (await pending).json()
    await page.locator("[data-slot=dsh-workbench] [data-shell-bottom]").waitFor({ state: "attached" })
    return { page, headers: { authorization: "Bearer " + tokens.access_token } }
  }
  const a = await login("OWNER"),
    other = await login("OTHER")
  const page = a.page,
    endpoint = (path) => origin + "/gateway/v1/" + path
  const request = (account, path, method = "GET", data) =>
    account.page.request.fetch(endpoint(path), {
      method,
      data,
      headers: {
        ...account.headers,
        ...(path === "conversations/send" ? { "Idempotency-Key": randomUUID() } : {}),
      },
    })
  await page.getByRole("button", { name: "Plugins", exact: true }).click()
  const plugins = page.getByRole("main").filter({ has: page.getByRole("heading", { name: "Plugins", exact: true }) })
  const subagentLink = plugins.getByRole("link", { name: /^Subagents/ })
  await subagentLink.waitFor()
  assert.equal(await plugins.getByRole("link", { name: /^(Subagents|Web search and fetch|Agent loop|Sandbox and terminal)/ }).count(), 4)
  await subagentLink.click()
  const sub = page.getByRole("main").filter({ has: page.getByRole("heading", { name: "Subagents", exact: true }) })
  const prior = await (await request(a, "plugins/builtins")).json()
  const otherPrior = await (await request(other, "plugins/builtins")).json()
  const limit = prior.subagent.max_concurrency === 1
    ? prior.deployment.subagent_concurrency > 1 ? 2 : null
    : 1
  const write = page.waitForResponse(
    (r) => r.url().endsWith("/plugins/builtins/subagents") && r.request().method() === "PUT",
  )
  await sub.getByRole("spinbutton", { name: "My concurrency limit" }).fill(limit?.toString() ?? "")
  await sub.getByRole("button", { name: "Save", exact: true }).click()
  const saved = await (await write).json()
  assert.equal(saved.max_concurrency, limit)
  assert.equal(saved.revision, prior.subagent.revision + 1)
  assert.equal(
    (
      await request(a, "plugins/builtins/subagents", "PUT", {
        expected_revision: prior.subagent.revision,
        max_concurrency: null,
      })
    ).status(),
    409,
  )
  assert.deepEqual((await (await request(other, "plugins/builtins")).json()).subagent, otherPrior.subagent)
  assert.ok(Array.isArray((await (await request(a, "plugins/list")).json()).plugins))
  const title = "Activity browser " + randomUUID().slice(0, 7)
  const conv = await (await request(a, "conversations/create", "POST", { title })).json()
  const foreign = await (
    await request(other, "conversations/create", "POST", { title: "Referenced " + randomUUID().slice(0, 5) })
  ).json()
  assert.equal(
    (
      await request(a, "conversations/send", "POST", {
        conversation_id: conv.id,
        content: "[private](conversation://" + foreign.id + ")",
        stream: false,
      })
    ).status(),
    404,
  )
  const env = process.env.WORKBENCH_SMOKE_ENVIRONMENT
  if (!env) throw Error("WORKBENCH_SMOKE_ENVIRONMENT must name an authorized disposable environment")
  const terminal = await (
    await request(a, "conversations/terminal", "POST", { conversation_id: conv.id, environment_id: env })
  ).json()
  assert.ok(terminal.execution_session_id)
  await page.goto(origin + "/chat")
  await page.getByRole("navigation", { name: "Conversations", exact: true }).getByRole("treeitem").filter({ hasText: title }).click()
  const button = page.getByRole("button", { name: "Session panel", exact: true })
  await button.click()
  const panel = page.locator("[data-session-panel]")
  await panel.getByRole("heading", { name: /Background tasks/ }).waitFor()
  const inspection = "**/gateway/v1/sandbox/execution-sessions/" + terminal.execution_session_id
  let resumeInspection
  const paused = new Promise(resolve => { resumeInspection = resolve })
  const started = page.waitForRequest(request => request.url().endsWith("/execution-sessions/" + terminal.execution_session_id))
  await page.route(inspection, async route => { await paused; await route.continue().catch(() => {}) })
  await panel.getByRole("button", { name: "Open in sidebar", exact: true }).first().click()
  await started
  resumeInspection()
  await page.unroute(inspection)

  const tty = page.locator("[data-sidebar-terminal]")
  await tty.locator(".xterm").waitFor({ timeout: 45000 })
  await tty.getByRole("button", { name: "Take control", exact: true }).click()
  const input = tty.locator("textarea.xterm-helper-textarea")
  await page.waitForFunction(() => {
    const el = document.querySelector("[data-sidebar-terminal] textarea.xterm-helper-textarea")
    return el && !el.readOnly
  })
  await page.waitForFunction(
    () =>
      !document.querySelector("[data-sidebar-terminal] [role=status]")?.textContent?.includes("Read only"),
  )
  const originalInput = await input.elementHandle()
  const refreshed = await page.evaluate(async () => {
    const response = await fetch("/gateway/v1/auth/refresh", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ refresh_token: localStorage.getItem("ineffable.auth.refresh_token") }) })
    if (!response.ok) return false
    const { tokens } = await response.json()
    if (tokens.session_id !== localStorage.getItem("ineffable.auth.session_id")) return false
    for (const key of ["access_token", "refresh_token", "access_expires_at", "refresh_expires_at"])
      localStorage.setItem("ineffable.auth." + key, String(tokens[key]))
    window.dispatchEvent(new StorageEvent("storage", { key: "ineffable.auth.access_token" }))
    return true
  })
  assert.ok(refreshed)
  await page.waitForFunction(element => element.isConnected && !element.readOnly, originalInput)
  assert.equal(await input.evaluate((element, previous) => element === previous, originalInput), true)
  a.headers.authorization = "Bearer " + await page.evaluate(() => localStorage.getItem("ineffable.auth.access_token"))
  // Interrupt one observer read at the transport boundary, leaving the original PTY and writer alive.
  const observer = (await login("OWNER")).page
  let interrupted, resumed
  const observerControls = []
  await observer.route("**/gateway/v1/sandbox/execution-requests/file", async route => {
    const op = route.request().postDataJSON()?.operation
    if (op?.operation === "terminal_control") observerControls.push(op.action)
    if (op?.operation === "terminal_read" && op.session_id === terminal.execution_session_id) {
      if (!interrupted) {
        interrupted = op
        return route.fulfill({ status: 503, json: { error: "Test observer interrupted" } })
      }
      resumed ??= op
    }
    return route.continue()
  })
  await observer.goto(origin + "/chat")
  await observer.getByRole("navigation", { name: "Conversations", exact: true }).getByRole("treeitem").filter({ hasText: title }).click()
  await observer.getByRole("button", { name: "Session panel", exact: true }).click()
  await observer.locator("[data-session-panel]").getByRole("button", { name: "Open in sidebar", exact: true }).first().click()
  const observedTerminal = observer.locator("[data-sidebar-terminal]")
  await observedTerminal.getByRole("button", { name: "Reconnect", exact: true }).click()
  await observedTerminal.getByRole("button", { name: "Take control", exact: true }).waitFor()
  assert.equal(resumed?.cursor, interrupted.cursor)
  assert.equal(resumed?.cursor_generation, interrupted.cursor_generation)
  assert.deepEqual(observerControls, [], "recovering output must preserve the other window's writer")
  await observer.close()
  await input.pressSequentially("echo Workbench$((70+2))", { delay: 35 })
  await input.press("Enter")
  let typedOutput = false
  for (let attempt = 0; attempt < 12 && !typedOutput; attempt++) {
    const read = await (
      await request(a, "sandbox/execution-requests/file", "POST", {
        environment_id: env,
        operation: {
          operation: "terminal_read",
          session_id: terminal.execution_session_id,
          cursor: 0,
          max_bytes: 8192,
          yield_time_ms: 200,
        },
      })
    ).json()
    assert.ok(read.execution_session_id)
    for (let poll = 0; poll < 30; poll++) {
      const receipt = await (
        await request(a, "sandbox/execution-sessions/" + read.execution_session_id)
      ).json()
      if (receipt.status === "completed") {
        typedOutput = receipt.metadata_json?.result?.output_tail?.includes("Workbench72") === true
        break
      }
      assert.ok(!["failed", "interrupted"].includes(receipt.status))
      await page.waitForTimeout(200)
    }
  }
  assert.equal(typedOutput, true, "normal xterm keyboard input reached the original shell")
  await page.getByRole("tab", { name: "Trajectory", exact: true }).click()
  await page.locator("[data-slot=conversation-trajectory]").waitFor()
  assert.equal(await page.locator("[data-session-panel]").count(), 0)
  assert.equal(
    (await request(other, "conversations/activity?conversation_id=" + conv.id + "&group=commands")).status(),
    404,
  )
  await page.reload()
  await input.waitFor({ timeout: 45000 })
  await page.waitForFunction(() => {
    const el = document.querySelector("[data-sidebar-terminal] textarea.xterm-helper-textarea")
    return el && !el.readOnly
  })
  await input.pressSequentially("exit 0")
  await input.press("Enter")
  await tty.getByRole("status").filter({ hasText: "Exited (0)" }).waitFor()
  const end = Date.now() + 60000
  let status
  while (Date.now() < end) {
    const rows = await (
      await request(a, "conversations/activity?conversation_id=" + conv.id + "&group=commands")
    ).json()
    status = rows.items?.find((r) => r.id === terminal.execution_session_id)?.status
    if (["interrupted", "exited", "failed"].includes(status)) break
    await page.waitForTimeout(500)
  }
  assert.equal(status, "exited")
  assert.equal(
    (
      await request(a, "plugins/builtins/subagents", "PUT", {
        expected_revision: saved.revision,
        max_concurrency: prior.subagent.max_concurrency,
      })
    ).status(),
    200,
  )
  console.log(
    "DSH built-ins, settings CAS and account isolation, reference denial, session activity, real terminal, refresh and explicit stop passed.",
  )
} finally {
  await browser.close()
}
