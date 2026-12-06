import assert from "node:assert/strict"
import { existsSync } from "node:fs"
import { chromium } from "playwright-core"
import { createServer } from "vite"
const executablePath = [process.env.CHROME_PATH, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/chromium"].find(p => p && existsSync(p))
assert.ok(executablePath)
const server = await createServer({ root: process.cwd(), logLevel: "error", server: { host: "127.0.0.1", port: 0, watch: null, hmr: false } })
let browser
try {
  await server.listen()
  const { emptyPlan } = await server.ssrLoadModule("/src/pages/system-management/shared.tsx")
  const { emptyModel } = await server.ssrLoadModule("/src/features/models/model-profile-defaults.ts")
  browser = await chromium.launch({ executablePath, headless: true })
  for (const scenario of ["model-options", "model-disabled-key", "model-image", "plan-cancel", "plan-save", "plan-partial", "plan-create-partial", "plan-load-failure", "plan-stale-load", "plan-session", "user-noop", "user-partial", "user-load-failure", "user-session", "user-unknown", "user-stale-detail", "plan-create-unknown", "user-effective-plan"]) {
    const isModels = scenario.startsWith("model-")
    const hasDisabledKey = scenario === "model-disabled-key"
    const isUsers = scenario.startsWith("user")
    const page = await browser.newPage({ viewport: { width: 1200, height: 900 } })
    const errors = []
    page.on("pageerror", e => errors.push(e.message))
    await page.addInitScript(() => {
      localStorage.setItem("ineffable.auth.access_token", "test-token")
      localStorage.setItem("ineffable.auth.session_id", "test-session")
      localStorage.setItem("ineffable.auth.access_expires_at", String(Date.now() / 1000 + 3600))
    })
    let plans = ["free", "pro"].map(id => ({ ...structuredClone(emptyPlan), id, name: id, display_name: id === "free" ? "Free" : "Pro", archived_at: null }))
    if (scenario === "user-effective-plan") plans.push({ ...plans[1], id: "disabled", enabled: false })
    const models = ["one", "two"].map(id => ({ id, display_name: `Model ${id}`, upstream_model_name: id, enabled: true, archived_at: null }))
    if (isModels) {
      Object.assign(models[1], emptyModel, {
        display_name: "Referenced profile", upstream_model_name: "fixture-existing",
        upstream_base_url: "http://openai-relay:8080/v1",
      })
    }
    if (scenario === "model-options") {
      Object.assign(models[0], emptyModel, {
        display_name: "Existing profile", upstream_model_name: "gpt-4o", upstream_base_url: "http://relay/v1",
        upstream_api_key_ref: "existing-key", context_window_tokens: 32000, default_max_tokens: 256, max_output_tokens: 8192,
        default_temperature: 0.7, default_top_p: 1, default_presence_penalty: 0, default_frequency_penalty: 0,
        supports_vision: true,
      })
    }
    const user = { id: "user-1", email: "person@example.com", display_name: "Person", role: "user", status: "active", assigned_plan_id: scenario === "user-noop" ? null : "free", created_at: "2026-09-08T00:00:00Z" }
    let assignments = [{ id: "assignment", plan_id: "free", user_id: user.id, status: "active", effective_from: "2026-09-01T00:00:00Z" }]
    if (scenario === "user-effective-plan") assignments.push(
      { ...assignments[0], id: "future", plan_id: "pro", effective_from: "2099-01-01T00:00:00Z" },
      { ...assignments[0], id: "expired", plan_id: "pro", effective_from: "2026-09-02T00:00:00Z", effective_until: "2026-09-03T00:00:00Z" },
      { ...assignments[0], id: "disabled", plan_id: "disabled", effective_from: "2026-09-04T00:00:00Z" },
    )
    const writes = []
    let preparedKey = hasDisabledKey
      ? { secret_ref: "openai-prod", status: "disabled", has_secret: true, metadata_json: null }
      : undefined
    let fail = scenario.includes("partial") || scenario === "plan-load-failure"
    let holdAccess = false
    let release
    let startDetailRead
    const staleDetailStarted = new Promise(resolve => { startDetailRead = resolve })
    const releases = []
    let accessRows = []
    const accessRequests = new Map()
    await page.route("**/gateway/v1/**", async route => {
      const path = new URL(route.request().url()).pathname
      const method = route.request().method()
      const write = !["GET", "HEAD"].includes(method)
      const payload = write ? route.request().postDataJSON() : null
      if (write) writes.push({ path, method, payload, token: route.request().headers().authorization })
      let status = 200
      let body = {}
      if (path.endsWith("auth/me")) body = { user: { id: "admin", role: "admin", email: "admin@example.com", display_name: "Admin", status: "active" }, workspaces: [] }
      else if (path.endsWith("conversations/list")) body = { conversations: [] }
      else if (isModels && write && /\/admin\/models(?:\/(?:one|two))?$/.test(path)) {
        const id = method === "POST" ? "created" : path.split("/").at(-1)
        body = { profile: { ...payload, id, display_name: payload.display_name || payload.upstream_model_name } }
        if (method === "PUT") Object.assign(models.find(model => model.id === id), body.profile, { default_max_tokens: payload.max_output_tokens })
        else models.push(body.profile)
      }
      else if (path.endsWith("admin/models")) body = { profiles: models }
      else if (/\/admin\/models\/(one|two)$/.test(path)) body = { profile: models.find(model => model.id === path.split("/").at(-1)) }
      else if (path.endsWith("admin/model-services")) body = { services: [] }
      else if (path.endsWith("admin/llm/secrets")) {
        if (write) {
          assert.equal(method, "PUT")
          assert.equal(payload.secret_ref, "openai-prod")
          preparedKey = { secret_ref: payload.secret_ref, status: payload.status, has_secret: true, metadata_json: payload.metadata_json }
          body = { secret: preparedKey }
        } else body = { secrets: preparedKey ? [preparedKey] : [], references: [] }
      }
      else if (path.endsWith("capability-families")) body = { items: [] }
      else if (path.endsWith("plans/insights")) body = { insights: [] }
      else if (path.endsWith("/plans") && !path.includes("/users/")) {
        if (write) {
          const plan = { ...payload, id: "created", archived_at: null }; plans.push(plan); body = { plan }
          if (scenario === "plan-create-unknown") { await route.abort("failed"); return }
        }
        else body = { plans }
      } else if (/admin\/plans\/[^/]+\/models$/.test(path)) {
        accessRequests.set(path, (accessRequests.get(path) ?? 0) + 1)
        if (holdAccess) await new Promise(resolve => releases.push(resolve))
        if (scenario === "plan-load-failure" && fail) { status = 500; body = { error: "access read failed" } }
        else body = { access: scenario === "plan-stale-load" && path.includes("/free/") ? [{ plan_id: "free", model_profile_id: "one", visible: true, usable: true, input_multiplier: 1, output_multiplier: 1, reasoning_multiplier: 1, cached_input_multiplier: 0.25 }] : accessRows }
      } else if (path.endsWith("plan-model-access")) {
        assert.equal(method, "PATCH")
        assert.deepEqual(Object.keys(payload).sort(), ["model_profile_id", "plan_id", "usable", "visible"])
        if (scenario === "plan-session") await new Promise(resolve => { release = resolve })
        if (scenario.includes("partial") && fail && payload.model_profile_id === "two") { status = 500; body = { error: "permission failed" } }
        else { accessRows = [...accessRows.filter(row => row.model_profile_id !== payload.model_profile_id), payload]; body = { access: payload } }
      } else if (path.includes("admin/plans/") && write) {
        const id = path.split("/").at(-1); const plan = { ...payload, id, archived_at: null }
        plans = plans.map(p => p.id === id ? plan : p); body = { plan }
      } else if (path.endsWith("admin/users")) {
        if (scenario === "user-load-failure" && fail) { status = 500; body = { error: "user details failed" } }
        else body = { users: [user] }
      }
      else if (path.endsWith("users/role")) {
        if (scenario === "user-session") await new Promise(resolve => { release = resolve })
        user.role = payload.role; body = { user } }
      else if (path.endsWith("user-plan-assignments")) {
        if (fail) { status = 400; body = { error: "assignment failed" } }
        else {
          assignments = [{ ...assignments[0], plan_id: payload.plan_id }]; body = { assignment: assignments[0] }
          user.assigned_plan_id = payload.plan_id
          if (scenario === "user-unknown") { await route.abort("failed"); return }
        }
      } else if (path.endsWith("/plans") && path.includes("/users/")) {
        body = { assignments }
        if (scenario === "user-stale-detail" && user.assigned_plan_id === "free") {
          await new Promise(resolve => { release = resolve; startDetailRead() })
        }
      }
      else if (path.includes("/usage")) body = { usage: [], points: [], totals: {} }
      await route.fulfill({ status, json: body })
    })
    if (isModels) {
      await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/scripts/admin-editor-fixture.html?page=models`)
      await page.getByRole("button", { name: "Add model provider", exact: true }).click()
      if (scenario === "model-image") {
        await page.getByRole("button", { name: "Add image generation model", exact: true }).click()
        const dialog = page.getByRole("dialog", { name: "Add image generation model", exact: true })
        const protocol = dialog.getByLabel("API protocol", { exact: true })
        assert.equal(await protocol.inputValue(), "openai_images")
        assert.equal(await protocol.getAttribute("readonly"), "")
        assert.equal(await dialog.getByLabel("Context length", { exact: true }).count(), 0)
        await dialog.getByLabel("Upstream model name", { exact: true }).fill("image-fixture")
        await dialog.getByLabel("Base URL", { exact: true }).fill("https://images.example/v1")
        await dialog.getByLabel(/Secret reference/).fill("env:IMAGE_FIXTURE_KEY")
        await dialog.getByRole("switch", { name: "Enable generation", exact: true }).click()
        await dialog.getByLabel("Credits reserved per call", { exact: true }).fill("2")
        await dialog.getByRole("button", { name: "Save model", exact: true }).click()
        await dialog.waitFor({ state: "hidden" })
        await page.getByRole("list", { name: "Standalone models" }).getByText("image-fixture", { exact: true }).waitFor()
        assert.equal(writes.length, 1)
        assert.equal(writes[0].path, "/gateway/v1/admin/models")
        assert.equal(writes[0].payload.endpoint_kind, "openai_images")
        assert.equal(writes[0].payload.supports_tool_calls, false)
        assert.deepEqual(writes[0].payload.metadata_json.image_generation, { enabled: true, reservation_credits: 2 })
        assert.deepEqual(errors, [])
        await page.close()
        console.log("PASS admin editor: model-image")
        continue
      }
      await page.locator('[data-slot="model-provider-editor"]').getByRole("button", { name: "Cancel", exact: true }).click()
      const referencedProfile = page.getByRole("listitem").filter({ hasText: "Referenced profile" })
      await referencedProfile.getByRole("button", { name: "Parameters", exact: true }).click()
      const dialog = page.getByRole("dialog", { name: "Edit model", exact: true })
      const advanced = dialog.getByRole("button", { name: "Advanced settings" })
      const save = dialog.getByRole("button", { name: "Save model" })
      await dialog.getByLabel("Upstream model name").waitFor()
      assert.equal(await advanced.getAttribute("aria-expanded"), "false")
      await dialog.getByLabel("Upstream model name").fill("gpt-6.1-sol")
      assert.equal(await dialog.getByLabel("Base URL").inputValue(), "http://openai-relay:8080/v1")
      await dialog.getByLabel(/Secret reference/).fill("openai-prod")
      await save.click()
      await dialog.getByRole("alert").filter({ hasText: "Configure and enable this referenced key" }).waitFor()
      assert.equal(writes.length, 0, "a new named reference cannot be assigned before its credential is saved")
      await dialog.getByRole("button", { name: "Configure referenced key", exact: true }).click()
      const keyEditor = page.getByRole("dialog", { name: "Configure referenced key", exact: true })
      const saveKey = keyEditor.getByRole("button", { name: "Save secret", exact: true })
      if (hasDisabledKey) {
        const enableKey = keyEditor.getByRole("switch", { name: "Enable referenced key", exact: true })
        await enableKey.waitFor()
        assert.equal(await enableKey.getAttribute("aria-checked"), "false")
        assert.equal(await keyEditor.locator('input[type="password"]').count(), 0)
        assert.equal(await saveKey.isDisabled(), true)
        await enableKey.click()
      } else await keyEditor.locator('input[type="password"]').fill("fixture-manual-model-key")
      await saveKey.click()
      await keyEditor.waitFor({ state: "hidden" })
      await save.click()
      await dialog.waitFor({ state: "hidden" })
      assert.equal(writes[0].path, "/gateway/v1/admin/llm/secrets")
      if (hasDisabledKey) {
        assert.deepEqual(writes[0].payload, {
          secret_ref: "openai-prod", secret: "", status: "active", metadata_json: null,
        })
      }
      const updatedReference = writes.find(write => write.method === "PUT" && write.path.endsWith("/admin/models/two")).payload
      assert.equal(updatedReference.endpoint_kind, "openai_compatible")
      assert.equal(updatedReference.upstream_base_url, "http://openai-relay:8080/v1")
      assert.equal(updatedReference.upstream_api_key_ref, "openai-prod")
      for (const key of ["max_output_tokens", "context_window_tokens", "default_max_tokens", "default_temperature", "default_top_p", "default_frequency_penalty", "default_presence_penalty"]) {
        assert.ok(updatedReference[key] == null, `unexpected default ${key}`)
      }
      if (hasDisabledKey) {
        assert.deepEqual(errors, [])
        await page.close()
        console.log(`PASS admin editor: ${scenario}`)
        continue
      }

      const edit = page.getByRole("listitem").filter({ hasText: "Existing profile" }).getByRole("button", { name: "Parameters", exact: true })
      await edit.click()
      await advanced.click()
      assert.equal(await dialog.getByLabel("Max output tokens").inputValue(), "256")
      assert.equal(await dialog.getByLabel("Temperature").inputValue(), "0.7")
      await dialog.getByLabel("Temperature").fill("0.5")
      await save.click()
      await dialog.waitFor({ state: "hidden" })
      const legacyUpdate = writes.find(write => write.method === "PUT" && write.path.endsWith("/models/one"))
      assert.equal(legacyUpdate.payload.max_output_tokens, 256)
      assert.equal(legacyUpdate.payload.supports_vision, true)
      assert.equal(legacyUpdate.payload.metadata_json.image_analysis, undefined, "vision alone does not require image analysis quota")

      await edit.click()
      await advanced.click()
      await dialog.getByLabel("Max output tokens").fill("0")
      await save.click()
      assert.equal(await dialog.getByLabel("Max output tokens").evaluate(el => el.validity.rangeUnderflow), true)
      for (const label of ["Max output tokens", "Temperature", "Top P", "Presence penalty", "Frequency penalty"]) {
        await dialog.getByLabel(label, { exact: true }).fill("")
      }
      await save.click()
      await dialog.waitFor({ state: "hidden" })
      const updated = writes.filter(write => write.method === "PUT").at(-1).payload
      assert.equal(updated.context_window_tokens, 32000)
      assert.equal(updated.upstream_api_key_ref, "existing-key")
      assert.equal(updated.display_name, "Existing profile")
      for (const key of ["max_output_tokens", "default_temperature", "default_top_p", "default_presence_penalty", "default_frequency_penalty"]) {
        assert.equal(updated[key], null)
      }
      assert.deepEqual(errors, [])
      await page.close()
      console.log("PASS admin editor: model-options")
      continue
    }
    await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/scripts/admin-editor-fixture.html?page=${isUsers ? "users" : "plans"}`)
    const row = page.getByRole("row").filter({ hasText: isUsers ? "person@example.com" : "Free" }).first()
    await row.waitFor()
    if (scenario === "plan-cancel") {
      await row.getByRole("button", { name: "Expand" }).click()
      await page.getByText("Model one", { exact: true }).waitFor()
      assert.equal(await page.getByRole("combobox", { name: "Access for Model one", exact: true }).count(), 0, "expanded details must be read-only")
    }
    if (scenario === "plan-stale-load") holdAccess = true
    const dialog = page.getByRole("dialog")
    const save = dialog.getByRole("button", { name: isUsers ? "Save user" : "Save plan", exact: true })
    const planAction = row.getByRole("button", { name: "Change plan for Person", exact: true })
    if (scenario === "user-stale-detail") {
      await row.getByRole("button", { name: "Expand user details", exact: true }).click()
      await staleDetailStarted
      await planAction.click()
      await dialog.locator("#admin-user-plan").selectOption("pro")
      await save.click()
      await dialog.waitFor({ state: "hidden" })
      const detail = row.locator("xpath=following-sibling::tr[1]")
      await detail.getByText("pro", { exact: true }).waitFor()
      const staleResponse = page.waitForResponse(response => response.url().endsWith("/users/user-1/plans"))
      release()
      await (await staleResponse).finished()
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
      assert.equal(await detail.getByText("free", { exact: true }).count(), 0)
      assert.equal(await planAction.textContent(), "Pro")
      assert.equal(writes.length, 1)
      assert.deepEqual(errors, [])
      console.log(`PASS admin editor: ${scenario}`)
      await page.close()
      continue
    }
    if (scenario === "user-noop") assert.equal(await planAction.textContent(), "Free (default)")
    if (scenario === "user-load-failure") fail = true
    if (scenario === "user-partial" || scenario === "user-session") {
      await row.getByRole("button", { name: "Change role", exact: true }).click()
      assert.equal(await dialog.locator("#admin-user-plan").count(), 0)
      await dialog.locator("#admin-user-role").selectOption("admin")
      if (scenario === "user-partial") {
        await save.click()
        await dialog.waitFor({ state: "hidden" })
        assert.equal(writes.filter(w => w.path.endsWith("user-plan-assignments")).length, 0)
        await planAction.click()
      }
    } else if (isUsers) await planAction.click()
    else if (scenario.startsWith("plan-create-")) await page.getByRole("button", { name: "Add plan", exact: true }).click()
    else await row.getByRole("button", { name: "Edit", exact: true }).click()
    const model = name => dialog.getByRole("combobox", { name: `Access for Model ${name}`, exact: true })
    const setModelAvailable = async name => {
      await model(name).click()
      await page.getByRole("option", { name: "Available in conversation", exact: true }).click()
    }
    if (scenario.includes("load-failure")) {
      await dialog.getByRole("alert").waitFor()
      assert.equal(await save.isDisabled(), true)
      assert.equal(writes.length, 0)
      fail = false
      await dialog.getByRole("button", { name: "Retry", exact: true }).click()
      if (isUsers) await dialog.locator("#admin-user-plan").waitFor()
      else await page.waitForFunction(() => !document.querySelector('[data-slot="app-dialog-footer"] button[type="submit"]').disabled)
      await dialog.getByRole("button", { name: "Cancel", exact: true }).click()
    } else if (scenario === "plan-stale-load") {
      await dialog.getByRole("button", { name: "Cancel", exact: true }).click()
      holdAccess = false
      await page.getByRole("row").filter({ hasText: "Pro" }).first().getByRole("button", { name: "Edit", exact: true }).click()
      await dialog.getByText("Model one", { exact: true }).waitFor()
      assert.equal(accessRequests.get("/gateway/v1/admin/plans/pro/models"), 1, "opening a new plan must share the concurrent detail and editor read")
      const response = page.waitForResponse(response => response.url().includes("/free/models"))
      for (const resolve of releases) resolve()
      await response
      await page.waitForTimeout(100)
      assert.equal(await model("one").textContent(), "Private")
      assert.equal(await dialog.getByLabel("Display name", { exact: true }).inputValue(), "Pro")
      assert.equal(writes.length, 0)
    } else if (scenario === "user-unknown" || scenario === "plan-create-unknown") {
      if (isUsers) await dialog.locator("#admin-user-plan").selectOption("pro")
      else await dialog.getByLabel("Internal name", { exact: true }).fill("custom")
      await save.click()
      await dialog.getByRole("alert").filter({ hasText: "unconfirmed" }).waitFor()
      assert.equal(await save.isDisabled(), true, "unknown POST outcome must block blind retries")
      assert.equal(writes.length, 1)
      await dialog.getByRole("button", { name: "Close and refresh", exact: true }).click()
      await dialog.waitFor({ state: "hidden" })
      await page.waitForTimeout(100)
      if (isUsers) {
        await planAction.click()
        await dialog.locator("#admin-user-plan").waitFor()
        assert.equal(await dialog.locator("#admin-user-plan").inputValue(), "pro")
        assert.equal(await save.isDisabled(), true)
        await dialog.getByRole("button", { name: "Cancel", exact: true }).click()
        await dialog.waitFor({ state: "hidden" })
      } else await page.getByRole("row").filter({ hasText: "custom" }).first().waitFor()
      assert.equal(writes.length, 1, "review must read committed state, never automatically resubmit")
    } else if (isUsers) {
      if (scenario === "user-noop" || scenario === "user-effective-plan") {
        await dialog.locator("#admin-user-plan").waitFor()
        assert.equal(await dialog.locator("#admin-user-plan").inputValue(), "free")
        assert.equal(await save.isDisabled(), true)
        await dialog.getByRole("button", { name: "Cancel", exact: true }).click()
      } else {
        if (scenario === "user-partial") await dialog.locator("#admin-user-plan").selectOption("pro")
        await save.click()
        if (scenario === "user-session") {
          while (!release) await new Promise(resolve => setTimeout(resolve, 10))
          assert.equal(await dialog.getByRole("button", { name: "Cancel", exact: true }).isDisabled(), true)
          await page.keyboard.press("Escape")
          assert.equal(await dialog.isVisible(), true)
          await page.evaluate(() => {
            localStorage.setItem("ineffable.auth.session_id", "session-b")
            localStorage.setItem("ineffable.auth.access_token", "token-b")
            window.dispatchEvent(new StorageEvent("storage", { key: "ineffable.auth.access_token", newValue: "token-b" }))
          })
          await dialog.waitFor({ state: "hidden" })
          const response = page.waitForResponse(response => response.url().endsWith("users/role"))
          release()
          await response
          await page.waitForTimeout(100)
          assert.equal(writes.length, 1)
          assert.deepEqual(errors, [])
          console.log(`PASS admin editor: ${scenario}`)
          await page.close()
          continue
        }
        await dialog.getByRole("alert").filter({ hasText: "assignment failed" }).waitFor()
        assert.equal(writes.filter(w => w.path.endsWith("users/role")).length, 1)
        fail = false
        await save.click()
      }
      await dialog.waitFor({ state: "hidden" })
      assert.equal(writes.filter(w => w.path.endsWith("users/role")).length, ["user-noop", "user-effective-plan"].includes(scenario) ? 0 : 1)
      assert.equal(writes.filter(w => w.path.endsWith("user-plan-assignments")).length, ["user-noop", "user-effective-plan"].includes(scenario) ? 0 : 2)
    } else {
      await dialog.getByText("Model one", { exact: true }).waitFor()
      if (scenario === "plan-create-partial") await dialog.getByLabel("Internal name", { exact: true }).fill("custom")
      if (process.env.ADMIN_EDITOR_SCREENSHOT && scenario === "plan-save") await page.screenshot({ path: process.env.ADMIN_EDITOR_SCREENSHOT })
      await setModelAvailable("one")
      assert.equal(writes.length, 0, "permission changes remain in the draft")
      if (scenario === "plan-cancel") {
        await dialog.getByRole("button", { name: "Cancel", exact: true }).click()
        await row.getByRole("button", { name: "Edit", exact: true }).click()
        await dialog.getByText("Model one", { exact: true }).waitFor()
        assert.equal(await model("one").textContent(), "Private")
        assert.equal(writes.length, 0)
      } else {
        if (scenario.includes("partial") || scenario === "plan-session") await setModelAvailable("two")
        await save.click()
        if (scenario.includes("partial")) {
          await dialog.getByRole("alert").filter({ hasText: "permission failed" }).waitFor()
          assert.match(await dialog.getByRole("alert").textContent(), /Model one/)
          fail = false
          await save.click()
        } else if (scenario === "plan-session") {
          while (!release) await new Promise(resolve => setTimeout(resolve, 10))
          assert.equal(await dialog.getByRole("button", { name: "Cancel", exact: true }).isDisabled(), true)
          await page.keyboard.press("Escape")
          assert.equal(await dialog.isVisible(), true)
          await page.evaluate(() => {
            localStorage.setItem("ineffable.auth.session_id", "session-b")
            localStorage.setItem("ineffable.auth.access_token", "token-b")
            window.dispatchEvent(new StorageEvent("storage", { key: "ineffable.auth.access_token", newValue: "token-b" }))
          })
          await dialog.waitFor({ state: "hidden" })
          release()
          await page.waitForTimeout(100)
        }
        await dialog.waitFor({ state: "hidden" })
        assert.equal(writes.filter(w => w.path.endsWith("plan-model-access") && w.payload.model_profile_id === "one").length, 1, "retry must not resubmit saved access")
        assert.equal(writes.filter(w => w.path.endsWith("/plans")).length, scenario === "plan-create-partial" ? 1 : 0, "permission retry must not recreate the plan")
        if (scenario === "plan-session") assert.equal(writes.length, 1, "session switch must stop the remaining writes")
      }
    }
    assert.deepEqual(errors, [], scenario)
    console.log(`PASS admin editor: ${scenario}`)
    await page.close()
  }
} finally { await browser?.close(); await server.close() }
