import type { DocumentEditors } from "../model/document-editors"
import type { Resources } from "@deepseek-ai/dsh-client-resources/client"
import { normalizeAppError } from "@/lib/app/api-errors"
import { parseReferenceUri, type WorkspaceFileReference } from "@/lib/workspace-file-reference"
import { WORKSPACE_OBJECTS_CHANGED_EVENT, type WorkspaceObjectsChangedEvent } from "@/lib/workspace-events"
import { readPinnedWorkspaceDocument, type PinnedWorkspaceDocument } from "./workspace-version-document"

export type WorkspaceDocumentValue =
  | { state: "ready"; document: PinnedWorkspaceDocument }
  | { state: "unavailable" | "failed"; status?: number; observation?: number }

declare module "@deepseek-ai/dsh-client-ui-slots" {
  interface ResourceProtocolMap { "workspace-file": WorkspaceDocumentValue }
}

const prefix = "dsh-resource://workspace-file/"
const refreshEvent = "ineffable:workspace-document:refresh"

type DocumentIdentity = Pick<WorkspaceFileReference, "workspaceId" | "objectId" | "versionId">

export function workspaceDocumentAddress(file: DocumentIdentity) {
  return prefix + [file.workspaceId, file.objectId, file.versionId].join("/")
}

export function refreshWorkspaceDocument(file: DocumentIdentity) {
  window.dispatchEvent(new CustomEvent(refreshEvent, { detail: workspaceDocumentAddress(file) }))
}

export function registerWorkspaceDocuments(resources: Resources, getToken: () => string | null, book: DocumentEditors) {
  return resources.register({
    protocol: "workspace-file",
    async *open(address, { signal }) {
      const file = address.startsWith(prefix) && parseReferenceUri("workspace://" + address.slice(prefix.length))
      if (!file) {
        yield { ok: true, value: { state: "unavailable" } }
        return
      }
      let generation = 0
      let observation = 0
      let pending = true
      let wake: (() => void) | undefined
      const invalidate = () => { generation++; pending = true; wake?.() }
      const unsubscribe = book.onRestriction((workspace, object, version) => {
        if (workspace === file.workspaceId && (!object || object === file.objectId) && (!version || version === file.versionId)) invalidate()
      })
      const refresh = () => { observation++; invalidate() }
      const onVisible = () => { if (document.visibilityState === "visible") refresh() }
      const onRefresh = (event: Event) => { if ((event as CustomEvent).detail === address) refresh() }
      const onMutation = (event: Event) => {
        const change = (event as WorkspaceObjectsChangedEvent).detail
        if (change?.workspaceId === file.workspaceId) onVisible()
      }
      window.addEventListener(refreshEvent, onRefresh, { signal })
      window.addEventListener(WORKSPACE_OBJECTS_CHANGED_EVENT, onMutation, { signal })
      window.addEventListener("online", onVisible, { signal })
      window.addEventListener("focus", onVisible, { signal })
      document.addEventListener("visibilitychange", onVisible, { signal })
      signal.addEventListener("abort", invalidate, { once: true })
      const timer = window.setInterval(onVisible, 60_000)
      try {
        let previous: PinnedWorkspaceDocument | undefined
        while (!signal.aborted) {
          if (!pending) {
            await new Promise<void>(resolve => { wake = resolve })
            wake = undefined
          }
          if (signal.aborted) break
          const observed = generation
          pending = false
          const token = getToken()
          let value: WorkspaceDocumentValue
          if (token) {
            try {
              previous = await readPinnedWorkspaceDocument(token, file, signal, previous)
              value = { state: "ready", document: previous }
            } catch (error) {
              previous = undefined
              const status = normalizeAppError(error).status
              value = { state: status && [401, 403, 404, 410].includes(status) ? "unavailable" : "failed", status, observation }
            }
          } else {
            previous = undefined
            value = { state: "unavailable" }
          }
          // A permission failure replaces the entire snapshot, including any previous value.
          if (observed !== generation) { previous = undefined; continue }
          if (!signal.aborted) yield { ok: true, value }
        }
      } finally {
        unsubscribe()
        window.clearInterval(timer)
        signal.removeEventListener("abort", invalidate)
      }
    },
  })
}
