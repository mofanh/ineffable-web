import type { ConversationModelAttempt, ConversationRunSummary, ModelLimit } from "@/lib/api/api-client"
import { chatEntryIdentity, type ChatEntry, type UserEntry } from "../gateway-chat-types"
import { hasModelRetry, modelStepKey, unrepresentedModelAttempts, type ModelAttemptGroup, type ModelAttemptsByStep } from "./conversation-model-measurements"

function nonNegativeInteger(value: number | null) {
  return value != null && Number.isSafeInteger(value) && value >= 0 ? value : undefined
}

// Keep request identifiers, upstream messages and arbitrary metadata out of the notice.
function attemptDetails(attempt: ConversationModelAttempt) {
  return {
    attempt: attempt.attempt > 0 ? nonNegativeInteger(attempt.attempt) : undefined,
    latency_ms: nonNegativeInteger(attempt.latency_ms),
    output_tokens: nonNegativeInteger(attempt.output_tokens),
  }
}

export type FailedTurn = {
  limit?: ModelLimit
  retryStep?: string
  details?: ReturnType<typeof attemptDetails>
  code: string | null
  input?: UserEntry
}

function retryableInput(input: UserEntry) {
  const receipt = input.inputProgress
  return receipt?.phase === "accepted" && receipt.is_run_trigger === true && receipt.can_retry_input === true &&
    !receipt.task_source && !receipt.automation_source && !receipt.goal_source && !receipt.agent_report &&
    !input.humanInputResponse && ["ordinary", "pre_input"].includes(receipt.kind) &&
    (input.content.trim() || input.images?.length)
}

/** One terminal notice per run, at the last assistant row or, if the model
 * produced no output, its accepted input. Attempts only explain their own epoch. */
export function failedTurnRows(rows: readonly ChatEntry[], steps?: ModelAttemptsByStep, current?: ConversationRunSummary | null) {
  const notices = new Map<string, FailedTurn>()
  const inputs = new Map<string, UserEntry>()
  const visibleUsers = new Set<string>()
  const anchors = new Map<string, string>()
  const attempts = new Map<string, { step: string; last: ConversationModelAttempt; group: ModelAttemptGroup }>()
  const failed = new Set<string>()
  for (const row of rows) {
    if (row.role === "assistant") {
      if ((row.runStatus ?? row.status) === "failed" || (!row.runStatus && row.status === "error")) {
        if (row.runId) failed.add(row.runId)
        else notices.set(chatEntryIdentity(row), { code: null })
      }
      if (row.runId) anchors.set(row.runId, chatEntryIdentity(row))
      continue
    }
    if (row.role !== "user" || row.awaitingReportSource) continue
    visibleUsers.add(chatEntryIdentity(row))
    const receipt = row.inputProgress
    if (!receipt?.run_id || receipt.phase !== "accepted") continue
    if (receipt.run_state === "failed") failed.add(receipt.run_id)
    if (receipt.is_run_trigger || !inputs.has(receipt.run_id)) inputs.set(receipt.run_id, row)
  }
  for (const [step, group] of steps ?? []) {
    const last = group.at(-1)
    if (!last || last.run_status !== "failed" || last.epoch !== last.run_epoch ||
      last.status !== "failed") continue
    failed.add(last.run_id)
    const previous = attempts.get(last.run_id)
    if (!previous || (previous.last.turn ?? 0) < (last.turn ?? 0)) attempts.set(last.run_id, { step, last, group })
  }
  if (current?.status === "failed") failed.add(current.id)
  for (const run of failed) {
    const live = current?.id === run ? current : null
    if (live && live.status !== "failed") continue
    const input = inputs.get(run)
    const receipt = input?.inputProgress
    const epoch = live?.execution_epoch ?? receipt?.execution_epoch
    const candidate = attempts.get(run)
    const attempt = epoch == null || candidate?.last.epoch === epoch ? candidate?.last : undefined
    const trigger = attempt?.trigger_message_id && `message:${attempt.trigger_message_id}`
    const key = anchors.get(run) ?? (input && chatEntryIdentity(input)) ??
      (trigger && visibleUsers.has(trigger) ? trigger : undefined)
    if (!key) continue
    if (!live && receipt && receipt.run_state !== "failed") continue
    const matches = epoch == null || receipt?.execution_epoch === epoch
    const code = live?.failure_code ?? (matches ? receipt?.run_error_code : null) ?? attempt?.error_code
    const limit = code === "model_rate_limited" || code === "model_quota_exhausted"
      ? live?.model_limit ?? (matches && receipt?.run_error_code === code ? receipt.model_limit : undefined)
      : undefined
    notices.set(key, {
      code: code ?? null,
      ...(limit && { limit }),
      ...(attempt && attempt.error_code === code ? {
        details: attemptDetails(attempt),
        ...(candidate && hasModelRetry(candidate.group) ? { retryStep: candidate.step } : {}),
      } : {}),
      input: matches && input && retryableInput(input) && receipt?.run_state === "failed" ? input : undefined,
    })
  }
  return notices
}

// The terminal attempt belongs to the same row as its failure notice even if
// that step has partial output or its process pages have not loaded yet.
export function chatRetryLayout(rows: readonly ChatEntry[], steps: ModelAttemptsByStep | undefined, failures: ReadonlyMap<string, FailedTurn>) {
  const process = new Map<string, ModelAttemptGroup>()
  const tail = new Map<string, readonly ModelAttemptGroup[]>()
  for (const [step, group] of steps ?? []) {
    if (hasModelRetry(group) || group.at(-1)?.run_status === "cancelled") process.set(step, group)
  }
  for (const [anchor, failure] of failures) {
    const step = failure.retryStep
    if (!step) continue
    const group = process.get(step)
    if (group) {
      tail.set(anchor, [group])
      process.delete(step)
    }
  }
  for (const [anchor, groups] of unrepresentedModelAttempts(rows, process)) {
    tail.set(anchor, [...groups, ...(tail.get(anchor) ?? [])])
    // A detail page can materialize a previously hidden step (e.g. a
    // cancelled retry). Only one of these projections may render its group.
    for (const [first] of groups) {
      if (first?.turn != null) process.delete(modelStepKey(first.run_id, first.epoch, first.turn))
    }
  }
  return { process: process.size ? process : undefined, tail }
}
