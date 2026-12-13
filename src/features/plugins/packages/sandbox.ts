import { serviceOperations, type Installation } from "./api"

type Submission = { action: string; label: string; input: "files" | "text" | "none" }
export type PackageView = {
  api_version: 1
  title: string
  body: string
  submit?: Submission
  panel?: string
  notification?: string
  connection?: { fields: ("encrypt_key" | "verification_token")[] }
}

const validText = (value: unknown, limit: number): value is string =>
  typeof value === "string" && value.length <= limit
const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value)

// Keep only text and one explicitly declared action. In particular, never
// spread a package-supplied object into React props or use it as a URL.
function validateView(value: unknown, installation: Installation): PackageView | null {
  const { slots, permissions, actions } = installation.manifest
  if (!record(value) || value.api_version !== 1 || !validText(value.title, 100) ||
    !value.title.trim() || !validText(value.body, 131072)) return null
  const view: PackageView = { api_version: 1, title: value.title, body: value.body.length > 8192 ? value.body.slice(0, 8192) + "…" : value.body }
  if (slots.includes("panel") && validText(value.panel, 256)) view.panel = value.panel
  if (slots.includes("notification") && validText(value.notification, 256)) view.notification = value.notification
  if (permissions.includes("channels.adapter") && record(value.connection)) {
    const fields = value.connection.fields
    if (!Array.isArray(fields) || fields.length > 2 ||
      fields.some(key => key !== "encrypt_key" && key !== "verification_token")) return null
    view.connection = { fields: [...new Set(fields)] }
  }
  const submit = value.submit
  if (submit != null) {
    if (!slots.includes("page") || !record(submit) || !validText(submit.action, 100) ||
      !actions.includes(submit.action) || !validText(submit.label, 100) || !submit.label.trim() ||
      serviceOperations(installation.manifest).some(([id, op]) => id === submit.action || op.handler === submit.action) ||
      (submit.input !== "text" && submit.input !== "files" && submit.input !== "none") ||
      (submit.input === "files" && !permissions.includes("files.metadata"))) return null
    view.submit = { action: submit.action, label: submit.label, input: submit.input }
  }
  return view
}

// This is a fixed host program in a sandboxed, opaque origin. Package source
// travels over a private port and runs only in a dedicated, disposable worker.
// The worker inherits the frame CSP. It has no page, credentials or host RPC.
const runner = `<!doctype html><meta http-equiv="Content-Security-Policy"
  content="default-src 'none'; script-src 'unsafe-inline'; worker-src blob:; connect-src 'none'; base-uri 'none'; form-action 'none'">
<script>
  addEventListener("message", event => {
    if (event.source !== parent || !event.ports[0]) return
    const reply = event.ports[0]
    const code = '"use strict";\\n' +
      'for (const key of ["Worker","SharedWorker","BroadcastChannel"]) Object.defineProperty(self,key,{value:undefined});\\n' +
      'const respond = postMessage.bind(self), serialize = JSON.stringify;\\n' +
      'onmessage = ({data}) => respond(serialize((\\n' + event.data.source + '\\n)(data)))'
    const url = URL.createObjectURL(new Blob([code], {type: "text/javascript"}))
    const worker = new Worker(url)
    const finish = text => {
      worker.terminate()
      URL.revokeObjectURL(url)
      reply.postMessage(typeof text === "string" && text.length <= 262144 ? text : null)
      reply.close()
    }
    worker.onmessage = e => finish(e.data)
    worker.onerror = e => { e.preventDefault(); finish(null) }
    worker.onmessageerror = () => finish(null)
    worker.postMessage(event.data.state)
    addEventListener("pagehide", () => worker.terminate(), {once:true})
  }, {once:true})
</script>`

export function renderPackage(
  source: string, installation: Installation, locale: string, result: unknown, signal: AbortSignal,
): Promise<PackageView | null> {
  if (signal.aborted || !source || source.length > 512 * 1024) return Promise.resolve(null)
  return new Promise(resolve => {
    const frame = document.createElement("iframe")
    frame.hidden = true
    frame.setAttribute("sandbox", "allow-scripts")
    frame.referrerPolicy = "no-referrer"
    frame.srcdoc = runner
    const { port1, port2 } = new MessageChannel()
    const dispose = (view: PackageView | null) => {
      window.clearTimeout(timer)
      signal.removeEventListener("abort", abort)
      frame.onload = null
      frame.remove()
      port1.close()
      port2.close()
      resolve(view)
    }
    const abort = () => dispose(null)
    const timer = window.setTimeout(abort, 3000)
    signal.addEventListener("abort", abort, { once: true })
    port1.onmessage = event => {
      try { dispose(validateView(JSON.parse(event.data), installation)) } catch { abort() }
    }
    port1.onmessageerror = abort
    frame.onload = () => {
      const state = { locale, result, config: installation.config }
      frame.contentWindow?.postMessage({ source, state }, "*", [port2])
    }
    document.body.append(frame)
  })
}
