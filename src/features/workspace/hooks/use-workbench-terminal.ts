import { useContext, useLayoutEffect, useRef, useState } from "react"
import { useTranslation } from "react-i18next"
import { DockActions } from "@/app/dsh/resource-actions"
import { useAuthSession, useConversationSession } from "@/features/auth/app-session"
import { requestApiJson } from "@/lib/api/base-client"
import { normalizeAppError } from "@/lib/app/api-errors"
import { isWorkspaceResourceId } from "@/lib/workspace-file-reference"

export function useWorkbenchTerminal(replaceTab?: string) {
  const { t } = useTranslation()
  const dock = useContext(DockActions)
  const { accessToken, currentSessionId } = useAuthSession()
  const { currentConversationId, getConversationSelectionIdentity } = useConversationSession()
  const request = useRef<AbortController | null>(null)
  const [starting, setStarting] = useState(false)
  const [failure, setFailure] = useState("")
  useLayoutEffect(() => {
    setStarting(false)
    setFailure("")
    return () => {
      request.current?.abort()
      request.current = null
    }
  }, [currentSessionId, currentConversationId, replaceTab])

  async function start(environment: string) {
    if (!currentConversationId || !currentSessionId || !accessToken || !dock || request.current) return
    const owner = getConversationSelectionIdentity()
    if (owner.sessionId !== currentSessionId) return
    const controller = new AbortController()
    request.current = controller
    setStarting(true)
    setFailure("")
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
      const current = getConversationSelectionIdentity()
      if (controller.signal.aborted || current.version !== owner.version || current.sessionId !== owner.sessionId) return
      if (receipt?.environment_id !== environment || !isWorkspaceResourceId(receipt.execution_session_id)) {
        setFailure(t("resourceGuide.terminalUnavailable"))
        return
      }
      dock.openResource({ kind: "terminal", session: receipt.execution_session_id, environment }, { replaceTab })
    } catch (error) {
      if (!controller.signal.aborted) setFailure(normalizeAppError(error).message)
    } finally {
      if (request.current === controller) {
        request.current = null
        setStarting(false)
      }
    }
  }

  return { available: Boolean(dock && accessToken && currentSessionId && currentConversationId), starting, failure, start }
}
