import { Fragment, Suspense, lazy, memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react"
import type { CSSProperties, Dispatch, SetStateAction } from "react"
import type { TFunction } from "i18next"
import type { Workspace } from "@/features/workspace/api/workspace-api"
import type { BreadcrumbEntry } from "@/routes/navigation"
import { Breadcrumb, BreadcrumbItem, BreadcrumbLink, BreadcrumbList, BreadcrumbPage, BreadcrumbSeparator } from "@/components/ui/breadcrumb"
import { Link, Outlet, useLocation, useNavigate } from "react-router-dom"
import { useTranslation } from "react-i18next"
import { FolderOpenIcon, Maximize2Icon, Minimize2Icon, MessageSquareTextIcon, XIcon } from "lucide-react"

import { AppSidebar } from "@/features/workspace/app-sidebar"
import { ChatWorkbench } from "@/components/chat-workbench"
import { RouteLoading } from "@/components/app/route-loading"
import { Button } from "@/components/ui/button"
import { SidebarInset, SidebarProvider, SidebarTrigger, useSidebar } from "@/components/ui/sidebar"
import { AppHeaderProvider, useAppHeader } from "@/app/shell/app-header-context"
import { useConversationSession, useWorkspaceSession } from "@/features/auth/app-session"
import { useIsCompactLayout } from "@/hooks/use-compact-layout"
import { useVisualViewport } from "@/hooks/use-visual-viewport"
import { cn } from "@/lib/utils"
import { defaultPath, getRouteKind, getRouteMeta } from "@/routes/navigation"

import { DRAWER_BREAKPOINT, CENTER_MIN, SIDEBAR_MIN, SIDEBAR_MAX, RIGHT_MIN, RIGHT_MAX_RATIO, computeWorkbenchColumns } from "@/app/shell/workbench-layout"
import { useWorkbenchLayout } from "@/app/shell/use-workbench-layout"
import { WorkbenchResizeHandle } from "@/app/shell/workbench-resize-handle"
import { SettingsOverlayProvider } from "@/app/shell/settings-overlay-context"

import { useWorkbenchProfile } from "@/app/dsh/workbench-profile"
import { FrameSeats, NewSessionAction, type SidebarGeometry } from "@/app/dsh/frame-seats"
import { DockActions } from "@/app/dsh/resource-actions"
import { SessionPanel } from "@/features/chat/components/session-panel"
import { ResourceDock } from "@/app/dsh/resource-dock"
import { useResourceNavigation, type ResourceNavigation } from "@/app/dsh/use-resource-navigation"
import type { ProductFrame, WorkspaceTabs } from "@/app/dsh/client-profile.js"

type Geometry = { width: number; drawer: boolean; columns: { sidebar: number; right: number }; navigationExpanded: boolean }
type WorkbenchView = { navigationKey: string; open: boolean; focused: boolean }

const NavigationSidebar = memo(AppSidebar)
const DshSidebar = lazy(() => import("@/app/dsh/sidebar").then(module => ({ default: module.DshSidebar })))

export function AppShell() {
  const { frame, tabs } = useWorkbenchProfile()
  return <AppHeaderProvider><SettingsOverlayProvider>
    {frame && tabs ? <DshShell frame={frame} tabs={tabs} /> : <RoutedShell />}
  </SettingsOverlayProvider></AppHeaderProvider>
}

function useWorkbenchView() {
  const { pathname, key: navigationKey } = useLocation()
  const [view, setView] = useState<WorkbenchView>({ navigationKey, open: true, focused: false })
  // Only committed navigation reveals a target, including same-URL selection and
  // history POP. Record each new owner so returning to an old key cannot revive hide.
  if (view.navigationKey !== navigationKey) {
    setView({ navigationKey, open: true, focused: false })
  }
  const resourceOpen = getRouteKind(pathname) === "resource" && (view.navigationKey !== navigationKey || view.open)
  return { view, setView, resourceOpen, pathname }
}

function RoutedShell() {
  const compact = useIsCompactLayout()
  const viewport = useVisualViewport(compact)
  const { view, setView, resourceOpen, pathname } = useWorkbenchView()
  const layout = useWorkbenchLayout(resourceOpen ? pathname : null)
  const drawer = layout.width < DRAWER_BREAKPOINT
  const expanded = layout.open
  const columns = computeWorkbenchColumns(layout.width, expanded, layout.sidebar, layout.right, resourceOpen)
  return (
      <SidebarProvider compact={drawer} independentCompact open={expanded} onOpenChange={layout.setOpen} persistCookie={false} className="relative h-svh min-h-0 overflow-hidden" style={{ "--sidebar-width": `${drawer ? layout.sidebar : columns.sidebar}px`, "--sidebar-width-icon": "56px", "--sidebar-duration": "0ms", ...(compact && viewport ? { height: viewport.height, transform: `translateY(${viewport.offsetTop}px)` } : {}) } as CSSProperties}>
        <WorkbenchContent layout={layout} geometry={{ width: layout.width, drawer, navigationExpanded: expanded, columns }} view={view} setView={setView} />
      </SidebarProvider>

  )
}

function DshShell({ frame, tabs }: { frame: ProductFrame; tabs: WorkspaceTabs }) {
  const dock = useResourceNavigation(tabs)
  const state = useSyncExternalStore(frame.subscribe, frame.getSnapshot)
  const { width, open, drawer, columns } = frame.geometry(state)
  const { view, setView } = useWorkbenchView()
  const { conversations, currentConversationId } = useConversationSession()
  const title = useMemo(() => conversations.find(item => item.id === currentConversationId)?.title, [conversations, currentConversationId])
  useLayoutEffect(() => frame.selectSession(currentConversationId ?? dock.scope, title), [frame, currentConversationId, dock.scope, title])
  const setOpen = (next: boolean) => { if (next !== open) frame.toggleSidebar() }
  return <SidebarProvider compact={false} open={open} onOpenChange={setOpen} persistCookie={false} className="relative h-svh min-h-0 overflow-hidden">
    <WorkbenchContent frame={frame} dock={dock} geometry={{ width, drawer, navigationExpanded: open, columns: { sidebar: columns.sidebar, right: columns.rightbar } }} view={view} setView={setView} />
  </SidebarProvider>
}

function WorkbenchContent({ layout, frame, dock, geometry, view, setView }: {
  dock?: ResourceNavigation
  layout?: ReturnType<typeof useWorkbenchLayout>; frame?: ProductFrame; geometry: Geometry
  view: WorkbenchView; setView: Dispatch<SetStateAction<WorkbenchView>>
}) {
  const { t } = useTranslation()
  const { pathname, key: navigationKey } = useLocation()
  const navigate = useNavigate()
  const kind = getRouteKind(pathname)
  const { setOpenCompact } = useSidebar()
  const { drawer, columns, navigationExpanded } = geometry
  const { currentWorkspace, workspaces } = useWorkspaceSession()
  const { headerContent } = useAppHeader()
  const breadcrumbs = headerContent?.breadcrumbs
    ?? getWorkspaceBreadcrumbs(pathname, currentWorkspace, workspaces, t)
    ?? getRouteMeta(pathname)?.breadcrumbs
    ?? []
  const [headerTarget, setHeaderTarget] = useState<HTMLDivElement | null>(null)
  const [navigationTarget, setNavigationTarget] = useState<HTMLDivElement | null>(null)
  const [navigationActionsTarget, setNavigationActionsTarget] = useState<HTMLDivElement | null>(null)
  const newSessionAction = useRef<(() => void) | null>(null)
  const conversationSlot = useMemo(() => <div ref={setNavigationTarget} data-slot="conversation-navigation" />, [])
  const conversationActionsSlot = useMemo(() => <div ref={setNavigationActionsTarget} data-slot="conversation-navigation-actions" className="shrink-0 pb-2 group-data-[collapsible=icon]:flex group-data-[collapsible=icon]:justify-center" />, [])
  // Panel preferences are local view state, never conversation/run ownership.
  // A new deep link opens its resource; hiding/focusing keeps the Outlet mounted.
  const hasResource = dock ? !!dock.layout?.expanded || !!dock.layout?.floats.length : kind === "resource"
  const global = kind === "global"
  const resourceOpen = dock ? !!dock.layout?.expanded || !!dock.layout?.floats.length : hasResource && (view.navigationKey !== navigationKey || view.open)
  const compact = columns.right === 0
  const resourceFocused = resourceOpen && (compact || (dock ? dock.layout?.mode === "fullscreen" : view.navigationKey === navigationKey && view.focused))
  // Preserve the interacted surface and its portals when side-by-side space disappears.
  const [compactChat, setCompactChat] = useState<string | null>(null)
  const [compactNavigationKey, setCompactNavigationKey] = useState(navigationKey)
  if (compactNavigationKey !== navigationKey) {
    setCompactNavigationKey(navigationKey)
    setCompactChat(null)
  }
  const showResource = global || (resourceOpen && (!compact || compactChat !== navigationKey))
  const showChat = !global && (!showResource || !resourceFocused)

  const revealChat = useCallback(() => {
    if (global) navigate(defaultPath)
    else {
      setView({ navigationKey, open: true, focused: false })
      setCompactChat(navigationKey)
    }
    if (drawer && frame && navigationExpanded) frame.toggleSidebar()
    else if (drawer) setOpenCompact(false)
  }, [navigationKey, global, navigate, drawer, frame, navigationExpanded, setOpenCompact, setView])

  useEffect(() => {
    window.addEventListener("ineffable:right-sidebar:open", revealChat)
    return () => window.removeEventListener("ineffable:right-sidebar:open", revealChat)
  }, [revealChat])

  const revealNewChat = useCallback(() => {
    const reveal = () => {
      revealChat()
      setView({ navigationKey, open: false, focused: false })
    }
    const outcome = dock?.newDraft()
    if (outcome instanceof Promise) return outcome.then(accepted => accepted ? reveal() : false as const)
    if (outcome === false) return false
    reveal()
  }, [navigationKey, revealChat, setView, dock])

  function openResource() {
    if (dock) dock.reveal()
    setCompactChat(null)
    setView({ navigationKey, open: true, focused: false })
  }

  useLayoutEffect(() => {
    frame?.showRightbar(showResource && !global, resourceFocused)
  }, [frame, showResource, global, resourceFocused])
  const sidebar = <NavigationSidebar locationsInFiles={!!dock} collapsible={frame ? "none" : "icon"} actions={conversationActionsSlot}>{conversationSlot}</NavigationSidebar>
  const chat = (<section aria-label={t("workbench.conversations")} data-slot="chat-workbench" onPointerDownCapture={() => setCompactChat(navigationKey)} onFocusCapture={() => setCompactChat(navigationKey)} className={cn("min-h-0 min-w-0 flex-1 flex-col", showChat ? "flex" : "hidden")}>
            <header data-slot="workbench-conversation-header" className="flex h-12 shrink-0 items-center gap-1 border-b pr-3 pl-5">
              {drawer ? <SidebarTrigger aria-label={t("shell.sidebar.toggle")} title={t("shell.sidebar.toggle")} /> : null}
              <div ref={setHeaderTarget} data-slot="conversation-header-content" className="flex min-w-0 flex-1 items-center" />
              {dock && <SessionPanel navigation={dock} />}
              {hasResource || dock ? (
                <Button variant="ghost" size="icon-sm" onClick={openResource} aria-label={t("workbench.resources")} title={t("workbench.resources")} aria-pressed={showResource}>
                  <FolderOpenIcon />
                </Button>
              ) : currentWorkspace ? (
                <Button variant="ghost" size="icon-sm" asChild>
                  <Link to={`/workspace/${currentWorkspace.id}/objects`} aria-label={t("workbench.resources")} title={t("workbench.resources")}><FolderOpenIcon /></Link>
                </Button>
              ) : null}
            </header>
            <ChatWorkbench headerTarget={headerTarget} navigationActionsTarget={navigationActionsTarget} navigationTarget={navigationTarget} onReveal={revealChat} onNewChat={revealNewChat} />
          </section>)
  const resource = (<section aria-label={t("workbench.resources")} data-slot="resource-workbench" onPointerDownCapture={() => setCompactChat(null)} onFocusCapture={() => setCompactChat(null)} className={cn(
            "relative min-h-0 min-w-0 flex-col overflow-hidden bg-background",
            showResource ? "flex" : "hidden",
            frame && "h-full",
            showChat ? "shrink-0 border-l" : "flex-1",
          )} style={!frame && showChat && showResource ? { width: columns.right } : undefined}>
            {layout && showChat && showResource ? <WorkbenchResizeHandle label={t("workbench.resizeResource")} value={columns.right} min={RIGHT_MIN} max={Math.min(layout.width * RIGHT_MAX_RATIO, layout.width - columns.sidebar - CENTER_MIN)} direction={-1} onPreview={right => layout.updatePreview({ right })} onChange={right => layout.update({ right })} className="left-0" /> : null}
            <header data-slot="workbench-resource-header" className="flex min-h-12 shrink-0 flex-wrap items-center gap-1 border-b px-3 py-1">
              {!showChat && drawer ? <SidebarTrigger aria-label={t("shell.sidebar.toggle")} title={t("shell.sidebar.toggle")} /> : null}
              {!showChat ? <Button variant="ghost" size="icon-sm" onClick={revealChat} aria-label={t("workbench.conversations")} title={t("workbench.conversations")}><MessageSquareTextIcon /></Button> : null}
              <div className="min-w-0 flex-1 basis-48 truncate text-sm font-medium">
                {headerContent?.leading ?? (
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
                )}
              </div>
              {headerContent?.trailing}
              {hasResource && !compact ? <Button variant="ghost" size="icon-sm" onClick={() => dock ? dock.tabs.action("setMode", resourceFocused ? "push" : "fullscreen") : setView({ navigationKey, open: true, focused: !resourceFocused })} aria-label={t(resourceFocused ? "workbench.split" : "workbench.focus")} title={t(resourceFocused ? "workbench.split" : "workbench.focus")}>
                {resourceFocused ? <Minimize2Icon /> : <Maximize2Icon />}
              </Button> : null}
              {hasResource ? <Button variant="ghost" size="icon-sm" onClick={() => dock ? dock.hide() : setView({ navigationKey, open: false, focused: false })} aria-label={t("workbench.closeResource")} title={t("workbench.closeResource")}><XIcon /></Button> : null}
            </header>
            <div className="min-h-0 min-w-0 flex-1 overflow-auto">
              {dock && !global ? <ResourceDock navigation={dock} /> : <Suspense fallback={<RouteLoading />}><Outlet /></Suspense>}
            </div>
          </section>)
  if (frame) {
    return <DockActions.Provider value={dock ?? null}><NewSessionAction.Provider value={newSessionAction}><FrameSeats.Provider value={{ sidebar: (geometry: SidebarGeometry) =>
      <Suspense fallback={null}><DshSidebar {...geometry} toggleSidebar={frame.toggleSidebar} startSession={() => newSessionAction.current?.()}>{conversationSlot}</DshSidebar></Suspense>, main: <>{chat}{global && resource}</>, rightbar: global || !hasResource ? null : resource, fullscreen: resourceFocused, visible: showResource && !global }}>
      <div data-slot="dsh-workbench" className="h-full min-h-0 w-full min-w-0">{frame.root}</div>
    </FrameSeats.Provider></NewSessionAction.Provider></DockActions.Provider>
  }
  return <>
    {sidebar}
    {layout && !drawer && navigationExpanded && <WorkbenchResizeHandle label={t("workbench.resizeNavigation")} value={columns.sidebar} min={SIDEBAR_MIN} max={Math.min(SIDEBAR_MAX, layout.width - CENTER_MIN)} onPreview={sidebar => layout.updatePreview({ sidebar })} onChange={sidebar => layout.update({ sidebar })} className="left-(--sidebar-width) -translate-x-1/2" />}
    <SidebarInset className="min-h-0 min-w-0 overflow-hidden">
      <div className="relative flex min-h-0 min-w-0 flex-1">{chat}{resource}</div>
    </SidebarInset>
  </>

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
