import { waitForSandboxPoll } from "@/features/workspace/api/sandbox-file-browser"
import { createApiError, requestApiJson } from "@/lib/api/base-client"
import { i18n } from "@/lib/i18n/i18n"
import { isWorkspaceResourceId, type WorkspaceFileReference } from "@/lib/workspace-file-reference"

type Receipt = {
  workspace_id: string
  object_id: string
  version_id: string
  path: string
  mime_type: string
}
type AttachmentStatus = { status: "pending" } | { status: "ready"; file: Receipt } | { status: "failed"; message: string }

export class SandboxAttachmentFailed extends Error {}

export async function attachSandboxFile({
  token, session, workspace, environment, path, operation, signal,
}: {
  token: string; session: string; workspace: string; environment: string;
  path: string; operation: string; signal: AbortSignal;
}): Promise<{ reference: WorkspaceFileReference; mime: string }> {
  const endpoint = `/gateway/v1/workspaces/${encodeURIComponent(workspace)}/attachments/from-sandbox`
  const options = { accessToken: token, expectedSessionId: session, workspaceId: workspace, signal }
  let status = await requestApiJson<AttachmentStatus>(endpoint, {
    ...options, method: "POST", body: { operation_id: operation, environment_id: environment, source_path: path },
  })
  const deadline = performance.now() + 30_000
  while (status.status === "pending" && performance.now() < deadline) {
    await waitForSandboxPoll(signal, 750)
    status = await requestApiJson<AttachmentStatus>(endpoint + "/" + encodeURIComponent(operation), options)
  }
  if (status.status === "pending") throw createApiError(i18n.t("fileAttachments.sandboxPending"))
  if (status.status === "failed") throw new SandboxAttachmentFailed(status.message)
  const file = status.file
  if (!file || file.workspace_id !== workspace || !isWorkspaceResourceId(file.object_id)
    || !isWorkspaceResourceId(file.version_id) || typeof file.path !== "string" || typeof file.mime_type !== "string") {
    throw createApiError(i18n.t("fileAttachments.failed"))
  }
  return {
    reference: { workspaceId: workspace, objectId: file.object_id, versionId: file.version_id, label: file.path.split("/").at(-1) || file.path },
    mime: file.mime_type,
  }
}
