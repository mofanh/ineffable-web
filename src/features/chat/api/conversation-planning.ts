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

export async function readPlanning(accessToken: string, sessionId: string, conversation: string, signal: AbortSignal) {
  const view = await requestApiJson<ConversationPlanning>(planningPath(conversation), {
    accessToken, expectedSessionId: sessionId, signal, cache: "no-store",
  })
  const mode = view?.mode
  const todo = view?.todo ?? null
  if (!mode || !Number.isSafeInteger(mode.revision) || typeof mode.active !== "boolean" ||
    typeof mode.entered !== "boolean" || (mode.pending !== null && typeof mode.pending !== "boolean") ||
    (todo && (typeof todo.run_id !== "string" || !Number.isSafeInteger(todo.seq) || !Array.isArray(todo.items) ||
      todo.items.some(item => typeof item?.content !== "string" || !["pending", "in_progress", "completed"].includes(item.status))))) {
    throw new Error("Invalid conversation planning response")
  }
  return { mode, todo }
}

export function selectPlanMode(accessToken: string, sessionId: string, conversation: string, active: boolean) {
  return requestApiJson<ConversationPlanMode>(planningPath(conversation), {
    method: "PUT", accessToken, expectedSessionId: sessionId, body: { active },
  })
}

export async function readPlanReview(accessToken: string, sessionId: string, conversation: string, review: string) {
  const document = await requestApiJson<PlanReview>(`${planningPath(conversation)}/reviews/${encodeURIComponent(review)}`, {
    accessToken, expectedSessionId: sessionId, cache: "no-store",
  })
  if (document?.id !== review || typeof document.markdown !== "string" || !Number.isSafeInteger(document.plan_revision)) {
    throw new Error("Invalid plan review response")
  }
  return document
}

export function dismissPlanReview(accessToken: string, sessionId: string, conversation: string, review: string) {
  return requestApiJson<{ dismissed: boolean }>(`${planningPath(conversation)}/reviews/${encodeURIComponent(review)}/dismiss`, {
    method: "POST", accessToken, expectedSessionId: sessionId,
  })
}

export function planTitle(markdown: string) {
  return markdown.split("\n", 1)[0]?.replace(/^# +/, "").trim() ?? ""
}
