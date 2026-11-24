import { isWorkspaceResourceId } from "@/lib/workspace-file-reference"

export type FileTarget =
  | { kind: "locations" }
  | { kind: "workspace"; workspace: string; path: string; cursor?: string }
  | { kind: "document"; workspace: string; object: string; version?: string }
  | { kind: "machine"; environment: string; path: string; directory: boolean }
  | { kind: "terminal"; environment: string; session: string }
  | { kind: "child"; conversation: string; agent: string }
  | { kind: "invalid" }

const root = "dsh-resource://"
const segment = encodeURIComponent

export function fileTarget(pathname: string, search: string): FileTarget | null {
  const query = new URLSearchParams(search)
  if (pathname === "/files") return { kind: "locations" }
  const machine = pathname.match(/^\/files\/machines\/([^/]+)$/)
  if (machine) {
    try {
      const environment = decodeURIComponent(machine[1])
      const path = query.get("path") || "."
      if (!environment || environment.length > 256 || path.length > 4096 || path.includes("\0")) return { kind: "invalid" }
      return { kind: "machine", environment, path, directory: query.get("view") !== "file" }
    } catch { return { kind: "invalid" } }
  }
  const online = pathname.match(/^\/workspace\/([^/]+)\/objects(?:\/([^/]+))?\/?$/)
  if (!online) return null
  if (!isWorkspaceResourceId(online[1])) return { kind: "invalid" }
  const workspace = online[1].toLowerCase()
  const versions = query.getAll("version")
  if (!online[2]) return versions.length ? { kind: "invalid" } : { kind: "workspace", workspace, path: query.get("path") || "", cursor: query.get("cursor") || undefined }
  if (!isWorkspaceResourceId(online[2]) || versions.length > 1 || (versions.length && !isWorkspaceResourceId(versions[0]))) return { kind: "invalid" }
  return { kind: "document", workspace, object: online[2].toLowerCase(), version: versions[0]?.toLowerCase() }
}

export function filePath(target: FileTarget): string {
  if (target.kind === "terminal" || target.kind === "child") return "/chat"
  if (target.kind === "locations") return "/files"
  if (target.kind === "invalid") return "/files?unavailable=1"
  if (target.kind === "machine") {
    const params = new URLSearchParams({ path: target.path })
    if (!target.directory) params.set("view", "file")
    return "/files/machines/" + segment(target.environment) + "?" + params
  }
  const base = "/workspace/" + target.workspace + "/objects"
  if (target.kind === "document") return base + "/" + target.object + (target.version ? "?version=" + target.version : "")
  const params = new URLSearchParams()
  if (target.path) params.set("path", target.path)
  if (target.cursor) params.set("cursor", target.cursor)
  return base + (params.size ? "?" + params : "")
}

export function fileAddress(target: FileTarget): string {
  if (target.kind === "terminal") return root + "terminal/" + target.environment + "/" + target.session
  if (target.kind === "child") return root + "child/" + target.conversation + "/" + target.agent
  if (target.kind === "document") return root + "workspace-file/" + target.workspace + "/" + target.object + (target.version ? "/" + target.version : "")
  if (target.kind === "machine" && !target.directory) return root + "sandbox-file/" + segment(target.environment) + "/" + segment(target.path)
  return root + "files/" + segment(filePath(target))
}

export function targetOf(address: string): FileTarget {
  if (address === "sidebar://files") return { kind: "locations" }
  try {
    const url = new URL(address)
    if (url.protocol !== "dsh-resource:") return { kind: "invalid" }
    const parts = url.pathname.slice(1).split("/")
    if (parts.length === 2 && parts.every(isWorkspaceResourceId)) {
      if (url.host === "terminal") return {kind:"terminal", environment:parts[0],session:parts[1]}
      if (url.host === "child") return {kind:"child",conversation:parts[0],agent:parts[1]}
    }
    if (url.host === "workspace-file" && (parts.length === 2 || parts.length === 3))
      return fileTarget("/workspace/" + parts[0] + "/objects/" + parts[1], parts[2] ? "?version=" + parts[2] : "") || { kind: "invalid" }
    if (url.host === "sandbox-file" && parts.length === 2)
      return { kind: "machine", environment: decodeURIComponent(parts[0]), path: decodeURIComponent(parts[1]), directory: false }
    if (url.host === "files" && parts.length === 1) {
      const route = new URL(decodeURIComponent(parts[0]), "https://ineffable.invalid")
      if (route.origin === "https://ineffable.invalid" && !route.searchParams.has("unavailable")) return fileTarget(route.pathname, route.search) || { kind: "invalid" }
    }
  } catch { /* Invalid saved or shared address. */ }
  return { kind: "invalid" }
}
