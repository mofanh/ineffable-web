import { useContext, useEffect, useLayoutEffect, useRef, useState } from "react"
import { useTranslation } from "react-i18next"
import { DockActions } from "@/app/dsh/resource-actions"
import { useAuthSession, useConversationSession } from "@/features/auth/app-session"
import { requestApiJson } from "@/lib/api/base-client"
import { normalizeAppError } from "@/lib/app/api-errors"
import { isWorkspaceResourceId } from "@/lib/workspace-file-reference"

export function useWorkbenchTerminal(replaceTab?: string, foreground = true) {
  const { t } = useTranslation()
  const dock = useContext(DockActions)
  const { accessToken, currentSessionId } = useAuthSession()
  const { currentConversationId, getConversationSelectionIdentity } = useConversationSession()
  const request = useRef<AbortController | null>(null)
  const [deliver, setDeliver] = useState<(() => void) | null>(null)
  const [starting, setStarting] = useState(false)
  const [failure, setFailure] = useState("")
  useLayoutEffect(() => {
    setStarting(false)
    setFailure("")
    setDeliver(null)
    return () => {
      request.current?.abort()
      request.current = null
    }
  }, [currentSessionId, currentConversationId, replaceTab])
  useEffect(() => {
    if (foreground) deliver?.()
  }, [deliver, foreground])

  async function start(environment: string) {
    if (!currentConversationId || !currentSessionId || !accessToken || !dock || request.current) return
    const owner = getConversationSelectionIdentity()
    if (owner.sessionId !== currentSessionId) return
    const controller = new AbortController()
    request.current = controller
    setStarting(true)
    setFailure("")
    const ownsSelection = () => {
      const current = getConversationSelectionIdentity()
      return request.current === controller && !controller.signal.aborted &&
        current.version === owner.version && current.sessionId === owner.sessionId
    }
    const finish = () => {
      if (request.current === controller) {
        request.current = null
        setDeliver(null)
        setStarting(false)
      }
    }
    let received = false
    try {
      const receipt = await requestApiJson<{ execution_session_id: string; environment_id: string }>(
        "/gateway/v1/conversations/terminal",
        {
          accessToken,
          expectedSessionId: currentSessionId,
          method: "POST",
          body: { conversation_id: currentConversationId, environment_id: environment },
          signal: controller.signal,
        },
      )
      if (!ownsSelection()) return
      if (receipt?.environment_id !== environment || !isWorkspaceResourceId(receipt.execution_session_id)) {
        setFailure(t("resourceGuide.terminalUnavailable"))
        return
      }
      // A retained terminal may finish launching while the user reads another tab.
      received = true
      setDeliver(() => () => {
        if (!ownsSelection() || dock.openResource({ kind: "terminal", session: receipt.execution_session_id, environment }, { replaceTab })) {
          finish()
        }
      })
    } catch (error) {
      if (ownsSelection()) setFailure(normalizeAppError(error).message)
    } finally {
      if (!received) finish()
    }
  }

  return { available: Boolean(dock && accessToken && currentSessionId && currentConversationId), starting, failure, start }
}
