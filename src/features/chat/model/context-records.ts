import type { SystemEntry } from "../gateway-chat-types"
import type { GatewayChatStreamEvent } from "@/lib/api/chat/gateway-events"
import { isWorkspaceResourceId } from "@/lib/workspace-file-reference"

export type ContextSource = {
  kind: string
  workspace_file?: { workspace_id: string; object_id: string; version_id: string } | null
}

export type ContextRecord = {
  id: string
  conversation_id: string
  seq: number
  run_id: string | null
  execution_epoch?: number | null
  anchor_message_seq: number
  kind: "injection" | "compaction"
  data: {
    turn?: number
    sources?: ContextSource[]
    source_count?: number
    tokens_before?: number
    tokens_after?: number
    excerpted_messages?: number
    omitted_messages?: number
    retained_messages?: number
    summary_truncated?: boolean
    manual?: boolean
    changed?: boolean
  }
  summary_available: boolean
}

export type ContextRecordCursor = {
  from_anchor: number
  until_anchor?: number | null
  through_seq: number
  before_anchor: number
  before_seq: number
}

export function contextRecordPageEntry(cursor: ContextRecordCursor): SystemEntry {
  const id = `context-page:${cursor.from_anchor}:${cursor.until_anchor ?? ""}`
  return { role: "system", id, timelineUnitId: id, timelineSeq: cursor.from_anchor,
    content: "", contextRecordPage: { cursor } }
}

export function isEarlierContextCursor(left: ContextRecordCursor, right: ContextRecordCursor) {
  return left.before_anchor < right.before_anchor ||
    (left.before_anchor === right.before_anchor && left.before_seq < right.before_seq)
}

export function contextRecordEntry(record: ContextRecord): SystemEntry | null {
  if (!isWorkspaceResourceId(record.id) || !isWorkspaceResourceId(record.conversation_id) || !Number.isSafeInteger(record.seq) ||
      !Number.isSafeInteger(record.anchor_message_seq) || record.anchor_message_seq < 0) return null
  const id = "context-record:" + record.id
  return { role: "system", id, timelineUnitId: id, timelineSeq: record.anchor_message_seq,
    content: "", contextRecord: record }
}

export function readContextRecordEvent(event: GatewayChatStreamEvent): ContextRecord | null {
  const kind = event.event === "agent.context.prepared" ? "injection"
    : ["agent.compaction.applied", "conversation.context_compacted"].includes(event.event) ? "compaction" : null
  const metadata = event.metadata
  if (!metadata || !kind) return null
  const { event_id: id, anchor_message_seq: anchor, agent_event_data: data, conversation_id: conversation } = metadata
  if (typeof id !== "string" || typeof anchor !== "number" || typeof conversation !== "string" ||
      typeof event.seq !== "number" || !data || typeof data !== "object") return null
  return { kind, id, conversation_id: conversation, seq: event.seq, anchor_message_seq: anchor,
    run_id: typeof metadata.conversation_run_id === "string" ? metadata.conversation_run_id : null,
    execution_epoch: typeof metadata.execution_epoch === "number" ? metadata.execution_epoch : null,
    data: data as ContextRecord["data"], summary_available: metadata.summary_available === true }
}
