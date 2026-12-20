import type { ConversationMessageRecord } from "../api/chat-api"
import type { AssistantEntry, ChatEntry } from "../gateway-chat-types"
import { reportSectionNodeId } from "./agent-report-turns"
import { buildAssistantEntryFromMessages } from "./chat-history"

// A summary is a locator only. Neither the index nor a detail read can
// acknowledge SSE coverage or replace the canonical reply in the timeline.
export type ProcessRange = {
  view: "process"; conversation: string; marker: string; from: number; through: number; detail: boolean
}

export function processRanges(entry: ChatEntry, members?: ReadonlySet<string>): ProcessRange[] {
  if (entry.role !== "assistant") return []
  const ranges: ProcessRange[] = []
  for (const [index, part] of (entry.reportTurn ?? [entry]).entries()) {
    if (part.role !== "assistant" || !part.historyProcess) continue
    const marker = part.historyProcess
    const from = marker.metadata_json?.history_first_seq
    const through = marker.canonical_seq
    if (typeof from !== "number" || !Number.isSafeInteger(from) || !through || from > through) continue
    const range: ProcessRange = { view: "process", conversation: marker.conversation_id,
      marker: marker.id, from, through, detail: !!members }
    if (!members) {
      ranges.push(range)
      continue
    }
    // Request whole canonical batches, not individual protocol IDs (the
    // same call ID can be reused by another step in this very run).
    for (const segment of Object.values(part.segments ?? { legacy: part })) {
      if (!segment.pane.blockOrder.some(id => members.has(reportSectionNodeId(part, index, id)))) continue
      const rows = segment.historyMessages?.filter(row => row.message_type === "tool_call" || row.message_type === "tool_result")
      const first = rows?.[0]?.canonical_seq
      const last = rows?.at(-1)?.canonical_seq
      if (!first || !last) continue
      const previous = ranges.at(-1)
      if (previous?.marker === marker.id && previous.through + 1 === first) previous.through = last
      else ranges.push({ ...range, from: first, through: last })
    }
  }
  return ranges
}

export type HistoryRows = ReadonlyMap<string, readonly ConversationMessageRecord[]>

export function withProcessRows(entry: AssistantEntry, loaded: HistoryRows): AssistantEntry {
  if (!loaded.size) return entry
  if (entry.reportTurn) {
    const reportTurn = entry.reportTurn.map(part => part.role === "assistant" ? withProcessRows(part, loaded) : part)
    const answer = reportTurn.at(-1)
    return { ...entry, reportTurn, ...(answer?.role === "assistant" ? { pane: answer.pane } : {}) }
  }
  const marker = entry.historyProcess
  const rows = marker && loaded.get(marker.id)
  if (!marker || !rows?.length) return entry
  const byId = new Map((entry.historyMessages ?? []).filter(m => m !== marker).map(m => [m.id, m]))
  for (const row of rows) {
    if (row.conversation_id !== marker.conversation_id || row.run_id !== marker.run_id) continue
    byId.set(row.id, { ...row, timeline_unit_id: marker.timeline_unit_id, timeline_seq: marker.timeline_seq,
      run_status: marker.run_status })
  }
  const ordered = [...byId.values()].sort((a, b) => a.canonical_seq! - b.canonical_seq!)
  const fragment = buildAssistantEntryFromMessages(ordered)
  return { ...entry, historyMessages: ordered, pane: fragment.pane, segments: fragment.segments,
    subagents: fragment.subagents, subagentOrder: fragment.subagentOrder }
}
