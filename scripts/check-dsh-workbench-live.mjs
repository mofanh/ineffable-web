// Uses two disposable accounts, creates version history and sends one ordinary model request.
import assert from "node:assert/strict"
import { existsSync } from "node:fs"
import { randomUUID } from "node:crypto"
import { chromium } from "playwright-core"

function required(key) {
  if (!process.env[key]) throw Error(`Missing ${key}`)
  return process.env[key]
}
const base = new URL(required("WORKBENCH_SMOKE_URL")).origin
const executablePath = [process.env.CHROME_PATH, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/chromium"].find(p => p && existsSync(p))
assert.ok(executablePath, "Chrome is required")
const browser = await chromium.launch({ executablePath, headless: true })
const errors = []
const mark = randomUUID()

async function login(account) {
  const page = await browser.newPage({ locale: "en-US", viewport: { width: 1440, height: 900 } })
  page.setDefaultTimeout(30000)
  page.on("pageerror", error => errors.push(error.name + ": " + error.message))
  await page.addInitScript(() => localStorage.setItem("ineffable.ui.language", "en-US"))
  await page.goto(base + "/login")
  await page.locator("input[type=email]").fill(required(`WORKBENCH_SMOKE_${account}_EMAIL`))
  await page.locator("input[type=password]").fill(required(`WORKBENCH_SMOKE_${account}_PASSWORD`))
  const response = page.waitForResponse(r => new URL(r.url()).pathname === "/gateway/v1/auth/login")
  await page.locator('button[type="submit"]').click()
  const { tokens } = await (await response).json()
  await page.locator('[data-slot="dsh-workbench"] [data-shell-bottom]').waitFor({ state: "attached" })
  return { page, headers: { authorization: "Bearer " + tokens.access_token } }
}

async function readNextEvent(base, headers, conversationId, runId, afterSeq) {
  const params = new URLSearchParams({ conversation_id: conversationId, run_id: runId, after_seq: String(afterSeq) })
  const close = new AbortController()
  const timer = setTimeout(() => close.abort(), 8000)
  try {
    const response = await fetch(base + "/workbench/v1/session/follow?" + params, { headers: { ...headers, accept: "text/event-stream" }, signal: close.signal })
    assert.equal(response.status, 200)
    const stream = response.body.getReader()
    const decoder = new TextDecoder()
    let buffer = ""
    while (buffer.length < 1024 * 1024) {
      const { value, done } = await stream.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      const lines = buffer.split("\n")
      buffer = lines.pop()
      for (const line of lines) {
        if (!line.startsWith("data:")) continue
        const envelope = JSON.parse(line.slice(5))
        if (Number.isSafeInteger(envelope.seq) && envelope.seq > afterSeq) return envelope
      }
    }
    throw Error("Gateway did not return a durable event beyond the cursor")
  } finally { clearTimeout(timer); close.abort() }
}

async function checkVersionHistory(owner, other, workspaceId, objectId, initialVersion, originalText) {
  const { page, headers } = owner
  const objectPath = base + "/gateway/v1/workspace-objects/" + objectId
  let current = initialVersion
  const append = async (n) => {
    const response = await page.request.patch(objectPath + "/content", { headers, data: {
      expected_version_id: current.id, mime_type: "text/markdown", content: "Revision " + n,
    } })
    assert.ok(response.ok(), "Updating history fixture returned " + response.status())
    current = (await response.json()).version
    assert.equal(current.version_no, n)
  }
  for (let n = 3; n <= 31; n++) await append(n)

  const historyUrl = objectPath + "/versions"
  const historyRequests = []
  page.on("request", request => {
    const url = new URL(request.url())
    if (url.origin + url.pathname === historyUrl) historyRequests.push(url.searchParams)
  })
  await page.goto(base + "/workspace/" + workspaceId + "/objects/" + objectId)
  await page.getByRole("button", { name: "File actions", exact: true }).click()
  assert.ok(historyRequests.every(params => params.get("limit") === "1"), "Cold open read an unbounded history")
  await page.getByRole("menuitem", { name: "Version history", exact: true }).click()
  const history = page.getByRole("dialog")
  await history.getByText("v31", { exact: true }).waitFor()
  assert.equal(await history.getByText("v1", { exact: true }).count(), 0)
  await append(32)
  await history.getByRole("button", { name: "Load more" }).click()
  await history.getByText("v1", { exact: true }).click()
  await history.getByText("# " + originalText, { exact: true }).waitFor()
  assert.equal(await history.getByText("v2", { exact: true }).count(), 1)
  assert.equal(await history.getByRole("button", { name: "Load more" }).count(), 0)
  assert.ok(historyRequests.some(params => params.get("limit") === "30" && params.has("cursor")))
  const legacy = await (await page.request.get(historyUrl, { headers })).json()
  assert.equal(legacy.versions.length, 32)
  assert.equal(Object.hasOwn(legacy, "next_cursor"), false)
  const denied = await other.page.request.get(historyUrl + "?limit=1", { headers: other.headers })
  assert.equal(denied.status(), 404)
}

try {
  const owner = await login("OWNER")
  const other = await login("OTHER")
  const { page, headers } = owner
  const get = async path => {
    const res = await page.request.get(base + path, { headers })
    assert.ok(res.ok(), `GET ${path} returned ${res.status()}`)
    return res.json()
  }
  const spaces = await get("/gateway/v1/workspaces/list")
  const w = spaces.workspaces.find(s => s.workspace_type === "personal")?.id
  assert.ok(w, "The owner must have a personal space")
  const text1 = "Pinned document " + mark
  const text2 = "Current document " + mark
  const create = await page.request.post(base + "/gateway/v1/workspaces/" + w + "/files", { headers, data: {
    name: `workbench-${mark}.md`, content: "# " + text1, mime_type: "text/markdown",
  } })
  assert.ok(create.ok(), "File creation failed: " + create.status())
  const { object, version: v1 } = await create.json()
  const save = await page.request.patch(base + "/gateway/v1/workspace-objects/" + object.id + "/content", { headers, data: {
    content: "# " + text2, expected_version_id: v1.id, mime_type: "text/markdown",
  } })
  assert.ok(save.ok(), "File update failed: " + save.status())
  const { version: v2 } = await save.json()
  const url = base + "/workspace/" + w + "/objects/" + object.id + "?version="
  const reads = []
  page.on("response", r => { if (r.url().includes("/workbench/v1/workspace/")) reads.push(new URL(r.url())) })
  await page.goto(url + v1.id)
  await page.getByRole("heading", { name: text1, exact: true }).waitFor()
  const downloading = page.waitForEvent("download")
  await page.getByRole("button", { name: "Download file" }).click()
  const stream = await (await downloading).createReadStream()
  const chunks = []
  for await (const chunk of stream) chunks.push(chunk)
  assert.equal(Buffer.concat(chunks).toString(), "# " + text1)
  await page.reload()
  await page.getByRole("heading", { name: text1, exact: true }).waitFor()
  assert.ok(reads.some(u => u.pathname.endsWith("/content")))
  assert.ok(reads.every(u => u.searchParams.get("version_id") === v1.id), "A read escaped the selected version")
  await page.goto(url + v2.id)
  await page.getByRole("heading", { name: text2, exact: true }).waitFor()
  const denied = other.page.waitForResponse(r => new URL(r.url()).pathname === "/workbench/v1/workspace/stat")
  await other.page.goto(url + v1.id)
  assert.equal((await denied).status(), 404)
  await other.page.getByText("File reference is unavailable or access was denied").waitFor()

  await checkVersionHistory(owner, other, w, object.id, v2, text1)
  await page.goto(base + "/chat")
  await page.getByRole("button", { name: "New conversation", exact: true }).first().click()
  const prompt = "Reply briefly to this integration check. " + mark
  await page.locator('[data-slot="chat-workbench"] textarea').first().fill(prompt)
  const submitted = page.waitForRequest(r => new URL(r.url()).pathname === "/workbench/v1/session/prompt")
  await page.getByRole("button", { name: "Send", exact: true }).click()
  const payload = (await submitted).postDataJSON()
  const cid = payload.conversation_id
  const historyPath = "/workbench/v1/session/history?conversation_id=" + encodeURIComponent(cid)
  let answer
  const deadline = Date.now() + 90000
  while (Date.now() < deadline) {
    const { messages } = await get(historyPath)
    const inputs = messages.filter(m => m.role === "user" && m.content === prompt)
    assert.ok(inputs.length <= 1, "One send created duplicate inputs")
    const last = messages.findLast(m => m.role === "assistant" && m.run_status === "completed" && Number.isSafeInteger(m.canonical_seq) && typeof m.content === "string" && m.content.trim())
    if (inputs.length && last) { answer = last; break }
    await new Promise(resolve => setTimeout(resolve, 250))
  }
  assert.ok(answer, "Canonical assistant answer was not committed")
  await page.reload()
  await page.getByText(prompt, { exact: true }).first().waitFor()
  const canonical = await get(historyPath)
  assert.equal(canonical.messages.filter(m => m.role === "user" && m.content === prompt).length, 1)
  assert.ok(canonical.messages.some(m => m.id === answer.id && m.canonical_seq === answer.canonical_seq && m.content === answer.content))
  await page.getByText(answer.content.trim(), { exact: true }).first().waitFor()
  const composer = page.locator('[data-slot="chat-workbench"] textarea').first()
  await composer.fill("unsent " + mark)
  await page.setViewportSize({ width: 390, height: 844 })
  await composer.waitFor({ state: "visible" })
  assert.equal(await composer.inputValue(), "unsent " + mark)
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "Mobile chat overflows horizontally")
  await page.setViewportSize({ width: 1440, height: 900 })
  assert.equal(await composer.inputValue(), "unsent " + mark)
  const first = await readNextEvent(base, headers, cid, answer.run_id, 0)
  const resumed = await readNextEvent(base, headers, cid, answer.run_id, first.seq)
  assert.ok(resumed.seq > first.seq)
  assert.equal(resumed.run_id, answer.run_id)
  assert.equal((await other.page.request.get(base + historyPath, { headers: other.headers })).status(), 404)
  assert.deepEqual(errors, [])
  console.log("DSH live smoke passed: two browser accounts, fixed text/download, bounded version history during a write, tenant isolation, normal send, canonical recovery, mobile draft and SSE reconnect.")
} finally { await browser.close() }
