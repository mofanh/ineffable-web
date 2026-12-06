import assert from "node:assert/strict"
import { existsSync } from "node:fs"
import { join } from "node:path"
import { chromium } from "playwright-core"
import { preview } from "vite"
import { installShellFixture, openWorkspaceRoot, workspace } from "./shell-performance-fixture.mjs"
import { openVersion } from "./workbench-resource-browser.mjs"

const executablePath = [process.env.CHROME_PATH, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/chromium"]
  .find(path => path && existsSync(path))
assert.ok(executablePath, "Chrome is required")
const server = await preview({ preview: { host: "127.0.0.1", port: 0 } })
const browser = await chromium.launch({ executablePath, headless: true })
try {
  const page = await browser.newPage({ viewport: { width: 1600, height: 920 }, colorScheme: "light" })
  const fixture = await installShellFixture(page, false)
  const versionId = index => "30000000-0000-4000-8000-" + String(index).padStart(12, "0")
  const makeFile = (index, name, mime, content, size = Buffer.byteLength(content)) => {
    const id = "20000000-0000-4000-8000-" + String(index).padStart(12, "0")
    const object = { id, workspace_id: workspace, name, path: name, mime_type: mime, kind: "file", parent_id: null, current_version_id: versionId(index) }
    const version = { id: versionId(index), object_id: id, version_no: 2, mime_type: mime, size_bytes: size }
    return { object, version, content }
  }
  const ts = makeFile(1, "report.ts", "video/mp2t", "type Report = { title: string; items: number };\n\nexport const report: Report = {\n  title: 'Weekly notes',\n  items: 4,\n};\n")
  const rust = makeFile(2, "worker.rs", "application/octet-stream", "pub fn current() -> i32 { 2 }\n")
  const oldRust = {
    object: rust.object,
    version: { ...rust.version, id: versionId(20), version_no: 1 },
    content: "// The version attached to the conversation.\npub fn delivered() -> i32 {\n    1\n}\n",
  }
  const jsx = makeFile(3, "widget.tsx", "text/plain", "export const Widget = () => <div>Source preview</div>;\n")
  const binary = makeFile(4, "clip.ts", "video/mp2t", "")
  const large = makeFile(5, "bundle.ts", "text/plain", "", 1024 * 1024 + 1)
  const dense = makeFile(6, "dense.rs", "text/plain", "\n".repeat(5_100) + "fn end() {}")
  const json = makeFile(7, "config.json", "application/json", '{ "active": true, "count": 3 }\n')
  const plain = makeFile(8, "notes.txt", "text/plain", "A note\nA second line")
  const upload = makeFile(9, "upload.bin", "application/octet-stream", 'pub const LABEL: &str = "Renamed";\n')
  const files = [ts, rust, jsx, binary, large, dense, json, plain, upload]
  const archive = [...files, oldRust]
  const reads = []
  await page.route(`**/gateway/v1/workspaces/${workspace}/directory?*`, route => route.fulfill({
    json: { objects: files.map(file => file.object), next_cursor: null },
  }))
  await page.route(url => url.pathname === "/workbench/v1/workspace/stat" ||
    /^\/gateway\/v1\/workspace-objects\/[^/]+$/.test(url.pathname), route => {
    const url = new URL(route.request().url())
    const id = url.searchParams.get("object_id") || url.pathname.split("/").at(-1)
    const version = url.searchParams.get("version_id")
    const item = version
      ? archive.find(file => file.object.id === id && file.version.id === version)
      : files.find(file => file.object.id === id)
    if (route.request().method() === "PATCH") {
      assert.equal(item, upload)
      assert.deepEqual(route.request().postDataJSON(), { name: "upload.rs" })
      item.object = { ...item.object, name: "upload.rs", path: "upload.rs" }
      return route.fulfill({ json: { object: item.object } })
    }
    return route.fulfill({ status: item ? 200 : 404, json: item
      ? { object: item.object, version: item.version } : { error: "resource not found" } })
  })
  await page.route(url => url.pathname === "/workbench/v1/workspace/content" ||
    /^\/gateway\/v1\/workspace-object-versions\/[^/]+\/content$/.test(url.pathname), route => {
    const url = new URL(route.request().url())
    const id = url.searchParams.get("version_id") || url.pathname.split("/").at(-2)
    reads.push(id)
    const item = archive.find(file => file.version.id === id)
    if (!item) return route.fulfill({ status: 404, json: { error: "resource not found" } })
    if (item === binary) return route.fulfill({ status: 400, json: { error: "workspace object content is not UTF-8 text" } })
    return route.fulfill({ json: item })
  })

  const environment = "50000000-0000-4000-8000-000000000001"
  const operations = new Map()
  const generatedPath = "/src/generated.ts"
  const comment = "// Bundler output\n"
  const generated = `export const values = [${"0,".repeat(20_000)}1];`
  const windowBytes = 16 * 1024
  const firstByteCursor = windowBytes - comment.length
  const secondByteCursor = firstByteCursor + windowBytes
  await page.route("**/gateway/v1/sandbox/environments*", route => route.fulfill({ json: {
    providers: [{ provider_id: "machine", display_name: "Source machine", status: "online" }],
    environments: [{ provider_id: "machine", environment_id: environment, environment_type: "local", status: "ready" }],
  } }))
  await page.route("**/gateway/v1/sandbox/execution-requests/file", route => {
    const payload = route.request().postDataJSON()
    assert.equal(payload.environment_id, environment)
    const id = "code-window-" + operations.size
    operations.set(id, payload.operation)
    return route.fulfill({ json: { execution_session_id: id, environment_id: environment } })
  })
  await page.route("**/gateway/v1/sandbox/execution-sessions/code-window-*", route => {
    const id = new URL(route.request().url()).pathname.split("/").at(-1)
    const operation = operations.get(id)
    let result
    if (operation.operation === "list_dir") {
      result = { kind: "list_dir", entries: [
        { name: "main.rs", path: "/src/main.rs", is_dir: false, size_bytes: 80 },
        { name: "generated.ts", path: generatedPath, is_dir: false, size_bytes: comment.length + generated.length },
      ] }
    } else if (operation.path === generatedPath) {
      const prefix = operation.offset === 1 ? comment : ""
      const startByte = operation.line_byte_offset ?? 0
      const nextByte = startByte + windowBytes - prefix.length
      const truncated = nextByte < generated.length
      result = { kind: "read_file", content: prefix + generated.slice(startByte, nextByte), metadata: {
        start_line: operation.offset, end_line: 2, returned_lines: prefix ? 2 : 1, total_lines: 2,
        line_byte_offset: startByte, truncated, line_truncated: truncated, next_offset: null,
        next_line_byte_offset: truncated ? nextByte : undefined,
      } }
    } else {
      result = { kind: "read_file", content: operation.offset === 1 ? "fn first_page() {}" : "fn next_page() {}",
        metadata: { truncated: operation.offset === 1, next_offset: 201 } }
    }
    return route.fulfill({ json: { execution_session_id: id, environment_id: environment, status: "completed", metadata_json: { result } } })
  })

  await page.goto(server.resolvedUrls.local[0] + "chat")
  await openWorkspaceRoot(page)
  const dock = page.locator('[data-slot="resource-dock"]')
  const rootTab = dock.getByRole("tab", { name: /^Personal(?: Close tab)?$/ })
  const tree = dock.locator('[data-slot="workspace-files-navigation"]').filter({ visible: true })
  const openFile = async name => {
    if (!await tree.isVisible()) await rootTab.click()
    await tree.getByRole("button", { name, exact: true }).click()
  }
  const openMachineRoot = async () => {
    await dock.getByRole("button", { name: "Files", exact: true }).click()
    await dock.getByRole("button", { name: "Source machine Ready", exact: true }).click()
  }
  const highlighted = async (lang, source) => {
    const selector = `[data-document-source="${lang}"]`
    const preview = dock.locator(selector).filter({ visible: true })
    // Grammar loading and switching to a new page can both finish after the click.
    await page.waitForFunction(({ selector, source }) => {
      const code = [...document.querySelectorAll(`[data-slot="resource-dock"] ${selector} pre.shiki`)]
        .find(node => node.getClientRects().length > 0)
      if (code?.textContent !== source) return false
      const colors = [...code.querySelectorAll(".line span[style]")].map(span => getComputedStyle(span).color)
      return new Set(colors).size > 1
    }, { selector, source: source.replace(/\n$/, "") })
    assert.equal(await preview.locator("[data-line-numbers]").count(), 1)
    return preview
  }

  await openFile(ts.object.name)
  const tsView = await highlighted("typescript", ts.content)
  assert.equal(await dock.getByRole("button", { name: "Edit file", exact: true }).count(), 0)
  const wrap = tsView.locator('button[aria-pressed]')
  assert.equal(await wrap.getAttribute("aria-pressed"), "true")
  await wrap.click()
  assert.equal(await tsView.locator("[data-code-wrap]").getAttribute("data-code-wrap"), "false")
  if (process.env.CODE_PREVIEW_SCREENSHOTS) {
    await tsView.screenshot({ path: join(process.env.CODE_PREVIEW_SCREENSHOTS, "typescript.png") })
  }
  const keyword = tsView.locator("pre.shiki .line span[style]").filter({ hasText: /^export$/ })
  const lightKeyword = await keyword.evaluate(node => getComputedStyle(node).color)
  await page.emulateMedia({ colorScheme: "dark" })
  await page.locator("body[data-ds-dark-theme]").waitFor()
  await highlighted("typescript", ts.content)
  assert.notEqual(await keyword.evaluate(node => getComputedStyle(node).color), lightKeyword)
  await page.emulateMedia({ colorScheme: "light" })
  await page.locator("body:not([data-ds-dark-theme])").waitFor()
  await openFile(jsx.object.name)
  await highlighted("typescript", jsx.content)
  assert.equal(await dock.getByRole("button", { name: "Edit file", exact: true }).count(), 1)
  const tsReadCount = reads.filter(id => id === ts.version.id).length
  await dock.getByRole("tab", { name: /^report\.ts(?: Close tab)?$/ }).click()
  await highlighted("typescript", ts.content)
  assert.equal(await tsView.locator("[data-code-wrap]").getAttribute("data-code-wrap"), "false", "returning to code keeps its wrap preference")
  assert.equal(reads.filter(id => id === ts.version.id).length, tsReadCount)
  await openFile(json.object.name)
  await highlighted("json", json.content)
  await openFile(plain.object.name)
  const plainSource = dock.locator('[data-document-source="text"] pre').filter({ visible: true })
  await plainSource.waitFor()
  assert.equal(await plainSource.textContent(), plain.content)

  await openVersion(page, workspace, rust.object.id, oldRust.version.id)
  const rustView = await highlighted("rust", oldRust.content)
  if (process.env.CODE_PREVIEW_SCREENSHOTS) {
    await rustView.screenshot({ path: join(process.env.CODE_PREVIEW_SCREENSHOTS, "rust.png") })
  }
  await dock.getByRole("button", { name: /open current/i }).click()
  await highlighted("rust", rust.content)
  assert.ok(reads.includes(oldRust.version.id) && reads.includes(rust.version.id))
  await openFile(binary.object.name)
  await dock.getByRole("button", { name: "Download file", exact: true }).waitFor()
  assert.ok(reads.includes(binary.version.id))
  assert.equal(await dock.locator("[data-document-source]").filter({ visible: true }).count(), 0)
  assert.equal(await dock.getByRole("button", { name: "Edit file", exact: true }).count(), 0)
  await openFile(large.object.name)
  await dock.getByRole("button", { name: "Download file", exact: true }).waitFor()
  assert.equal(reads.includes(large.version.id), false, "oversized text gets no body request")
  await openFile(dense.object.name)
  await plainSource.waitFor()
  assert.equal(await dock.locator("[data-line-numbers]").filter({ visible: true }).count(), 0, "dense text avoids one DOM element per source line")
  await openFile(upload.object.name)
  await dock.getByRole("button", { name: "Download file", exact: true }).waitFor()
  assert.equal(reads.includes(upload.version.id), false, "unknown binary uploads have no inline read")
  const oldDescriptor = { object: upload.object, version: upload.version }
  const releaseOldStat = Promise.withResolvers()
  const uploadStat = url => (url.pathname === "/workbench/v1/workspace/stat" && url.searchParams.get("object_id") === upload.object.id) ||
    url.pathname === "/gateway/v1/workspace-objects/" + upload.object.id
  await page.route(uploadStat, async route => {
    await releaseOldStat.promise
    await route.fulfill({ json: oldDescriptor })
  }, { times: 1 })
  const oldStatStarted = page.waitForRequest(request => request.method() === "GET" && uploadStat(new URL(request.url())))
  await dock.getByRole("button", { name: "Refresh", exact: true }).click()
  const oldStatRequest = await oldStatStarted
  await dock.getByRole("button", { name: "File actions", exact: true }).click()
  page.once("dialog", dialog => dialog.accept("upload.rs"))
  await page.getByRole("menuitem", { name: "Rename", exact: true }).click()
  try {
    await highlighted("rust", upload.content)
  } finally {
    releaseOldStat.resolve()
  }
  const oldStatResponse = await oldStatRequest.response()
  await oldStatResponse.finished()
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  assert.equal(await dock.locator('[data-document-source="rust"] pre').filter({ visible: true }).textContent(), upload.content.trimEnd())
  assert.ok(reads.includes(upload.version.id), "rename reuses the version identity and fetches its body")

  await openMachineRoot()
  await dock.getByRole("button", { name: "main.rs", exact: true }).click()
  await highlighted("rust", "fn first_page() {}")
  await dock.getByRole("button", { name: "Load more", exact: true }).click()
  const next = await highlighted("rust", "fn next_page() {}")
  assert.equal(await next.locator("pre code").evaluate(node => getComputedStyle(node).counterReset), "source-line 200")
  assert.deepEqual([...operations.values()].filter(operation => operation.operation === "read_file"), [
    { operation: "read_file", path: "/src/main.rs", offset: 1, limit: 200 },
    { operation: "read_file", path: "/src/main.rs", offset: 201, limit: 200 },
  ])
  await openMachineRoot()
  await dock.getByRole("button", { name: "generated.ts", exact: true }).click()
  const bundledSource = dock.locator('[data-document-source="typescript"] pre').filter({ visible: true })
  await bundledSource.waitFor()
  assert.equal(await bundledSource.textContent(), comment + generated.slice(0, firstByteCursor))
  for (const fragment of [generated.slice(firstByteCursor, secondByteCursor), generated.slice(secondByteCursor)]) {
    await dock.getByRole("button", { name: "Load more", exact: true }).click()
    // Highlighting can replace the code element after the new text appears.
    await page.waitForFunction(source => [...document.querySelectorAll(
      '[data-slot="resource-dock"] [data-document-source="typescript"] pre code',
    )].some(node => node.getClientRects().length > 0 &&
      node.textContent === source && getComputedStyle(node).counterReset === "source-line 1"), fragment)
  }
  assert.deepEqual([...operations.values()].filter(operation => operation.path === generatedPath), [
    { operation: "read_file", path: generatedPath, offset: 1, limit: 200 },
    { operation: "read_file", path: generatedPath, offset: 2, limit: 200, line_byte_offset: firstByteCursor },
    { operation: "read_file", path: generatedPath, offset: 2, limit: 200, line_byte_offset: secondByteCursor },
  ])
  assert.equal(new URL(page.url()).pathname, "/chat/new")
  assert.deepEqual(fixture.errors, [])
  console.log("Source previews passed for light/dark syntax colors, TypeScript, TSX, JSON, plain text, exact Rust versions, rename, and Sandbox line and byte cursors.")
} finally {
  await browser.close()
  await server.httpServer.close()
}
