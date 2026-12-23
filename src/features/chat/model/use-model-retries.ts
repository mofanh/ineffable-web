import * as React from "react"
import type { ConversationModelAttempt, ConversationRunSummary } from "@/lib/api/api-client"
import type { GatewayChatStreamEvent } from "@/lib/api/chat/gateway-events"
import { indexModelAttempts } from "./conversation-model-measurements"
import { mergeRetryAttempts, reduceRetryEvents, type RetryFacts } from "./model-retry-events"

const empty: RetryFacts = new Map()

export function useModelRetries(
  session: string | null | undefined, conversation: string | null,
  recent: readonly ConversationModelAttempt[] | undefined, run: ConversationRunSummary | null,
) {
  const scope = JSON.stringify([session, conversation])
  const [state, setState] = React.useState({ scope, facts: empty })
  if (state.scope !== scope) setState({ scope, facts: empty })
  const acceptRetryEvents = React.useCallback((id: string, events?: readonly GatewayChatStreamEvent[]) => {
    if (!events?.length || conversation !== id) return
    setState(current => {
      if (current.scope !== scope) return current
      const facts = reduceRetryEvents(current.facts, id, events)
      return facts === current.facts ? current : { scope, facts }
    })
  }, [conversation, scope])
  const modelAttempts = React.useMemo(
    () => indexModelAttempts(mergeRetryAttempts(recent, state.scope === scope ? state.facts : empty, run)),
    [recent, state, scope, run]
  )
  return { modelAttempts, acceptRetryEvents }
}
