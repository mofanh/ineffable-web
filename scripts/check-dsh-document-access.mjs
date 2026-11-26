import { openVersion } from "./workbench-resource-browser.mjs"
// Exercise permission changes in a real DSH comparison pane. Only the denial responses are injected.
import assert from "node:assert/strict"

export async function checkDocumentAccess({ page, gateway, headers, space, conversation, file, id, dock }) {
  const bytes = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAADUlEQVR4nGP4zwAE/wEHAAH/4iOeWQAAAABJRU5ErkJggg==", "base64")
  const upload = await page.request.post(gateway + "workspaces/" + space + "/images", {
    headers: { ...headers, "content-type": "application/octet-stream" }, data: bytes,
  })
  assert.ok(upload.ok())
  const { image } = await upload.json()
  const thumbnail = await page.request.get(gateway + "workspace-object-versions/" + image.version_id + "/image-preview", {
    headers: { ...headers, "X-Workspace-Id": space },
  })
  assert.ok(thumbnail.ok())
  const preview = await thumbnail.body()
  assert.equal(preview.subarray(1, 4).toString(), "PNG")
  const thumbnailWidth = preview.readUInt32BE(16)
  const markdown = await file("embedded-" + id + ".md", "# Embedded picture\n\n![Embedded test picture](workspace://" + space + "/" + image.object_id + "/" + image.version_id + ")")
  const md = { object: markdown.object.id, version: markdown.version.id }
  const img = { object: image.object_id, version: image.version_id }
  const resource = ({object, version}) => "dsh-resource://workspace-file/" + space + "/" + object + "/" + version
  await page.waitForURL("**/chat/" + conversation.id)
  await openVersion(page, space, md.object, md.version)
  await dock.getByRole("heading", { name: "Embedded picture" }).waitFor()
  await page.evaluate(({ cid, addresses }) => {
    const key = Object.keys(localStorage).find(key => key.startsWith("dsh.sidebar-right.v1.") && key.endsWith(cid))
    const envelope = JSON.parse(localStorage.getItem(key))
    const value = Object.values(envelope.bySession)[0]
    value.minted = 5
    value.layout = {
      nodes: {
        pane1: { kind: "pane", id: "pane1", host: "dock", tabs: ["tab3"], activeTabId: "tab3" },
        pane2: { kind: "pane", id: "pane2", host: "dock", tabs: ["tab4"], activeTabId: "tab4" },
        split5: { kind: "split", id: "split5", axis: "row", children: ["pane1","pane2"], sizes: [0.5,0.5] },
      }, tabs: Object.fromEntries(addresses.map((contentId, i) => {
        const id = "tab" + (i + 3)
        return [id, { id, kind: "workspace-file", title: "Files", contentId }]
      })), rootId: "split5", floats: [], activePaneId: "pane1", expanded: true, mode: "fullscreen",
    }
    localStorage.setItem(key, JSON.stringify(envelope))
  }, { cid: conversation.id, addresses: [resource(md),resource(img)] })
  await page.reload()
  const inline = dock.locator("[data-document-markdown] img")
  await page.waitForFunction(width => document.querySelector("[data-document-markdown] img")?.naturalWidth === width, thumbnailWidth)
  const cached = await inline.getAttribute("src")
  assert.match(cached, /^blob:/)
  const statObject = url => url.pathname === "/workbench/v1/workspace/stat"
    ? url.searchParams.get("object_id")
    : /^\/gateway\/v1\/workspace-objects\/([^/]+)$/.exec(url.pathname)?.[1]
  const checksVersion = (url, target) => statObject(url) === target.object && url.searchParams.get("version_id") === target.version
  const checked = page.waitForResponse(r => checksVersion(new URL(r.url()), md))
  const imageRequest = (read, raw) => {
    const url = new URL(raw)
    const operation = read === "preview" ? "image-preview" : read
    return url.pathname === "/gateway/v1/workspace-object-versions/" + img.version + "/" + operation ||
      (url.pathname === "/workbench/v1/workspace/" + read && url.searchParams.get("version_id") === img.version)
  }
  const imageCheck = page.waitForResponse(r => imageRequest("image", r.url()))
  const downloads = []
  const countPreview = request => {
    if (imageRequest("preview", request.url())) downloads.push(request.url())
  }
  page.on("request", countPreview)
  await page.evaluate(() => window.dispatchEvent(new Event("focus")))
  const responses = await Promise.all([checked, imageCheck])
  await Promise.all(responses.map(response => response.finished()))
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  page.off("request", countPreview)
  assert.equal(downloads.length, 0, "rechecking a cached image must reuse its already authorized bytes")
  assert.equal(await inline.getAttribute("src"), cached, "rechecking the same Markdown keeps the authorized image bytes")
  const point = url => checksVersion(url, img)
  // Only the image document's recheck gets 410. Previously authorized Markdown stays visible.
  const deny = route => route.fulfill({ status: 410, json: { error: "Fixed image unavailable" } })
  await page.route(point, deny)
  await page.evaluate(address => {
    window.dispatchEvent(new CustomEvent("ineffable:workspace-document:refresh", { detail: address }))
  }, resource(img))
  await dock.locator("[data-dockkit-pane=pane2]").getByRole("button", {name: "Retry", exact: true}).waitFor()
  await page.waitForFunction(old => document.querySelector("[data-document-markdown] img")?.getAttribute("src") !== old, cached)
  assert.equal(await dock.getByRole("heading", { name: "Embedded picture" }).isVisible(), true)
  await page.unroute(point, deny)
  const spaceAccess = url => url.pathname.endsWith("/workspaces/" + space + "/access")
  const stat = url => Boolean(statObject(url))
  let workspaceChecks = 0
  const workspaceDenied = route => route.fulfill({ status: ++workspaceChecks === 1 ? 503 : 404, json: { error: "Workspace unavailable" } })
  const objectDenied = route => {
    const object = statObject(new URL(route.request().url()))
    if (object === img.object || workspaceChecks >= 2)
      return route.fulfill({ status: 404, json: { error: "Document unavailable" } })
    return route.continue()
  }
  await page.route(spaceAccess, workspaceDenied)
  await page.route(stat, objectDenied)
  const retry = dock.locator("[data-dockkit-pane=pane2]").getByRole("button", { name: "Retry", exact: true })
  for (const status of [503, 404]) {
    const response = page.waitForResponse(r => spaceAccess(new URL(r.url())) && r.status() === status)
    await retry.click()
    await response
  }
  await dock.getByRole("heading", { name: "Embedded picture" }).waitFor({ state: "hidden" })
  assert.equal(await dock.locator("[data-dockkit-tab]").filter({hasText: markdown.object.name}).count(), 0)
  await page.unroute(stat, objectDenied)
  await page.unroute(spaceAccess, workspaceDenied)
}

