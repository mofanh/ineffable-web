import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useSyncExternalStore } from "react"
import { useLocation, useNavigate } from "react-router-dom"
import { useTranslation } from "react-i18next"
import { IconClockOutlineRegular, IconPinOutlineRegular, IconPluginPinwheelOutlineRegular, IconSearchOutlineRegular } from "@deepseek-ai/dsh-client-ui-primitives/src/icons/index.tsx"
import { SidebarRoot } from "@deepseek-ai/dsh-client-ui-sidebar/src/client/SidebarRoot.tsx"
import { createPanelPins } from "@deepseek-ai/dsh-client-ui-sidebar/src/client/panel-pins.ts"
import { en, zh } from "@deepseek-ai/dsh-client-ui-sidebar/src/client/locales.ts"
import sidebar from "@deepseek-ai/dsh-client-ui-sidebar/src/client/SidebarRoot.module.css"
import { MenuItemButton } from "@deepseek-ai/dsh-client-ui-primitives/src/Menu.tsx"
import { Tooltip } from "@deepseek-ai/dsh-client-ui-primitives/src/Tooltip.tsx"
import section from "@deepseek-ai/dsh-client-ui-workspace/src/client/rows/WorkspaceBrowser.module.css"
import "@deepseek-ai/dsh-client-ui-theme/src/styles/design-platform.css"
import "@deepseek-ai/dsh-client-ui-theme/src/styles/gradient-shadow-text.css"
import { IneffableLogo } from "@/components/ineffable-logo"
import { SidebarAccountMenu } from "./sidebar-account-menu"
import { Bot } from "lucide-react"
import { imPackage } from "@/features/channels/adapters"
import { usePackageLinks } from "@/features/plugins/packages/host"
import { useAuthSession } from "@/features/auth/app-session"
import { viewLocale } from "./view-locale"
import styles from "./sidebar.module.css"
import { matchSidebarShortcut, sidebarShortcut } from "./sidebar-shortcuts"

const noAction = () => {}
const panelIcon = (name, { id, size }) => {
  if (name !== "sidebar.panel.icon") return null
  if (id === "package:" + imPackage) return <Bot size={size} aria-hidden="true" />
  const Icon = id === "schedules" ? IconClockOutlineRegular : IconPluginPinwheelOutlineRegular
  return <Icon size={size} />
}

function ConversationSlot({ wide, useSectionScroller, onSeat }) {
  const { bindScrollerRef } = useSectionScroller()
  const bindSeat = useCallback(target => {
    onSeat(target && { target, bindScrollerRef: wide ? bindScrollerRef : null })
  }, [onSeat, wide, bindScrollerRef])
  // Include the shell's scrollbar gutter in the portal seat so rows and the header align.
  return <div hidden={!wide} ref={bindSeat} data-slot="conversation-navigation" className={styles.conversationNavigation} />
}

export function DshSidebar({ onNavigationSeat, collapsed, drawer, width, startSession, toggleSidebar }) {
  const { t, i18n } = useTranslation()
  const { currentUser, currentSessionId } = useAuthSession()
  const { pathname, search, hash } = useLocation()
  const navigate = useNavigate()
  const shortcutTimer = useRef(null)
  const pins = useMemo(createPanelPins, [currentSessionId])
  const unpinned = useSyncExternalStore(pins.unpinned.subscribe, pins.unpinned.getSnapshot)
  const links = usePackageLinks("sidebar")
  const panels = [
    { id: "plugins", label: t("builtin.title"), path: "/plugins" },
    { id: "schedules", label: t("sidebar.navigation.automation"), path: "/automation" },
    ...links,
  ]
  const activePanelId = (links.find(panel => pathname + search === panel.path) ?? panels.find(panel => pathname === panel.path))?.id
  const labels = viewLocale(i18n.language, zh, en)
  function requestNavigation(command) {
    if (collapsed) toggleSidebar()
    clearTimeout(shortcutTimer.current)
    shortcutTimer.current = setTimeout(() => window.dispatchEvent(new CustomEvent("ineffable:sidebar-command", {
      detail: { session: currentSessionId, command },
    })), collapsed ? 300 : 0)
  }
  const onShortcut = useEffectEvent(event => {
    if (!currentUser) return
    const command = matchSidebarShortcut(event, ["sidebar.left.toggle", "session.new", "session.search", "workspace.add"])
    if (!command) return
    event.preventDefault()
    if (command === "sidebar.left.toggle") toggleSidebar()
    else if (command === "session.new") startSession()
    else requestNavigation(command)
  })
  useEffect(() => {
    const keydown = event => onShortcut(event)
    window.addEventListener("keydown", keydown)
    return () => window.removeEventListener("keydown", keydown)
  }, [])
  useEffect(() => () => clearTimeout(shortcutTimer.current), [currentSessionId])
  const selectPanel = id => {
    const path = panels.find(panel => panel.id === id)?.path
    if (!path) return
    const closingDrawer = drawer && !collapsed
    if (closingDrawer) toggleSidebar()
    if (pathname + search !== path || hash) {
      navigate(path, closingDrawer ? { state: { focusPageNavigation: true } } : undefined)
    }
  }
  function renderSlot(name, props, options) {
    switch (name) {
      case "sidebar.brand.mark": return <IneffableLogo showText={false} className="size-6" alt="" />
      case "sidebar.brand.name": return <span className={sidebar.fallbackBrandName}>Ineffable</span>
      case "sidebar.workspaces": return <>
        <ConversationSlot wide={props.wide} useSectionScroller={options.hookContext.useSectionScroller} onSeat={onNavigationSeat} />
        {!props.wide && currentUser && <div className={section.rail}>
          <Tooltip label={t("chat.header.search")} portal shortcutKeys={sidebarShortcut("session.search").keys}>
            <button type="button" className={section.searchButton} aria-label={t("chat.header.search")}
              aria-keyshortcuts={sidebarShortcut("session.search").aria} onClick={() => requestNavigation("session.search")}>
              <IconSearchOutlineRegular size={18} />
            </button>
          </Tooltip>
        </div>}
      </>
      case "sidebar.settings": return <SidebarAccountMenu wide={props.wide} closeDrawer={() => { if (drawer && !collapsed) toggleSidebar() }} />
      case "sidebar.panellist.actions": return props.entries.filter(entry => !entry.pinned).map(entry => (
        <div key={entry.id} className="flex items-center">
          <MenuItemButton icon={panelIcon("sidebar.panel.icon", { id: entry.id, size: 16 })} onSelect={() => { props.onDismiss(); props.onOpen(entry.id) }}>{entry.label}</MenuItemButton>
          <button role="menuitem" aria-label={t("workbench.pinPanel", { name: entry.label })} onClick={() => { props.onDismiss(); props.onPinnedChange(entry.id, true) }}><IconPinOutlineRegular size={14} /></button>
        </div>
      ))
      default: return options?.children ?? options?.fallback ?? null
    }
  }
  return <SidebarRoot width={width} collapsed={collapsed} drawer={drawer} startSession={startSession} toggleSidebar={toggleSidebar}
    useRemoteAccess={() => !!currentUser} usePanels={select => select(panels)} usePanelInfo={select => select({ activePanelId })}
    useEntryActions={select => select(true)} useEntryPins={select => select(unpinned)} setPinned={pins.setPinned}
    useShortcuts={select => select(["sidebar.left.toggle", "session.new"].map(sidebarShortcut))} trackEntryClick={noAction} selectPanel={selectPanel}
    t={labels} renderSlot={renderSlot} renderFactorySlot={panelIcon} />
}

export { DshSessionList } from "./session-list"
