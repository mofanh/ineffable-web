import * as React from "react"
import type { ConversationModelAttempt, ConversationRunSummary } from "@/lib/api/api-client"
import type { GatewayChatStreamEvent } from "@/lib/api/chat/gateway-events"
import { getConversationMessages } from "../api/chat-api"
import { indexModelAttempts } from "./conversation-model-measurements"
import { mergeRetryAttempts, reduceRetryEvents, type RetryFacts } from "./model-retry-events"

function initial(scope: string) {
  return {
    scope, facts: new Map() as RetryFacts, seen: new Set<string>(), queue: [] as string[],
    paused: false, failed: false,
  }
}

export function useModelRetries(
  session: string | null | undefined, conversation: string | null, token: string | null,
  recent: readonly ConversationModelAttempt[] | undefined, run: ConversationRunSummary | null,
) {
  const scope = JSON.stringify([session, conversation])
  const [state, setState] = React.useState(() => initial(scope))
  if (state.scope !== scope) setState(initial(scope))

  const acceptRetryEvents = React.useCallback((id: string, events?: readonly GatewayChatStreamEvent[], cursor?: string | null) => {
    if (!events?.length && !cursor) return
    setState(current => {
      // A draft acknowledgement may already have selected its new id.
      if (current.scope !== JSON.stringify([session, id])) return current
      const facts = reduceRetryEvents(current.facts, id, events ?? [])
      if (!cursor || current.seen.has(cursor)) return facts === current.facts ? current : { ...current, facts }
      return { ...current, facts, seen: new Set(current.seen).add(cursor), queue: [...current.queue, cursor] }
    })
  }, [session])

  // Load one extra page outside the transcript flight. Failure does not
  // discard the transcript or consume its cursor. Longer tails are opt-in.
  const cursor = !state.paused && state.scope === scope ? state.queue[0] : undefined
  React.useEffect(() => {
    if (!cursor || !conversation || !token) return
    const controller = new AbortController()
    void getConversationMessages(token, conversation, {
      before: cursor, signal: controller.signal, expectedSessionId: session ?? undefined,
    }).then(page => {
      if (controller.signal.aborted) return
      setState(current => {
        if (current.scope !== scope || current.queue[0] !== cursor) return current
        const facts = reduceRetryEvents(current.facts, conversation, page.model_retry_events ?? [])
        const next = page.model_retry_cursor
        const queue = current.queue.slice(1)
        const seen = new Set(current.seen)
        if (next && !seen.has(next)) {
          seen.add(next)
          queue.push(next)
        }
        return { ...current, facts, seen, queue, paused: queue.length > 0, failed: false }
      })
    }).catch(() => {
      if (!controller.signal.aborted) setState(current => current.scope === scope && current.queue[0] === cursor
        ? { ...current, paused: true, failed: true } : current)
    })
    return () => controller.abort()
  }, [conversation, cursor, scope, session, token])

  const modelAttempts = React.useMemo(
    () => indexModelAttempts(mergeRetryAttempts(recent, state.facts, run)),
    [recent, state.facts, run]
  )
  const retryPage = state.paused && state.queue.length ? {
    failed: state.failed,
    load: () => setState(current => current.scope === scope ? { ...current, paused: false } : current),
  } : null
  return { modelAttempts, acceptRetryEvents, retryPage }
}
