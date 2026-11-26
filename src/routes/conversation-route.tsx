import { useCallback, useLayoutEffect, useRef, useState, type ReactNode } from "react"
import { Link, Navigate, useLocation } from "react-router-dom"
import { useTranslation } from "react-i18next"
import { useAuthSession, useConversationSession } from "@/features/auth/app-session"
import { getConversation } from "@/features/chat/api/chat-api"
import { FullPageLoading } from "@/components/app/route-loading"
import { ErrorState } from "@/components/app/error-state"
import { normalizeAppError } from "@/lib/app/api-errors"
import { chatEntry, conversationIdFromPath, conversationPath, draftPath } from "./conversation-path"

export function ConversationRoute({ children }: { children: ReactNode }) {
  const { pathname, key } = useLocation()
  const { accessToken } = useAuthSession()
  const { conversations, currentConversationId, restoreConversation, getConversationSelectionIdentity } = useConversationSession()
  const target = conversationIdFromPath(pathname)
  const known = target !== null && conversations.some(item => item.id === target)
  const [failure, setFailure] = useState<{ key: string; message: string } | null>(null)
  const [attempt, setAttempt] = useState(0)
  const retry = useCallback(() => { setFailure(null); setAttempt(n => n + 1) }, [])
  const [mounted, setMounted] = useState(false)
  const applied = useRef<string | null>(null)
  const { t } = useTranslation()

  useLayoutEffect(() => {
    if (applied.current === key && (known || pathname === draftPath)) return
    if (pathname === draftPath) {
      applied.current = key
      if (currentConversationId !== null) restoreConversation(null)
      return
    }
    if (!target || !accessToken) return
    if (known) {
      applied.current = key
      if (currentConversationId !== target) restoreConversation(target)
      return
    }
    let active = true
    const owner = getConversationSelectionIdentity()
    const owns = () => {
      const now = getConversationSelectionIdentity()
      return active && owner.sessionId === now.sessionId && owner.version === now.version
    }
    void getConversation(accessToken, target).then(row => {
      if (!owns()) return
      if (row.id === target) {
        applied.current = key
        restoreConversation(target, row)
      }
      else setFailure({ key, message: t("error.notFound") })
    }, error => {
      if (owns()) setFailure({ key, message: normalizeAppError(error).message })
    })
    return () => { active = false }
  }, [pathname, key, target, known, accessToken, currentConversationId, restoreConversation, getConversationSelectionIdentity, attempt, t])

  const resolving = target !== null && !known
  const aligned = pathname === draftPath ? currentConversationId === null : !target || currentConversationId === target
  useLayoutEffect(() => { if (!resolving && aligned && pathname !== chatEntry) setMounted(true) }, [resolving, aligned, pathname])
  const canonical = pathname === chatEntry || (pathname.startsWith("/chat/") && !target && pathname !== draftPath)
    ? (pathname === draftPath + "/" ? draftPath : conversationPath(currentConversationId))
    : target && pathname !== conversationPath(target) ? conversationPath(target) : null
  const waiting = resolving || !aligned
  const routeError = resolving && failure?.key === key ? failure.message : null
  return <>
    {(mounted || (!canonical && !waiting)) && <div className={waiting ? "hidden" : "contents"} inert={waiting || undefined}>
      {children}
    </div>}
    {canonical ? <Navigate replace to={canonical} /> : routeError
      ? <main className="p-6"><ErrorState error={routeError} onRetry={retry} /><Link to={draftPath}>{t("workbench.conversations")}</Link></main>
      : waiting && <FullPageLoading />}
  </>
}
