import assert from "node:assert/strict"
import { existsSync } from "node:fs"
import { chromium } from "playwright-core"
import { createServer } from "vite"
const executablePath=[process.env.CHROME_PATH,"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome","/usr/bin/google-chrome","/usr/bin/chromium"].find(p=>p&&existsSync(p))
assert.ok(executablePath)
const server=await createServer({root:process.cwd(),logLevel:"error",server:{host:"127.0.0.1",port:0,hmr:false,watch:null}})
let browser
try {
  await server.listen();browser=await chromium.launch({executablePath,headless:true})
  const page=await browser.newPage({viewport:{width:390,height:900},reducedMotion:"reduce",locale:"zh-CN"})
  const errors=[];page.on("pageerror",e=>errors.push(e.message))
  await page.addInitScript(()=>{window.clipboardWrites=[];Object.defineProperty(navigator,"clipboard",{configurable:true,value:{writeText:async t=>window.clipboardWrites.push(t)}})})
  const url=`http://127.0.0.1:${server.httpServer.address().port}/scripts/chat-process-fixture.html`
  const button=name=>page.getByRole("button",{name,exact:true})
  const toggles=page.locator("[data-chat-process-toggle]")
  const pane=page.locator("[data-chat-process-mode]")
  const scroller=page.locator("[data-chat-scroll-region]")
  const expanded=async expected=>page.waitForFunction(expected=>[...document.querySelectorAll('[data-chat-process-toggle]')].every(n=>n.getAttribute('aria-expanded')===String(expected)),expected)
  await page.goto(url);await toggles.waitFor()
  assert.equal(await toggles.count(),1);await expanded(false)
  assert.equal(await pane.getAttribute("data-chat-process-mode"),"completed")
  assert.equal(await pane.locator('[data-chat-row-window]').count(),1,"the visual tree keeps one pane window")
  assert.equal(await page.getByText("FINAL ANSWER",{exact:true}).locator('xpath=ancestor::*[@data-chat-tree-role][1]').getAttribute("data-chat-tree-role"),"content")
  for(const body of ["PROCESS ONLY","STAGE ANSWER","UNKNOWN OLD ANSWER","THINK ONE"]) assert.equal(await page.getByText(body,{exact:false}).count(),0)
  assert.equal(await page.getByText("FINAL ANSWER",{exact:true}).isVisible(),true)
  assert.equal(await page.locator("table").isVisible(),true,"the full final response stays visible")
  const artifact = page.getByRole("button", { name: /^result\.md/i })
  await artifact.click()
  assert.deepEqual(await page.evaluate(() => JSON.parse(document.body.dataset.openedResource)), {
    kind: "document", workspace: "10000000-0000-4000-8000-000000000001",
    object: "20000000-0000-4000-8000-000000000002", version: "30000000-0000-4000-8000-000000000003",
  })
  assert.equal(page.url(), url)
  await page.getByText("FINAL ANSWER",{exact:true}).evaluate(n=>{const r=document.createRange();r.selectNodeContents(n);const s=window.getSelection();s.removeAllRanges();s.addRange(r)})
  await page.waitForFunction(()=>window.getSelection().toString().includes("FINAL ANSWER"))
  assert.equal(await pane.getAttribute("data-chat-process-mode"),"completed","new selections cannot reopen a completed layout")
  await page.evaluate(()=>window.getSelection().removeAllRanges())
  await button("复制").click();await page.waitForFunction(()=>window.clipboardWrites.length===1)
  const copied=(await page.evaluate(()=>window.clipboardWrites))[0]
  assert.ok(copied.includes("FINAL ANSWER")&&copied.includes("| Check | Passed |"));assert.ok(!copied.includes("STAGE ANSWER"))
  if(process.env.CHAT_PROCESS_SCREENSHOT) await page.screenshot({path:process.env.CHAT_PROCESS_SCREENSHOT})
  await toggles.click();await expanded(true)
  assert.ok(await pane.locator('[data-chat-tree-role="branch"]').count()>0)
  // Short tool rows fill more of this viewport than the old fixture. Enforce
  // the existing small-list ceiling rather than an arbitrary twenty rows.
  await page.waitForFunction(()=>document.querySelectorAll("[data-tool-call-id]").length<=40)
  await button("remount-row").click();await expanded(true)
  await toggles.click();await expanded(false)
  assert.equal(await toggles.evaluate(n=>document.activeElement===n),true)

  await button("work-1").click();await expanded(true)
  assert.equal(await page.locator('[data-chat-reasoning-preview]').first().isVisible(),true)
  assert.equal(await page.locator('[data-tool-call-id$=":tool:read-0"]').isVisible(),true,"active tool stays outside disclosure")
  assert.equal(await page.locator('[data-tool-call-id$=":tool:read-0"]').locator('xpath=ancestor::*[@data-chat-tree-role][1]').getAttribute("data-chat-tree-role"),"branch")
  await button("body-1").click();await expanded(false)
  assert.equal(await page.getByText("PROCESS ONLY",{exact:false}).isVisible(),true)
  assert.equal(await page.getByText("PROCESS ONLY",{exact:false}).locator('xpath=ancestor::*[@data-chat-tree-role][1]').getAttribute("data-chat-tree-role"),"content")
  assert.equal(await page.getByText("THINK ONE",{exact:false}).count(),0)
  await toggles.click();await expanded(true)
  await button("body-1-more").click();await expanded(true)
  await toggles.click();await expanded(false)
  await button("work-2").click()
  assert.deepEqual(await toggles.evaluateAll(ns=>ns.map(n=>n.getAttribute("aria-expanded"))),["false","true"])
  assert.equal(await page.getByText("THINK TWO",{exact:true}).isVisible(),true)
  await button("body-2").click();await expanded(false)
  assert.equal(await page.getByText("STAGE ANSWER",{exact:true}).isVisible(),true)
  assert.equal(await page.getByText("PROCESS ONLY",{exact:false}).isVisible(),true)
  await button("final-stream").click();await expanded(false)
  assert.equal(await page.getByText("STAGE ANSWER",{exact:true}).isVisible(),true,"final hint alone does not hide previous prose")
  await button("canonical").click();await button("completed").click()
  assert.equal(await pane.getAttribute("data-chat-process-mode"),"stages","terminal status cannot replace missing coverage")
  assert.equal(await page.getByText("STAGE ANSWER",{exact:true}).isVisible(),true)
  await button("canonical").click();await expanded(false)
  assert.equal(await toggles.count(),1)
  assert.equal(await page.getByText("STAGE ANSWER",{exact:true}).count(),0)

  for(const status of ["failed","cancelled","awaiting_human","suspended"]) {
    await scroller.evaluate(n=>n.scrollTop=0)
    await button(status).click();await expanded(true)
    assert.ok(await toggles.count()>0)
    assert.equal(await toggles.first().isDisabled(),true)
    await scroller.evaluate(n=>n.scrollTop=n.scrollHeight)
    await page.getByText("STAGE ANSWER",{exact:true}).waitFor({state:"attached"})
    if(status==="awaiting_human") assert.equal(await page.getByText("Continue this task?",{exact:true}).isVisible(),true)
  }
  await page.reload();await button("streaming").click();await toggles.first().click()
  assert.equal(await toggles.first().getAttribute("aria-expanded"),"true")
  await button("remount-row").click();assert.equal(await toggles.first().getAttribute("aria-expanded"),"true")
  await scroller.evaluate(n=>n.scrollTop=0);await button("finish-long").click();await expanded(false)
  await toggles.click();await button("remount-row").click();await expanded(true)

  for(const selectionMode of ["process","whole-chat"]) {
    await page.reload();await button("streaming").click()
    await scroller.evaluate(n=>n.scrollTop=0)
    if(selectionMode==="process") await page.getByText("PROCESS ONLY",{exact:false}).evaluate(n=>{const range=document.createRange();range.selectNodeContents(n);const s=window.getSelection();s.removeAllRanges();s.addRange(range)})
    else {await page.getByText("PROCESS ONLY",{exact:false}).click();await page.keyboard.press("ControlOrMeta+A")}
    await button("completed").evaluate(n=>n.click())
    assert.equal(await pane.getAttribute("data-chat-process-mode"),"stages")
    assert.ok(await page.evaluate(()=>window.getSelection().toString().includes("PROCESS ONLY")))
    await page.evaluate(()=>window.getSelection().removeAllRanges());await expanded(false)
  }
  await page.reload();await button("streaming").click();await toggles.first().click()
  const control=page.locator('button[data-tool-call-id]').first();await control.focus()
  await button("completed").evaluate(n=>n.click())
  assert.equal(await pane.getAttribute("data-chat-process-mode"),"stages")
  assert.equal(await control.evaluate(n=>document.activeElement===n),true,"focused tool is not remounted by consolidation")
  await button("language").focus();await expanded(false)
  await page.reload();await button("streaming").click()
  await toggles.first().focus()
  await button("completed").evaluate(n=>n.click())
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
  assert.equal(await pane.getAttribute("data-chat-process-mode"),"stages","consolidation preserves a focused stage disclosure")
  assert.equal(await toggles.first().evaluate(n=>document.activeElement===n),true)
  await button("language").focus()
  await page.waitForFunction(()=>document.querySelector('[data-chat-process-mode]')?.getAttribute('data-chat-process-mode')==='completed')
  await expanded(false)
  await button("plugin-thinking").click();await expanded(true)
  await button("declared-plugin").click();await expanded(true)
  assert.equal(await page.getByText("DECLARED PLUGIN",{exact:true}).isVisible(),true)
  assert.equal(await page.getByText("DECLARED PLUGIN",{exact:true}).locator('xpath=ancestor::*[@data-chat-tree-role][1]').getAttribute("data-chat-tree-role"),"content")
  assert.equal(await page.locator('[data-chat-reasoning-preview]').isVisible(),true)
  await button("plugin-body").click();await expanded(false)
  assert.equal(await page.locator('[data-chat-reasoning-preview]').count(),0)
  assert.equal(await page.getByText("Actual prose",{exact:true}).isVisible(),true)
  assert.equal(await page.getByText("DECLARED PLUGIN",{exact:true}).isVisible(),true)
  await button("final-stream").click();await button("completed").click();await expanded(false)
  await toggles.click();await expanded(true)
  for(const width of [320,390,768,1280]) {
    await page.setViewportSize({width,height:900});await button("language").click();await button("theme").click()
    const bounds=await toggles.evaluate(n=>({width:n.clientWidth,scroll:n.scrollWidth,body:document.documentElement.scrollWidth,viewport:innerWidth}))
    assert.ok(bounds.scroll<=bounds.width+1&&bounds.body<=bounds.viewport+1,`overflow at ${width}`)
    const tree=await pane.locator('[data-chat-tree-role="branch"]').first().evaluate(n=>({padding:parseFloat(getComputedStyle(n).paddingInlineStart),width:n.clientWidth,scroll:n.scrollWidth,rail:getComputedStyle(n,'::before').borderInlineStartWidth}))
    assert.equal(tree.padding,22)
    assert.equal(tree.rail,"1px")
    assert.ok(tree.scroll<=tree.width+1,`expanded tree overflow at ${width}`)
  }
  await page.reload()
  await button("tree-demo").click()
  const failedTool=page.locator('[data-tool-call-id$=":tool:listener"]')
  await failedTool.waitFor()
  await button("completed").click();await expanded(false)
  assert.equal(await failedTool.count(),0,"a settled failure folds with the completed process")
  await toggles.click();await expanded(true)
  await failedTool.waitFor()
  assert.equal(await failedTool.getAttribute("data-tool-status"),"failed")
  assert.equal(await failedTool.locator('xpath=ancestor::*[@data-chat-tree-role][1]').getAttribute("data-chat-tree-role"),"branch")
  await failedTool.click()
  await page.getByText(/No listener on port 7890/).first().waitFor()
  await failedTool.click()
  assert.equal(await pane.locator('[data-target-kind="read"]').count(),2,"consecutive native tool calls retain separate leaves")
  assert.equal(await pane.locator('[data-chat-row-window]').count(),1)
  const prose=page.getByText("我先查看当前配置和端口情况。",{exact:true})
    .locator('xpath=ancestor::*[@data-chat-tree-role][1]')
  assert.equal(await prose.getAttribute("data-chat-tree-role"),"prose")
  assert.equal(await prose.evaluate(n=>getComputedStyle(n,'::after').content),"none","process prose has no horizontal branch")
  const leaf=failedTool.locator('xpath=ancestor::*[@data-chat-tree-role][1]')
  const curve=await leaf.evaluate(n=>{
    const stem=getComputedStyle(n,'::before'),elbow=getComputedStyle(n,'::after')
    return {radius:parseFloat(elbow.borderEndStartRadius),stemEnd:n.clientHeight-parseFloat(stem.bottom),elbowStart:parseFloat(elbow.top)}
  })
  assert.ok(curve.radius>0,"branches turn through a curve")
  assert.ok(Math.abs(curve.stemEnd-curve.elbowStart)<0.5,"last stem ends where its curve begins, without a square tail")
  const gaps=await pane.evaluate(pane=>{
    const rows=[...pane.querySelectorAll('[data-chat-tree-role]')]
    return rows.flatMap((row,index)=>{
      if(row.dataset.treeAfter!=='true') return []
      const next=rows[index+1]
      const stem=getComputedStyle(row,row.dataset.chatTreeRole==='process'?'::after':'::before')
      const following=getComputedStyle(next,'::before')
      return [row.getBoundingClientRect().bottom-parseFloat(stem.bottom)-(next.getBoundingClientRect().top+parseFloat(following.top))]
    })
  })
  assert.ok(gaps.length>0&&gaps.every(gap=>Math.abs(gap)<0.5),"neighboring rails meet without gaps or doubled translucent spans")
  const density = await pane.evaluate(root => {
    const rows = [...root.querySelectorAll('[data-chat-tree-role]')]
    return rows.slice(1).map((row, index) => {
      const previous = rows[index]
      const roles = [previous.dataset.chatTreeRole, row.dataset.chatTreeRole]
      const expected = roles.includes('process') ? 16 : roles.includes('content') ? 12 : 4
      return { expected, actual: row.firstElementChild.getBoundingClientRect().top - previous.getBoundingClientRect().bottom }
    })
  })
  assert.deepEqual([...new Set(density.map(gap => gap.expected))].sort((a,b)=>a-b), [4,12,16])
  assert.ok(density.every(gap => Math.abs(gap.actual - gap.expected) < 0.5), JSON.stringify(density))
  await page.evaluate(()=>document.documentElement.dir='rtl')
  assert.ok(await leaf.evaluate(n=>parseFloat(getComputedStyle(n,'::after').borderBottomRightRadius)>0),"curves follow logical direction")
  await page.evaluate(()=>document.documentElement.dir='ltr')
  await toggles.click();await expanded(false)
  assert.equal(await failedTool.count(),0,"collapsing again hides the tool along with its siblings")
  assert.equal(await page.getByRole("heading",{name:"检查结果",exact:true}).isVisible(),true)
  assert.deepEqual(errors,[])
  console.log("segmented process browser lifecycle, final handoff, focus/selection, preferences, virtualization and viewport checks passed")
} finally {await browser?.close();await server.close()}
