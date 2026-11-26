import { WorkbenchProfileProvider } from "../src/app/dsh/workbench-profile"
import { SettingsOverlayProvider } from "../src/app/shell/settings-overlay-context"
import { WorkspaceFilesNavigator } from "../src/features/workspace/components/workspace-files-navigator"
import { AppToaster } from "../src/components/app/app-toaster"
import { createRoot } from "react-dom/client"
import { createMemoryRouter, RouterProvider } from "react-router-dom"
import { AppHeaderProvider, useAppHeader } from "../src/app/shell/app-header-context"
import { AppSessionProvider, useWorkspaceSession } from "../src/features/auth/app-session"
import { useFixtureDocument } from "./workspace-editor-fixture"
import { GatewayChatSidebar } from "../src/features/chat/gateway-chat-sidebar"
import { SidebarProvider } from "../src/components/ui/sidebar"
import { TooltipProvider } from "../src/components/ui/tooltip"
import { AppConfirmProvider } from "../src/lib/app/confirm"
import { i18n } from "../src/lib/i18n/i18n"
import "../src/index.css"
const workspace = "00000000-0000-0000-0000-000000000001"
const imageObjectId = "00000000-0000-0000-0000-000000000002"
function Harness() {
  const { headerContent } = useAppHeader()
  const doc = useFixtureDocument(workspace, imageObjectId)
  const { workspaces } = useWorkspaceSession()
  if (new URLSearchParams(location.search).has("tree")) return <SidebarProvider><TooltipProvider>{workspaces[0] && <WorkspaceFilesNavigator workspace={workspaces[0]} canWrite />}</TooltipProvider></SidebarProvider>
  return <><button onClick={() => doc.select("text")}>Open text</button>
    <button onClick={() => doc.select(imageObjectId)}>Open image</button>
    <div className="grid grid-cols-2"><main><header>{headerContent?.leading}{headerContent?.trailing}</header>
      {doc.editor}
    </main><SidebarProvider><TooltipProvider><GatewayChatSidebar isFullScreen onFullScreenChange={() => {}} /></TooltipProvider></SidebarProvider></div></>
}
await i18n.changeLanguage(new URLSearchParams(location.search).get("lang") || "en")
const router = createMemoryRouter([{path: "*", element:
  <AppSessionProvider><WorkbenchProfileProvider><AppHeaderProvider><AppConfirmProvider><SettingsOverlayProvider><Harness /><AppToaster /></SettingsOverlayProvider></AppConfirmProvider></AppHeaderProvider></WorkbenchProfileProvider></AppSessionProvider>
}], { initialEntries: ["/chat/new"] })
createRoot(document.getElementById("root")!).render(<RouterProvider router={router} />)
