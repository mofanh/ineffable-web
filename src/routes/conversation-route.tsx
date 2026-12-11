import { useCallback, useLayoutEffect, useState, type ReactNode } from "react"
import { Link, Navigate, useLocation } from "react-router-dom"
import { useTranslation } from "react-i18next"
import { useAuthSession, useConversationSession } from "@/features/auth/app-session"
import { getConversation } from "@/features/chat/api/chat-api"
import { FullPageLoading } from "@/components/app/route-loading"
import { ErrorState } from "@/components/app/error-state"
import { normalizeAppError } from "@/lib/app/api-errors"
import { captureConversationNavigation, chatEntry, conversationIdFromPath, conversationPath, draftPath } from "./conversation-path"

type ConversationLookupIssue =
  | { key: string; kind: "unavailable" }
  | { key: string; kind: "error"; message: string }

export function ConversationRoute({ children }: { children: ReactNode }) {
  const { pathname, key } = useLocation()
  const { accessToken } = useAuthSession()
  const { conversations, currentSubagent, currentConversationId, restoreConversation, getConversationSelectionIdentity } = useConversationSession()
  const target = conversationIdFromPath(pathname)
  const conversation = target === currentSubagent?.id ? currentSubagent : conversations.find(item => item.id === target)
  const known = conversation != null
  const [lookupIssue, setLookupIssue] = useState<ConversationLookupIssue | null>(null)
  const currentIssue = lookupIssue?.key === key ? lookupIssue : null
  const unavailable = target !== null &&
    (conversation?.status === "archived" || (!known && currentIssue?.kind === "unavailable"))
  const [attempt, setAttempt] = useState(0)
  const retry = useCallback(() => { setLookupIssue(null); setAttempt(n => n + 1) }, [])
  const [mounted, setMounted] = useState(false)
  const { t } = useTranslation()

  useLayoutEffect(() => {
    if (window.location.pathname !== pathname) return
    if (pathname === draftPath && currentConversationId !== null) restoreConversation(null)
    if (target && known && !unavailable && currentConversationId !== target) restoreConversation(target)
  })

  useLayoutEffect(() => {
    if (!target || known || unavailable || !accessToken || window.location.pathname !== pathname) return
    let active = true
    const owner = getConversationSelectionIdentity()
    const ownsNavigation = captureConversationNavigation()
    const owns = () => {
      const now = getConversationSelectionIdentity()
      return active && ownsNavigation() && owner.sessionId === now.sessionId && owner.version === now.version
    }
    void getConversation(accessToken, target).then(row => {
      if (!owns()) return
      if (row.id !== target) setLookupIssue({ key, kind: "error", message: t("error.notFound") })
      else if (row.status === "archived") setLookupIssue({ key, kind: "unavailable" })
      else restoreConversation(target, row)
    }, error => {
      if (!owns()) return
      const failure = normalizeAppError(error)
      setLookupIssue(failure.kind === "not_found"
        ? { key, kind: "unavailable" }
        : { key, kind: "error", message: failure.message })
    })
    return () => { active = false }
  }, [pathname, key, target, known, unavailable, accessToken, currentConversationId, restoreConversation, getConversationSelectionIdentity, attempt, t])

  const resolving = target !== null && !known
  const aligned = pathname === draftPath ? currentConversationId === null : !target || currentConversationId === target
  const waiting = unavailable || resolving || !aligned
  useLayoutEffect(() => { if (!waiting && pathname !== chatEntry) setMounted(true) }, [waiting, pathname])
  let destination: string | null = null
  if (unavailable || pathname === draftPath + "/") {
    destination = draftPath
  } else if (pathname === chatEntry || (pathname.startsWith("/chat/") && !target && pathname !== draftPath)) {
    destination = conversationPath(currentConversationId)
  } else if (target && pathname !== conversationPath(target)) {
    destination = conversationPath(target)
  }
  const routeError = resolving && currentIssue?.kind === "error" ? currentIssue.message : null
  return <>
    {(mounted || (!destination && !waiting)) && <div className={waiting ? "hidden" : "contents"} inert={waiting || undefined}>
      {children}
    </div>}
    {destination ? <Navigate replace to={destination} /> : routeError
      ? <main className="p-6"><ErrorState error={routeError} onRetry={retry} /><Link to={draftPath}>{t("workbench.conversations")}</Link></main>
      : waiting && <FullPageLoading />}
  </>
}
