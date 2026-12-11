import { useLayoutEffect, useMemo, useReducer } from "react"
import { useTranslation } from "react-i18next"
import { createApiError, parseApiRequestError, requestApi } from "@/lib/api/base-client"
import { normalizeAppError } from "@/lib/app/api-errors"
import { dispatchWorkspaceObjectsChanged } from "@/lib/workspace-events"
import { isWorkspaceResourceId, type WorkspaceFileReference } from "@/lib/workspace-file-reference"
import { createAttachmentId } from "./attachment-id"

const maxBytes = 32 * 1024 * 1024
const maxUploads = 4

type Upload = { id: string; file: File; controller?: AbortController; error?: string }

export function useFileAttachments({ scope, token, session, workspace, selection, accept }: {
  scope: string
  token: string | null
  session: string | null
  workspace?: string
  selection: () => { sessionId: string | null; version: number }
  accept(file: WorkspaceFileReference): void
}) {
  const { t } = useTranslation()
  const batch = useMemo(() => ({ scope, items: new Map<string, Upload>(), closed: false }), [scope])
  const [, repaint] = useReducer((current: number) => current + 1, 0)
  useLayoutEffect(() => {
    batch.closed = false
    return () => {
      batch.closed = true
      for (const item of batch.items.values()) item.controller?.abort()
      batch.items.clear()
    }
  }, [batch])

  async function upload(item: Upload) {
    if (!token || !session || !workspace || batch.closed) return
    if (item.file.size > maxBytes) {
      item.error = t("fileAttachments.limit")
      return
    }
    const owner = selection()
    const controller = new AbortController()
    item.controller = controller
    item.error = undefined
    const ownsSelection = () => {
      const current = selection()
      return !controller.signal.aborted && !batch.closed && current.sessionId === owner.sessionId && current.version === owner.version
    }
    repaint()
    try {
      const path = `/gateway/v1/workspaces/${encodeURIComponent(workspace)}/attachments?${new URLSearchParams({ name: item.file.name })}`
      const response = await requestApi(path, {
        method: "POST", accessToken: token, expectedSessionId: session, workspaceId: workspace, body: item.file,
        signal: controller.signal, headers: { "Content-Type": "application/octet-stream" },
      })
      if (!response.ok) throw await parseApiRequestError(response)
      const { file } = await response.json() as { file?: WorkspaceFileReference }
      if (!ownsSelection()) return
      if (!file || file.workspaceId !== workspace || !isWorkspaceResourceId(file.objectId)
        || !isWorkspaceResourceId(file.versionId) || typeof file.label !== "string") throw createApiError(t("fileAttachments.failed"))
      dispatchWorkspaceObjectsChanged({ workspaceId: workspace, objectId: file.objectId, versionId: file.versionId, action: "create_file", source: "user" })
      accept(file)
      batch.items.delete(item.id)
    } catch (cause) {
      if (ownsSelection()) item.error = normalizeAppError(cause, { fallbackMessage: t("fileAttachments.failed") }).message
    } finally {
      if (!batch.closed) repaint()
    }
  }

  return {
    enabled: !!token && !!session && !!workspace && batch.items.size < maxUploads,
    items: [...batch.items.values()],
    empty: () => batch.items.size === 0,
    add(files: File[]) {
      for (const file of files.slice(0, maxUploads - batch.items.size)) {
        const item = { id: `${batch.scope}/${createAttachmentId()}`, file }
        batch.items.set(item.id, item)
        void upload(item)
      }
      repaint()
    },
    remove(id: string) {
      batch.items.get(id)?.controller?.abort()
      batch.items.delete(id)
      repaint()
    },
    retry: upload,
  }
}
