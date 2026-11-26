import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from "react"
import { useLocation, useNavigate } from "react-router-dom"
import { SettingsOverlay } from "./settings-overlay"
import { useConversationSession } from "@/features/auth/app-session"
import { conversationPath } from "@/routes/conversation-path"

const SettingsContext = createContext<{ openSettings: (trigger?: HTMLElement) => void; isSettingsOpen: boolean } | null>(null)

// One Shell-owned presentation layer. Opening it never changes the route or
// touches conversation/run ownership; actual business navigation still blocks.
export function SettingsOverlayProvider({ children }: { children: ReactNode }) {
  const { currentConversationId } = useConversationSession()
  const location = useLocation()
  const navigate = useNavigate()
  const [origin, setOrigin] = useState<{ key: string } | null>(null)
  const trigger = useRef<HTMLElement | null>(null)
  const dismissed = useRef(false)
  const deepLink = location.pathname === "/settings"
  if (origin && origin.key !== location.key) setOrigin(null)
  const openSettings = useCallback((element?: HTMLElement) => {
    trigger.current = element ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null)
    dismissed.current = false
    setOrigin({ key: location.key })
  }, [location.key])
  const isSettingsOpen = deepLink || origin?.key === location.key
  return <SettingsContext.Provider value={{ openSettings, isSettingsOpen }}>
    {children}
    <SettingsOverlay open={isSettingsOpen} onClose={() => {
      dismissed.current = true
      setOrigin(null)
      if (deepLink) navigate(conversationPath(currentConversationId), { replace: true })
    }} onCloseAutoFocus={event => {
      event.preventDefault()
      // A committed business navigation owns its own focus, not the old trigger.
      if (!dismissed.current) return
      dismissed.current = false
      const visible = (element: HTMLElement | null) => element?.isConnected && element.checkVisibility() && !element.closest("[inert]")
      const opener = Array.from(document.querySelectorAll<HTMLElement>("[data-sidebar-opener]")).find(visible)
      const current = trigger.current
      if (opener) opener.focus({ preventScroll: true })
      else if (current && visible(current)) current.focus({ preventScroll: true })
      else Array.from(document.querySelectorAll<HTMLElement>("[data-sidebar-toggle]")).find(visible)?.focus({ preventScroll: true })
    }} />
  </SettingsContext.Provider>
}

export function useSettingsOverlay() {
  const context = useContext(SettingsContext)
  if (!context) throw new Error("SettingsOverlayProvider is required")
  return context
}
