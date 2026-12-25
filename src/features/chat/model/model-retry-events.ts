import type { ConversationModelAttempt, ConversationRunSummary } from "@/lib/api/api-client"
import type { GatewayChatStreamEvent } from "@/lib/api/chat/gateway-events"
import { getConversationEventIdentity } from "./conversation-event-routing"
import { modelFailureTranslationKey } from "./model-failure-presentation"

type Attempt = ConversationModelAttempt
type Fact = { attempt: Attempt; scheduled: number; started: number; settled: number }
export type RetryFacts = ReadonlyMap<string, Fact>

function number(value: unknown) {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null
}

function attemptKey(a: Attempt) {
  return JSON.stringify([a.run_id, a.epoch, a.turn, a.request_id, a.attempt])
}

// History pages arrive newest first. Preserve each phase independently so a
// late schedule can supply its cause but cannot restart a completed countdown.
export function reduceRetryEvents(
  current: RetryFacts, conversation: string, events: readonly GatewayChatStreamEvent[],
): RetryFacts {
  let updated: Map<string, Fact> | undefined
  const pending = [...events]
  for (const event of pending) {
    const identity = getConversationEventIdentity(event)
    const meta = event.metadata
    const seq = number(event.seq)
    const epoch = number(meta?.execution_epoch)
    if (!identity || identity.conversationId !== conversation || !seq || epoch == null ||
        event.scope !== "run" || event.stream !== "agentic" || meta?.source_run_id !== identity.runId) continue
    const data = meta.agent_event_data as Record<string, unknown> | undefined
    const request = data?.model_request_id
    const index = number(data?.model_attempt)
    const turn = number(data?.turn)
    if (!data || !index || turn == null || typeof request !== "string" ||
        !request.startsWith(identity.runId + ":") || !request.endsWith(":model:" + turn)) continue
    const phase = event.event === "model.retry.scheduled" ? "scheduled"
      : event.event === "model.retry.started" ? "started"
      : event.event === "model.attempt.settled" ? "settled" : null
    if (!phase || (phase === "settled" && data.status === "succeeded" && index === 1)) continue
    const attempt: Attempt = {
      run_id: identity.runId, epoch, run_epoch: epoch, turn, request_id: request, attempt: index,
      latency_ms: null, status: "failed", error_code: null, metrics: null, output_tokens: null,
    }
    // The ledger can cover the follow-up even if process delivery stopped
    // before its settlement. Reconcile through the same identity and reducer.
    const result = meta.retry_result as Record<string, unknown> | undefined
    if (phase === "scheduled" && result && ["completed", "failed", "cancelled"].includes(String(result.status))) {
      pending.push({ ...event, event: "model.attempt.settled", metadata: { ...meta, retry_result: undefined,
        agent_event_data: { ...result, model_request_id: request, turn, model_attempt: index + 1,
          status: result.status === "completed" ? "succeeded" : result.status } } })
    }
    const key = attemptKey(attempt)
    const old = (updated ?? current).get(key)
    const fact: Fact = { scheduled: old?.scheduled ?? 0, started: old?.started ?? 0, settled: old?.settled ?? 0,
      attempt: { ...attempt, ...old?.attempt } }
    const a = fact.attempt
    a.run_epoch = Math.max(a.run_epoch ?? epoch, number(meta.run_epoch) ?? epoch)
    if (typeof meta.trigger_message_id === "string") a.trigger_message_id = meta.trigger_message_id
    if (typeof meta.run_status === "string" && (!a.run_status || a.run_status === "streaming")) a.run_status = meta.run_status
    if (seq > fact[phase]) {
      if (phase === "scheduled") {
        const scheduledAt = number(event.ts_ms), delayMs = number(data.delay_ms), limit = number(data.max_retries)
        if (!scheduledAt || delayMs == null || !limit || limit < index) continue
        a.retry = { scheduledAt, delayMs, limit, httpStatus: number(data.http_status) ?? undefined, phase: "waiting" }
      }
      if (phase === "settled") {
        if (!["succeeded", "cancelled", "failed"].includes(String(data.status))) continue
        a.status = data.status === "succeeded" ? "completed" : data.status === "cancelled" ? "cancelled" : "failed"
        const metrics = data.request_metrics as Record<string, unknown> | null
        a.elapsed_ms = number(data.elapsed_ms ?? metrics?.elapsed_ms) ?? undefined
        if (data.usage_source == null || data.usage_source === "provider") a.output_tokens = number(data.output_tokens)
      }
      if (typeof data.failure_category === "string" && modelFailureTranslationKey(data.failure_category)) a.error_code = data.failure_category
      a.latency_ms = number(data.latency_ms) ?? a.latency_ms
      fact[phase] = seq
    } else if (a.run_status === old?.attempt.run_status && a.trigger_message_id === old?.attempt.trigger_message_id && a.run_epoch === old?.attempt.run_epoch) continue
    if (a.retry) a.retry = { ...a.retry, phase: fact.started ? "started" : "waiting" }
    updated ??= new Map(current)
    updated.set(key, fact)
  }
  return updated ?? current
}

export function mergeRetryAttempts(
  recent: readonly Attempt[] | undefined, facts: RetryFacts, run?: ConversationRunSummary | null,
) {
  if (!facts.size) return recent
  const merged = new Map((recent ?? []).map(a => [attemptKey(a), a]))
  for (const fact of facts.values()) {
    const a = fact.attempt
    if (!fact.scheduled && !fact.settled) continue
    const live = run?.id === a.run_id ? run : undefined
    if (live?.execution_epoch != null && live.execution_epoch !== a.epoch &&
        (a.run_epoch !== live.execution_epoch || a.epoch > live.execution_epoch)) continue
    const key = attemptKey(a)
    const saved = merged.get(key)
    const runStatus = live?.status ?? (a.run_status === "streaming" ? saved?.run_status ?? a.run_status : a.run_status ?? saved?.run_status)
    // The adapter settles N as soon as N+1 connects. Only a subsequent
    // attempt or the actual run transition can retire its retry indicator.
    const next = attemptKey({ ...a, attempt: a.attempt + 1 })
    const pending = live?.status === "streaming" && live.execution_epoch === a.epoch &&
      !facts.has(next) && !merged.has(next)
    merged.set(key, {
      ...a, ...saved, trigger_message_id: saved?.trigger_message_id ?? a.trigger_message_id,
      run_status: runStatus, run_epoch: Math.max(a.run_epoch ?? a.epoch, saved?.run_epoch ?? 0), error_code: saved?.error_code ?? a.error_code,
      retry: a.retry && !pending ? { ...a.retry, phase: "ended" } : a.retry,
    })
  }
  return [...merged.values()]
}
