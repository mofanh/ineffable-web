import { orderedAssistantSegments } from "./assistant-segments"
import { isAgentReportInput, needsReportSource, reportSectionNodeId } from "./agent-report-turns"
import type { ImageReference } from "@/lib/image-reference"
import { chatEntryIdentity, subagentNodeId, subagentToolNodeId, type AssistantEntry, type ChatEntry } from "../gateway-chat-types"
import { getPaneBlocks, type ToolCallView } from "../chat-pane-state"
import { opensConversationTurn } from "./conversation-turns"
import { assistantStepKey, contextPositionsForSection, modelAttemptsDuration, modelStepKey, type ModelAttemptsByAnchor, type ModelAttemptsByStep } from "./conversation-model-measurements"
import { contextRecordIdentity, projectChatContext, type ContextRecord } from "./context-records"

type SourceBlock = { type: string; content: string; callId?: string; toolName?: string; attachment?: { id: string; name: string; mimeType: string; width: number; height: number; bytes: number; image: ImageReference } }
type RecordState = "complete" | "running" | "error" | "waiting" | "cancelled" | "not_started"
export type TraceRecord = {
  index: number; recordId: string; row: string; callId?: string; protocolId?: string; nodeId?: string; toolName?: string
  kind: "user" | "context" | "message" | "tool" | "subtool"; text: string
  timeSeconds: number | null; sourceSeq?: number; startedAt?: number; opensTurn?: boolean; modelStep?: string
  contextInjection?: boolean
  status?: { state: RecordState; label: string }
  previewMarkdown?: string; inputDetail?: string; outputDetail?: string; thinkingDetail?: string
  result?: string; resultPreviewMarkdown?: string; sourceBlocks?: SourceBlock[]; outputBlocks?: SourceBlock[]
  assistantMetrics?: { timingRecorded: boolean; stepStartTime: number | null; firstTokenTime: number | null; completedTime: number | null; usageProvided: boolean; outputTokens: number | null }
  isError?: boolean
}
export type TraceTurn = { anchor: string; turn: number | null; groups: { title: string; cells: TraceRecord[] }[] }

function images(refs?: ImageReference[]): SourceBlock[] {
  return (refs ?? []).map(image => ({ type: "image", content: "", attachment: {
    id: image.version_id, name: image.version_id, mimeType: image.mime_type, width: image.width,
    height: image.height, bytes: image.size_bytes, image,
  } }))
}
function recorded(value?: string | null) {
  const ms = value ? Date.parse(value) : NaN
  return Number.isFinite(ms) ? ms : undefined
}

const runStates: Record<string, RecordState> = {
  completed: "complete", failed: "error", cancelled: "cancelled", suspended: "waiting", awaiting_human: "waiting",
  queued: "waiting", pending: "waiting", streaming: "running", resuming: "running",
}

function assistantBlocks(entry: AssistantEntry, recordId: string, section: AssistantEntry, partIndex: number) {
  const blocks: SourceBlock[] = []
  const calls = new Map<string, { tool: ToolCallView; nodeId: string }>()
  for (const id of entry.pane.blockOrder) {
    const block = entry.pane.blocks[id]
    if (block?.type === "tool") {
      const tool = entry.pane.tools[block.toolId]
      if (!tool) continue
      // The native ledger links by callId across the entire table. The protocol ID is only batch-local.
      const callId = JSON.stringify([recordId, "tool", tool.id])
      if (calls.has(callId)) continue
      calls.set(callId, { tool, nodeId: reportSectionNodeId(section, partIndex, block.id) })
      blocks.push({ type: "tool-call", content: tool.input, callId, toolName: tool.name })
    } else if (block?.type === "text" || block?.type === "think" || block?.type === "update") {
      blocks.push({ type: block.type === "think" ? "reasoning" : "text", content: block.content })
      if (block.type === "text") blocks.push(...images(block.images))
    }
  }
  return { blocks, calls }
}

export function trajectoryTurns(entries: ChatEntry[], stepLabel: (step: number) => string, statusLabel: (status: string) => string,
  attempts?: ModelAttemptsByStep, unrepresented?: ModelAttemptsByAnchor, contextLabel?: (record: ContextRecord) => string,
  interactingRows?: ReadonlyMap<string, string>): TraceTurn[] {
  const { rows, recordsByRow } = projectChatContext(entries, interactingRows)
  const turns: TraceTurn[] = []
  let exchange: TraceTurn | undefined
  const timedRuns = new Set<string>()
  let number = 0
  let index = 0
  const textCell = (row: string, id: string, kind: "user" | "context", content: string, refs?: ImageReference[]): TraceRecord => ({
    index: ++index, recordId: id, row, kind, text: "", previewMarkdown: content, inputDetail: content,
    sourceBlocks: [{ type: "text", content }, ...images(refs)], timeSeconds: null,
  })
  const appendContext = (target: TraceTurn, records?: ContextRecord[]) => {
    for (const record of records ?? []) {
      const identity = contextRecordIdentity(record)
      const cell = textCell(identity, identity, "context", contextLabel?.(record) ?? "")
      if (record.kind === "injection") cell.contextInjection = true
      cell.sourceSeq = record.anchor_message_seq
      target.groups.push({ title: record.data.turn == null ? "" : stepLabel(record.data.turn), cells: [cell] })
    }
  }
  const toolCell = (row: string, callId: string, nodeId: string, tool: ToolCallView, activityEnded: boolean): TraceRecord => {
    const settled = ["succeeded", "failed", "cancelled"].includes(tool.status)
    // A stopped run changes the activity label, never the tool's settlement.
    const result = tool.settlementStatus ?? (settled ? tool.status : undefined)
    const notStarted = result === "not_started"
    const incomplete = activityEnded && tool.status === "preparing"
    const unconfirmed = activityEnded && (tool.status === "pending" || tool.status === "running")
    const status: TraceRecord["status"] = notStarted ? { state: "not_started", label: statusLabel(result) }
      : incomplete ? { state: "waiting", label: statusLabel("incomplete_arguments") }
      : unconfirmed ? { state: "waiting", label: statusLabel("outcome_unknown") }
      : !settled ? { state: tool.status === "running" ? "running" : "waiting", label: statusLabel(tool.status) } : undefined
    return { index: ++index, recordId: callId, row, kind: "tool", toolName: tool.name, text: tool.name,
      callId, protocolId: tool.protocolId || tool.id, nodeId, inputDetail: tool.input, result, resultPreviewMarkdown: tool.output || undefined,
      outputDetail: settled ? tool.output : undefined,
      outputBlocks: settled || tool.output || tool.images?.length ? [{ type: "text", content: tool.output }, ...images(tool.images)] : undefined,
      status, previewMarkdown: !settled && !tool.output ? status?.label : undefined,
      isError: settled && !notStarted && tool.status !== "succeeded",
      timeSeconds: !notStarted && tool.durationMs != null ? tool.durationMs / 1000 : null }
  }
  const appendUnrepresented = (target: TraceTurn, row: string) => {
    for (const group of unrepresented?.get(row) ?? []) {
      const last = group[group.length - 1]
      if (!last || last.turn == null) continue
      const active = last.retry && last.retry.phase !== "ended"
      const stopped = last.status === "cancelled" || last.run_status === "cancelled"
      const state = active ? "running" : stopped ? "cancelled" : last.status === "completed" ? "complete" : "error"
      const duration = modelAttemptsDuration(group)
      const label = statusLabel(active ? "running" : stopped ? "cancelled" : last.status)
      target.groups.push({ title: stepLabel(last.turn), cells: [{
        index: ++index, recordId: JSON.stringify(["model", last.request_id]), row, kind: "message",
        text: label, status: { state, label }, isError: state === "error",
        timeSeconds: duration == null ? null : duration / 1000,
        modelStep: modelStepKey(last.run_id, last.epoch, last.turn),
      }] })
    }
  }
  for (const entry of rows) {
    if (needsReportSource(entry) || (entry.role === "system" && entry.contextRecordPage)) continue
    const row = chatEntryIdentity(entry)
    const report = isAgentReportInput(entry) ? entry.inputProgress.agent_report : null
    const starts = opensConversationTurn(entry)
    if (!exchange || starts) {
      if (starts) number++
      exchange = { anchor: row, turn: number || null, groups: [] }
      turns.push(exchange)
    }
    if (entry.role !== "assistant") {
      const context = entry.role === "system" ? entry.contextRecord : undefined
      const body = context ? contextLabel?.(context) ?? "" : report?.content ?? (entry.role === "approval" ? entry.action : entry.content)
      const cell = textCell(row, row, entry.role === "user" && !report ? "user" : "context", body, entry.role === "user" ? entry.images : undefined)
      if (context?.kind === "injection") cell.contextInjection = true
      cell.opensTurn = starts
      cell.sourceSeq = entry.timelineSeq ?? undefined
      exchange.groups.push({ title: context?.data.turn ? stepLabel(context.data.turn) : report?.name ?? "", cells: [cell] })
      appendUnrepresented(exchange, row)
      continue
    }
    const activityEnded = entry.status === "error" || ["completed", "failed", "cancelled", "suspended"].includes(entry.runStatus ?? "")
    const sections = entry.reportTurn ?? [entry]
    let lastAssistant = sections.length - 1
    while (lastAssistant >= 0 && sections[lastAssistant].role !== "assistant") lastAssistant--
    for (const [partIndex, section] of sections.entries()) {
      if (section.role === "agent-report") {
        exchange.groups.push({ title: section.report.name, cells: [textCell(row, JSON.stringify(["agent-report", section.id]), "context", section.report.content)] })
        continue
      }
      const ordered = section.segments ? orderedAssistantSegments(section.segments) : []
      const segments = ordered.length ? ordered : [section]
      const sourceRow = chatEntryIdentity(section)
      const contextRecords = recordsByRow.get(row)
      let contextPositions: ReadonlyMap<number, ContextRecord[]> | undefined
      if (contextRecords?.length) {
        const steps = new Map<string, number>()
        for (const [index, segment] of segments.entries()) {
          const step = assistantStepKey(segment)
          if (step && !steps.has(step)) steps.set(step, index)
        }
        contextPositions = contextPositionsForSection(contextRecords, section, steps, 0, segments.length)
      }
      for (const [segmentIndex, segment] of segments.entries()) {
        const recordId = segment.segmentIdentity ? JSON.stringify([sourceRow, segment.segmentIdentity.id]) : sourceRow
        const { blocks, calls } = assistantBlocks(segment, recordId, section, partIndex)
        const message = blocks.filter(b => b.type === "text").map(b => b.content).join("\n")
        const thought = blocks.filter(b => b.type === "reasoning").map(b => b.content).join("\n")
        const last = segment === segments.at(-1) && partIndex === lastAssistant
        const modelStep = assistantStepKey(segment)
        appendContext(exchange, contextPositions?.get(segmentIndex))
        const outcome = modelStep ? attempts?.get(modelStep)?.at(-1) : undefined
        const runStatus = (last ? section.runStatus ?? (section.status === "error" ? "failed" : section.status === "streaming" ? "streaming" : undefined) : undefined) ?? outcome?.status
        const state = runStatus && runStates[runStatus]
        const status = runStatus && state ? { state, label: statusLabel(runStatus) } : undefined
        const measurement = outcome?.metrics
        const timed = !outcome && !!section.runId && sections.length === 1 && segments.length === 1 && !timedRuns.has(section.runId)
        if (timed) timedRuns.add(section.runId!)
        const start = measurement?.started_at_ms ?? (timed ? recorded(section.runStartedAt) : undefined)
        const end = measurement ? measurement.started_at_ms + measurement.elapsed_ms : timed ? recorded(section.runCompletedAt) : undefined
        const first = measurement?.first_token_ms != null ? measurement.started_at_ms + measurement.first_token_ms : null
        const output = outcome?.output_tokens ?? null
        const duration = measurement?.elapsed_ms ?? (timed ? section.runDurationMs : null)
        const cells: TraceRecord[] = [{ index: ++index, recordId, row, kind: "message", modelStep: modelStep ?? undefined,
          text: message || thought ? "" : status?.label ?? "",
          previewMarkdown: message || thought, outputDetail: message || undefined, thinkingDetail: thought || undefined, sourceBlocks: blocks, status,
          startedAt: start, timeSeconds: duration != null ? duration / 1000 : null,
          sourceSeq: segment.timelineSeq ?? section.timelineSeq ?? undefined, isError: state === "error",
          ...(state === "running" || end !== undefined || output !== null ? { assistantMetrics: {
            timingRecorded: start !== undefined, stepStartTime: start ?? null, firstTokenTime: first,
            completedTime: end ?? null, usageProvided: output !== null, outputTokens: output,
          } } : {}) }]
        for (const [callId, { tool, nodeId }] of calls) {
          cells.push(toolCell(row, callId, nodeId, tool, activityEnded))
        }
        exchange.groups.push({ title: segment.segmentIdentity ? stepLabel(segment.segmentIdentity.turn) : "", cells })
      }
      appendContext(exchange, contextPositions?.get(segments.length))
      for (const id of section.subagentOrder) {
        const subagent = section.subagents[id]
        if (!subagent) continue
        const parentId = reportSectionNodeId(section, partIndex, subagentNodeId(id))
        const cells: TraceRecord[] = []
        for (const block of getPaneBlocks(subagent)) {
          if (block.type !== "tool") continue
          const tool = subagent.tools[block.toolId]
          if (!tool) continue
          const nodeId = subagentToolNodeId(parentId, block.id)
          cells.push(toolCell(row, JSON.stringify([sourceRow, "subagent-tool", nodeId]), nodeId, tool, activityEnded))
        }
        if (cells.length) exchange.groups.push({ title: subagent.name, cells })
      }
    }
    appendUnrepresented(exchange, row)
  }
  return turns
}
