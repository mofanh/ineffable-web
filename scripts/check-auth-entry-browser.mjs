import assert from "node:assert/strict"
import { existsSync } from "node:fs"
import { chromium } from "playwright-core"
import { createServer } from "vite"
import { installShellFixture, apiRequests, countPath } from "./shell-performance-fixture.mjs"

const executablePath = [process.env.CHROME_PATH, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/chromium"].find(p => p && existsSync(p))
assert.ok(executablePath, "Chrome is required")
const server = await createServer({ root: process.cwd(), logLevel: "error", server: { host: "127.0.0.1", port: 0, watch: null, hmr: false }, plugins: [{
  name: "auth-entry-observer", enforce: "pre", transform(code, id) {
    if (!id.split("?")[0].endsWith("/src/features/auth/app-session.tsx")) return
    return { code: code.replace("<AuthSessionContext.Provider value={authValue}>", "<AuthSessionContext.Provider value={authValue}>{(window.__entryAuth = authValue, window.__entrySelect = selectConversation, window.__entryConversation = currentConversationId, null)}"), map: null }
  },
}] })
function gate() {
  let release
  const promise = new Promise(resolve => { release = resolve })
  return { promise, release }
}
async function within(promise, label) {
  let timer
  try { return await Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(label)), 10000) })]) }
  finally { clearTimeout(timer) }
}
let browser
try {
  await server.listen()
  browser = await chromium.launch({ executablePath, headless: true })
  const origin = `http://127.0.0.1:${server.httpServer.address().port}`
  const scenarios = ["selected", "removed", "draft", "selection-change", "session-change", "token-refresh-overlap", "chunk-failure", "unauthenticated"]
  assert.ok(!process.argv[2] || scenarios.includes(process.argv[2]))
  const cases = ["/", "/automation"].flatMap(entryPath =>
    (process.argv[2] ? [process.argv[2]] : scenarios).map(scenario => ({ entryPath, scenario })))
  for (const { entryPath, scenario } of cases) {
    const page = await browser.newPage({ viewport: { width: 1200, height: 900 }, locale: "en-US" })
    const fixture = await installShellFixture(page, false)
    const conversationStateRequests = () => apiRequests(fixture.requests).filter(request => /\/(goal|planning)$/.test(request.path))
    let expectedConversationState = null
    // The conversation-first shell hydrates the selected transcript immediately.
    await page.route("**/gateway/v1/conversations/get*", route => route.fulfill({ json: { id: new URL(route.request().url()).searchParams.get("conversation_id"), title: "Reconciled conversation", current_run: null } }))
    await page.route("**/gateway/v1/conversations/messages*", route => route.fulfill({ json: { messages: [], next_seq: 0, page: { has_older: false, before: null } } }))
    await page.route("**/gateway/v1/conversations/*/pending-inputs*", route => route.fulfill({ json: { pending_inputs: [] } }))
    await page.route("**/gateway/v1/conversations/events*", route => route.fulfill({ json: { events: [], next_seq: 0, has_more: false } }))
    await page.route("**/gateway/v1/plugins/agent-evolution?*", route => route.fulfill({ json: {
      conversation_id: new URL(route.request().url()).searchParams.get("conversation_id"),
      requested: false, effective_mode: "disabled", definitions: [], actions: [],
    } }))
    await page.addInitScript(scenario => {
      if (scenario === "draft") localStorage.removeItem("ineffable.chat.conversation_id")
      else localStorage.setItem("ineffable.chat.conversation_id", "old")
      if (scenario !== "draft") localStorage.removeItem("ineffable.chat.new_conversation_draft")
    }, scenario)
    const meEntered = gate(), meRelease = gate(), listEntered = gate(), listRelease = gate(), secondListEntered = gate(), secondListRelease = gate(), appEntered = gate()
    let moduleRequests = 0, listRequests = 0
    await page.route("**/src/App.tsx*", async route => {
      moduleRequests++; appEntered.release()
      if (scenario === "chunk-failure") return route.abort("failed")
      await route.continue()
    })
    await page.route("**/gateway/v1/auth/me", async route => {
      if (route.request().headers().authorization !== "Bearer fixture-token-b") {
        meEntered.release(); await meRelease.promise
        if (scenario === "unauthenticated") return route.fulfill({ status: 401, json: { error: "Invalid session" } })
      }
      await route.fallback()
    })
    await page.route("**/gateway/v1/conversations/list*", async route => {
      listRequests++
      if (["Bearer fixture-token-b", "Bearer fixture-token-renewed"].includes(route.request().headers().authorization)) {
        secondListEntered.release(); await secondListRelease.promise
        return route.fulfill({ json: { conversations: [{ id: scenario === "session-change" ? "new-account" : "old", title: "Reconciled conversation" }] } })
      }
      listEntered.release(); await listRelease.promise
      await route.fulfill({ json: { conversations: scenario === "removed" ? [] : [{ id: "old", title: "Old conversation" }, ...(scenario === "selection-change" && listRequests > 1 ? [{ id: "chosen", title: "Chosen conversation" }] : [])] } })
    })
    await page.route("**/gateway/v1/automations*", route => route.fulfill({ json: { automations: [], runs: [] } }))
    try {
      await page.goto(origin + entryPath)
      await within(meEntered.promise, "auth request did not start")
      assert.equal(moduleRequests, 0, "unverified local token must not preload App")
      assert.equal(await page.locator('[data-slot="dsh-workbench"]').count(), 0)
      meRelease.release()
      if (scenario === "unauthenticated") {
        await page.waitForFunction(() => window.__entryAuth?.status === "unauthenticated")
        assert.equal(moduleRequests, 0)
        assert.equal(listRequests, 0)
      } else {
        await within(listEntered.promise, "initial list did not start")
        await within(appEntered.promise, "authenticated entry must overlap App module with held list")
        assert.equal(listRequests, 1, "preload does not duplicate bootstrap list")
        assert.equal(await page.evaluate(() => window.__entryAuth.isBootstrapping), true)
        assert.equal(await page.locator('[data-slot="dsh-workbench"]').count(), 0, "preload must not mount App before existing bootstrap")
        assert.equal(countPath(apiRequests(fixture.requests), "/messages"), 0, "preloading must not read an unconfirmed stored selection")
        assert.deepEqual(conversationStateRequests(), [], "preloading must not read the goal or plan for an unconfirmed selection")
        if (scenario === "selection-change") await page.evaluate(() => window.__entrySelect("chosen"))
        if (["session-change", "token-refresh-overlap"].includes(scenario)) {
          await page.evaluate(scenario => {
            if (scenario === "session-change") localStorage.setItem("ineffable.auth.session_id", "fixture-session-b")
            localStorage.setItem("ineffable.auth.access_token", scenario === "session-change" ? "fixture-token-b" : "fixture-token-renewed")
            window.dispatchEvent(new StorageEvent("storage", { key: "ineffable.auth.access_token" }))
          }, scenario)
          await within(secondListEntered.promise, "new session list did not start")
          await page.waitForFunction(id => window.__entryAuth?.currentUser?.id === id, scenario === "session-change" ? "user-b" : "user")
          assert.equal(await page.evaluate(() => window.__entryAuth.isBootstrapping), true, "new session still owns its first list")
          const oldResponse = page.waitForResponse(response => response.url().includes("/conversations/list") && response.request().headers().authorization === "Bearer fixture-token")
          listRelease.release()
          await within(oldResponse.then(response => response.finished()), "old session list did not settle")
          await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
          assert.equal(await page.evaluate(() => window.__entryAuth.isBootstrapping), true, "old session cannot clear new bootstrap")
          assert.equal(await page.locator('[data-slot="dsh-workbench"]').count(), 0, "new session cannot mount before its list reconciles")
          assert.deepEqual(conversationStateRequests(), [], "the old list must not start a goal or plan read")
          secondListRelease.release()
        }
        listRelease.release()
        if (scenario === "chunk-failure") {
          await page.getByRole("button", { name: "Refresh page", exact: true }).waitFor()
          assert.equal(await page.locator('[data-slot="dsh-workbench"]').count(), 0)
        } else {
          await page.locator('[data-slot="dsh-workbench"]').waitFor()
          await page.waitForFunction(() => !window.__entryAuth.isBootstrapping)
          const expected = scenario === "removed" || scenario === "draft" ? null : scenario === "selection-change" ? "chosen" : scenario === "session-change" ? "new-account" : "old"
          await page.waitForFunction(id => window.__entryConversation === id, expected)
          await page.locator('[data-slot="chat-workbench"] textarea').waitFor({ state: "attached" })
          await page.waitForLoadState("networkidle")
          if (expected && (entryPath === "/" || scenario === "selection-change")) {
            const token = scenario === "session-change" ? "fixture-token-b" : scenario === "token-refresh-overlap" ? "fixture-token-renewed" : "fixture-token"
            expectedConversationState = { id: expected, auth: `Bearer ${token}` }
          }
          assert.equal(countPath(apiRequests(fixture.requests), "/models/profiles"), 1, "central chat initializes once after hydration")
          if (scenario === "session-change") assert.equal(await page.evaluate(() => window.__entryAuth.currentUser.id), "user-b")
        }
        assert.equal(moduleRequests, 1, "preload and route reuse one module request, including rejection")
        // Central chat mounts only after selection reconciliation. Explicit
        // management deep links remain on their resource, root enters /chat.
        const bootstrapLists = ["selection-change", "session-change", "token-refresh-overlap"].includes(scenario) ? 2 : 1
        const selectedRuntimeRefresh = ["removed", "draft", "chunk-failure"].includes(scenario) ? 0 : 1
        const opensAutomation = entryPath === "/automation" && scenario !== "selection-change" && scenario !== "chunk-failure"
        const expectedLists = bootstrapLists + selectedRuntimeRefresh + (opensAutomation ? 1 : 0)
        if (scenario !== "chunk-failure") {
          assert.equal(new URL(page.url()).pathname, ["/", "/chat"].includes(entryPath) || scenario === "selection-change" ? "/chat/" + (await page.evaluate(() => window.__entryConversation) || "new") : entryPath)
          if (opensAutomation) await page.getByRole("heading", { name: /automation/i }).first().waitFor()
        }
        assert.equal(listRequests, expectedLists, `${scenario}: only bootstrap and existing initialization refresh`)
      }
      const stateRequests = conversationStateRequests()
      if (expectedConversationState) {
        for (const endpoint of ["goal", "planning"]) {
          const requests = stateRequests.filter(request => request.path.endsWith(`/${endpoint}`))
          assert.ok(requests.length > 0, `opening a reconciled conversation loads ${endpoint}`)
          const path = `/gateway/v1/conversations/${expectedConversationState.id}/${endpoint}`
          for (const request of requests) {
            assert.deepEqual(request, { path, method: "GET", auth: expectedConversationState.auth }, `${endpoint} reads use the reconciled conversation and session`)
          }
        }
      } else {
        assert.deepEqual(stateRequests, [], "goal and plan are only read for a visible, selected conversation")
      }
      assert.deepEqual(fixture.errors, [], scenario)
      assert.deepEqual(fixture.unexpected, [], scenario)
      console.log(`auth entry: ${entryPath} ${scenario} passed`)
    } catch (error) {
      console.error({ entryPath, scenario, url: page.url(), text: await page.locator("body").innerText(), errors: fixture.errors, listRequests, moduleRequests })
      throw error
    } finally {
      meRelease.release(); listRelease.release(); secondListRelease.release(); await page.close()
    }
  }
} finally { await browser?.close(); await server.close() }
