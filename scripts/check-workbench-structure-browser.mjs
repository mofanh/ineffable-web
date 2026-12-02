import assert from "node:assert/strict"
import { existsSync, mkdirSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { chromium } from "playwright-core"
import { createServer, preview } from "vite"
import { installShellFixture, openWorkspaceRoot } from "./shell-performance-fixture.mjs"

// Real geometry/interaction contract, not a copy of the column solver.
const production = process.argv.includes("--production")
const executablePath = [process.env.CHROME_PATH, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/chromium"].find(path => path && existsSync(path))
assert.ok(executablePath, "Chrome is required")
const output = join(tmpdir(), `ineffable-workbench-structure-${production ? "production" : "development"}`)
mkdirSync(output, { recursive: true })
const server = production ? await preview({ preview: { host: "127.0.0.1", port: 0 } }) : await createServer({ logLevel: "error", server: { host: "127.0.0.1", port: 0, watch: null, hmr: false } })
let browser
const failures = [], samples = []
function check(condition, description) { if (!condition) failures.push(description) }
async function settle(page) {
  await page.evaluate(() => document.fonts.ready)
  await page.evaluate(async () => {
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    await Promise.all(document.getAnimations().filter(animation => animation.effect?.getComputedTiming().iterations !== Infinity).map(animation => animation.finished.catch(() => {})))
  })
}
async function sample(page, name) {
  await settle(page)
  const geometry = await page.evaluate(() => {
    const chat = document.querySelector('[data-slot="chat-workbench"]')
    const main = document.querySelector('[data-rightbar-col]').previousElementSibling
    const resource = document.querySelector('[data-slot="resource-workbench"]')
    return { viewport: innerWidth, left: main.getBoundingClientRect().left, chat: chat.getBoundingClientRect().width, resource: resource?.getBoundingClientRect().width ?? 0, horizontalOverflow: document.documentElement.scrollWidth > innerWidth }
  })
  const reading = await page.locator('[data-slot="chat-workbench"]').evaluate(root => {
    const viewport = root.querySelector('div[data-chat-scroll-region]')
    const message = root.querySelector('[data-chat-reading-message]')
    const card = root.querySelector('[data-slot="input-group"]')
    if (!viewport || !message || !card) return null
    const m = message.getBoundingClientRect(), c = card.getBoundingClientRect()
    return { available: viewport.clientWidth, message: m.width, composer: c.width, centerDifference: Math.abs(m.x + m.width / 2 - c.x - c.width / 2), base: Math.max(680, Math.min(880, root.getBoundingClientRect().width * .64)) }
  })
  if (geometry.chat > 0) check(Boolean(reading), `${name}: one shared scrollport exists even for the empty conversation`)
  if (geometry.chat > 0 && reading) {
    check(Math.abs(reading.message - Math.min(reading.base, reading.available - 64)) <= 1, `${name}: message follows scrollbar-adjusted reading axis`)
    check(Math.abs(reading.composer - reading.message - 32) <= 1 && reading.centerDifference <= 1, `${name}: composer is exactly 32px wider on the same center`)
  }
  samples.push({ name, ...geometry, reading })
  return geometry
}
try {
  if (!production) await server.listen()
  const url = `http://127.0.0.1:${server.httpServer.address().port}`
  browser = await chromium.launch({ executablePath, headless: true })
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" })
  const fixture = await installShellFixture(page, false, { leftOpen: null })
  await page.addInitScript(() => localStorage.setItem("theme", "light"))
  await page.goto(`${url}/chat`)
  const composer = page.locator('[data-slot="chat-workbench"] textarea').first()
  await composer.waitFor().catch(async error => {
      throw new Error(JSON.stringify({ url: page.url(), errors: fixture.errors, body: (await page.locator("body").innerText()).slice(0, 900) }), { cause: error })
    })
  await page.waitForLoadState("networkidle")
  await composer.fill("STRUCTURE_DRAFT")
  const composerHandle = await composer.elementHandle()
  let geometry = await sample(page, "desktop-expanded")
  check(Math.abs(geometry.left - 280) <= 2, `expanded sidebar must be 280px, actual ${geometry.left}`)
  async function drag(side, delta) {
    const handle = page.locator('[data-side="' + side + '"]')
    const rect = await handle.boundingBox()
    assert.ok(rect, "visible " + side + " drag handle")
    const x = rect.x + rect.width / 2, y = rect.y + rect.height / 2
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x + delta, y, { steps: 8 })
    await page.mouse.up()
    await settle(page)
  }
  const toggle = page.locator("[data-sidebar-toggle]")
  await drag("sidebar", 48)
  check((await sample(page, "resized-navigation")).left === 328, "navigation uses the dragged column width")
  await drag("sidebar", -400)
  check((await sample(page, "minimum-navigation")).left === 264, "navigation clamps at 264px")
  await drag("sidebar", 400)
  check((await sample(page, "maximum-navigation")).left === 420, "navigation clamps at 420px")
  await drag("sidebar", -140)
  await toggle.click()
  check((await sample(page, "collapsed-rail")).left === 56, "closed navigation is the 56px DSH rail")
  await toggle.click()
  check((await sample(page, "expanded")).left === 280, "opening the rail restores its width")
  const history = await page.evaluate(() => window.history.length)
  const chat = page.locator('[data-slot="chat-workbench"]')
  const header = chat.locator('[data-slot="workbench-conversation-header"]')
  await header.getByRole("button", { name: "Resources", exact: true }).click()
  const panel = page.locator('[data-slot="resource-workbench"]')
  await panel.waitFor()
  const guide = panel.locator("[data-sidebar-right-guide]")
  await guide.waitFor()
  const filesEntry = guide.locator('[data-sidebar-right-guide-entry="files"]')
  geometry = await sample(page, "resources")
  check(geometry.left === 280 && geometry.resource === 648 && geometry.chat === 512, "initial DSH resource layout")
  check(Math.round((await filesEntry.boundingBox()).width) === 380, "Start uses the DSH entry width")
  await page.screenshot({ path: join(output, "desktop-start.png") })
  await drag("rightbar", -102)
  check((await sample(page, "resource-drag")).resource === 750, "the shared handle resizes the actual panel")
  await drag("rightbar", 1000)
  check((await sample(page, "minimum-resource")).resource === 300, "resource panel clamps at its minimum")
  await page.screenshot({ path: join(output, "desktop.png") })
  await panel.getByRole("button", { name: "Focus resource" }).click()
  await chat.waitFor({ state: "hidden" })
  check(await composerHandle.evaluate(el => el.isConnected), "focus retains the active chat")
  await panel.getByRole("button", { name: "Show conversation and resource" }).click()
  await composer.waitFor()
  for (const width of [1280, 1024, 1023, 900, 768, 767, 390, 320]) {
    await page.setViewportSize({ width, height: 900 })
    const g = await sample(page, "resources-" + width)
    check(!g.horizontalOverflow, width + "px has no document overflow")
    check(g.left === (width < 768 ? 0 : width < 1024 ? 56 : 280), width + "px uses the DSH responsive navigation")
    check(g.resource >= 300 && (g.chat === 0 || g.chat >= 400), width + "px protects reading space")
    const entry = await filesEntry.boundingBox()
    const sidebar = await panel.boundingBox()
    check(entry.x >= sidebar.x + 23 && entry.x + entry.width <= sidebar.x + sidebar.width - 23, width + "px keeps Start actions inside their gutters")
    check(await composerHandle.evaluate(el => el.isConnected && el.value === "STRUCTURE_DRAFT"), "viewport keeps the draft")
  }
  await page.screenshot({ path: join(output, "phone-resource.png") })
  await panel.getByRole("button", { name: "Conversations", exact: true }).click()
  await composer.waitFor()
  const opener = header.locator("[data-sidebar-opener]")
  await opener.click()
  const drawer = page.getByRole("dialog")
  await drawer.waitFor()
  await page.keyboard.press("Escape")
  await drawer.waitFor({ state: "hidden" })
  await page.waitForFunction(button => document.activeElement === button, await opener.elementHandle())
  check(await page.evaluate(() => window.history.length) === history, "changing the layout leaves browser history intact")
  await page.route(request => request.pathname === "/gateway/v1/automations", route => route.fulfill({ json: { automations: [], runs: [] } }))
  await openWorkspaceRoot(page)
  const file = panel.getByRole("button", { name: "File 0.md", exact: true })
  await file.waitFor()
  await panel.locator("[data-sidebar-opener]").click()
  await drawer.getByRole("button", { name: "Automation", exact: true }).click()
  await page.waitForURL(url + "/automation")
  const mobileNavigation = page.locator('[data-slot="workbench-page-navigation"]')
  await mobileNavigation.getByRole("button", { name: "Conversations", exact: true }).click()
  await page.waitForURL(url + "/chat/new")
  await composer.waitFor()
  check(await composerHandle.evaluate(el => el.isConnected && el.value === "STRUCTURE_DRAFT"), "returning from a mobile global page reveals the original conversation draft")
  await header.getByRole("button", { name: "Resources", exact: true }).click()
  await file.waitFor()
  await page.setViewportSize({ width: 1440, height: 900 })
  await panel.waitFor()
  check(await header.getByRole("button", { name: "Resources", exact: true }).count() === 0, "the opener is hidden when the right column returns beside chat")
  await panel.getByRole("button", { name: "Hide resource", exact: true }).click()
  check((await sample(page, "hidden-resource")).resource === 0, "closing the right returns space to chat")
  await page.route("**/gateway/v1/models/profiles*", route => route.fulfill({ json: { profiles: [] } }))
  await page.route("**/gateway/v1/models/services*", route => route.fulfill({ json: { services: [] } }))
  await page.goto(url + "/models")
  await panel.waitFor()
  check((await sample(page, "global-models")).resource >= 1000, "global pages use the central surface")
  await panel.getByRole("button", { name: "Conversations", exact: true }).click()
  await page.waitForURL(url + "/chat/new")
  await composer.waitFor()
  check(fixture.errors.length === 0, `browser errors: ${fixture.errors.join("; ")}`)
  check(fixture.unexpected.length === 0, `unexpected APIs: ${fixture.unexpected.join("; ")}`)
} finally {
  console.log(JSON.stringify({ output, samples, failures }, null, 2))
  writeFileSync(join(output, "metrics.json"), JSON.stringify({ samples, failures }, null, 2))
  await browser?.close()
  if (production) await new Promise(resolve => server.httpServer.close(resolve))
  else await server.close()
}
assert.deepEqual(failures, [], "workbench structure contracts")
