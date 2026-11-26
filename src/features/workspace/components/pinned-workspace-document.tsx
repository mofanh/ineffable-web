import { AddFileToConversation } from "./add-file-to-conversation"
import { useDocumentBook } from "../model/document-editors"
import { useDocumentTitle } from "../model/document-tab-title"
import * as React from "react"
import { useTranslation } from "react-i18next"
import type { Resources } from "@deepseek-ai/dsh-client-resources/client"
import { useWorkbenchProfile } from "@/app/dsh/workbench-profile"
import { Button } from "@/components/ui/button"
import { useAuthSession } from "@/features/auth/app-session"
import { normalizeAppError } from "@/lib/app/api-errors"
import { OpenResource } from "@/app/dsh/resource-actions"
import { type WorkspaceFileReference } from "@/lib/workspace-file-reference"
import { refreshWorkspaceDocument, workspaceDocumentAddress, type WorkspaceDocumentValue } from "../api/workspace-resource-provider"
import { confirmWorkspaceRestriction } from "../api/workspace-access-recheck"
import { readPinnedWorkspaceBytes } from "../api/workspace-version-document"
import { downloadBlob } from "../model/download"
import { WorkspaceDocumentPreview } from "./workspace-document-preview"
import { WorkspaceImagePreview } from "./workspace-image-preview"

export function PinnedWorkspaceDocumentView({ file }: { file: WorkspaceFileReference | null }) {
  const { t } = useTranslation()
  return file ? <VersionReader file={file} /> : <p role="status" className="p-4">{t("fileReferences.unavailable")}</p>
}

function VersionReader({ file }: { file: WorkspaceFileReference }) {
  const { resources } = useWorkbenchProfile()
  const address = workspaceDocumentAddress(file)
  const source = React.useMemo(() => resources.source(address), [resources, address])
  return <VersionContent key={address} file={file} source={source} />
}

function VersionContent({ file, source }: { file: WorkspaceFileReference; source: ReturnType<Resources["source"]> }) {
  const { t } = useTranslation()
  const { accessToken } = useAuthSession()
  const address = workspaceDocumentAddress(file)
  const book = useDocumentBook()
  const snapshot = React.useSyncExternalStore(source.subscribe, source.getSnapshot)
  const [onEntry] = React.useState(() => source.getSnapshot())
  const { workspaceId, objectId, versionId } = file
  React.useLayoutEffect(() => { refreshWorkspaceDocument({ workspaceId, objectId, versionId }) }, [workspaceId, objectId, versionId])
  const awaitingCheck = snapshot === onEntry
  const value = snapshot.value as WorkspaceDocumentValue | undefined
  const [failure, setFailure] = React.useState<{ reason: "unavailable" | "failed"; at: typeof snapshot; retrying: boolean } | null>(null)
  const actionError = failure && (!failure.retrying || failure.at === snapshot) ? failure.reason : null
  const pending = React.useRef<AbortController | null>(null)
  React.useLayoutEffect(() => () => { pending.current?.abort(); pending.current = null }, [address, accessToken])
  const verification = React.useRef<AbortController | null>(null)
  React.useLayoutEffect(() => () => verification.current?.abort(), [address, accessToken])
  React.useLayoutEffect(() => book.onRestriction((space, id, version) => {
    if (space === workspaceId && (!id || id === objectId) && (!version || version === versionId)) {
      pending.current?.abort()
      setFailure({ reason: "unavailable", at: source.getSnapshot(), retrying: true })
    }
  }), [book, workspaceId, objectId, versionId, source])
  const restrictVersion = React.useCallback((status?: number) => {
    verification.current?.abort()
    if (!accessToken) {
      book.restrictResource(workspaceId, objectId, versionId)
      return
    }
    const check = new AbortController()
    verification.current = check
    void confirmWorkspaceRestriction(book, accessToken, workspaceId, objectId, versionId, status ?? 401, check.signal)
  }, [accessToken, book, objectId, versionId, workspaceId])
  const deniedStatus = value?.state === "unavailable" ? value.status ?? 401 : undefined
  const checkedOn = value?.state === "unavailable" ? value.observation : undefined
  React.useEffect(() => {
    if (deniedStatus !== undefined) restrictVersion(deniedStatus)
  }, [restrictVersion, deniedStatus, checkedOn])
  const onReadError = React.useCallback((error: unknown) => {
    const status = normalizeAppError(error).status
    const denied = status && [401, 403, 404, 410].includes(status)
    if (denied) restrictVersion(status)
    setFailure({ reason: denied ? "unavailable" : "failed", at: source.getSnapshot(), retrying: false })
  }, [restrictVersion, source])
  const ready = !awaitingCheck && !actionError && value?.state === "ready" ? value.document : undefined
  useDocumentTitle(ready && ready.object.name + " · v" + ready.version.version_no)
  const download = async () => {
    if (!ready || !accessToken || pending.current) return
    const controller = new AbortController()
    pending.current = controller
    try {
      const bytes = await readPinnedWorkspaceBytes(accessToken, file, controller.signal)
      if (!controller.signal.aborted) downloadBlob(ready.object.name, bytes)
    } catch (error) {
      if (!controller.signal.aborted) onReadError(error)
    } finally {
      if (pending.current === controller) pending.current = null
    }
  }
  if (!ready || actionError) {
    const loading = !actionError && (awaitingCheck || ((snapshot.status === "loading" || snapshot.status === "none") && !value))
    const unavailable = actionError === "unavailable" || value?.state === "unavailable"
    return <div role="status" className="flex items-center gap-2 p-4 text-sm">
      {t(loading ? "common.loading" : unavailable ? "fileReferences.unavailable" : "common.loadFailed")}
      {!loading && <Button size="sm" variant="ghost" onClick={() => { setFailure(previous => previous && { ...previous, retrying: true, at: source.getSnapshot() }); refreshWorkspaceDocument(file) }}>{t("common.retry")}</Button>}
    </div>
  }
  return <section aria-label={ready.object.name} className="flex h-full min-h-0 flex-col">
    <header className="flex flex-wrap items-center gap-3 border-b px-4 py-2 text-sm">
      <span className="min-w-0 flex-1 truncate" title={ready.object.path}>{ready.object.name}</span>
      <span className="text-muted-foreground">{t("fileReferences.version", { version: ready.version.version_no })}</span>
      <AddFileToConversation file={{...file, label: ready.object.name}} />
      <OpenResource className="underline" target={{ kind: "document", workspace: file.workspaceId, object: file.objectId }}>{t("fileReferences.openCurrent")}</OpenResource>
      <Button size="sm" variant="ghost" onClick={() => { void download() }}>{t("workspaceLifecycle.download")}</Button>
    </header>
    <div className="min-h-0 flex-1 overflow-auto">
      {ready.kind === "text" && <WorkspaceDocumentPreview object={ready.object} content={ready.content} compact />}
      {ready.kind === "image" && <WorkspaceImagePreview object={ready.object} versionId={ready.version.id} onReadError={onReadError} />}
      {ready.kind === "download" && <p className="p-4 text-sm">{t("fileReferences.previewUnavailable")}</p>}
    </div>
  </section>
}
