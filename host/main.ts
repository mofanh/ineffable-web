import { createServer } from "node:http"
import type { IncomingMessage } from "node:http"
import { Readable } from "node:stream"
import { pipeline } from "node:stream/promises"
import { createWorkbenchHost } from "./remotes"

class BadRequest extends Error {
  constructor(readonly status: number) { super() }
}

async function readInput(request: IncomingMessage, url: URL) {
  if (request.method === "POST") {
    if (url.search || !request.headers["content-type"]?.startsWith("application/json")) throw new BadRequest(400)
    const chunks: Buffer[] = []
    let size = 0
    for await (const chunk of request) {
      size += chunk.length
      if (size > 2 * 1024 * 1024) throw new BadRequest(413)
      chunks.push(chunk)
    }
    try { return JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown } catch { throw new BadRequest(400) }
  }
  const query: Record<string, string> = Object.create(null)
  for (const [key, value] of url.searchParams) {
    if (Object.hasOwn(query, key)) throw new BadRequest(400)
    query[key] = value
  }
  return query
}

const host = await createWorkbenchHost(process.env.INEFFABLE_GATEWAY_ORIGIN ?? "http://127.0.0.1:8787")
const server = createServer(async (req, res) => {
  const observing = new AbortController()
  res.once("close", () => observing.abort())
  res.setHeader("cache-control", "no-store")
  res.setHeader("x-content-type-options", "nosniff")
  try {
    const url = new URL(req.url ?? "/", "http://localhost")
    const route = /^\/workbench\/v1\/(\w+)\/(\w+)$/.exec(url.pathname)
    if (!route || !host.recognizes(route[1], route[2])) throw new BadRequest(404)
    const [, namespace, method] = route
    if (req.method !== (namespace === "session" && method === "prompt" ? "POST" : "GET")) throw new BadRequest(405)
    const headers = new Headers()
    for (const key of ["authorization", "accept", "idempotency-key", "content-type", "x-tenant-id"]) {
      const value = req.headers[key]
      if (typeof value === "string") headers.set(key, value)
    }
    const input = await readInput(req, url)
    await host.dispatch(route[1], method, input, headers, observing.signal, async response => {
      res.statusCode = response.status
      for (const key of ["content-type", "content-disposition", "retry-after"]) {
        const value = response.headers.get(key)
        if (value) res.setHeader(key, value)
      }
      res.setHeader("x-accel-buffering", "no")
      res.flushHeaders()
      if (response.body) await pipeline(Readable.fromWeb(response.body), res, { signal: observing.signal })
      else res.end()
    })
  } catch (error) {
    if (res.headersSent || observing.signal.aborted) { res.destroy(); return }
    const code = (error as {code?: string}).code
    res.statusCode = error instanceof BadRequest ? error.status
      : code === "gateway/input-invalid" || code === "gateway/arguments-invalid" ? 400
      : code === "remote-access/denied" ? 403 : 502
    res.setHeader("content-type", "application/json")
    res.end(JSON.stringify({ error: res.statusCode === 502 ? "Workbench Gateway unavailable" : "Invalid workbench request" }))
    if (res.statusCode === 502) console.error("Workbench upstream failure", error instanceof Error ? error.name : "Error", code ?? "")
  }
})
server.listen(Number(process.env.WORKBENCH_HOST_PORT ?? 8790), process.env.WORKBENCH_HOST_BIND ?? "127.0.0.1")
server.on("close", () => { void host.dispose() })
