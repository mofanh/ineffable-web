import { requestApiJson } from "@/lib/api/base-client"
import type { ContextRecord, ContextRecordCursor } from "../model/context-records"
import { ConversationPageLoader } from "../model/conversation-page-loader"

const path = "/gateway/v1/conversations/"
type CompactionSummary = { summary: string; truncated?: boolean }
const summaryReads = new ConversationPageLoader<CompactionSummary>()
const contextPages = new ConversationPageLoader<{ records: ContextRecord[]; next: ContextRecordCursor | null }>()

export function getContextRecords(accessToken: string, conversation: string, cursor: ContextRecordCursor) {
  const query = new URLSearchParams({ conversation_id: conversation })
  for (const [key, value] of Object.entries(cursor)) {
    if (value != null) query.set(key, String(value))
  }
  const url = path + "context-records?" + query
  return contextPages.load(JSON.stringify([accessToken, url]),
    () => requestApiJson<{ records: ContextRecord[]; next: ContextRecordCursor | null }>(url, { accessToken }))
}

export type RunNode = {
  seq: number
  execution_epoch: number | null
  id?: string
  turn?: number
  stage?: string
  outcome?: string
  category?: string
  duration_ms?: number
}

export function getRunNodes(accessToken: string, conversation: string, run: string, after = 0) {
  return requestApiJson<{ nodes: RunNode[]; next_seq: number | null }>(
    path + "run-nodes?" + new URLSearchParams({ conversation_id: conversation, run_id: run, after_seq: String(after) }),
    { accessToken },
  )
}

export function getCompactionSummary(accessToken: string, conversation: string, record: string) {
  const url = path + "compaction-summary?" + new URLSearchParams({ conversation_id: conversation, record_id: record })
  return summaryReads.load(
    JSON.stringify([accessToken, url]), () => requestApiJson<CompactionSummary>(url, { accessToken }),
  )
}

export function compactConversation(accessToken: string, conversationId: string, requestId: string, sessionId: string, modelProfileId: string) {
  return requestApiJson<ContextRecord>(path + "compact", {
    accessToken, expectedSessionId: sessionId, method: "POST",
    body: { conversation_id: conversationId, request_id: requestId, model_profile_id: modelProfileId || undefined },
  })
}
