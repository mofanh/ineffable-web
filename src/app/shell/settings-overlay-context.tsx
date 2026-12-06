import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from "react"
import { useLocation, useNavigate } from "react-router-dom"
import { SettingsOverlay, type SettingsSection } from "./settings-overlay"
import { useConversationSession } from "@/features/auth/app-session"
import { conversationPath } from "@/routes/conversation-path"

const SettingsContext = createContext<{
  openSettings: (trigger?: HTMLElement, section?: SettingsSection) => void
  isSettingsOpen: boolean
} | null>(null)

// One Shell-owned presentation layer. Opening it never changes the route or
// touches conversation/run ownership; actual business navigation still blocks.
export function SettingsOverlayProvider({ children }: { children: ReactNode }) {
  const { currentConversationId } = useConversationSession()
  const location = useLocation()
  const navigate = useNavigate()
  const [origin, setOrigin] = useState<{ key: string; section: SettingsSection } | null>(null)
  const trigger = useRef<{ element: HTMLElement | null; fromSidebar: boolean } | null>(null)
  const dismissed = useRef(false)
  const deepLink = location.pathname === "/settings"
  const linkedSection = deepLink && new URLSearchParams(location.search).get("section") === "platform" ? "platform" : "general"
  if (origin && origin.key !== location.key) setOrigin(null)
  const openSettings = useCallback((element?: HTMLElement, section: SettingsSection = "general") => {
    trigger.current = {
      element: element ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null),
      fromSidebar: section === "general",
    }
    dismissed.current = false
    setOrigin({ key: location.key, section })
  }, [location.key])
  const isSettingsOpen = deepLink || origin?.key === location.key
  return <SettingsContext.Provider value={{ openSettings, isSettingsOpen }}>
    {children}
    <SettingsOverlay
      open={isSettingsOpen}
      section={origin?.key === location.key ? origin.section : linkedSection}
      onSectionChange={section => setOrigin({ key: location.key, section })}
      onClose={() => {
        dismissed.current = true
        setOrigin(null)
        if (deepLink) navigate(conversationPath(currentConversationId), { replace: true })
      }}
      onCloseAutoFocus={event => {
        event.preventDefault()
        // A committed business navigation owns its own focus, not the old trigger.
        if (!dismissed.current) return
        dismissed.current = false
        const visible = (element: HTMLElement | null) => element?.isConnected && element.checkVisibility() && !element.closest("[inert]")
        const origin = trigger.current
        trigger.current = null
        const current = origin?.element
        const opener = Array.from(document.querySelectorAll<HTMLElement>("[data-sidebar-opener]")).find(visible)
        const preferred = origin?.fromSidebar && opener ? opener : current
        const target = preferred && visible(preferred)
          ? preferred
          : opener ?? Array.from(document.querySelectorAll<HTMLElement>("[data-sidebar-toggle]")).find(visible)
        target?.focus({ preventScroll: true })
      }}
    />
  </SettingsContext.Provider>
}

export function useSettingsOverlay() {
  const context = useContext(SettingsContext)
  if (!context) throw new Error("SettingsOverlayProvider is required")
  return context
}
