import { requestApiJson } from "@/lib/api/base-client"

export type WorkbenchView = {
  id: string
  name: string
  source: "background_tasks" | "subagents" | "task_mailboxes"
}
export type Manifest = {
  api_version: 1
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
  delegation?: import("../delegation-plugin-api").DelegationPluginManifest
  channel?: { transport: string; endpoints?: { base: string } }
}
export type Release = { manifest: Manifest; digest: string; approved: boolean }
export type Installation = Release & {
  // Assigned only by the Gateway for host-distributed, immutable packages.
  builtin?: string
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
