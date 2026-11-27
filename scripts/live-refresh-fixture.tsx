import { createRoot } from "react-dom/client"
import { useState } from "react"
import { MemoryRouter } from "react-router-dom"
import { GatewayChatSidebar } from "../src/features/chat/gateway-chat-sidebar"
import { SidebarProvider } from "../src/components/ui/sidebar"
import { TooltipProvider } from "../src/components/ui/tooltip"
import "../src/lib/i18n/i18n"
import "../src/index.css"
function Fixture() {
  const [navigation, setNavigation] = useState<HTMLElement | null>(null)
  const withNavigation = new URLSearchParams(window.location.search).has("navigation")
  return <SidebarProvider style={{ height: "100dvh", minHeight: 0 }}><TooltipProvider>
    {withNavigation && <aside ref={setNavigation} className="w-64 shrink-0" />}
    <GatewayChatSidebar isFullScreen navigationTarget={navigation} />
  </TooltipProvider></SidebarProvider>
}
createRoot(document.getElementById("root")!).render(
  <MemoryRouter><Fixture /></MemoryRouter>
)
