import { requestApiJson } from "@/lib/api/base-client"

export type WorkbenchView = {
  id: string
  name: string
  source: "background_tasks" | "subagents" | "task_mailboxes"
}
export type ServiceOperation = {
  title: string
  description: string
  input: "DirectoryRef"
  output: "FileCounts" | "EmptyFileCheck"
  handler: string
  bindings: Record<string, { import: string; argument: string }>
  surfaces: ("page" | "tool")[]
}
export type Manifest = {
  api_version: 1 | 2
  id: string
  publisher: string
  name: string
  version: string
  description: string
  dependencies: string[]
  workbench_views?: WorkbenchView[]
  permissions: string[]
  slots: string[]
  actions: string[]
  imports?: Record<string, { from: string; service: string; method: string }>
  operations?: Record<string, ServiceOperation>
  exports?: Record<string, Record<string, string>>
  delegation?: import("../delegation-plugin-api").DelegationPluginManifest
  channel?: { transport: string; endpoints?: { base: string } }
}
export type Release = { manifest: Manifest; digest: string; approved: boolean }
export type Installation = Release & {
  // Assigned only by the Gateway for host-distributed, immutable packages.
  builtin?: string
  binding?: string | null
  revision: string
  enabled: boolean
  active: boolean
  config: Record<string, unknown>
  previous_digest: string | null
  issue: string | null
}
export type Catalog = { admin: boolean; available: Release[]; installed: Installation[] }
export type Bundle = { payload: string; signature: string }
export type Preview = Release & { revision: string | null; added_permissions: string[] }
export type Change = {
  action: "install" | "enable" | "disable" | "configure" | "rollback" | "uninstall" | "revoke"
  id: string
  digest: string
  revision: string | null
  bundle?: Bundle
  config?: Record<string, unknown>
}
export type Receipt = {
  operation_id: string
  plugin_id: string
  binding?: string | null
  steps?: Array<{ provider: string; version: string; operation: string; elapsed_ms: number; valid: boolean }>
  action: string
  revision: string | null
  status: "running" | "interrupted" | "succeeded" | "failed"
  result: unknown
  created_at: string
}
export type Session = { accessToken: string; expectedSessionId: string }
export const packagesPath = "/gateway/v1/plugins/packages"
export const catalogKey = (session: string) => ["package-catalog", session]
export const receiptsKey = (session: string, id: string) => ["package-receipts", session, id]
export const packageUrl = (id: string) => packagesPath + "/" + encodeURIComponent(id)
export const pagePath = (id: string) => "/plugins?page=" + encodeURIComponent(id)
export const detailPath = (id: string) => "/plugins?plugin=" + encodeURIComponent("package:" + id)

export function serviceOperations(manifest: Manifest) {
  return manifest.api_version === 2 ? Object.entries(manifest.operations ?? {}) : []
}

export function directoryOperations({ manifest, binding }: Installation) {
  if (!binding || !manifest.slots.includes("page")) return []
  return serviceOperations(manifest).filter(([, operation]) =>
    operation.surfaces.includes("page") && operation.input === "DirectoryRef" &&
    (operation.output === "FileCounts" || operation.output === "EmptyFileCheck") &&
    manifest.actions.includes(operation.handler))
}

export async function readCatalog(session: Session) {
  const data = await requestApiJson<Catalog>(packagesPath, { ...session, cache: "no-store" })
  if (typeof data?.admin !== "boolean" || !Array.isArray(data.available) || !Array.isArray(data.installed)) {
    throw new TypeError()
  }
  return data
}

// This identifier is also used on plain HTTP development hosts without randomUUID.
export function operationId() {
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  bytes[6] = (bytes[6] & 15) | 64
  bytes[8] = (bytes[8] & 63) | 128
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("")
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-")
}
