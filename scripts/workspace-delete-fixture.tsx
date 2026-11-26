import { WorkbenchProfileProvider } from "../src/app/dsh/workbench-profile"
import { createRoot } from "react-dom/client"
import { createMemoryRouter, RouterProvider } from "react-router-dom"
import { AppHeaderProvider, useAppHeader } from "../src/app/shell/app-header-context"
import { AppSessionProvider } from "../src/features/auth/app-session"
import { useFixtureDocument } from "./workspace-editor-fixture"
import { AppConfirmProvider } from "../src/lib/app/confirm"
import { i18n } from "../src/lib/i18n/i18n"
import "../src/index.css"
function Harness() {
  const { headerContent } = useAppHeader()
  const doc = useFixtureDocument("w", "a")
  return <><output data-testid="route">{doc.object ?? "files"}</output>
    <button onClick={() => doc.select("b")}>Open B</button>
    <header>{headerContent?.leading}{headerContent?.trailing}</header>
    {doc.editor}
  </>
}
await i18n.changeLanguage("en")
const router = createMemoryRouter([{path: "*", element:
    <AppSessionProvider><WorkbenchProfileProvider><AppHeaderProvider><AppConfirmProvider><Harness /></AppConfirmProvider></AppHeaderProvider></WorkbenchProfileProvider></AppSessionProvider>
}], { initialEntries: ["/chat/new"] })
createRoot(document.getElementById("root")!).render(<RouterProvider router={router} />)
