import * as React from "react"
import { readPlanning, type ConversationPlanning } from "../api/conversation-planning"

export function useConversationPlanning({ sessionId, accessToken, conversation, runId, visible }: {
  sessionId: string | null; accessToken: string | null; conversation: string | null; runId: string | null; visible: boolean
}) {
  const scope = JSON.stringify([sessionId, conversation])
  const [revision, refresh] = React.useReducer((value: number) => value + 1, 0)
  const [loaded, setLoaded] = React.useState<{ scope: string; value: ConversationPlanning } | null>(null)
  React.useEffect(() => {
    if (!conversation || !sessionId || !accessToken || !visible) return
    const controller = new AbortController()
    void readPlanning(accessToken, sessionId, conversation, controller.signal).then(value => {
      if (controller.signal.aborted) return
      setLoaded(previous => {
        if (previous?.scope !== scope) return { scope, value }
        const mode = previous.value.mode.revision > value.mode.revision ? previous.value.mode : value.mode
        const priorTodo = previous.value.todo
        const todo = priorTodo && value.todo?.run_id === priorTodo.run_id && priorTodo.seq > value.todo.seq ? priorTodo : value.todo
        return { scope, value: { mode, todo } }
      })
    }).catch(() => {})
    return () => controller.abort()
  }, [sessionId, accessToken, conversation, runId, visible, revision, scope])
  const value = loaded?.scope === scope ? loaded.value : null
  const todo = value?.todo?.run_id === runId ? value.todo : null
  return { mode: value?.mode ?? null, todo, refresh }
}
