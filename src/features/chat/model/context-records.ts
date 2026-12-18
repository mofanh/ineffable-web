import { chatEntryIdentity, type ChatEntry, type SystemEntry } from "../gateway-chat-types"
import type { GatewayChatStreamEvent } from "@/lib/api/chat/gateway-events"
import { isWorkspaceResourceId } from "@/lib/workspace-file-reference"

export type ContextSource = {
  kind: string
  source_name?: string | null
  source_version?: string | null
  workspace_file?: { workspace_id: string; object_id: string; version_id: string } | null
  observation_item_id?: string | null
  observation_item_offset?: number | null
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
    model_request_id?: string | null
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

export function contextRecordIdentity(record: ContextRecord) {
  return `context-record:${record.id}`
}

export function contextRecordNodeId(record: ContextRecord) {
  return `context-record/${record.id}`
}

export function contextRecordEntry(record: ContextRecord): SystemEntry | null {
  if (!isWorkspaceResourceId(record.id) || !isWorkspaceResourceId(record.conversation_id) || !Number.isSafeInteger(record.seq) ||
      !Number.isSafeInteger(record.anchor_message_seq) || record.anchor_message_seq < 0) return null
  const id = contextRecordIdentity(record)
  return { role: "system", id, timelineUnitId: id, timelineSeq: record.anchor_message_seq,
    content: "", contextRecord: record }
}

export function contextProcessOwner(record: ContextRecord) {
  if (!record.run_id) return null
  // Automatic compaction belongs to its live model step. Manual compaction
  // is a separate conversation action, even if it has an input anchor.
  if (record.kind === "compaction" && (record.data.manual ||
      !Number.isSafeInteger(record.execution_epoch) || (record.execution_epoch ?? -1) < 0 ||
      !Number.isSafeInteger(record.data.turn) || (record.data.turn ?? -1) < 0)) return null
  // Gateway uses the input sequence for the record and input sequence + 1 for its reply unit.
  return `run:${record.run_id}:anchor:${record.anchor_message_seq + 1}`
}

/** Presentation ownership shared by dialogue and trajectory. Records keep their canonical identity. */
export function projectChatContext(entries: ChatEntry[], interactingRows?: ReadonlyMap<string, string>) {
  const recordsByRow = new Map<string, ContextRecord[]>()
  const owners = new Map<string, string>()
  const attach = (row: string, identity: string, record: ContextRecord) => {
    owners.set(identity, row)
    const attached = recordsByRow.get(row)
    if (attached) attached.push(record)
    else recordsByRow.set(row, [record])
  }
  const records = entries.filter((entry): entry is SystemEntry & { contextRecord: ContextRecord } =>
    entry.role === "system" && !!entry.contextRecord && !!contextProcessOwner(entry.contextRecord) &&
    !interactingRows?.has(chatEntryIdentity(entry)))

  const sections = new Map<string, { runId: string; row: string }>()
  for (const entry of entries) {
    if (entry.role !== "assistant") continue
    const row = chatEntryIdentity(entry)
    for (const record of entry.processContextRecords ?? []) {
      attach(row, contextRecordIdentity(record), record)
    }
    if (!records.length) continue
    for (const part of entry.reportTurn ?? [entry]) {
      if (part.role === "assistant" && part.runId && part.timelineUnitId) {
        sections.set(part.timelineUnitId, { runId: part.runId, row })
      }
    }
  }
  for (const entry of records) {
    const record = entry.contextRecord
    const section = contextProcessOwner(record)
    const owner = section ? sections.get(section) : undefined
    if (!owner || owner.runId !== record.run_id) continue
    attach(owner.row, chatEntryIdentity(entry), record)
  }
  for (const attached of recordsByRow.values()) attached.sort((left, right) => left.seq - right.seq)
  const rows = records.length && owners.size ? entries.filter(entry => !owners.has(chatEntryIdentity(entry))) : entries
  return { rows, recordsByRow, owners }
}

// Attached records expand inside their owning row. Counting them against the
// row limit can otherwise spend an entire click on invisible history.
export function chatWindowEntries(entries: ChatEntry[], limit: number, interactingRows?: ReadonlyMap<string, string>) {
  if (entries.length <= limit) return entries
  if (!entries.some(entry => entry.role === "system" && entry.contextRecord)) return entries.slice(-limit)
  const { rows, owners } = projectChatContext(entries, interactingRows)
  if (rows.length <= limit) return entries
  if (!owners.size) return entries.slice(-limit)
  const visible = new Set(rows.slice(-limit).map(chatEntryIdentity))
  return entries.filter(entry => {
    const key = chatEntryIdentity(entry)
    return visible.has(owners.get(key) ?? key)
  })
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
