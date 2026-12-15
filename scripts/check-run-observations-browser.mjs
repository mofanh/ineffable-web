import assert from "node:assert/strict"
import { existsSync } from "node:fs"
import { chromium } from "playwright-core"
import { createServer } from "vite"
const executablePath = [process.env.CHROME_PATH, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/chromium"].find(p => p && existsSync(p))
assert.ok(executablePath, "Chrome is required")
const server = await createServer({ root: process.cwd(), logLevel: "error", server: { host: "127.0.0.1", port: 0 } })
let browser
const record = {
  seq: 1, execution_epoch: 1, request_id: "run-a:main:model:1", stage: "prepared", attempt: 0, created_at: "2026-09-11T00:00:00Z",
  data: { turn: 1, total_items: 2, truncated: false, diff: { available: true, added: 1, removed: 0, changed: 1, unchanged: 0 }, items: [
    {id: "policy:1", kind: "SystemPolicy", scope: "stable_prefix", bytes: 120, content_hash: "sha256:" + "a".repeat(64)},
    {id: "history:0", kind: "User", scope: "request_history", bytes: 230, content_hash: "sha256:" + "b".repeat(64)},
  ] },
}
try {
  await server.listen()
  browser = await chromium.launch({ executablePath, headless: true })
  for (const language of ["zh-CN", "en-US"]) for (const width of [320, 390, 1200]) {
    const page = await browser.newPage({ viewport: { width, height: 740 } })
    const errors = []
    page.on("pageerror", error => errors.push(error.message))
    let failure = 0
    let coverage = "partial"
    let hold = false
    let release
    let holdBody = false
    let releaseBody
    const requests = []
    await page.route("**/gateway/v1/conversations/run-observations/access?**", route=>route.fulfill({json:{conversation_id:new URL(route.request().url()).searchParams.get("conversation_id"),allowed:true}}))
    await page.route("**/gateway/v1/conversations/run-observations?**", async route => {
      const url = new URL(route.request().url())
      requests.push(url)
      if (hold && url.searchParams.get("run_id") === "run-a") await new Promise(resolve => { release = resolve })
      const run = url.searchParams.get("run_id")
      const section=url.searchParams.get("section")
      if (section) {
        if (holdBody) await new Promise(resolve => { releaseBody = resolve })
        const offset=Number(url.searchParams.get("item_offset") ?? 0)
        const bodies={input:"current instruction",output:"model answer",tools:"command finished",compaction:"summary text",wire:"wire messages"}
        const item={id:`item:${offset}`,kind:section==="tools"?"ToolResult":"User",source:section==="tools"?"tool_call:call-1":"workspace/rules",body:bodies[section],content_hash:"current",bytes:30,truncated:false,redacted:false,comparable:offset===0}
        await route.fulfill({status:failure || 200,json:failure?{error:"observation_forbidden"}:{request_id:url.searchParams.get("request_id"),execution_epoch:1,section,attempt:0,coverage:"partial",items:[item],total_items:3,truncated:false,partial:false,first_content_ms:125,duration_ms:300,
          next_item_offset:section==="input" && offset===0?2:null,previous:section==="input"?{request_id:"previous:request",truncated:false,items:[{...item,body:"before instruction",content_hash:"previous"}]}:null}})
        return
      }
      const cursor = url.searchParams.get("cursor")
      const turn = cursor ? 4 : 2
      const current = { ...structuredClone(record), seq: turn, request_id: `${run}:main:model:${turn}` }
      current.data.turn = turn
      const previous = { ...record, seq: turn - 1, request_id: `${run}:main:model:${turn - 1}`, data: { turn: turn - 1, total_tools: 3, tool_exposure: [
        { name: "tools", source: "core", bytes: 10, content_hash: "v1" },
        { name: "web", source: "task_prefetched", bytes: 20, content_hash: "v1" },
        { name: "skills", source: "task_prefetched", bytes: 12, content_hash: "v1" },
      ] } }
      current.data.total_tools = 3
      current.data.tool_exposure = [
        { name: "tools", source: "core", bytes: 10, content_hash: "v1" },
        { name: "web", source: "task_prefetched", bytes: 20, content_hash: "v2" },
        { name: "workspace__" + "d".repeat(64), source: "previously_activated", bytes: 138, content_hash: "v3" },
      ]
      const records = [current, previous]
      if (cursor) {
        previous.data.total_tools = 4
        const prepared = (seq, scope, turn, epoch = 1) => ({
          ...record, seq, execution_epoch: epoch, request_id: `${run}:${scope}:model:${turn}`,
          data: { turn, total_tools: 3, tool_exposure: previous.data.tool_exposure },
        })
        records.push(
          prepared(5, "main", 6), // turn 5 is missing
          prepared(6, "main:model:child", 7), // same first prefix but different subject
          prepared(7, "main", 7), // child in between must not hide the valid preceding turn
          prepared(8, "main", 8, 2), // new execution epoch
        )
      }
      await route.fulfill({ status: failure || 200, json: failure ? {error: "observation_forbidden"} : {
        run_id: run, conversation_id: run === "run-b" ? "conversation-b" : "conversation-a", execution_epoch: 1, status: "completed", coverage, definition_fingerprint: "sha256:" + "c".repeat(64),
        workspace_rule_status: run === "run-b" ? "workspace_mismatch" : "selected",
        workspace_rule: run === "run-b" ? null : { workspace_id:"rule-workspace", object_id:"rule-object", version_id:"frozen-v1" },
        model_attempt_count: 2, tool_count: 3, wall_time_ms: 1200, watermark: 8, records: coverage === "partial" ? records : [], next_cursor: coverage === "partial" && !cursor ? "page-two" : null,
      } })
    })
    const zh = language === "zh-CN"
    const refresh = () => page.getByRole("button", { name: zh ? "刷新记录" : "Refresh records", exact: true })
    await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/scripts/run-observation-fixture.html?language=${language}`)
    await page.locator("[data-observation-seq='2']").waitFor()
    await page.locator('[data-run-rule-status="selected"]').waitFor()
    await page.getByText(zh ? "输入绑定版本：frozen-v1" : "Input-bound version: frozen-v1", {exact:true}).waitFor()
    await page.getByRole("button", { name: zh ? "打开编辑" : "Open editor", exact: true }).click()
    assert.deepEqual(await page.evaluate(() => window.openedResource), { kind: "document", workspace: "rule-workspace", object: "rule-object" })
    assert.equal(requests.length, 1, "StrictMode must share the initial in-flight read")
    await page.locator("[data-observation-seq='2'] > summary").click()
    await page.getByText(zh ? "与前次请求比较" : "Compared with previous request", { exact: true }).waitFor()
    const tools = page.locator("[data-observation-seq='2'] [data-tool-exposure]")
    await tools.locator("summary").click()
    await tools.getByText(zh ? "任务匹配" : "Task match", { exact: true }).waitFor()
    assert.match(await tools.locator("summary").innerText(), /168/)
    assert.match(await tools.locator("li").filter({ hasText: "web" }).innerText(), /定义变化|Definition changed/)
    assert.match(await tools.locator("li").filter({ hasText: "workspace" }).innerText(), /新增|Added/)
    assert.match(await tools.locator("li").filter({ hasText: "skills" }).innerText(), /移除|Removed/)
    const bounds = await page.getByRole("dialog").evaluate(el => ({
      right: el.getBoundingClientRect().right, left: el.getBoundingClientRect().left,
      overflow: [...el.querySelectorAll("*")].filter(node => node.clientWidth > 0 && node.scrollWidth > node.clientWidth + 1 && getComputedStyle(node).overflowX === "visible").map(node => node.tagName),
    }))
    assert.ok(bounds.left >= 0 && bounds.right <= width + 1, JSON.stringify(bounds))
    assert.deepEqual(bounds.overflow, [], "expanded metadata must wrap inside the panel")
    assert.equal(requests.filter(url=>url.searchParams.has("section")).length,0,"metadata expansion must not fetch bodies")
    await page.getByRole("button",{name:zh?"查看内容":"View content",exact:true}).click()
    await page.getByText("current instruction",{exact:true}).waitFor()
    await page.getByText(zh?"对照前次内容":"Compare previous content",{exact:true}).click()
    await page.getByText("before instruction",{exact:true}).waitFor()
    await page.locator("[data-observation-detail]").getByRole("button",{name:zh?"下一页":"Next page",exact:true}).click()
    await page.locator('[data-detail-item="item:2"]').waitFor()
    await page.getByText(zh?"对照前次内容":"Compare previous content",{exact:true}).click()
    await page.getByText(zh?"缺少同源身份或前次记录不完整，无法可靠比较。":"A stable source identity or complete preceding record is missing; reliable comparison is unavailable.",{exact:true}).waitFor()
    assert.equal(await page.getByText("before instruction",{exact:true}).count(),0,"anonymous history must not show a positional predecessor")
    await page.getByRole("button",{name:zh?"模型输出":"Model output",exact:true}).click()
    await page.getByText("model answer",{exact:true}).waitFor()
    await page.getByText("125 ms",{exact:true}).waitFor()
    await page.getByRole("button",{name:zh?"工具结果":"Tool results",exact:true}).click()
    await page.getByText("command finished",{exact:true}).waitFor()
    await page.getByText("tool_call:call-1",{exact:true}).waitFor()
    await page.getByRole("button",{name:zh?"压缩来源":"Compaction sources",exact:true}).click()
    await page.getByText("summary text",{exact:true}).waitFor()
    const detailOverflow=await page.getByRole("dialog").evaluate(el=>[...el.querySelectorAll("*")].filter(node=>node.clientWidth>0 && node.scrollWidth>node.clientWidth+1 && getComputedStyle(node).overflowX==="visible").map(node=>node.tagName))
    assert.deepEqual(detailOverflow,[],"expanded content must stay inside mobile sheet")
    if (language==="zh-CN") await page.screenshot({path:`/tmp/trajectory-content-${width}.png`})
    await page.getByRole("button",{name:zh?"收起内容":"Hide content",exact:true}).click()
    if (language === "zh-CN") await page.screenshot({ path: `/tmp/trajectory-integrated-${width}.png` })
    await page.getByRole("button", { name: zh ? "下一页" : "Next page", exact: true }).click()
    for (const [seq, reason] of [[4, "truncated list"], [5, "missing turn"], [6, "different subject"], [8, "different epoch"]]) {
      const entry = page.locator(`[data-observation-seq='${seq}']`)
      await entry.locator(":scope > summary").click()
      const exposure = entry.locator("[data-tool-exposure]")
      await exposure.locator("summary").click()
      await exposure.getByText(zh ? "本页缺少可比较的完整清单。" : "No complete pair of tool lists to compare on this page.", { exact: true }).waitFor()
      assert.equal(await exposure.locator("li").count(), 3, reason + " cannot imply removals")
      await entry.locator(":scope > summary").click()
    }
    const interleaved = page.locator("[data-observation-seq='7']")
    await interleaved.locator(":scope > summary").click()
    await interleaved.locator("[data-tool-exposure] summary").click()
    await interleaved.getByText(zh ? "与本页同一智能体在本次执行中上一轮的工具清单比较。" : "Compared with the same agent’s previous turn on this page in the same execution epoch.", { exact: true }).waitFor()
    assert.equal(await page.locator("[data-observation-seq='2']").count(), 0)
    await refresh().click()
    await page.locator("[data-observation-seq='2']").waitFor()
    // A detail-only denial clears the whole panel, including already loaded bodies.
    await page.locator("[data-observation-seq='2'] > summary").click()
    failure = 403
    await page.getByRole("button", {name:zh?"查看内容":"View content",exact:true}).click()
    await page.getByRole("alert").waitFor()
    assert.equal(await page.locator("[data-observation-seq]").count(),0)
    failure = 0
    await page.getByRole("button", {name:zh?"重试":"Retry",exact:true}).click()
    await page.locator("[data-observation-seq='2']").waitFor()
    // A delayed content page may finish after its section was unmounted.
    await page.locator("[data-observation-seq='2'] > summary").click()
    holdBody = true
    await page.getByRole("button", {name:zh?"查看内容":"View content",exact:true}).click()
    await page.waitForTimeout(100)
    assert.ok(releaseBody)
    holdBody = false
    await page.getByRole("button", {name:zh?"模型输出":"Model output",exact:true}).click()
    await page.getByText("model answer",{exact:true}).waitFor()
    releaseBody()
    await page.waitForTimeout(100)
    assert.equal(await page.getByText("current instruction",{exact:true}).count(),0,"late input body must not replace output section")
    // Revalidate authorization even after the run has completed.
    await page.clock.install()
    failure = 403
    await page.clock.runFor(10_100)
    await page.getByRole("alert").waitFor()
    assert.equal(await page.locator("[data-observation-seq]").count(), 0, "revocation must clear previous records")
    failure = 0
    await page.getByRole("button", { name: zh ? "重试" : "Retry", exact: true }).click()
    await page.locator("[data-observation-seq='2']").waitFor()
    await page.clock.resume()
    coverage = "expired"
    await refresh().click()
    await page.getByText(zh ? "记录已过期" : "Records have expired", { exact: true }).waitFor()
    coverage = "not_recorded"
    await refresh().click()
    await page.getByText(zh ? "这次运行没有可用记录" : "No records are available for this run", { exact: true }).waitFor()
    coverage = "partial"
    hold = true
    await refresh().click()
    await page.waitForTimeout(50)
    await page.evaluate(() => window.observationFixture.select("run-b"))
    await page.locator('[data-run-observation-panel][data-run-id="run-b"] [data-observation-seq="2"]').waitFor()
    assert.ok(release)
    hold = false
    release()
    await page.waitForTimeout(100)
    assert.equal(await page.getByText("run-a", { exact: true }).count(), 0, "late old-conversation response must not replace selected run")
    await page.getByRole("button", { name: zh ? "关闭" : "Close", exact: true }).click()
    await page.getByRole("dialog").waitFor({ state: "hidden" })
    assert.deepEqual(errors, [])
    await page.close()
  }
  console.log("run observation browser checks passed")
} finally {
  await browser?.close()
  await server.close()
}
