import { ConversationRoute } from "@/routes/conversation-route"
import { PackageHost } from "@/features/plugins/packages/host"
import { AppShell } from "@/app/app-shell"
import { WorkbenchProfileProvider } from "@/app/dsh/workbench-profile"
import { TooltipProvider } from "@/components/ui/tooltip"
import { AppConfirmProvider } from "@/lib/app/confirm"

export default function App() {
  return (
    <AppConfirmProvider>
      <TooltipProvider>
        <PackageHost><WorkbenchProfileProvider><ConversationRoute><AppShell /></ConversationRoute></WorkbenchProfileProvider></PackageHost>
      </TooltipProvider>
    </AppConfirmProvider>
  )
}
