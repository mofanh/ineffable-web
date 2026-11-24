// Exercise permission changes in a real DSH comparison pane. Only the denial responses are injected.
import assert from "node:assert/strict"

export async function checkDocumentAccess({ page, gateway, headers, space, conversation, file, id, dock }) {
  const bytes = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAADUlEQVR4nGP4zwAE/wEHAAH/4iOeWQAAAABJRU5ErkJggg==", "base64")
  const upload = await page.request.post(gateway + "workspaces/" + space + "/images", {
    headers: { ...headers, "content-type": "application/octet-stream" }, data: bytes,
  })
  assert.ok(upload.ok())
  const { image } = await upload.json()
  const markdown = await file("embedded-" + id + ".md", "# Embedded picture\n\n![Embedded test picture](workspace://" + space + "/" + image.object_id + "/" + image.version_id + ")")
  const md = { object: markdown.object.id, version: markdown.version.id }
  const img = { object: image.object_id, version: image.version_id }
  const pageUrl = ({object, version}) => new URL("/workspace/" + space + "/objects/" + object + "?version=" + version, gateway).href
  const resource = ({object, version}) => "dsh-resource://workspace-file/" + space + "/" + object + "/" + version
  await page.getByText(conversation.title, { exact: true }).first().click()
  await page.waitForFunction(cid => history.state?.usr?.ineffableResourceOwner?.conversation === cid, conversation.id)
  await page.goto(pageUrl(md))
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
  await page.waitForFunction(() => document.querySelector("[data-document-markdown] img")?.naturalWidth === 2)
  const cached = await inline.getAttribute("src")
  assert.match(cached, /^blob:/)
  const checked = page.waitForResponse(r => r.url().includes(markdown.version.id) && r.url().endsWith("/content"))
  await page.evaluate(() => window.dispatchEvent(new Event("focus")))
  await checked
  assert.equal(await inline.getAttribute("src"), cached, "rechecking the same Markdown keeps the authorized image bytes")
  const point = url => url.pathname.endsWith("/stat") && url.searchParams.get("object_id") === image.object_id && url.searchParams.get("version_id") === image.version_id
  // Only the image document's recheck gets 410. Previously authorized Markdown stays visible.
  const deny = route => route.fulfill({ status: 410, json: { error: "Fixed image unavailable" } })
  await page.route(point, deny, { times: 1 })
  await page.evaluate(address => {
    window.dispatchEvent(new CustomEvent("ineffable:workspace-document:refresh", { detail: address }))
  }, resource(img))
  await dock.locator("[data-dockkit-pane=pane2]").getByRole("button", {name: "Retry", exact: true}).waitFor()
  await page.waitForFunction(old => document.querySelector("[data-document-markdown] img")?.getAttribute("src") !== old, cached)
  assert.equal(await dock.getByRole("heading", { name: "Embedded picture" }).isVisible(), true)
}

