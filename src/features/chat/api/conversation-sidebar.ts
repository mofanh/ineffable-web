import { requestApiJson } from "@/lib/api/base-client"
import type { Conversation, ConversationWorkingDirectory } from "@/lib/api/api-client"

export type SidebarAction =
  | { action: "read" | "unread"; run_id: string; execution_epoch: number }
  | { action: "pin"; pinned: boolean }
  | { action: "move"; working_directory_id: string | null }
  | { action: "archive" | "restore" }

export type SidebarMatch = {
  id: string
  title: string
  updated_at: string
  archived: boolean
  pinned: boolean
  working_directory_id?: string | null
  snippet: string | null
}

export function searchConversationHistory(token: string, query: string, archived: boolean, cursor: string | null, signal: AbortSignal, includeArchived = false) {
  return requestApiJson<{ matches: SidebarMatch[]; next_cursor: string | null }>("/gateway/v1/conversations/search", {
    method: "POST", accessToken: token, body: { query, archived, cursor, ...(includeArchived ? { include_archived: true } : {}) }, signal,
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

export function forkConversationHistory(token: string, id: string, messageSeq?: number) {
  const path = `/gateway/v1/conversations/${encodeURIComponent(id)}/fork`
  return requestApiJson<Conversation>(messageSeq === undefined ? path : `${path}/${messageSeq}`, {
    method: "POST", accessToken: token,
  })
}

const directoriesPath = "/gateway/v1/conversations/working-directories"

export function archiveDirectoryConversations(token: string, session: string | null, directory: string | null) {
  return requestApiJson<{ archived: number }>(directoriesPath + "/archive-conversations", {
    method: "POST", accessToken: token, expectedSessionId: session ?? undefined,
    body: directory ? { scope: "directory", working_directory_id: directory } : { scope: "default" },
  })
}

export function addConversationDirectory(token: string, directory: Pick<ConversationWorkingDirectory, "environment_id" | "path" | "title">) {
  return requestApiJson<ConversationWorkingDirectory>(directoriesPath, {
    method: "POST", accessToken: token, body: directory,
  })
}

export function renameConversationDirectory(token: string, id: string, title: string) {
  return requestApiJson<ConversationWorkingDirectory>(directoriesPath + "/" + encodeURIComponent(id), {
    method: "PATCH", accessToken: token, body: { title },
  })
}

export function removeConversationDirectory(token: string, id: string) {
  return requestApiJson<void>(directoriesPath + "/" + encodeURIComponent(id), {
    method: "DELETE", accessToken: token,
  })
}
