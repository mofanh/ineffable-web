import type { AssistantEntry } from "../gateway-chat-types"
import { reportSectionNodeId } from "./agent-report-turns"
import type { WebNodeView } from "../web-node"
import { DEFAULT_WEB_PLUGIN_ID } from "../web-node"
import type { TextWebNodePayload, ToolWebNodePayload } from "../runtime/web-node-projection"
import { contextRecordNodeId, type ContextRecord } from "./context-records"
import { assistantStepKey, contextPositionsForSection, hasModelRetry, type ModelAttemptGroup, type ModelAttemptsByStep } from "./conversation-model-measurements"
import { getToolProcessActivity, type ToolProcessActivity } from "./tool-call-presentation"

export function assistantAnswerText(entry: AssistantEntry) {
  const finalIds = finalAssistantBlockIds(entry)
  return entry.pane.blockOrder.flatMap(id => {
    const block = entry.pane.blocks[id]
    return block?.type === "text" && (finalIds.size ? finalIds.has(id) : block.assistantPhase !== "commentary") ? [block.content] : []
  }).join("\n\n").trim()
}

export function hasAssistantReply(entry: AssistantEntry, text = assistantAnswerText(entry)) {
  return Boolean(text) || Object.values(entry.pane.blocks).some(block => block.type === "text" && block.images?.length)
}

function hasCanonicalCoverage(entry: AssistantEntry) {
  // Every loaded live segment must have completed its canonical handoff. A
  // terminal run event, one canonical tail or transport EOF is insufficient.
  const segments = entry.segments ? Object.values(entry.segments) : [entry]
  return segments.length > 0 && segments.every(segment =>
    Number.isSafeInteger(segment.canonicalMessageSeqEnd) && !segment.canonicalDraft)
}

export function assistantCanonicalReply(entry: AssistantEntry) {
  if (entry.status !== "done" || (entry.runId && entry.runStatus !== "completed")) return undefined
  if (entry.reportTurn?.some(part => part.role === "assistant" && !hasCanonicalCoverage(part))) return undefined
  const answer = entry.reportTurn?.at(-1) ?? entry
  if (answer.role !== "assistant" || !hasCanonicalCoverage(answer)) return undefined

  const segments = Object.values(answer.segments ?? { answer })
  const tail = segments.reduce((latest, segment) =>
    segment.canonicalMessageSeqEnd! > latest.canonicalMessageSeqEnd! ? segment : latest)
  if (tail.canonicalReplyMessageSeq === undefined) return undefined
  return { messageSeq: tail.canonicalReplyMessageSeq, createdAt: tail.createdAt }
}

export function hasSettledProcess(entry: AssistantEntry) {
  if (entry.status !== "done" || !hasCanonicalCoverage(entry)) return false
  return !entry.reportTurn || (entry.reportTurn.at(-1)?.role === "assistant" &&
    entry.reportTurn.every(part => part.role !== "assistant" || hasCanonicalCoverage(part)))
}

// Only successful answers qualify for final text selection and usage.
export function hasCompletedAssistantReply(entry: AssistantEntry) {
  return entry.runStatus === "completed" && hasSettledProcess(entry) &&
    Object.values(entry.pane.blocks).some(block => block.type === "text" && (block.images?.length || (block.assistantPhase !== "commentary" && block.content.trim())))
}

export type AssistantProcessGroup = {
  id: string
  nodeIds: ReadonlySet<string>
  activities?: readonly (ToolProcessActivity | "context" | "analysis")[]
}

export type AssistantProcessLayout = {
  groups: AssistantProcessGroup[]
  membership: ReadonlyMap<string, AssistantProcessGroup>
  consolidated: boolean
  turnGroup?: AssistantProcessGroup & { hasFailures: boolean }
}

type ProcessContext = { nodeId: string; contextRecord: ContextRecord }
type ProcessRetry = { nodeId: string; modelRetry: ModelAttemptGroup }
export type AssistantProcessItem = WebNodeView | ProcessContext | ProcessRetry

/** Position context and retry events before the corresponding model step when it
 * is loaded. The record remains tied to its input even before that step renders. */
export function projectAssistantProcessItems(
  entry: AssistantEntry,
  nodes: readonly WebNodeView[],
  contextRecords?: readonly ContextRecord[],
  modelAttempts?: ModelAttemptsByStep,
): readonly AssistantProcessItem[] {
  if (!contextRecords?.length && !modelAttempts?.size) return nodes

  const positions = new Map(nodes.map((node, index) => [node.nodeId, index]))
  const additions = new Map<number, (ProcessContext | ProcessRetry)[]>()
  const retries = new Set<string>()
  const parts = entry.reportTurn ?? [entry]
  let nextSectionStart = nodes.length
  for (let partIndex = parts.length - 1; partIndex >= 0; partIndex--) {
    const part = parts[partIndex]
    if (part.role === "agent-report") {
      nextSectionStart = positions.get(`report:${part.id}`) ?? nextSectionStart
      continue
    }
    const firstPosition = (segment: AssistantEntry) => {
      for (const id of segment.pane.blockOrder) {
        const position = positions.get(reportSectionNodeId(part, partIndex, id))
        if (position !== undefined) return position
      }
    }
    const start = firstPosition(part)
    const steps = new Map<string, number>()
    for (const segment of Object.values(part.segments ?? { current: part })) {
      const step = assistantStepKey(segment)
      // A tool-only step can be fully owned by the following approval
      // card. It still has a known step, just no remaining renderer.
      const position = firstPosition(segment) ??
        (part.approvalProcess && Object.values(segment.pane.tools).some(tool => tool.approval)
          ? nextSectionStart : undefined)
      if (step && position !== undefined) {
        const earlier = steps.get(step)
        if (earlier === undefined || position < earlier) steps.set(step, position)
      }
    }
    for (const [step, position] of steps) {
      const group = modelAttempts?.get(step)
      if (!group || !hasModelRetry(group) || retries.has(step)) continue
      retries.add(step)
      const retry = { nodeId: `model-retry/${step}`, modelRetry: group }
      const inserted = additions.get(position)
      if (inserted) inserted.unshift(retry)
      else additions.set(position, [retry])
    }
    const contextPositions = contextPositionsForSection(contextRecords ?? [], part, steps, start ?? nextSectionStart, nextSectionStart)
    for (const [position, records] of contextPositions) {
      const contextItems = records.map(record => ({ nodeId: contextRecordNodeId(record), contextRecord: record }))
      const inserted = additions.get(position)
      if (inserted) inserted.unshift(...contextItems)
      else additions.set(position, contextItems)
    }
    nextSectionStart = start ?? nextSectionStart
  }
  const items: AssistantProcessItem[] = []
  for (const [index, node] of nodes.entries()) {
    items.push(...(additions.get(index) ?? []), node)
  }
  items.push(...(additions.get(nodes.length) ?? []))
  return items
}

function blockOwners(entry: AssistantEntry) {
  const owners = new Map<string, string>()
  for (const [key, segment] of Object.entries(entry.segments ?? {})) {
    for (const id of segment.pane.blockOrder) {
      owners.set(id, segment.segmentIdentity?.id ?? key)
    }
  }
  return owners
}

/** A complete answer can contain several Markdown blocks. Position alone is
 * never evidence of finality; terminal state and canonical coverage are required. */
export function finalAssistantBlockIds(entry: AssistantEntry): ReadonlySet<string> {
  if (!hasCompletedAssistantReply(entry)) return new Set()
  const texts = entry.pane.blockOrder.flatMap(id => {
    const block = entry.pane.blocks[id]
    return block?.type === "text" && block.content.trim() ? [block] : []
  })
  const last = texts.at(-1)
  if (last?.assistantPhase !== "final_answer") return new Set()
  const owners = blockOwners(entry)
  const owner = owners.get(last.id)
  return new Set(texts.filter(block => block.assistantPhase === "final_answer" &&
    (owner == null || owners.get(block.id) === owner)).map(block => block.id))
}

function payloadObject(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown> : null
}

function textPayload(node: WebNodeView) {
  if (node.pluginId !== DEFAULT_WEB_PLUGIN_ID || node.renderer !== "text") return null
  const payload = payloadObject(node.payload)
  return typeof payload?.content === "string" ? payload as TextWebNodePayload : null
}

function canFoldProcessNode(node: WebNodeView, activeNeedId?: string | null) {
  if (node.pluginId !== DEFAULT_WEB_PLUGIN_ID || node.status === "waiting") return false
  if (node.renderer === "tool") {
    const tool = (node.payload as Partial<ToolWebNodePayload> | null)?.tool
    if (!tool || tool.images?.length || tool.settlementStatus === "outcome_unknown") return false
    // A successful observation can still refer to a running or uncertain operation.
    if (tool.operation && !["completed", "failed", "timed_out", "cancelled", "no_operation"].includes(tool.operation.status)) return false
    if (activeNeedId && (tool.needId ?? tool.protocolId) === activeNeedId) return false
    return ["succeeded", "failed", "cancelled"].includes(tool.status)
  }
  if (node.status === "failed" || node.status === "cancelled") return false
  const payload = payloadObject(node.payload)
  if (node.renderer === "reasoning") {
    const block = payloadObject(payload?.block)
    return typeof block?.content === "string"
  }
  if (node.renderer === "update") return typeof payload?.content === "string"
  if (node.renderer === "agent-report") return node.status === "settled" && typeof payload?.content === "string"
  return false
}

function processActivities(items: readonly AssistantProcessItem[]): AssistantProcessGroup["activities"] {
  const counts = new Map<ToolProcessActivity, number>()
  const seen = new Set<string>()
  let hasReasoning = false
  let onlyContext = true
  for (const item of items) {
    if ("contextRecord" in item || "modelRetry" in item) continue
    onlyContext = false
    if (item.renderer === "reasoning") hasReasoning = true
    if (item.renderer === "tool" && !seen.has(item.nodeId)) {
      seen.add(item.nodeId)
      const activity = getToolProcessActivity((item.payload as ToolWebNodePayload).tool)
      counts.set(activity, (counts.get(activity) ?? 0) + 1)
    }
  }
  if (counts.size > 0) {
    // Stable sorting retains first appearance when call counts tie.
    return [...counts].sort((left, right) => right[1] - left[1]).map(([activity]) => activity)
  }
  if (onlyContext) return ["context"]
  return hasReasoning ? ["analysis"] : undefined
}

// Only the leading edge of a stage can change on prepend. Key the other
// edge by the model segment owning the next prose, never a generated DOM id.
// Multiple prose blocks within one segment are distinguished from its end.
function processTextBoundaries(entry: AssistantEntry) {
  const boundaries = new Map<string, string>()
  const sections = entry.reportTurn ?? [entry]
  sections.forEach((part, partIndex) => {
    if (part.role !== "assistant") return
    for (const segment of Object.values(part.segments ?? { current: part })) {
      const owner = segment.segmentIdentity?.id ?? part.timelineUnitId ?? part.id
      let text = 0
      const { blockOrder, blocks } = segment.pane
      for (let index = blockOrder.length - 1; index >= 0; index--) {
        const id = blockOrder[index]
        if (blocks[id]?.type === "text") boundaries.set(reportSectionNodeId(part, partIndex, id), `${owner}:${text++}`)
      }
    }
  })
  return boundaries
}

// Keep standalone prose and partial answers visible. Commentary accompanying
// a settled tool batch belongs inside the turn, above its individual groups.
function includeToolCommentary(entry: AssistantEntry, ids: Set<string>, candidates: ReadonlySet<string>) {
  if (!candidates.size || (!entry.approvalProcess?.answeredToolIds.size && !finalAssistantBlockIds(entry).size)) return
  const parts = entry.reportTurn ?? [entry]
  parts.forEach((part, index) => {
    if (part.role !== "assistant") return
    for (const segment of Object.values(part.segments ?? { current: part })) {
      if (!segment.segmentIdentity) continue
      const { blockOrder, blocks } = segment.pane
      const tools = blockOrder.filter(id => blocks[id]?.type === "tool")
      if (!tools.length || !tools.every(id => {
        const block = blocks[id]
        return ids.has(reportSectionNodeId(part, index, id)) ||
          (block.type === "tool" && entry.approvalProcess?.answeredToolIds.has(block.toolId))
      })) continue
      for (const id of blockOrder) {
        const key = reportSectionNodeId(part, index, id)
        if (candidates.has(key)) ids.add(key)
      }
    }
  })
}

function processScope(entry: AssistantEntry) {
  const tail = entry.reportTurn?.at(-1)
  const section = tail?.role === "assistant" ? tail : entry
  const scope = section.timelineUnitId ?? `${section.runId ?? "local"}:${section.humanInputBoundarySeq ?? section.id}`
  return scope
}

export function turnDisclosureId(entry: AssistantEntry) {
  return `${processScope(entry)}:${entry.runStatus === "cancelled" ? "cancelled" : "completed"}-process`
}

/** Pure presentation over the existing ordered nodes. Payloads, lifecycle and
 * canonical transcript are untouched; membership retains references only. */
export function projectAssistantProcessLayout(
  entry: AssistantEntry,
  nodes: readonly AssistantProcessItem[],
  eligible: (node: WebNodeView) => boolean,
  activeNeedId?: string | null,
  allowConsolidation = true
): AssistantProcessLayout {
  const stopped = entry.runStatus === "cancelled"
  // A tool request may include unphased prose or a partial answer. Only the
  // response to its approval can confirm completion across this boundary.
  const hasReply = !entry.approvalProcess && hasCompletedAssistantReply(entry)
  const continued = entry.runStatus === "completed" && !!entry.approvalProcess?.answeredToolIds.size
  const progressive = (entry.reportTurn ?? [entry]).some(part => part.role === "assistant" && part.historyProcess)
  const nested = !stopped || progressive
  const consolidated = allowConsolidation && (progressive || hasReply || ((stopped || continued) && hasSettledProcess(entry)))
  const groups: AssistantProcessGroup[] = []
  const membership = new Map<string, AssistantProcessGroup>()
  if (!consolidated) return { groups, membership, consolidated }

  const scope = processScope(entry)
  let boundaries: Map<string, string> | undefined
  let pending: AssistantProcessItem[] = []
  const commentary = new Set<string>()
  const retryIds = new Set<string>()
  let hasFailures = stopped && entry.historyProcess?.metadata_json?.history_failures === true
  const flush = (boundary = "tail") => {
    if (pending.length === 0) return
    const group: AssistantProcessGroup = {
      id: `${scope}:process:${boundary}`,
      nodeIds: new Set(pending.map(node => node.nodeId)),
      activities: nested ? processActivities(pending) : undefined,
    }
    groups.push(group)
    for (const id of group.nodeIds) membership.set(id, group)
    pending = []
  }
  for (const node of nodes) {
    if ("modelRetry" in node) {
      flush(`before:${node.nodeId}`)
      retryIds.add(node.nodeId)
      continue
    }
    if ("contextRecord" in node) {
      // A stopped run can contain hundreds of automatic compactions without
      // a final answer. Reveal them in place with the rest of that run.
      if (nested && node.contextRecord.kind === "compaction") {
        flush(`before:${node.nodeId}`)
      } else pending.push(node)
      continue
    }
    if (!eligible(node)) continue
    const text = textPayload(node)
    if (text && (text.content.trim() || text.images?.length)) {
      if (nested && text.assistantPhase === "commentary" && !text.images?.length && node.status === "settled") {
        commentary.add(node.nodeId)
      }
      if (nested && pending.length) {
        boundaries ??= processTextBoundaries(entry)
        flush(`before:text:${boundaries.get(node.nodeId) ?? node.nodeId}`)
      }
    } else if (canFoldProcessNode(node, activeNeedId) || (progressive && node.renderer === "tool")) {
      if (stopped && node.renderer === "tool") {
        const { tool } = node.payload as ToolWebNodePayload
        if ((tool.status === "failed" && tool.settlementStatus !== "not_started") ||
            tool.operation?.status === "failed" || tool.operation?.status === "timed_out") hasFailures = true
      }
      pending.push(node)
    }
  }
  flush()
  const nodeIds = new Set([...membership.keys(), ...retryIds])
  includeToolCommentary(entry, nodeIds, commentary)
  if (progressive) {
    for (const node of nodes) {
      if ("contextRecord" in node || "modelRetry" in node || textPayload(node)?.assistantPhase === "commentary") nodeIds.add(node.nodeId)
    }
  }
  const turnGroup = progressive || nodeIds.size
    ? { id: turnDisclosureId(entry), nodeIds, hasFailures }
    : undefined
  return { groups, membership, consolidated: hasReply || !!turnGroup, turnGroup }
}
