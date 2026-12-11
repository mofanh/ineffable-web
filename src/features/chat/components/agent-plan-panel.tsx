import { useMemo } from "react"
import type { ToolCallView } from "@/features/chat/chat-pane-state"
import type { TodoItem } from "../api/conversation-planning"
import { objectValue, parseJsonObject, stringValue } from "../model/chat-parsing"
import { TodoPanel } from "./todo-panel"

function readPlan(input: string) {
  const args = parseJsonObject(input)
  const items: TodoItem[] = []
  if (Array.isArray(args?.plan)) {
    for (const candidate of args.plan) {
      const item = objectValue(candidate)
      const content = stringValue(item?.step).trim()
      const status = item?.status
      if (content && (status === "pending" || status === "in_progress" || status === "completed")) {
        items.push({ content, status })
      }
    }
  }
  return { items, explanation: stringValue(args?.explanation).trim() }
}

export function AgentPlanPanel({ tool }: { tool: ToolCallView | null }) {
  const plan = useMemo(() => tool ? readPlan(tool.input) : null, [tool])
  if (!tool || !plan) return null

  const runId = tool.runId ?? tool.id
  return <TodoPanel key={runId} runId={runId} items={plan.items}
    explanation={plan.explanation} initiallyCollapsed={false} />
}
