import type { ConversationMessageRecord } from "../api/chat-api"
import type { AssistantEntry, ChatEntry } from "../gateway-chat-types"
import { reportSectionNodeId } from "./agent-report-turns"
import { getToolCallId } from "../gateway-chat-helpers"
import { approvalNeedFromMessage } from "./chat-parsing"
import { projectChatApprovals } from "./chat-approval-rows"
import { reconcileHumanInputAnswers } from "./human-input-timeline"
import { buildAssistantEntryFromMessages, projectConversationMessageEvents } from "./chat-history"

// A summary is a locator only. Neither the index nor a detail read can
// acknowledge SSE coverage or replace the canonical reply in the timeline.
export type ProcessRange = {
  view: "process"; replay?: string; conversation: string; marker: string; from: number; through: number; detail: boolean
}

// Event-only tools in a cancelled turn have no canonical sequence. Their
// position is scoped to the frozen replay and never advances SSE coverage.
export function historyPosition(row: ConversationMessageRecord, replay?: string) {
  const position = replay ? row.metadata_json?.history_position : row.canonical_seq
  return typeof position === "number" && Number.isSafeInteger(position) ? position : undefined
}

export function processRanges(entry: ChatEntry, members?: ReadonlySet<string>): ProcessRange[] {
  if (entry.role !== "assistant") return []
  const ranges: ProcessRange[] = []
  for (const [index, part] of (entry.reportTurn ?? [entry]).entries()) {
    if (part.role !== "assistant" || !part.historyProcess) continue
    const marker = part.historyProcess
    const from = marker.metadata_json?.history_first_seq
    const replay = marker.run_id && marker.metadata_json?.history_replay_run === marker.run_id ? marker.run_id : undefined
    const through = historyPosition(marker, replay)
    if (typeof from !== "number" || !Number.isSafeInteger(from) || !through || from > through) continue
    const range: ProcessRange = { view: "process", conversation: marker.conversation_id,
      marker: marker.id, from, through, detail: !!members, ...(replay ? { replay } : {}) }
    if (!members) {
      ranges.push(range)
      continue
    }
    // Request whole canonical batches, not individual protocol IDs (the
    // same call ID can be reused by another step in this very run).
    for (const segment of Object.values(part.segments ?? { legacy: part })) {
      if (!segment.pane.blockOrder.some(id => members.has(reportSectionNodeId(part, index, id)))) continue
      const rows = segment.historyMessages ?? []
      // A legacy segment can span several groups. Use the same occurrence
      // projection as the pane and retain only the selected canonical batches.
      const selected = new Set<string>()
      if (!segment.segmentIdentity) {
        const identified = rows.map(row => ({ ...row, metadata_json: { ...row.metadata_json, canonical_source_message_id: row.id } }))
        for (const event of projectConversationMessageEvents(identified, part.runId)) {
          const source = event.metadata?.canonical_source_message_id
          const block = "tool:" + getToolCallId(event)
          if (typeof source === "string" && members.has(reportSectionNodeId(part, index, block))) selected.add(source)
        }
      }
      let include = false
      for (const row of rows) {
        if (row.message_type === "tool_call" || row.message_type === "tool_call_draft") include = !!segment.segmentIdentity || selected.has(row.id)
        if (row.message_type !== "tool_call" && row.message_type !== "tool_result" && row.message_type !== "tool_call_draft") continue
        const seq = historyPosition(row, replay)
        if (!seq || !(include || selected.has(row.id))) continue
        const previous = ranges.at(-1)
        if (previous?.marker === marker.id && previous.through + 1 === seq) previous.through = seq
        else ranges.push({ ...range, from: seq, through: seq })
      }
    }
  }
  return ranges
}

export type HistoryRows = ReadonlyMap<string, readonly ConversationMessageRecord[]>

export function withProcessRows(entry: AssistantEntry, loaded: HistoryRows, dialogue = false): AssistantEntry {
  if (!loaded.size) return entry
  if (entry.reportTurn) {
    const reportTurn = entry.reportTurn.map(part => part.role === "assistant" ? withProcessRows(part, loaded, dialogue) : part)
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
  const replay = marker.run_id && marker.metadata_json?.history_replay_run === marker.run_id ? marker.run_id : undefined
  const ordered = [...byId.values()].sort((a, b) => (historyPosition(a,replay) ?? 0) - (historyPosition(b,replay) ?? 0))
  const [fragment] = reconcileHumanInputAnswers([buildAssistantEntryFromMessages(ordered), ...entry.historyReceipts ?? []])
  if (fragment.role !== "assistant") return entry
  const result = { ...entry, historyMessages: ordered, pane: fragment.pane, segments: fragment.segments,
    subagents: fragment.subagents, subagentOrder: fragment.subagentOrder }
  const approval = dialogue && approvalNeedFromMessage(marker)
  if (!approval) return result
  const [row] = projectChatApprovals([result, approval], new Map()).rows
  return row.role === "assistant" ? row : result
}
