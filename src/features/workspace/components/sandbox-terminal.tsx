import { useLayoutEffect, useMemo, useState, useSyncExternalStore } from "react"
import { useTranslation } from "react-i18next"
import { useAuthSession, useConversationSession } from "@/features/auth/app-session"
import { TerminalBody } from "@/app/dsh/terminal-body.js"
import { Button } from "@/components/ui/button"
import { useWorkbenchTerminal } from "../hooks/use-workbench-terminal"
import { TerminalController } from "../model/sandbox-terminal"

const themeAttribute = "data-ds-dark-theme"
function readDarkTheme() {
  return document.body.hasAttribute(themeAttribute)
}
function subscribeTheme(listener: () => void) {
  // Notify xterm after the workbench colors have changed on the DOM.
  const observer = new MutationObserver(listener)
  observer.observe(document.body, { attributeFilter: [themeAttribute] })
  return () => observer.disconnect()
}

export function SandboxTerminal({ tabId, environment, session, visible, focused }: {
  tabId: string
  environment: string
  session: string
  visible: boolean
  focused: boolean
}) {
  const { currentSessionId } = useAuthSession()
  const { currentConversationId } = useConversationSession()
  const { t } = useTranslation()
  const model = useMemo(
    () => new TerminalController(currentSessionId, currentConversationId, environment, session),
    [currentSessionId, currentConversationId, environment, session],
  )
  const state = useSyncExternalStore(model.subscribe, model.getSnapshot)
  const dark = useSyncExternalStore(subscribeTheme, readDarkTheme)
  const theme = useMemo(() => ({ dark, fontFamilies: { terminal: "" }, fontSizes: { terminal: 13 } }), [dark])
  const newTerminal = useWorkbenchTerminal(tabId, visible && focused)
  const [confirm, setConfirm] = useState(false)

  useLayoutEffect(() => {
    model.setVisible(visible)
    return () => { model.setVisible(false) }
  }, [model, visible])

  const canStop = state.phase === "connected" && state.info?.state === "running"
  const disconnected = state.phase === "disconnected"
  const exited = state.info?.state === "exited"
  return (
    <section className="flex h-full min-h-0 min-w-0 flex-col overflow-hidden" data-sandbox-terminal>
      <TerminalBody
        view={() => model}
        useTerminal={() => state}
        useTheme={fn => fn(theme)}
        useTabInfo={() => ({
          tab: {
            id: session,
            visible: visible && focused,
            actions: { openTab: () => void newTerminal.start(environment) },
          },
        })}
        t={(key, options) => t(`terminalView.${key === "unavailable" ? state.info?.endReason ?? key : key}`, options)}
      />
      {(canStop || disconnected || newTerminal.starting || newTerminal.failure) && (
        <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t px-2 py-1.5">
          {newTerminal.starting && <p role="status" className="text-xs text-muted-foreground">{t("terminalView.creating")}</p>}
          {newTerminal.failure && <p role="alert" className="mr-auto min-w-0 break-words text-xs text-destructive">{newTerminal.failure}</p>}
          {disconnected && state.error && <p role="alert" className="mr-auto min-w-0 break-words text-xs text-destructive">{state.error}</p>}
          {disconnected && exited && <Button size="sm" variant="outline" onClick={model.refresh}>
            {t("terminalView.reconnect")}
          </Button>}
          {disconnected && !exited && <Button
            size="sm" variant="ghost" disabled={newTerminal.starting} onClick={() => void newTerminal.start(environment)}
          >
            {t("terminalView.new")}
          </Button>}
          {canStop && <Button
            size="sm"
            variant={confirm ? "destructive" : "ghost"}
            disabled={state.stopping}
            onClick={() => {
              if (confirm) {
                setConfirm(false)
                void model.stop()
              } else setConfirm(true)
            }}
          >
            {t(state.stopping ? "terminalView.stopping" : confirm ? "sessionPanel.confirmStop" : "sessionPanel.stop")}
          </Button>}
          {canStop && confirm && <Button size="sm" variant="ghost" onClick={() => setConfirm(false)}>
            {t("common.cancel")}
          </Button>}
        </div>
      )}
    </section>
  )
}
