import assert from "node:assert/strict"
import { existsSync, mkdtempSync, rmSync } from "node:fs"
import { createServer } from "vite"
import { chromium } from "playwright-core"
import { openSettings } from "./workbench-resource-browser.mjs"

const executablePath = [
  process.env.CHROME_PATH,
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/chromium",
].find(candidate => candidate && existsSync(candidate))
assert.ok(executablePath)
const cacheDir = mkdtempSync("node_modules/.vite-model-services-")
const server = await createServer({
  root: process.cwd(),
  cacheDir,
  logLevel: "error",
  server: { host: "127.0.0.1", port: 0, watch: null, hmr: false },
})
let browser
try {
  await server.listen()
  const { emptyPlan } = await server.ssrLoadModule("/src/pages/system-management/shared.tsx")
  const { emptyModel } = await server.ssrLoadModule("/src/features/models/model-profile-defaults.ts")
  const origin = `http://127.0.0.1:${server.httpServer.address().port}`
  browser = await chromium.launch({ executablePath, headless: true })
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" })
  page.setDefaultTimeout(10000)
  await page.addInitScript(() => {
    localStorage.setItem("ineffable.ui.language", "en-US")
    localStorage.setItem("ineffable.auth.access_token", "model-fixture-token")
    localStorage.setItem("ineffable.auth.session_id", "model-fixture-session")
    localStorage.setItem("ineffable.auth.access_expires_at", String(Date.now() / 1000 + 3600))
    localStorage.setItem("ineffable.auth.workspace_id", "personal")
    localStorage.setItem("ineffable.chat.new_conversation_draft", "true")
  })

  const migrated = {
    id: "migrated-provider", name: "older.example", protocol: "openai_compatible",
    base_url: "https://older.example/v1", revision: 1, has_key: true,
    candidates: [{ id: "old-model", name: "Existing model" }], models: ["old-model"],
  }
  const standby = { ...migrated, id: "standby-provider", name: "Standby provider", candidates: [], models: [] }
  const image = {
    ...emptyModel, id: "fixture-image", display_name: "Fixture image", upstream_model_name: "image",
    endpoint_kind: "openai_images", upstream_base_url: migrated.base_url, upstream_api_key_ref: "secret://migrated",
    metadata_json: { image_generation: { enabled: true, reservation_credits: 1 } },
  }
  const disabledProfile = {
    ...emptyModel, id: "disabled-profile", display_name: "Paused model", upstream_model_name: "paused",
    upstream_base_url: migrated.base_url, enabled: false,
    service: { id: migrated.id, name: migrated.name, scope: "platform" },
  }
  const savedProfiles = new Map()
  const modelWrites = []
  const keyWrites = []
  let additionalKeyOwner = false
  const scopes = { personal: null, platform: null }
  let geminiDirectoryAvailable = false
  let platformAccess = []
  const accessWrites = []
  let holdNextPlanRead = false
  let releaseStalePlanRead
  let signalStalePlanRead
  const stalePlanReadStarted = new Promise(resolve => { signalStalePlanRead = resolve })
  let holdNextGrantResponse = false
  let releaseGrantResponse
  let signalGrantWritten
  const grantWritten = new Promise(resolve => { signalGrantWritten = resolve })
  let conflictOnce = true
  let finishPersonalPreview
  const personalPreviewGate = new Promise(resolve => { finishPersonalPreview = resolve })
  const actions = []
  const errors = []
  page.on("pageerror", error => errors.push(error.message))
  const candidates = [
    { id: "fixture-chat", name: "Fixture Chat" },
    { id: "fixture-alt", name: "Fixture Other" },
  ]
  const catalogLevels = { efforts: ["low", "medium", "high"], default_effort: null }
  const catalogDetails = { context_window_tokens: 64000, max_output_tokens: 4096, supports_vision: false }
  const { mergeCatalogDetails, editedModel } = await server.ssrLoadModule("/src/features/models/model-provider-draft.ts")
  const previous = { id: "chat", details: { context_window_tokens: null, max_output_tokens: 2048, supports_vision: true } }
  const imported = { ...previous, details: mergeCatalogDetails(previous, { ...previous, details: catalogDetails }) }
  assert.deepEqual(editedModel(imported, previous).details, { ...previous.details, context_window_tokens: 64000 })
  assert.equal(editedModel({ ...previous, window_hint: { tokens: 1000000, source: "estimated" } }, previous).details, undefined)
  let partialPlatformCatalog = false
  const platformModel = {
    ...candidates[0],
    reasoning: { efforts: ["low", "high"], default_effort: "high", wire_values: { high: "max" } },
    details: { context_window_tokens: 128000, max_output_tokens: 8192, supports_vision: true },
  }
  const profiles = () => Object.entries(scopes).flatMap(([scope, service]) =>
    service?.models.map(model => ({
      ...emptyModel,
      id: `${scope}-${model}`,
      display_name: service.candidates.find(candidate => candidate.id === model)?.name ?? model,
      upstream_model_name: model,
      upstream_base_url: service.base_url,
      endpoint_kind: service.protocol,
      reasoning: service.candidates.find(candidate => candidate.id === model)?.reasoning
        ?? (model === "fixture-chat" ? catalogLevels : undefined),
      usable: scope === "personal" || platformAccess.some(row => row.model_profile_id === `platform-${model}` && row.usable),
      service: { id: service.id, name: service.name, scope },
      enabled: true,
      usage_multiplier: scope === "personal" ? 0 : 1,
      ...savedProfiles.get(`${scope}-${model}`),
    })) ?? [],
  )
  await page.route("**/gateway/v1/**", async route => {
    const path = new URL(route.request().url()).pathname
    const personal = path.startsWith("/gateway/v1/models/services")
    if (personal || path.startsWith("/gateway/v1/admin/model-services")) {
      const scope = personal ? "personal" : "platform"
      const service = scopes[scope]
      if (route.request().method() === "GET") {
        return route.fulfill({ json: { services: [
          ...(scope === "platform" ? [migrated, standby] : []),
          ...(service ? [service] : []),
        ] } })
      }
      const payload = route.request().postDataJSON()
      if (path.endsWith("/preview")) {
        actions.push([scope, "preview"])
        if (payload.api_key === "fixture-wrong") {
          return route.fulfill({ status: 502, json: { error: "model service returned HTTP 401" } })
        }
        if (payload.protocol === "gemini_api") {
          assert.equal(payload.api_key, "fixture-preset-key")
          if (geminiDirectoryAvailable) {
            return route.fulfill({ json: { candidates: [
              { id: "fixture-unlisted" },
              { id: "gemini-3.1-pro-preview", catalog_reasoning: { efforts: ["low", "medium", "high"] } },
            ] } })
          }
          return route.fulfill({ status: 502, json: { error: "provider does not expose a model directory" } })
        }
        assert.equal(payload.base_url.replace(/\/+$/, ""), "https://relay.example/v1")
        assert.equal(payload.protocol, personal ? "openai_compatible" : "anthropic_messages")
        if (service) {
          assert.deepEqual(payload.target, { id: service.id, revision: service.revision })
          assert.equal(payload.api_key, undefined)
        } else {
          assert.equal(payload.target, undefined)
          assert.equal(payload.api_key, "fixture-key")
        }
        if (personal) await personalPreviewGate
        return route.fulfill({ json: {
          candidates: [
            { ...candidates[0], catalog_reasoning: catalogLevels, window_hint: { tokens: 1000000, source: "estimated" }, details: personal ? undefined
              : partialPlatformCatalog ? { ...catalogDetails, max_output_tokens: null, supports_vision: null }
              : catalogDetails },
            candidates[1],
          ],
        } })
      }
      actions.push([scope, payload.action])
      if (payload.action === "create") {
        if (payload.name === "Google Gemini") {
          assert.equal(scope, "personal")
          assert.equal(payload.api_key, "fixture-preset-key")
          assert.equal(payload.protocol, "gemini_api")
          assert.equal(payload.base_url, "https://generativelanguage.googleapis.com/v1beta")
          assert.deepEqual(payload.selection.models, [{ id: "fixture-unlisted" }])
        } else {
          assert.equal(payload.api_key, "fixture-key")
          assert.equal(payload.name, "relay.example")
          assert.equal(payload.protocol, scope === "personal" ? "openai_compatible" : "anthropic_messages")
          assert.deepEqual(payload.selection.models, [personal ? candidates[0] : platformModel])
        }
        assert.equal(payload.selection.plan_id, personal ? undefined : "free")
        assert.equal(service, null, "preview and selection must leave the saved provider untouched")
        scopes[scope] = {
          id: scope + "-provider", name: payload.name, protocol: payload.protocol,
          base_url: payload.base_url, revision: 1, has_key: true,
          candidates: payload.selection.models, models: payload.selection.models.map(model => model.id),
        }
        if (!personal) platformAccess = [{ plan_id: "free", model_profile_id: "platform-fixture-chat", visible: true, usable: true }]
      } else if (payload.action === "update") {
        assert.equal(scope, "personal")
        assert.equal(payload.id, service.id)
        assert.equal(payload.revision, service.revision)
        assert.equal(payload.api_key, undefined)
        assert.equal(payload.name, "Renamed relay")
        if (payload.selection.models === null) {
          assert.equal(payload.base_url, "https://relay.example/v1/")
          if (conflictOnce) {
            conflictOnce = false
            scopes[scope] = { ...service, revision: service.revision + 1 }
            return route.fulfill({ status: 409, json: { error: "model service changed" } })
          }
          scopes[scope] = { ...service, revision: service.revision + 1, name: payload.name }
        } else {
          if (payload.selection.models.length) {
            assert.equal(payload.base_url, "https://relay.example/v1/")
            assert.deepEqual(payload.selection.models, [{ id: "fixture-chat" }, { id: "fixture-extra" }])
          }
          scopes[scope] = {
            ...service, revision: service.revision + 1,
            candidates: [...service.candidates, ...payload.selection.models.filter(model => !service.candidates.some(candidate => candidate.id === model.id))],
            models: payload.selection.models.map(model => model.id).sort(),
          }
        }
      } else if (payload.action === "remove") {
        assert.equal(payload.id, service.id)
        assert.equal(payload.revision, service.revision)
        scopes[scope] = null
        return route.fulfill({ json: { id: null, service: null } })
      } else {
        assert.fail("unexpected model service action " + payload.action)
      }
      return route.fulfill({ json: { id: scopes[scope].id, service: scopes[scope] } })
    }
    if (path.endsWith("/subscribe")) return route.fulfill({ contentType: "text/event-stream", body: ": heartbeat\n\n" })
    let body = { items: [], environments: [], providers: [], workspaces: [], events: [] }
    if (path.endsWith("auth/me")) body = {
      user: { id: "fixture-owner", role: "admin", status: "active", display_name: "Fixture owner" },
      workspaces: [{ id: "personal", name: "Personal", workspace_type: "personal" }],
    }
    else if (path.endsWith("conversations/list")) body = { conversations: [] }
    else if (path.endsWith("conversations/preferences")) body = { timezone: "UTC", version: 0, defaults_json: {} }
    else if (path.endsWith("workspace-invitations/incoming")) body = { invitations: [] }
    else if (path.endsWith("models/profiles")) body = {
      profiles: profiles().filter(profile => profile.service.scope === "personal" ||
        platformAccess.some(row => row.model_profile_id === profile.id && row.visible)),
    }
    else if (path.endsWith("admin/models")) body = { profiles: [image, disabledProfile, ...profiles().filter(profile => profile.service.scope === "platform")] }
    else if (/\/admin\/models\/[^/]+$/.test(path)) {
      const id = path.split("/").at(-1)
      const profile = [image, disabledProfile, ...profiles()].find(item => item.id === id)
      assert.ok(profile)
      if (route.request().method() === "PUT") {
        const update = route.request().postDataJSON()
        modelWrites.push({ id, update })
        const saved = { ...profile, ...update }
        savedProfiles.set(id, update)
        body = { profile: saved }
      } else body = { profile }
    }
    else if (path.endsWith("plan-model-access")) {
      if (route.request().method() === "PATCH") {
        const access = route.request().postDataJSON()
        accessWrites.push(access)
        platformAccess = [access]
        if (holdNextGrantResponse) {
          holdNextGrantResponse = false
          await new Promise(resolve => {
            releaseGrantResponse = resolve
            signalGrantWritten()
          })
        }
        body = { access }
      } else body = { access: platformAccess }
    }
    else if (path.endsWith("llm/secrets")) {
      const secret = { secret_ref: "secret://migrated", has_secret: true, status: "active", metadata_json: { fixture: true } }
      if (route.request().method() === "PUT") {
        keyWrites.push(route.request().postDataJSON())
        body = { secret }
      } else body = {
        secrets: [secret],
        references: [
          { secret_ref: secret.secret_ref, service_id: migrated.id, service_name: migrated.name, model_profile_id: "old", model_name: "Existing model", model_enabled: true },
          { secret_ref: secret.secret_ref, service_id: null, service_name: null, model_profile_id: image.id, model_name: image.display_name, model_enabled: true },
          ...(additionalKeyOwner ? [{ secret_ref: secret.secret_ref, service_id: "second", service_name: "Second provider", model_profile_id: null }] : []),
          { secret_ref: "env:FIXTURE_KEY", service_id: standby.id, service_name: standby.name, model_profile_id: null, model_name: null, model_enabled: false },
        ],
      }
    }
    else if (path.endsWith("admin/plans")) body = { plans: [{ ...emptyPlan, id: "free", name: "free", display_name: "Free", enabled: true }] }
    else if (path.endsWith("admin/plans/insights")) body = { insights: [] }
    else if (path.endsWith("admin/plans/free/models")) {
      body = { access: platformAccess }
      if (holdNextPlanRead) {
        holdNextPlanRead = false
        await new Promise(resolve => {
          releaseStalePlanRead = resolve
          signalStalePlanRead()
        })
      }
    }
    else if (path.endsWith("/usage/timeseries")) body = { points: [], has_data: false }
    else if (path.endsWith("/usage/monthly")) body = {
      usage: [{ model_profile_id: disabledProfile.id, period_yyyymm: "202609", request_count: 3, raw_total_tokens: 1234, charged_credits: 2 }],
    }
    return route.fulfill({ json: body })
  })

  const overlay = page.getByRole("dialog", { name: "Settings", exact: true })
  const personalSection = overlay.getByRole("region", { name: "Personal model providers" })
  const platformSection = overlay.getByRole("region", { name: "Platform model providers" })
  const configure = page.getByRole("button", { name: "Configure model providers", exact: true })
  const modelDialog = page.getByRole("dialog", { name: "Choose models", exact: true })
  const chatModel = modelDialog.getByRole("checkbox", { name: /^Fixture Chat/ })
  const otherModel = modelDialog.getByRole("checkbox", { name: /^Fixture Other/ })
  const applySelection = modelDialog.getByRole("button", { name: "Confirm", exact: true })
  const composer = page.locator('[data-slot="chat-workbench"] textarea').first()
  const picker = page.getByRole("button", { name: /Choose a model:/ })
  const openComposerModels = async () => {
    await picker.click()
    await page.getByRole("button", { name: /^Model / }).click()
  }
  await page.goto(origin + "/chat")
  await composer.fill("Keep this draft through model setup")
  const chatUrl = page.url()
  const chatHistoryLength = await page.evaluate(() => history.length)
  await openSettings(page, "Fixture owner")
  await overlay.getByRole("button", { name: "Models", exact: true }).click()
  await page.setViewportSize({ width: 320, height: 740 })

  for (const scope of ["personal", "platform"]) {
    const section = scope === "personal" ? personalSection : platformSection
    if (scope === "platform") {
      await page.setViewportSize({ width: 1440, height: 900 })
      await openSettings(page, "Fixture owner")
      await overlay.getByRole("button", { name: "Models", exact: true }).click()
      await overlay.getByRole("button", { name: "Platform", exact: true }).click()
      await overlay.getByRole("link", { name: "Model usage", exact: true }).click()
      await page.waitForURL(origin + "/system/model-usage")
      await page.getByText("Model usage trend", { exact: true }).waitFor()
      assert.equal(await page.getByRole("button", { name: /add.*model|edit model/i }).count(), 0)
      await page.getByRole("combobox", { name: "Usage month" }).click()
      await page.getByRole("option", { name: "2026-09", exact: true }).click()
      await page.getByRole("row").filter({ hasText: "Paused model" }).waitFor()
      await page.goto(origin + "/system/models")
      await page.waitForURL(origin + "/settings?section=platform")
      await page.setViewportSize({ width: 390, height: 844 })
      await overlay.waitFor()
      assert.equal(await overlay.getByRole("button", { name: "Platform", exact: true }).getAttribute("aria-pressed"), "true")
      await overlay.getByRole("button", { name: "Models", exact: true }).click()
      const providerEditor = section.locator('[data-slot="model-provider-editor"]')
      await section.getByRole("button", { name: "Edit older.example", exact: true }).click()
      await providerEditor.getByRole("button", { name: "Choose models", exact: true }).click()
      assert.equal(await modelDialog.getByRole("checkbox", { name: /^Existing model/ }).isChecked(), true)
      await modelDialog.getByRole("button", { name: "Cancel", exact: true }).click()
      await providerEditor.getByRole("button", { name: "Manage referenced key", exact: true }).click()
      const keyEditor = page.getByRole("dialog", { name: "Manage referenced key", exact: true })
      await keyEditor.getByText("older.example", { exact: true }).waitFor()
      await keyEditor.getByText("Fixture image", { exact: true }).waitFor()
      const replacement = keyEditor.locator('input[type="password"]')
      assert.equal(await replacement.inputValue(), "")
      await replacement.fill("rotated-fixture-key")
      additionalKeyOwner = true
      await keyEditor.getByRole("button", { name: "Save secret", exact: true }).click()
      await keyEditor.getByRole("alert").filter({ hasText: "affected connections changed" }).waitFor()
      await keyEditor.getByText("Second provider", { exact: true }).waitFor()
      assert.equal(keyWrites.length, 0, "a changing sharing scope must be shown before rotation")
      await keyEditor.getByRole("button", { name: "Save secret", exact: true }).click()
      await keyEditor.waitFor({ state: "hidden" })
      assert.deepEqual(keyWrites, [{ secret_ref: "secret://migrated", secret: "rotated-fixture-key", status: "active", metadata_json: { fixture: true } }])
      await section.getByRole("button", { name: "Collapse older.example", exact: true }).click()
      await section.getByRole("button", { name: "Edit Standby provider", exact: true }).click()
      await section.getByText("env:FIXTURE_KEY", { exact: true }).waitFor()
      assert.equal(await providerEditor.getByRole("button", { name: "Manage referenced key", exact: true }).count(), 0)
      assert.equal(await section.getByLabel("API key", { exact: true }).count(), 0)
      assert.equal(await section.getByText("Remove saved key", { exact: true }).count(), 0)
      await section.getByRole("button", { name: "Switch to a dedicated key", exact: true }).click()
      await section.getByLabel("Dedicated provider API key", { exact: true }).fill("staged-fixture-key")
      await section.getByRole("button", { name: "Cancel key replacement", exact: true }).click()
      assert.equal(await section.getByLabel("Dedicated provider API key", { exact: true }).count(), 0)
      assert.equal(await section.getByRole("button", { name: "Save provider", exact: true }).isDisabled(), true)
      await section.getByRole("button", { name: "Collapse Standby provider", exact: true }).click()
      await section.getByRole("button", { name: "View models for older.example", exact: true }).click()
      const paused = section.getByRole("listitem").filter({ hasText: "Paused model" }).filter({ has: page.getByText("Disabled", { exact: true }) })
      await paused.getByRole("button", { name: "Parameters", exact: true }).click()
      const pausedEditor = page.getByRole("dialog", { name: "Edit model", exact: true })
      await pausedEditor.getByLabel("Upstream model name").waitFor()
      assert.equal(await pausedEditor.getByLabel("Upstream model name").inputValue(), "paused")
      await pausedEditor.getByRole("button", { name: "Close", exact: true }).click()
      await section.getByRole("button", { name: "View models for older.example", exact: true }).click()
    }
    assert.equal(await section.locator('[data-slot="model-provider-editor"]').count(), 0)
    await section.getByRole("button", { name: "Add model provider", exact: true }).click()
    await section.getByRole("button", { name: "Custom API", exact: true }).click()
    if (scope === "platform") {
      await section.getByRole("combobox", { name: "API protocol" }).click()
      await page.getByRole("option", { name: "Anthropic Messages", exact: true }).click()
    }
    await section.getByLabel("Base URL").fill("https://relay.example/v1")
    const key = section.getByLabel("API key", { exact: true })
    const fetch = section.getByRole("button", { name: "Fetch available models", exact: true })
    const save = section.getByRole("button", { name: "Save provider", exact: true })
    assert.equal(await save.isDisabled(), true)
    if (scope === "personal") {
      await key.fill("fixture-wrong")
      await fetch.click()
      await section.locator('[data-slot="model-provider-editor"]').getByRole("alert")
        .filter({ hasText: "model service returned HTTP 401" }).waitFor()
      assert.equal(await section.getByLabel("Base URL").inputValue(), "https://relay.example/v1")
      assert.equal(scopes.personal, null)
    }
    await key.fill("fixture-key")
    await fetch.click()
    if (scope === "personal") {
      assert.equal(await overlay.getByRole("button", { name: "Close", exact: true }).isDisabled(), true)
      assert.equal(await overlay.getByRole("button", { name: "Platform", exact: true }).isDisabled(), true)
      await page.keyboard.press("Escape")
      assert.ok(await overlay.isVisible())
      finishPersonalPreview()
    }
    await modelDialog.waitFor()
    await modelDialog.getByText(scope === "personal" ? "Estimated 1000000" : "64000", { exact: true }).waitFor()
    assert.equal(scopes[scope], null)
    assert.ok(await modelDialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1 && el.getBoundingClientRect().right <= innerWidth))
    assert.ok(await modelDialog.evaluate(el => {
      const [cancel, confirm] = el.querySelectorAll('[data-slot="app-dialog-footer"] button')
      return cancel && confirm && Math.abs(cancel.getBoundingClientRect().top - confirm.getBoundingClientRect().top) < 1
    }), "Model selection actions stay on one row at narrow widths")
    if (scope === "personal") {
      const search = modelDialog.getByRole("searchbox", { name: "Search models", exact: true })
      assert.equal(await search.evaluate(el => el === document.activeElement), true)
      assert.equal(await otherModel.isChecked(), true, "the initial import starts with the discovered models selected")
      await chatModel.uncheck()
      await search.fill("fixture-chat")
      assert.equal(await otherModel.count(), 0)
      await modelDialog.getByRole("button", { name: "Select all results", exact: true }).click()
      await modelDialog.getByText("2 selected", { exact: true }).waitFor()
      await modelDialog.getByRole("button", { name: "Deselect all results", exact: true }).click()
      await modelDialog.getByText("1 selected", { exact: true }).waitFor()
      await search.fill("fixture other")
      assert.equal(await otherModel.isChecked(), true)
      await search.fill("missing model")
      await modelDialog.getByText("No matching models", { exact: true }).waitFor()
      await search.fill("")
      const refreshModels = modelDialog.getByRole("button", { name: "Refresh model list", exact: true })
      const refreshed = page.waitForResponse(response => response.url().endsWith("/models/services/preview"))
      await refreshModels.click()
      await refreshed
      await refreshModels.waitFor()
      assert.equal(scopes.personal, null)
      assert.equal(await otherModel.isChecked(), true)
      await page.keyboard.press("Escape")
      await modelDialog.waitFor({ state: "hidden" })
      await page.waitForFunction(el => el === document.activeElement, await fetch.elementHandle())
      assert.equal(scopes.personal, null)
      assert.equal(await key.inputValue(), "fixture-key")
      assert.equal(await save.isDisabled(), true)
      await fetch.click()
      assert.equal(await otherModel.isChecked(), true)
    }
    await chatModel.check()
    await otherModel.uncheck()
    if (scope === "platform") {
      await modelDialog.getByRole("combobox", { name: "Grant plan access to selected models" }).click()
      await page.getByRole("option", { name: "Free", exact: true }).click()
    }
    await applySelection.click()
    await modelDialog.waitFor({ state: "hidden" })
    assert.equal(scopes[scope], null)
    if (scope === "platform") {
      assert.deepEqual(platformAccess, [])
      const row = section.locator('[data-slot="provider-model-row"]')
      await row.getByRole("textbox", { name: "Model display name", exact: true }).focus()
      assert.equal(await row.getByRole("switch", { name: "Reasoning effort" }).getAttribute("aria-checked"), "true")
      await row.getByText("Levels from the model catalog", { exact: true }).waitFor()
      await row.getByRole("button", { name: "Remove Medium level", exact: true }).click()
      assert.deepEqual(await row.locator('input[aria-label^="API value"]').evaluateAll(inputs => inputs.map(input => input.getAttribute("aria-label"))), [
        "API value for Low", "API value for High",
      ])
      const highValue = row.getByRole("textbox", { name: "API value for High", exact: true })
      await highValue.fill("max")
      const level = row.getByRole("combobox", { name: "Level 2", exact: true })
      await level.selectOption("off")
      const offValue = row.getByRole("textbox", { name: "API value for Off", exact: true })
      assert.equal(await offValue.inputValue(), "")
      await offValue.fill("none")
      await level.selectOption("high")
      assert.equal(await highValue.inputValue(), "high")
      await highValue.fill("max")
      await row.getByRole("button", { name: "Custom effort level", exact: true }).click()
      const customLevel = row.getByRole("textbox", { name: "Effort level ID", exact: true })
      await customLevel.fill("long")
      await customLevel.press("Enter")
      assert.equal(await row.getByRole("textbox", { name: "API value for long", exact: true }).inputValue(), "long")
      await row.getByRole("button", { name: "Remove long level", exact: true }).click()
      await row.getByRole("combobox", { name: "Default level", exact: true }).click()
      await page.getByRole("option", { name: "High", exact: true }).click()
      const capacity = row.getByRole("spinbutton", { name: "Context window" })
      assert.equal(await capacity.inputValue(), "64000")
      await capacity.fill("")
      assert.equal(await capacity.getAttribute("placeholder"), "Estimated 1000000")
      await capacity.fill("128000")
      await row.getByRole("spinbutton", { name: "Maximum output tokens" }).fill("8192")
      await row.getByRole("checkbox", { name: "Images" }).check()
      const refreshed = page.waitForResponse(response => response.url().endsWith("/admin/model-services/preview"))
      await fetch.click()
      await refreshed
      await applySelection.click()
      await modelDialog.waitFor({ state: "hidden" })
      assert.equal(await row.getByRole("button", { name: "Remove Medium level", exact: true }).count(), 0)
      assert.equal(await row.getByRole("textbox", { name: "API value for High", exact: true }).inputValue(), "max")
      assert.equal(await row.getByRole("combobox", { name: "Default level", exact: true }).textContent(), "High")
      assert.equal(await row.getByRole("spinbutton", { name: "Maximum output tokens" }).inputValue(), "8192")
      assert.equal(scopes.platform, null, "inline model edits stay in the provider draft until saved")
    }
    await save.click()
    const provider = section.locator('[data-slot="model-provider"]').filter({ hasText: "relay.example" })
    await provider.getByRole("button", { name: "Edit relay.example", exact: true }).waitFor()
    await provider.getByText("1 enabled", { exact: false }).waitFor()
    await provider.getByRole("img", { name: "API key configured", exact: true }).waitFor()
    assert.equal(await section.getByLabel("API key", { exact: true }).count(), 0)
    assert.ok(await section.evaluate(el => el.scrollWidth <= el.clientWidth + 1))
    if (scope === "personal") {
      await overlay.getByRole("button", { name: "Close", exact: true }).click()
      assert.equal(page.url(), chatUrl)
      assert.equal(await page.evaluate(() => history.length), chatHistoryLength)
      assert.equal(await composer.inputValue(), "Keep this draft through model setup")
      await openComposerModels()
      await page.getByRole("option", { name: "Fixture Chat · Personal · relay.example" }).click()
      const chatModelTrigger = page.getByRole("button", { name: /^Choose a model: Fixture Chat · Personal · relay.example/ })
      await chatModelTrigger.click()
      await page.getByRole("button", { name: /^Reasoning effort/ }).click()
      const efforts = page.getByRole("listbox", { name: "Reasoning effort" })
      assert.deepEqual(await efforts.getByRole("option").allTextContents(), ["Default", "Low", "Medium", "High"])
      await efforts.getByRole("option", { name: "High", exact: true }).click()
      await page.getByRole("button", { name: /^Choose a model: Fixture Chat · Personal · relay.example · Reasoning effort High$/ }).waitFor()
    } else {
      await provider.getByRole("button", { name: "Edit relay.example", exact: true }).click()
      const row = provider.locator('[data-slot="provider-model-row"]')
      await row.getByRole("button", { name: "Expand settings for Fixture Chat", exact: true }).click()
      assert.equal(await row.getByRole("textbox", { name: "API value for High", exact: true }).inputValue(), "max")
      await row.getByRole("textbox", { name: "Model display name", exact: true }).fill("Customized chat")
      const restore = provider.getByRole("button", { name: "Restore model defaults", exact: true })
      const contextLimit = row.getByRole("spinbutton", { name: "Context window" })
      const outputLimit = row.getByRole("spinbutton", { name: "Maximum output tokens" })
      partialPlatformCatalog = true
      await restore.click()
      await page.waitForFunction(el => el.value === "64000", await contextLimit.elementHandle())
      assert.equal(await outputLimit.inputValue(), "8192")
      assert.equal(await row.getByRole("checkbox", { name: "Images" }).isChecked(), true)
      partialPlatformCatalog = false
      await restore.click()
      await page.waitForFunction(el => el.value === "4096", await outputLimit.elementHandle())
      assert.equal(await row.getByRole("textbox", { name: "Model display name", exact: true }).inputValue(), "Fixture Chat")
      assert.equal(await contextLimit.inputValue(), "64000")
      assert.equal(await row.getByRole("checkbox", { name: "Images" }).isChecked(), false)
      assert.equal(await row.getByRole("combobox", { name: "Default level", exact: true }).textContent(), "Provider default")
      assert.equal(await row.getByRole("textbox", { name: "API value for High", exact: true }).inputValue(), "high")
      assert.equal(scopes.platform.candidates[0].details.max_output_tokens, 8192, "restoration stays in the provider draft")
      await provider.getByRole("button", { name: "Cancel", exact: true }).click()
      const planDialog = page.getByRole("dialog", { name: "Plan access", exact: true })
      const planAccess = provider.getByRole("button", { name: "Plan access", exact: true })
      await provider.getByText("Available to Free", { exact: true }).waitFor()
      for (const [choice, label] of [
        ["Show in model catalog", "Awaiting plan access"],
        ["Available in conversation", "Available to Free"],
      ]) {
        await planAccess.click()
        await planDialog.getByRole("combobox", { name: "Free", exact: true }).click()
        await page.getByRole("option", { name: choice, exact: true }).click()
        await planDialog.getByRole("button", { name: "Save", exact: true }).click()
        await planDialog.waitFor({ state: "hidden" })
        await provider.getByText(label, { exact: true }).waitFor()
      }
      const beforeEdit = page.url()
      await provider.getByRole("button", { name: "Parameters", exact: true }).click()
      const parameters = page.getByRole("dialog", { name: "Edit model", exact: true })
      const upstream = parameters.getByLabel("Upstream model name")
      await upstream.waitFor()
      assert.equal(await parameters.getByLabel("Upstream model name").inputValue(), "fixture-chat")
      assert.equal(await upstream.isDisabled(), true)
      assert.equal(await parameters.getByLabel("Context length", { exact: true }).count(), 0)
      assert.equal(await parameters.getByLabel("Display name", { exact: true }).count(), 0)
      await parameters.getByRole("button", { name: "Advanced settings", exact: true }).click()
      await parameters.getByLabel("Temperature", { exact: true }).fill("0.25")
      await parameters.getByRole("button", { name: "Save model", exact: true }).click()
      await parameters.waitFor({ state: "hidden" })
      assert.equal(page.url(), beforeEdit)
      assert.equal(modelWrites[0].id, "platform-fixture-chat")
      assert.equal(modelWrites[0].update.default_temperature, 0.25)
      assert.equal(modelWrites[0].update.upstream_api_key_ref, null)
      assert.equal(modelWrites[0].update.upstream_base_url, "https://relay.example/v1")
      assert.equal(modelWrites[0].update.endpoint_kind, "anthropic_messages")
      await provider.getByText("Available to Free", { exact: true }).waitFor()
      const standalone = section.getByRole("list", { name: "Standalone models", exact: true })
      await standalone.getByRole("listitem").filter({ hasText: "Fixture image" }).getByRole("button", { name: "Parameters", exact: true }).click()
      await parameters.getByLabel("Upstream model name").waitFor()
      assert.equal(await parameters.getByLabel("Upstream model name").inputValue(), "image")
      assert.equal(await parameters.getByLabel(/Secret reference/).inputValue(), "secret://migrated")
      await parameters.getByRole("button", { name: "Close", exact: true }).click()
    }
  }

  await page.goto(origin + "/system/models?model=disabled-profile")
  await page.waitForURL(origin + "/settings?section=platform&model=disabled-profile")
  const linkedEditor = page.getByRole("dialog", { name: "Edit model", exact: true })
  await linkedEditor.getByLabel("Upstream model name").waitFor()
  assert.equal(await linkedEditor.getByLabel("Upstream model name").inputValue(), "paused")
  await page.setViewportSize({ width: 1440, height: 900 })
  async function choosePlatformAccess(choice) {
    await openSettings(page, "Fixture owner")
    await overlay.getByRole("button", { name: "Models", exact: true }).click()
    await overlay.getByRole("button", { name: "Platform", exact: true }).click()
    const provider = platformSection.locator('[data-slot="model-provider"]').filter({ hasText: "relay.example" })
    await provider.getByRole("button", { name: /view.*relay\.example/i }).click()
    await provider.getByRole("button", { name: "Plan access", exact: true }).click()
    const grant = page.getByRole("dialog", { name: "Plan access", exact: true })
    await grant.getByRole("combobox", { name: "Free", exact: true }).click()
    await page.getByRole("option", { name: choice, exact: true }).click()
    return grant
  }

  async function changePlatformAccess(choice) {
    const grant = await choosePlatformAccess(choice)
    await grant.getByRole("button", { name: "Save", exact: true }).click()
    await grant.waitFor({ state: "hidden" })
    await overlay.getByRole("button", { name: "Close", exact: true }).click()
  }

  await page.goto(origin + "/chat")
  await openSettings(page, "Fixture owner")
  holdNextPlanRead = true
  await overlay.getByRole("link", { name: "Plan management", exact: true }).click()
  await page.waitForURL(origin + "/system/plans")
  await stalePlanReadStarted
  const detachedGrant = await choosePlatformAccess("Show in model catalog")
  holdNextGrantResponse = true
  await detachedGrant.getByRole("button", { name: "Save", exact: true }).click()
  await grantWritten
  await page.evaluate(() => history.back())
  await page.waitForURL(url => url.pathname.startsWith("/chat"))
  await detachedGrant.waitFor({ state: "hidden" })
  const patchResponse = page.waitForResponse(response =>
    response.url().endsWith("/admin/plan-model-access") && response.request().method() === "PATCH")
  releaseGrantResponse()
  await (await patchResponse).finished()
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  await page.evaluate(() => history.forward())
  await page.waitForURL(origin + "/system/plans")
  const freeRow = page.getByRole("row").filter({ hasText: "Free" }).first()
  await freeRow.getByRole("button", { name: "Edit", exact: true }).click()
  const planEditor = page.getByRole("dialog", { name: "Edit plan", exact: true })
  const platformChoice = planEditor.getByRole("combobox", { name: "Access for Fixture Chat" })
  await platformChoice.waitFor()
  assert.equal(await platformChoice.textContent(), "Show in model catalog")
  await planEditor.getByRole("button", { name: "Cancel", exact: true }).click()
  await freeRow.getByRole("button", { name: "Expand plan access", exact: true }).click()
  const planDetails = freeRow.locator("xpath=following-sibling::tr[1]")
  const oldResponse = page.waitForResponse(response => response.url().endsWith("/admin/plans/free/models") &&
    response.json().then(body => body.access[0]?.usable === true))
  releaseStalePlanRead()
  await (await oldResponse).finished()
  await planDetails.getByText("Show in model catalog", { exact: true }).waitFor()

  await page.goto(origin + "/models")
  const catalog = page.locator('[data-slot="model-profile-grid"]')
  const platformName = "Fixture Chat · Platform · relay.example"
  await catalog.getByText(platformName, { exact: true }).waitFor()
  await catalog.getByText("Catalog only", { exact: true }).waitFor()
  assert.equal(await page.locator('[data-slot="metric-page-metrics"]').count(), 0, "the model catalog starts with search and results")
  const catalogSearch = page.getByPlaceholder("Search model name or ID")
  await catalogSearch.fill("No such model")
  await page.getByText("No matching models", { exact: true }).waitFor()
  await catalogSearch.clear()
  await catalog.getByText(platformName, { exact: true }).waitFor()
  await page.goto(origin + "/chat")
  await openComposerModels()
  await page.getByRole("option", { name: "Fixture Chat · Personal · relay.example" }).waitFor()
  assert.equal(await page.getByRole("option", { name: platformName }).count(), 0)
  await page.keyboard.press("Escape")
  await page.keyboard.press("Escape")
  await changePlatformAccess("Private")
  await page.goto(origin + "/models")
  await catalog.getByText("Fixture Chat · Personal · relay.example", { exact: true }).waitFor()
  assert.equal(await catalog.getByText(platformName, { exact: true }).count(), 0)
  await page.goto(origin + "/chat")
  await openComposerModels()
  await page.getByRole("option", { name: "Fixture Chat · Personal · relay.example" }).waitFor()
  assert.equal(await page.getByRole("option", { name: platformName }).count(), 0)
  await page.keyboard.press("Escape")
  await page.keyboard.press("Escape")
  await changePlatformAccess("Available in conversation")

  await page.goto(origin + "/chat")
  await page.setViewportSize({ width: 1440, height: 900 })
  await openComposerModels()
  for (const label of ["Personal", "Platform"]) {
    await page.getByRole("option", { name: `Fixture Chat · ${label} · relay.example` }).waitFor()
  }
  await page.getByRole("option", { name: "Fixture Chat · Personal · relay.example" }).click()
  await page.getByRole("button", { name: /^Choose a model: Fixture Chat · Personal · relay.example/ }).waitFor()
  await page.goto(origin + "/models")
  await configure.click()
  assert.equal(page.url(), origin + "/models")
  await personalSection.getByRole("button", { name: "Edit relay.example", exact: true }).click()
  assert.equal(await personalSection.getByLabel("API key", { exact: true }).inputValue(), "")
  const originalProvider = scopes.personal
  await personalSection.getByRole("button", { name: "Fetch available models", exact: true }).click()
  await modelDialog.getByRole("checkbox", { name: /^Fixture Chat/ }).waitFor()
  assert.equal(await chatModel.isChecked(), true)
  await modelDialog.getByRole("button", { name: "Cancel", exact: true }).click()
  assert.equal(scopes.personal, originalProvider)
  const personalEditor = personalSection.locator('[data-slot="model-provider-editor"]')
  const usingSavedKey = personalEditor.getByText("Using the saved API key", { exact: true })
  await usingSavedKey.waitFor()
  await personalEditor.getByRole("button", { name: "Custom settings", exact: true }).click()
  const personalName = personalEditor.getByLabel("Service name (optional)", { exact: true })
  const savedAddress = personalEditor.getByLabel("Base URL", { exact: true })
  await savedAddress.fill("https://relay.example/v1/")
  await personalName.fill("Renamed relay")
  await personalEditor.getByRole("button", { name: "Save provider", exact: true }).click()
  await personalEditor.getByRole("alert").filter({ hasText: "Review the latest settings" }).waitFor()
  assert.equal(scopes.personal.revision, originalProvider.revision + 1)
  assert.equal(await personalName.inputValue(), "relay.example")
  assert.equal(await savedAddress.inputValue(), "https://relay.example/v1")
  await savedAddress.fill("https://relay.example/v1/")
  await personalName.fill("Renamed relay")
  await personalEditor.getByRole("button", { name: "Save provider", exact: true }).click()
  await personalSection.getByRole("button", { name: "Edit Renamed relay", exact: true }).waitFor()
  assert.equal(scopes.personal.revision, originalProvider.revision + 2)
  assert.deepEqual(scopes.personal.models, ["fixture-chat"])
  await personalSection.getByRole("button", { name: "Edit Renamed relay", exact: true }).click()
  await personalEditor.getByRole("button", { name: "Custom settings", exact: true }).click()
  const specifyModel = personalEditor.getByRole("button", { name: "Specify a model ID", exact: true })
  await savedAddress.fill("https://different.example/v1")
  await usingSavedKey.waitFor({ state: "hidden" })
  await specifyModel.click()
  assert.equal(await personalEditor.locator('[data-slot="provider-model-row"]').count(), 0, "the catalog excludes models from a different connection")
  await savedAddress.fill("https://relay.example/v1/")
  await personalEditor.getByRole("button", { name: "Fetch available models", exact: true }).click()
  await chatModel.waitFor()
  assert.equal(await chatModel.isChecked(), true)
  await modelDialog.getByRole("button", { name: "Cancel", exact: true }).click()
  await specifyModel.click()
  assert.equal(await personalEditor.getByRole("textbox", { name: "Model display name" }).inputValue(), "Fixture Chat")
  const manualModel = personalEditor.getByLabel("Upstream model ID", { exact: true }).and(personalEditor.locator("input:not([readonly])"))
  await manualModel.fill("fixture-extra")
  await manualModel.press("Enter")
  await savedAddress.fill("https://different.example/v1")
  await savedAddress.fill("https://relay.example/v1/")
  assert.deepEqual(scopes.personal.models, ["fixture-chat"])
  await personalEditor.getByRole("button", { name: "Save provider", exact: true }).click()
  await personalEditor.waitFor({ state: "hidden" })
  assert.deepEqual(scopes.personal.models, ["fixture-chat", "fixture-extra"])
  await personalSection.getByRole("button", { name: "Edit Renamed relay", exact: true }).click()
  await personalEditor.getByRole("button", { name: "Choose models", exact: true }).click()
  await modelDialog.getByRole("button", { name: "Deselect all results", exact: true }).click()
  await applySelection.click()
  assert.deepEqual(scopes.personal.models, ["fixture-chat", "fixture-extra"])
  await personalEditor.getByRole("button", { name: "Save provider", exact: true }).click()
  await personalEditor.waitFor({ state: "hidden" })
  assert.deepEqual(scopes.personal.models, [])
  await personalSection.getByRole("button", { name: "Edit Renamed relay", exact: true }).click()
  await personalEditor.getByRole("button", { name: "Choose models", exact: true }).click()
  assert.equal(await chatModel.isChecked(), false, "disabled model profiles remain in the configured catalog")
  await modelDialog.getByRole("button", { name: "Cancel", exact: true }).click()
  await personalSection.getByRole("button", { name: "Collapse Renamed relay", exact: true }).click()
  const remove = personalSection.getByRole("button", { name: "Delete Renamed relay", exact: true })
  const removalDialog = page.getByRole("alertdialog", { name: "Delete model provider?", exact: true })
  await remove.click()
  await removalDialog.getByRole("button", { name: "Cancel", exact: true }).click()
  await page.waitForFunction(node => document.activeElement === node, await remove.elementHandle())
  assert.ok(scopes.personal)
  await remove.click()
  await removalDialog.getByRole("button", { name: "Delete", exact: true }).click()
  await remove.waitFor({ state: "hidden" })
  assert.equal(scopes.personal, null)

  await personalSection.getByRole("button", { name: "Add model provider", exact: true }).click()
  const presetEditor = personalSection.locator('[data-slot="model-provider-editor"]')
  const presetMode = presetEditor.getByRole("button", { name: "Provider presets", exact: true })
  const provider = presetEditor.getByRole("combobox", { name: "Provider", exact: true })
  const presetKey = presetEditor.getByLabel("API key", { exact: true })
  assert.equal(await presetMode.getAttribute("aria-pressed"), "true")
  assert.equal(await presetEditor.getByLabel("Base URL").count(), 0)
  assert.equal(await provider.textContent(), "OpenAI")
  const presetDetails = presetEditor.getByRole("button", { name: "Custom settings", exact: true })
  await presetDetails.click()
  assert.equal(await presetEditor.getByRole("combobox", { name: "API protocol" }).textContent(), "OpenAI Responses")
  await presetDetails.click()
  await presetKey.fill("discard-on-provider-change")
  await provider.click()
  await page.getByRole("option", { name: "Google Gemini", exact: true }).click()
  assert.equal(await presetKey.inputValue(), "")
  await presetMode.click()
  assert.equal(await provider.textContent(), "Google Gemini")
  const details = presetEditor.getByRole("button", { name: "Custom settings", exact: true })
  await details.click()
  assert.equal(await presetEditor.getByLabel("Base URL").inputValue(), "https://generativelanguage.googleapis.com/v1beta")
  await details.click()
  await presetKey.fill("fixture-preset-key")
  await presetEditor.getByRole("button", { name: "Show API key", exact: true }).click()
  assert.equal(await presetKey.getAttribute("type"), "text")
  const customMode = presetEditor.getByRole("button", { name: "Custom API", exact: true })
  await customMode.click()
  assert.equal(await presetKey.inputValue(), "")
  assert.equal(await presetKey.getAttribute("type"), "password")
  await presetEditor.getByLabel("Base URL").fill("https://custom-draft.example/v1")
  await presetKey.fill("fixture-custom-draft")
  await presetMode.click()
  assert.equal(await provider.textContent(), "Google Gemini")
  assert.equal(await presetKey.inputValue(), "fixture-preset-key")
  assert.equal(await presetKey.getAttribute("type"), "password")
  await customMode.click()
  assert.equal(await presetEditor.getByLabel("Base URL").inputValue(), "https://custom-draft.example/v1")
  assert.equal(await presetKey.inputValue(), "fixture-custom-draft")
  await presetMode.click()
  await presetEditor.getByRole("button", { name: "Fetch available models", exact: true }).click()
  await presetEditor.getByRole("alert").filter({ hasText: "provider does not expose a model directory" }).waitFor()
  await presetEditor.getByRole("button", { name: "Specify a model ID", exact: true }).click()
  const modelId = presetEditor.getByLabel("Upstream model ID", { exact: true })
  await page.waitForFunction(node => node === document.activeElement, await modelId.elementHandle())
  await modelId.fill("models/extra/path")
  await modelId.press("Enter")
  await presetEditor.getByText("Enter a valid upstream model ID.", { exact: true }).waitFor()
  await modelId.fill("  models/fixture-unlisted  ")
  await modelId.press("Enter")
  const geminiRow = presetEditor.locator('[data-slot="provider-model-row"]')
  const rowIdentity = geminiRow.getByLabel("Upstream model ID", { exact: true })
  assert.equal(await rowIdentity.inputValue(), "fixture-unlisted")
  await geminiRow.getByRole("switch", { name: "Reasoning effort", exact: true }).click()
  assert.equal(await geminiRow.getByRole("textbox", { name: "API value for High", exact: true }).isDisabled(), true)
  assert.deepEqual(await geminiRow.getByRole("combobox", { name: "Level 3", exact: true }).locator("option").allTextContents(), ["High", "Minimal"])
  assert.equal(await geminiRow.getByRole("button", { name: "Custom effort level", exact: true }).count(), 0)
  await geminiRow.getByRole("button", { name: "Restore catalog levels", exact: true }).click()
  geminiDirectoryAvailable = true
  await presetEditor.getByRole("button", { name: "Fetch available models", exact: true }).click()
  await modelDialog.getByRole("checkbox", { name: /^gemini-3\.1-pro-preview/u }).check()
  await applySelection.click()
  const proModel = geminiRow.filter({ has: page.locator('input[value="gemini-3.1-pro-preview"]') })
  await proModel.getByRole("button", { name: "Expand settings for gemini-3.1-pro-preview", exact: true }).click()
  await proModel.getByRole("textbox", { name: "API value for High", exact: true }).waitFor()
  assert.deepEqual(await proModel.getByRole("combobox", { name: "Level 3", exact: true }).locator("option").allTextContents(), ["High"])
  assert.equal(await proModel.getByRole("button", { name: "Add effort level", exact: true }).count(), 0)
  await proModel.getByRole("button", { name: "Remove gemini-3.1-pro-preview", exact: true }).click()
  assert.equal(scopes.personal, null)
  await presetEditor.getByRole("button", { name: "Save provider", exact: true }).click()
  await personalSection.getByRole("button", { name: "Edit Google Gemini", exact: true }).waitFor()
  assert.deepEqual(scopes.personal.models, ["fixture-unlisted"])
  await overlay.getByRole("button", { name: "Close", exact: true }).click()
  await page.waitForFunction(node => node === document.activeElement, await configure.elementHandle())
  await catalog.getByText("fixture-unlisted · Personal · Google Gemini", { exact: true }).waitFor()
  await page.goto(origin + "/chat")
  await openComposerModels()
  await page.getByRole("option", { name: /^fixture-unlisted · Personal · Google Gemini/ }).click()
  await page.getByRole("button", { name: "Choose a model: fixture-unlisted · Personal · Google Gemini", exact: true }).waitFor()
  assert.deepEqual(actions, [
    ["personal", "preview"], ["personal", "preview"], ["personal", "preview"], ["personal", "preview"], ["personal", "create"],
    ["platform", "preview"], ["platform", "preview"], ["platform", "create"], ["platform", "preview"], ["platform", "preview"],
    ["personal", "preview"], ["personal", "update"], ["personal", "update"],
    ["personal", "preview"], ["personal", "update"], ["personal", "update"], ["personal", "remove"],
    ["personal", "preview"], ["personal", "preview"], ["personal", "create"],
  ])
  assert.deepEqual(accessWrites, [
    { plan_id: "free", model_profile_id: "platform-fixture-chat", visible: true, usable: false },
    { plan_id: "free", model_profile_id: "platform-fixture-chat", visible: true, usable: true },
    { plan_id: "free", model_profile_id: "platform-fixture-chat", visible: true, usable: false },
    { plan_id: "free", model_profile_id: "platform-fixture-chat", visible: false, usable: false },
    { plan_id: "free", model_profile_id: "platform-fixture-chat", visible: true, usable: true },
  ])
  assert.deepEqual(errors, [])
  console.log("Provider drafts, key visibility, filtered model selection, matching refresh, conflict recovery and composer availability passed")
} finally {
  await browser?.close()
  await server.close()
  rmSync(cacheDir, { recursive: true, force: true })
}
