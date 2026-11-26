import { DockActions } from "../src/app/dsh/resource-actions"
import { createRoot } from "react-dom/client"
import { MemoryRouter } from "react-router-dom"
import { AppSessionProvider, useAuthSession } from "../src/features/auth/app-session"
import { ConversationPreferencesForm } from "../src/features/chat/components/conversation-preferences-form"
import { i18n } from "../src/lib/i18n/i18n"
import "../src/index.css"
await i18n.changeLanguage("en")
function Fixture() {
  const { accessToken } = useAuthSession()
  return accessToken ? <ConversationPreferencesForm accessToken={accessToken} /> : null
}
createRoot(document.getElementById("root")!).render(<MemoryRouter><AppSessionProvider><DockActions.Provider value={{ openResource: target => Object.assign(window, { openedResource: target }), compare: () => {} }}><Fixture /></DockActions.Provider></AppSessionProvider></MemoryRouter>)
