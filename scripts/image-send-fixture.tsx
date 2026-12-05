import { createRoot } from "react-dom/client"
import { useRef, useState } from "react"
import { useTranslation } from "react-i18next"
import { MemoryRouter } from "react-router-dom"
import { AppSessionProvider, RequireAuth, useAppSession } from "../src/features/auth/app-session"
import { GatewayChatSidebar } from "../src/features/chat/gateway-chat-sidebar"
import { SidebarProvider } from "../src/components/ui/sidebar"
import { TooltipProvider } from "../src/components/ui/tooltip"
import { AppConfirmProvider } from "../src/lib/app/confirm"
import { AppToaster } from "../src/components/app/app-toaster"
import { i18n } from "../src/lib/i18n/i18n"
import { NewSessionAction } from "../src/app/dsh/frame-seats"
import "../src/index.css"
import "../src/app/dsh/conversation-chrome.css"
await i18n.changeLanguage("en")
function Fixture() {
  const session = useAppSession()
  const { t } = useTranslation()
  const startSession = useRef<(() => void) | null>(null)
  const withNavigation = new URLSearchParams(window.location.search).has("navigation")
  const [headerTarget, setHeaderTarget] = useState<HTMLDivElement | null>(null)
  const [navigationTarget, setNavigationTarget] = useState<HTMLElement | null>(null)
  return <><div><output data-session>{session.currentSessionId ?? "none"}</output><output data-selection>{session.currentConversationId ?? "new"}</output><output data-selection-version>{session.getConversationSelectionIdentity().version}</output>
    <button onClick={() => void session.selectWorkspace(session.currentWorkspace!.id)}>Reselect workspace</button>
    <button onClick={() => void session.refreshAppData()}>Refresh account</button>
    <button onClick={() => void session.logout()}>Logout</button>
    <button onClick={() => session.selectConversation("other")}>Select other</button>
    <button onClick={() => session.selectConversation("first")}>Select first</button>
    {withNavigation && <button onClick={() => session.restoreConversation(null)}>Return to existing draft</button>}
    <button onClick={() => void session.createConversation("helper")}>Create through session</button>
    <button type="button" onClick={() => startSession.current?.()}>{t("chat.header.newChat")}</button>
  </div><RequireAuth><SidebarProvider><TooltipProvider><NewSessionAction.Provider value={startSession}>
    {withNavigation && <aside ref={setNavigationTarget} className="w-64 shrink-0" />}
    <div data-slot={withNavigation ? "chat-workbench" : undefined} className="flex min-w-0 flex-1 flex-col">
      {withNavigation && <header className="conversation-header"><div ref={setHeaderTarget} className="flex min-w-0 flex-1 items-center gap-1" /></header>}
      <GatewayChatSidebar isFullScreen headerTarget={headerTarget} navigationTarget={navigationTarget} />
    </div>
  </NewSessionAction.Provider></TooltipProvider></SidebarProvider></RequireAuth><AppToaster /></>
}
createRoot(document.getElementById("root")!).render(<MemoryRouter><AppSessionProvider><AppConfirmProvider><Fixture /></AppConfirmProvider></AppSessionProvider></MemoryRouter>)
