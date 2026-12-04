import type { ToolCallView } from "@/features/chat/chat-pane-state"
import { parseLeadingJsonObject } from "../model/leading-json-object.ts"
import { isWorkspaceResourceId } from "../../../lib/workspace-file-reference.ts"

export const WORKSPACE_WEB_PLUGIN_ID = "ineffable.web.workspace"

export type WorkspaceArtifactReference = {
  artifactId: string
  workspaceId: string
  objectId: string
  versionId: string | null
  path: string
  mimeType: string
  sizeBytes: number | null
  writeBase: NonNullable<ToolCallView["workspaceChanges"]>[number]["writeBase"]
  source: string
}

type JsonObject = Record<string, unknown>

function objectValue(value: unknown): JsonObject | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as JsonObject)
    : null
}

function stringValue(value: unknown) {
  return typeof value === "string" ? value.trim() : ""
}

function numberValue(value: unknown) {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? value
    : null
}

function workspaceReference(workspaceId: unknown, objectId: unknown, versionId: unknown) {
  if (!isWorkspaceResourceId(workspaceId) || !isWorkspaceResourceId(objectId)) return null
  if (versionId != null && !isWorkspaceResourceId(versionId)) return null
  return { workspaceId, objectId, versionId, pinned: Boolean(versionId) }
}

/** For a known Workspace file operation, use the recorded object or a committed write. */
export function workspaceToolFileReference(operation: string, tool: ToolCallView, result: JsonObject | null) {
  const isStat = operation === "workspace.stat"
  if (!isStat && operation !== "workspace.read" && operation !== "workspace.write" && operation !== "workspace.edit") return null
  const changes = tool.workspaceChanges
  if (changes?.length) {
    const [change] = changes
    if (changes.length !== 1 || change.action !== "write_file" || !change.path) return null
    return workspaceReference(change.workspaceId, change.objectId, change.versionId)
  }
  const object = objectValue(result?.object)
  const versionId = isStat ? object?.current_version_id : result?.version_id
  if (object?.kind !== "file" || !stringValue(object.path) || !isWorkspaceResourceId(versionId)) return null
  return workspaceReference(object.workspace_id, object.id, versionId)
}

function inferredMimeType(path: string) {
  const extension = path.split(".").at(-1)?.toLowerCase()
  if (extension === "md" || extension === "markdown") return "text/markdown"
  if (["ts", "tsx", "js", "jsx", "rs", "py", "sh", "sql"].includes(extension ?? "")) {
    return "text/plain"
  }
  if (extension === "json") return "application/json"
  if (["png", "jpg", "jpeg", "gif", "webp", "svg"].includes(extension ?? "")) {
    return extension === "svg" ? "image/svg+xml" : `image/${extension === "jpg" ? "jpeg" : extension}`
  }
  return "application/octet-stream"
}

export function extractWorkspaceArtifacts(tool: ToolCallView): WorkspaceArtifactReference[] {
  if (tool.status !== "succeeded" || !tool.workspaceChanges?.length) return []
  // Older tool output can supply presentation details for an independently confirmed write.
  const parsed = parseLeadingJsonObject(tool.output)
  const result = objectValue(parsed?.result) ?? parsed
  const object = objectValue(result?.object) ?? result
  return tool.workspaceChanges.flatMap(change => {
    if (change.action !== "write_file" || !change.path) return []
    const { workspaceId, objectId, versionId, path, writeBase } = change
    const matches = versionId && stringValue(object?.workspace_id ?? result?.workspace_id) === workspaceId &&
      stringValue(result?.object_id ?? object?.id) === objectId &&
      stringValue(result?.version_id ?? object?.current_version_id) === versionId
    return [{
      artifactId: `${workspaceId}:${objectId}:${versionId ?? "current"}`, workspaceId, objectId,
      versionId, path, writeBase, source: tool.name,
      mimeType: (matches && stringValue(result?.mime_type ?? object?.mime_type)) || inferredMimeType(path),
      sizeBytes: matches ? numberValue(result?.size_bytes ?? object?.size_bytes) : null,
    }]
  })
}

/** An older structured result may identify a file without proving who wrote it. */
export function workspaceResultReference(tool: ToolCallView) {
  if (tool.status !== "succeeded" || tool.workspaceChanges?.length || !tool.output || tool.output.length > 64 * 1024) return null
  const parsed = parseLeadingJsonObject(tool.output)
  const result = objectValue(parsed?.result) ?? parsed
  const object = objectValue(result?.object) ?? result
  if (!stringValue(object?.path ?? result?.path)) return null
  return workspaceReference(
    object?.workspace_id ?? result?.workspace_id,
    result?.object_id ?? object?.id,
    result?.version_id ?? object?.current_version_id,
  )
}
