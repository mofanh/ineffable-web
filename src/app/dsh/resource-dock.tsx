import { notify } from "@/lib/app/notifications"
import { createContext, lazy, Suspense, useCallback, useContext, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { FolderOpenIcon } from "lucide-react"
import { useTranslation } from "react-i18next"
import { PreviewDocument } from "@/features/sandbox-preview/preview-document"
import { DockActions, DocumentAnchor, OpenResource, type ResourceActions } from "./resource-actions"
import { DockLayout, dockPaneIds, findTabPane, getPane, type DockIntents, type DockLabels, type LayoutState, type TabRecord } from "@deepseek-ai/dsh-client-ui-dockkit"
import { AppDialog } from "@/components/app"
import { Button } from "@/components/ui/button"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { DocumentTitle } from "@/features/workspace/model/document-tab-title"
import { DocumentScope, editorKey, useDocumentBook } from "@/features/workspace/model/document-editors"
import { useAuthSession } from "@/features/auth/app-session"
import { AppHeaderProvider, useAppHeader } from "@/app/shell/app-header-context"
import { RouteLoading } from "@/components/app/route-loading"
import { FileLocations, MachineFiles } from "@/features/workspace/components/workbench-files"
import { PinnedWorkspaceDocumentView } from "@/features/workspace/components/pinned-workspace-document"
import { targetOf } from "./resource-address"
import { CompassGlyph, FileTypeIcon, IconApiOutlineRegular, PathLabel } from "./document-primitives.js"
import type { ResourceAnchor, ResourceNavigation } from "./use-resource-navigation"
import type { BreadcrumbEntry } from "@/routes/navigation"
import { ResourceGuide } from "./resource-guide"
import { useWorkbenchPluginCatalog } from "@/features/plugins/workbench-plugin-api"

const AutomationDocument = lazy(async () => ({ default: (await import("@/features/automations/automation-document")).AutomationDocument }))
const TerminalDocument = lazy(async () => ({default:(await import("@/features/workspace/components/sandbox-terminal")).SandboxTerminal}))
const ChildDocument = lazy(async () => ({default:(await import("@/features/chat/components/session-panel")).ChildDocument}))
const ConversationDocument = lazy(async () => ({default:(await import("@/features/chat/components/conversation-document")).ConversationDocument}))
const MachineWorkspaceChangesDocument = lazy(async () => ({default:(await import("@/features/chat/components/machine-workspace-changes-document")).MachineWorkspaceChangesDocument}))
const CompactionDocument = lazy(async () => ({default:(await import("@/features/chat/components/compaction-document")).CompactionDocument}))
const PlanReviewDocument = lazy(async () => ({default:(await import("@/features/chat/components/plan-review-document")).PlanReviewDocument}))
const LiveDocument = lazy(async () => ({ default: (await import("@/pages/workspace-object-editor-page")).LiveWorkspaceObjectEditor }))

const DockPresentation = createContext<LayoutState | null>(null)

function retainTab(tab: TabRecord) {
  return tab.kind === "files" || tab.kind === "workspace-file" || tab.kind === "sandbox-file" || tab.kind === "terminal" || tab.kind === "compaction"
}

function visiblePane(layout: LayoutState | null, tabId: TabRecord["id"]) {
  if (!layout?.tabs[tabId]) return
  const pane = findTabPane(layout, tabId)
  if (pane.host === "float" || (layout.expanded && pane.activeTabId === tabId)) return pane
}

function usePanePresentation(id: TabRecord["id"]) {
  const layout = useContext(DockPresentation)
  const pane = visiblePane(layout, id)
  return { visible: pane !== undefined, focused: pane !== undefined && pane.id === layout?.activePaneId }
}

function TerminalPane({ id, environment, session }: { id: TabRecord["id"]; environment: string; session: string }) {
  const presentation = usePanePresentation(id)
  return <TerminalDocument tabId={id} environment={environment} session={session}
    {...presentation} />
}

function FileLocationsPane({ id, sandboxAvailable, workspaceAvailable }: { id: TabRecord["id"]; sandboxAvailable: boolean; workspaceAvailable: boolean }) {
  const { focused } = usePanePresentation(id)
  return <FileLocations terminalForeground={focused} sandboxAvailable={sandboxAvailable} workspaceAvailable={workspaceAvailable} />
}

function ResourceBreadcrumbs({ crumbs }: { crumbs: BreadcrumbEntry[] }) {
  const { t } = useTranslation()
  const parents = crumbs.slice(0, -1).filter(crumb => crumb.open)
  const openFolderLabel = t("workspace.actions.openFolder")
  return <>
    {parents.length > 0 && <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size="icon-sm" variant="ghost" className="shrink-0" aria-label={openFolderLabel} title={openFolderLabel}>
          <FolderOpenIcon aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-48">
        {parents.map((crumb, index) => <DropdownMenuItem key={index} onSelect={crumb.open} title={crumb.label}>
          <span className="truncate">{crumb.label}</span>
        </DropdownMenuItem>)}
      </DropdownMenuContent>
    </DropdownMenu>}
    <PathLabel path={crumbs.map(crumb => crumb.label).join("/")} />
  </>
}

function DocumentPane({ tab, scope, navigationAnchor, consumeAnchor, registerReader, canNavigateFrom, sandboxAvailable, workspaceAvailable, sourcePending, retrySources }: {
  tab: TabRecord
  scope: string
  navigationAnchor: ResourceAnchor | null
  consumeAnchor: ResourceNavigation["consumeAnchor"]
  registerReader: ResourceNavigation["registerReader"]
  canNavigateFrom: (tabId: TabRecord["id"], address: string, requireFocus?: boolean) => boolean
  sandboxAvailable: boolean
  workspaceAvailable: boolean
  sourcePending: boolean
  retrySources?: () => void
}) {
  const { t } = useTranslation()
  const { headerContent } = useAppHeader()
  const dock = useContext(DockActions)
  const openResource = dock?.openResource
  const compare = dock?.compare
  const { id: tabId, contentId: address } = tab
  const tabActions = useMemo<ResourceActions | null>(() => openResource && compare ? {
    openResource(target, options) {
      if (!canNavigateFrom(tabId, address, target.kind === "terminal")) return false
      return openResource(target, {
        ...options, origin: { tabId, address },
      })
    },
    compare(before, after) {
      if (canNavigateFrom(tabId, address)) compare(before, after)
    },
  } : null, [openResource, compare, canNavigateFrom, tabId, address])
  const target = useMemo(() => targetOf(tab.contentId), [tab.contentId])
  const directory = useMemo(() => {
    const params = new URLSearchParams()
    if (target.kind === "workspace") {
      if (target.path) params.set("path", target.path)
      if (target.cursor) params.set("cursor", target.cursor)
    }
    return params
  }, [target])
  const pinned = useMemo(() => target.kind === "document" && target.version ? {
    workspaceId: target.workspace, objectId: target.object, versionId: target.version, label: "",
  } : null, [target])
  const scroll = useRef<HTMLDivElement>(null)
  const followed = useRef<{ request: ResourceAnchor; moved: boolean } | null>(null)
  const cancelRestore = useRef<(() => void) | null>(null)
  const followAnchor = useCallback((jump: (hash: string) => boolean) => {
    if (!navigationAnchor || followed.current?.request === navigationAnchor) return
    const moved = jump(navigationAnchor.hash)
    followed.current = { request: navigationAnchor, moved }
    if (moved) cancelRestore.current?.()
    consumeAnchor(navigationAnchor)
  }, [navigationAnchor, consumeAnchor])
  const positionKey = "ineffable.read." + scope + "." + tab.id
  const terminal = target.kind === "terminal"
  useLayoutEffect(() => {
    const node = scroll.current
    if (!node || terminal || scope.includes(".draft.")) return
    let position = 0
    try {
      const saved = JSON.parse(localStorage.getItem(positionKey) ?? "null")
      const offset = typeof saved === "number" ? saved : saved?.address === tab.contentId ? saved.offset : null
      if (typeof offset === "number" && Number.isFinite(offset) && offset > 0) {
        position = offset
        if (typeof saved === "number") localStorage.setItem(positionKey, JSON.stringify({ address: tab.contentId, offset }))
      }
    } catch { /* private mode */ }
    let saved = position
    let persisted = position
    let restoring = position > 0 && !followed.current?.moved
    let maySave = true
    const persistPosition = () => {
      if (!maySave || persisted === saved) return
      try {
        localStorage.setItem(positionKey, JSON.stringify({ address: tab.contentId, offset: saved }))
        persisted = saved
      } catch { /* storage unavailable */ }
    }
    const restore = () => {
      if (!maySave || node.clientHeight === 0) return
      const bottom = node.scrollHeight - node.clientHeight
      if (saved > bottom && node.scrollTop >= bottom - 1) restoring = true
      if (!restoring) return
      node.scrollTop = Math.min(saved, bottom)
      restoring = saved > bottom
    }
    const observer = new ResizeObserver(restore)
    const saveAnchorPosition = () => {
      restoring = false
      if (maySave && node.clientHeight > 0) {
        saved = node.scrollTop
        persistPosition()
      }
    }
    cancelRestore.current = saveAnchorPosition
    const unregister = registerReader(scope, () => {
      maySave = false
      observer.disconnect()
    })
    if (followed.current?.moved) saveAnchorPosition()
    observer.observe(node)
    if (node.firstElementChild) observer.observe(node.firstElementChild)
    restore()
    const trackPosition = () => {
      if (!maySave || node.clientHeight === 0) return
      const offset = node.scrollTop
      // A short loading/error body can clamp scrolling without changing the reader's position.
      if (offset < saved && offset >= node.scrollHeight - node.clientHeight - 1) return
      restoring = false
      saved = offset
    }
    const rememberPosition = () => {
      trackPosition()
      persistPosition()
    }
    node.addEventListener("scroll", trackPosition, { passive: true })
    node.addEventListener("scrollend", rememberPosition)
    window.addEventListener("pagehide", rememberPosition)
    return () => {
      rememberPosition()
      observer.disconnect()
      cancelRestore.current = null
      unregister()
      node.removeEventListener("scroll", trackPosition)
      node.removeEventListener("scrollend", rememberPosition)
      window.removeEventListener("pagehide", rememberPosition)
    }
  }, [positionKey, scope, tab.contentId, registerReader, terminal])
  let body
  const readsSandbox = ["machine", "machine-changes", "terminal", "preview"].includes(target.kind)
  const readsWorkspace = target.kind === "workspace" || target.kind === "document"
  const requiresSource = readsSandbox || readsWorkspace || target.kind === "locations"
  if (requiresSource && sourcePending) body = <RouteLoading />
  else if (requiresSource && retrySources) body = <div className="flex items-center gap-2 p-4 text-sm text-muted-foreground">
    <span role="status">{t("workbenchPlugins.sourcesUnavailable")}</span>
    <Button type="button" size="sm" variant="ghost" onClick={retrySources}>{t("common.retry")}</Button>
  </div>
  else if ((readsSandbox && !sandboxAvailable) || (readsWorkspace && !workspaceAvailable)) {
    body = <p role="status" className="p-4 text-sm text-muted-foreground">{t("workbenchPlugins.sourceDisabled")}</p>
  }
  else if (target.kind === "terminal") body = <TerminalPane id={tab.id} environment={target.environment} session={target.session} />
  else if (target.kind === "automation") body = <AutomationDocument key={tab.contentId} id={target.id} />
  else if (target.kind === "preview") body = <PreviewDocument key={tab.contentId} exposure={target.exposure} />
  else if (target.kind === "conversation") body = <ConversationDocument key={tab.contentId} conversation={target.conversation} />
  else if (target.kind === "child") body = <ChildDocument key={tab.contentId} conversation={target.conversation} agent={target.agent} />
  else if (target.kind === "machine-changes") body = scope.endsWith(".conversation." + target.conversation)
    ? <MachineWorkspaceChangesDocument key={tab.contentId} conversation={target.conversation} execution={target.execution} />
    : <p role="status" className="p-4">{t("fileReferences.unavailable")}</p>
  else if (target.kind === "plan") body = scope.endsWith(".conversation." + target.conversation)
    ? <PlanReviewDocument key={tab.contentId} conversation={target.conversation} review={target.review} />
    : <p role="status" className="p-4">{t("fileReferences.unavailable")}</p>
  else if (target.kind === "compaction") body = scope.endsWith(".conversation." + target.conversation)
    ? <CompactionDocument key={tab.contentId} conversation={target.conversation} record={target.record} />
    : <p role="status" className="p-4">{t("fileReferences.unavailable")}</p>
  else if (target.kind === "locations") body = <FileLocationsPane id={tab.id} sandboxAvailable={sandboxAvailable} workspaceAvailable={workspaceAvailable} />
  else if (target.kind === "machine") body = <MachineFiles key={tab.contentId} target={target} />
  else if (target.kind === "invalid") body = <p role="status" className="p-4">{t("fileReferences.unavailable")}</p>
  else if (pinned) body = <PinnedWorkspaceDocumentView file={pinned} />
  else body = <LiveDocument tabId={tab.id} workspaceId={target.workspace} objectId={target.kind === "document" ? target.object : undefined} directoryParams={directory} />
  const fileTarget = ["locations", "workspace", "document", "machine"].includes(target.kind)
  return <DockActions.Provider value={tabActions}>
    <div className="flex h-full min-h-0 min-w-0 flex-col">
      {(headerContent || fileTarget) && <header data-resource-pathbar className="flex min-h-[38px] shrink-0 flex-wrap items-center gap-x-2 border-b px-2">
        {target.kind !== "locations" && <OpenResource className="shrink-0 rounded px-1 py-1 text-xs text-muted-foreground hover:bg-muted hover:text-foreground" target={{ kind: "locations" }}>{t("workbench.files")}</OpenResource>}
        <nav className="flex min-w-0 flex-1 basis-28 items-center gap-1" aria-label={t("workbench.files")}>
          {target.kind === "locations" ? <PathLabel path={t("fileBrowser.locations")} className="pl-2" />
            : headerContent?.leading ?? (headerContent?.breadcrumbs && <ResourceBreadcrumbs crumbs={headerContent.breadcrumbs} />)}
        </nav>
        {headerContent?.trailing}
      </header>}
      <div ref={scroll} data-resource-scroll className={"min-h-0 min-w-0 flex-1 " + (terminal ? "overflow-hidden" : "overflow-auto")}>
        <div className={terminal || target.kind === "preview" ? "h-full" : "min-h-full"}>
          <DocumentAnchor.Provider value={navigationAnchor ? followAnchor : null}>
            <Suspense fallback={<RouteLoading />}>{body}</Suspense>
          </DocumentAnchor.Provider>
        </div>
      </div>
    </div>
  </DockActions.Provider>
}

export function ResourceDock({ navigation, chrome, visible }: { navigation: ResourceNavigation; chrome: ReactNode; visible: boolean }) {
  const { t } = useTranslation()
  const { tabs, layout, scope, anchor, consumeAnchor, registerReader } = navigation
  const book = useDocumentBook()
  const { accessToken } = useAuthSession()
  const hasSourceTabs = Boolean(layout?.expanded || Object.values(layout?.tabs ?? {}).some(tab => retainTab(tab) || tab.kind === "machine-changes"))
  const sourceCatalog = useWorkbenchPluginCatalog(hasSourceTabs)
  const sources = sourceCatalog.data?.sources
  const sandboxAvailable = sources?.find(item => item.source === "sandbox")?.enabled ?? true
  const workspaceAvailable = sources?.find(item => item.source === "workspace")?.enabled ?? true
  const sourcePending = hasSourceTabs && (sourceCatalog.state === "idle" || sourceCatalog.isLoading)
  const retrySources = sourceCatalog.state === "error" ? sourceCatalog.reload : undefined
  const [closing, setClosing] = useState<{scope: string; id: string; editor: string; address: string} | null>(null)
  const liveScope = useRef(scope)
  useLayoutEffect(() => { liveScope.current = scope; return () => { liveScope.current = "" } }, [scope])
  const shown = useRef(visible)
  useLayoutEffect(() => { shown.current = visible; return () => { shown.current = false } }, [visible])
  const canNavigateFrom = useCallback((tabId: TabRecord["id"], address: string, requireFocus = false) => {
    const current = tabs.getSnapshot(scope)
    if (!shown.current || !current || current.tabs[tabId]?.contentId !== address) return false
    const pane = visiblePane(current, tabId)
    return pane !== undefined && (!requireFocus || pane.id === current.activePaneId)
  }, [scope, tabs])
  const documentKey = useCallback((address: string) => {
    const target = targetOf(address)
    if (target.kind === "automation") return editorKey(scope, "automation", target.id)
    return target.kind === "document" && !target.version ? editorKey(scope, target.workspace, target.object) : undefined
  }, [scope])
  const closeOne = useCallback((id: string, key?: string) => {
    if (liveScope.current !== scope || (key && book.resource(key)?.snapshot.saving)) return
    const tab = tabs.getSnapshot(scope)?.tabs[id as TabRecord["id"]]
    const target = tab ? targetOf(tab.contentId) : null
    tabs.close(id)
    if (target?.kind === "conversation") {
      const row = document.querySelector<HTMLElement>(`[data-row-key="session:${CSS.escape(target.conversation)}"]`)
      const opener = document.querySelector<HTMLElement>("[data-resource-opener]")
      const focus = row ?? opener
      focus?.focus({ preventScroll: true })
    }
    if (key) book.close(key)
    setClosing(null)
  }, [scope, tabs, book])
  const intents = useMemo<DockIntents>(() => {
    const commit = (name: string, ...args: unknown[]) => tabs.action(name, ...args)
    return {
      focusTab: id => commit("focusTab", id), focusPane: id => commit("focusPane", id),
      splitPane: id => commit("splitPane", id),
      addTab: paneId => tabs.openGuide(paneId),
      closeTab: id => {
        const items = tabs.getSnapshot()?.tabs
        const tab = items?.[id]
        if (!tab) return
        const last = Object.values(items!).filter(item => item.contentId === tab.contentId).length === 1
        const key = last ? documentKey(tab.contentId) : undefined
        const editor = key ? book.resource(key) : undefined
        if (editor?.snapshot.saving) {
          notify.info({ title: t("workspace.actions.saving") })
          return
        }
        if (key && editor?.dirty) setClosing({ scope, id, editor: key, address: tab.contentId })
        else closeOne(id, key)
      },
      duplicateTab: id => commit("duplicateTab", id), floatTab: (id, rect) => commit("floatTab", id, rect),
      unfloatPane: id => commit("unfloatPane", id), placeTab: (id, pane, at) => commit("placeTab", id, pane, at),
      dropTab: (id, pane, zone) => commit("dropTab", id, pane, zone), moveFloat: (id, x, y) => tabs.action("moveFloat", id, x, y),
      resizeFloat: (id, rect) => tabs.action("resizeFloat", id, rect), resizeSplit: (id, sizes) => tabs.action("resizeSplit", id, sizes),
    }
  }, [tabs, book, scope, closeOne, documentKey, t])
  const labels: DockLabels = {
    emptyPane: t("resourceGuide.start"), addTab: t("workbench.addTab"), closeTab: t("workbench.closeTab"),
    splitPane: t("workbench.compare"), splitPaneNarrow: t("workbench.tooNarrow"), splitPaneDisabled: t("workbench.twoPanes"),
    dockFloat: t("workbench.dock"), closeFloat: t("workbench.closeTab"),
    dropZone: { left: t("workbench.left"), right: t("workbench.right"), center: t("workbench.dock"), top: t("workbench.top"), bottom: t("workbench.bottom") },
  }
  const renderTab = useCallback((tab: TabRecord) => tab.kind === "guide"
    ? <ResourceGuide key={scope + tab.id} tabId={tab.id} />
    : <AppHeaderProvider key={scope + tab.id + tab.contentId}>
    <DocumentScope.Provider value={scope}>
      <DocumentTitle.Provider value={name => tabs.title(scope, tab.id, name)}>
        <DocumentPane scope={scope} tab={tab}
          navigationAnchor={anchor?.scope === scope && anchor.tabId === tab.id && anchor.address === tab.contentId ? anchor : null}
          sandboxAvailable={sandboxAvailable} workspaceAvailable={workspaceAvailable} sourcePending={sourcePending} retrySources={retrySources}
          consumeAnchor={consumeAnchor} registerReader={registerReader} canNavigateFrom={canNavigateFrom} />
      </DocumentTitle.Provider>
    </DocumentScope.Provider>
  </AppHeaderProvider>, [scope, tabs, anchor, consumeAnchor, registerReader, canNavigateFrom, sandboxAvailable, workspaceAvailable, sourcePending, retrySources])
  const renderTabTitle = (tab: TabRecord) => {
    if (tab.kind === "guide") return <>
      <CompassGlyph className="shrink-0 text-muted-foreground" />
      {t("resourceGuide.start")}
    </>
    if (tab.kind === "files") return <>
      <FileTypeIcon kind="folder" size={16} className="shrink-0" aria-hidden="true" />
      {tab.title}
    </>
    if (tab.kind === "terminal") return <>
      <IconApiOutlineRegular size={16} className="shrink-0" aria-hidden="true" />
      {t("terminalView.title")}
    </>
    const target = targetOf(tab.contentId)
    if (target.kind === "document" && tab.title === t("workbench.files")) return <span title={tab.contentId}>{target.object.slice(0, 8)}{target.version && " · " + target.version.slice(0, 6)}</span>
    return tab.title
  }
  if (!layout) return null
  return <div className="relative flex h-full min-h-0 min-w-0 flex-col [&_[data-dockkit-strip]]:box-content"
    data-slot="resource-dock" data-sidebar-right-session={scope} data-sidebar-right-open={layout.expanded || undefined}>
    <AppDialog open={!!closing && closing.scope === scope} title={t("interaction.unsavedTitle")} description={t("interaction.unsavedHint")} onOpenChange={open => { if (!open) setClosing(null) }}>
      <div className="flex justify-end gap-2"><Button variant="ghost" onClick={() => setClosing(null)}>{t("common.cancel")}</Button>
        <Button variant="outline" onClick={() => { if (closing) closeOne(closing.id, closing.editor) }}>{t("workspace.actions.discard")}</Button>
        <Button onClick={async () => {
          if (!closing || !accessToken) return
          const doc = book.resource(closing.editor)
          const revision = doc?.revision
          if (!doc || doc.snapshot.saving) return
          const saved = await doc.save(accessToken)
          if (book.resource(closing.editor) !== doc) return
          if (saved && !doc.dirty && doc.revision === revision) {
            tabs.close(closing.id, closing.scope, closing.address)
            book.close(closing.editor, doc)
            if (liveScope.current === closing.scope) setClosing(null)
          } else if (liveScope.current === closing.scope) {
            tabs.action("focusTab", closing.id)
            setClosing(null)
          }
        }}>{t("workspace.actions.save")}</Button></div>
    </AppDialog>
    <DockPresentation.Provider value={visible ? layout : null}>
      <DockLayout key={scope} state={layout} active={visible} keepMounted={retainTab}
        intents={intents} labels={labels} canSplit={dockPaneIds(layout).length < 2} dropZones="horizontal" chrome={chrome}
        canAddTab={pane => !getPane(layout, pane).tabs.some(id => layout.tabs[id]?.kind === "guide")} canCloseTab={tabs.canClose}
        renderTab={renderTab} renderTabTitle={renderTabTitle} onRoom={fits => tabs.measure(pane => fits.get(pane)?.row ?? true)} />
    </DockPresentation.Provider>
  </div>
}
