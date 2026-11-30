import { createRoot } from "react-dom/client"
import { MemoryRouter } from "react-router-dom"
import { AppHeaderProvider } from "../src/app/shell/app-header-context"
import { SettingsOverlayProvider } from "../src/app/shell/settings-overlay-context"
import { AppSessionProvider } from "../src/features/auth/app-session"
import { ModelServiceManager } from "../src/features/models/model-service-manager"
import { SystemPlanManagementPage } from "../src/pages/system-management/plans-page"
import { SystemUserManagementPage } from "../src/pages/system-management/users-page"
import { SystemModelUsagePage } from "../src/pages/system-management/model-usage-page"
import { AppConfirmProvider } from "../src/lib/app/confirm"
import { i18n } from "../src/lib/i18n/i18n"
import "../src/index.css"
await i18n.changeLanguage(new URLSearchParams(location.search).get("language") ?? "en")
const page = new URLSearchParams(location.search).get("page")
function ModelSettingsFixture() {
  return <ModelServiceManager scope="platform" onBusyChange={() => {}} />
}
const Page = page === "users" ? SystemUserManagementPage
  : page === "usage" ? SystemModelUsagePage
  : page === "models" || page === "secrets" ? ModelSettingsFixture
  : SystemPlanManagementPage
createRoot(document.getElementById("root")!).render(
  <MemoryRouter><AppSessionProvider><AppHeaderProvider><AppConfirmProvider><SettingsOverlayProvider>
    <div className="p-4 sm:p-6"><Page /></div>
  </SettingsOverlayProvider></AppConfirmProvider></AppHeaderProvider></AppSessionProvider></MemoryRouter>
)
