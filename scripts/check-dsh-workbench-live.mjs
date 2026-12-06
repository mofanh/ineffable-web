import { checkAutomationResource } from "./workbench-automation-live.mjs"
import { openVersion } from "./workbench-resource-browser.mjs"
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
    const response = await fetch(base + "/gateway/v1/conversations/subscribe?" + params, { headers: { ...headers, accept: "text/event-stream" }, signal: close.signal })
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
  const historySize = Number(process.env.WORKBENCH_SMOKE_HISTORY_SIZE ?? "31")
  assert.ok(Number.isInteger(historySize) && historySize >= 31 && historySize <= 1000)
  const objectPath = base + "/gateway/v1/workspace-objects/" + objectId
  let current = initialVersion
  const append = async n => {
    for (let attempt = 0; attempt < 5; attempt++) {
      const response = await page.request.patch(objectPath + "/content", { headers, data: {
        expected_version_id: current.id, mime_type: "text/markdown", content: "Revision " + n,
      } })
      if (response.status() === 429 && attempt < 4) {
        const retrySeconds = Number(response.headers()["retry-after"] ?? 1)
        assert.ok(Number.isFinite(retrySeconds) && retrySeconds <= 60, "Gateway requested a longer rate-limit pause")
        await new Promise(resolve => setTimeout(resolve, Math.max(1, retrySeconds) * 1000))
        continue
      }
      assert.ok(response.ok(), "Updating history fixture returned " + response.status())
      current = (await response.json()).version
      assert.equal(current.version_no, n)
      return
    }
  }
  for (let n = 3; n <= historySize; n++) await append(n)

  const historyUrl = objectPath + "/versions"
  const historyRequests = []
  page.on("request", request => {
    const url = new URL(request.url())
    if (url.origin + url.pathname === historyUrl) historyRequests.push(url.searchParams)
  })
  await openVersion(page, workspaceId, objectId, current.id)
  await page.getByRole("button", { name: /open current/i }).click()
  await page.getByRole("button", { name: "File actions", exact: true }).click()
  assert.ok(historyRequests.every(params => params.get("limit") === "1"), "Cold open read an unbounded history")
  await page.getByRole("menuitem", { name: "Version history", exact: true }).click()
  const history = page.getByRole("dialog")
  await history.getByText("v" + historySize, { exact: true }).waitFor()
  assert.equal(await history.getByText("v1", { exact: true }).count(), 0)
  await append(historySize + 1)
  for (let remaining = historySize - 30; remaining > 0; remaining -= 30) {
    await history.getByRole("button", { name: "Load more" }).click()
    await history.getByText("v" + Math.max(1, remaining - 29), { exact: true }).waitFor()
  }
  assert.deepEqual(await history.getByText(/^v[1-9]\d*$/).allTextContents(),
    Array.from({ length: historySize }, (_, n) => "v" + (historySize - n)))
  await history.getByText("v1", { exact: true }).click()
  await history.getByText("# " + originalText, { exact: true }).waitFor()
  assert.equal(await history.getByText("v2", { exact: true }).count(), 1)
  assert.equal(await history.getByRole("button", { name: "Load more" }).count(), 0)
  assert.ok(historyRequests.some(params => params.get("limit") === "30" && params.has("cursor")))
  const defaultPage = await (await page.request.get(historyUrl, { headers })).json()
  assert.equal(defaultPage.versions.length, 30)
  assert.equal(defaultPage.versions[0].version_no, historySize + 1)
  assert.ok(defaultPage.next_cursor)
  const conversationUrl = page.url()
  await page.evaluate(() => { window.workbenchHistoryVisit = true })
  await history.getByRole("button", { name: "Open referenced version" }).click()
  await page.getByRole("heading", { name: originalText, exact: true }).waitFor()
  assert.equal(page.url(), conversationUrl)
  assert.ok(await page.evaluate(() => window.workbenchHistoryVisit), "History opened a second browser document")
  await page.getByRole("button", { name: /open current/i }).click()
  await page.getByText("Revision " + (historySize + 1), { exact: true }).first().waitFor()
  assert.equal(page.url(), conversationUrl)
  const denied = await other.page.request.get(historyUrl + "?limit=1", { headers: other.headers })
  assert.equal(denied.status(), 404)
}

async function checkDisplayedImage(page, thumbnail) {
  const picture = page.getByRole("img", { name: "Image preview", exact: true })
  await picture.waitFor()
  const samples = await picture.evaluate(async (img, reference) => {
    await img.decode()
    const bytes = Uint8Array.from(atob(reference), c => c.charCodeAt(0))
    const expected = new Image()
    const url = URL.createObjectURL(new Blob([bytes]))
    try {
      expected.src = url
      await expected.decode()
      const canvas = document.createElement("canvas")
      canvas.width = expected.naturalWidth
      canvas.height = expected.naturalHeight
      const context = canvas.getContext("2d")
      const sample = image => {
        context.clearRect(0, 0, canvas.width, canvas.height)
        context.drawImage(image, 0, 0)
        return [0, canvas.width - 1].flatMap(x => [...context.getImageData(x, 0, 1, 1).data])
      }
      return { size: [img.naturalWidth, img.naturalHeight], expectedSize: [canvas.width, canvas.height], actual: sample(img), before: sample(expected) }
    } finally { URL.revokeObjectURL(url) }
  }, thumbnail.toString("base64"))
  assert.deepEqual(samples.size, samples.expectedSize)
  assert.deepEqual(samples.actual, samples.before, "Pinned picture must render the original thumbnail")
  return samples.actual
}

async function checkHistoricalImage(owner, other, workspaceId) {
  const { page, headers } = owner
  const pixels = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAADUlEQVR4nGP4zwAE/wEHAAH/4iOeWQAAAABJRU5ErkJggg==", "base64")
  const uploaded = await page.request.post(base + "/gateway/v1/workspaces/" + workspaceId + "/images", {
    headers: { ...headers, "content-type": "application/octet-stream" }, data: pixels,
  })
  assert.ok(uploaded.ok(), "Image upload returned " + uploaded.status())
  const { image } = await uploaded.json()
  const rawUrl = base + "/gateway/v1/workspace-object-versions/" + image.version_id + "/raw"
  const original = await page.request.get(rawUrl, { headers })
  assert.ok(original.ok())
  const thumbnail = await page.request.get(base + "/gateway/v1/workspace-object-versions/" + image.version_id + "/image-preview", { headers })
  assert.ok(thumbnail.ok())
  const replace = await page.request.patch(base + "/gateway/v1/workspace-objects/" + image.object_id + "/content", {
    headers, data: { expected_version_id: image.version_id, mime_type: "text/markdown", content: "# Replaced image" },
  })
  assert.ok(replace.ok(), "Replacing the image with text returned " + replace.status())
  await openVersion(page, workspaceId, image.object_id, image.version_id)
  const sampled = await checkDisplayedImage(page, await thumbnail.body())
  assert.notDeepEqual(sampled.slice(0, 4), sampled.slice(4))
  const download = page.waitForEvent("download")
  await page.getByRole("button", { name: "Download file" }).click()
  const chunks = []
  for await (const chunk of await (await download).createReadStream()) chunks.push(chunk)
  assert.deepEqual(Buffer.concat(chunks), await original.body())
  assert.equal((await other.page.request.get(rawUrl, { headers: other.headers })).status(), 404)
}

async function checkPublishedFile({ page, headers }, conversationId) {
  const get = async path => {
    const response = await page.request.get(base + path, { headers })
    assert.ok(response.ok(), "Reading the publication fixture returned " + response.status())
    return response
  }
  const query = new URLSearchParams({ conversation_id: conversationId })
  const { title } = await (await get("/gateway/v1/conversations/get?" + query)).json()
  const { messages } = await (await get("/gateway/v1/conversations/messages?" + query)).json()
  const change = messages.filter(m => m.role === "tool" && m.metadata_json?.settlement_status === "succeeded")
    .flatMap(m => m.metadata_json.workspace_changes ?? []).findLast(row => row.action === "write_file" && row.write_base?.kind === "version")
  assert.ok(change, "The specified conversation must contain a committed replacement")
  await page.goto(base + "/chat")
  await page.getByRole("navigation", { name: "Conversations", exact: true }).getByText(title, { exact: true }).click()
  const name = change.path.split("/").at(-1)
  const card = page.locator(`[data-slot=chat-workbench] [data-workspace-artifact="${change.object_id}"][data-workspace-version="${change.version_id}"]`)
  await card.waitFor()
  for (const previous of [true, false]) {
    const versionId = previous ? change.write_base.version_id : change.version_id
    if (previous) {
      await card.getByRole("button", { name: "File details: " + name }).click()
      await page.getByRole("button", { name: "Open the version before this write" }).click()
    } else {
      await card.getByRole("button").filter({ hasText: name }).click()
    }
    const downloading = page.waitForEvent("download")
    await page.getByRole("button", { name: "Download file", exact: true }).click()
    const chunks = []
    for await (const chunk of await (await downloading).createReadStream()) chunks.push(chunk)
    const raw = await get("/gateway/v1/workspace-object-versions/" + versionId + "/raw")
    assert.deepEqual(Buffer.concat(chunks), await raw.body())
    if (raw.headers()["content-type"]?.startsWith("image/")) {
      const thumbnail = await get("/gateway/v1/workspace-object-versions/" + versionId + "/image-preview")
      await checkDisplayedImage(page, await thumbnail.body())
    }
    assert.equal(new URL(page.url()).pathname, "/chat/" + conversationId)
  }
  console.log("Publication history passed: the chat card opens both the committed file and its actual predecessor.")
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
  const reads = []
  page.on("response", r => { if (r.request().method() === "GET" && /\/(workbench\/v1\/workspace\/|gateway\/v1\/workspace-object(?:s|-versions)\/)/.test(r.url())) reads.push(new URL(r.url())) })
  await openVersion(page, w, object.id, v1.id)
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
  assert.ok(reads.every(u => (u.searchParams.get("version_id") ?? u.pathname.split("/workspace-object-versions/")[1]?.split("/")[0]) === v1.id), "A read escaped the selected version")
  await openVersion(page, w, object.id, v2.id)
  await page.getByRole("heading", { name: text2, exact: true }).waitFor()
  const denied = other.page.waitForResponse(r => ["/workbench/v1/workspace/stat", "/gateway/v1/workspace-objects/" + object.id].includes(new URL(r.url()).pathname))
  await openVersion(other.page, w, object.id, v1.id)
  assert.equal((await denied).status(), 404)
  await other.page.getByText("File reference is unavailable or access was denied").waitFor()

  await checkVersionHistory(owner, other, w, object.id, v2, text1)
  await checkHistoricalImage(owner, other, w)
  await page.goto(base + "/chat")
  await page.locator('button:has([data-icon="dsw-icon-new-chat-outline-medium"])').first().click()
  const prompt = "Reply briefly to this integration check. " + mark
  await page.locator('[data-slot="chat-workbench"] textarea').first().fill(prompt)
  const submitted = page.waitForRequest(r => ["/gateway/v1/conversations/send", "/workbench/v1/session/prompt"].includes(new URL(r.url()).pathname))
  await page.getByRole("button", { name: "Send", exact: true }).click()
  const payload = (await submitted).postDataJSON()
  const cid = payload.conversation_id
  const historyPath = "/gateway/v1/conversations/messages?conversation_id=" + encodeURIComponent(cid)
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
  if (process.env.WORKBENCH_SMOKE_PUBLICATION_CONVERSATION) {
    await checkPublishedFile(owner, process.env.WORKBENCH_SMOKE_PUBLICATION_CONVERSATION)
  }
  if (process.env.WORKBENCH_SMOKE_AUTOMATION_PROFILE) {
    await checkAutomationResource(owner, other, base, process.env.WORKBENCH_SMOKE_AUTOMATION_PROFILE)
  }
  assert.deepEqual(errors, [])
  console.log("DSH live smoke passed: two browser accounts, pinned text and image pixels/downloads, bounded version history during a write, tenant isolation, normal send, canonical recovery, mobile draft and SSE reconnect.")
} finally { await browser.close() }
