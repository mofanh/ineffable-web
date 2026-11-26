import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react"
import { useLocation, useNavigate } from "react-router-dom"
import { useTranslation } from "react-i18next"
import { Clock3, Puzzle, RefreshCw, Search, Settings, Pin } from "lucide-react"
import { SidebarRoot } from "@deepseek-ai/dsh-client-ui-sidebar/src/client/SidebarRoot.tsx"
import { createPanelPins } from "@deepseek-ai/dsh-client-ui-sidebar/src/client/panel-pins.ts"
import { en, zh } from "@deepseek-ai/dsh-client-ui-sidebar/src/client/locales.ts"
import { SessionNodeItem } from "@deepseek-ai/dsh-client-ui-workspace/src/client/rows/Rows.tsx"
import { en as workspaceEn, zh as workspaceZh } from "@deepseek-ai/dsh-client-ui-workspace/src/client/locales.ts"
import { MenuItemButton } from "@deepseek-ai/dsh-client-ui-primitives/src/Menu.tsx"
import section from "@deepseek-ai/dsh-client-ui-workspace/src/client/rows/WorkspaceBrowser.module.css"
import "@deepseek-ai/dsh-client-ui-theme/src/styles/base.css"
import "@deepseek-ai/dsh-client-ui-theme/src/styles/design-platform.css"
import "@deepseek-ai/dsh-client-ui-theme/src/styles/gradient-shadow-text.css"
import { IneffableLogo } from "@/components/ineffable-logo"
import { SidebarAccountMenu } from "./sidebar-account-menu"
import { useAuthSession } from "@/features/auth/app-session"
import { useSettingsOverlay } from "@/app/shell/settings-overlay-context"
import { viewLocale } from "./view-locale"

const noAction = () => {}
const noSlot = () => null
const paths = { plugins: "/plugins", schedules: "/automation" }
const retainKeyboard = { getTriggerProps: (_target, handlers) => handlers }
const panelIcon = (name, { id, size }) => {
  if (name !== "sidebar.panel.icon") return null
  const Icon = id === "plugins" ? Puzzle : Clock3
  return <Icon size={size} strokeWidth={1.6} />
}

export function DshSidebar({ children, collapsed, drawer, width, startSession, toggleSidebar }) {
  const { t, i18n } = useTranslation()
  const { currentUser, currentSessionId } = useAuthSession()
  const { openSettings } = useSettingsOverlay()
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const pins = useMemo(createPanelPins, [currentSessionId])
  const unpinned = useSyncExternalStore(pins.unpinned.subscribe, pins.unpinned.getSnapshot)
  const panels = [{ id: "plugins", label: t("builtin.title") }, { id: "schedules", label: t("sidebar.navigation.automation") }]
  const activePanelId = panels.find(panel => pathname.startsWith(paths[panel.id]))?.id
  const labels = viewLocale(i18n.language, zh, en)
  const selectPanel = id => {
    if (!paths[id]) return
    if (drawer && !collapsed) toggleSidebar()
    navigate(paths[id])
  }
  function renderSlot(name, props, options) {
    switch (name) {
      case "sidebar.brand.mark": return <IneffableLogo showText={false} className="size-6" alt="" />
      case "sidebar.brand.name": return <strong>Ineffable</strong>
      case "sidebar.workspaces": return <div hidden={!props.wide}>{children}</div>
      case "sidebar.settings": return <SidebarAccountMenu wide={props.wide} closeDrawer={() => { if (drawer && !collapsed) toggleSidebar() }} />
      case "sidebar.panellist.actions": return <>
        {props.entries.filter(entry => !entry.pinned).map(entry => <div key={entry.id} className="flex items-center">
          <MenuItemButton icon={panelIcon("sidebar.panel.icon", { id: entry.id, size: 16 })} onSelect={() => { props.onDismiss(); props.onOpen(entry.id) }}>{entry.label}</MenuItemButton>
          <button role="menuitem" aria-label={t("workbench.pinPanel", { name: entry.label })} onClick={() => { props.onDismiss(); props.onPinnedChange(entry.id, true) }}><Pin size={14} /></button>
        </div>)}
        <MenuItemButton icon={<Settings size={16} />} onSelect={() => { props.onDismiss(); if (drawer) toggleSidebar(); openSettings() }}>{t("interaction.settings")}</MenuItemButton>
      </>
      default: return options?.children ?? options?.fallback ?? null
    }
  }
  return <SidebarRoot width={width} collapsed={collapsed} drawer={drawer} startSession={startSession} toggleSidebar={toggleSidebar}
    useRemoteAccess={() => !!currentUser} usePanels={select => select(panels)} usePanelInfo={select => select({ activePanelId })}
    useEntryActions={select => select(true)} useEntryPins={select => select(unpinned)} setPinned={pins.setPinned}
    useShortcuts={select => select([])} trackEntryClick={noAction} selectPanel={selectPanel}
    t={labels} renderSlot={renderSlot} renderFactorySlot={panelIcon} />
}

export function DshSessionList({ items, selected, onSelect, onRefresh }) {
  const { t, i18n } = useTranslation()
  const labels = viewLocale(i18n.language, workspaceZh, workspaceEn)
  const [query, setQuery] = useState("")
  const [searching, setSearching] = useState(false)
  const searchButton = useRef(null)
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000)
    return () => clearInterval(timer)
  }, [])
  const match = query.trim().toLocaleLowerCase()
  return <nav aria-label={t("workbench.conversations")} className={section.root}>
    <div className={section.sectionHeader} style={{ marginInlineEnd: 0 }}>
      {searching ? <input type="search" autoFocus className="h-7 min-w-0 flex-1 rounded-md border px-2 text-sm" value={query}
        aria-label={t("chat.header.search")} placeholder={t("chat.header.search")} onChange={event => setQuery(event.target.value)}
        onKeyDown={event => { if (event.key === "Escape") { event.stopPropagation(); setQuery(""); setSearching(false); requestAnimationFrame(() => searchButton.current?.focus()) } }} /> :
        <span className={section.sectionLabel}>{t("workbench.conversations")}</span>}
      <div className={section.headerActions} style={{ marginInlineStart: "auto" }}>
        <button ref={searchButton} type="button" className={section.searchButton} aria-label={t("chat.header.search")} onClick={() => { setSearching(!searching); setQuery("") }}><Search size={16} /></button>
        <button type="button" className={section.searchButton} aria-label={t("common.refresh")} onClick={onRefresh}><RefreshCw size={15} /></button>
      </div>
    </div>
    <div className="px-2" role="tree" aria-label={t("workbench.conversations")} data-dsh-session-list="">
      {items.filter(item => item.title.toLocaleLowerCase().includes(match)).map(item => {
        const state = item.runtimeStatus
        const date = Date.parse(item.updatedAt ?? "")
        const node = { id: item.id, title: item.title, blank: false, pinned: false, archived: false,
          updatedAt: Number.isFinite(date) ? date : now, running: state === "running", runningSubagentCount: 0,
          completed: state === "completed_unread" || state === "failed", failed: state === "failed",
          pendingInteraction: state === "awaiting_human" ? "question" : undefined }
        return <SessionNodeItem key={item.id} node={node} currentId={selected} now={now} onOpen={onSelect}
          useContextMenu={() => retainKeyboard} useContextMenuTarget={select => select(null)}
          renderFactorySlot={noSlot} useSessionAccess={() => false}
          renderSlot={name => name === "sidebar.session.row.trailing" && state === "suspended" ? t("chat.header.status.suspended") : null}
          t={(key, values) => {
            if (state === "awaiting_human" && ["status.waitingAnswer", "status.compact.answer"].includes(key)) return t("chat.header.status.awaitingHuman")
            if (state === "suspended" && key === "status.idle") return t("chat.header.status.suspended")
            if (!Number.isFinite(date) && (key.startsWith("time.") || key.startsWith("hoverTime."))) return ""
            return labels(key, values)
          }} />
      })}
    </div>
  </nav>
}
