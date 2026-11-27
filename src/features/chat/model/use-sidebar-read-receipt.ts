import { useEffect } from "react"
import type { Conversation } from "@/lib/api/api-client"
import type { SidebarAction } from "../api/conversation-sidebar"
import type { ChatEntry } from "../gateway-chat-types"
import { getConversationRuntimeStatus } from "./conversation-runtime-status"

export function transcriptRunKey(conversation: Conversation | null) {
  const run = conversation?.current_run
  return conversation && run?.execution_epoch != null ? [conversation.id, run.id, run.execution_epoch].join("/") : null
}

export function useSidebarReadReceipt(
  conversation: Conversation | null, entries: ChatEntry[], hydratedRun: string | null, visible: boolean,
  update: (id: string, action: SidebarAction) => Promise<void>,
  refreshPage: (id: string) => Promise<boolean>,
) {
  const run = conversation?.current_run
  const status = conversation && getConversationRuntimeStatus(conversation)
  const id = conversation?.id
  const runId = run?.id
  const epoch = run?.execution_epoch
  const terminalUnread = status === "failed" || status === "completed_unread"
  const runKey = transcriptRunKey(conversation)
  const matchingPage = hydratedRun !== null && hydratedRun === runKey
  const showingRun = visible && terminalUnread && !!runId && entries.some(entry => {
    // Older transcripts may lack per-input progress. Their paired detail and message page identify the viewed run.
    if (matchingPage && (entry.role === "user" || entry.role === "assistant")) return true
    if (entry.role !== "user" || !entry.inputProgress) return false
    const progress = entry.inputProgress
    return progress.run_id === runId && progress.execution_epoch === epoch &&
      ["failed", "completed", "cancelled"].includes(progress.run_state ?? "")
  })
  const missingPage = visible && terminalUnread && !matchingPage && !showingRun ? runKey : null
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
