import { useCallback, useRef, useState } from "react"
import { useTranslation } from "react-i18next"
import { useNavigate } from "react-router-dom"
import { Bell, LogOut, MoreHorizontal, Settings } from "lucide-react"
import { Menu } from "@deepseek-ai/dsh-client-ui-primitives/src/Menu.tsx"
import css from "@deepseek-ai/dsh-client-ui-settings-account/src/client/AccountMenu.module.css"
import { useAuthSession } from "@/features/auth/app-session"
import { useApiResource } from "@/lib/app/use-api-resource"
import { listIncomingWorkspaceInvitations } from "@/features/workspace/api/workspace-api"
import { useSettingsOverlay } from "@/app/shell/settings-overlay-context"

export function SidebarAccountMenu({ wide, closeDrawer }) {
  const { t } = useTranslation()
  const { currentUser, accessToken, currentSessionId, logout } = useAuthSession()
  const { openSettings } = useSettingsOverlay()
  const navigate = useNavigate()
  const trigger = useRef(null)
  const [open, setOpen] = useState(false)
  const invitations = useApiResource({ enabled: !!accessToken, cacheKey: ["workspace-invitations", currentSessionId],
    load: useCallback(() => listIncomingWorkspaceInvitations(accessToken), [accessToken]) })
  const pending = invitations.data?.invitations.filter(item => item.invitation.status === "pending").length ?? 0
  const label = currentUser?.display_name || currentUser?.email || t("sidebar.account.fallbackUser")
  const items = [
    { id: "settings", label: t("interaction.settings"), icon: <Settings size={16} /> },
    { id: "invitations", label: t("sidebar.account.invitations") + (pending ? " (" + pending + ")" : ""), icon: <Bell size={16} /> },
    { id: "divider", type: "separator" },
    { id: "logout", label: t("sidebar.account.logout"), icon: <LogOut size={16} /> },
  ]
  return <div className={css.root} data-inset={!!currentUser && wide}>
    <Menu open={open} side="top" portal autoFocus className={css.anchor} onClose={() => setOpen(false)}
      anchor={<button ref={trigger} type="button" className={css.trigger} data-collapsed={!wide} data-signed-out={!currentUser}
        aria-label={label} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
        {currentUser ? <span className={css.avatar}>{currentUser.avatar_url ? <img src={currentUser.avatar_url} alt="" /> : label.slice(0,1)}</span> : <MoreHorizontal size={16} />}
        {wide && <span className={css.label}>{label}</span>}
      </button>}
      items={items} onSelect={id => {
        setOpen(false)
        closeDrawer()
        if (id === "settings") openSettings(trigger.current)
        else if (id === "invitations") navigate("/notifications")
        else if (id === "logout") void logout()
      }} />
  </div>
}
