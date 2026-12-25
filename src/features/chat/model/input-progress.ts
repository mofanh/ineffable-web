import type { ModelLimit } from "@/lib/api/api-client"
import { parseModelLimit } from "./model-failure-presentation.ts"
import { imageReferences, type ImageReference } from "@/lib/image-reference"

export type AgentReport = { task_id: string; child_conversation_id?: string; name: string; content: string; delivery_epoch: number | null }

export type InputProgress = {
  agent_report?: AgentReport | null
  images?: ImageReference[]
  queued_in_timeline?: boolean
  input_request_id?: string
  automation_source?: { automation_id: string; occurrence_id: string; name?: string; summary?: string }
  goal_source?: { id: string; revision: number; round: number; round_limit: number }
  task_source?: { conversation_id: string; run_id: string }
  message_seq?: number
  message_id: string
  conversation_id: string
  phase: "received" | "queued" | "resuming" | "accepted" | "cancelled"
  kind: string
  run_id: string | null
  run_state: string | null
  can_retry_input?: boolean
  is_run_trigger?: boolean
  run_error_code?: string | null
  model_limit?: ModelLimit
  execution_epoch: number | null
  run_version: number | null
}

export function parseInputProgress(value: unknown): InputProgress | undefined {
  if (!value || typeof value !== "object") return undefined
  const item = value as Record<string, unknown>
  if (typeof item.message_id !== "string" || typeof item.conversation_id !== "string" ||
      !["received", "queued", "resuming", "accepted", "cancelled"].includes(String(item.phase))) return undefined
  const automation = item.automation_source as Record<string, unknown> | null | undefined
  const report = item.agent_report as Partial<AgentReport> | null | undefined
  const goal = item.goal_source as Partial<NonNullable<InputProgress["goal_source"]>> | null | undefined
  return {
    images: Array.isArray(item.images) ? imageReferences(item.images) : undefined,
    agent_report: report && typeof report.task_id === "string" && report.task_id.length > 0 &&
      typeof report.name === "string" && typeof report.content === "string"
      ? { task_id: report.task_id, name: report.name, content: report.content,
          ...(report.child_conversation_id === report.task_id ? { child_conversation_id: report.task_id } : {}),
          delivery_epoch: Number.isSafeInteger(report.delivery_epoch) ? report.delivery_epoch! : null }
      : item.agent_report === null ? null : undefined,
    automation_source: automation && typeof automation.automation_id === "string" && typeof automation.occurrence_id === "string"
      ? { automation_id: automation.automation_id, occurrence_id: automation.occurrence_id,
          name: typeof automation.name === "string" ? automation.name : undefined,
          summary: typeof automation.summary === "string" ? automation.summary : undefined } : undefined,
    goal_source: goal && typeof goal.id === "string" && typeof goal.revision === "number" &&
      typeof goal.round === "number" && typeof goal.round_limit === "number" ?
      { id: goal.id, revision: goal.revision, round: goal.round, round_limit: goal.round_limit } : undefined,
    task_source: item.task_source && typeof item.task_source === "object" &&
      typeof (item.task_source as Record<string, unknown>).conversation_id === "string" &&
      typeof (item.task_source as Record<string, unknown>).run_id === "string"
      ? item.task_source as { conversation_id: string; run_id: string } : undefined,
    input_request_id: typeof item.input_request_id === "string" ? item.input_request_id : undefined,
    message_seq: Number.isSafeInteger(item.message_seq) ? item.message_seq as number : undefined,
    queued_in_timeline: item.queued_in_timeline === true,
    message_id: item.message_id, conversation_id: item.conversation_id,
    phase: item.phase as InputProgress["phase"], kind: typeof item.kind === "string" ? item.kind : "ordinary",
    run_id: typeof item.run_id === "string" ? item.run_id : null,
    can_retry_input: item.can_retry_input === true,
    is_run_trigger: item.is_run_trigger === true,
    model_limit: item.run_state === "failed" && item.run_error_code === "model_rate_limited"
      ? parseModelLimit(item.model_limit) : undefined,
    run_error_code: typeof item.run_error_code === "string" ? item.run_error_code : null,
    run_state: typeof item.run_state === "string" ? item.run_state : null,
    execution_epoch: typeof item.execution_epoch === "number" ? item.execution_epoch : null,
    run_version: typeof item.run_version === "number" ? item.run_version : null,
  }
}

function selectInputProgress(current: InputProgress | undefined, incoming: InputProgress | undefined) {
  if (!incoming) return current
  if (current?.phase === "accepted" && ["queued", "cancelled"].includes(incoming.phase)) return current
  if (!current || incoming.run_id !== current.run_id) return incoming
  if ((incoming.execution_epoch ?? 0) < (current.execution_epoch ?? 0) ||
      (incoming.run_version ?? 0) < (current.run_version ?? 0)) return current
  if (current.phase === "accepted" && ["received", "resuming"].includes(incoming.phase)) {
    return { ...incoming, phase: "accepted" as const }
  }
  return incoming
}

export function mergeInputProgress(current: InputProgress | undefined, incoming: InputProgress | undefined) {
  const receipt = selectInputProgress(current, incoming)
  if (!receipt || !current || !incoming ||
      current.message_id !== incoming.message_id || current.conversation_id !== incoming.conversation_id) return receipt
  const goalSource = current.goal_source ?? incoming.goal_source
  const selected = goalSource && !receipt.goal_source ? { ...receipt, goal_source: goalSource } : receipt
  if (selected.agent_report) return selected
  // Older durable events lack the immutable mailbox source. Keep the newer
  // receipt while enriching it from the same canonical message.
  const source = current.agent_report ? current : incoming
  if (!source.agent_report) return selected.agent_report === undefined &&
    (current.agent_report === null || incoming.agent_report === null) ? { ...selected, agent_report: null } : selected
  return { ...selected, agent_report: source.run_id === selected.run_id && source.kind === selected.kind
    ? source.agent_report : { ...source.agent_report, delivery_epoch: null } }
}

export function inputProgressLabel(progress: InputProgress | undefined, delivery?: "sending" | "received") {
  if (!progress) return delivery ? `inputProgress.${delivery}` : null
  if (progress.phase === "cancelled") return "inputProgress.cancelled"
  if (progress.phase === "queued") {
    if (progress.queued_in_timeline) return "inputProgress.received"
    return ["failed", "cancelled", "awaiting_human", "suspended"].includes(progress.run_state ?? "")
      ? "inputProgress.blocked" : "inputProgress.queued"
  }
  if (progress.phase === "accepted") {
    switch (progress.run_state) {
      case "completed": return "inputProgress.finished"
      case "failed": return "inputProgress.acceptedFailed"
      case "cancelled": return "inputProgress.acceptedCancelled"
      case "awaiting_human": return "inputProgress.acceptedAwaiting"
      case "suspended": return "inputProgress.acceptedSuspended"
      default: return "inputProgress.processing"
    }
  }
  if (["completed", "failed", "cancelled"].includes(progress.run_state ?? "")) return "inputProgress.unconfirmed"
  if (progress.phase === "resuming") return "inputProgress.resuming"
  return "inputProgress.received"
}

export function isWaitingGuidedInput(entry: { inputProgress?: InputProgress; inputMode?: "guided" }) {
  return (entry.inputProgress?.kind === "guided" || entry.inputMode === "guided") &&
    entry.inputProgress?.phase !== "accepted"
}
