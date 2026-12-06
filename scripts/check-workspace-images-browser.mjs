import assert from "node:assert/strict"
import { existsSync } from "node:fs"
import { chromium } from "playwright-core"
import { createServer } from "vite"
const executablePath = [process.env.CHROME_PATH, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/chromium"].find(p => p && existsSync(p))
const server = await createServer({ root: process.cwd(), logLevel: "error", server: { host: "127.0.0.1", port: 0 } })
const workspace = "00000000-0000-0000-0000-000000000001"
const objectId = "00000000-0000-0000-0000-000000000002"
const versionId = "00000000-0000-0000-0000-000000000003"
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l9sAAAAASUVORK5CYII=", "base64")
const image = { workspace_id: workspace, object_id: objectId, version_id: versionId, mime_type: "image/png", width: 1, height: 1, size_bytes: png.length }
let browser
try {
  await server.listen(); browser = await chromium.launch({ executablePath, headless: true })
  for (const lang of ["en", "zh"]) {
    const page = await browser.newPage({ viewport: { width: 1280, height: 850 } })
    const errors = [], textReads = [], uploads = []
    let hold = false, release, deniedRead
    page.on("pageerror", e => errors.push(e.message))
    await page.addInitScript(() => {
      localStorage.setItem("ineffable.auth.access_token", "fixture-token")
      localStorage.setItem("ineffable.auth.session_id", "fixture-session")
      localStorage.setItem("ineffable.auth.access_expires_at", String(Date.now() / 1000 + 3600))
      localStorage.setItem("ineffable.chat.new_conversation_draft", "true")
    })
    const object = (id) => ({ id, workspace_id: workspace, kind: "file", name: id === objectId ? "sample.png" : "note.txt", path: id === objectId ? "会话附件/2026-09/sample.png" : "note.txt", mime_type: id === objectId ? "image/png" : "text/plain", current_version_id: id === objectId ? versionId : "text-version", updated_at: "2026-09-17T00:00:00Z" })
    await page.route("**/gateway/v1/**", async route => {
      const path = new URL(route.request().url()).pathname
      if (path.includes("/workspace-object-versions/")) assert.equal(route.request().headers()["x-tenant-id"], workspace, "all image reads carry the selected resource's workspace")
      if (deniedRead && path.endsWith(deniedRead)) return route.fulfill({ status: 404, json: { error: "private image detail" } })
      let body = { items: [], profiles: [], environments: [], conversations: [], events: [], next_seq: 0 }
      if (path.endsWith("auth/me")) body = { user: { id: "actor", role: "user", status: "active" }, workspaces: [{ id: workspace, workspace_type: "personal", name: "Workspace" }], current_workspace_id: workspace }
      else if (path.endsWith("/access")) body = { workspace: { id: workspace, workspace_type: "personal", name: "Workspace", status: "active" }, membership: { role: "owner" }, can_write: true }
      else if (path.includes("/workspace-objects/")) {
        const id = path.split("workspace-objects/")[1].split("/")[0]
        body = { object: object(id), version: { id: object(id).current_version_id, object_id: id, version_no: 1, size_bytes: 16, mime_type: object(id).mime_type } }
      } else if (path.endsWith("/content")) {
        textReads.push(path)
        assert.ok(path.includes("/text-version/"), "image must never request text content")
        body = { object: object("text"), version: { id: "text-version", object_id: "text", version_no: 1, size_bytes: 12, mime_type: "text/plain" }, content: "TEXT_CONTENT" }
      } else if (path.endsWith("/image")) {
        if (hold) await new Promise(resolve => { release = resolve })
        body = { image }
      } else if (path.endsWith("/image-preview") || path.endsWith("/raw")) return route.fulfill({ contentType: "image/png", body: png })
      else if (path.endsWith("/images")) uploads.push(path)
      await route.fulfill({ json: body })
    })
    await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/scripts/workspace-image-fixture.html?lang=${lang}`)
    const preview = lang === "en" ? "Image preview" : "图片预览"
    const reference = lang === "en" ? "Use as reference" : "作为参考图"
    await page.locator("main").getByRole("img", { name: preview }).waitFor()
    assert.deepEqual(textReads, [])
    assert.equal(await page.locator("main").getByRole("button", { name: lang === "en" ? "Edit file" : "编辑文件", exact: true }).count(), 0)
    await page.locator("main").getByRole("img", { name: preview }).click()
    const download = page.getByRole("link", { name: lang === "en" ? "Download image" : "下载图片" })
    await download.waitFor()
    assert.ok((await download.getAttribute("href")).startsWith("blob:"))
    await page.keyboard.press("Escape")
    await page.locator("main").getByRole("button", { name: reference, exact: true }).click()
    await page.getByRole("button", { name: lang === "en" ? "Remove attachment" : "移除附件", exact: true }).waitFor()
    assert.deepEqual(uploads, [], "using a reference must not copy/upload bytes")
    await page.getByRole("button", { name: "Open text", exact: true }).click()
    await page.getByText("TEXT_CONTENT", { exact: true }).waitFor()
    assert.equal(await page.locator("main").getByRole("img").count(), 0)
    hold = true
    const imageRead = page.waitForRequest(request => new URL(request.url()).pathname.endsWith("/image"))
    await page.getByRole("button", { name: "Open image", exact: true }).click()
    const pendingImage = await imageRead
    while (!release) await page.waitForTimeout(10)
    await page.getByRole("button", { name: "Open text", exact: true }).click()
    await page.getByText("TEXT_CONTENT", { exact: true }).waitFor()
    release()
    const settledImage = await pendingImage.response()
    assert.ok(settledImage?.ok() || pendingImage.failure(), "the original image read must settle or be cancelled")
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    assert.equal(await page.locator("main").getByRole("img").count(), 0, "late image cannot overwrite new selection")
    hold = false
    for (const endpoint of ["/image", "/image-preview", "/raw"]) {
      deniedRead = endpoint
      await page.getByRole("button", { name: "Open image", exact: true }).click()
      if (endpoint === "/raw") await page.locator("main").getByRole("img", { name: preview }).click()
      await page.locator("main").getByText(lang === "en" ? "The requested resource was not found." : "未找到请求的资源。", { exact: true }).waitFor()
      assert.equal(await page.locator("main").getByRole("img").count(), 0)
      assert.equal(await page.getByRole("dialog").count(), 0)
      assert.equal(await page.getByText("private image detail", { exact: true }).count(), 0)
      await page.getByRole("button", { name: "Open text", exact: true }).click()
      await page.getByText("TEXT_CONTENT", { exact: true }).waitFor()
    }
    assert.deepEqual(errors, [])
    await page.close(); console.log(`workspace image preview, reference and navigation passed (${lang})`)
  }
  for (const kind of ["model.images", "tool.result"]) {
    const page = await browser.newPage()
    let generated = false, reads = 0
    await page.addInitScript(() => {
      localStorage.setItem("ineffable.auth.access_token", "fixture-token")
      localStorage.setItem("ineffable.auth.session_id", "fixture-session")
      localStorage.setItem("ineffable.auth.access_expires_at", String(Date.now() / 1000 + 3600))
    })
    await page.route("**/gateway/v1/**", async route => {
      const path = new URL(route.request().url()).pathname
      let body = { conversations: [], invitations: [], objects: [], next_cursor: null }
      if (path.endsWith("auth/me")) body = { user: { id: "actor", role: "user", status: "active" }, workspaces: [{ id: workspace, workspace_type: "personal", name: "Workspace" }] }
      else if (path.endsWith("/directory")) {
        reads++
        body = { objects: generated ? [{ id: "folder", workspace_id: workspace, kind: "folder", name: "会话附件", path: "会话附件", parent_id: null }] : [], next_cursor: null }
      }
      await route.fulfill({ json: body })
    })
    await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/scripts/workspace-image-fixture.html?tree=1`)
    while (!reads) await page.waitForTimeout(10)
    generated = true
    const before = reads
    await page.evaluate(async ({ kind, image }) => {
      const { notifyWorkspaceOutputEvent } = await import("/src/features/chat/model/workspace-tool-events.ts")
      notifyWorkspaceOutputEvent({ event: kind, metadata: { images: [image, image] } })
    }, { kind, image })
    await page.getByText("会话附件", { exact: true }).waitFor()
    assert.equal(reads, before + 1, "one directory refresh per workspace in image batch")
    assert.equal(await page.getByText("2026-09", { exact: true }).count(), 0, "new attachment folder starts collapsed")
    await page.close(); console.log(`generated image sidebar refresh passed (${kind})`)
  }
} finally { await browser?.close(); await server.close() }
