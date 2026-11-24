import { AddFileToConversation } from "@/features/workspace/components/add-file-to-conversation"
import { useDocumentTitle } from "@/features/workspace/model/document-tab-title"
import { DocumentScope, editorKey, useDocumentBook, useEditorField } from "@/features/workspace/model/document-editors"
import { WorkspaceImagePreview } from "@/features/workspace/components/workspace-image-preview"
import { statWorkspacePath } from "@/features/workspace/api/workspace-api"
import * as React from "react"
import { WorkspaceDocumentPreview } from "@/features/workspace/components/workspace-document-preview"
import { PinnedWorkspaceDocumentView } from "@/features/workspace/components/pinned-workspace-document"
import { parseReferenceUri, workspaceDocumentPage } from "@/lib/workspace-file-reference"
import { workspaceFileCapabilities } from "@/features/workspace/model/file-capabilities"
import {
  CopyIcon,
  CopyPlusIcon,
  DownloadIcon,
  ExternalLinkIcon,
  FilePenIcon,
  FolderInputIcon,
  HistoryIcon,
  Maximize2Icon,
  MoreHorizontalIcon,
  PencilIcon,
  RefreshCwIcon,
  RotateCcwIcon,
  SaveIcon,
  Trash2Icon,
} from "lucide-react"
import { Link, useBlocker, useNavigate, useParams, useSearchParams } from "react-router-dom"
import { useTranslation } from "react-i18next"

import { useAppHeader } from "@/app/shell/app-header-context"
import { AppDialog, DataState, Notice, EmptyState } from "@/components/app"
import { useWorkspaceAccess } from "@/features/workspace/hooks/use-workspace-access"
import { useWorkspaceLifecycle } from "@/features/workspace/hooks/use-workspace-lifecycle"
import { WorkspaceFilesNavigator } from "@/features/workspace/components/workspace-files-navigator"
import { WorkspaceDirectory } from "@/features/workspace/components/workspace-directory"
import { WorkspaceStatusActions } from "@/features/workspace/components/workspace-status-actions"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Switch } from "@/components/ui/switch"
import {
  useAuthSession,
} from "@/features/auth/app-session"
import {
  createWorkspaceFile,
  deleteWorkspaceObject,
  getWorkspaceObjectVersionContent,
  getLatestWorkspaceFile,
  listWorkspaceObjectVersions,
  renameMoveWorkspaceObject,
  restoreWorkspaceObjectVersion,
  type Workspace,
  type WorkspaceObject,
  type WorkspaceObjectVersion,
} from "@/features/workspace/api/workspace-api"
import {
  getWorkspaceDocumentMetadata,
  getWorkspaceObjectContentDeduped,
  isWorkspaceImage,
  listWorkspaceDirectoryDeduped,
} from "@/features/workspace/api/workspace-resource-api"
import { downloadWorkspaceFile } from "@/features/workspace/api/workspace-download"
import { downloadBlob, downloadTextFile } from "@/features/workspace/model/download"
import { getCopyName, getUniqueName, getWorkspaceType } from "@/features/workspace/model/workspace-tree"
import {
  dispatchWorkspaceObjectsChanged,
  WORKSPACE_OBJECTS_CHANGED_EVENT,
  type WorkspaceObjectsChangedEvent,
} from "@/lib/workspace-events"
import { normalizeAppError } from "@/lib/app/api-errors"
import { useActionScope } from "@/lib/app/use-action-scope"
import { clearApiResourceCache, invalidateApiResourceCache } from "@/lib/app/use-api-resource"
import { confirm } from "@/lib/app/confirm"
import { notify } from "@/lib/app/notifications"
import { confirmWorkspaceRestriction, deniedWorkspaceRead } from "@/features/workspace/api/workspace-access-recheck"
import { cn } from "@/lib/utils"
import { i18n, normalizeLanguage } from "@/lib/i18n/i18n"

const WorkspaceCodeEditor = React.lazy(async () => ({
  default: (
    await import("@/features/workspace/components/workspace-code-editor")
  ).WorkspaceCodeEditor,
}))

function changeTargetsFile(change: WorkspaceObjectsChangedEvent["detail"], objectId?: string, path?: string) {
  if (!objectId) return false
  if (change.objectId === objectId) return true
  if (!change.path || !path) return false
  return path === change.path || (change.action === "delete" && path.startsWith(`${change.path}/`))
}

function formatRelativeEditedAt(value: string | undefined, now: number) {
  if (!value) {
    return i18n.t("workspace.relativeTime.justNow")
  }

  const timestamp = new Date(value).getTime()
  if (Number.isNaN(timestamp)) {
    return i18n.t("workspace.relativeTime.justNow")
  }

  const diffSeconds = Math.max(0, Math.floor((now - timestamp) / 1000))
  if (diffSeconds < 60) {
    return i18n.t("workspace.relativeTime.justNow")
  }

  const diffMinutes = Math.floor(diffSeconds / 60)
  if (diffMinutes < 60) {
    return i18n.t("workspace.relativeTime.minutesAgo", { count: diffMinutes })
  }

  const diffHours = Math.floor(diffMinutes / 60)
  if (diffHours < 24) {
    return i18n.t("workspace.relativeTime.hoursAgo", { count: diffHours })
  }

  if (diffHours < 48) {
    return i18n.t("workspace.relativeTime.yesterday")
  }

  return i18n.t("workspace.relativeTime.date", {
    date: new Date(timestamp).toLocaleDateString(
      normalizeLanguage(i18n.resolvedLanguage || i18n.language),
    ),
  })
}

function getActorInitial(actorId: string | undefined, fallback = "U") {
  const trimmed = actorId?.trim()
  if (!trimmed) {
    return fallback
  }

  return trimmed.slice(0, 1).toUpperCase()
}

function getWorkspaceLabel(workspace: Workspace | undefined) {
  if (!workspace) {
    return i18n.t("workspace.labels.workspace")
  }

  return getWorkspaceType(workspace) === "personal"
    ? i18n.t("workspace.labels.personalSpace")
    : workspace.name
}

function HistoryModal({
  open,
  object,
  version,
  versions,
  nextCursor,
  loadingVersions,
  onMore,
  previewVersion,
  previewContent,
  isPreviewLoading,
  onClose,
  onPreview,
  onRestore,
  canRestore,
}: {
  open: boolean
  object: WorkspaceObject | null
  version: WorkspaceObjectVersion | null
  versions: WorkspaceObjectVersion[]
  nextCursor: string | null
  loadingVersions: boolean
  onMore: () => void
  previewVersion: WorkspaceObjectVersion | null
  previewContent: string | null
  isPreviewLoading: boolean
  canRestore: boolean
  onClose: () => void
  onPreview: (targetVersion: WorkspaceObjectVersion) => void
  onRestore: (targetVersion: WorkspaceObjectVersion) => void
}) {
  const { t, i18n: translation } = useTranslation()

  return (
    <AppDialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) onClose()
      }}
      title={object?.path || object?.name || t("workspace.history.title")}
      description={t("workspace.history.description")}
      maxWidth="6xl"
    >
      <div className="grid h-[min(720px,calc(85vh-6rem))] min-h-0 grid-cols-1 overflow-hidden rounded-xl border md:grid-cols-[300px_minmax(0,1fr)]">
        <div className="min-h-0 overflow-auto border-b bg-muted/20 p-3 md:border-b-0 md:border-r">
          {versions.length ? (
            <div className="space-y-2">
              {versions.map((item) => {
                const isCurrent = version?.id === item.id
                const isPreview = previewVersion?.id === item.id
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => onPreview(item)}
                    className={cn(
                      "w-full rounded-lg border bg-background p-3 text-left text-sm transition-colors hover:bg-muted",
                      isPreview && "border-primary/50",
                      isCurrent && "bg-primary/5"
                    )}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium">v{item.version_no}</span>
                      {isCurrent ? (
                        <Badge variant="outline">{t("workspace.history.current")}</Badge>
                      ) : null}
                    </div>
                    <div className="mt-1 text-xs text-muted-foreground">
                      {new Date(item.created_at).toLocaleString(
                        normalizeLanguage(translation.resolvedLanguage || translation.language),
                      )}
                    </div>
                    <div className="mt-1 truncate text-xs text-muted-foreground">
                      {item.created_by_actor_type}:{item.created_by_actor_id}
                    </div>
                  </button>
                )
              })}
              {nextCursor && (
                <Button variant="ghost" disabled={loadingVersions} onClick={onMore}>
                  {t(loadingVersions ? "common.loading" : "common.loadMore")}
                </Button>
              )}
            </div>
          ) : (
            <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
              {t("workspace.history.empty")}
            </div>
          )}
        </div>

        <div className="flex min-h-0 flex-col">
          <div className="flex shrink-0 items-center justify-between gap-3 border-b px-4 py-3">
            <div className="text-sm font-medium">
              {previewVersion
                ? t("workspace.history.previewing", {
                    version: previewVersion.version_no,
                  })
                : t("workspace.history.select")}
            </div>
            {object && previewVersion && <Button size="sm" variant="ghost" asChild>
              <Link to={workspaceDocumentPage({ workspaceId: object.workspace_id, objectId: object.id, versionId: previewVersion.id })}>
                {t("chat.agent.openReferencedVersion")}
              </Link>
            </Button>}
            {canRestore && previewVersion && previewVersion.id !== version?.id ? (
              <Button type="button" variant="outline" size="sm" onClick={() => onRestore(previewVersion)}>
                <RotateCcwIcon />
                {t("workspace.history.restore")}
              </Button>
            ) : null}
          </div>
          <pre className="min-h-0 flex-1 overflow-auto whitespace-pre-wrap break-words p-4 text-sm leading-6 text-muted-foreground">
            {isPreviewLoading ? t("workspace.history.loading") : (previewContent ?? "")}
          </pre>
        </div>
      </div>
    </AppDialog>
  )
}

export function WorkspaceObjectEditorPage() {
  const { workspaceId, objectId } = useParams()
  const [params] = useSearchParams()
  const { currentSessionId } = useAuthSession()
  const versions = params.getAll("version")
  if (versions.length === 0) return <LiveWorkspaceObjectEditor workspaceId={workspaceId} objectId={objectId} directoryParams={params} />
  const ref = versions.length === 1 ? parseReferenceUri(`workspace://${workspaceId}/${objectId}/${versions[0]}`) : null
  return <PinnedWorkspaceDocumentView key={JSON.stringify([currentSessionId, workspaceId, objectId, versions])} file={ref} />
}

function RouteDraftGuard({ dirty, saving: isSaving, canWrite, save: saveContent }: {dirty: boolean; saving: boolean; canWrite: boolean; save(): Promise<boolean>}) {
  const { t } = useTranslation()
  const blocker = useBlocker(({currentLocation, nextLocation}) => dirty && (currentLocation.pathname !== nextLocation.pathname || new URLSearchParams(nextLocation.search).has("version")))
  return (<AppDialog open={blocker.state === "blocked"} title={t("interaction.unsavedTitle")} description={t("interaction.unsavedHint")} onOpenChange={open => { if (!open && blocker.state === "blocked" && !isSaving) blocker.reset() }}>
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="ghost" disabled={isSaving} onClick={() => blocker.state === "blocked" && blocker.reset()}>{t("common.cancel")}</Button>
          <Button variant="outline" disabled={isSaving} onClick={() => blocker.state === "blocked" && blocker.proceed()}>{t("workspace.actions.discard")}</Button>
          <Button disabled={isSaving || !canWrite} onClick={async () => { if (await saveContent() && blocker.state === "blocked") blocker.proceed() }}>{t("workspace.actions.save")}</Button>
        </div>
      </AppDialog>)
}

export function LiveWorkspaceObjectEditor({ workspaceId, objectId, directoryParams }: { workspaceId?: string; objectId?: string; directoryParams: URLSearchParams }) {
  const { t } = useTranslation()
  const directoryPath = directoryParams.get("path") ?? ""
  const navigate = useNavigate()
  const { setHeaderContent } = useAppHeader()
  const { accessToken, currentUser, currentSessionId, refreshAppData } = useAuthSession()
  const contentScope = `${currentSessionId}:${workspaceId}:${objectId}`
  const captureScope = useActionScope(contentScope)
  const accessResource = useWorkspaceAccess(workspaceId)
  const reloadAccess = accessResource.reload
  const { run: runLifecycle, pending: lifecyclePending } = useWorkspaceLifecycle()
  const access = accessResource.access
  const canWrite = access?.can_write === true
  const group = React.useContext(DocumentScope)
  const book = useDocumentBook()
  const editor = book.editor(editorKey(group ?? "route", workspaceId, objectId))
  const [verified, setVerified] = React.useState<string | null>(null)
  const readable = !objectId || verified === contentScope
  const [object, setObject] = useEditorField(editor, "object")
  const [version, setVersion] = useEditorField(editor, "version")
  const [content, setContent] = useEditorField(editor, "content")
  const [savedBaseline, setSavedContent] = useEditorField(editor, "baseline")
  const savedContent = savedBaseline ?? ""
  const [isLoading, setIsLoading] = React.useState(Boolean(objectId))
  const [isSaving, setIsSaving] = useEditorField(editor, "saving")
  const [error, setError] = useEditorField(editor, "error")
  const [saveState, setSaveState] = useEditorField(editor, "result")
  const [versions, setVersions] = React.useState<WorkspaceObjectVersion[]>([])
  const [nextVersionCursor, setNextVersionCursor] = React.useState<string | null>(null)
  const [loadingVersions, setLoadingVersions] = React.useState(false)
  const versionRequest = React.useRef(0)
  const [previewVersion, setPreviewVersion] = React.useState<WorkspaceObjectVersion | null>(null)
  const [previewContent, setPreviewContent] = React.useState<string | null>(null)
  const [isPreviewLoading, setIsPreviewLoading] = React.useState(false)
  const [isEditing, setIsEditing] = useEditorField(editor, "editing")
  const [isHistoryOpen, setIsHistoryOpen] = React.useState(false)
  const [isFullWidth, setIsFullWidth] = React.useState(false)
  const [isCompact, setIsCompact] = React.useState(false)
  const [createUncertain, setCreateUncertain] = useEditorField(editor, "createUncertain")
  const [now, setNow] = React.useState(() => Date.now())
  const ignoredWorkspaceEventKeysRef = React.useRef(new Set<string>())
  const contentLoadRequestRef = React.useRef(0)
  const previewRequestRef = React.useRef(0)
  const liveBodyRead = React.useRef<{ request: number; version: string } | null>(null)
  const currentObjectRouteRef = React.useRef("")
  const deletedObjectRouteRef = React.useRef<string | null>(null)
  // A confirmed deletion can arrive after metadata succeeded and the content read returned 404.
  const verifiedPathRef = React.useRef<{ scope: string; path: string } | null>(null)
  currentObjectRouteRef.current = contentScope

  const workspace = access?.workspace
  useDocumentTitle(readable ? object?.name || (!objectId && workspace?.name) || undefined : undefined)
  const inlineText = !!object && workspaceFileCapabilities(object).text && !!version && version.size_bytes <= 1024 * 1024
  const isDirty = savedBaseline === null || content !== savedBaseline
  const dirtyRef = React.useRef(isDirty); dirtyRef.current = isDirty
  const displayedVersion = React.useRef<string | null | undefined>(null)
  displayedVersion.current = version?.id ?? object?.current_version_id
  const previewVersionIdRef = React.useRef<string | undefined>(undefined)
  const deniedRead = React.useRef<AbortController | null>(null)
  React.useLayoutEffect(() => {
    const lifetime = new AbortController()
    deniedRead.current = lifetime
    return () => lifetime.abort()
  }, [accessToken, contentScope])
  const clearRestrictedContent = React.useCallback(() => {
    contentLoadRequestRef.current += 1
    previewRequestRef.current += 1
    versionRequest.current++
    setLoadingVersions(false)
    setNextVersionCursor(null)
    setVerified(null)
    if (workspaceId) book.restrictResource(workspaceId, objectId)
    else editor.restrict()
    setVersions([]); setPreviewVersion(null); setPreviewContent(null)
    setIsHistoryOpen(false); setIsLoading(false); setIsPreviewLoading(false)
  }, [book, editor, workspaceId, objectId])
  React.useLayoutEffect(() => book.onRestriction((space, id, version) => {
    if (space !== workspaceId || (id && id !== objectId)) return
    if (version) {
      if (displayedVersion.current === version) {
        setVerified(null)
        setIsLoading(false)
        setError(t("fileReferences.unavailable"))
      }
      if (liveBodyRead.current?.version === version && liveBodyRead.current.request === contentLoadRequestRef.current) {
        contentLoadRequestRef.current++
        liveBodyRead.current = null
        setIsLoading(false)
        if (!editor.snapshot.object) setError(t("fileReferences.unavailable"))
      }
      if (version === previewVersionIdRef.current) {
        previewRequestRef.current++
        previewVersionIdRef.current = undefined
        setPreviewContent(null); setPreviewVersion(null); setIsPreviewLoading(false)
      }
      return
    }
    contentLoadRequestRef.current++
    previewRequestRef.current++
    versionRequest.current++
    setVerified(null); setPreviewContent(null); setPreviewVersion(null); setVersions([])
    setIsHistoryOpen(false); setIsPreviewLoading(false); setLoadingVersions(false); setIsLoading(false)
  }), [book, workspaceId, objectId, editor, setError, t])
  const accessStatus = accessResource.error?.status
  React.useLayoutEffect(() => {
    if (accessStatus === 401 || accessStatus === 403 || accessStatus === 404) {
      verifiedPathRef.current = null
      if (workspaceId) book.restrictResource(workspaceId)
      clearRestrictedContent()
      void refreshAppData({ fresh: true })
    }
  }, [book, workspaceId, accessStatus, clearRestrictedContent, refreshAppData])
  const loadedScopeRef = React.useRef("")

  React.useEffect(() => {
    if (!isDirty) return
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = "" }
    window.addEventListener("beforeunload", warn)
    return () => window.removeEventListener("beforeunload", warn)
  }, [isDirty])
  const breadcrumbParts = React.useMemo(() => {
    const pathParts = (objectId ? object?.path || object?.name || t("workspace.labels.file") : directoryPath)
      .split("/")
      .filter(Boolean)
    const base = `/workspace/${workspaceId}/objects`
    return [{ label: getWorkspaceLabel(workspace), path: base }, ...pathParts.map((label, index) => ({
      label, path: `${base}?${new URLSearchParams({ path: pathParts.slice(0, index + 1).join("/") })}`,
    }))]
  }, [directoryPath, objectId, object?.name, object?.path, t, workspace, workspaceId])
  const statusLabel = isSaving
    ? t("workspace.saveState.saving")
    : isDirty
      ? t("workspace.saveState.unsaved")
      : saveState === "saved"
        ? t("workspace.saveState.saved")
        : formatRelativeEditedAt(object?.updated_at, now)

  const showUnavailableFile = React.useCallback((recheckAccess: boolean) => {
    clearRestrictedContent()
    setSaveState("idle")
    setError(t("error.notFound"))
    if (recheckAccess) void reloadAccess()
  }, [clearRestrictedContent, reloadAccess, setError, setSaveState, t])

  const handleImageReadError = React.useCallback((cause: unknown, imageVersionId: string) => {
    const { status } = normalizeAppError(cause)
    const signal = deniedRead.current?.signal
    if (currentObjectRouteRef.current === contentScope && signal && accessToken && workspaceId && objectId && status && deniedWorkspaceRead(cause)) {
      void confirmWorkspaceRestriction(book, accessToken, workspaceId, objectId, imageVersionId, status, signal)
    }
  }, [accessToken, book, contentScope, objectId, workspaceId])

  const reportActionError = React.useCallback((caught: unknown, fallbackMessage: string, title: string, operation: "read" | "write" = "write") => {
    const appError = normalizeAppError(caught, { fallbackMessage })
    const writeDenied = operation === "write" && appError.kind === "forbidden"
    const message = writeDenied ? t("error.forbidden")
      : appError.kind === "not_found" || appError.kind === "forbidden" ? t("error.notFound") : appError.message
    if (appError.status === 401 || appError.status === 403 || appError.status === 404) {
      if (!writeDenied) clearRestrictedContent()
      clearApiResourceCache(["workspace-access", currentSessionId, workspaceId])
      invalidateApiResourceCache(["workspace-access", currentSessionId, workspaceId])
      void refreshAppData({ fresh: true })
    }
    setError(message)
    notify.error({
      title,
      description: message,
    })
    return message
  }, [clearRestrictedContent, currentSessionId, refreshAppData, setError, t, workspaceId])

  const loadVersions = React.useCallback(async (cursor?: string) => {
    if (!accessToken || !workspaceId || !objectId) return
    const isCurrent = captureScope()
    const request = ++versionRequest.current
    const ownsRead = () => isCurrent() && request === versionRequest.current
    setLoadingVersions(true)
    try {
      const page = await listWorkspaceObjectVersions(accessToken, workspaceId, objectId, { cursor })
      if (!ownsRead()) return
      if (page.object.id !== objectId || page.object.workspace_id !== workspaceId) {
        showUnavailableFile(true)
        return
      }
      setVersions(previous => cursor ? [...previous, ...page.versions] : page.versions)
      setNextVersionCursor(page.next_cursor ?? null)
    } catch (caught) {
      if (ownsRead()) reportActionError(caught, t("workspace.feedback.loadFailed"), t("workspaceLifecycle.refreshFailed"), "read")
    } finally {
      if (ownsRead()) setLoadingVersions(false)
    }
  }, [accessToken, captureScope, objectId, reportActionError, showUnavailableFile, t, workspaceId])

  const openRemainingFile = React.useCallback(async () => {
    if (!accessToken || !workspaceId || !objectId) return
    const route = `${currentSessionId}:${workspaceId}:${objectId}`
    deletedObjectRouteRef.current = route
    const requestId = ++contentLoadRequestRef.current
    setObject(null)
    setVersion(null)
    setIsEditing(false)
    setIsHistoryOpen(false)
    setIsSaving(false)
    setError(null)
    setIsLoading(true)
    const isCurrent = () => currentObjectRouteRef.current === route && contentLoadRequestRef.current === requestId
    try {
      const { object: next } = await getLatestWorkspaceFile(accessToken, workspaceId, objectId)
      if (!isCurrent()) return
      navigate(next ? `/workspace/${workspaceId}/objects/${next.id}` : `/workspace/${workspaceId}/objects`, { replace: true })
    } catch (replacementError) {
      if (isCurrent()) reportActionError(replacementError, t("workspace.feedback.loadFailed"), t("workspace.feedback.loadFailedTitle"), "read")
    } finally {
      if (isCurrent()) setIsLoading(false)
    }
  }, [accessToken, currentSessionId, navigate, objectId, reportActionError, setError, setIsEditing, setIsSaving, setObject, setVersion, t, workspaceId])

  const loadContent = React.useCallback(async (revalidate = false, discard = false) => {
    if (!accessToken || !workspaceId || !objectId) {
      return
    }

    const route = `${currentSessionId}:${workspaceId}:${objectId}`
    let bodyVersion: string | undefined
    const startingRevision = editor.revision
    const baselineVersionId = editor.snapshot.version?.id
    const draftVersionId = editor.draftVersion
    if (!revalidate) {
      setIsLoading(true)
      setError(null)
      setSaveState("idle")
    }
    const requestId = contentLoadRequestRef.current + 1
    contentLoadRequestRef.current = requestId
    const ownsAuthority = editor.ownsAccess()
    const ownsRead = () => ownsAuthority() && contentLoadRequestRef.current === requestId &&
      currentObjectRouteRef.current === route

    // A parent deletion can arrive before the first response reveals this file's path.
    const deletions: WorkspaceObjectsChangedEvent["detail"][] = []
    const deletionCovers = (path?: string) => deletions.some(detail => changeTargetsFile(detail, objectId, path))
    const observeDeletion = (event: Event) => {
      const detail = (event as WorkspaceObjectsChangedEvent).detail
      if (detail?.workspaceId === workspaceId && detail.action === "delete" && !detail.revalidate) deletions.push(detail)
    }
    window.addEventListener(WORKSPACE_OBJECTS_CHANGED_EVENT, observeDeletion)
    try {
      const { object: entry, versions: fileVersions } = await getWorkspaceDocumentMetadata(accessToken, workspaceId, objectId)
      if (!ownsRead()) return
      if (entry.workspace_id !== workspaceId || entry.id !== objectId) {
        showUnavailableFile(true)
        return
      }
      verifiedPathRef.current = { scope: route, path: entry.path }
      if (deletionCovers(entry.path)) {
        await openRemainingFile()
        return
      }
      const head = fileVersions.find(item => item.id === entry.current_version_id)
      const metadataOnly = (head && head.size_bytes > 1024 * 1024) || !workspaceFileCapabilities(entry).text
      bodyVersion = !metadataOnly && group ? head?.id : undefined
      liveBodyRead.current = bodyVersion ? { request: requestId, version: bodyVersion } : null
      const contentResponse = metadataOnly
        ? { object: entry, version: head ?? null, content: "" }
        : bodyVersion ? await getWorkspaceObjectVersionContent(accessToken, workspaceId, bodyVersion)
          : await getWorkspaceObjectContentDeduped(accessToken, workspaceId, objectId)
      if (!ownsRead()) {
        return
      }
      if (contentResponse.object.workspace_id !== workspaceId || contentResponse.object.id !== objectId) {
        showUnavailableFile(true)
        return
      }
      verifiedPathRef.current = { scope: route, path: contentResponse.object.path }
      if (deletionCovers(contentResponse.object.path)) {
        await openRemainingFile()
        return
      }
      const loadedVersion = contentResponse.version && contentResponse.version.size_bytes == null
        ? { ...contentResponse.version, size_bytes: new TextEncoder().encode(contentResponse.content).byteLength }
        : contentResponse.version
      setVerified(route)
      // A sibling pane may have saved, typed, or undone an edit since this read began.
      if (editor.snapshot.version?.id !== baselineVersionId) return
      if (editor.revision !== startingRevision || (editor.dirty && !discard)) {
        // If permission was regained, attach the retained local draft to the newly verified object.
        if (!editor.snapshot.object) {
          setObject(contentResponse.object)
          setVersion(loadedVersion)
          setSavedContent(contentResponse.content)
        }
        if (editor.dirty && draftVersionId && contentResponse.version?.id !== draftVersionId) {
          setSaveState("conflict")
          setError(t("workspace.feedback.conflict"))
        }
        return
      }
      setError(null)
      setSaveState("idle")
      setObject(contentResponse.object)
      setVersion(loadedVersion)
      setContent(contentResponse.content)
      setSavedContent(contentResponse.content)
      if (!revalidate) {
        versionRequest.current++
        setVersions(fileVersions)
        setNextVersionCursor(null)
        setLoadingVersions(false)
      }
      setPreviewVersion(null)
      setPreviewContent(null)
    } catch (loadError) {
      if (!ownsRead()) {
        return
      }
      liveBodyRead.current = null
      const { kind, status } = normalizeAppError(loadError)
      if (bodyVersion && status && deniedWorkspaceRead(loadError)) {
        const signal = deniedRead.current?.signal
        if (signal) void confirmWorkspaceRestriction(book, accessToken, workspaceId, objectId, bodyVersion, status, signal)
        if (ownsRead() && editor.snapshot.version?.id === baselineVersionId && editor.revision === startingRevision) {
          setVerified(null)
          setError(t("fileReferences.unavailable"))
        }
        return
      }
      if (kind === "not_found" || kind === "forbidden") {
        if (deletionCovers(verifiedPathRef.current?.path)) await openRemainingFile()
        else showUnavailableFile(Boolean(baselineVersionId))
        return
      }
      if (editor.snapshot.version?.id !== baselineVersionId || editor.revision !== startingRevision) return
      if (!revalidate) setObject(null)
      reportActionError(
        loadError,
        t("workspace.feedback.loadFailed"),
        t("workspace.feedback.loadFailedTitle"),
        "read",
      )
    } finally {
      if (liveBodyRead.current?.request === requestId) liveBodyRead.current = null
      window.removeEventListener(WORKSPACE_OBJECTS_CHANGED_EVENT, observeDeletion)
      if (ownsRead()) {
        setIsLoading(false)
      }
    }
  }, [accessToken, book, currentSessionId, editor, group, objectId, openRemainingFile, reportActionError, setContent, setError, setObject, setSavedContent, setSaveState, setVersion, showUnavailableFile, t, workspaceId])

  React.useEffect(() => {
    if (loadedScopeRef.current === contentScope && dirtyRef.current) return
    if (loadedScopeRef.current !== contentScope) {
      loadedScopeRef.current = contentScope
      deletedObjectRouteRef.current = null
      verifiedPathRef.current = null
      versionRequest.current++
      setLoadingVersions(false)
      setNextVersionCursor(null)
      setVersions([])
      setIsHistoryOpen(false); setIsPreviewLoading(false)
    }
    void loadContent(!!editor.snapshot.version || editor.dirty)
    return () => { contentLoadRequestRef.current += 1 }
  }, [contentScope, editor, loadContent])

  React.useEffect(() => {
    const interval = window.setInterval(() => {
      setNow(Date.now())
      if (document.visibilityState === "visible") void loadContent(true)
    }, 60_000)

    const verify = () => { if (document.visibilityState === "visible") { void reloadAccess(); void loadContent(true) } }
    window.addEventListener("focus", verify); window.addEventListener("online", verify)
    document.addEventListener("visibilitychange", verify)
    return () => { window.clearInterval(interval); window.removeEventListener("focus", verify); window.removeEventListener("online", verify); document.removeEventListener("visibilitychange", verify) }
  }, [loadContent, reloadAccess])

  React.useEffect(() => {
    const handleWorkspaceObjectsChanged = (event: Event) => {
      const detail = (event as WorkspaceObjectsChangedEvent).detail
      if (!detail || detail.workspaceId !== workspaceId || currentObjectRouteRef.current !== contentScope) {
        return
      }

      const eventKey = `${detail.action}:${detail.objectId ?? ""}:${detail.versionId ?? ""}`
      if (ignoredWorkspaceEventKeysRef.current.has(eventKey)) {
        ignoredWorkspaceEventKeysRef.current.delete(eventKey)
        return
      }

      const verified = verifiedPathRef.current
      const path = object?.id === objectId ? object?.path : undefined
      if (!changeTargetsFile(detail, objectId, path ?? (verified?.scope === contentScope ? verified.path : undefined))) {
        return
      }

      if (detail.revalidate) {
        void loadContent(true)
        return
      }

      if (detail.action === "delete") {
        void openRemainingFile()
        return
      }

      if (detail.versionId && detail.versionId === version?.id) {
        return
      }

      if (isDirty) {
        setSaveState("conflict")
        setError(t("workspace.feedback.conflict"))
        return
      }

      void loadContent()
    }

    window.addEventListener(WORKSPACE_OBJECTS_CHANGED_EVENT, handleWorkspaceObjectsChanged)
    return () => {
      window.removeEventListener(WORKSPACE_OBJECTS_CHANGED_EVENT, handleWorkspaceObjectsChanged)
    }
  }, [contentScope, isDirty, loadContent, object?.id, object?.path, objectId, openRemainingFile, setError, setSaveState, t, version?.id, workspaceId])

  const saveContent = React.useCallback(async () => {
    if (!accessToken || !canWrite) return false
    const ownsView = captureScope()
    const revision = editor.revision
    const saved = await editor.save(accessToken)
    if (ownsView() && saved) {
      setNow(Date.now())
      if (isHistoryOpen) void loadVersions()
    } else if (ownsView() && !saved && !editor.snapshot.object) {
      await Promise.all([reloadAccess(), loadContent(true)])
    }
    return saved && revision === editor.revision && !editor.dirty
  }, [accessToken, canWrite, captureScope, editor, isHistoryOpen, loadVersions, reloadAccess, loadContent])

  const previewHistoricalVersion = React.useCallback(
    async (targetVersion: WorkspaceObjectVersion) => {
      if (!accessToken || !workspaceId || !objectId) {
        return
      }

      const isCurrent = captureScope()
      const request = ++previewRequestRef.current
      setPreviewContent(null)
      previewVersionIdRef.current = targetVersion.id
      setPreviewVersion(targetVersion)
      if (!workspaceFileCapabilities({ kind: "file", mime_type: targetVersion.mime_type }).text ||
          targetVersion.size_bytes > 1024 * 1024) {
        setIsPreviewLoading(false)
        setPreviewContent(t("fileReferences.previewUnavailable"))
        return
      }
      setIsPreviewLoading(true)
      setError(null)
      try {
        const response = await getWorkspaceObjectVersionContent(accessToken, workspaceId, targetVersion.id)
        if (!isCurrent() || request !== previewRequestRef.current) return
        if (response.object.id !== objectId || response.object.workspace_id !== workspaceId ||
            response.version.id !== targetVersion.id || response.version.object_id !== objectId) {
          showUnavailableFile(true)
          return
        }
        setPreviewContent(response.content)
      } catch (previewError) {
        if (!isCurrent() || request !== previewRequestRef.current) return
        const status = normalizeAppError(previewError).status
        const signal = deniedRead.current?.signal
        if (status && signal && deniedWorkspaceRead(previewError)) {
          void confirmWorkspaceRestriction(book, accessToken, workspaceId, objectId, targetVersion.id, status, signal)
          setError(t("fileReferences.unavailable"))
          return
        }
        reportActionError(
          previewError,
          t("workspace.feedback.previewFailed"),
          t("workspace.feedback.previewFailedTitle"),
          "read",
        )
      } finally {
        if (isCurrent() && request === previewRequestRef.current) setIsPreviewLoading(false)
      }
    },
    [accessToken, book, captureScope, objectId, reportActionError, setError, showUnavailableFile, t, workspaceId]
  )

  const restoreHistoricalVersion = React.useCallback(
    async (targetVersion: WorkspaceObjectVersion) => {
      if (!accessToken || !workspaceId || !objectId || !version || !canWrite || isSaving) {
        return
      }

      const isCurrent = captureScope()
      const confirmed = await confirm({
        title: t("workspace.feedback.restoreTitle", {
          version: targetVersion.version_no,
        }),
        description: t("workspace.feedback.restoreDescription"),
        confirmLabel: t("workspace.feedback.restoreConfirm"),
      })
      if (!confirmed || !isCurrent()) {
        return
      }

      if (editor.snapshot.saving) return
      const ownsDocument = editor.ownsAccess()
      const submittedRevision = editor.revision
      setIsSaving(true)
      setError(null)
      setSaveState("idle")
      let committed = false
      try {
        const response = await restoreWorkspaceObjectVersion(accessToken, workspaceId, objectId, {
          version_id: targetVersion.id,
          expected_version_id: version.id,
        })
        committed = true
        ignoredWorkspaceEventKeysRef.current.add(`restore_file:${objectId}:${response.version.id}`)
        dispatchWorkspaceObjectsChanged({ workspaceId, objectId, path: response.object.path, action: "restore_file", versionId: response.version.id, source: "user" })
        const contentResponse = await getWorkspaceObjectVersionContent(
          accessToken,
          workspaceId,
          response.version.id
        )
        if (!ownsDocument()) return
        setObject(response.object)
        setVersion(response.version)
        if (editor.revision === submittedRevision) setContent(contentResponse.content)
        setSavedContent(contentResponse.content)
        setSaveState("saved")
        if (!isCurrent()) return
        setPreviewVersion(null)
        setPreviewContent(null)
        setSaveState("saved")
        void loadVersions()
        notify.success({
          title: t("workspace.feedback.restored"),
          description: t("workspace.feedback.restoredDescription", {
            version: targetVersion.version_no,
          }),
        })
      } catch (restoreError) {
        if (!ownsDocument()) return
        const failure = normalizeAppError(restoreError)
        if (failure.status === 409) setSaveState("conflict")
        else if (committed || !failure.status || failure.status >= 500) setSaveState("uncertain")
        setError(failure.message)
        if (!isCurrent()) return
        if (committed) {
          reportActionError(restoreError, t("workspaceLifecycle.refreshFailed"), t("workspaceLifecycle.refreshFailed"), "read")
          return
        }
        reportActionError(
          restoreError,
          t("workspace.feedback.restoreFailed"),
          t("workspace.feedback.restoreFailedTitle"),
        )
      } finally {
        if (ownsDocument()) setIsSaving(false)
      }
    },
    [editor, accessToken, workspaceId, objectId, version, canWrite, isSaving, captureScope, t, setIsSaving, setError, setSaveState, setObject, setVersion, setContent, setSavedContent, loadVersions, reportActionError]
  )

  const saveAsFile = React.useCallback(async () => {
    if (!accessToken || !workspaceId || !object || !canWrite || isSaving || createUncertain) {
      return
    }

    const isCurrent = captureScope()
    const defaultName = object.name.includes(".")
      ? object.name.replace(
          /(\.[^.]+)$/,
          ` ${t("workspace.feedback.copySuffix")}$1`,
        )
      : `${object.name} ${t("workspace.feedback.copySuffix")}`
    const name = window.prompt(t("workspace.feedback.saveAsPrompt"), defaultName)
    const normalizedName = name?.trim()
    if (!normalizedName) {
      return
    }

    if (editor.snapshot.saving) return
    const ownsDocument = editor.ownsAccess()
    setIsSaving(true)
    setError(null)
    try {
      const response = await createWorkspaceFile(accessToken, workspaceId, {
        name: normalizedName,
        parent_id: object.parent_id ?? null,
        content,
        mime_type: object.mime_type || "text/plain",
      })
      ignoredWorkspaceEventKeysRef.current.add(`create_file:${response.object.id}:${response.version.id}`)
      dispatchWorkspaceObjectsChanged({
        workspaceId,
        objectId: response.object.id,
        path: response.object.path,
        action: "create_file",
        versionId: response.version.id,
        source: "user",
      })
      if (!isCurrent()) return
      notify.success({
        title: t("workspace.feedback.fileCreated"),
        description: response.object.name,
      })
      navigate(`/workspace/${workspaceId}/objects/${response.object.id}`)
    } catch (saveAsError) {
      if (!ownsDocument()) return
      const failure = normalizeAppError(saveAsError)
      if (!failure.status || failure.status >= 500) setCreateUncertain(true)
      setError(failure.message)
      if (!isCurrent()) return
      reportActionError(
        saveAsError,
        t("workspace.feedback.saveAsFailed"),
        t("workspace.feedback.saveAsFailedTitle"),
      )
    } finally {
      if (ownsDocument()) setIsSaving(false)
    }
  }, [editor, accessToken, workspaceId, object, canWrite, isSaving, createUncertain, setCreateUncertain, captureScope, t, setIsSaving, setError, content, navigate, reportActionError])

  const duplicateObject = React.useCallback(async () => {
    if (!accessToken || !workspaceId || !object) {
      return
    }

    const isCurrent = captureScope()
    try {
      const generation = contentLoadRequestRef.current
      const siblings: WorkspaceObject[] = []
      let cursor: string | undefined
      do {
        const page = await listWorkspaceDirectoryDeduped(accessToken, workspaceId, object.path.split("/").slice(0, -1).join("/"), cursor)
        if (generation !== contentLoadRequestRef.current) return
        siblings.push(...page.objects)
        cursor = page.next_cursor ?? undefined
      } while (cursor)
      const preferredName = getUniqueName(siblings, object.parent_id, getCopyName(object.name))
      const response = await createWorkspaceFile(accessToken, workspaceId, {
        name: preferredName,
        parent_id: object.parent_id ?? null,
        content: savedContent,
        mime_type: object.mime_type || "text/plain",
      })
      ignoredWorkspaceEventKeysRef.current.add(`create_file:${response.object.id}:${response.version.id}`)
      dispatchWorkspaceObjectsChanged({
        workspaceId,
        objectId: response.object.id,
        path: response.object.path,
        action: "create_file",
        versionId: response.version.id,
        source: "user",
      })
      notify.success({
        title: t("workspace.feedback.copyCreated"),
        description: response.object.name,
      })
      if (generation !== contentLoadRequestRef.current) return
      navigate(`/workspace/${workspaceId}/objects/${response.object.id}`)
    } catch (duplicateError) {
      if (!isCurrent()) return
      reportActionError(
        duplicateError,
        t("workspace.feedback.copyFailed"),
        t("workspace.feedback.copyFailedTitle"),
      )
    }
  }, [accessToken, captureScope, navigate, object, reportActionError, savedContent, t, workspaceId])

  const renameObject = React.useCallback(async () => {
    if (!accessToken || !workspaceId || !object || object.id !== objectId) {
      return
    }

    const name = window.prompt(t("workspace.feedback.renamePrompt"), object.name)
    const normalizedName = name?.trim()
    if (!normalizedName || normalizedName === object.name) {
      return
    }

    const route = `${currentSessionId}:${workspaceId}:${objectId}`
    const generation = contentLoadRequestRef.current
    try {
      const response = await renameMoveWorkspaceObject(accessToken, workspaceId, object.id, { name: normalizedName })
      if (generation === contentLoadRequestRef.current && route === currentObjectRouteRef.current) ignoredWorkspaceEventKeysRef.current.add(`rename_move:${response.object.id}:`)
      dispatchWorkspaceObjectsChanged({
        workspaceId,
        objectId: response.object.id,
        path: response.object.path,
        action: "rename_move",
        source: "user",
      })
      if (generation !== contentLoadRequestRef.current || route !== currentObjectRouteRef.current) return
      setObject(response.object)
      notify.success({
        title: t("workspace.feedback.renamed"),
        description: response.object.name,
      })
    } catch (renameError) {
      if (generation !== contentLoadRequestRef.current || route !== currentObjectRouteRef.current) return
      reportActionError(
        renameError,
        t("workspace.feedback.renameFailed"),
        t("workspace.feedback.renameFailedTitle"),
      )
    }
  }, [accessToken, currentSessionId, object, objectId, reportActionError, setObject, t, workspaceId])

  const moveObject = React.useCallback(async () => {
    if (!accessToken || !workspaceId || !object) {
      return
    }

    const targetPath = window.prompt(t("workspace.feedback.movePrompt"), "")
    if (targetPath === null) {
      return
    }

    const isCurrent = captureScope()
    const generation = contentLoadRequestRef.current
    try {
    const normalizedPath = targetPath.trim().replace(/^\/+|\/+$/g, "")
    const targetFolder = normalizedPath
      ? (await statWorkspacePath(accessToken, workspaceId, normalizedPath)).object : null
    if (generation !== contentLoadRequestRef.current) return
    if (normalizedPath && targetFolder?.kind !== "folder") {
      setError(t("workspace.feedback.folderNotFound"))
      notify.error({
        title: t("workspace.feedback.moveFailedTitle"),
        description: t("workspace.feedback.folderNotFound"),
      })
      return
    }

      const response = await renameMoveWorkspaceObject(accessToken, workspaceId, object.id, {
        parent_id: targetFolder?.id ?? null,
      })
      if (generation !== contentLoadRequestRef.current) return
      setObject(response.object)
      ignoredWorkspaceEventKeysRef.current.add(`rename_move:${response.object.id}:`)
      dispatchWorkspaceObjectsChanged({
        workspaceId,
        objectId: response.object.id,
        path: response.object.path,
        action: "rename_move",
        source: "user",
      })
      notify.success({
        title: t("workspace.feedback.moved"),
        description: response.object.path,
      })
    } catch (moveError) {
      if (!isCurrent()) return
      reportActionError(
        moveError,
        t("workspace.feedback.moveFailed"),
        t("workspace.feedback.moveFailedTitle"),
      )
    }
  }, [accessToken, captureScope, object, reportActionError, setError, setObject, t, workspaceId])

  const deleteObject = React.useCallback(async () => {
    if (!accessToken || !workspaceId || !object) {
      return
    }

    const route = `${currentSessionId}:${workspaceId}:${object.id}`
    const confirmed = await confirm({
      title: t("workspace.feedback.deleteTitle", { name: object.name }),
      description: t("workspace.feedback.deleteDescription"),
      confirmLabel: t("workspace.feedback.delete"),
      variant: "destructive",
    })
    if (!confirmed || currentObjectRouteRef.current !== route) {
      return
    }

    try {
      await deleteWorkspaceObject(accessToken, workspaceId, object.id)
      dispatchWorkspaceObjectsChanged({
        workspaceId,
        objectId: object.id,
        path: object.path,
        action: "delete",
        source: "user",
      })
    } catch (deleteError) {
      if (currentObjectRouteRef.current !== route) return
      reportActionError(
        deleteError,
        t("workspace.feedback.deleteFailed"),
        t("workspace.feedback.deleteFailedTitle"),
      )
    }
  }, [accessToken, currentSessionId, object, reportActionError, t, workspaceId])

  const copyLink = React.useCallback(async () => {
    if (!workspaceId || !object) {
      return
    }

    const url = `${window.location.origin}/workspace/${workspaceId}/objects/${object.id}`
    await navigator.clipboard?.writeText(url)
    notify.info({ title: t("workspace.feedback.linkCopied") })
  }, [object, t, workspaceId])

  const openNewTab = React.useCallback(() => {
    if (!workspaceId || !object) {
      return
    }

    const url = `${window.location.origin}/workspace/${workspaceId}/objects/${object.id}`
    window.open(url, "_blank", "noopener,noreferrer")
  }, [object, workspaceId])

  const exportObject = React.useCallback(async () => {
    if (!object || !accessToken) return
    const owns = captureScope()
    try {
      const blob = await downloadWorkspaceFile(accessToken, object.workspace_id, object.id)
      if (owns()) downloadBlob(object.name, blob)
    } catch (cause) { if (owns()) reportActionError(cause, t("common.loadFailed"), t("common.loadFailed"), "read") }
  }, [object, accessToken, captureScope, reportActionError, t])

  React.useEffect(() => {
    if (!readable || !workspaceId || !access) {
      setHeaderContent(null)
      return
    }

    setHeaderContent({
      breadcrumbs: breadcrumbParts,
      trailing: object && access && !isLoading ? (
        <div data-workspace-resource-actions className="flex min-w-0 max-w-full flex-wrap items-center gap-1.5">
          <span
            title={statusLabel}
            className={cn(
              "max-w-36 truncate text-xs",
              isDirty || saveState === "conflict" ? "text-amber-600" : "text-muted-foreground"
            )}
          >
            {statusLabel}
          </span>
          <div
            title={t("workspace.labels.recentEditor", {
              name:
                object?.updated_by_actor_id ||
                currentUser?.display_name ||
                t("workspace.labels.unknownUser"),
            })}
            className="hidden size-8 items-center justify-center rounded-full bg-blue-500 text-sm font-semibold text-white lg:flex"
          >
            {getActorInitial(object?.updated_by_actor_id, currentUser?.display_name?.[0] ?? "U")}
          </div>
          {canWrite && inlineText ? <Button
            type="button"
            variant={isEditing ? "secondary" : "ghost"}
            size="icon-sm"
            onClick={() => setIsEditing((editing) => !editing)}
            aria-label={
              isEditing
                ? t("workspace.actions.preview")
                : t("workspace.actions.edit")
            }
            title={
              isEditing
                ? t("workspace.actions.preview")
                : t("workspace.actions.edit")
            }
          >
            <PencilIcon />
          </Button> : null}
          {canWrite && isEditing && isDirty ? (
            <>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  setContent(savedContent)
                  setIsEditing(false)
                }}
                disabled={isSaving}
              >
                <RotateCcwIcon />
                <span className="hidden xl:inline">
                  {t("workspace.actions.discard")}
                </span>
                <span className="sr-only xl:hidden">
                  {t("workspace.actions.discard")}
                </span>
              </Button>
              <Button
                type="button"
                size="sm"
                onClick={() => void saveContent()}
                disabled={isLoading || isSaving || !version}
              >
                <SaveIcon />
                <span className="hidden xl:inline">
                  {isSaving
                    ? t("workspace.actions.saving")
                    : t("workspace.actions.save")}
                </span>
                <span className="sr-only xl:hidden">
                  {isSaving
                    ? t("workspace.actions.saving")
                    : t("workspace.actions.save")}
                </span>
              </Button>
            </>
          ) : null}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label={t("workspace.actions.menu")}
                className="rounded-full bg-muted/70"
              >
                <MoreHorizontalIcon />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-64 rounded-lg p-1">
              {!isWorkspaceImage(object.mime_type) ? <DropdownMenuItem className="gap-2 rounded-md" onClick={() => { setIsHistoryOpen(true); void loadVersions() }}>
                <HistoryIcon />
                <span>{t("workspace.actions.history")}</span>
              </DropdownMenuItem> : null}
              <DropdownMenuItem className="gap-2 rounded-md" onClick={copyLink}>
                <CopyIcon />
                <span>{t("workspace.actions.copyLink")}</span>
              </DropdownMenuItem>
              <DropdownMenuItem className="gap-2 rounded-md" onClick={openNewTab}>
                <ExternalLinkIcon />
                <span>{t("workspace.actions.openNewTab")}</span>
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem className="gap-2 rounded-md" onSelect={(event) => event.preventDefault()}>
                <Maximize2Icon />
                <span>{t("workspace.actions.fullWidth")}</span>
                <Switch checked={isFullWidth} onCheckedChange={setIsFullWidth} className="ml-auto" />
              </DropdownMenuItem>
              <DropdownMenuItem className="gap-2 rounded-md" onSelect={(event) => event.preventDefault()}>
                <FilePenIcon />
                <span>{t("workspace.actions.compact")}</span>
                <Switch checked={isCompact} onCheckedChange={setIsCompact} className="ml-auto" />
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              {canWrite && inlineText ? <DropdownMenuItem className="gap-2 rounded-md" onClick={duplicateObject}>
                <CopyPlusIcon />
                <span>{t("workspace.actions.duplicate")}</span>
              </DropdownMenuItem> : null}
              {canWrite && <DropdownMenuItem className="gap-2 rounded-md" onClick={moveObject}>
                <FolderInputIcon />
                <span>{t("workspace.actions.move")}</span>
              </DropdownMenuItem>}
              {canWrite && <DropdownMenuItem className="gap-2 rounded-md" onClick={renameObject}>
                <FilePenIcon />
                <span>{t("workspace.actions.rename")}</span>
              </DropdownMenuItem>}
              {!isWorkspaceImage(object.mime_type) ? <DropdownMenuItem className="gap-2 rounded-md" onClick={exportObject}>
                <DownloadIcon />
                <span>{t("workspace.actions.export")}</span>
              </DropdownMenuItem> : null}
              <DropdownMenuSeparator />
              {canWrite && <DropdownMenuItem
                className="gap-2 rounded-md text-destructive focus:text-destructive"
                onClick={deleteObject}
              >
                <Trash2Icon />
                <span>{t("workspace.actions.delete")}</span>
              </DropdownMenuItem>}
              <WorkspaceStatusActions access={access} run={runLifecycle} pending={lifecyclePending} />
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      ) : !objectId && access.workspace.workspace_type === "team" ? <DropdownMenu><DropdownMenuTrigger asChild><Button variant="ghost" size="icon-sm" aria-label={t("interaction.spaceMenu")}><MoreHorizontalIcon /></Button></DropdownMenuTrigger><DropdownMenuContent align="end"><WorkspaceStatusActions access={access} run={runLifecycle} pending={lifecyclePending} /></DropdownMenuContent></DropdownMenu> : null,
    })

    return () => {
      setHeaderContent(null)
    }
  }, [readable, access, runLifecycle, lifecyclePending, canWrite, inlineText, breadcrumbParts, copyLink, currentUser?.display_name, deleteObject, duplicateObject, exportObject, isCompact, isDirty, isEditing, isFullWidth, isLoading, isSaving, loadVersions, moveObject, object, objectId, openNewTab, renameObject, saveContent, saveState, savedContent, setHeaderContent, statusLabel, t, version, workspaceId, setIsEditing, setContent])

  const navigationGuard = !group && <RouteDraftGuard dirty={isDirty} saving={isSaving} canWrite={canWrite} save={saveContent} />


  if (accessStatus === 403 || accessStatus === 404) {
    return <div className="p-6">{navigationGuard}<EmptyState title={t("error.notFound")} />{isDirty && <Button variant="outline" onClick={() => downloadTextFile("draft.txt", content, "text/plain")}>{t("interaction.exportDraft")}</Button>}</div>
  }
  if (!workspaceId || !access) {
    return <div className="p-6">{navigationGuard}<DataState state={accessResource.error ? "error" : accessResource.state} error={accessResource.error} onRetry={accessResource.reload}><span /></DataState>{isDirty && <Button variant="outline" onClick={() => downloadTextFile("draft.txt", content, "text/plain")}>{t("interaction.exportDraft")}</Button>}</div>
  }
  if (objectId && !readable && group) return <div className="p-4" role="status">{error || t(isLoading ? "common.loading" : "fileReferences.unavailable")}
    {isDirty && <Button variant="outline" onClick={()=>downloadTextFile("draft.txt", content, "text/plain")}>{t("interaction.exportDraft")}</Button>}
    <Button variant="ghost" onClick={()=>void loadContent(true)}>{t("common.retry")}</Button></div>
  if (!objectId) {
    return (
      <section className="space-y-4 px-4 py-6 sm:px-8">
        {directoryParams.has("path") || directoryParams.has("cursor") ? (
          <WorkspaceDirectory workspaceId={workspaceId} directoryParams={directoryParams} notice={!canWrite && <Notice>{t(access.workspace.status === "archived" ? "workspaceLifecycle.readOnly" : "interaction.readOnly")}</Notice>} />
        ) : (
          <>
            {!canWrite && <Notice>{t(access.workspace.status === "archived" ? "workspaceLifecycle.readOnly" : "interaction.readOnly")}</Notice>}
            <WorkspaceFilesNavigator key={workspaceId} workspace={access.workspace} canWrite={canWrite} />
          </>
        )}
      </section>
    )
  }

  return (
    <section className="flex min-h-[calc(100svh-5rem)] flex-col overflow-hidden bg-background">
      {group && readable && object && version && workspaceId && <div className="px-2"><AddFileToConversation file={{ workspaceId, objectId: object.id, versionId: version.id, label: object.name }} /></div>}
      {!canWrite && object && <div className="p-4"><Notice>{t(access.workspace.status === "archived" ? "workspaceLifecycle.readOnly" : "interaction.readOnly")}</Notice>
        {isDirty && <div className="mt-2"><p className="text-sm">{t("interaction.draftRetained")}</p><Button variant="outline" onClick={() => downloadTextFile(object?.name ?? "draft.txt", content, "text/plain")}>{t("interaction.exportDraft")}</Button></div>}
      </div>}
      {navigationGuard}
      {!object && isDirty && <Notice>{t("interaction.draftRetained")} <Button variant="outline" onClick={() => downloadTextFile("draft.txt", content, "text/plain")}>{t("interaction.exportDraft")}</Button></Notice>}
      {saveState === "uncertain" && <Notice tone="warning">{t("workbench.uncertainSave")} <Button variant="link" onClick={async () => {
        if (!accessToken || !workspaceId || !objectId) return
        const owns = captureScope()
        try {
          const server = await getWorkspaceObjectContentDeduped(accessToken, workspaceId, objectId)
          if (!owns()) return
          if (server.content === editor.snapshot.content) {
            setObject(server.object); setVersion(server.version); setSavedContent(server.content); setSaveState("idle"); setError(null)
          } else { setSaveState("conflict"); setError(t("workspace.feedback.conflict")) }
        } catch (cause) { if (owns()) reportActionError(cause, t("common.loadFailed"), t("common.loadFailed"), "read") }
      }}>{t("workbench.verifySave")}</Button></Notice>}
      {createUncertain && <Notice tone="warning">{t("interaction.uncertainCreate")}</Notice>}
      {accessResource.error && <Notice tone="warning">{t("interaction.refreshUnavailable")} <Button variant="link" onClick={() => void accessResource.reload()}>{t("common.retry")}</Button></Notice>}
      {error && object ? (
        <div
          className={cn(
            "mx-2 rounded-lg border px-4 py-3 text-sm sm:mx-6",
            saveState === "conflict"
              ? "border-amber-200 bg-amber-50 text-amber-900"
              : "border-destructive/20 bg-destructive/10 text-destructive"
          )}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>
              {saveState === "conflict" ? t("workspace.feedback.conflict") : error}
            </span>
            {saveState === "conflict" ? (
              <span className="flex items-center gap-2">
                <Button type="button" variant="outline" size="sm" onClick={async () => { if (await confirm({ title: t("interaction.unsavedTitle"), description: t("interaction.reloadDiscard"), confirmLabel: t("workspace.actions.reload") })) void loadContent(false, true) }}>
                  <RefreshCwIcon />
                  {t("workspace.actions.reload")}
                </Button>
                {canWrite && <Button type="button" variant="outline" size="sm" onClick={() => void saveAsFile()}>
                  <CopyPlusIcon />
                  {t("workspace.actions.saveAs")}
                </Button>}
              </span>
            ) : null}
          </div>
        </div>
      ) : null}

      <div className="min-h-0 flex-1 overflow-auto">
        {isLoading ? (
          <div className="flex h-full min-h-[520px] items-center justify-center text-sm text-muted-foreground">
            {t("workspace.preview.loadingFile")}
          </div>
        ) : !object ? (
          <EmptyState
            className="m-6"
            title={error ?? t("workspace.preview.selectFile")}
            action={<Button variant="outline" onClick={async () => {
              if (isDirty && !(await confirm({ title: t("interaction.unsavedTitle"), description: t("interaction.reloadDiscard"), confirmLabel: t("workspace.actions.reload") }))) return
              if (deletedObjectRouteRef.current === contentScope) void openRemainingFile()
              else void loadContent(false, true)
            }}>{t("workspace.actions.reload")}</Button>}
          />
        ) : isWorkspaceImage(object.mime_type) ? (
          <WorkspaceImagePreview key={`${accessToken}:${object.id}:${object.current_version_id}`} object={object} onReadError={handleImageReadError} />
        ) : object && !inlineText ? <p className="p-4">{t("fileReferences.previewUnavailable")} <Button variant="link" onClick={exportObject}>{t("workspaceLifecycle.download")}</Button></p> : isEditing && canWrite ? (
          <React.Suspense
            fallback={
              <div
                role="status"
                className="flex h-full min-h-[560px] items-center justify-center text-sm text-muted-foreground"
              >
                {t("workspace.preview.loadingEditor")}
              </div>
            }
          >
            <WorkspaceCodeEditor
              cursor={editor.cursor}
              onCursorChange={editor.setCursor}
              object={object}
              value={content}
              onChange={setContent}
            />
          </React.Suspense>
        ) : (
          <div className={cn("mx-auto min-h-full", isFullWidth ? "max-w-none" : "max-w-6xl")}>
            <WorkspaceDocumentPreview object={object} content={savedContent} compact={isCompact} />
          </div>
        )}
      </div>

      <HistoryModal
        canRestore={canWrite && !isSaving}
        open={isHistoryOpen}
        object={object}
        version={version}
        versions={versions}
        nextCursor={nextVersionCursor}
        loadingVersions={loadingVersions}
        onMore={() => { if (nextVersionCursor && !loadingVersions) void loadVersions(nextVersionCursor) }}
        previewVersion={previewVersion}
        previewContent={previewContent}
        isPreviewLoading={isPreviewLoading}
        onClose={() => setIsHistoryOpen(false)}
        onPreview={(targetVersion) => void previewHistoricalVersion(targetVersion)}
        onRestore={(targetVersion) => void restoreHistoricalVersion(targetVersion)}
      />
    </section>
  )
}
