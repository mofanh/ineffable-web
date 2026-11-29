import { requestApiJson } from "@/lib/api/base-client"
import type { ContextRecord } from "../model/context-records"
import { ConversationPageLoader } from "../model/conversation-page-loader"

const path = "/gateway/v1/conversations/"
const summaryReads = new ConversationPageLoader<{ summary: string }>()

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
    JSON.stringify([accessToken, url]), () => requestApiJson<{ summary: string }>(url, { accessToken }),
  )
}

export function compactConversation(accessToken: string, conversationId: string, requestId: string, sessionId: string) {
  return requestApiJson<ContextRecord>(path + "compact", {
    accessToken, expectedSessionId: sessionId, method: "POST",
    body: { conversation_id: conversationId, request_id: requestId },
  })
}
