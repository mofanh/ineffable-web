import { AddFileToConversation } from "./add-file-to-conversation"
import { useDocumentBook } from "../model/document-editors"
import { useDocumentTitle } from "../model/document-tab-title"
import * as React from "react"
import { ArrowUpRightIcon, DownloadIcon, RefreshCwIcon } from "lucide-react"
import { useTranslation } from "react-i18next"
import type { Resources } from "@deepseek-ai/dsh-client-resources/client"
import { useWorkbenchProfile } from "@/app/dsh/workbench-profile"
import { Button } from "@/components/ui/button"
import { useAuthSession } from "@/features/auth/app-session"
import { normalizeAppError } from "@/lib/app/api-errors"
import { OpenResource } from "@/app/dsh/resource-actions"
import { PathLabel } from "@/app/dsh/document-primitives.js"
import { useAppHeader } from "@/app/shell/app-header-context"
import { type WorkspaceFileReference } from "@/lib/workspace-file-reference"
import { refreshWorkspaceDocument, workspaceDocumentAddress, type WorkspaceDocumentValue } from "../api/workspace-resource-provider"
import { confirmWorkspaceRestriction } from "../api/workspace-access-recheck"
import { readPinnedWorkspaceBytes } from "../api/workspace-version-document"
import { downloadBlob } from "../model/download"
import { WorkspaceDocumentPreview } from "./workspace-document-preview"
import { WorkspaceImagePreview } from "./workspace-image-preview"
import { WorkspaceOfficePreview } from "./workspace-office-preview"
import { documentPreviewFormat } from "../model/office-preview"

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
  const { setHeaderContent } = useAppHeader()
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
  const download = React.useCallback(async () => {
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
  }, [ready, accessToken, file, onReadError])
  const refresh = React.useCallback(() => {
    setFailure(previous => previous && { ...previous, retrying: true, at: source.getSnapshot() })
    refreshWorkspaceDocument(file)
  }, [source, file])
  React.useLayoutEffect(() => {
    if (!ready) return
    const openCurrent = t("fileReferences.openCurrent")
    const downloadLabel = t("workspaceLifecycle.download")
    const refreshLabel = t("common.refresh")
    setHeaderContent({
      leading: <PathLabel path={ready.object.path} />,
      trailing: <div className="flex shrink-0 items-center gap-1">
        <span className="text-xs text-muted-foreground">{t("fileReferences.version", { version: ready.version.version_no })}</span>
        {ready.object.current_version_id && ready.object.current_version_id !== versionId &&
          <span className="text-xs text-muted-foreground">{t("fileReferences.versionChanged")}</span>}
        <AddFileToConversation file={{ ...file, label: ready.object.name }} />
        <OpenResource
          className="inline-flex size-7 items-center justify-center rounded hover:bg-muted focus-visible:outline-ring"
          target={{ kind: "document", workspace: workspaceId, object: objectId }}
          aria-label={openCurrent}
          title={openCurrent}
        ><ArrowUpRightIcon size={16} aria-hidden="true" /></OpenResource>
        <Button size="icon-sm" variant="ghost" aria-label={downloadLabel} title={downloadLabel} onClick={() => void download()}><DownloadIcon aria-hidden="true" /></Button>
        <Button size="icon-sm" variant="ghost" aria-label={refreshLabel} title={refreshLabel} onClick={refresh}><RefreshCwIcon aria-hidden="true" /></Button>
      </div>,
    })
    return () => setHeaderContent(null)
  }, [ready, file, workspaceId, objectId, versionId, download, refresh, setHeaderContent, t])
  if (!ready || actionError) {
    const loading = !actionError && (awaitingCheck || ((snapshot.status === "loading" || snapshot.status === "none") && !value))
    const unavailable = actionError === "unavailable" || value?.state === "unavailable"
    return <div role="status" className="flex items-center gap-2 p-4 text-sm">
      {t(loading ? "common.loading" : unavailable ? "fileReferences.unavailable" : "common.loadFailed")}
      {!loading && <Button size="sm" variant="ghost" onClick={refresh}>{t("common.retry")}</Button>}
    </div>
  }
  const format = ready.kind === "download" ? documentPreviewFormat(ready.version.mime_type, ready.object.name) : null
  return <section aria-label={ready.object.name} className="min-w-0">
    {ready.kind === "text" && <WorkspaceDocumentPreview object={ready.object} content={ready.content} />}
    {ready.kind === "image" && <WorkspaceImagePreview object={ready.object} versionId={ready.version.id} onReadError={onReadError} />}
    {format && <WorkspaceOfficePreview {...file} label={ready.object.name} format={format} size={ready.version.size_bytes} onReadError={onReadError} />}
    {ready.kind === "download" && !format && <p className="p-4 text-sm">{t("fileReferences.previewUnavailable")}</p>}
  </section>
}
