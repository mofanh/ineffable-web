import { Fragment, Suspense, lazy, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react"
import type { TFunction } from "i18next"
import type { Workspace } from "@/features/workspace/api/workspace-api"
import type { BreadcrumbEntry } from "@/routes/navigation"
import { Breadcrumb, BreadcrumbItem, BreadcrumbLink, BreadcrumbList, BreadcrumbPage, BreadcrumbSeparator } from "@/components/ui/breadcrumb"
import { Link, Outlet, useLocation, useNavigate } from "react-router-dom"
import { useTranslation } from "react-i18next"
import { Maximize2Icon, Minimize2Icon, MessageSquareTextIcon, PanelRightIcon, XIcon } from "lucide-react"
import "@deepseek-ai/dsh-client-ui-theme/src/styles/base.css"

import { ChatWorkbench } from "@/components/chat-workbench"
import { RouteLoading } from "@/components/app/route-loading"
import { Button } from "@/components/ui/button"
import { SidebarProvider, SidebarTrigger } from "@/components/ui/sidebar"
import { AppHeaderProvider, useAppHeader } from "@/app/shell/app-header-context"
import { useConversationSession, useWorkspaceSession } from "@/features/auth/app-session"
import { cn } from "@/lib/utils"
import { conversationPath } from "@/routes/conversation-path"
import { getRouteKind, getRouteMeta } from "@/routes/navigation"

import { SettingsOverlayProvider } from "@/app/shell/settings-overlay-context"

import { useWorkbenchProfile } from "@/app/dsh/workbench-profile"
import { ConversationListScroller, FrameSeats, NewSessionAction, type ConversationNavigationSeat, type SidebarGeometry } from "@/app/dsh/frame-seats"
import { DockActions, type ResourceActions } from "@/app/dsh/resource-actions"
import { SessionPanel } from "@/features/chat/components/session-panel"
import { ResourceDock } from "@/app/dsh/resource-dock"
import { useResourceNavigation, type ResourceNavigation } from "@/app/dsh/use-resource-navigation"
import type { ProductFrame } from "@/app/dsh/client-profile.js"
import "@/app/dsh/conversation-chrome.css"

type Geometry = { width: number; drawer: boolean; columns: { sidebar: number; right: number }; navigationExpanded: boolean }

const DshSidebar = lazy(() => import("@/app/dsh/sidebar").then(module => ({ default: module.DshSidebar })))

export function AppShell() {
  const { frame, tabs } = useWorkbenchProfile()
  const dock = useResourceNavigation(tabs)
  return <AppHeaderProvider><SettingsOverlayProvider>
    <WorkbenchFrame frame={frame} dock={dock} />
  </SettingsOverlayProvider></AppHeaderProvider>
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
  const { pathname, key: navigationKey } = useLocation()
  const navigate = useNavigate()
  const kind = getRouteKind(pathname)
  const { drawer, columns, navigationExpanded } = geometry
  const { currentWorkspace, workspaces } = useWorkspaceSession()
  const { currentConversationId } = useConversationSession()
  const { headerContent } = useAppHeader()
  const breadcrumbs = headerContent?.breadcrumbs
    ?? getWorkspaceBreadcrumbs(pathname, currentWorkspace, workspaces, t)
    ?? getRouteMeta(pathname)?.breadcrumbs
    ?? []
  const [headerTarget, setHeaderTarget] = useState<HTMLDivElement | null>(null)
  const [navigationSeat, setNavigationSeat] = useState<ConversationNavigationSeat | null>(null)
  const newSessionAction = useRef<(() => void) | null>(null)
  const hasResource = !!dock.layout?.expanded || !!dock.layout?.floats.length
  const global = kind === "global"
  const compact = columns.right === 0
  const resourceFocused = hasResource && (compact || dock.layout?.mode === "fullscreen")
  // Preserve the interacted surface and its portals when side-by-side space disappears.
  const [compactChat, setCompactChat] = useState<string | null>(null)
  const [compactNavigationKey, setCompactNavigationKey] = useState(navigationKey)
  if (compactNavigationKey !== navigationKey) {
    setCompactNavigationKey(navigationKey)
    setCompactChat(null)
  }
  const showResource = global || (hasResource && (!compact || compactChat !== navigationKey))
  const showChat = !global && (!showResource || !resourceFocused)

  const revealChat = useCallback((id: string | null = currentConversationId) => {
    if (global && window.location.pathname === pathname) void navigate(conversationPath(id))
    if (dock.layout?.mode === "fullscreen") dock.tabs.action("setMode", "push")
    setCompactChat(navigationKey)
    if (drawer && navigationExpanded) frame.toggleSidebar()
  }, [navigationKey, global, navigate, drawer, frame, navigationExpanded, currentConversationId, pathname, dock.layout?.mode, dock.tabs])

  useEffect(() => {
    const show = () => revealChat()
    window.addEventListener("ineffable:right-sidebar:open", show)
    return () => window.removeEventListener("ineffable:right-sidebar:open", show)
  }, [revealChat])

  const revealNewChat = useCallback(() => {
    const outcome = dock.newDraft()
    if (outcome instanceof Promise) return outcome.then(accepted => accepted ? revealChat(null) : false as const)
    if (outcome === false) return false
    revealChat(null)
  }, [revealChat, dock])

  function openResource() {
    dock.reveal()
    setCompactChat(null)
  }

  const { openResource: openInDock, compare: compareInDock } = dock
  const actions = useMemo<ResourceActions>(() => ({
    openResource(target, options) {
      openInDock(target, options)
      setCompactChat(null)
      if (global) void navigate(conversationPath(currentConversationId))
    },
    compare(before, after) {
      compareInDock(before, after)
      setCompactChat(null)
    },
  }), [openInDock, compareInDock, global, currentConversationId, navigate])

  useLayoutEffect(() => {
    frame.showRightbar(showResource && !global, resourceFocused)
  }, [frame, showResource, global, resourceFocused])
  const chat = (<section aria-label={t("workbench.conversations")} data-slot="chat-workbench" onPointerDownCapture={() => setCompactChat(navigationKey)} onFocusCapture={() => setCompactChat(navigationKey)} className={cn("min-h-0 min-w-0 flex-1 flex-col", showChat ? "flex" : "hidden")}>
            <header data-slot="workbench-conversation-header" className="conversation-header">
              {drawer ? <SidebarTrigger data-sidebar-opener="" aria-label={t("shell.sidebar.toggle")} title={t("shell.sidebar.toggle")} /> : null}
              <div ref={setHeaderTarget} data-slot="conversation-header-content" className="flex min-w-0 flex-1 items-center gap-1" />
              {showChat && currentConversationId && <SessionPanel openResource={actions.openResource} />}
              <button type="button" className="conversation-header-action" onClick={openResource}
                aria-label={t("workbench.resources")} title={t("workbench.resources")} aria-pressed={showResource}>
                <PanelRightIcon size={17} aria-hidden="true" />
              </button>
            </header>
            <ConversationListScroller.Provider value={navigationSeat?.bindScrollerRef ?? null}>
              <ChatWorkbench visible={showChat} headerTarget={headerTarget} navigationTarget={navigationSeat?.target ?? null} onReveal={revealChat} onNewChat={revealNewChat} />
            </ConversationListScroller.Provider>
          </section>)
  const resource = (<section aria-label={t("workbench.resources")} data-slot="resource-workbench" onPointerDownCapture={() => setCompactChat(null)} onFocusCapture={() => setCompactChat(null)} className={cn(
            "relative min-h-0 min-w-0 flex-col overflow-hidden bg-background",
            showResource ? "flex" : "hidden",
            "h-full",
            showChat ? "shrink-0 border-l" : "flex-1",
          )}>
            <header data-slot="workbench-resource-header" className="flex min-h-12 shrink-0 flex-wrap items-center gap-1 border-b px-3 py-1">
              {!showChat && drawer ? <SidebarTrigger data-sidebar-opener="" aria-label={t("shell.sidebar.toggle")} title={t("shell.sidebar.toggle")} /> : null}
              {!showChat ? <Button variant="ghost" size="icon-sm" onClick={() => revealChat()} aria-label={t("workbench.conversations")} title={t("workbench.conversations")}><MessageSquareTextIcon /></Button> : null}
              <div className="min-w-0 flex-1 basis-48 truncate text-sm font-medium">
                {global ? headerContent?.leading ?? (
                  <Breadcrumb className="min-w-0 overflow-hidden">
                    <BreadcrumbList className="flex-nowrap">
                      {breadcrumbs.map((crumb, index) => (
                        <Fragment key={`${crumb.label}-${index}`}>
                          <BreadcrumbItem className="min-w-0 shrink">
                            {index < breadcrumbs.length - 1 && crumb.path ? (
                              <BreadcrumbLink asChild><Link className="truncate" title={crumb.label} to={crumb.path}>{crumb.label}</Link></BreadcrumbLink>
                            ) : <BreadcrumbPage className="truncate" title={crumb.label}>{crumb.label}</BreadcrumbPage>}
                          </BreadcrumbItem>
                          {index < breadcrumbs.length - 1 ? <BreadcrumbSeparator /> : null}
                        </Fragment>
                      ))}
                    </BreadcrumbList>
                  </Breadcrumb>
                ) : t("workbench.resources")}
              </div>
              {headerContent?.trailing}
              {!global && hasResource && !compact ? <Button variant="ghost" size="icon-sm" onClick={() => dock.tabs.action("setMode", resourceFocused ? "push" : "fullscreen")} aria-label={t(resourceFocused ? "workbench.split" : "workbench.focus")} title={t(resourceFocused ? "workbench.split" : "workbench.focus")}>
                {resourceFocused ? <Minimize2Icon /> : <Maximize2Icon />}
              </Button> : null}
              {!global && hasResource ? <Button variant="ghost" size="icon-sm" onClick={() => dock.hide()} aria-label={t("workbench.closeResource")} title={t("workbench.closeResource")}><XIcon /></Button> : null}
            </header>
            <div className="min-h-0 min-w-0 flex-1 overflow-auto">
              {!global ? <ResourceDock navigation={dock} /> : <Suspense fallback={<RouteLoading />}><Outlet /></Suspense>}
            </div>
          </section>)
  return <DockActions.Provider value={actions}><NewSessionAction.Provider value={newSessionAction}><FrameSeats.Provider value={{ sidebar: (geometry: SidebarGeometry) =>
    <Suspense fallback={null}><DshSidebar {...geometry} onNavigationSeat={setNavigationSeat} toggleSidebar={frame.toggleSidebar} startSession={() => newSessionAction.current?.()} /></Suspense>, main: <>{chat}{global && resource}</>, rightbar: global || !hasResource ? null : resource, fullscreen: resourceFocused, visible: showResource && !global }}>
    <div data-slot="dsh-workbench" className="isolate h-full min-h-0 w-full min-w-0">{frame.root}</div>
  </FrameSeats.Provider></NewSessionAction.Provider></DockActions.Provider>
}

// Retain workspace-specific context when a page does not supply its own crumbs.
function getWorkspaceBreadcrumbs(
  pathname: string,
  currentWorkspace: Workspace | null,
  workspaces: Workspace[],
  t: TFunction,
): BreadcrumbEntry[] | null {
  if (pathname === "/team-spaces/archived") {
    return [{ label: t("shell.breadcrumbs.teamSpaces") }, { label: t("workspaceLifecycle.archived") }]
  }
  if (pathname === "/team-spaces/new") {
    return [{ label: t("shell.breadcrumbs.teamSpaces") }, { label: t("shell.breadcrumbs.createSpace") }]
  }
  if (pathname === "/notifications") return [{ label: t("shell.breadcrumbs.invitations") }]
  const membersMatch = pathname.match(/^\/team-spaces\/([^/]+)\/members$/)
  if (membersMatch) {
    const workspaceId = decodeURIComponent(membersMatch[1])
    const workspace = workspaces.find(candidate => candidate.id === workspaceId)
      ?? (currentWorkspace?.id === workspaceId ? currentWorkspace : null)
    return [
      { label: t("shell.breadcrumbs.teamSpaces") },
      { label: workspace?.name || t("shell.breadcrumbs.teamSpaces"), path: `/team-spaces/${workspaceId}/members` },
      { label: t("shell.breadcrumbs.members") },
    ]
  }
  if (pathname.startsWith("/workspace-invitations/")) {
    return [{ label: t("shell.breadcrumbs.teamSpaces") }, { label: t("shell.breadcrumbs.invitationConfirm") }]
  }
  return null
}
