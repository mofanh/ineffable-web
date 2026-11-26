import { createApiError, parseApiRequestError, requestApi } from "@/lib/api/base-client"
import type { WorkspaceFileReference } from "@/lib/workspace-file-reference"
import { workspaceFileCapabilities } from "../model/file-capabilities"
import { getWorkspaceObjectVersionContent, statWorkspaceObject } from "./workspace-api"

async function describeVersion(accessToken: string, file: WorkspaceFileReference, signal: AbortSignal) {
  const { workspaceId, objectId, versionId } = file
  const { object, version } = await statWorkspaceObject(accessToken, objectId, { workspaceId, versionId, signal })
  if (object.workspace_id !== workspaceId || object.id !== objectId || object.kind !== "file" ||
      version?.id !== versionId || version.object_id !== objectId) {
    throw createApiError("workspace_reference_unavailable", 404)
  }
  return { object: { ...object, mime_type: version.mime_type }, version }
}

type VersionDescriptor = Awaited<ReturnType<typeof describeVersion>>
export type PinnedWorkspaceDocument = VersionDescriptor & (
  | { kind: "text"; content: string }
  | { kind: "download" | "image" }
)

export async function readPinnedWorkspaceDocument(
  accessToken: string, file: WorkspaceFileReference, signal: AbortSignal, previous?: PinnedWorkspaceDocument,
): Promise<PinnedWorkspaceDocument> {
  const descriptor = await describeVersion(accessToken, file, signal)
  const { object, version } = descriptor
  if (["image/png", "image/jpeg", "image/webp"].includes(version.mime_type)) return { ...descriptor, kind: "image" }
  if (version.size_bytes > 1024 * 1024 || !workspaceFileCapabilities(object).text) return { ...descriptor, kind: "download" }
  if (previous?.kind === "text" && previous.version.id === version.id) {
    return { ...descriptor, kind: "text", content: previous.content }
  }
  const body = await getWorkspaceObjectVersionContent(accessToken, file.workspaceId, version.id, signal)
  if (body.object.workspace_id !== file.workspaceId || body.object.id !== file.objectId ||
      body.version.id !== version.id || body.version.object_id !== file.objectId) {
    throw createApiError("workspace_reference_unavailable", 404)
  }
  return { ...descriptor, kind: "text", content: body.content }
}

export async function readPinnedWorkspaceBytes(accessToken: string, file: WorkspaceFileReference, signal: AbortSignal) {
  const { version } = await describeVersion(accessToken, file, signal)
  const response = await requestApi(`/gateway/v1/workspace-object-versions/${encodeURIComponent(version.id)}/raw`, {
    accessToken, workspaceId: file.workspaceId, signal,
  })
  if (!response.ok) throw await parseApiRequestError(response)
  return response.blob()
}
