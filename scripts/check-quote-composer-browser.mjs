import assert from "node:assert/strict"
import { existsSync } from "node:fs"
import { chromium } from "playwright-core"
import { createServer } from "vite"
import { installShellFixture } from "./shell-performance-fixture.mjs"

const executablePath = [process.env.CHROME_PATH, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/chromium"].find(path => path && existsSync(path))
assert.ok(executablePath)
const server = await createServer({ root: process.cwd(), logLevel: "error", server: { host: "127.0.0.1", port: 0 } })
const id = "ad90333a-1111-4444-8888-012345678901"
const other = "ad90333a-1111-4444-8888-012345678902"
const created_at = "2026-12-10T10:00:00Z"
const identity = { id, title: "Quote fixture", status: "active", last_message_at: created_at }
const second = { ...identity, id: other, title: "Other draft" }
const prose = "跨年回归需要同时检查年末与次年首日。\n请保留原始记录，再核对缺失交易日。"
const code = "def rollover(year):\n    return year + 1"
const input = { id: "submission", conversation_id: id, message_seq: 1, role: "user", message_type: "input", content: "对照 [甲](conversation://" + other + ") 与乙", created_at }
const answer = { id: "result", conversation_id: id, message_seq: 2, role: "assistant", message_type: "output",
  content: prose.replace("\n", "\n\n") + "\n\n```python\n" + code + "\n```\n\n|A|B|\n|-|-|\n|x|y|", created_at }
const skills = " [同名]($<provider-a::skill-1>) [同名]($<provider-b::skill-2>)"
const messages = [input, answer]
const sends = []
let browser, page
try {
  await server.listen()
  browser = await chromium.launch({ executablePath, headless: true })
  page = await browser.newPage()
  page.setDefaultTimeout(9000)
  const { errors } = await installShellFixture(page, false)
  const url = "http://127.0.0.1:" + server.httpServer.address().port + "/chat/"
  let queue = []
  let release
  await page.route("**/gateway/v1/**", async route => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    const isOther = (request.url() + request.postData()).includes(other)
    let json
    if (path.endsWith("/conversations/list")) json = { conversations: [identity, second], working_directories: [] }
    else if (path.endsWith("/conversations/get")) json = isOther ? second : identity
    else if (path.endsWith("/messages")) json = { messages: isOther ? [] : messages.map(message => ({
      ...message, canonical_seq: message.message_seq, timeline_seq: message.message_seq, timeline_unit_id: "turn-" + message.id,
    })), page: { has_older: false } }
    else if (path.endsWith("/activity")) json = { items: [], total: 0, next: null }
    else if (path.endsWith("/goal")) json = null
    else if (path.endsWith("/planning")) json = { mode: { revision: 0, active: false, pending: null, entered: false }, todo: null }
    else if (path.endsWith("/events")) json = { events: [], next_seq: 0 }
    else if (path.endsWith("/subscribe")) return route.fulfill({ contentType: "text/event-stream", body: ": ready\n\n" })
    else if (path.includes("/agent-iteration")) json = { requested: false, mode: "disabled" }
    else if (path.endsWith("/pending-inputs")) json = { pending_inputs: queue }
    else if (path.endsWith("/send")) {
      const payload = request.postDataJSON()
      sends.push(payload)
      if (sends.length === 1) return route.fulfill({ status: 400, json: { error: "fixture rejection" } })
      await new Promise(resolve => { release = resolve })
      queue = [{ id: 1, message_id: "submission-2", status: "queued", content: payload.content, conversation_id: id, kind: "pre_input", queued_in_timeline: false }]
      json = { ...queue[0], pending_id: 1, input_request_id: payload.input_request_id }
    } else return route.fallback()
    return route.fulfill({ json })
  })
  const paint = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  const select = async (first, last = first) => {
    await page.locator(first).first().scrollIntoViewIfNeeded()
    await page.evaluate(([start, end]) => {
      const range = document.createRange()
      const a = document.querySelector(start)
      const b = document.querySelector(end)
      range.setStart(a, 0)
      range.setEnd(b, b.childNodes.length)
      getSelection().removeAllRanges()
      getSelection().addRange(range)
    }, [first, last])
    await paint()
  }
  const quote = page.getByRole("button", { name: "Quote in composer", exact: true })
  const plain = page.locator("textarea.chat-composer-input")
  const inline = page.locator("[data-inline-draft] .cm-content")
  const chips = inline.locator("[data-quote-preview-text]")
  const quotes = async (...expected) => {
    await paint()
    assert.deepEqual(await chips.allTextContents(), expected)
    assert.ok(await inline.evaluate(el => el === document.activeElement), "typing resumes at the insertion point")
  }
  const assertGap = async previews => {
    const gap = await previews.first().evaluate(node => node.closest("[data-chat-quote]").nextSibling?.textContent)
    assert.equal(gap, " 接着看 ", "Markdown separators on both sides are compact in a message")
  }
  const confirmIME = async editor => {
    await editor.dispatchEvent("compositionstart")
    await editor.dispatchEvent("compositionend")
    await editor.dispatchEvent("keydown", { key: "Enter", keyCode: 13, isComposing: false })
    await editor.dispatchEvent("keyup", { key: "Enter", keyCode: 13 })
    await paint()
    assert.equal(sends.length, 0, "the late confirming Enter belongs to the IME")
  }
  const para = ".chat-markdown p"
  await page.goto(url + id)
  await page.locator(".chat-markdown pre code").waitFor()
  await select("[data-user-message-text] p", para)
  assert.equal(await quote.count(), 0)
  await select(".chat-code-header span")
  assert.equal(await quote.count(), 0)
  await plain.fill("开头结尾")
  await confirmIME(plain)
  await plain.press("ArrowLeft")
  await plain.press("ArrowLeft")
  assert.equal(await plain.evaluate(el => el.selectionStart), 2)
  await plain.blur()
  await select(para, para + ":nth-of-type(2)")
  await quote.click()
  await quotes(prose)
  assert.ok((await inline.textContent()).startsWith("开头"), await inline.innerText())
  await page.keyboard.press("ControlOrMeta+z")
  await quotes()
  assert.equal(await inline.innerText(), "开头结尾")
  await page.keyboard.press("ControlOrMeta+Shift+z")
  await quotes(prose)
  await page.keyboard.press("ArrowLeft")
  await page.keyboard.press("ArrowLeft")
  await page.keyboard.press("Delete")
  await quotes()
  await page.keyboard.press("ControlOrMeta+z")
  await quotes(prose)
  await page.keyboard.press("ArrowRight")
  await page.keyboard.press("ArrowRight")
  await page.keyboard.insertText("接着看")
  await select(".chat-markdown pre code")
  await quote.click()
  await quotes(prose, code)
  await page.keyboard.press("Backspace")
  await quotes(prose)
  await page.keyboard.press("ControlOrMeta+z")
  await quotes(prose, code)
  await select(".chat-markdown table")
  await quote.click()
  await quotes(prose, code, "A\tB\nx\ty")
  await inline.getByRole("button", { name: "Remove quote" }).last().click()
  await quotes(prose, code)
  await page.keyboard.press("Shift+Enter")
  await page.keyboard.insertText("换行")
  assert.ok((await inline.innerText()).includes("换行"))
  await page.keyboard.press("ControlOrMeta+z")
  await paint()
  if (await inline.locator(".cm-line").count() > 1) await page.keyboard.press("ControlOrMeta+z")
  await quotes(prose, code)
  assert.equal(sends.length, 0)
  await page.goto(url + other)
  await plain.fill("独立草稿")
  await page.goto(url + id)
  await chips.nth(1).waitFor()
  assert.deepEqual(await chips.allTextContents(), [prose, code])
  await chips.first().click()
  const detail = page.locator("[data-chat-quote-detail]")
  assert.equal(await detail.textContent(), prose)
  await page.keyboard.press("Escape")
  await detail.waitFor({ state: "detached" })
  await quotes(prose, code)
  await chips.first().click()
  await detail.waitFor()
  await inline.click({ position: { x: 6, y: 8 } })
  await detail.waitFor({ state: "detached" })
  await quotes(prose, code)
  await page.setViewportSize({ width: 390, height: 780 })
  await paint()
  assert.ok(await inline.evaluate(el => el.scrollWidth <= el.clientWidth + 1))
  await page.setViewportSize({ width: 1280, height: 800 })
  await inline.focus()
  await inline.press("ControlOrMeta+End")
  await inline.evaluate((node, text) => {
    const clipboardData = new DataTransfer()
    clipboardData.setData("text/plain", text)
    node.dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }))
  }, skills)
  const labels = inline.locator("[data-chat-skill-reference]")
  await labels.nth(1).waitFor()
  await inline.press("ControlOrMeta+z")
  await paint()
  assert.equal(await labels.count(), 0)
  await inline.press("ControlOrMeta+Shift+z")
  await labels.nth(1).waitFor()
  await inline.press("ControlOrMeta+a")
  await inline.press("Backspace")
  await quotes()
  await inline.press("ControlOrMeta+z")
  await quotes(prose, code)
  assert.deepEqual(await labels.allTextContents(), ["/同名", "/同名"])
  await confirmIME(inline)
  await inline.dispatchEvent("keydown", { key: "Enter", isComposing: true })
  await paint()
  assert.equal(sends.length, 0, "IME confirmation must not submit")
  const rejected = page.waitForResponse(response => response.url().endsWith("/send") && response.status() === 400)
  await page.keyboard.press("Enter")
  await rejected
  await page.locator('[data-inline-draft] [aria-readonly="false"]').waitFor()
  assert.deepEqual(await chips.allTextContents(), [prose, code], "rejection preserves the entire draft")
  await inline.focus()
  await page.keyboard.press("Enter")
  await page.locator('[data-inline-draft] [aria-busy="true"]').waitFor()
  assert.equal(sends.length, 2)
  assert.notEqual(sends[0].input_request_id, sends[1].input_request_id)
  assert.equal(sends[0].content, sends[1].content)
  assert.equal(sends[0].content, "开头\n\n> " + prose.replace("\n", "\n> ") + "\n\n接着看\n\n> " + code.replace("\n", "\n> ") + "\n\n结尾" + skills)
  assert.equal(sends[0].conversation_id, id)
  release()
  await plain.waitFor()
  await paint()
  assert.equal(await plain.evaluate(el => el === document.activeElement), true, "keyboard send returns to the cleared composer")
  await page.locator("[data-quote-preview-text]").nth(1).waitFor()
  assert.equal(await plain.inputValue(), "")
  assert.equal(await chips.count(), 0)
  assert.deepEqual(await page.locator("[data-quote-preview-text]").allTextContents(), [prose, code])
  await assertGap(page.locator("[data-quote-preview-text]"))
  queue = []
  messages.push({ ...input, id: "submission-2", message_seq: 3, content: sends[0].content })
  await page.reload()
  const sent = page.locator("[data-user-message-text] [data-quote-preview-text]")
  await sent.nth(1).waitFor()
  assert.deepEqual(await sent.allTextContents(), [prose, code])
  await assertGap(sent)
  await plain.press("ArrowUp")
  await chips.nth(1).waitFor()
  await quotes(prose, code)
  await page.evaluate(() => {
    localStorage.setItem("ineffable.auth.access_token", "fixture-recall-refreshed")
    window.dispatchEvent(new StorageEvent("storage", { key: "ineffable.auth.access_token" }))
  })
  await paint()
  await quotes(prose, code)
  await page.keyboard.press("ArrowDown")
  await plain.waitFor()
  assert.equal(await plain.inputValue(), "")
  await select("[data-user-message-text] p")
  await quote.click()
  await quotes("对照 甲 与乙")
  const beforeRefresh = await inline.elementHandle()
  await page.evaluate(() => {
    localStorage.setItem("ineffable.auth.access_token", "fixture-refreshed")
    window.dispatchEvent(new StorageEvent("storage", { key: "ineffable.auth.access_token" }))
  })
  await paint()
  assert.ok(await beforeRefresh.evaluate(el => el.isConnected), "same session token renewal preserves editing history")
  await inline.press("Backspace")
  await quotes()
  await inline.press("ControlOrMeta+z")
  await quotes("对照 甲 与乙")
  await page.goto(url + other)
  assert.equal(await plain.inputValue(), "独立草稿")
  const rehydration = page.waitForResponse(response =>
    response.url().endsWith("/models/profiles") && response.request().headers().authorization === "Bearer fixture-token-b")
  await page.evaluate(() => {
    localStorage.setItem("ineffable.auth.session_id", "new-account")
    localStorage.setItem("ineffable.auth.access_token", "fixture-token-b")
    window.dispatchEvent(new StorageEvent("storage", { key: "ineffable.auth.access_token" }))
  })
  await rehydration
  await page.waitForLoadState("networkidle")
  await page.waitForFunction(() => document.querySelector("textarea.chat-composer-input")?.value === "")
  assert.equal(await chips.count(), 0)
  assert.deepEqual(errors, [])
  console.log("Quote selection, scoped editing, history, queue, mobile width and canonical send passed")
} catch (error) {
  if (page) console.error((await page.locator(".chat-composer-editor").first().innerText({ timeout: 1200 }).catch(() => "")), sends.map(item => item.content))
  throw error
} finally {
  await browser?.close()
  await server.close()
}
