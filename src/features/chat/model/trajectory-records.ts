import { orderedAssistantSegments } from "./assistant-segments"
import { isAgentReportInput, needsReportSource, reportSectionNodeId } from "./agent-report-turns"
import type { ImageReference } from "@/lib/image-reference"
import { chatEntryIdentity, type AssistantEntry, type ChatEntry } from "../gateway-chat-types"
import type { ToolCallView } from "../chat-pane-state"

type SourceBlock = { type: string; content: string; callId?: string; toolName?: string; attachment?: { id: string; name: string; mimeType: string; width: number; height: number; bytes: number; image: ImageReference } }
type RecordState = "complete" | "running" | "error" | "waiting" | "cancelled" | "not_started"
export type TraceRecord = {
  index: number; recordId: string; row: string; callId?: string; protocolId?: string; nodeId?: string; toolName?: string
  kind: "user" | "context" | "message" | "tool" | "subtool"; text: string
  timeSeconds: number | null; sourceSeq?: number; startedAt?: number; opensTurn?: boolean
  status?: { state: RecordState; label: string }
  previewMarkdown?: string; inputDetail?: string; outputDetail?: string; thinkingDetail?: string
  result?: string; resultPreviewMarkdown?: string; sourceBlocks?: SourceBlock[]; outputBlocks?: SourceBlock[]
  assistantMetrics?: { timingRecorded: boolean; stepStartTime: number | null; firstTokenTime: null; completedTime: number | null; usageProvided: false; outputTokens: null }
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

export function trajectoryTurns(entries: ChatEntry[], stepLabel: (step: number) => string, statusLabel: (status: string) => string): TraceTurn[] {
  const turns: TraceTurn[] = []
  let exchange: TraceTurn | undefined
  const timedRuns = new Set<string>()
  let number = 0
  let index = 0
  const textCell = (row: string, id: string, kind: "user" | "context", content: string, refs?: ImageReference[]): TraceRecord => ({
    index: ++index, recordId: id, row, kind, text: "", previewMarkdown: content, inputDetail: content,
    sourceBlocks: [{ type: "text", content }, ...images(refs)], timeSeconds: null,
  })
  for (const entry of entries) {
    if (needsReportSource(entry)) continue
    const row = chatEntryIdentity(entry)
    const report = isAgentReportInput(entry) ? entry.inputProgress.agent_report : null
    const starts = entry.role === "user" && !report && (entry.inputProgress?.kind ?? entry.inputMode) !== "guided" && !entry.humanInputResponse
    if (!exchange || starts) {
      if (starts) number++
      exchange = { anchor: row, turn: number || null, groups: [] }
      turns.push(exchange)
    }
    if (entry.role !== "assistant") {
      const body = report?.content ?? (entry.role === "approval" ? entry.action : entry.content)
      const cell = textCell(row, row, entry.role === "user" && !report ? "user" : "context", body, entry.role === "user" ? entry.images : undefined)
      cell.opensTurn = starts
      cell.sourceSeq = entry.timelineSeq ?? undefined
      exchange.groups.push({ title: report?.name ?? "", cells: [cell] })
      continue
    }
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
      for (const segment of segments) {
        const sourceRow = chatEntryIdentity(section)
        const recordId = segment.segmentIdentity ? JSON.stringify([sourceRow, segment.segmentIdentity.id]) : sourceRow
        const { blocks, calls } = assistantBlocks(segment, recordId, section, partIndex)
        const message = blocks.filter(b => b.type === "text").map(b => b.content).join("\n")
        const thought = blocks.filter(b => b.type === "reasoning").map(b => b.content).join("\n")
        const last = segment === segments.at(-1) && partIndex === lastAssistant
        const runStatus = last ? section.runStatus ?? (section.status === "error" ? "failed" : section.status === "streaming" ? "streaming" : undefined) : undefined
        const state = runStatus && runStates[runStatus]
        const status = runStatus && state ? { state, label: statusLabel(runStatus) } : undefined
        const timed = !!section.runId && sections.length === 1 && segments.length === 1 && !timedRuns.has(section.runId)
        if (timed) timedRuns.add(section.runId!)
        const start = timed ? recorded(section.runStartedAt) : undefined
        const end = timed ? recorded(section.runCompletedAt) : undefined
        const cells: TraceRecord[] = [{ index: ++index, recordId, row, kind: "message", text: message || thought ? "" : status?.label ?? "",
          previewMarkdown: message || thought, outputDetail: message || undefined, thinkingDetail: thought || undefined, sourceBlocks: blocks, status,
          startedAt: start, timeSeconds: timed && section.runDurationMs != null ? section.runDurationMs / 1000 : null,
          sourceSeq: segment.timelineSeq ?? section.timelineSeq ?? undefined, isError: state === "error",
          ...(state === "running" || end !== undefined ? { assistantMetrics: { timingRecorded: start !== undefined, stepStartTime: start ?? null,
            firstTokenTime: null, completedTime: state === "running" ? null : end!, usageProvided: false, outputTokens: null } } : {}) }]
        for (const [callId, { tool, nodeId }] of calls) {
          const settled = !!tool.settlementStatus || ["succeeded", "failed", "cancelled"].includes(tool.status)
          const result = tool.settlementStatus ?? tool.status
          const notStarted = result === "not_started"
          cells.push({ index: ++index, recordId: callId, row, kind: "tool", toolName: tool.name, text: tool.name,
            callId, protocolId: tool.protocolId || tool.id, nodeId, inputDetail: tool.input, result, resultPreviewMarkdown: tool.output || undefined,
            outputDetail: settled ? tool.output : undefined, outputBlocks: [{ type: "text", content: tool.output }, ...images(tool.images)],
            status: notStarted ? { state: "not_started", label: statusLabel(result) } : undefined,
            isError: settled && !notStarted && result !== "succeeded", timeSeconds: null })
        }
        exchange.groups.push({ title: segment.segmentIdentity ? stepLabel(segment.segmentIdentity.turn) : "", cells })
      }
    }
  }
  return turns
}
