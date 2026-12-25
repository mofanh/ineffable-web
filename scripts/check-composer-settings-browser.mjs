import assert from "node:assert/strict"
import { existsSync, mkdirSync, realpathSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { chromium } from "playwright-core"
import { createServer } from "vite"
import { resources } from "../src/lib/i18n/resources.ts"
import { installShellFixture } from "./shell-performance-fixture.mjs"

const executablePath = [process.env.CHROME_PATH, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/chromium"].find(path => path && existsSync(path))
assert.ok(executablePath, "Chrome required")
const output = process.env.INEFFABLE_COMPOSER_SETTINGS_OUTPUT || join(tmpdir(), "ineffable-composer-settings")
mkdirSync(output, { recursive: true })
const results = []
const shellOnly = process.argv.includes("--shell-only")
const server = await createServer({ root: process.cwd(), logLevel: "error", server: { host: "127.0.0.1", port: 0, watch: null, hmr: false, fs: { allow: [process.cwd(), realpathSync("node_modules")] } } })
let browser
try {
  await server.listen()
  browser = await chromium.launch({ executablePath, headless: true })
  for (const language of shellOnly ? [] : ["zh-CN", "en-US"]) for (const theme of ["light", "dark"]) for (const width of [300, 320, 390, 768]) {
    const t = resources[language].translation
    const page = await browser.newPage({ viewport: { width, height: 900 }, locale: language, hasTouch: width <= 390 })
    const errors = []
    page.on("pageerror", error => errors.push(error.message))
    const longCatalog = width !== 300
    await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/scripts/composer-settings-fixture.html?${new URLSearchParams({ width: String(width), lang: language, theme, catalog: longCatalog ? "long" : "short" })}`)
    const input = page.getByRole("textbox", { name: t.chat.composer.messageLabel, exact: true })
    const model = page.getByRole("button", { name: new RegExp(`^${t.chat.composer.modelPickerLabel}:`) })
    const sandbox = page.getByRole("button", { name: new RegExp(`^${t.chat.composer.sandboxPickerLabel}:`) })
    const settings = page.getByRole("button", { name: t.chat.composer.runSettings, exact: true })
    const dialog = page.getByRole("dialog", { name: t.chat.composer.runSettings, exact: true })
    const send = page.getByRole("button", { name: t.chat.composer.send, exact: true })
    await model.waitFor()
    assert.equal(await send.isDisabled(), true)
    assert.equal(await model.isEnabled(), true)
    assert.equal(await sandbox.isVisible(), true, "Sandbox is directly available before opening settings")
    assert.equal(await settings.isEnabled(), true)
    assert.equal(await settings.getAttribute("aria-description"), t.chat.composer.capabilityMode.smart)
    assert.equal(await settings.getByText(t.chat.composer.capabilityMode.smart).isVisible(), width >= 480,
      "current tool mode is visible on desktop and collapses to the settings icon on narrow screens")
    const opacity = await input.evaluate(node => getComputedStyle(node.closest('[data-slot="input-group"]')).opacity)
    assert.equal(opacity, "1", "a disabled Send must not dim the composer")
    assert.equal(await page.locator("[data-disabled-control-fixture]").evaluate(node => getComputedStyle(node).opacity), "0.5", "an actually disabled input keeps its disabled group treatment")
    const geometry = await page.locator("[data-composer-fixture]").evaluate(node => {
      const row = node.querySelector("[data-composer-primary-actions]").getBoundingClientRect()
      const bounds = node.getBoundingClientRect()
      return { overflow: node.scrollWidth - node.clientWidth, width: bounds.width, rowWidth: row.width, rowHeight: row.height, buttons: [...node.querySelectorAll("[data-composer-primary-actions] button")].map(button => { const r = button.getBoundingClientRect(); return { left: r.left, right: r.right, width: r.width, centerY: r.y + r.height / 2 } }) }
    })
    assert.ok(geometry.overflow <= 1, `composer overflow: ${JSON.stringify(geometry)}`)
    assert.ok(geometry.buttons.every(button => button.left >= -1 && button.right <= width + 1 && button.width >= 24), "primary actions stay visible and usable")
    assert.ok(geometry.rowHeight <= 40 && Math.max(...geometry.buttons.map(button => button.centerY)) - Math.min(...geometry.buttons.map(button => button.centerY)) <= 1, "all composer controls share one compact row")
    const modelLabel = await model.locator("span").last().evaluate(node => ({ height: node.getBoundingClientRect().height, width: node.getBoundingClientRect().width, whiteSpace: getComputedStyle(node).whiteSpace, textOverflow: getComputedStyle(node).textOverflow }))
    assert.ok(modelLabel.height <= 20 && modelLabel.width > 0 && modelLabel.whiteSpace === "nowrap" && modelLabel.textOverflow === "ellipsis", "long model names truncate on one line and retain visible text")
    assert.ok(await model.getAttribute("title"), "the complete model name remains available")
    assert.ok(await sandbox.locator("span").last().evaluate(node => node.getBoundingClientRect().width > 0), "Sandbox retains visible label space")
    if (width === 768) {
      const [sandboxBox, settingsBox, modelBox, sendBox] = await Promise.all(
        [sandbox, settings, model, send].map(control => control.boundingBox())
      )
      assert.ok(sandboxBox.width < 140 && settingsBox.x - (sandboxBox.x + sandboxBox.width) <= 5,
        "Sandbox and run settings keep their content width on the left")
      assert.ok(modelBox.x - (settingsBox.x + settingsBox.width) > 50 && sendBox.x - (modelBox.x + modelBox.width) <= 5,
        "the model selector sits beside Send at the right")
    }
    await page.screenshot({ path: join(output, `${language}-${theme}-${width}-composer.png`), fullPage: true })
    await input.fill("KEEP_MY_DRAFT")
    await model.click()
    const models = page.getByRole("listbox", { name: t.chat.composer.modelPickerLabel, exact: true })
    const picker = page.getByRole("dialog", { name: t.chat.composer.modelPickerLabel, exact: true })
    await picker.getByText(t.chat.composer.model, { exact: true }).click()
    const modelSearch = page.getByRole("combobox", { name: t.chat.composer.modelSearch, exact: true })
    const platform = models.getByRole("group", { name: `Example Relay · ${t.modelServices.platform}`, exact: true })
    const personal = models.getByRole("group", { name: `Example Relay · ${t.modelServices.personal}`, exact: true })
    const current = platform.getByRole("option", { selected: true })
    await current.waitFor()
    assert.ok((await current.getAttribute("title")).includes("带完整名称的长模型"))
    assert.equal(await current.locator("span.truncate").evaluate(node => getComputedStyle(node).whiteSpace), "nowrap")
    assert.equal(await modelSearch.count(), longCatalog ? 1 : 0, "search is only necessary in a long catalog")
    await picker.evaluate(async node => { await Promise.allSettled(node.getAnimations().map(animation => animation.finished)) })
    const modelMenu = await picker.boundingBox()
    assert.ok(modelMenu.x >= 11 && modelMenu.x + modelMenu.width <= width - 11 && modelMenu.y >= 11 && modelMenu.height <= 353, JSON.stringify(modelMenu))
    if (longCatalog) {
      assert.ok(await models.evaluate(node => node.scrollHeight > node.clientHeight), "a long catalog scrolls inside the picker")
      assert.equal(await modelSearch.evaluate(node => node === document.activeElement), width > 390, "touch opening leaves the search keyboard closed")
      await page.screenshot({ path: join(output, `${language}-${theme}-${width}-model-picker.png`) })
      await modelSearch.fill("Exmple")
      assert.equal(await models.getByRole("option").count(), 16, "search matches ordered, nonconsecutive characters")
      await modelSearch.fill("not_in_this_catalog")
      await picker.getByRole("status").filter({ hasText: t.chat.composer.noMatchingModels }).waitFor()
      await modelSearch.press("Enter")
      assert.equal(await picker.isVisible(), true)
      assert.equal((await page.evaluate(() => window.composerSettingsFixture.snapshot().calls)).filter(call => call.action === "send").length, 0)
      await picker.getByRole("button", { name: t.chat.composer.clearModelSearch, exact: true }).click()
      assert.equal(await modelSearch.inputValue(), "")
      assert.equal(await models.getByRole("option").count(), 18)
      const initial = await modelSearch.getAttribute("aria-activedescendant")
      assert.equal(initial, await current.getAttribute("id"))
      await modelSearch.press("ArrowDown")
      assert.notEqual(await modelSearch.getAttribute("aria-activedescendant"), initial)
      assert.equal(await modelSearch.evaluate(node => node === document.activeElement), true)
      await modelSearch.fill("Short model")
      assert.equal(await platform.count(), 0, "search hides empty provider groups")
      assert.equal(await personal.getByRole("option").count(), 1)
      await modelSearch.press(width === 768 ? "Tab" : "Enter")
    } else {
      await personal.getByRole("option", { name: /^Short model/ }).click()
    }
    await picker.waitFor({ state: "hidden" })
    assert.equal(await model.evaluate(node => node === document.activeElement), true, "choosing a model restores trigger focus")
    await model.filter({ hasText: "Short model" }).waitFor()
    assert.equal(await input.inputValue(), "KEEP_MY_DRAFT")
    await sandbox.focus(); await page.keyboard.press("Enter")
    const remoteB = page.getByRole("option", { name: /Remote B/ })
    await remoteB.waitFor()
    const rowHeight = await remoteB.evaluate(node => node.offsetHeight)
    assert.ok(rowHeight <= 40, "a short machine name and its status share a row")
    await remoteB.getByText(t.chat.composer.sandboxStatus.ready).waitFor()
    await remoteB.click()
    await remoteB.waitFor({ state: "hidden" })
    assert.equal(await dialog.isVisible(), false, "Sandbox selection requires no settings surface")
    await sandbox.filter({ hasText: "Remote B" }).waitFor()
    const directory = page.getByRole("button", { name: new RegExp(`^${t.chat.composer.workingDirectory}:`) })
    assert.equal(await directory.count(), 0, "the working directory has no permanent row above the composer")
    await sandbox.click()
    await page.getByRole("listbox").waitFor()
    await directory.filter({ hasText: t.sidebarDirectory.default }).click()
    const directoryList = page.getByRole("listbox", { name: t.chat.composer.workingDirectory, exact: true })
    await directoryList.getByRole("option", { name: t.sidebarDirectory.default, exact: true, selected: true }).waitFor()
    await page.keyboard.press("Escape")
    await directory.waitFor()
    assert.equal(await directory.evaluate(node => node === document.activeElement), true, "Escape goes back to the directory button")
    await page.keyboard.press("Enter")
    await page.getByRole("searchbox", { name: t.chat.composer.searchWorkingDirectories }).fill("projects/research")
    assert.equal(await directoryList.getByRole("option").count(), 1)
    await directoryList.getByRole("option", { name: /Research.*Remote B.*projects\/Research/ }).click()
    await page.getByRole("listbox").waitFor({ state: "hidden" })
    assert.equal(await sandbox.getAttribute("aria-description"), `${t.chat.composer.workingDirectory}: Research`)
    assert.equal(await input.inputValue(), "KEEP_MY_DRAFT")
    await sandbox.click()
    await directory.filter({ hasText: "Research" }).waitFor()
    await page.keyboard.press("Escape")
    await page.getByRole("listbox").waitFor({ state: "hidden" })
    assert.equal(await sandbox.evaluate(node => node === document.activeElement), true, "Sandbox Escape restores focus to its direct trigger")
    if (language === "en-US" && theme === "light" && width === 390) {
      await page.evaluate(() => { window.composerSettingsFixture.setSandboxError("Environment directory is temporarily unavailable"); window.composerSettingsFixture.setSandboxLoading(true) })
      await sandbox.click()
      const alert = page.getByRole("alert").filter({ hasText: "Environment directory is temporarily unavailable" })
      await alert.waitFor()
      assert.equal(await alert.getByRole("button", { name: t.common.retry, exact: true }).isDisabled(), true)
      await page.evaluate(() => window.composerSettingsFixture.setSandboxLoading(false))
      const before = await page.evaluate(() => window.composerSettingsFixture.snapshot().calls.filter(call => call.action === "sandbox-refresh").length)
      await alert.getByRole("button", { name: t.common.retry, exact: true }).click()
      assert.equal(await page.evaluate(() => window.composerSettingsFixture.snapshot().calls.filter(call => call.action === "sandbox-refresh").length), before + 1)
      await page.evaluate(() => window.composerSettingsFixture.setSandboxError(null))
      await alert.waitFor({ state: "hidden" })
      await page.keyboard.press("Escape")
      await page.getByRole("listbox").waitFor({ state: "hidden" })
    }
    if (width <= 390) await settings.tap()
    else { await settings.focus(); await page.keyboard.press("Enter") }
    await dialog.waitFor()
    const settingsGeometry = await dialog.evaluate(node => {
      const rect = node.getBoundingClientRect()
      return { left: rect.left, right: rect.right, overflow: node.scrollWidth - node.clientWidth, fields: [...node.querySelectorAll('[data-slot="field"],label')].map(field => field.scrollWidth - field.clientWidth) }
    })
    assert.ok(settingsGeometry.left >= -1 && settingsGeometry.right <= width + 1 && settingsGeometry.overflow <= 1 && settingsGeometry.fields.every(overflow => overflow <= 1), `settings fit viewport: ${JSON.stringify(settingsGeometry)}`)
    const capability = page.getByRole("button", { name: new RegExp(`^${t.chat.composer.capabilityModeLabel}:`) })
    await capability.click()
    for (const mode of ["smart", "clean", "full", "custom"]) {
      const item = page.getByRole("menuitemradio", { name: t.chat.composer.capabilityMode[mode], exact: true })
      await item.getByText(t.chat.composer.capabilityModeDescription[mode], { exact: true }).waitFor()
      assert.equal(await item.evaluate(el => el.scrollWidth <= el.clientWidth + 1), true, "mode descriptions wrap")
    }
    await page.getByRole("menuitemradio", { name: t.chat.composer.capabilityMode.full, exact: true }).click()
    await capability.filter({ hasText: t.chat.composer.capabilityMode.full }).waitFor()
    assert.equal(await settings.getAttribute("aria-description"), t.chat.composer.capabilityMode.full)
    assert.equal(await input.inputValue(), "KEEP_MY_DRAFT")
    assert.equal(await dialog.isVisible(), true, "nested capability selection keeps settings open")
    const iteration = page.getByRole("switch", { name: new RegExp(`^${t.chat.composer.nodeIteration}`) })
    if (width <= 390) await iteration.tap(); else await iteration.click()
    assert.equal(await iteration.isChecked(), true)
    await capability.click()
    await page.getByRole("menu").waitFor()
    await page.keyboard.press("Escape")
    await page.getByRole("menu").waitFor({ state: "hidden" })
    assert.equal(await dialog.isVisible(), true)
    assert.equal(await capability.evaluate(node => node === document.activeElement), true, "nested Escape restores focus to its trigger")
    await page.screenshot({ path: join(output, `${language}-${theme}-${width}.png`), fullPage: true })
    await page.keyboard.press("Escape")
    await dialog.waitFor({ state: "hidden" })
    assert.equal(await settings.evaluate(node => node === document.activeElement), true, "settings Escape restores trigger focus")
    assert.equal(await input.inputValue(), "KEEP_MY_DRAFT")
    await send.click()
    let snapshot = await page.evaluate(() => window.composerSettingsFixture.snapshot())
    assert.equal(snapshot.calls.filter(call => call.action === "send").length, 1)
    assert.equal(snapshot.calls.find(call => call.action === "send").value.model, "short")
    assert.equal(snapshot.calls.find(call => call.action === "send").value.sandbox, "b")
    assert.equal(snapshot.calls.find(call => call.action === "send").value.selection.mode, "full")
    assert.equal(snapshot.calls.find(call => call.action === "send").value.iteration, true)
    await page.evaluate(() => window.composerSettingsFixture.setLive(true))
    const liveLabels = await Promise.all([model, sandbox].map(picker => picker.locator("span").last().evaluate(node => node.getBoundingClientRect().width)))
    assert.ok(liveLabels.every(labelWidth => labelWidth > 0), "model and Sandbox labels remain visible alongside Stop and Send")
    await page.getByRole("button", { name: t.chat.composer.stop, exact: true }).click()
    await settings.click()
    await dialog.waitFor()
    await page.evaluate(() => window.composerSettingsFixture.setScope("conversation-b"))
    await dialog.waitFor({ state: "hidden" })
    await sandbox.filter({ hasText: "Remote B" }).waitFor()
    await settings.click()
    assert.equal(await iteration.isChecked(), true, "closing settings never resets canonical selection")
    snapshot = await page.evaluate(() => window.composerSettingsFixture.snapshot())
    assert.equal(snapshot.calls.filter(call => call.action === "stop").length, 1)
    assert.equal(snapshot.composer, "KEEP_MY_DRAFT")
    assert.deepEqual(errors, [])
    results.push({ language, theme, width, opacity, geometry, settingsGeometry, modelLabel, passed: true })
    console.log(`composer settings: ${language}/${theme}/${width}px passed`)
    await page.close()
  }
  // Persistent central composer: portal interaction and responsive round trips.
  for (const width of [320, 900]) for (const variant of ["settings", "sandbox", "capability", "model", "session-actions", "attachments"]) {
    const page = await browser.newPage({ viewport: { width, height: 900 }, locale: "en-US", hasTouch: true })
    const fixture = await installShellFixture(page, false, { leftOpen: false })
    if (variant === "attachments" && width === 320) await page.addInitScript(() => localStorage.setItem("theme", "dark"))
    const policy = { allowed_modes: ["smart", "full"], exposure_budget: { max_count: 12 } }
    await page.route("**/gateway/v1/conversations/capability-exposure/policy*", route => route.fulfill({ json: { selection: { mode: "smart" }, capability_exposure_policy: { policy } } }))
    await page.route("**/gateway/v1/sandbox/environments*", route => route.fulfill({ json: { providers: [{ provider_id: "remote-b", display_name: "Remote B", status: "online" }], environments: [{ environment_id: "b", provider_id: "remote-b", status: "ready" }] } }))
    let delegationReads = 0
    await page.route("**/gateway/v1/plugins/delegation", route => {
      if (route.request().method() !== "GET") return route.fallback()
      delegationReads++
      return route.fulfill({ json: {
        targets: [{ provider_id: "remote-b", display_name: "Remote B", online: true, supported: true }],
        plugins: [],
      } })
    })
    let skillsGate
    if (variant === "attachments") await page.route("**/gateway/v1/conversations/capability-catalog*", async route => {
      await skillsGate
      return route.fulfill({ json: {
        items: [], skills: [{ key: { provider_id: "fixture-skills", capability_id: "review" }, name: "project-review", description: "Review a project", provider_name: "Fixture", source: "local" }],
      } })
    })
    const origin = `http://127.0.0.1:${server.httpServer.address().port}`
    const permissionWrites = []
    if (variant === "session-actions") {
      let permission = { revision: 2, read_only: false, full_access: null, sandbox_environment_id: null }
      await page.route("**/gateway/v1/sandbox/tool-permissions", route => route.fulfill({ json: {
        environments: [{ environment_id: "b", full_access: true, revision: 4 }],
      } }))
      await page.route("**/gateway/v1/conversations/header-fixture/tool-permissions", route => {
        if (route.request().method() === "GET") return route.fulfill({ json: permission })
        assert.equal(route.request().method(), "PUT")
        const write = route.request().postDataJSON()
        permissionWrites.push(write)
        if (permissionWrites.length === 1) return route.fulfill({ json: { read_only: false, revision: 3 } })
        permission = { ...write, revision: write.revision + 1 }
        return route.fulfill({ json: permission })
      })
      const session = { id: "header-fixture", title: "Review the workbench", status: "active", current_run: null,
        capability_exposure_policy: { policy }, capability_exposure_selection: { mode: "smart" } }
      await page.route("**/gateway/v1/conversations/list*", route => route.fulfill({ json: { conversations: [session] } }))
      await page.route("**/gateway/v1/conversations/get?*", route => route.fulfill({ json: session }))
      await page.route("**/gateway/v1/conversations/capability-exposure", route => {
        const { conversation_id, selection } = route.request().postDataJSON()
        assert.equal(conversation_id, session.id)
        session.capability_exposure_selection = selection
        return route.fulfill({ json: { selection } })
      })
      await page.route("**/gateway/v1/conversations/messages?*", route => route.fulfill({ json: { messages: [], page: { has_older: false } } }))
      await page.route("**/gateway/v1/conversations/events?*", route => route.fulfill({ json: { events: [], next_seq: 0 } }))
      await page.route("**/gateway/v1/conversations/*/pending-inputs*", route => route.fulfill({ json: { pending_inputs: [] } }))
      await page.route("**/gateway/v1/conversations/run-observations/access*", route => route.fulfill({ json: { allowed: false } }))
      await page.route("**/gateway/v1/plugins/agent-evolution?*", route => route.fulfill({ json: {
        conversation_id: session.id, requested: false, effective_mode: "disabled", policy: {}, definitions: [], actions: [],
      } }))
      await page.goto(origin + "/chat/" + session.id)
    } else {
      await page.goto(origin + "/channels")
      await page.getByRole("button", { name: "Return to conversation", exact: true }).click()
    }
    // Modal menus may aria-hide the underlying composer without unmounting it.
    const input = page.locator('[data-slot="chat-workbench"] textarea')
    const settings = page.getByRole("button", { name: "Run settings", exact: true })
    const settingsDialog = page.getByRole("dialog", { name: "Run settings", exact: true })
    const sandbox = page.getByRole("button", { name: /^Choose a Sandbox environment:/ })
    const capability = page.getByRole("button", { name: /^Capability exposure:/ })
    const model = page.getByRole("button", { name: /^Choose a model:/, includeHidden: true })
    const sessionActions = page.getByRole("button", { name: "Conversation actions", exact: true })
    const attachments = page.getByRole("button", { name: "Add attachments or run commands", exact: true })
    const temporaryLayers = page.locator('[data-slot="popover-content"], [role="menu"]')
    await input.fill("KEEP_CENTRAL_DRAFT")
    const originalInput = await input.elementHandle()
    await model.tap()
    const modelPicker = page.getByRole("dialog", { name: "Choose a model", exact: true })
    await modelPicker.getByText("Model", { exact: true }).tap()
    const switchDuringFocusRestore = width === 320 && variant === "sandbox"
    if (switchDuringFocusRestore) {
      // Open Sandbox when the model portal detaches, before its deferred focus restoration.
      const modelPortal = await modelPicker.elementHandle()
      await sandbox.evaluate((trigger, portal) => {
        const observer = new MutationObserver(() => {
          if (portal.isConnected) return
          observer.disconnect()
          trigger.click()
        })
        observer.observe(document.body, { childList: true, subtree: true })
      }, modelPortal)
    }
    await page.getByRole("option", { name: /Fixture model/ }).tap()
    if (!switchDuringFocusRestore) await sandbox.tap()
    await page.getByRole("option", { name: /Remote B/ }).tap()
    const permissions = page.getByRole("combobox", { name: "Permissions for future runs", exact: true })
    const currentPermission = variant === "session-actions" ? "Full access" : "Standard"
    await permissions.filter({ hasText: currentPermission }).waitFor()
    assert.match(await permissions.getAttribute("aria-description"), new RegExp(`^${currentPermission}`))
    const toolbar = page.locator("[data-composer-primary-actions]")
    for (const viewport of width === 320 && variant === "session-actions" ? [300, 390, 320] : [width]) {
      if (viewport !== page.viewportSize().width) await page.setViewportSize({ width: viewport, height: 900 })
      const layout = await toolbar.evaluate(row => {
        const card = row.closest(".chat-composer-card").getBoundingClientRect()
        const buttons = [...row.querySelectorAll("button")].map(button => button.getBoundingClientRect())
        return {
          width: row.closest('[class*="@container/chat-composer"]').clientWidth,
          overflow: row.scrollWidth - row.clientWidth,
          inside: buttons.every((rect, i) => rect.width >= 24 && rect.left >= card.left && rect.right <= card.right &&
            rect.top >= card.top && rect.bottom <= card.bottom && (!i || rect.left >= buttons[i - 1].right - 1) &&
            Math.abs(rect.top + rect.height / 2 - buttons[0].top - buttons[0].height / 2) < 2),
        }
      })
      assert.ok(layout.overflow <= 1 && layout.inside, `${viewport}px: all toolbar controls fit one row without overlap`)
      const position = await permissions.boundingBox()
      assert.equal(await permissions.locator('[data-slot="select-value"]').isVisible(), layout.width >= 660,
        "permission names remain visible on desktop and accessible by description on phones")
      if (viewport <= 390) {
        assert.ok(position.width >= 36 && position.height >= 36 && position.width <= 40, "compact touch target")
        assert.equal(await permissions.locator(variant === "session-actions" ? ".lucide-shield-alert" : ".lucide-shield-check").isVisible(), true)
      }
    }
    if (variant === "session-actions") {
      const choose = async name => {
        await permissions.tap()
        await page.getByRole("option", { name, exact: true }).tap()
      }
      await choose("Standard")
      await page.waitForFunction(() => window.__shellNotifications.some(item =>
        item.tone === "error" && item.description.includes("Could not verify permissions")))
      await permissions.filter({ hasText: "Full access" }).waitFor()
      await choose("Standard")
      await permissions.filter({ hasText: "Standard" }).waitFor()
      assert.deepEqual(permissionWrites.at(-1), { revision: 2, full_access: false, sandbox_environment_id: "b", read_only: false })
      await choose("Use Sandbox default (Full access)")
      const dialog = page.getByRole("alertdialog", { name: "Enable full access?" })
      await dialog.getByText(/Remote B/).waitFor()
      await dialog.getByRole("button", { name: "Enable full access" }).tap()
      await permissions.filter({ hasText: "Full access" }).waitFor()
      assert.deepEqual(permissionWrites.at(-1), { revision: 3, full_access: null, sandbox_environment_id: null, read_only: false })
      await choose("Read-only")
      await permissions.filter({ hasText: "Read-only" }).waitFor()
      assert.equal(await permissions.locator(".lucide-lock-keyhole").isVisible(), true)
      assert.match(await permissions.getAttribute("aria-description"), /^Read-only/)
      assert.deepEqual(permissionWrites.at(-1), { revision: 4, full_access: null, sandbox_environment_id: null, read_only: true })
      await choose("Full access")
      await dialog.getByRole("button", { name: "Enable full access" }).tap()
      await permissions.filter({ hasText: "Full access" }).waitFor()
      assert.deepEqual(permissionWrites.at(-1), { revision: 5, full_access: true, sandbox_environment_id: "b", read_only: false })
    }
    assert.equal(delegationReads, 0, "choosing a sandbox alone does not load managed plugins")
    const pluginList = page.waitForResponse(r => r.url().endsWith("/plugins/delegation") && r.ok())
    await settings.tap()
    await pluginList
    assert.equal(await settingsDialog.locator("[data-delegation-availability]").count(), 0, "an empty supported target adds no plugin controls")
    await capability.tap()
    await page.getByRole("menuitemradio", { name: "All tools", exact: true }).tap()
    await page.getByRole("menu").waitFor({ state: "hidden" })
    await page.keyboard.press("Escape")
    await settingsDialog.waitFor({ state: "hidden" })

    const nested = variant === "capability"
    const trigger = variant === "sandbox" ? sandbox : variant === "model" ? model : variant === "session-actions" ? sessionActions : variant === "attachments" ? attachments : settings
    const deepestTrigger = variant === "sandbox" ? sandbox : variant === "capability" ? capability : trigger
    const layer = variant === "model"
      ? page.getByRole("dialog", { name: "Choose a model", exact: true })
      : variant === "sandbox"
      ? page.locator('[data-slot="popover-content"]').filter({ has: page.getByRole("listbox") })
      : variant === "attachments"
        ? page.getByRole("listbox", { name: "Conversation commands", exact: true })
      : variant === "capability" || variant === "session-actions"
        ? page.getByRole("menu")
        : settingsDialog

    async function openLayer() {
      await trigger.tap()
      if (nested) await deepestTrigger.tap()
      await layer.waitFor()
      await layer.evaluate(async node => { await Promise.allSettled(node.getAnimations().map(animation => animation.finished)) })
      assert.equal(await layer.evaluate(node => Boolean(node.closest('[aria-hidden="true"]'))), false, "the top temporary surface stays in the accessibility tree")
      const hit = await layer.evaluate(node => {
        const rect = node.getBoundingClientRect()
        return node.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2))
      })
      assert.equal(hit, true, "the top temporary surface is above the persistent conversation")
    }

    async function assertPreserved() {
      assert.equal(await input.evaluate((node, original) => node === original, originalInput), true, "presentation changes retain the same Composer input DOM instance")
      assert.equal(await input.count(), 1, "there is only one Composer input")
      assert.equal(await input.inputValue(), "KEEP_CENTRAL_DRAFT")
      assert.equal(await input.isVisible(), true, "central chat stays visible across breakpoints")
      await model.filter({ hasText: "Fixture model" }).waitFor()
    }

    for (const nextWidth of [1200, width]) {
      await openLayer()
      await page.setViewportSize({ width: nextWidth, height: 900 })
      await assertPreserved()
      // No parent Sheet is introduced by a breakpoint. The existing portal
      // remains operable; Escape closes only its own stack and restores focus.
      assert.equal(await layer.isVisible(), true)
      await page.keyboard.press("Escape")
      await layer.waitFor({ state: "hidden" })
      if (nested) {
        assert.equal(await settingsDialog.isVisible(), true)
        await page.keyboard.press("Escape")
        await settingsDialog.waitFor({ state: "hidden" })
      }
      assert.equal(await (variant === "attachments" ? input : trigger).evaluate(node => document.activeElement === node), true)
    }
    await openLayer()
    await page.screenshot({ path: join(output, `actual-shell-resize-${width}-${variant}-reopened.png`), fullPage: true })
    await page.keyboard.press("Escape")
    await layer.waitFor({ state: "hidden" })
    assert.equal(await input.isVisible(), true, "Escape never closes central chat")
    assert.equal(await (variant === "attachments" ? input : deepestTrigger).evaluate(node => document.activeElement === node), true, "Escape restores focus to the control that owns keyboard input")
    if (nested) {
      assert.equal(await settingsDialog.isVisible(), true, "nested Escape retains the settings surface")
      await page.keyboard.press("Escape")
      await settingsDialog.waitFor({ state: "hidden" })
      assert.equal(await settings.evaluate(node => document.activeElement === node), true)
    }
    assert.equal(await temporaryLayers.count(), 0, "no orphan temporary portals remain")
    await assertPreserved()
    await sandbox.filter({ hasText: "Remote B" }).waitFor()
    await settings.tap()
    await capability.filter({ hasText: "All tools" }).waitFor()
    if (variant === "attachments") {
      await page.keyboard.press("Escape")
      await settingsDialog.waitFor({ state: "hidden" })
      const card = input.locator('xpath=ancestor::*[@data-slot="input-group"][1]')
      const before = await card.boundingBox()
      const [addBox, sendBox] = await Promise.all([attachments.boundingBox(), card.getByRole("button", { name: "Send", exact: true }).boundingBox()])
      assert.equal(addBox.width, addBox.height)
      assert.equal(addBox.width, sendBox.width, "add and send use the same circular button size")
      assert.equal(addBox.y + addBox.height / 2, sendBox.y + sendBox.height / 2)
      let releaseSkills
      skillsGate = new Promise(resolve => { releaseSkills = resolve })
      await input.fill("/")
      await layer.waitFor()
      const surface = page.locator('[data-menu-material="translucent"]').filter({ has: layer })
      const surfaceElement = await surface.elementHandle()
      await page.waitForFunction(node => node.getBoundingClientRect().top >= 0, surfaceElement)
      const menu = await surface.boundingBox()
      assert.ok(Math.abs(menu.x - before.x) <= 1 && Math.abs(menu.width - before.width) <= 1 && Math.abs(before.y - menu.y - menu.height - 4) <= 1,
        `the slash menu aligns above the composer (${JSON.stringify({ before, menu })})`)
      const skill = layer.getByRole("group", { name: "Skills" }).getByRole("option", { name: "project-review" })
      assert.equal(await skill.count(), 0)
      await surfaceElement.evaluate(node => {
        const observer = new MutationObserver(() => {
          if (!node.querySelector('[role="group"][aria-labelledby$="-skills"]')) return
          observer.disconnect()
          node.dataset.skillExpansionBottom = String(node.getBoundingClientRect().bottom)
        })
        observer.observe(node, { childList: true, subtree: true })
      })
      releaseSkills()
      await skill.waitFor()
      const expandedBottom = await surface.getAttribute("data-skill-expansion-bottom")
      assert.ok(expandedBottom && Math.abs(Number(expandedBottom) - (before.y - 4)) <= 1, "the menu stays above the composer as skills arrive")
      await surfaceElement.dispose()
      const material = await surface.evaluate(node => {
        const highlighted = node.querySelector('[role="option"][aria-selected="true"]')
        const layerStyle = getComputedStyle(node.firstElementChild)
        return { dark: document.body.hasAttribute("data-ds-dark-theme"), radius: getComputedStyle(node).borderRadius,
          rowRadius: getComputedStyle(highlighted).borderRadius, backdrop: layerStyle.backdropFilter }
      })
      assert.equal(material.dark, width === 320)
      assert.equal(material.radius, "16px")
      assert.equal(material.rowRadius, "12px")
      assert.match(material.backdrop, /blur\(/, "the DSH menu paints its material on a separate backdrop layer")
      assert.deepEqual(await card.boundingBox(), before)
      const initial = await input.getAttribute("aria-activedescendant")
      await input.press("ArrowDown")
      assert.notEqual(await input.getAttribute("aria-activedescendant"), initial)
      await input.fill("/project")
      await skill.waitFor()
      await input.press("Enter")
      await layer.waitFor({ state: "hidden" })
      const skillText = card.locator("[data-chat-skill-reference]")
      await skillText.waitFor()
      assert.equal(await input.inputValue(), "/project-review ", "the editor displays the skill by name")
      assert.equal(await skillText.textContent(), "/project-review")
      await input.evaluate(node => node.setSelectionRange(0, 0))
      await input.press("Delete")
      assert.equal(await input.inputValue(), "project-review ", "removing the slash leaves ordinary text")
      assert.equal(await skillText.count(), 0)
      await input.fill("/permission")
      await layer.getByRole("option", { name: "Permissions for future runs", exact: true }).waitFor()
      await input.press("Enter")
      const fullAccess = page.getByRole("option", { name: "Full access", exact: true })
      await fullAccess.waitFor()
      assert.equal(await fullAccess.isDisabled(), true, "a visible machine alone does not authorize full access")
      assert.equal(await settingsDialog.count(), 0)
      await page.keyboard.press("Escape")
      await fullAccess.waitFor({ state: "hidden" })
      assert.equal(await input.inputValue(), "")
      await input.fill("/goal Review the workbench")
      const goalToken = card.locator('[data-chat-composer-command="goal"]')
      await goalToken.waitFor()
      assert.equal(await goalToken.textContent(), "/goal")
      assert.equal(await goalToken.evaluate(node => getComputedStyle(node).color),
        width === 320 ? "rgb(122, 170, 255)" : "rgb(65, 118, 230)", "the command uses the active workbench theme's blue")
      await input.fill("KEEP_CENTRAL_DRAFT")
      await attachments.tap()
      await layer.getByRole("option", { name: "Run settings", exact: true }).tap()
      await layer.waitFor({ state: "hidden" })
      await settingsDialog.waitFor()
      await page.keyboard.press("Escape")
      await settingsDialog.waitFor({ state: "hidden" })
      await assertPreserved()
    }
    assert.deepEqual(fixture.errors, [])
    assert.deepEqual(fixture.unexpected, [])
    results.push({ kind: "actual-shell-resize", width, variant, passed: true })
    console.log(`composer settings: central workbench/${width}px responsive round trip/${variant} passed`)
    await originalInput.dispose()
    await page.close()
  }
  writeFileSync(join(output, "results.json"), JSON.stringify(results, null, 2))
} finally {
  await browser?.close()
  await server.close()
}
