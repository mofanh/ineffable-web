import { useCallback, useMemo, useSyncExternalStore } from "react"
import { useLocation, useNavigate } from "react-router-dom"
import { useTranslation } from "react-i18next"
import { IconClockOutlineRegular, IconPinOutlineRegular, IconPluginPinwheelOutlineRegular, IconSettingsOutlineRegular } from "@deepseek-ai/dsh-client-ui-primitives/src/icons/index.tsx"
import { SidebarRoot } from "@deepseek-ai/dsh-client-ui-sidebar/src/client/SidebarRoot.tsx"
import { createPanelPins } from "@deepseek-ai/dsh-client-ui-sidebar/src/client/panel-pins.ts"
import { en, zh } from "@deepseek-ai/dsh-client-ui-sidebar/src/client/locales.ts"
import sidebar from "@deepseek-ai/dsh-client-ui-sidebar/src/client/SidebarRoot.module.css"
import { MenuItemButton } from "@deepseek-ai/dsh-client-ui-primitives/src/Menu.tsx"
import "@deepseek-ai/dsh-client-ui-theme/src/styles/base.css"
import "@deepseek-ai/dsh-client-ui-theme/src/styles/design-platform.css"
import "@deepseek-ai/dsh-client-ui-theme/src/styles/gradient-shadow-text.css"
import { IneffableLogo } from "@/components/ineffable-logo"
import { SidebarAccountMenu } from "./sidebar-account-menu"
import { useAuthSession } from "@/features/auth/app-session"
import { useSettingsOverlay } from "@/app/shell/settings-overlay-context"
import { viewLocale } from "./view-locale"
import styles from "./sidebar.module.css"

const noAction = () => {}
const paths = { plugins: "/plugins", schedules: "/automation" }
const panelIcon = (name, { id, size }) => {
  if (name !== "sidebar.panel.icon") return null
  const Icon = id === "plugins" ? IconPluginPinwheelOutlineRegular : IconClockOutlineRegular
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
      case "sidebar.brand.name": return <span className={sidebar.fallbackBrandName}>Ineffable</span>
      case "sidebar.workspaces": return <ConversationSlot wide={props.wide} useSectionScroller={options.hookContext.useSectionScroller} onSeat={onNavigationSeat} />
      case "sidebar.settings": return <SidebarAccountMenu wide={props.wide} closeDrawer={() => { if (drawer && !collapsed) toggleSidebar() }} />
      case "sidebar.panellist.actions": return <>
        {props.entries.filter(entry => !entry.pinned).map(entry => <div key={entry.id} className="flex items-center">
          <MenuItemButton icon={panelIcon("sidebar.panel.icon", { id: entry.id, size: 16 })} onSelect={() => { props.onDismiss(); props.onOpen(entry.id) }}>{entry.label}</MenuItemButton>
          <button role="menuitem" aria-label={t("workbench.pinPanel", { name: entry.label })} onClick={() => { props.onDismiss(); props.onPinnedChange(entry.id, true) }}><IconPinOutlineRegular size={14} /></button>
        </div>)}
        <MenuItemButton icon={<IconSettingsOutlineRegular size={16} />} onSelect={() => { props.onDismiss(); if (drawer) toggleSidebar(); openSettings() }}>{t("interaction.settings")}</MenuItemButton>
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

export { DshSessionList } from "./session-list"
