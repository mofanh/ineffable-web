import { useMemo, useState, useSyncExternalStore } from "react"
import { useTranslation } from "react-i18next"
import { useAuthSession } from "@/features/auth/app-session"
import { TerminalBody } from "@/app/dsh/terminal-body.js"
import { TerminalController } from "../model/sandbox-terminal"
import { Button } from "@/components/ui/button"

const theme = { fontFamilies: { terminal: "" }, fontSizes: { terminal: 13 } }
export function SandboxTerminal({ environment, session }: { environment: string; session: string }) {
  const { currentSessionId } = useAuthSession()
  const { t } = useTranslation()
  const model = useMemo(
    () => new TerminalController(currentSessionId, environment, session),
    [currentSessionId, environment, session],
  )
  const state = useSyncExternalStore(model.subscribe, model.getSnapshot)
  const [confirm, setConfirm] = useState(false)
  return (
    <section className="flex h-[max(290px,70dvh)] flex-col" data-sandbox-terminal>
      <TerminalBody
        view={() => model}
        useTerminal={() => state}
        useTheme={(fn) => fn(theme)}
        useTabInfo={() => ({
          tab: { id: session, visible: true, actions: { openTab: () => model.refresh() } },
        })}
        t={(key, options) => t(`terminalView.${key}`, options)}
      />
      {state.info?.state === "running" && (
        <div className="flex gap-2 p-2">
          <Button
            size="sm"
            variant="outline"
            onClick={() => (confirm ? (setConfirm(false), void model.stop()) : setConfirm(true))}
          >
            {t(confirm ? "sessionPanel.confirmStop" : "sessionPanel.stop")}
          </Button>
          {confirm && (
            <Button size="sm" variant="ghost" onClick={() => setConfirm(false)}>
              {t("common.cancel")}
            </Button>
          )}
        </div>
      )}
    </section>
  )
}
