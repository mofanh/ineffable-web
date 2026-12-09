import { requestApiJson } from "@/lib/api/base-client"

export type ConversationPlanMode = {
  revision: number
  active: boolean
  pending: boolean | null
  entered: boolean
}

export type TodoItem = { content: string; status: "pending" | "in_progress" | "completed" }
export type ConversationTodo = { run_id: string; seq: number; items: TodoItem[] }
export type PlanReview = { id: string; plan_revision: number; markdown: string }
export type ConversationPlanning = { mode: ConversationPlanMode; todo: ConversationTodo | null }

function planningPath(conversation: string) {
  return `/gateway/v1/conversations/${encodeURIComponent(conversation)}/planning`
}

export function readPlanning(accessToken: string, sessionId: string, conversation: string, signal: AbortSignal) {
  return requestApiJson<ConversationPlanning>(planningPath(conversation), {
    accessToken, expectedSessionId: sessionId, signal, cache: "no-store",
  })
}

export function selectPlanMode(accessToken: string, sessionId: string, conversation: string, active: boolean) {
  return requestApiJson<ConversationPlanMode>(planningPath(conversation), {
    method: "PUT", accessToken, expectedSessionId: sessionId, body: { active },
  })
}

export function readPlanReview(accessToken: string, conversation: string, review: string) {
  return requestApiJson<PlanReview>(`${planningPath(conversation)}/reviews/${encodeURIComponent(review)}`, {
    accessToken, cache: "no-store",
  })
}

export function dismissPlanReview(accessToken: string, sessionId: string, conversation: string, review: string) {
  return requestApiJson<{ dismissed: boolean }>(`${planningPath(conversation)}/reviews/${encodeURIComponent(review)}/dismiss`, {
    method: "POST", accessToken, expectedSessionId: sessionId,
  })
}

export function planTitle(markdown: string) {
  return markdown.split("\n", 1)[0]?.replace(/^# +/, "").trim() ?? ""
}
