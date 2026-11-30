import assert from "node:assert/strict"
import { existsSync, mkdtempSync, rmSync } from "node:fs"
import { createServer } from "vite"
import { chromium } from "playwright-core"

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
  const origin = `http://127.0.0.1:${server.httpServer.address().port}`
  browser = await chromium.launch({ executablePath, headless: true })
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } })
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
  const scopes = { personal: null, platform: null }
  let conflictOnce = true
  const actions = []
  const errors = []
  page.on("pageerror", error => errors.push(error.message))
  const candidates = [
    { id: "fixture-chat", name: "Fixture Chat" },
    { id: "fixture-alt", name: "Fixture Other" },
  ]
  const profiles = () => Object.entries(scopes).flatMap(([scope, service]) =>
    service?.models.map(model => ({
      id: `${scope}-${model}`,
      display_name: candidates.find(candidate => candidate.id === model)?.name ?? model,
      usable: true,
      service: { id: service.id, name: service.name, scope },
      enabled: true,
      usage_multiplier: scope === "personal" ? 0 : 1,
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
          ...(scope === "platform" ? [migrated] : []),
          ...(service ? [service] : []),
        ] } })
      }
      const payload = route.request().postDataJSON()
      actions.push([scope, payload.action])
      if (payload.action === "create") {
        if (payload.api_key === "fixture-wrong") {
          return route.fulfill({ status: 502, json: { error: "model service returned HTTP 401" } })
        }
        assert.equal(payload.api_key, "fixture-key")
        assert.equal(payload.name, "relay.example")
        assert.equal(payload.protocol, scope === "personal" ? "openai_compatible" : "anthropic_messages")
        scopes[scope] = {
          id: scope + "-provider", name: payload.name, protocol: payload.protocol,
          base_url: payload.base_url, revision: 1, has_key: true, candidates, models: [],
        }
      } else if (payload.action === "select") {
        assert.equal(payload.revision, service.revision)
        assert.deepEqual(payload.models, ["fixture-chat"])
        assert.equal(payload.plan_id, personal ? undefined : "free")
        if (personal && conflictOnce) {
          conflictOnce = false
          scopes[scope] = { ...service, revision: service.revision + 1 }
          return route.fulfill({ status: 409, json: { error: "model service changed" } })
        }
        scopes[scope] = { ...service, revision: service.revision + 1, models: payload.models }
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
    else if (path.endsWith("models/profiles")) body = { profiles: profiles() }
    else if (path.endsWith("admin/models")) body = { profiles: [] }
    else if (path.endsWith("llm/secrets")) body = { secrets: [] }
    else if (path.endsWith("admin/plans")) body = { plans: [{ id: "free", display_name: "Free", enabled: true }] }
    else if (path.endsWith("/usage/timeseries")) body = { points: [], has_data: false }
    else if (path.endsWith("/usage/monthly")) body = { usage: [] }
    return route.fulfill({ json: body })
  })

  for (const scope of ["personal", "platform"]) {
    await page.goto(origin + (scope === "personal" ? "/models" : "/system/models"))
    const section = page.getByRole("region", { name: scope === "personal" ? "Personal model services" : "Platform model services" })
    if (scope === "platform") {
      await section.getByRole("button", { name: "older.example", exact: true }).click()
      assert.equal(await section.getByRole("checkbox", { name: /^Existing model/ }).isChecked(), true)
    }
    await section.getByRole("button", { name: "Add model service", exact: true }).click()
    if (scope === "platform") await section.getByLabel("API protocol").selectOption("anthropic_messages")
    await section.getByLabel("Base URL").fill("https://relay.example/v1")
    const key = section.getByLabel("API key", { exact: true })
    const fetch = section.getByRole("button", { name: "Save and fetch models", exact: true })
    if (scope === "personal") {
      await key.fill("fixture-wrong")
      await fetch.click()
      await section.getByRole("alert").filter({ hasText: "model service returned HTTP 401" }).waitFor()
      assert.equal(await section.getByLabel("Base URL").inputValue(), "https://relay.example/v1")
      assert.equal(scopes.personal, null)
    }
    await key.fill("fixture-key")
    await fetch.click()
    await section.getByRole("checkbox", { name: /^Fixture Chat/ }).check()
    if (scope === "platform") await section.getByLabel("Grant plan access to selected models").selectOption("free")
    await section.getByRole("button", { name: "Use selected models (1)", exact: true }).click()
    if (scope === "personal") {
      await section.getByRole("alert").filter({ hasText: "Review the latest settings" }).waitFor()
      await section.getByRole("checkbox", { name: /^Fixture Chat/ }).check()
      await section.getByRole("button", { name: "Use selected models (1)", exact: true }).click()
    }
    await section.getByRole("button", { name: "Use selected models (1)", exact: true }).waitFor()
    assert.equal(await section.getByLabel("API key", { exact: true }).count(), 0)
    assert.ok(await section.evaluate(el => el.scrollWidth <= el.clientWidth + 1))
  }

  await page.goto(origin + "/chat")
  const picker = page.getByRole("button", { name: /Choose a model:/ })
  await picker.click()
  for (const label of ["Personal", "Platform"]) {
    await page.getByRole("option", { name: `Fixture Chat · ${label} · relay.example` }).waitFor()
  }
  await page.getByRole("option", { name: "Fixture Chat · Personal · relay.example" }).click()
  await picker.filter({ hasText: "Fixture Chat · Personal · relay.example" }).waitFor()
  assert.deepEqual(actions, [
    ["personal", "create"], ["personal", "create"], ["personal", "select"], ["personal", "select"],
    ["platform", "create"], ["platform", "select"],
  ])
  assert.deepEqual(errors, [])
  console.log("Personal and platform model service setup and chat selection passed")
} finally {
  await browser?.close()
  await server.close()
  rmSync(cacheDir, { recursive: true, force: true })
}
