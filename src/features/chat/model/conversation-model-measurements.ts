import type { ConversationModelAttempt } from "@/lib/api/api-client"
import type { AssistantEntry } from "../gateway-chat-types"

export type ModelAttemptsByStep = ReadonlyMap<string, readonly ConversationModelAttempt[]>

export function modelStepKey(run: string, epoch: number, turn: number) {
  return JSON.stringify([run, epoch, turn])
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
  return steps
}

export function assistantStepKey(entry: AssistantEntry) {
  const identity = entry.segmentIdentity
  return entry.runId && identity ? modelStepKey(entry.runId, identity.execution_epoch, identity.turn) : null
}

export function modelRetryGroups(entry: AssistantEntry, steps: ModelAttemptsByStep) {
  const keys = new Set<string>()
  for (const section of entry.reportTurn ?? [entry]) {
    if (section.role !== "assistant") continue
    for (const segment of section.segments ? Object.values(section.segments) : [section]) {
      const key = assistantStepKey(segment)
      if (key) keys.add(key)
    }
  }
  return [...keys].flatMap(key => {
    const attempts = steps.get(key)
    return attempts?.some(attempt => attempt.attempt > 1) ? [attempts] : []
  })
}
