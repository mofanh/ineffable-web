import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { once } from "node:events"
import { createServer } from "node:http"
import { createServer as reserve } from "node:net"
import { randomUUID } from "node:crypto"
import { workbenchRemotePath } from "../src/lib/api/workbench-remote.ts"

const conversations = { a: randomUUID(), b: randomUUID() }
const actors = { a: randomUUID(), b: randomUUID() }
const document = { workspace: randomUUID(), object: randomUUID(), current: randomUUID(), delivered: randomUUID() }
const sends = []
const observed = []
let requireTenant = false
let closed
const observationEnded = new Promise(resolve => { closed = resolve })
const backend = createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost")
  const user = req.headers.authorization?.split(" ")[1]
  observed.push({ user, path: url.pathname })
  res.setHeader("content-type", "application/json")
  if (!Object.hasOwn(actors, user)) { res.writeHead(401).end("{}"); return }
  const workspace = req.headers["x-tenant-id"]
  if (requireTenant && !workspace) { res.writeHead(400).end("{}"); return }
  if (workspace && (user !== "a" || workspace !== document.workspace)) { res.writeHead(403).end("{}"); return }
  if (url.pathname === "/gateway/v1/workspace-objects/" + document.object) {
    const version = url.searchParams.get("version_id") ?? document.current
    if (user !== "a" || ![document.current, document.delivered].includes(version)) {
      res.writeHead(404).end("{}")
      return
    }
    res.end(JSON.stringify({ object: { id: document.object, workspace_id: document.workspace, current_version_id: document.current }, version: { id: version, object_id: document.object } }))
    return
  }
  if (url.pathname.endsWith("/auth/me")) { res.end(JSON.stringify({ user: { id: actors[user] } })); return }
  if (url.pathname.endsWith("/conversations/send")) {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const input = JSON.parse(Buffer.concat(chunks))
    sends.push([user, req.headers["idempotency-key"], input.conversation_id])
    res.end(JSON.stringify({ status: "queued", input_request_id: input.input_request_id }))
    return
  }
  if (url.searchParams.get("conversation_id") !== conversations[user]) { res.writeHead(404).end("{}"); return }
  if (url.pathname.endsWith("/conversations/messages")) { res.end(JSON.stringify({ messages: [{ id: conversations[user] }] })); return }
  if (url.pathname.endsWith("/conversations/subscribe")) {
    assert.equal(url.searchParams.get("after_seq"), "7")
    res.setHeader("content-type", "text/event-stream")
    res.write('data: {"seq":8,"event":"run.started"}\n\n')
    res.on("close", closed)
    return
  }
  res.writeHead(404).end("{}")
})
backend.listen(0, "127.0.0.1")
await once(backend, "listening")
const reservation = reserve().listen(0, "127.0.0.1")
await once(reservation, "listening")
const port = reservation.address().port
await new Promise(resolve => reservation.close(resolve))
const host = spawn(process.execPath, ["dist-host/main.mjs"], { stdio: ["ignore", "ignore", "inherit"], env: {
  ...process.env, WORKBENCH_HOST_PORT: String(port), WORKBENCH_HOST_BIND: "127.0.0.1",
  INEFFABLE_GATEWAY_ORIGIN: "http://127.0.0.1:" + backend.address().port,
} })
const exited = once(host, "exit")
const base = "http://127.0.0.1:" + port + "/workbench/v1/"
const auth = token => ({ authorization: "Bearer " + token })
try {
  for (let attempt = 0; ; attempt++) {
    try { assert.equal((await fetch(base + "unknown")).status, 404); break }
    catch (error) {
      if (attempt >= 100 || host.exitCode !== null) throw error
      await new Promise(resolve => setTimeout(resolve, 20))
    }
  }
  await Promise.all(Object.entries(conversations).map(async ([user, conversation_id]) => {
    const id = randomUUID()
    const res = await fetch(base + "session/prompt", { method: "POST", headers: {
      ...auth(user), "content-type": "application/json", "idempotency-key": id,
    }, body: JSON.stringify({ content: "fixture", input_request_id: id, conversation_id }) })
    assert.equal(res.status, 200)
    assert.deepEqual(await res.json(), { status: "queued", input_request_id: id })
    assert.ok(sends.some(([who, key, cid]) => who === user && key === id && cid === conversation_id))
  }))
  const history = base + "session/history?conversation_id=" + conversations.a
  assert.equal((await fetch(history)).status, 401)
  assert.equal((await fetch(history, { headers: auth("b") })).status, 404)
  assert.equal((await fetch(history + "&conversation_id=" + conversations.b, { headers: auth("a") })).status, 400)
  assert.equal((await fetch(history + "&principal=owner", { headers: auth("a") })).status, 400)
  const stat = base + "workspace/stat?object_id=" + document.object
  const scoped = { ...auth("a"), "x-tenant-id": document.workspace }
  const unscoped = await fetch(stat, { headers: auth("a") })
  assert.equal(unscoped.status, 200)
  assert.equal((await unscoped.json()).object.workspace_id, document.workspace)
  assert.equal((await fetch(stat, { headers: auth("b") })).status, 404)
  const conflicting = workbenchRemotePath("/gateway/v1/workspace-objects/" + document.object + "?object_id=" + randomUUID())
  assert.equal((await fetch(new URL(conflicting, base), { headers: auth("a") })).status, 400)
  requireTenant = true
  assert.equal((await fetch(stat, { headers: auth("a") })).status, 400)
  for (const version of [null, document.delivered]) {
    const response = await fetch(stat + (version ? "&version_id=" + version : ""), { headers: scoped })
    assert.equal(response.status, 200)
    assert.deepEqual(await response.json(), { object: { id: document.object, workspace_id: document.workspace, current_version_id: document.current }, version: { id: version ?? document.current, object_id: document.object } })
  }
  assert.equal((await fetch(stat, { headers: { ...auth("b"), "x-tenant-id": document.workspace } })).status, 403)
  assert.equal((await fetch(stat + "&version_id=" + randomUUID(), { headers: scoped })).status, 404)
  assert.equal((await fetch(stat, { method: "DELETE", headers: scoped })).status, 405)
  requireTenant = false
  const stop = new AbortController()
  const stream = await fetch(base + "session/follow?conversation_id=" + conversations.a + "&after_seq=7", { headers: auth("a"), signal: stop.signal })
  assert.equal(stream.headers.get("content-type"), "text/event-stream")
  const reader = stream.body.getReader()
  assert.match(new TextDecoder().decode((await reader.read()).value), /"seq":8/)
  stop.abort()
  const timer = setTimeout(() => closed(false), 3000)
  try { assert.notEqual(await observationEnded, false, "Closing a browser stream must release its Gateway observation") }
  finally { clearTimeout(timer) }
  assert.equal(sends.length, 2)
  assert.deepEqual(await (await fetch(history, { headers: auth("a") })).json(), { messages: [{ id: conversations.a }] })
  assert.ok(observed.filter(call => call.path.endsWith("/auth/me")).length >= 6)
  console.log("DSH Host contracts passed: independent principals, bounded named methods, unchanged admission receipts, cursor forwarding and stream release.")
} finally {
  host.kill("SIGTERM")
  await exited
  backend.closeAllConnections()
  await new Promise(resolve => backend.close(resolve))
}
