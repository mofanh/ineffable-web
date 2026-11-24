import { orderedAssistantSegments } from "./assistant-segments"
import type { ImageReference } from "@/lib/image-reference"
import { chatEntryIdentity, type AssistantEntry, type ChatEntry } from "../gateway-chat-types"
import type { ToolCallView } from "../chat-pane-state"

type SourceBlock = { type: string; content: string; callId?: string; toolName?: string; attachment?: { id: string; name: string; mimeType: string; width: number; height: number; bytes: number; image: ImageReference } }
export type TraceRecord = {
  index: number; recordId: string; row: string; callId?: string; toolName?: string
  kind: "user" | "context" | "message" | "tool" | "subtool"; text: string
  timeSeconds: number | null; sourceSeq?: number; startedAt?: number; opensTurn?: boolean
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

function assistantBlocks(entry: AssistantEntry) {
  const blocks: SourceBlock[] = []
  const orderedTools = new Map<string, ToolCallView>()
  for (const id of entry.pane.blockOrder) {
    const block = entry.pane.blocks[id]
    if (block?.type === "tool") {
      const tool = entry.pane.tools[block.toolId]
      if (!tool) continue
      const callId = tool.protocolId || tool.id
      if (!orderedTools.has(callId)) blocks.push({ type: "tool-call", content: tool.input, callId, toolName: tool.name })
      orderedTools.set(callId, tool)
    } else if (block?.type === "text" || block?.type === "think" || block?.type === "update") {
      blocks.push({ type: block.type === "think" ? "reasoning" : "text", content: block.content })
      if (block.type === "text") blocks.push(...images(block.images))
    }
  }
  return { blocks, orderedTools }
}

export function trajectoryTurns(entries: ChatEntry[], stepLabel: (step: number) => string): TraceTurn[] {
  const turns: TraceTurn[] = []
  let exchange: TraceTurn | undefined
  let number = 0
  let index = 0
  const timedRuns = new Set<string>()
  for (const entry of entries) {
    const row = chatEntryIdentity(entry)
    const starts = entry.role === "user" && entry.inputMode !== "guided" && !entry.humanInputResponse
    if (!exchange || starts) {
      if (starts) number++
      exchange = { anchor: row, turn: number || null, groups: [] }
      turns.push(exchange)
    }
    const sourceSeq = entry.timelineSeq ?? undefined
    if (entry.role !== "assistant") {
      const body = entry.role === "approval" ? entry.action : entry.content
      const cell: TraceRecord = { index: ++index, recordId: row, row, kind: entry.role === "user" ? "user" : "context",
        text: "", previewMarkdown: body, inputDetail: body, sourceBlocks: [{ type: "text", content: body }, ...(entry.role === "user" ? images(entry.images) : [])],
        opensTurn: starts, sourceSeq, timeSeconds: null }
      exchange.groups.push({ title: "", cells: [cell] })
      continue
    }
    // The reducer retains segment identity across live delivery, finalization and history paging.
    const segments = entry.segments ? orderedAssistantSegments(entry.segments) : []
    const parts = segments.length ? segments : [entry]
    const seen = new Set<string>()
    for (const segment of parts) {
      const { blocks, orderedTools } = assistantBlocks(segment)
      const message = blocks.filter(b => b.type === "text").map(b => b.content).join("\n")
      const thought = blocks.filter(b => b.type === "reasoning").map(b => b.content).join("\n")
      const timed = !!entry.runId && !timedRuns.has(entry.runId) && parts.length === 1
      if (timed) timedRuns.add(entry.runId!)
      const start = timed ? recorded(entry.runStartedAt) : undefined
      const end = timed ? recorded(entry.runCompletedAt) : undefined
      const recordId = segment.segmentIdentity?.id ? JSON.stringify([row, segment.segmentIdentity.id]) : row
      const isStreaming = segment.status === "streaming" && entry.status === "streaming"
      const cells: TraceRecord[] = [{ index: ++index, recordId, row, kind: "message", text: message || thought ? "" : (entry.runStatus ?? entry.status),
        previewMarkdown: message || thought, outputDetail: message || undefined, thinkingDetail: thought || undefined, sourceBlocks: blocks,
        startedAt: start, timeSeconds: timed && entry.runDurationMs != null ? entry.runDurationMs / 1000 : null,
        sourceSeq: segment.timelineSeq ?? sourceSeq, isError: entry.status === "error",
        ...(isStreaming || end !== undefined ? { assistantMetrics: { timingRecorded: start !== undefined, stepStartTime: start ?? null,
          firstTokenTime: null, completedTime: isStreaming ? null : end!, usageProvided: false, outputTokens: null } } : {}) }]
      for (const [callId, tool] of orderedTools) {
        if (seen.has(callId)) continue
        seen.add(callId)
        const settled = !!tool.settlementStatus || ["succeeded", "failed", "cancelled"].includes(tool.status)
        cells.push({ index: ++index, recordId: JSON.stringify([row, "tool", callId]), row, kind: "tool", toolName: tool.name, text: tool.name,
          callId, inputDetail: tool.input, result: tool.settlementStatus ?? tool.status, resultPreviewMarkdown: tool.output || undefined,
          outputDetail: settled ? tool.output : undefined, outputBlocks: [{ type: "text", content: tool.output }, ...images(tool.images)],
          isError: settled && (tool.settlementStatus ?? tool.status) !== "succeeded", timeSeconds: null })
      }
      exchange.groups.push({ title: segment.segmentIdentity ? stepLabel(segment.segmentIdentity.turn) : "", cells })
    }
  }
  return turns
}
