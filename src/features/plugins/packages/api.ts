import { requestApiJson } from "@/lib/api/base-client"
import { supports, type TypedOperation } from "./typed"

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
export type Manifest = ({ api_version: 1 | 2; operations?: Record<string, ServiceOperation> } |
  { api_version: 3; runtime: "isolated-js@1"; operations: Record<string, TypedOperation> }) & {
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
  exports?: Record<string, Record<string, string>>
  delegation?: import("../delegation-plugin-api").DelegationPluginManifest
  channel?: { transport: string; endpoints?: { base: string } }
}
export function isPersonalPlugin(manifest: Manifest) {
  return manifest.publisher?.startsWith("personal.") === true
}

export type PackageVersion = { manifest: Manifest; digest: string }
export type Release = PackageVersion & { approved: boolean }
export type OfficialCatalog = {
  tag: string
  registry_digest: string
  max_install: number
  packages: PackageVersion[]
  runtime_supported: boolean
  runtime_issue?: string | null
  source: "github" | "bundled"
  warning?: string | null
}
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
export type Catalog = { admin: boolean; available: Release[]; installed: Installation[]; incompatible?: { installed: number; available: number } }
export type Bundle = { payload: string; signature: string }
export type Preview = Release & { revision: string | null; added_permissions: string[] }
export type Change = {
  action: "install" | "enable" | "disable" | "configure" | "rollback" | "uninstall" | "revoke" | "retire"
  id: string
  digest: string
  revision: string | null
  bundle?: Bundle
  official?: { registry_digest: string; dependencies: Array<{ id: string; digest: string }> }
  config?: Record<string, unknown>
  confirmed_permissions?: string[]
}
export type Receipt = {
  digest?: string | null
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
export const format = "?manifest_version=3"
export const catalogKey = (session: string) => ["package-catalog", session]
export const officialCatalogKey = (session: string) => ["official-packages", session]
export const receiptsKey = (session: string, id: string) => ["package-receipts", session, id]
export const packageUrl = (id: string) => packagesPath + "/" + encodeURIComponent(id)
export const pagePath = (id: string) => "/plugins?page=" + encodeURIComponent(id)
export const detailPath = (id: string) => "/plugins?plugin=" + encodeURIComponent("package:" + id)
export const officialPath = "/plugins?catalog=official"
export const officialDetailPath = (id: string) => "/plugins?plugin=" + encodeURIComponent("official:" + id)

export function serviceOperations(manifest: Manifest) {
  return manifest.api_version === 3 ? Object.entries(manifest.operations)
    : manifest.api_version === 2 ? Object.entries(manifest.operations ?? {}) : []
}

export function directoryOperations({ manifest, binding }: Installation) {
  if (manifest.api_version !== 2 || !binding || !manifest.slots.includes("page")) return []
  return Object.entries(manifest.operations ?? {}).filter(([, operation]) =>
    operation.surfaces.includes("page") && operation.input === "DirectoryRef" &&
    (operation.output === "FileCounts" || operation.output === "EmptyFileCheck") &&
    manifest.actions.includes(operation.handler))
}

export async function readCatalog(session: Session): Promise<Catalog> {
  const data = await requestApiJson<Catalog>(packagesPath + format, { ...session, cache: "no-store" })
  if (typeof data?.admin !== "boolean" || !Array.isArray(data.available) || !Array.isArray(data.installed)) {
    throw new TypeError()
  }
  const available = data.available.filter(row => supports(row?.manifest))
  const installed = data.installed.filter(row => supports(row?.manifest))
  return { ...data, available, installed, incompatible: {
    available: (data.incompatible?.available ?? 0) + data.available.length - available.length,
    installed: (data.incompatible?.installed ?? 0) + data.installed.length - installed.length,
  } }
}

export async function readOfficialCatalog(session: Session) {
  const data = await requestApiJson<OfficialCatalog>(packagesPath + "/official" + format, {
    ...session, cache: "no-store", signal: AbortSignal.timeout(60000),
  })
  if (!data || typeof data.tag !== "string" || typeof data.registry_digest !== "string" || !data.registry_digest ||
    !Number.isSafeInteger(data.max_install) || data.max_install < 1 ||
    typeof data.runtime_supported !== "boolean" || !["github", "bundled"].includes(data.source) ||
    (data.runtime_issue != null && typeof data.runtime_issue !== "string") ||
    !Array.isArray(data.packages)) throw new TypeError()
  const ids = new Set<string>()
  data.packages = data.packages.filter(row => supports(row?.manifest))
  for (const row of data.packages) {
    const manifest = row?.manifest
    if (!manifest || !row.digest || typeof row.digest !== "string" || ids.has(manifest.id) ||
      ![manifest.id, manifest.name, manifest.version, manifest.description, manifest.publisher].every(value => typeof value === "string") ||
      ![manifest.dependencies, manifest.permissions, manifest.actions, manifest.slots].every(values =>
        Array.isArray(values) && values.every(value => typeof value === "string"))) throw new TypeError()
    ids.add(manifest.id)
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
