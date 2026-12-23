import type { ConversationModelAttempt } from "@/lib/api/api-client"
import { chatEntryIdentity, type AssistantEntry, type ChatEntry } from "../gateway-chat-types"
import { compareTranscriptSteps, type TranscriptSegment } from "./assistant-segments"
import { contextProcessOwner, type ContextRecord } from "./context-records"

export type ModelAttemptGroup = readonly ConversationModelAttempt[]
export type ModelAttemptsByStep = ReadonlyMap<string, ModelAttemptGroup>
export type ModelAttemptsByAnchor = ReadonlyMap<string, readonly ModelAttemptGroup[]>

export function modelStepKey(run: string, epoch: number, turn: number) {
  return JSON.stringify([run, epoch, turn])
}

export function contextModelStepKey(record: ContextRecord) {
  const { run_id: run, execution_epoch: epoch, data: { turn } } = record
  return run && epoch != null && turn != null ? modelStepKey(run, epoch, turn) : null
}

export function indexModelAttempts(attempts?: readonly ConversationModelAttempt[]): ModelAttemptsByStep {
  const steps = new Map<string, ConversationModelAttempt[]>()
  for (const attempt of attempts ?? []) {
    if (attempt.turn == null) continue
    const key = modelStepKey(attempt.run_id, attempt.epoch, attempt.turn)
    const step = steps.get(key)
    if (step) step.push(attempt)
    else steps.set(key, [attempt])
  }
  for (const step of steps.values()) step.sort((a, b) => a.attempt - b.attempt)
  return steps
}

export function assistantStepKey(entry: AssistantEntry) {
  const identity = entry.segmentIdentity
  return entry.runId && identity ? modelStepKey(entry.runId, identity.execution_epoch, identity.turn) : null
}

/** A step can be pending, paged out or have no output after a failure.
 * Keep its context before the next visible step, independent of run status. */
export function contextPositionsForSection(
  records: readonly ContextRecord[],
  section: AssistantEntry,
  steps: ReadonlyMap<string, number>,
  firstPosition: number,
  nextPosition: number,
) {
  const positions = new Map<number, ContextRecord[]>()
  let visible: { step: TranscriptSegment; position: number }[] | undefined
  function missingPosition(record: ContextRecord) {
    const { execution_epoch, data: { turn } } = record
    if (turn == null || execution_epoch == null || !steps.size) return firstPosition
    visible ??= Object.values(section.segments ?? { current: section }).flatMap(segment => {
      const key = assistantStepKey(segment)
      const position = key ? steps.get(key) : undefined
      return position != null && segment.segmentIdentity ? [{ step: segment.segmentIdentity, position }] : []
    }).sort((a, b) => compareTranscriptSteps(a.step, b.step))
    const target = { turn, execution_epoch }
    let low = 0, high = visible.length
    while (low < high) {
      const mid = (low + high) >>> 1
      if (compareTranscriptSteps(visible[mid].step, target) < 0) low = mid + 1
      else high = mid
    }
    return visible[low]?.position ?? nextPosition
  }
  for (const record of records) {
    if (contextProcessOwner(record) !== section.timelineUnitId) continue
    const step = contextModelStepKey(record)
    const position = (step ? steps.get(step) : undefined) ?? missingPosition(record)
    const attached = positions.get(position)
    if (attached) attached.push(record)
    else positions.set(position, [record])
  }
  return positions
}

function stepsForAssistant(entry: AssistantEntry) {
  const keys = new Set<string>()
  for (const section of entry.reportTurn ?? [entry]) {
    if (section.role !== "assistant") continue
    for (const segment of section.segments ? Object.values(section.segments) : [section]) {
      const key = assistantStepKey(segment)
      if (key) keys.add(key)
    }
  }
  return keys
}

export function modelRetryGroups(entry: AssistantEntry, steps: ModelAttemptsByStep) {
  return [...stepsForAssistant(entry)].flatMap(key => {
    const attempts = steps.get(key)
    return attempts?.some(attempt => attempt.attempt > 1 || attempt.retry) ? [attempts] : []
  })
}

/** A failed request can be settled without adding an assistant message.
 * Attach its display step to the last visible run row or the original input. */
export function unrepresentedModelAttempts(entries: readonly ChatEntry[], steps: ModelAttemptsByStep): ModelAttemptsByAnchor {
  const represented = new Set<string>()
  const runRows = new Map<string, string>()
  const inputs = new Set<string>()
  const triggers = new Map<string, string>()
  const byAnchor = new Map<string, ModelAttemptGroup[]>()
  if (!steps.size) return byAnchor
  for (const entry of entries) {
    const row = chatEntryIdentity(entry)
    if (entry.role === "assistant") {
      for (const key of stepsForAssistant(entry)) represented.add(key)
      for (const section of entry.reportTurn ?? [entry]) {
        if (section.role === "assistant" && section.runId) runRows.set(section.runId, row)
      }
    } else if (entry.role === "user") {
      if (Number.isSafeInteger(entry.timelineSeq)) inputs.add(row)
      const progress = entry.inputProgress
      if (progress?.is_run_trigger && progress.run_id) triggers.set(progress.run_id, row)
    }
  }
  for (const [step, attempts] of steps) {
    const last = attempts[attempts.length - 1]
    if (!last || represented.has(step) || last.run_epoch !== last.epoch) continue
    const retry = last.retry && last.retry.phase !== "ended"
    // Deferred success rows are projected when their actual segments load.
    // A run can span multiple user inputs, so never guess the owner of a
    // hidden successful step from the last row of that run.
    const failed = (last.run_status === "failed" || last.run_status === "cancelled") && last.status !== "completed"
    const awaitingReply = last.run_status === "streaming" && last.status === "completed" && last.attempt > 1 && !runRows.has(last.run_id)
    if (!retry && !failed && !awaitingReply) continue
    const trigger = last.trigger_message_id && `message:${last.trigger_message_id}`
    const anchor = runRows.get(last.run_id) ?? triggers.get(last.run_id) ?? (trigger && inputs.has(trigger) ? trigger : null)
    if (!anchor) continue
    const groups = byAnchor.get(anchor)
    if (groups) groups.push(attempts)
    else byAnchor.set(anchor, [attempts])
  }
  for (const groups of byAnchor.values()) groups.sort((a, b) => (a[0].turn ?? 0) - (b[0].turn ?? 0))
  return byAnchor
}

export function modelAttemptsDuration(attempts: ModelAttemptGroup) {
  const last = attempts[attempts.length - 1]
  return last?.metrics?.elapsed_ms ?? last?.elapsed_ms ??
    (last && attempts.length === last.attempt && attempts.every(attempt => attempt.latency_ms != null)
      ? attempts.reduce((sum, attempt) => sum + (attempt.latency_ms ?? 0), 0)
      : null)
}
