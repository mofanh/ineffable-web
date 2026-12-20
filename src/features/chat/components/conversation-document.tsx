import { useEffect, useMemo, useRef, useState } from "react"
import { useTranslation } from "react-i18next"
import { useAuthSession } from "@/features/auth/app-session"
import { useDocumentTitle } from "@/features/workspace/model/document-tab-title"
import { getConversation, getConversationMessages, type ConversationMessagesResponse } from "@/lib/api/api-client"
import { captureAuthSession } from "@/lib/api/auth-session-runtime"
import { ApiRequestError, normalizeAppError } from "@/lib/app/api-errors"
import { Button } from "@/components/ui/button"
import { RouteLoading } from "@/components/app/route-loading"
import { ChatMessageList } from "./chat-message-list"
import { getContextRecords } from "../api/context-records"
import { contextRecordPageEntry } from "../model/context-records"
import type { SystemEntry } from "../gateway-chat-types"
import { mapConversationMessagesToEntries } from "../model/chat-history"

function ignoreAction() {}
async function ignoreSubmission() {}

export function ConversationDocument({ conversation }: { conversation: string }) {
  const { accessToken, currentSessionId } = useAuthSession()
  if (!accessToken || !currentSessionId) return null
  return <ConversationHistory key={`${currentSessionId}:${conversation}`} {...{ conversation, accessToken, session: currentSessionId }} />
}

function ConversationHistory({ conversation, accessToken, session }: { conversation: string; accessToken: string; session: string }) {
  const { t } = useTranslation()
  const [title, setTitle] = useState<string>()
  const [pages, setPages] = useState<ConversationMessagesResponse[]>([])
  const [error, setError] = useState<string>()
  const [loading, setLoading] = useState(false)
  const [restricted, setRestricted] = useState(false)
  const [retry, setRetry] = useState(0)
  const inFlight = useRef<AbortController | null>(null)
  const label = t("sessionPanel.conversationHistory")
  useDocumentTitle(restricted ? undefined : title)

  useEffect(() => {
    const controller = new AbortController()
    const owns = captureAuthSession(accessToken, session)
    async function load() {
      try {
        const detail = await getConversation(accessToken, conversation, { signal: controller.signal })
        const page = await getConversationMessages(accessToken, conversation, { view: "turns", limit: 30, expectedSessionId: session, signal: controller.signal })
        if (!controller.signal.aborted && owns()) {
          setTitle(detail.title ?? undefined)
          setPages(current => current.length > 1 && current.at(-1)?.page?.before === page.page?.before
            ? [...current.slice(0, -1), page] : [page])
        }
      } catch (cause) {
        if (controller.signal.aborted || !owns()) return
        if (cause instanceof ApiRequestError && [401, 403, 404].includes(cause.status ?? 0)) {
          setRestricted(true)
          setPages([])
          setTitle(undefined)
        }
        setError(normalizeAppError(cause, { fallbackMessage: label }).message)
      }
    }
    const deny = (event: Event) => {
      const detail = (event as CustomEvent<{session: string; conversation: string}>).detail
      if (detail.session !== session || detail.conversation !== conversation) return
      controller.abort()
      inFlight.current?.abort()
      setRestricted(true)
      setPages([])
      setTitle(undefined)
    }
    window.addEventListener("ineffable:conversation-denied", deny)
    void load()
    return () => {
      controller.abort()
      const older = inFlight.current
      older?.abort()
      if (older) {
        inFlight.current = null
        setLoading(false)
      }
      window.removeEventListener("ineffable:conversation-denied", deny)
    }
  }, [accessToken, conversation, session, label, retry])

  const before = pages[0]?.page?.before
  const hasOlder = Boolean(before && pages[0]?.page?.has_older)
  const entries = useMemo(() => {
    const messages = new Map(pages.flatMap(page => page.messages.map(message => [message.id, message] as const)))
    const rows = mapConversationMessagesToEntries(
      [...messages.values()].sort((a, b) => a.timeline_seq - b.timeline_seq),
      pages.flatMap(page => page.context_records ?? []),
    ).filter(entry => entry.role !== "approval" || ["approved", "rejected", "dismissed"].includes(entry.status))
    for (const page of pages) {
      if (page.context_record_cursor) rows.push(contextRecordPageEntry(page.context_record_cursor))
    }
    return rows.sort((a,b) => (a.timelineSeq ?? 0) - (b.timelineSeq ?? 0))
  }, [pages])

  async function olderContext(entry: SystemEntry) {
    const cursor = entry.contextRecordPage?.cursor
    if (!cursor || restricted) return
    const owns = captureAuthSession(accessToken, session)
    try {
      const page = await getContextRecords(accessToken, conversation, cursor)
      if (!owns()) return
      setPages(current => current.map(part => part.context_record_cursor !== cursor ? part : {
        ...part, context_record_cursor: page.next ?? undefined,
        context_records: [...page.records.filter(record => record.conversation_id === conversation), ...part.context_records ?? []],
      }))
    } catch (cause) {
      if (!owns()) return
      if (cause instanceof ApiRequestError && [401, 403, 404].includes(cause.status ?? 0)) {
        window.dispatchEvent(new CustomEvent("ineffable:conversation-denied", { detail: { session, conversation } }))
      } else setError(normalizeAppError(cause, { fallbackMessage: label }).message)
    }
  }

  async function older() {
    if (!hasOlder || !before || inFlight.current || restricted) return
    const controller = new AbortController()
    inFlight.current = controller
    const owns = captureAuthSession(accessToken, session)
    setLoading(true)
    setError(undefined)
    try {
      const page = await getConversationMessages(accessToken, conversation, { limit: 30, before, expectedSessionId: session, signal: controller.signal })
      if (!controller.signal.aborted && owns()) setPages(current => current[0]?.page?.before === before ? [page, ...current] : current)
    } catch (cause) {
      if (!controller.signal.aborted && owns()) {
        if (cause instanceof ApiRequestError && [401, 403, 404].includes(cause.status ?? 0)) {
          setRestricted(true)
          setTitle(undefined)
          setPages([])
        }
        setError(normalizeAppError(cause, { fallbackMessage: label }).message)
      }
    } finally {
      if (inFlight.current === controller) inFlight.current = null
      if (!controller.signal.aborted && owns()) setLoading(false)
    }
  }

  if (restricted) return <p role="status" className="p-4 text-sm">{t("workbench.unavailableConversation")}</p>
  if (!pages.length) return error
    ? <div role="alert" className="flex items-center gap-3 p-4 text-sm">{error}
        <Button variant="ghost" size="sm" onClick={() => { setError(undefined); setRetry(value => value + 1) }}>{t("common.retry")}</Button>
      </div>
    : <RouteLoading />

  return <article data-conversation-document={conversation} aria-label={title || label} className="px-4 py-3">
    <ChatMessageList entries={entries} onLoadOlderContextRecords={olderContext} accessToken={accessToken} hasOlderEntries={hasOlder} isLoadingOlderEntries={loading}
      olderEntriesError={error ?? null} isLoadingInitial={false} onLoadOlderConversationMessagesPage={() => void older()}
      onStreamingContentProgress={ignoreAction} onApproveApproval={ignoreAction} onRejectApproval={ignoreAction}
      activeHumanRunId={null} onSubmitUserInput={ignoreSubmission} />
  </article>
}
