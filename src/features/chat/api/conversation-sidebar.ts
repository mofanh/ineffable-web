import { requestApiJson } from "@/lib/api/base-client"

export type SidebarAction =
  | { action: "read"; run_id: string; execution_epoch: number }
  | { action: "pin"; pinned: boolean }
  | { action: "archive" | "restore" }

export type SidebarMatch = {
  id: string
  title: string
  updated_at: string
  archived: boolean
  pinned: boolean
  snippet: string | null
}

export function searchConversationHistory(token: string, query: string, archived: boolean, cursor: string | null, signal: AbortSignal) {
  return requestApiJson<{ matches: SidebarMatch[]; next_cursor: string | null }>("/gateway/v1/conversations/search", {
    method: "POST", accessToken: token, body: { query, archived, cursor }, signal,
  })
}

export function saveSidebarAction(token: string, id: string, action: SidebarAction) {
  if (action.action === "archive") {
    return requestApiJson("/gateway/v1/conversations/archive", {
      method: "POST", accessToken: token, body: { conversation_id: id },
    })
  }
  return requestApiJson("/gateway/v1/conversations/" + encodeURIComponent(id) + "/sidebar", {
    method: "PUT", accessToken: token, body: action,
  })
}
