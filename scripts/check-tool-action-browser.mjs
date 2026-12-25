import assert from "node:assert/strict"
import { existsSync } from "node:fs"
import { chromium } from "playwright-core"
import { createServer } from "vite"
import { verifyToolReceipt } from "./package-tool-fixture.mjs"

const executablePath = [process.env.CHROME_PATH, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/chromium"].find(path => path && existsSync(path))
assert.ok(executablePath)
const server = await createServer({ root: process.cwd(), logLevel: "error", server: { host: "127.0.0.1", port: 0 } })
let browser
try {
  await server.listen()
  browser = await chromium.launch({ executablePath, headless: true })
  const page = await browser.newPage({ viewport: { width: 390, height: 1000 }, reducedMotion: "reduce", locale: "zh-CN" })
  const errors = []
  page.on("pageerror", error => errors.push(error.message))
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", { value: {
      writeText: async text => { window.copiedCommandOutput = text },
    } })
  })
  await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/scripts/tool-action-fixture.html`)
  const row = id => page.locator(`[data-tool-call-id="${id}"]`)
  const title = id => row(id).locator("[data-tool-title]")
  const shell = id => row(id).locator("..")
  const card = id => shell(id).locator("[data-terminal-command]")
  await row("command").waitFor()
  const runningTitle = await title("command").innerText()
  assert.match(runningTitle, /构建前端/)
  assert.doesNotMatch(runningTitle, /npm run build/)
  assert.equal(await row("command").getAttribute("data-tool-status"), "running")
  await row("command").click()
  await card("command").getByText("npm run build", { exact: true }).waitFor()
  assert.doesNotMatch(await card("command").innerText(), /退出码|dev-profile/)
  await row("command").click()
  await row("navigation").click()
  assert.equal(await title("navigation").innerText(), "查看命令输出")
  assert.doesNotMatch(await shell("navigation").innerText(), /remote-sandbox::|build-session|session_id/)
  await row("navigation").click()
  await row("list-unconfirmed").click()
  assert.equal(await title("list-unconfirmed").innerText(), "查看终端会话")
  assert.doesNotMatch(await shell("list-unconfirmed").innerText(), /remote-sandbox::|arguments/)
  await row("list-unconfirmed").click()
  assert.match(await title("skill").innerText(), /加载技能\s+release-notes/)
  assert.match(await title("skill-via-tools").innerText(), /加载技能\s+verify-release/)
  assert.match(await title("delegation-batch").innerText(), /文档核对 · 示例验证/)
  assert.match(await title("delegation").innerText(), /委派子智能体\s+Review the project/)
  assert.doesNotMatch(await title("delegation").innerText(), /three main modules/)
  assert.match(await title("subagent-send").innerText(), /向子智能体发送消息\s+review-agent/)
  assert.match(await title("subagent-wait-ready").innerText(), /等待下一步输入/)
  assert.match(await title("subagent-wait-timeout").innerText(), /等待下一步输入/)
  assert.match(await title("codex").innerText(), /委派子智能体\s+只读概览项目/)
  await row("codex").click()
  assert.match(await shell("codex").innerText(), /Read the README/)
  assert.doesNotMatch(await shell("codex").innerText(), /已启动|The project contains/)
  const runningWebTitle = await title("web-search").innerText()
  assert.match(runningWebTitle, /网络搜索\s+核对文件版本记录方式/)
  const wrappedWebTitle = await title("web-search-via-tools").innerText()
  assert.match(wrappedWebTitle, /网络搜索\s+Release guide/)
  assert.match(await title("web-fetch").innerText(), /读取网页\s+https:\/\/example.com\/guide/)
  await row("web-search").click()
  assert.match(await shell("web-search").innerText(), /搜索词.*Resource version guide.*Version history API/s)
  assert.equal(await shell("web-search").getByRole("link").count(), 0)
  await row("web-search").evaluate(node => { window.originalWebToolNode = node })
  assert.equal(await shell("read").getByRole("button", { name: "打开引用的版本" }).count(), 0)
  assert.equal(await shell("stat").getByRole("button", { name: "打开引用的版本" }).count(), 0)
  const identity = await row("command").evaluate(node => { window.originalToolNode = node; return node.dataset.toolCallId })
  await page.getByRole("button", { name: "settled", exact: true }).click()
  assert.equal(await row("subagent-send").locator("[data-tool-summary]").innerText(), "已接收")
  assert.equal(await row("subagent-wait-ready").locator("[data-tool-summary]").innerText(), "有新输入待处理")
  assert.equal(await row("subagent-wait-timeout").locator("[data-tool-summary]").innerText(), "本次等待超时")
  assert.equal(await title("subagent-wait-history").innerText(), "wait_agent")
  await page.waitForFunction(() => document.querySelector('[data-tool-call-id="command"]').dataset.toolStatus === "succeeded")
  assert.equal(await title("command").innerText(), runningTitle)
  assert.equal(await row("command").evaluate(node => node === window.originalToolNode), true, "settlement must update the original tool row")
  assert.match(await row("command").innerText(), /退出码 0/)
  assert.equal(await row("command").locator("[data-tool-status-label]").getAttribute("class"), "sr-only")
  assert.doesNotMatch(await row("command").innerText(), /RAW_HTML_OUTPUT|BUILD COMPLETE/)
  assert.doesNotMatch(await row("command").innerText(), /还有更多/)
  assert.match(await row("poll").innerText(), /查看命令输出\s+cargo test/)
  assert.match(await row("poll").innerText(), /运行中/)
  assert.doesNotMatch(await row("poll").innerText(), /成功/)
  assert.match(await title("input").innerText(), /发送终端输入\s+cat/)
  assert.match(await title("stop").innerText(), /请求停止命令\s+sleep 100/)
  assert.match(await row("read").innerText(), /system\/memory\/project.md/)
  assert.doesNotMatch(await row("read").innerText(), /PRIVATE_FILE_BODY/)
  assert.match(await row("search").innerText(), /transform.*src.*本页 2 项/s)
  assert.match(await row("edit").innerText(), /版本 3/)
  assert.match(await title("patch").innerText(), /src\/app.ts/)
  assert.match(await row("navigation").innerText(), /查看命令输出\s+npm test.*退出码 2.*TEST_FAILURE/s)
  assert.equal(await row("navigation").locator("[data-tool-status-label]").getAttribute("class"), "sr-only")
  assert.match(await row("unknown").innerText(), /plugin.inspect.*find docs/s)
  assert.doesNotMatch(await row("unknown").innerText(), /UNKNOWN_RAW_OUTPUT/)
  assert.match(await row("failure").innerText(), /cat private.txt.*PERMISSION_DENIED/s)
  assert.match(await row("json-file").innerText(), /config.json.*行范围 1–1/s)
  assert.doesNotMatch(await row("json-file").innerText(), /500|999|还有更多|截断/)
  assert.match(await row("unconfirmed").innerText(), /命令状态待确认.*同一句柄/s)
  assert.doesNotMatch(await row("unconfirmed").innerText(), /成功/)
  assert.match(await row("list-unconfirmed").innerText(), /命令状态待确认/)
  assert.equal(await page.locator("[data-tool-call-id]").count(), 36)
  assert.match(await row("skill-list").innerText(), /查看技能.*本页 3 项/s)
  await row("skill-list").click()
  const skills = shell("skill-list").locator("[data-tool-skill-catalog]")
  assert.equal(await skills.locator("li").count(), 3)
  assert.match(await skills.innerText(), /release-notes.*本地.*release-notes.*Sandbox.*directory-overview/s)
  assert.doesNotMatch(await shell("skill-list").innerText(), /content_hash|fixture-hash/)
  assert.equal(await shell("skill-list").locator("pre").count(), 0)
  await shell("skill-list").getByText("查看原始结果", { exact: true }).click()
  await shell("skill-list").locator("pre").filter({ hasText: "fixture-hash" }).waitFor()
  await row("skill-list").click()
  for (const id of ["skill-page", "skill-page-via-tools"]) {
    assert.match(await row(id).innerText(), /查看技能.*本页 1 项/s)
    await row(id).click()
    const list = shell(id).locator("[data-tool-skill-catalog]")
    assert.equal(await list.locator("li").count(), 1)
    assert.match(await list.innerText(), /release-notes.*Write release notes/s)
    assert.doesNotMatch(await shell(id).innerText(), /opaque-cursor|fixture-hash/)
    await row(id).click()
  }
  await row("long-output").click()
  const longOutput = shell("long-output").getByLabel("输出", { exact: true })
  assert.deepEqual(await longOutput.evaluate(node => ({
    bounded: node.clientHeight <= 150,
    scrollable: node.scrollHeight > node.clientHeight,
    focusable: node.tabIndex === 0,
    preserved: node.textContent.endsWith("END_OF_RECORDED_OUTPUT"),
  })), { bounded: true, scrollable: true, focusable: true, preserved: true })
  await row("long-output").click()
  assert.equal(await title("web-search").innerText(), runningWebTitle)
  assert.equal(await row("web-search").evaluate(node => node === window.originalWebToolNode), true, "web settlement preserves the open row")
  await shell("web-search").getByRole("link", { name: "Version guide" }).waitFor()
  assert.match(await shell("web-search").innerText(), /Version history API.*example\.com.*deepseek-search-api/s)
  assert.equal(await shell("web-search").locator("time").getAttribute("datetime"), "2026-12-01")
  assert.match(await row("web-search").innerText(), /1 个来源/)
  assert.equal(await title("web-search-via-tools").innerText(), wrappedWebTitle)
  await row("web-search-via-tools").click()
  await shell("web-search-via-tools").getByRole("link", { name: "Release guide" }).waitFor()
  await row("web-search-via-tools").click()
  await row("web-search").click()
  assert.equal(await shell("web-search").getByRole("link").count(), 0)
  for (const [id, result] of [["web-search-legacy", "LEGACY_WEB_SEARCH_OUTPUT"], ["web-fetch-error", "FULL_WEB_FETCH_ERROR"]]) {
    assert.doesNotMatch(await row(id).innerText(), new RegExp(result))
    await row(id).click()
    await shell(id).locator("pre").filter({ hasText: result }).waitFor()
    await row(id).click()
  }
  assert.match(await shell("codex").innerText(), /The project contains a frontend and a backend/)
  assert.doesNotMatch(await shell("codex").innerText(), /codex-session|execution_session_id/)
  await row("codex").click()
  assert.equal(await row("command").locator("[data-tool-target] code").count(), 0)
  assert.equal(await row("legacy").locator("[data-tool-target] code").textContent(), "printf legacy")
  assert.equal(await row("read").locator('[data-tool-target][data-target-kind="read"]').getAttribute("title"),"system/memory/project.md")
  assert.equal(await row("read").locator("[data-tool-target]").evaluate(node => getComputedStyle(node).borderWidth),"0px")
  assert.equal(await row("read").locator('[data-tool-status-label]').getAttribute("class"),"sr-only","success keeps accessible text without a repeated visible label")
  assert.equal(await row("failure").locator("[data-tool-status-label]").getAttribute("class"),"sr-only","an explicit error summary replaces the repeated visual failure label")
  assert.equal(await row("read").locator('a').count(),0,"targets do not become unverified file links")
  assert.equal(await row("unknown").locator('[data-tool-target]').count(),0,"unknown tools keep the generic presentation")
  const settledRows = await page.locator("[data-tool-call-id]").allTextContents()
  await page.getByRole("button", { name: "history", exact: true }).click()
  assert.deepEqual(await page.locator("[data-tool-call-id]").allTextContents(), settledRows, "canonical history and live settlement must produce identical rows")
  const openVersion = { kind: "document", workspace: "10000000-0000-4000-8000-000000000001", object: "20000000-0000-4000-8000-000000000002", version: "30000000-0000-4000-8000-000000000003" }
  const inspectedVersion = { ...openVersion, version: "40000000-0000-4000-8000-000000000004" }
  for (const [id, target] of [["read", openVersion], ["stat", inspectedVersion], ["edit", openVersion]]) {
    const opener = shell(id).getByRole("button", { name: "打开引用的版本", exact: true })
    assert.equal(await row(id).locator("button").count(), 0, "the resource and disclosure actions are siblings")
    await opener.press("Enter")
    assert.deepEqual(JSON.parse(await page.locator("[data-opened-resource]").textContent()), target)
    assert.equal(await row(id).getAttribute("aria-expanded"), "false")
  }
  for (const [id, expected, unexpected] of [
    ["read", /读取内容.*PRIVATE_FILE_BODY/s, /current_version_id|next_offset/],
    ["json-file", /"start_line":500/, /\[read_file metadata\]/],
    ["search", /src\/app.ts.*export function transform\(\).*src\/lib.ts/s, /next_cursor|page-two/],
    ["grep", /src\/cache.rs:42: fn cache\(\)/, /\{"matches"/],
    ["edit", /替换前.*old.*替换后.*new/s, /old_text|new_text/],
    ["patch", /补丁.*-old.*\+new.*Updated src\/app.ts/s, /\{"input"/],
    ["web-fetch", /HTTP 200.*Each edit records a separate version/s, /content_origin/],
  ]) {
    await row(id).click()
    assert.match(await shell(id).innerText(), expected)
    assert.doesNotMatch(await shell(id).innerText(), unexpected)
    await row(id).click()
  }
  await row("json-file").click()
  assert.equal(await shell("json-file").getByRole("button", { name: /打开.*版/ }).count(), 0, "file content cannot supply a resource reference")
  await row("json-file").click()
  for (const [id, expected, unexpected] of [
    ["skill", /技能说明.*Summarize the changes/s, /skill_id/],
    ["skill-via-tools", /技能说明.*Verify the release/s, /skill_id/],
    ["delegation", /Report the three main modules.*Lane · 已接收/s, /已完成|agent_id/],
    ["subagent-send", /Check the assigned module first\./, /agent_id|timed_out/],
    ["delegation-batch", /委派任务 1 · 文档核对.*Only summarize and preserve references.*Review the docs.*委派任务 2 · 示例验证.*Review the examples.*Use existing examples.*docs-agent · 运行中.*本次等待已结束.*第 2 项委派被拒绝 · Concurrency limit/s, /已完成|final_message/],
    ["delegation-filtered", /examples-agent · 已接收.*拒绝委派 · Concurrency limit/s, /第 \d+ 项委派被拒绝/],
    ["codex", /Read the README.*The project contains/s, /codex-session/],
  ]) {
    assert.equal(await shell(id).locator("[data-tool-detail]").count(), 0)
    await row(id).click()
    assert.match(await shell(id).innerText(), expected)
    assert.doesNotMatch(await shell(id).innerText(), unexpected)
    await row(id).click()
  }
  assert.equal(await row("command").getAttribute("data-tool-call-id"), identity)
  await row("failure").click()
  await card("failure").getByText("PERMISSION_DENIED", { exact: true }).waitFor()
  assert.doesNotMatch(await shell("failure").innerText(), /remote-sandbox::|restricted-profile/)
  await row("failure").click()
  await row("command").click()
  await card("command").getByText(/RAW_HTML_OUTPUT/).waitFor()
  assert.equal(await card("command").locator("a").count(), 0)
  assert.match(await card("command").innerText(), /\/project.*退出码 0/s)
  assert.match(await card("command").innerText(), /输出已截断/)
  assert.match(await card("command").innerText(), /部分输出已轮转丢失/)
  assert.doesNotMatch(await shell("command").innerText(), /cursor_generation|dev-profile|build-session|查看原始结果/)
  await card("command").getByRole("button", { name: "复制命令输出" }).click()
  assert.equal(await page.evaluate(() => window.copiedCommandOutput), '<a href="x">RAW_HTML_OUTPUT</a>\nBUILD COMPLETE')
  await row("command").click()
  await row("navigation").click()
  await card("navigation").getByText("STDERR_DETAILS", { exact: true }).waitFor()
  assert.match(await card("navigation").innerText(), /退出码 2.*FAILURE_DETAILS.*TEST_FAILURE/s)
  await row("navigation").click()
  await row("unconfirmed").click()
  await card("unconfirmed").getByText("OBSERVATION_RECOVERY_MESSAGE", { exact: true }).waitFor()
  assert.doesNotMatch(await shell("unconfirmed").innerText(), /pending-handle|已完成/)
  await row("unconfirmed").click()
  await row("list-unconfirmed").click()
  await card("list-unconfirmed").getByText("命令状态待确认", { exact: true }).waitFor()
  assert.doesNotMatch(await shell("list-unconfirmed").innerText(), /list-pending-handle|recovery_action|LIST_OBSERVATION_PENDING/)
  await row("list-unconfirmed").click()
  await row("legacy").click()
  await card("legacy").getByText("LEGACY_COMMAND_OUTPUT", { exact: true }).waitFor()
  await row("legacy").click()
  await row("unknown").click()
  await page.getByText("UNKNOWN_RAW_OUTPUT", { exact: true }).waitFor()
  await row("unknown").click()
  await row("command").click()
  await row("read").click()
  await row("web-search").click()
  for (const language of ["English", "中文"]) {
    await page.getByRole("button", { name: language, exact: true }).click()
    await page.waitForFunction(lang => document.documentElement.lang.startsWith(lang), language === "English" ? "en" : "zh")
    assert.match(await title("command").innerText(), language === "English" ? /Run command\s+构建前端/ : /执行命令\s+构建前端/)
    for (const width of [320, 390, 768, 1280]) {
      await page.setViewportSize({ width, height: 1000 })
      const bounds = await page.locator("[data-tool-call-id]").evaluateAll(nodes => nodes.map(node => ({ width: node.clientWidth, scroll: node.scrollWidth })))
      assert.ok(bounds.every(value => value.scroll <= value.width + 1), `tool row overflow at ${language}/${width}`)
      const actions = await page.locator('[data-tool-call-id="command"] [data-tool-action], [data-tool-call-id="read"] [data-tool-action]')
        .evaluateAll(nodes => nodes.map(node => ({ width: node.clientWidth, scroll: node.scrollWidth })))
      assert.ok(actions.every(value => value.scroll <= value.width + 1), `action label clipped at ${language}/${width}`)
      assert.ok(await card("command").evaluate(node => node.scrollWidth <= node.clientWidth + 1), `command card overflow at ${language}/${width}`)
      assert.ok(await shell("read").locator("[data-tool-detail]").evaluate(node => node.scrollWidth <= node.clientWidth + 1), `file details overflow at ${language}/${width}`)
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
    }
  }
  await page.getByRole("button", { name: "theme", exact: true }).click()
  await page.waitForFunction(() => {
    const node = document.querySelector('[data-tool-call-id="command"]')
    const context = document.createElement("canvas").getContext("2d")
    context.fillStyle = getComputedStyle(document.body).backgroundColor
    context.fillRect(0, 0, 1, 1)
    const background = [...context.getImageData(0, 0, 1, 1).data].slice(0, 3)
    context.fillStyle = getComputedStyle(node).color
    context.fillRect(0, 0, 1, 1)
    const foreground = [...context.getImageData(0, 0, 1, 1).data].slice(0, 3)
    const luminance = rgb => rgb.map(value => value / 255).map(value => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4).reduce((sum, value, index) => sum + value * [0.2126, 0.7152, 0.0722][index], 0)
    const a = luminance(background), b = luminance(foreground)
    return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05) >= 4.5
  })
  if (process.env.TOOL_ACTION_SCREENSHOT) {
    await page.setViewportSize({ width: 390, height: 1000 })
    await page.screenshot({ path: process.env.TOOL_ACTION_SCREENSHOT, fullPage: true })
  }
  assert.deepEqual(errors, [])
  await verifyToolReceipt(browser, server.httpServer.address().port)
  console.log("tool action browser checks passed")
} finally { await browser?.close(); await server.close() }
