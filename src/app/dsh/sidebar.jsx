import { useMemo, useSyncExternalStore } from "react"
import { useLocation, useNavigate } from "react-router-dom"
import { useTranslation } from "react-i18next"
import { Clock3, Puzzle, Settings, Pin } from "lucide-react"
import { SidebarRoot } from "@deepseek-ai/dsh-client-ui-sidebar/src/client/SidebarRoot.tsx"
import { createPanelPins } from "@deepseek-ai/dsh-client-ui-sidebar/src/client/panel-pins.ts"
import { en, zh } from "@deepseek-ai/dsh-client-ui-sidebar/src/client/locales.ts"
import { MenuItemButton } from "@deepseek-ai/dsh-client-ui-primitives/src/Menu.tsx"
import "@deepseek-ai/dsh-client-ui-theme/src/styles/base.css"
import "@deepseek-ai/dsh-client-ui-theme/src/styles/design-platform.css"
import "@deepseek-ai/dsh-client-ui-theme/src/styles/gradient-shadow-text.css"
import { IneffableLogo } from "@/components/ineffable-logo"
import { SidebarAccountMenu } from "./sidebar-account-menu"
import { useAuthSession } from "@/features/auth/app-session"
import { useSettingsOverlay } from "@/app/shell/settings-overlay-context"
import { viewLocale } from "./view-locale"

const noAction = () => {}
const paths = { plugins: "/plugins", schedules: "/automation" }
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

export { DshSessionList } from "./session-list"
