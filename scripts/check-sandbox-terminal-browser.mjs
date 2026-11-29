import assert from "node:assert/strict"
import { existsSync } from "node:fs"
import { setTimeout as delay } from "node:timers/promises"
import { chromium } from "playwright-core"
import { preview } from "vite"
import { installShellFixture } from "./shell-performance-fixture.mjs"

const executablePath = [
  process.env.CHROME_PATH, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/chromium",
].find(path => path && existsSync(path))
assert.ok(executablePath)
const server = await preview({ preview: { host: "127.0.0.1", port: 0 } })
const browser = await chromium.launch({ executablePath, headless: true })
const conversation = { id: "a0000000-0000-4000-8000-000000000001", title: "Terminal session" }
const environment = "50000000-0000-4000-8000-000000000001"
const terminals = new Map()
const receipts = new Map()
const requests = []
const reads = []
const launches = []
let reconnectProbe
let deniedTerminal
let launchBarrier
function uuid(index) {
  return "60000000-0000-4000-8000-" + String(index).padStart(12, "0")
}
function terminalSnapshot(terminal, cursor, limit = 16000) {
  const stdout = terminal.output.slice(cursor, cursor + limit)
  return {
    kind: "terminal", status: terminal.status, tty: true, stdout, output_tail: "Preview of the output",
    cursor, next_cursor: cursor + stdout.length, cursor_generation: 1, cursor_gap: false,
    available_bytes: terminal.output.length - cursor, exit_code: terminal.status === "exited" ? 0 : undefined,
  }
}
async function eventually(predicate, message) {
  for (let i = 0; i < 140; i++) {
    if (await predicate()) return
    await delay(75)
  }
  assert.fail(message)
}
try {
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 }, colorScheme: "light" })
  page.setDefaultTimeout(12000)
  const fixture = await installShellFixture(page, false, { leftOpen: false })
  await page.route("**/gateway/v1/conversations/list*", route => route.fulfill({ json: { conversations: [conversation] } }))
  await page.route("**/gateway/v1/conversations/get?*", route => route.fulfill({ json: conversation }))
  await page.route(/\/(?:gateway\/v1\/conversations\/messages|workbench\/v1\/session\/history)\?/, route => route.fulfill({
    json: { messages: [], next_seq: 0, page: { has_older: false }, display_entries: [], has_more: false },
  }))
  await page.route("**/gateway/v1/conversations/events?*", route => route.fulfill({ json: { events: [], next_seq: 0 } }))
  await page.route("**/gateway/v1/conversations/*/pending-inputs*", route => route.fulfill({ json: { pending_inputs: [] } }))
  await page.route("**/gateway/v1/sandbox/environments*", route => route.fulfill({
    json: {
      providers: [{ provider_id: "machine", display_name: "Fixture machine", status: "online" }],
      environments: [{ provider_id: "machine", environment_id: environment, status: "ready", environment_type: "local" }],
    },
  }))

  await page.route("**/gateway/v1/conversations/terminal", async route => {
    assert.equal(route.request().headers().authorization, "Bearer fixture-token")
    assert.deepEqual(route.request().postDataJSON(), { conversation_id: conversation.id, environment_id: environment })
    const id = uuid(launches.length + 1)
    const terminal = {
      id, status: "running", input: "", output: "Terminal " + (launches.length + 1) + " ready\r\n",
      controller: launches.length === 1 ? "another-window" : null,
    }
    terminals.set(id, terminal)
    launches.push(id)
    const result = terminalSnapshot(terminal, 0)
    receipts.set(id, { terminal: id, result, metadata: { workbench_conversation: conversation.id } })
    if (launchBarrier) await launchBarrier.promise
    return route.fulfill({ json: { environment_id: environment, execution_session_id: id, status: "queued" } })
  })
  await page.route("**/gateway/v1/sandbox/execution-requests/file", route => {
    assert.equal(route.request().headers().authorization, "Bearer fixture-token")
    const payload = route.request().postDataJSON()
    assert.equal(payload.environment_id, environment)
    const op = payload.operation
    const terminal = terminals.get(op.session_id)
    assert.ok(terminal, "terminal commands use an original Gateway handle")
    const id = uuid(requests.length + 100)
    requests.push({ id, ...op })
    let status = "completed"
    if (op.operation === "terminal_control") {
      const action = op.action
      if (action.kind === "acquire") {
        if (!terminal.controller || terminal.controller === op.controller || action.take_over) terminal.controller = op.controller
        else status = "failed"
      } else {
        assert.equal(terminal.controller, op.controller)
        if (action.kind === "input") {
          terminal.input += action.chars
          if (action.chars.includes("\r")) terminal.output += "Input received\r\n"
        }
      }
    } else if (op.operation === "terminal_stop") {
      terminal.status = "interrupted"
    } else {
      assert.equal(op.operation, "terminal_read")
      assert.equal(op.cursor_generation, 1)
    }
    const cursor = op.operation === "terminal_read" ? op.cursor : terminal.output.length
    receipts.set(id, { terminal: terminal.id, status, result: terminalSnapshot(terminal, cursor, op.max_bytes) })
    if (op.operation === "terminal_read" && reconnectProbe?.armed &&
      terminal.id === reconnectProbe.terminal && op.cursor >= (reconnectProbe.minCursor ?? 0)) {
      reconnectProbe.id = id
      reconnectProbe.armed = false
    }
    return route.fulfill({ json: { environment_id: environment, execution_session_id: id, status: "queued" } })
  })
  await page.route("**/gateway/v1/sandbox/execution-sessions/*", route => {
    const id = new URL(route.request().url()).pathname.split("/").at(-1)
    const receipt = receipts.get(id)
    assert.ok(receipt, "read only a handle issued by the Gateway")
    reads.push(id)
    if (receipt.terminal === deniedTerminal) return route.fulfill({ status: 403, json: { error: "Access revoked" } })
    if (id === reconnectProbe?.id && !reconnectProbe.failed) {
      reconnectProbe.failed = true
      return route.fulfill({ status: 503, json: { error: "Temporary carrier failure" } })
    }
    return route.fulfill({ json: {
      environment_id: environment, execution_session_id: id, status: receipt.status ?? "completed",
      metadata_json: { ...receipt.metadata, result: receipt.result },
    } })
  })

  const address = "http://127.0.0.1:" + server.httpServer.address().port + "/chat/" + conversation.id
  await page.goto(address)
  const dock = page.locator('[data-slot="resource-dock"]')
  const opener = page.locator('[data-slot="workbench-conversation-header"]').getByRole("button", { name: "Resources", exact: true })
  const terminal = dock.locator("[data-sandbox-terminal]").filter({ visible: true })
  const screen = terminal.locator(".xterm")
  const input = terminal.getByLabel("Sandbox terminal", { exact: true })
  const terminalTabName = /^Sandbox terminal(?: Close tab)?$/
  const tabs = dock.getByRole("tab", { name: terminalTabName })
  const activeTab = dock.getByRole("tab", { name: terminalTabName, selected: true })
  const hide = dock.getByRole("button", { name: "Hide resource", exact: true })
  const readPosts = id => requests.filter(op => op.operation === "terminal_read" && op.session_id === id)
  const controls = (id, kind) => requests.filter(op => op.operation === "terminal_control" && op.session_id === id && op.action.kind === kind)
  const stopPosts = () => requests.filter(op => op.operation === "terminal_stop")
  const see = text => terminal.locator(".xterm-rows").getByText(text, { exact: true }).waitFor()
  const create = async () => {
    await dock.locator('[data-sidebar-right-guide-entry="terminal"]').click()
    await page.getByRole("menuitem", { name: "Fixture machine", exact: true }).click()
  }

  await opener.click()
  await create()
  await see("Terminal 1 ready")
  const firstId = launches[0]
  const firstTabId = await tabs.first().getAttribute("data-dockkit-tab")
  const firstTab = dock.locator(`[data-dockkit-tab="${firstTabId}"]`)
  const first = terminals.get(firstId)
  const firstScreen = await screen.elementHandle()
  await eventually(() => controls(firstId, "resize").length > 0, "initial PTY fits the pane")
  assert.equal(controls(firstId, "acquire")[0].action.take_over, false)
  await eventually(() => input.evaluate(node => document.activeElement === node), "the opened terminal receives keyboard focus")
  await page.keyboard.type("echo fixture")
  await page.keyboard.press("Enter")
  await page.keyboard.press("Control+c")
  await eventually(() => first.input === "echo fixture\r\x03", "keyboard input is delivered in order to the original PTY")
  await see("Input received")

  await dock.getByRole("button", { name: "New tab", exact: true }).click()
  await create()
  await see("Terminal 2 ready")
  await terminal.getByRole("button", { name: "Take control", exact: true }).click()
  const secondId = launches[1]
  const secondTabId = await activeTab.getAttribute("data-dockkit-tab")
  const secondTab = dock.locator(`[data-dockkit-tab="${secondTabId}"]`)
  await eventually(() => controls(secondId, "resize").length > 0, "takeover enables the selected terminal")
  assert.deepEqual(controls(secondId, "acquire").map(op => op.action.take_over), [false, true])

  await delay(900)
  const hiddenReads = readPosts(firstId).length
  first.output += "Output while hidden\r\n"
  await delay(1200)
  assert.equal(readPosts(firstId).length, hiddenReads, "hidden terminal issues no new observations")
  assert.ok(await firstScreen.evaluate(node => node.isConnected), "inactive tab retains its emulator")
  await firstTab.click()
  await see("Input received")
  await see("Output while hidden")
  assert.equal(reads.filter(id => id === firstId).length, 1, "tab switch uses the original observation cursor")

  const beforeTheme = await screen.locator(".xterm-viewport").evaluate(node => getComputedStyle(node).backgroundColor)
  await page.emulateMedia({ colorScheme: "dark" })
  await eventually(async () => beforeTheme !== await screen.locator(".xterm-viewport").evaluate(node => getComputedStyle(node).backgroundColor),
    "retained screen follows the dark theme")
  const chip = await firstTab.boundingBox()
  await page.mouse.move(chip.x + chip.width / 2, chip.y + chip.height / 2)
  await page.mouse.down()
  await page.mouse.move(420, 330, { steps: 12 })
  await page.mouse.up()
  const floating = dock.locator("[data-dockkit-float]")
  await floating.waitFor()
  assert.ok(await firstScreen.evaluate(node => node.closest("[data-dockkit-float]") !== null))
  await floating.getByRole("button", { name: "Dock", exact: true }).click()
  await floating.waitFor({ state: "detached" })
  await firstTab.click()
  await see("Output while hidden")
  assert.equal(reads.filter(id => id === firstId).length, 1, "docking preserves the terminal and its observation cursor")
  await hide.click()
  await terminal.waitFor({ state: "hidden" })
  assert.ok(await firstScreen.evaluate(node => node.isConnected), "collapsed dock retains the emulator")
  await opener.click()
  await see("Output while hidden")
  const dockedCols = controls(firstId, "resize").at(-1).action.cols
  await dock.getByRole("button", { name: "Focus resource", exact: true }).click()
  await eventually(() => controls(firstId, "resize").at(-1).action.cols > dockedCols, "fullscreen refits the original PTY")
  assert.ok(await firstScreen.evaluate(node => node.isConnected), "fullscreen keeps the emulator")

  reconnectProbe = { terminal: firstId, armed: true, failed: false }
  const retry = terminal.getByRole("button", { name: "Reconnect", exact: true })
  await retry.waitFor()
  await see("Output while hidden")
  const failedReceipt = reconnectProbe.id
  const previousSizes = controls(firstId, "resize").length
  first.output += "Output after reconnect\r\n"
  await retry.click()
  await see("Output after reconnect")
  assert.equal(reads.filter(id => id === failedReceipt).length, 2, "retry observes the pending read receipt before requesting output again")
  assert.equal(launches.length, 2, "reconnection opens no replacement process")
  assert.ok(await firstScreen.evaluate(node => node.isConnected))
  await eventually(() => controls(firstId, "resize").length > previousSizes, "reacquiring input resends the current grid")

  await page.reload()
  await see("Output after reconnect")
  assert.equal(launches.length, 2, "reload attaches the saved terminal ID")
  assert.equal(reads.filter(id => id === firstId).length, 2)
  assert.equal(reads.filter(id => id === secondId).length, 1, "the inactive terminal stays lazy after reload")
  const stopButton = terminal.getByRole("button", { name: "Stop process", exact: true })
  await stopButton.click()
  await terminal.getByRole("button", { name: "Cancel", exact: true }).click()
  assert.equal(stopPosts().length, 0)
  await stopButton.click()
  await terminal.getByRole("button", { name: "Confirm stop", exact: true }).click()
  await terminal.getByRole("status").filter({ hasText: "Process stopped" }).waitFor()
  assert.deepEqual(stopPosts().map(op => op.session_id), [firstId])

  launchBarrier = Promise.withResolvers()
  const launchUrl = "**/gateway/v1/conversations/terminal"
  const launchRequest = page.waitForRequest(launchUrl)
  await terminal.getByRole("button", { name: "New terminal", exact: true }).click()
  const request = await launchRequest
  await secondTab.click()
  await see("Terminal 2 ready")
  await hide.click()
  launchBarrier.resolve()
  await (await request.response()).finished()
  launchBarrier = undefined
  await dock.waitFor({ state: "hidden" })
  await opener.click()
  await see("Terminal 2 ready")
  await firstTab.click()
  await see("Terminal 3 ready")
  assert.equal(await tabs.count(), 2, "explicit launch replaces the ended tab in its pane")
  assert.equal(page.url(), address)
  const thirdId = launches[2]
  const thirdTabId = await activeTab.getAttribute("data-dockkit-tab")
  const thirdTab = dock.locator(`[data-dockkit-tab="${thirdTabId}"]`)

  const second = terminals.get(secondId)
  const priorBytes = second.output.length
  // Leave more than one bounded output slice available after the process exits.
  reconnectProbe = { terminal: secondId, armed: true, failed: false, minCursor: priorBytes + 16000 }
  second.output += "Buffered terminal output before the final observation.\r\n".repeat(320) + "Last line after exit\r\n"
  second.status = "exited"
  await secondTab.click()
  await retry.waitFor()
  const failedTail = reconnectProbe.id
  await retry.click()
  await see("Last line after exit")
  await terminal.getByRole("status").filter({ hasText: "Exited (0)" }).waitFor()
  assert.equal(reads.filter(id => id === failedTail).length, 2, "exited output also resumes the pending receipt")
  assert.equal(launches.length, 3)

  await hide.click()
  deniedTerminal = secondId
  await opener.click()
  await terminal.getByText("Terminal unavailable", { exact: true }).waitFor()
  assert.equal(await screen.count(), 0, "access loss clears even a retained exited screen")

  await thirdTab.click()
  await see("Terminal 3 ready")
  const lastScreen = await screen.elementHandle()
  await thirdTab.hover()
  await thirdTab.locator("[data-dockkit-tab-close]").click()
  await thirdTab.waitFor({ state: "detached" })
  assert.ok(await lastScreen.evaluate(node => !node.isConnected))
  const readsAtClose = readPosts(thirdId).length
  await delay(900)
  assert.equal(readPosts(thirdId).length, readsAtClose, "closing the tab releases its observation")
  assert.equal(stopPosts().length, 1, "closing the view issues no stop")
  assert.deepEqual(fixture.errors, [])
  console.log("Sandbox terminal input, retention, sizing, reconnection, recovery, stop and access checks passed.")
} finally {
  await browser.close()
  await new Promise(resolve => server.httpServer.close(resolve))
}
