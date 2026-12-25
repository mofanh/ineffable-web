import { useLayoutEffect, useMemo, useReducer } from "react"
import { useTranslation } from "react-i18next"
import { createApiError, parseApiRequestError, requestApi } from "@/lib/api/base-client"
import { normalizeAppError } from "@/lib/app/api-errors"
import { dispatchWorkspaceObjectsChanged } from "@/lib/workspace-events"
import { isWorkspaceResourceId, type WorkspaceFileReference } from "@/lib/workspace-file-reference"
import { createAttachmentId } from "./attachment-id"

const maxBytes = 32 * 1024 * 1024
const concurrency = 4
const maxFiles = 16

type Upload = {
  id: string
  file: File
  status: "queued" | "uploading" | "error"
  error?: string
  reference?: WorkspaceFileReference
}
type Batch = { scope: string; regularGeneration: number | null; conversation: string | null; items: Map<string, Upload>; rejected: number }

function removeBatch(queue: { pending: Map<string, unknown>; active: Map<string, AbortController>; batches: Map<string, Batch> }, batch: Batch) {
  for (const id of batch.items.keys()) {
    queue.pending.delete(id)
    queue.active.get(id)?.abort()
  }
  batch.items.clear()
  queue.batches.delete(batch.scope)
}

export function useFileAttachments({ scope, conversation, draftGeneration, token, session, workspace, selection, accept }: {
  scope: string
  conversation: string | null
  draftGeneration: number | null
  token: string | null
  session: string | null
  workspace?: string
  selection: () => { sessionId: string | null }
  accept(file: WorkspaceFileReference): void
}) {
  const { t } = useTranslation()
  const queue = useMemo(() => ({
    session, batches: new Map<string, Batch>(),
    pending: new Map<string, (controller: AbortController) => Promise<void>>(),
    active: new Map<string, AbortController>(),
    closed: false,
  }), [session])
  const [, repaint] = useReducer((current: number) => current + 1, 0)
  useLayoutEffect(() => {
    queue.closed = false
    const close = () => {
      queue.closed = true
      for (const batch of queue.batches.values()) removeBatch(queue, batch)
    }
    const denied = (event: Event) => {
      const { session, conversation } = (event as CustomEvent<{session: string; conversation: string}>).detail
      if (session !== queue.session) return
      for (const batch of queue.batches.values()) {
        if (batch.conversation === conversation) removeBatch(queue, batch)
      }
      repaint()
    }
    const ended = (event: Event) => {
      if ((event as CustomEvent<string>).detail === queue.session) {
        close()
        repaint()
      }
    }
    window.addEventListener("ineffable:conversation-denied", denied)
    window.addEventListener("ineffable:session-ended", ended)
    return () => {
      window.removeEventListener("ineffable:conversation-denied", denied)
      window.removeEventListener("ineffable:session-ended", ended)
      close()
    }
  }, [queue])
  useLayoutEffect(() => {
    for (const batch of queue.batches.values()) {
      if (batch.conversation === null && draftGeneration !== null &&
          batch.regularGeneration !== null && batch.regularGeneration < draftGeneration) removeBatch(queue, batch)
    }
  }, [queue, draftGeneration])

  function pump() {
    while (!queue.closed && queue.active.size < concurrency && queue.pending.size) {
      const [id, start] = queue.pending.entries().next().value!
      queue.pending.delete(id)
      const controller = new AbortController()
      queue.active.set(id, controller)
      void start(controller).finally(() => {
        queue.active.delete(id)
        if (!queue.closed) {
          repaint()
          pump()
        }
      })
    }
  }

  function enqueue(batch: Batch, item: Upload) {
    if (!token || !session || !workspace || queue.closed) return
    if (item.file.size > maxBytes) {
      item.status = "error"
      item.error = t("fileAttachments.limit")
      return
    }
    item.status = "queued"
    item.error = undefined
    queue.pending.set(item.id, async controller => {
      const ownsUpload = () => !controller.signal.aborted && !queue.closed &&
        selection().sessionId === session && batch.items.get(item.id) === item
      if (!ownsUpload()) return
      item.status = "uploading"
      repaint()
      try {
        if (!item.reference) {
          const path = `/gateway/v1/workspaces/${encodeURIComponent(workspace)}/attachments?${new URLSearchParams({ name: item.file.name })}`
          const response = await requestApi(path, {
            method: "POST", accessToken: token, expectedSessionId: session, workspaceId: workspace, body: item.file,
            signal: controller.signal, headers: { "Content-Type": "application/octet-stream" },
          })
          if (!response.ok) throw await parseApiRequestError(response)
          const { file } = await response.json() as { file?: WorkspaceFileReference }
          if (!ownsUpload()) return
          if (!file || file.workspaceId !== workspace || !isWorkspaceResourceId(file.objectId) ||
              !isWorkspaceResourceId(file.versionId) || typeof file.label !== "string") throw createApiError(t("fileAttachments.failed"))
          item.reference = file
          dispatchWorkspaceObjectsChanged({ workspaceId: workspace, objectId: file.objectId, versionId: file.versionId, action: "create_file", source: "user" })
        }
        accept(item.reference)
        batch.items.delete(item.id)
        if (!batch.items.size && !batch.rejected) queue.batches.delete(batch.scope)
      } catch (cause) {
        if (ownsUpload()) {
          item.status = "error"
          item.error = normalizeAppError(cause, { fallbackMessage: t("fileAttachments.failed") }).message
        }
      }
    })
  }

  const currentBatch = queue.batches.get(scope)
  return {
    enabled: Boolean(token && session && workspace && !queue.closed),
    items: [...(currentBatch?.items.values() ?? [])],
    rejected: currentBatch?.rejected ?? 0,
    empty: () => !queue.batches.get(scope)?.items.size,
    moveTo(nextScope: string, id: string) {
      const batch = queue.batches.get(scope)
      if (!batch || batch.conversation || queue.batches.has(nextScope)) return
      queue.batches.delete(scope)
      batch.scope = nextScope
      batch.conversation = id
      queue.batches.set(nextScope, batch)
    },
    add(files: File[]) {
      if (!token || !workspace || !session || queue.closed || selection().sessionId !== session || !files.length) return
      const batch = queue.batches.get(scope) ?? { scope, conversation, regularGeneration: draftGeneration, items: new Map<string, Upload>(), rejected: 0 }
      queue.batches.set(scope, batch)
      const retained = Array.from(queue.batches.values()).reduce((count, other) => count + other.items.size, 0)
      const admitted = files.slice(0, Math.max(0, maxFiles - retained))
      batch.rejected = files.length - admitted.length
      for (const file of admitted) {
        const item: Upload = { id: createAttachmentId(), file, status: "queued" }
        batch.items.set(item.id, item)
        enqueue(batch, item)
      }
      pump()
      repaint()
    },
    remove(id: string) {
      queue.pending.delete(id)
      queue.active.get(id)?.abort()
      currentBatch?.items.delete(id)
      if (currentBatch && !currentBatch.items.size && !currentBatch.rejected) queue.batches.delete(scope)
      repaint()
    },
    dismissRejected() {
      if (!currentBatch) return
      currentBatch.rejected = 0
      if (!currentBatch.items.size) queue.batches.delete(scope)
      repaint()
    },
    retry(item: Upload) {
      if (!currentBatch || item.status !== "error" || currentBatch.items.get(item.id) !== item) return
      enqueue(currentBatch, item)
      pump()
      repaint()
    },
  }
}
