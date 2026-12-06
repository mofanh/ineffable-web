import type { Conversation } from "@/lib/api/api-client"

export type ConversationRuntimeStatus =
  | "running"
  | "awaiting_human"
  | "suspended"
  | "completed_unread"
  | "failed"

export type ConversationRunLifecycle =
  | "active"
  | "awaiting_human"
  | "suspended"
  | "completed"
  | "failed"
  | "idle"

export function getLiveRunResumeCursor(
  backendLiveRunId: string | null,
  coveredAfterSeq: number | null | undefined
) {
  if (!backendLiveRunId) {
    return null
  }

  return {
    runId: backendLiveRunId,
    // A saved transport cursor does not prove that its UI projection survived.
    afterSeq: coveredAfterSeq ?? 0,
  }
}

const AWAITING_HUMAN_STATUSES = new Set(["awaiting_human"])
const SUSPENDED_STATUSES = new Set(["suspended"])
const FAILED_STATUSES = new Set(["error", "failed"])
const COMPLETED_STATUSES = new Set(["cancelled", "completed", "succeeded"])

export function getConversationRunLifecycle(
  conversation: Conversation
): ConversationRunLifecycle {
  const run = conversation.current_run
  if (!run) {
    return "idle"
  }

  const status = run.status.trim().toLowerCase()
  if (["streaming", "queued", "running"].includes(status)) {
    return "active"
  }
  if (AWAITING_HUMAN_STATUSES.has(status)) {
    return "awaiting_human"
  }
  if (SUSPENDED_STATUSES.has(status)) {
    return "suspended"
  }
  if (FAILED_STATUSES.has(status)) {
    return "failed"
  }
  if (COMPLETED_STATUSES.has(status)) {
    return "completed"
  }
  return "idle"
}

export function getConversationRuntimeStatus(
  conversation: Conversation,
): ConversationRuntimeStatus | null {
  const lifecycle = getConversationRunLifecycle(conversation)
  if (lifecycle === "active") {
    return "running"
  }
  if (lifecycle === "awaiting_human") {
    return "awaiting_human"
  }
  if (lifecycle === "suspended") {
    return conversation.current_run?.resume_mode === "automatic" ? "running" : "suspended"
  }
  const run = conversation.current_run
  if (run && conversation.status !== "archived" && (lifecycle === "completed" || lifecycle === "failed")) {
    if (conversation.read_run_id !== run.id || conversation.read_execution_epoch !== run.execution_epoch) {
      return lifecycle === "failed" ? "failed" : "completed_unread"
    }
  }
  return null
}
