import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { createServer } from "vite"

const cacheDir = mkdtempSync(join(tmpdir(), "ineffable-chat-qa-"))
let server
try {
  // Load the same pinned DSH module aliases as the production application.
  server = await createServer({ cacheDir, server: { middlewareMode: true, watch: null, hmr: false, ws: false } })
  await server.ssrLoadModule("/scripts/check-chat-web-integration.mjs")
} finally {
  await server?.close()
  rmSync(cacheDir, { recursive: true, force: true })
}
