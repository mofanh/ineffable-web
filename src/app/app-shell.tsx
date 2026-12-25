import { Fragment, Suspense, lazy, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react"
import type { TFunction } from "i18next"
import type { Workspace } from "@/features/workspace/api/workspace-api"
import type { BreadcrumbEntry } from "@/routes/navigation"
import { Breadcrumb, BreadcrumbItem, BreadcrumbLink, BreadcrumbList, BreadcrumbSeparator } from "@/components/ui/breadcrumb"
import { Link, Outlet, useLocation, useNavigate, useNavigationType } from "react-router-dom"
import { useTranslation } from "react-i18next"
import { MaximizeIcon, MinimizeIcon, MessageSquareTextIcon, PanelRightIcon } from "lucide-react"
import "@deepseek-ai/dsh-client-ui-theme/src/styles/base.css"
import "@deepseek-ai/dsh-client-ui-theme/src/styles/shiki.css"

import { ChatWorkbench } from "@/components/chat-workbench"
import { AppPage, AppPageNavigationContext } from "@/components/app/app-page"
import { RouteLoading } from "@/components/app/route-loading"
import { Button } from "@/components/ui/button"
import { SidebarProvider, SidebarTrigger } from "@/components/ui/sidebar"
import { useAuthSession, useConversationSession, useWorkspaceSession } from "@/features/auth/app-session"
import { cn } from "@/lib/utils"
import { conversationPath } from "@/routes/conversation-path"
import { getRouteKind, getRouteMeta } from "@/routes/navigation"

import { SettingsOverlayProvider } from "@/app/shell/settings-overlay-context"

import { useWorkbenchProfile } from "@/app/dsh/workbench-profile"
import { createChatSelection, ConversationListScroller, ConversationReturnContext, FrameSeats, NewSessionAction, type ConversationNavigationSeat, type SidebarGeometry } from "@/app/dsh/frame-seats"
import { ConversationDrag, DockActions, type ResourceActions } from "@/app/dsh/resource-actions"
import { ResourceDock } from "@/app/dsh/resource-dock"
import { matchSidebarShortcut } from "@/app/dsh/sidebar-shortcuts.js"
import { useResourceNavigation, type ResourceNavigation } from "@/app/dsh/use-resource-navigation"
import type { ProductFrame } from "@/app/dsh/client-profile.js"
import "@/app/dsh/conversation-chrome.css"

type Geometry = { width: number; drawer: boolean; columns: { sidebar: number; right: number }; navigationExpanded: boolean }

const DshSidebar = lazy(() => import("@/app/dsh/sidebar").then(module => ({ default: module.DshSidebar })))

export function AppShell() {
  const { frame, tabs } = useWorkbenchProfile()
  const dock = useResourceNavigation(tabs)
  return <SettingsOverlayProvider>
    <WorkbenchFrame frame={frame} dock={dock} />
  </SettingsOverlayProvider>
}

function WorkbenchFrame({ frame, dock }: { frame: ProductFrame; dock: ResourceNavigation }) {
  const state = useSyncExternalStore(frame.subscribe, frame.getSnapshot)
  const { width, open, drawer, columns } = frame.geometry(state)
  const { conversations, currentConversationId } = useConversationSession()
  const title = useMemo(() => conversations.find(item => item.id === currentConversationId)?.title, [conversations, currentConversationId])
  const [boundFrame, setBoundFrame] = useState<ProductFrame | null>(null)
  useLayoutEffect(() => {
    frame.selectSession(currentConversationId ?? dock.scope, title)
    setBoundFrame(frame)
  }, [frame, currentConversationId, dock.scope, title])
  if (boundFrame !== frame) return <RouteLoading />
  const setOpen = (next: boolean) => { if (next !== open) frame.toggleSidebar() }
  return <SidebarProvider compact={false} open={open} onOpenChange={setOpen} persistCookie={false} className="relative h-svh min-h-0 overflow-hidden">
    <WorkbenchContent frame={frame} dock={dock} geometry={{ width, drawer, navigationExpanded: open, columns: { sidebar: columns.sidebar, right: columns.rightbar } }} />
  </SidebarProvider>
}

function WorkbenchContent({ frame, dock, geometry }: {
  dock: ResourceNavigation
  frame: ProductFrame; geometry: Geometry
}) {
  const { t } = useTranslation()
  const { pathname, key: navigationKey, state } = useLocation()
  const navigationType = useNavigationType()
  const navigate = useNavigate()
  const kind = getRouteKind(pathname)
  const { drawer, columns, navigationExpanded } = geometry
  const { currentWorkspace, workspaces } = useWorkspaceSession()
  const { currentSessionId } = useAuthSession()
  const { currentConversationId, conversations, getConversationSelectionIdentity, selectionVersion } = useConversationSession()
  const [headerTarget, setHeaderTarget] = useState<HTMLDivElement | null>(null)
  const [navigationSeat, setNavigationSeat] = useState<ConversationNavigationSeat | null>(null)
  const [sidebarConversationId, setSidebarConversationId] = useState<string | null>(null)
  const [hasDraft, setHasDraft] = useState(false)
  const conversationReturn = useMemo(() => ({
    selection: createChatSelection(),
    registerSidebarConversation(id: string) {
      setSidebarConversationId(id)
      return () => setSidebarConversationId(current => current === id ? null : current)
    },
    setHasDraft,
  }), [])
  const newSessionAction = useRef<(() => void) | null>(null)
  const resourceSection = useRef<HTMLElement>(null)
  const resourceOpener = useRef<HTMLButtonElement>(null)
  const pageNavigationOpener = useRef<HTMLButtonElement>(null)
  const pendingFocus = useRef<"resource" | "opener" | null>(null)
  const hasResource = !!dock.layout?.expanded || !!dock.layout?.floats.length
  const global = kind === "global"
  const draftToResume = !currentConversationId && (hasDraft ||
    Object.values(dock.layout?.tabs ?? {}).some(tab => tab.kind !== "guide"))
  const showPageReturn = drawer || !navigationExpanded || draftToResume ||
    (currentConversationId !== null && sidebarConversationId !== currentConversationId)
  const globalRoute = global ? getRouteMeta(pathname) : undefined
  const breadcrumbs = global
    ? getWorkspaceBreadcrumbs(pathname, currentWorkspace, workspaces, t) ?? globalRoute?.breadcrumbs ?? []
    : []
  const ancestors = breadcrumbs.slice(0, -1)
  const compact = columns.right === 0
  const resourceFocused = hasResource && (compact || dock.layout?.mode === "fullscreen")
  // Preserve the interacted surface and its portals when side-by-side space disappears.
  const initialCompactChat = state?.showCompactChat === true ? navigationKey : null
  const [compactChat, setCompactChat] = useState<string | null>(initialCompactChat)
  const [compactNavigationKey, setCompactNavigationKey] = useState(navigationKey)
  if (compactNavigationKey !== navigationKey) {
    setCompactNavigationKey(navigationKey)
    setCompactChat(initialCompactChat)
  }
  const showResource = global || (hasResource && (!compact || compactChat !== navigationKey))
  const showChat = !global && (!showResource || !resourceFocused)

  const focusPageNavigation = state?.focusPageNavigation === true
  useEffect(() => {
    if (!focusPageNavigation || navigationType !== "PUSH") return
    const focusFrame = requestAnimationFrame(() => {
      const opener = pageNavigationOpener.current
      if (document.activeElement === document.body && !opener?.closest("[inert]")) {
        opener?.focus({ preventScroll: true })
      }
    })
    return () => cancelAnimationFrame(focusFrame)
  }, [focusPageNavigation, navigationKey, navigationType])

  const revealChat = useCallback((id: string | null = currentConversationId, directoryDraft?: string) => {
    if ((global || (dock.presetDraft && id === null)) && window.location.pathname === pathname) {
      void navigate(conversationPath(id), { state: { showCompactChat: true,
        ...(directoryDraft ? { directoryDraft, directoryDraftSession: currentSessionId } : {}) } })
    }
    if (dock.layout?.mode === "fullscreen") dock.tabs.action("setMode", "push")
    setCompactChat(navigationKey)
    if (drawer && navigationExpanded) frame.toggleSidebar()
  }, [navigationKey, global, navigate, drawer, frame, navigationExpanded, currentConversationId, currentSessionId, pathname, dock.presetDraft, dock.layout?.mode, dock.tabs])

  useEffect(() => {
    const show = () => revealChat()
    window.addEventListener("ineffable:right-sidebar:open", show)
    return () => window.removeEventListener("ineffable:right-sidebar:open", show)
  }, [revealChat])

  const revealNewChat = useCallback((directoryDraft?: string) => {
    const outcome = dock.newDraft()
    if (outcome instanceof Promise) return outcome.then(accepted => accepted ? revealChat(null, directoryDraft) : false as const)
    if (outcome === false) return false
    revealChat(null, directoryDraft)
  }, [revealChat, dock])

  function openResource() {
    if (!dock.tabs.getSnapshot()) return
    pendingFocus.current = "resource"
    dock.reveal()
    setCompactChat(null)
  }

  const { openResource: openInDock, compare: compareInDock, openFilesShortcut } = dock
  const actions = useMemo<ResourceActions>(() => ({
    openResource(target, options) {
      if (!openInDock(target, options)) return false
      setCompactChat(null)
      if (global) void navigate(conversationPath(currentConversationId))
      return true
    },
    compare(before, after) {
      compareInDock(before, after)
      setCompactChat(null)
    },
  }), [openInDock, compareInDock, global, currentConversationId, navigate])

  const [draggedConversation, setDraggedConversation] = useState<{id: string; session: string; selection: number} | null>(null)
  const dragEnabled = !global && !drawer && !compact && !resourceFocused && !!currentSessionId
  const dropTarget = dragEnabled && draggedConversation?.session === currentSessionId &&
    draggedConversation.selection === selectionVersion && draggedConversation.id !== currentConversationId &&
    conversations.some(item => item.id === draggedConversation.id && item.status !== "archived") ? draggedConversation : null
  const dragActions = {
    enabled: dragEnabled,
    start(id: string, event: React.DragEvent<HTMLElement>) {
      if (!dragEnabled || !currentSessionId || id === currentConversationId) return
      event.dataTransfer.setData("application/x-ineffable-conversation", id)
      setDraggedConversation({ id, session: currentSessionId, selection: getConversationSelectionIdentity().version })
    },
    end() { setDraggedConversation(null) },
  }

  useEffect(() => {
    if (global) return
    const openFiles = (event: KeyboardEvent) => {
      if (!matchSidebarShortcut(event, ["workspace.files"]) || !dock.tabs.getSnapshot()) return
      event.preventDefault()
      if (!showResource) pendingFocus.current = "resource"
      openFilesShortcut(event.target instanceof Element ? event.target : document.activeElement)
      setCompactChat(null)
    }
    window.addEventListener("keydown", openFiles)
    return () => window.removeEventListener("keydown", openFiles)
  }, [dock.tabs, global, openFilesShortcut, showResource])

  useLayoutEffect(() => {
    frame.showRightbar(showResource && !global, resourceFocused)
  }, [frame, showResource, global, resourceFocused])
  useLayoutEffect(() => {
    if (global) return
    const target = pendingFocus.current === "resource" && showResource
      ? resourceSection.current?.querySelector<HTMLElement>('[data-dockkit-pane-active] [role="tab"][aria-selected="true"]')
      : pendingFocus.current === "opener" && !showResource ? resourceOpener.current : null
    if (!target) return
    pendingFocus.current = null
    target.focus({ preventScroll: true })
  }, [global, showResource])

  const chat = (<section aria-label={t("workbench.conversations")} data-slot="chat-workbench" onPointerDownCapture={() => setCompactChat(navigationKey)} onFocusCapture={() => setCompactChat(navigationKey)} className={cn("min-h-0 min-w-0 flex-1 flex-col", showChat ? "flex" : "hidden")}>
            <header data-slot="workbench-conversation-header" className="conversation-header">
              {drawer && showChat ? <SidebarTrigger data-sidebar-opener="" aria-label={t("shell.sidebar.toggle")} title={t("shell.sidebar.toggle")} /> : null}
              <div ref={setHeaderTarget} data-slot="conversation-header-content" className="flex min-w-0 flex-1 items-center gap-1" />
              {!showResource && <button ref={resourceOpener} type="button" data-resource-opener="" className="conversation-header-action" onClick={openResource}
                aria-label={t("workbench.resources")} title={t("workbench.resources")}>
                <PanelRightIcon size={17} aria-hidden="true" />
              </button>}
            </header>
            <ConversationListScroller.Provider value={navigationSeat?.bindScrollerRef ?? null}>
              <ChatWorkbench visible={showChat} presetDraft={dock.presetDraft} headerTarget={headerTarget} navigationTarget={navigationSeat?.target ?? null} onReveal={revealChat} onNewChat={revealNewChat} />
            </ConversationListScroller.Provider>
          </section>)
  const returnLabel = t(global
    ? draftToResume ? "workbench.continueDraft" : "workbench.returnToConversation"
    : "workbench.conversations")
  const returnToConversation = <Button variant="ghost" size="icon-sm" className={global && drawer ? "size-11" : undefined}
    onClick={() => { pendingFocus.current = "opener"; revealChat() }} aria-label={returnLabel} title={returnLabel}><MessageSquareTextIcon /></Button>
  const resourceChrome = <div data-slot="workbench-resource-header" className="flex shrink-0 items-center gap-0.5">
    {!showChat && <>
      {drawer && <SidebarTrigger data-sidebar-opener="" aria-label={t("shell.sidebar.toggle")} title={t("shell.sidebar.toggle")} />}
      {returnToConversation}
    </>}
    {!compact && <Button variant="ghost" size="icon-sm" onClick={() => dock.tabs.action("setMode", resourceFocused ? "push" : "fullscreen")} aria-label={t(resourceFocused ? "workbench.split" : "workbench.focus")} title={t(resourceFocused ? "workbench.split" : "workbench.focus")}>
      {resourceFocused ? <MinimizeIcon /> : <MaximizeIcon />}
    </Button>}
    <Button variant="ghost" size="icon-sm" onClick={() => { pendingFocus.current = "opener"; dock.hide() }} aria-label={t("workbench.closeResource")} title={t("workbench.closeResource")}><PanelRightIcon /></Button>
  </div>
  const resource = (<section ref={resourceSection} aria-label={t("workbench.resources")} data-slot="resource-workbench" onPointerDownCapture={() => setCompactChat(null)} onFocusCapture={() => setCompactChat(null)} className={cn(
            "relative min-h-0 min-w-0 flex-col overflow-hidden bg-background",
            showResource ? "flex" : "hidden",
            "h-full",
            showChat ? "shrink-0 border-l" : "flex-1",
          )}>
            {global ? <>
              {drawer && (
                <div data-slot="workbench-page-navigation" className="flex h-[50px] shrink-0 items-center justify-between px-1">
                  <SidebarTrigger ref={pageNavigationOpener} data-sidebar-opener="" className="size-11" aria-expanded={navigationExpanded}
                    aria-label={t("shell.sidebar.toggle")} title={t("shell.sidebar.toggle")} />
                  {returnToConversation}
                </div>
              )}
              <div data-slot="app-page-scroll" className="min-h-0 min-w-0 flex-1 overflow-auto">
                <AppPageNavigationContext.Provider value={{
                  controls: !drawer && showPageReturn ? returnToConversation : null,
                  breadcrumbs: ancestors.length > 0 && (
                    <Breadcrumb>
                      <BreadcrumbList>
                        {ancestors.map((crumb, index) => (
                          <Fragment key={`${crumb.label}-${index}`}>
                            {index > 0 && <BreadcrumbSeparator />}
                            <BreadcrumbItem className="min-w-0">
                              {crumb.path ? (
                                <BreadcrumbLink asChild><Link className="wrap-anywhere" to={crumb.path}>{crumb.label}</Link></BreadcrumbLink>
                              ) : <span className="wrap-anywhere">{crumb.label}</span>}
                            </BreadcrumbItem>
                          </Fragment>
                        ))}
                      </BreadcrumbList>
                    </Breadcrumb>
                  ),
                }}>
                  <Suspense fallback={
                    <AppPage title={globalRoute?.title ?? breadcrumbs.at(-1)?.label ?? t("common.loadingPage")}>
                      <RouteLoading />
                    </AppPage>
                  }>
                    <Outlet />
                  </Suspense>
                </AppPageNavigationContext.Provider>
              </div>
            </> : <ResourceDock navigation={dock} chrome={resourceChrome} visible={showResource} />}
          </section>)
  return <DockActions.Provider value={actions}><ConversationDrag.Provider value={dragActions}><NewSessionAction.Provider value={newSessionAction}><ConversationReturnContext.Provider value={conversationReturn}><FrameSeats.Provider value={{ sidebar: (geometry: SidebarGeometry) =>
    <Suspense fallback={null}><DshSidebar {...geometry} onNavigationSeat={setNavigationSeat} toggleSidebar={frame.toggleSidebar} startSession={() => newSessionAction.current?.()} /></Suspense>, main: <>{chat}{global && resource}</>, rightbar: global ? null : resource, fullscreen: resourceFocused, visible: showResource && !global }}>
    <div data-slot="dsh-workbench" className="relative isolate h-full min-h-0 w-full min-w-0"
      onDragStart={event => {
        if (event.dataTransfer.types.includes("application/x-ineffable-conversation")) event.dataTransfer.effectAllowed = "copyMove"
      }}>
      {frame.root}
      {dropTarget && <div data-slot="conversation-drop-zone" role="region" aria-label={t("sessionPanel.dropConversation")}
        className="absolute inset-y-2 right-2 z-40 grid w-[min(24rem,36%)] place-content-center rounded-lg border-2 border-dashed border-primary bg-background/95 px-5 text-center text-sm text-foreground shadow-lg"
        onDragOver={event => {
          if (!event.dataTransfer.types.includes("application/x-ineffable-conversation")) return
          event.preventDefault()
          event.dataTransfer.dropEffect = "copy"
        }}
        onDrop={event => {
          event.preventDefault()
          setDraggedConversation(null)
          const identity = getConversationSelectionIdentity()
          if (identity.sessionId === dropTarget.session && identity.version === dropTarget.selection &&
              event.dataTransfer.getData("application/x-ineffable-conversation") === dropTarget.id) {
            actions.openResource({ kind: "conversation", conversation: dropTarget.id }, { focus: true })
          }
        }}>
        {t("sessionPanel.dropConversation")}
      </div>}
    </div>
  </FrameSeats.Provider></ConversationReturnContext.Provider></NewSessionAction.Provider></ConversationDrag.Provider></DockActions.Provider>
}

// Retain workspace-specific context when a page does not supply its own crumbs.
function getWorkspaceBreadcrumbs(
  pathname: string,
  currentWorkspace: Workspace | null,
  workspaces: Workspace[],
  t: TFunction,
): BreadcrumbEntry[] | null {
  if (pathname === "/team-spaces/archived") {
    return [{ label: t("shell.breadcrumbs.teamSpaces"), path: "/team-spaces" }, { label: t("workspaceLifecycle.archived") }]
  }
  if (pathname === "/team-spaces/new") {
    return [{ label: t("shell.breadcrumbs.teamSpaces"), path: "/team-spaces" }, { label: t("shell.breadcrumbs.createSpace") }]
  }
  if (pathname === "/notifications") return [{ label: t("shell.breadcrumbs.invitations") }]
  const membersMatch = pathname.match(/^\/team-spaces\/([^/]+)\/members$/)
  if (membersMatch) {
    const workspaceId = decodeURIComponent(membersMatch[1])
    const workspace = workspaces.find(candidate => candidate.id === workspaceId)
      ?? (currentWorkspace?.id === workspaceId ? currentWorkspace : null)
    return [
      { label: t("shell.breadcrumbs.teamSpaces"), path: "/team-spaces" },
      ...(workspace?.name ? [{ label: workspace.name }] : []),
      { label: t("shell.breadcrumbs.members") },
    ]
  }
  if (pathname.startsWith("/workspace-invitations/")) {
    return [{ label: t("shell.breadcrumbs.teamSpaces"), path: "/team-spaces" }, { label: t("shell.breadcrumbs.invitationConfirm") }]
  }
  return null
}
