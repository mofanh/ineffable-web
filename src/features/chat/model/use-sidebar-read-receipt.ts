import { useEffect } from "react"
import type { Conversation, ConversationMessagesResponse, ConversationRunSummary } from "@/lib/api/api-client"
import type { SidebarAction } from "../api/conversation-sidebar"
import { parseInputProgress } from "./input-progress"
import { getConversationRuntimeStatus } from "./conversation-runtime-status"

export function terminalRunKey(id: string, run: ConversationRunSummary | null | undefined) {
  return run?.execution_epoch != null && ["completed", "failed", "cancelled"].includes(run.status)
    ? [id, run.id, run.execution_epoch].join("/") : null
}

// next_seq is the event watermark of the message page, captured by Gateway with the canonical message bound.
// For older runs without a lifecycle event, the read must have started after the terminal snapshot was accepted.
export function terminalPageKey(detail: Conversation | null, page: ConversationMessagesResponse, terminalAtRequest: string | null) {
  if (!detail?.current_run) return null
  const run = detail.current_run
  const key = terminalRunKey(detail.id, run)
  if (!key) return null
  if (run.lifecycle_seq != null && run.lifecycle_seq > 0) {
    if ((page.next_seq ?? 0) < run.lifecycle_seq) return null
  } else if (terminalAtRequest !== key) return null
  const hasRunContent = page.messages.some(message => {
    if (message.conversation_id !== detail.id || (message.role !== "user" && message.role !== "assistant")) return false
    const progress = parseInputProgress(message.metadata_json?.input_progress)
    if (progress?.run_id) return progress.run_id === run.id && progress.execution_epoch === run.execution_epoch
    return message.run_id === run.id
  })
  return hasRunContent ? key : null
}

export function useSidebarReadReceipt(
  conversation: Conversation | null, hydratedRun: string | null, visible: boolean,
  update: (id: string, action: SidebarAction) => Promise<void>,
  refreshPage: (id: string) => Promise<boolean>,
) {
  const run = conversation?.current_run
  const status = conversation && getConversationRuntimeStatus(conversation)
  const id = conversation?.id
  const runId = run?.id
  const epoch = run?.execution_epoch
  const unread = visible && id && (status === "failed" || status === "completed_unread") ? terminalRunKey(id, run) : null
  const showingRun = !!unread && hydratedRun === unread
  const missingPage = showingRun ? null : unread
  useEffect(() => {
    if (id && missingPage) void refreshPage(id).catch(() => { /* The history loader owns its error. */ })
  }, [id, missingPage, refreshPage])
  useEffect(() => {
    if (!showingRun || !id || !runId || epoch == null) return
    let pending = false
    let acknowledged = false
    const mark = () => {
      if (pending || acknowledged) return
      pending = true
      void update(id, { action: "read", run_id: runId, execution_epoch: epoch })
        .then(() => { acknowledged = true })
        .catch(() => { /* Keep the reminder available for a focus retry or the row menu. */ })
        .finally(() => { pending = false })
    }
    mark()
    window.addEventListener("focus", mark)
    return () => window.removeEventListener("focus", mark)
  }, [showingRun, id, runId, epoch, update])
}
