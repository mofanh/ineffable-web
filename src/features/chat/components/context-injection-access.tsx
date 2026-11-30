import { createContext, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { getRunObservationAccess } from "@/features/chat/api/chat-api"
import { captureAuthSession } from "@/lib/api/auth-session-runtime"
import { normalizeAppError } from "@/lib/app/api-errors"

type AccessRevision = {
  conversationId: string | null | undefined
  generation: number
}

export const ContextInjectionAccess = createContext<{
  revision: AccessRevision
  registerBody: () => () => void
  revoke: (observed: AccessRevision) => void
} | null>(null)

export function isObservationAccessLost(status: number | undefined) {
  return status === 401 || status === 403 || status === 404
}

export function ContextInjectionAccessProvider({ accessToken, sessionId, conversationId, visible, children }: {
  accessToken: string | null | undefined
  sessionId: string | null | undefined
  conversationId: string | null | undefined
  visible: boolean
  children: ReactNode
}) {
  const [generation, setGeneration] = useState(0)
  const [openBodies, setOpenBodies] = useState(0)
  const credentialScope = sessionId ?? accessToken
  const revision = useMemo(() => ({ conversationId, generation, credentialScope }), [conversationId, generation, credentialScope])
  const currentRevision = useRef<AccessRevision | null>(null)
  useLayoutEffect(() => {
    currentRevision.current = revision
    return () => { currentRevision.current = null }
  }, [revision])

  const registerBody = useCallback(() => {
    setOpenBodies(count => count + 1)
    return () => setOpenBodies(count => count - 1)
  }, [])
  const revoke = useCallback((observed: AccessRevision) => {
    if (currentRevision.current !== observed) return
    setGeneration(value => value === observed.generation ? value + 1 : value)
  }, [])

  const hasOpenBodies = openBodies > 0
  useEffect(() => {
    if (!hasOpenBodies || !visible || !accessToken || !conversationId) return
    const ownsSession = captureAuthSession(accessToken, sessionId ?? undefined)
    let disposed = false
    let checking = false
    async function check(token: string, conversation: string) {
      checking = true
      try {
        const access = await getRunObservationAccess(token, conversation)
        if (!disposed && ownsSession() && access.conversation_id === conversation && access.allowed === false) revoke(revision)
      } catch (error) {
        if (!disposed && ownsSession() && isObservationAccessLost(normalizeAppError(error).status)) revoke(revision)
      } finally {
        checking = false
      }
    }
    const interval = window.setInterval(() => {
      if (!checking && ownsSession() && document.visibilityState === "visible") void check(accessToken, conversationId)
    }, 10_000)
    return () => { disposed = true; window.clearInterval(interval) }
  }, [accessToken, conversationId, hasOpenBodies, revision, revoke, sessionId, visible])

  const access = useMemo(() => ({ revision, registerBody, revoke }), [revision, registerBody, revoke])
  return <ContextInjectionAccess.Provider value={access}>{children}</ContextInjectionAccess.Provider>
}
