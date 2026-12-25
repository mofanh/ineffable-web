import { isWorkspaceResourceId } from "@/lib/workspace-file-reference"

export type FileTarget =
  | { kind: "locations" }
  | { kind: "workspace"; workspace: string; path: string; cursor?: string }
  | { kind: "document"; workspace: string; object: string; version?: string }
  | { kind: "machine"; environment: string; path: string; directory: boolean }
  | { kind: "terminal"; environment: string; session: string }
  | { kind: "preview"; exposure: string }
  | { kind: "automation"; id: string }
  | { kind: "child"; conversation: string; agent: string }
  | { kind: "conversation"; conversation: string }
  | { kind: "machine-changes"; conversation: string; execution: string }
  | { kind: "compaction"; conversation: string; record: string }
  | { kind: "plan"; conversation: string; review: string }
  | { kind: "invalid" }

const root = "dsh-resource://"
const segment = encodeURIComponent

export function documentTarget(file: { workspaceId: string; objectId: string; versionId?: string | null }): FileTarget {
  return { kind: "document", workspace: file.workspaceId, object: file.objectId, version: file.versionId ?? undefined }
}

export function fileAddress(target: FileTarget): string {
  switch (target.kind) {
    case "locations": return "sidebar://files"
    case "terminal": return root + "terminal/" + target.environment + "/" + target.session
    case "automation": return root + "automation/" + segment(target.id)
    case "preview": return root + "preview/" + target.exposure
    case "conversation": return root + "conversation/" + segment(target.conversation)
    case "child": return root + "child/" + target.conversation + "/" + target.agent
    case "machine-changes": return root + "machine-changes/" + target.conversation + "/" + target.execution
    case "compaction": return root + "compaction/" + target.conversation + "/" + target.record
    case "plan": return root + "plan/" + target.conversation + "/" + target.review
    case "document": return root + "workspace-file/" + target.workspace + "/" + target.object + (target.version ? "/" + target.version : "")
    case "machine": return target.directory
      ? root + "files/machine/" + segment(target.environment) + "?" + new URLSearchParams({ path: target.path })
      : root + "sandbox-file/" + segment(target.environment) + "/" + segment(target.path)
    case "workspace": {
      const query = new URLSearchParams()
      if (target.path) query.set("path", target.path)
      if (target.cursor) query.set("cursor", target.cursor)
      return root + "files/workspace/" + target.workspace + (query.size ? "?" + query : "")
    }
    case "invalid": return root + "files/invalid"
  }
}

export function targetOf(address: string): FileTarget {
  if (address === "sidebar://files") return { kind: "locations" }
  try {
    const url = new URL(address)
    if (url.protocol !== "dsh-resource:" || url.username || url.password || url.port || url.hash) return { kind: "invalid" }
    const parts = url.pathname.slice(1).split("/").map(decodeURIComponent)
    if (url.host === "files" && parts[0] === "workspace" && parts.length === 2 && isWorkspaceResourceId(parts[1])) {
      return { kind: "workspace", workspace: parts[1], path: url.searchParams.get("path") || "", cursor: url.searchParams.get("cursor") || undefined }
    }
    const directory = url.host === "files" && parts[0] === "machine"
    if (parts.length === 2 && (directory || url.host === "sandbox-file")) {
      const [environment, path, extra] = directory ? [parts[1], url.searchParams.get("path")] : parts
      if (environment && environment.length <= 256 && path && path.length <= 4096 && !path.includes("\0") && extra === undefined)
        return { kind: "machine", environment, path, directory }
    }
    if (url.host === "conversation" && parts.length === 1 && isWorkspaceResourceId(parts[0]) && !url.search)
      return { kind: "conversation", conversation: parts[0] }
    if (url.host === "automation" && parts.length === 1 && isWorkspaceResourceId(parts[0]) && !url.search)
      return { kind: "automation", id: parts[0] }
    if (url.host === "preview" && parts.length === 1 && isWorkspaceResourceId(parts[0]) && !url.search)
      return { kind: "preview", exposure: parts[0] }
    if (parts.length === 2 && parts.every(isWorkspaceResourceId)) {
      if (url.host === "terminal") return { kind: "terminal", environment: parts[0], session: parts[1] }
      if (url.host === "child") return { kind: "child", conversation: parts[0], agent: parts[1] }
      if (url.host === "machine-changes" && !url.search) return { kind: "machine-changes", conversation: parts[0], execution: parts[1] }
      if (url.host === "compaction" && !url.search) return { kind: "compaction", conversation: parts[0], record: parts[1] }
      if (url.host === "plan" && !url.search) return { kind: "plan", conversation: parts[0], review: parts[1] }
    }
    if (url.host === "workspace-file" && (parts.length === 2 || parts.length === 3) && parts.every(isWorkspaceResourceId))
      return { kind: "document", workspace: parts[0], object: parts[1], version: parts[2] }
  } catch { /* Malformed saved tab. */ }
  return { kind: "invalid" }
}
