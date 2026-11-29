import assert from "node:assert/strict"
import { existsSync } from "node:fs"
import { chromium } from "playwright-core"
import { createServer } from "vite"
const executablePath = [process.env.CHROME_PATH,"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome","/usr/bin/google-chrome","/usr/bin/chromium","/usr/bin/chromium-browser"].find(path => path && existsSync(path))
assert.ok(executablePath)
const server = await createServer({root:process.cwd(),logLevel:"error",server:{host:"127.0.0.1",port:0}})
let browser
try {
  await server.listen()
  browser = await chromium.launch({executablePath,headless:true})
  const page = await browser.newPage({viewport:{width:390,height:900},locale:"zh-CN"})
  const errors = []
  page.on("pageerror", error => errors.push(error.message))
  await page.addInitScript(() => {
    window.notifications = []
    window.clipboardWrites = []
    window.approvalActions = []
    window.addEventListener("fixture:approval", event => window.approvalActions.push(event.detail))
    window.addEventListener("ineffable:app-notification", event => window.notifications.push(event.detail))
    Object.defineProperty(navigator,"clipboard",{configurable:true,value:{writeText:async text => {
      if (window.rejectCopy) throw new Error("permission denied")
      window.clipboardWrites.push(text)
    }}})
  })
  const fixtureUrl = `http://127.0.0.1:${server.httpServer.address().port}/scripts/chat-presentation-fixture.html`
  await page.goto(fixtureUrl)
  const footer = page.locator("[data-assistant-answer-footer]")
  await footer.waitFor()
  const typography = await page.locator(".chat-markdown").filter({ hasText: "整理完成" }).evaluate(node => ({ font: getComputedStyle(node).fontSize, line: getComputedStyle(node).lineHeight }))
  assert.deepEqual(typography, { font: "14px", line: "24px" }, "assistant uses the shared 14/24 reading baseline")
  for (const width of [320,390,768,1280]) {
    await page.setViewportSize({width,height:900})
    const layout = await footer.evaluate(node => ({width:node.clientWidth,scrollWidth:node.scrollWidth,body:document.documentElement.scrollWidth,viewport:innerWidth}))
    assert.ok(layout.scrollWidth <= layout.width + 1, `footer overflow at ${width}`)
    assert.ok(layout.body <= layout.viewport + 1, `page overflow at ${width}`)
  }
  assert.equal(await footer.getByRole("button").count(), 2, "reply offers only copy and its usage detail trigger")
  assert.equal(await footer.locator("time").getAttribute("datetime"), "2026-09-20T01:02:00Z")
  assert.doesNotMatch(await footer.innerText(), /Model with a very long display name/)
  const metadata = page.locator("[data-answer-run-metadata]")
  assert.equal(await metadata.count(), 0)
  await page.setViewportSize({width:320,height:900})
  const usage = footer.getByRole("button", {name:/本轮用量.*58\.4K tok/})
  await usage.press("Enter")
  const usageDetails = page.getByRole("dialog", {name:"本轮用量",exact:true})
  await usageDetails.getByText("58,000", {exact:true}).waitFor()
  await usageDetails.getByText("400", {exact:true}).waitFor()
  await usageDetails.getByText("50%", {exact:true}).waitFor()
  await usageDetails.getByText("Model with a very long display name for mobile", {exact:true}).waitFor()
  assert.match(await metadata.innerText(),/智能/)
  assert.match(await metadata.innerText(),/sha256:1234567890abcdef/)
  assert.match(await metadata.innerText(),/sandbox/, "unknown sandbox retains its persisted id in details")
  const popup = await usageDetails.boundingBox()
  assert.ok(popup && popup.x >= 0 && popup.x + popup.width <= 321, "run details fit narrow viewports")
  await page.keyboard.press("Escape")
  await usageDetails.waitFor({state:"hidden"})
  assert.equal(await usage.evaluate(node => document.activeElement === node), true, "focus returns to the usage trigger")
  const details = page.locator("details[data-automation-instruction]")
  assert.equal(await details.count(),1,"ordinary text with same prefix must not be classified as an automation")
  assert.equal(await details.locator("p").isVisible(),false)
  await details.locator("summary").click()
  assert.match(await details.locator("p").innerText(),/保留来源/)
  await details.locator("summary").click()
  const artifact = page.getByRole("button",{name:/整理.md/}).filter({hasText:"Markdown"})
  assert.match(await artifact.innerText(),/Markdown.*2.0 KB/)
  assert.doesNotMatch(await artifact.innerText(),/text\/markdown|30000000-0000/)
  await page.getByRole("button",{name:"文件详情: 整理.md",exact:true}).click()
  await page.getByText(/30000000-0000-4000-8000-000000000003/).waitFor()
  await page.keyboard.press("Escape")
  await footer.getByRole("button",{name:"复制",exact:true}).click()
  await page.waitForFunction(() => window.notifications.at(-1)?.tone === "success")
  assert.match((await page.evaluate(() => window.clipboardWrites))[0],/整理完成/)
  await page.evaluate(() => {window.rejectCopy=true})
  await page.getByRole("button",{name:"复制代码",exact:true}).click()
  await page.waitForFunction(() => window.notifications.at(-1)?.tone === "error")
  await page.evaluate(() => {window.rejectCopy=false})
  await page.getByRole("button",{name:"复制代码",exact:true}).click()
  await page.waitForFunction(() => window.clipboardWrites.length === 2)
  assert.match((await page.evaluate(() => window.clipboardWrites))[1],/console.log/)
  await page.getByRole("button",{name:"English",exact:true}).click()
  await footer.getByRole("button",{name:/Run token usage.*58\.4K tok/}).waitFor()
  await page.getByRole("button",{name:"Copy code",exact:true}).waitFor()
  await page.getByRole("button",{name:"File details: 整理.md",exact:true}).waitFor()
  await page.reload()
  await page.locator("details[data-automation-instruction]").waitFor()
  assert.equal(await page.locator("details[data-automation-instruction] p").isVisible(),false)
  await page.goto(fixtureUrl + "?withoutUsage")
  await page.getByRole("button",{name:"English",exact:true}).click()
  assert.equal(await footer.locator("[data-answer-run-usage]").count(), 0)
  const answerDetails = footer.getByRole("button",{name:"Answer details",exact:true})
  await answerDetails.click()
  await page.getByRole("dialog",{name:"Answer details",exact:true}).getByText("fixture-model",{exact:true}).waitFor()
  await page.keyboard.press("Escape")
  // Same legacy approval renderer; presentation must not change its need/run/kind fence.
  for (const language of ["en-US", "zh-CN"]) for (const dark of [false, true]) {
    await page.setViewportSize({width:320,height:900})
    for (const [status, scope] of [["pending", "active"], ["error", "active"], ["approving", "active"], ["rejecting", "active"], ["approved", "active"], ["rejected", "active"], ["pending", "run"], ["pending", "need"], ["pending", "kind"]]) {
      await page.goto(fixtureUrl + `?approval=${status}&scope=${scope}`)
      const card = page.locator('[data-chat-entry-role="approval"]')
      await card.waitFor()
      const labels = await page.evaluate(async ({language, dark}) => {
        const {i18n} = await import('/src/lib/i18n/i18n.ts')
        await i18n.changeLanguage(language)
        document.documentElement.classList.toggle('dark', dark)
        await document.fonts.ready
        return Object.fromEntries(['approve','reject','approvalWaiting'].map(key=>[key,i18n.t(`chat.messages.${key}`)]))
      }, {language,dark})
      const enabled = scope === 'active' && ['pending','error'].includes(status)
      for (const action of ['approve','reject']) {
        const button = card.getByRole('button',{name:labels[action],exact:true})
        assert.equal(await button.isEnabled(), enabled, `${status}/${scope}: ${action}`)
        if (enabled) {
          await button.click()
          assert.deepEqual((await page.evaluate(()=>window.approvalActions)).at(-1), {action,id:'approval-entry'})
        }
      }
      if (['approved','rejected'].includes(status)) assert.ok(!(await card.locator('p').first().innerText()).includes(labels.approvalWaiting), 'resolved approval never says it is waiting')
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth + 1), `${status}/${scope}: narrow card must wrap action/session`)
      if(status==='error') assert.ok(await card.getByText('Explicit approval failure',{exact:true}).isVisible())
    }
  }
  assert.deepEqual(errors,[])
  console.log("chat presentation browser checks passed")
} finally { await browser?.close(); await server.close() }
