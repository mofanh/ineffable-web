import { createApiError, parseApiRequestError, requestApi } from "@/lib/api/base-client"
import { normalizeAppError } from "@/lib/app/api-errors"
import type { WorkspaceFileReference } from "@/lib/workspace-file-reference"
import { canPreviewWorkspaceText } from "../model/file-capabilities"
import { getWorkspaceObjectVersionContent, statWorkspaceObject } from "./workspace-api"

export async function readWorkspaceVersionText(
  accessToken: string,
  { workspaceId, objectId, versionId }: Pick<WorkspaceFileReference, "workspaceId" | "objectId" | "versionId">,
  signal?: AbortSignal,
) {
  const body = await getWorkspaceObjectVersionContent(accessToken, workspaceId, versionId, signal).catch(cause => {
    // Gateway reports invalid UTF-8 as a bad request from this exact-version endpoint.
    if (normalizeAppError(cause).status === 400) return null
    throw cause
  })
  if (!body) return null
  if (body.object?.workspace_id !== workspaceId || body.object.id !== objectId ||
      body.version?.id !== versionId || body.version.object_id !== objectId) {
    throw createApiError("workspace_reference_unavailable", 404)
  }
  return body.content.includes("\0") ? null : body
}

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
  if (!canPreviewWorkspaceText(object, version.size_bytes)) return { ...descriptor, kind: "download" }
  if (previous?.kind === "text" && previous.version.id === version.id) {
    return { ...descriptor, kind: "text", content: previous.content }
  }
  const body = await readWorkspaceVersionText(accessToken, file, signal)
  return body ? { ...descriptor, kind: "text", content: body.content } : { ...descriptor, kind: "download" }
}

export async function readPinnedWorkspaceBytes(accessToken: string, file: WorkspaceFileReference, signal: AbortSignal) {
  const { version } = await describeVersion(accessToken, file, signal)
  const response = await requestApi(`/gateway/v1/workspace-object-versions/${encodeURIComponent(version.id)}/raw`, {
    accessToken, workspaceId: file.workspaceId, signal,
  })
  if (!response.ok) throw await parseApiRequestError(response)
  return response.blob()
}
