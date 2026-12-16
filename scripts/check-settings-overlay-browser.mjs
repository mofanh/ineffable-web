import assert from "node:assert/strict"
import { existsSync, mkdirSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { chromium } from "playwright-core"
import { createServer, preview } from "vite"
import { resources } from "../src/lib/i18n/resources.ts"
import { openSettings } from "./workbench-resource-browser.mjs"
import { openWorkspaceRoot, installShellFixture, workspace, apiRequests } from "./shell-performance-fixture.mjs"

const executablePath = [process.env.CHROME_PATH, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/chromium"].find(path => path && existsSync(path))
assert.ok(executablePath, "Chrome is required")
const production = process.argv.includes("--production")
const output = join(tmpdir(), `ineffable-settings-overlay${production ? "-production" : ""}`)
mkdirSync(output, { recursive: true })
const server = production
  ? await preview({ preview: { host: "127.0.0.1", port: 0 } })
  : await createServer({ logLevel: "error", server: { host: "127.0.0.1", port: 0, watch: null, hmr: false } })
let browser
try {
  if (!production) await server.listen()
  browser = await chromium.launch({ executablePath, headless: true })
  const origin = `http://127.0.0.1:${server.httpServer.address().port}`
  for (const language of ["en-US", "zh-CN"]) for (const theme of ["light", "dark"]) {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" })
    const fixture = await installShellFixture(page, false)
    const testPermissions = language === "en-US" && theme === "light"
    let prefs = { timezone: "UTC", version: 7, defaults_json: { workspace_notes_path: "notes" } }
    const writes = []
    if (testPermissions) await page.route("**/gateway/v1/conversations/preferences", route => {
      if (route.request().method() === "PUT") {
        const data = route.request().postDataJSON()
        writes.push(data)
        if (data.version !== prefs.version) return route.fulfill({ status: 409, json: { error: "Conflict" } })
        prefs = { ...data, version: data.version + 1 }
      }
      return route.fulfill({ json: prefs })
    })
    const admin = language === "zh-CN" && theme === "dark"
    const serviceRows = [
      { id: "deepseek", name: "DeepSeek", protocol: "openai_compatible", base_url: "https://api.deepseek.com", revision: 1, has_key: true, models: ["chat"], candidates: [] },
      { id: "relay", name: "Local relay", protocol: "openai_responses", base_url: "https://relay.example/v1", revision: 2, has_key: false, models: [], candidates: [] },
      { id: "long", name: "Long provider name ".repeat(8).trim(), protocol: "gemini_api", base_url: "https://relay.example", revision: 3, has_key: true, models: ["flash"], candidates: [] },
    ]
    await page.route("**/gateway/v1/models/services", route => route.fulfill({ json: { services: serviceRows } }))
    await page.route("**/gateway/v1/admin/model-services", route => route.fulfill({ json: { services: [] } }))
    await page.route("**/gateway/v1/admin/models", route => route.fulfill({ json: { profiles: [] } }))
    if (admin) await page.route("**/gateway/v1/auth/me", route => route.fulfill({ json: {
      user: { id: "user", email: "fixture@example.test", display_name: "Fixture owner", role: "admin", status: "active" },
      workspaces: [{ id: workspace, name: "Personal", workspace_type: "personal" }], current_workspace_id: workspace,
    } }))
    await page.addInitScript(({ language, theme }) => {
      localStorage.setItem("ineffable.ui.language", language)
      localStorage.setItem("theme", theme)
    }, { language, theme })
    const object = { id: "20000000-0000-4000-8000-000000000101", workspace_id: workspace, kind: "file", name: "File 99.md", path: "File 99.md", mime_type: "text/markdown", current_version_id: "version" }
    const version = { id: object.current_version_id, object_id: object.id, version_no: 1, size_bytes: 8, mime_type: object.mime_type }
    await page.route(url => url.pathname === "/gateway/v1/workspace-objects/" + object.id, route => route.fulfill({ json: { object: object, version } }))
    await page.route(url => url.pathname === "/gateway/v1/workspace-object-versions/" + version.id + "/content", route => route.fulfill({ json: { object: object, version, content: "ORIGINAL" } }))
    await page.goto(`${origin}/chat`)
    await openWorkspaceRoot(page)
    await page.locator('[data-slot="resource-workbench"]').getByRole("button", { name: "File 99.md", exact: true }).first().click()
    const labels = Object.fromEntries(Object.entries({ settings: "interaction.settings", general: "interaction.general", edit: "workspace.actions.edit", cancel: "common.cancel", close: "common.close", unsaved: "interaction.unsavedTitle", discard: "workspace.actions.discard", appearance: "theme.appearance", dark: "theme.dark", light: "theme.light", system: "theme.system" }).map(([key, path]) => [key, path.split(".").reduce((value, segment) => value[segment], resources[language].translation)]))
    const resource = page.locator('[data-slot="resource-workbench"]')
    const composer = page.locator('[data-slot="chat-workbench"] textarea').first()
    await composer.fill("KEEP_SETTINGS_COMPOSER")
    const composerIdentity = await composer.elementHandle()
    await resource.getByRole("button", { name: labels.edit, exact: true }).click()
    const editor = resource.locator('.cm-content[contenteditable="true"]').first()
    await editor.fill("KEEP_SETTINGS_DIRTY_EDITOR")
    const editorIdentity = await editor.elementHandle()
    const path = page.url(), historyLength = await page.evaluate(() => history.length)
    const trigger = page.getByRole("button", { name: "Fixture owner", exact: true })
    await openSettings(page, "Fixture owner", labels.settings)
    const overlay = page.locator('[data-slot="settings-overlay"]')
    await overlay.waitFor()
    assert.equal(page.url(), path)
    assert.equal(await page.evaluate(() => history.length), historyLength, "ordinary settings is not navigation")
    assert.equal(await page.getByRole("dialog", { name: labels.unsaved, exact: true }).count(), 0, "opening settings never triggers dirty navigation")
    const settingsNav = overlay.getByRole("navigation", { name: labels.settings, exact: true })
    assert.equal(await settingsNav.locator('a[href^="/system/"]').count(), admin ? 2 : 0, "only plans and users are top-level admin entries")
    assert.equal(await settingsNav.locator('a[href="/system/models"],a[href="/system/secrets"]').count(), 0)
    for (const to of ["/account", "/channels", "/agent-nodes"]) assert.equal(await overlay.locator(`a[href="${to}"]`).count(), 1)
    if (testPermissions) {
      const permission = overlay.getByRole("combobox", { name: "New chat permissions", exact: true })
      const choose = async name => {
        await permission.click()
        await page.getByRole("option", { name, exact: true }).click()
      }
      const full = page.getByRole("alertdialog", { name: "Enable full access?" })
      await permission.filter({ hasText: "Use device settings" }).waitFor()
      await choose("Full access")
      await full.getByRole("button", { name: "Cancel" }).click()
      assert.equal(writes.length, 0)
      await choose("Full access")
      await full.getByRole("button", { name: "Enable full access" }).click()
      await permission.filter({ hasText: "Full access" }).waitFor()
      assert.deepEqual(writes, [{ timezone: "UTC", version: 7, defaults_json: {
        workspace_notes_path: "notes", new_conversation_permission: "full",
      } }])
      prefs = { ...prefs, version: 9, defaults_json: { ...prefs.defaults_json, new_conversation_permission: "read_only" } }
      await choose("Standard")
      await permission.filter({ hasText: "Read-only" }).waitFor()
      assert.equal(writes[1].version, 8, "stale saves must not silently replace a newer preference")
      await choose("Use device settings")
      await permission.filter({ hasText: "Use device settings" }).waitFor()
      assert.deepEqual(prefs.defaults_json, { workspace_notes_path: "notes" })
      // An active Radix toast consumes Escape before the settings dialog.
      const notifications = page.locator('[data-slot="toast"]')
      await notifications.filter({ hasText: "Default approval mode saved" }).first().waitFor()
      await notifications.first().waitFor({ state: "detached" })
    }
    const appearance = overlay.getByRole("combobox", { name: labels.appearance, exact: true })
    await appearance.click()
    await page.keyboard.press("Escape")
    assert.ok(await overlay.isVisible(), "Escape dismisses the inner Select before settings")
    assert.equal(await page.getByRole("listbox").count(), 0)
    for (const value of ["dark", "light", "system"]) {
      await appearance.click()
      await page.getByRole("option", { name: labels[value], exact: true }).click()
      assert.equal(await page.evaluate(() => localStorage.getItem("theme")), value)
      if (value === "system") for (const colorScheme of ["dark", "light"]) {
        await page.emulateMedia({ colorScheme })
        await page.waitForFunction(scheme => document.documentElement.classList.contains(scheme), colorScheme)
      }
    }
    const languageSelect = overlay.getByRole("combobox").nth(1)
    await languageSelect.click()
    await page.getByRole("option", { name: language === "en-US" ? "中文" : "English", exact: true }).click()
    await overlay.getByRole("heading", { name: language === "en-US" ? "通用" : "General", exact: true }).waitFor()
    await languageSelect.click()
    await page.getByRole("option", { name: language === "en-US" ? "English" : "中文", exact: true }).click()
    await overlay.getByRole("heading", { name: labels.general, exact: true }).waitFor()
    await appearance.click()
    await page.getByRole("option", { name: labels[theme], exact: true }).click()
    await page.waitForFunction(theme => document.documentElement.classList.contains(theme), theme)
    const modelCopy = resources[language].translation.modelServices
    const modelsTab = overlay.getByRole("button", { name: modelCopy.title, exact: true })
    const modelsPanel = overlay.getByRole("region", { name: modelCopy.title, exact: true })
    await modelsTab.click()
    await modelsPanel.getByText("Local relay", { exact: true }).waitFor()
    assert.equal(await overlay.locator('a[href="/models"]').count(), 1)
    assert.equal(await modelsPanel.locator('a[href="/system/models"],a[href="/system/secrets"]').count(), 0)
    assert.equal(await modelsPanel.getByRole("group", { name: modelCopy.scope }).count(), admin ? 1 : 0)
    if (admin) {
      await modelsPanel.getByRole("button", { name: modelCopy.platform, exact: true }).click()
      const platform = modelsPanel.getByRole("region", { name: modelCopy.platformTitle, exact: true })
      const addProvider = platform.getByRole("button", { name: modelCopy.add, exact: true })
      await addProvider.waitFor()
      assert.equal(await platform.locator('[data-slot="model-provider"]').count(), 0)
      assert.equal(await modelsPanel.getByRole("link", { name: modelCopy.usage, exact: true }).getAttribute("href"), "/system/model-usage")
      assert.equal(await modelsPanel.locator('a[href="/system/models"],a[href="/system/secrets"]').count(), 0)
      assert.equal(await platform.getByRole("list", { name: modelCopy.independentModels, exact: true }).count(), 0)
      assert.equal(await platform.getByRole("button", { name: /手工与图像模型|Manual and image models/ }).count(), 0)
      assert.equal(await platform.getByRole("button", { name: modelCopy.addImageModel, exact: true }).count(), 0)
      await addProvider.click()
      await page.setViewportSize({ width: 320, height: 900 })
      const platformEditor = platform.locator('[data-slot="model-provider-editor"]')
      const customApi = platformEditor.getByRole("button", { name: modelCopy.customApi, exact: true })
      await customApi.click()
      await platformEditor.getByRole("button", { name: modelCopy.addManualModel, exact: true }).waitFor()
      assert.equal(await customApi.getAttribute("aria-pressed"), "true")
      assert.ok(await platformEditor.evaluate(node => node.scrollWidth <= node.clientWidth + 1))
      await page.screenshot({ path: join(output, "platform-model-add-320.png"), animations: "disabled" })
      const addImage = platformEditor.getByRole("button", { name: modelCopy.addImageModel, exact: true })
      await addImage.click()
      const imageEditor = page.getByRole("dialog", { name: modelCopy.addImageModel, exact: true })
      await imageEditor.waitFor()
      await page.keyboard.press("Escape")
      await imageEditor.waitFor({ state: "hidden" })
      await page.waitForFunction(label => document.activeElement?.textContent?.trim() === label, modelCopy.addImageModel)
      assert.ok(await overlay.isVisible())
      await page.setViewportSize({ width: 1440, height: 900 })
      await modelsPanel.getByRole("button", { name: modelCopy.personal, exact: true }).click()
      await modelsPanel.getByText("Local relay", { exact: true }).waitFor()
    }
    assert.equal(page.url(), path)
    assert.equal(await page.evaluate(() => history.length), historyLength)
    await modelsPanel.getByRole("button", { name: modelCopy.add, exact: true }).click()
    const providerEditor = modelsPanel.locator('[data-slot="model-provider-editor"]')
    await providerEditor.getByRole("combobox", { name: modelCopy.provider, exact: true }).waitFor()
    assert.equal(await providerEditor.getByRole("button", { name: modelCopy.addImageModel, exact: true }).count(), 0)
    // Resize the open modal, never move/remount its controls or underlying owners.
    const modalIdentity = await overlay.elementHandle()
    for (const [step, width] of [1440, 1024, 768, 767, 390, 320, 1440].entries()) {
      await page.setViewportSize({ width, height: 900 })
      const geometry = await overlay.evaluate(node => {
        const r = node.getBoundingClientRect(), css = getComputedStyle(node)
        return { x: r.x, y: r.y, width: r.width, height: r.height, columns: css.gridTemplateColumns, radius: css.borderRadius, overflow: document.documentElement.scrollWidth > innerWidth + 1, focusInside: node.contains(document.activeElement) }
      })
      assert.equal(geometry.overflow, false)
      assert.equal(Math.round(geometry.width), width < 768 ? width : Math.min(800, width - 48))
      assert.equal(Math.round(geometry.height), width < 768 ? 900 : 800)
      assert.equal(geometry.radius, width < 768 ? "0px" : "28px")
      if (width >= 768) { assert.ok(geometry.x >= 24); assert.ok(geometry.y >= 24); assert.ok(geometry.columns.startsWith("188px")) }
      assert.equal(geometry.focusInside, true)
      assert.equal(await modelsPanel.evaluate(node => node.scrollWidth <= node.clientWidth + 1), true)
      assert.equal(await providerEditor.evaluate(node => node.scrollWidth <= node.clientWidth + 1), true)
      assert.ok(await modalIdentity.evaluate(node => node.isConnected))
      assert.ok(await editorIdentity.evaluate(node => node.isConnected && node.textContent.includes("KEEP_SETTINGS_DIRTY_EDITOR")))
      assert.ok(await composerIdentity.evaluate(node => node.isConnected && node.value === "KEEP_SETTINGS_COMPOSER"))
      if (step === 0 || width === 320) await page.screenshot({ path: join(output, `${language}-${theme}-${width}.png`) })
      if (width === 320) {
        await providerEditor.getByRole("button", { name: modelCopy.customApi, exact: true }).click()
        await providerEditor.getByLabel(modelCopy.address, { exact: true }).waitFor()
        assert.ok(await providerEditor.evaluate(node => node.scrollWidth <= node.clientWidth + 1))
        await providerEditor.getByRole("button", { name: modelCopy.providerPresets, exact: true }).click()
      }
      await page.keyboard.press("Tab")
      assert.ok(await overlay.evaluate(node => node.contains(document.activeElement)), "modal traps keyboard focus")
    }
    await page.setViewportSize({ width: 1440, height: 600 })
    const short = await overlay.boundingBox()
    assert.equal(Math.round(short.height), 552, "short desktop retains 24px margins")
    assert.equal(Math.round(short.y), 24)
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.keyboard.press("Escape")
    await overlay.waitFor({ state: "hidden" })
    await page.waitForFunction(node => node === document.activeElement, await trigger.elementHandle())
    assert.equal(page.url(), path)
    await openSettings(page, "Fixture owner", labels.settings)
    await overlay.waitFor()
    // Use an actionable backdrop click, not a raw input before Radix's new
    // dismissable-layer effect has installed its document pointer listener.
    await page.locator(".settings-overlay-mask").click({ position: { x: 4, y: 4 } })
    await overlay.waitFor({ state: "hidden" })
    await page.waitForFunction(node => node === document.activeElement, await trigger.elementHandle())
    assert.equal(page.url(), path)
    await openSettings(page, "Fixture owner", labels.settings)
    await overlay.waitFor()
    await overlay.locator('a[href="/channels"]').click()
    await page.waitForURL(origin + "/channels")
    await overlay.waitFor({ state: "hidden" })
    const channelsTitle = resources[language].translation.channels.title
    const pageHeader = resource.locator('[data-slot="app-page-header"]')
    await pageHeader.getByRole("heading", { name: channelsTitle, exact: true, level: 1 }).waitFor()
    assert.equal(await resource.getByText(channelsTitle, { exact: true }).count(), 1)
    assert.equal(await pageHeader.getByRole("navigation").getByRole("link", { name: labels.settings, exact: true }).getAttribute("href"), "/settings")
    await pageHeader.getByRole("button", { name: resources[language].translation.workbench.continueDraft, exact: true }).click()
    await page.waitForURL(path)
    await editor.waitFor()
    assert.equal(await editor.textContent(), "KEEP_SETTINGS_DIRTY_EDITOR", "opening a global page retains the file draft")
    assert.ok(await composerIdentity.evaluate(node => node.isConnected && node.value === "KEEP_SETTINGS_COMPOSER"))
    await page.setViewportSize({ width: 390, height: 900 })
    await page.locator('[data-sidebar-opener]:visible').first().click()
    await openSettings(page, "Fixture owner", labels.settings)
    await overlay.waitFor()
    await page.keyboard.press("Escape")
    await overlay.waitFor({ state: "hidden" })
    await page.waitForFunction(() => document.activeElement?.matches('[data-sidebar-opener]'))
    // Deep link refresh and Back/Forward use exactly the same modal and fallback.
    await page.goto(`${origin}/settings`)
    await overlay.waitFor()
    await page.reload()
    await overlay.waitFor()
    assert.equal(await page.locator('[data-slot="settings-overlay"]').count(), 1)
    await overlay.getByRole("button", { name: labels.close, exact: true }).click()
    await page.waitForURL(origin + "/chat/new")
    await page.waitForFunction(() => document.activeElement?.matches('[data-sidebar-opener]'))
    await page.goto(`${origin}/settings`)
    await overlay.waitFor()
    await page.goBack()
    await page.waitForURL(origin + "/chat/new")
    await overlay.waitFor({ state: "hidden" })
    await page.goForward()
    await overlay.waitFor()
    const changes = apiRequests(fixture.requests).filter(request => request.method !== "GET")
    assert.deepEqual(changes.map(({ method, path }) => [method, path]),
      testPermissions ? Array(3).fill(["PUT", "/gateway/v1/conversations/preferences"]) : [],
      "only the three explicit preference edits can write; navigation never writes, sends or stops")
    assert.deepEqual(fixture.errors, [])
    assert.deepEqual(fixture.unexpected, [])
    await page.close()
  }
  console.log(`Settings overlay: EN/ZH light/dark, provider lists and scopes, responsive geometry, retained drafts, unchanged history, focus, General preferences and deep links passed; ${output}`)
} finally {
  await browser?.close()
  if (production) await new Promise(resolve => server.httpServer.close(resolve))
  else await server.close()
}
