import type { AssistantEntry } from "../gateway-chat-types"
import { reportSectionNodeId } from "./agent-report-turns"
import type { WebNodeView } from "../web-node"
import { DEFAULT_WEB_PLUGIN_ID } from "../web-node"
import type { TextWebNodePayload, ToolWebNodePayload } from "../runtime/web-node-projection"
import { contextInjectionOwner, type ContextRecord } from "./context-records"
import { assistantStepKey, modelStepKey } from "./conversation-model-measurements"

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

export function canAutoCollapseAssistantProcess(entry: AssistantEntry) {
  if (entry.runStatus !== "completed" || entry.status !== "done") return false
  if (entry.reportTurn && (entry.reportTurn.at(-1)?.role !== "assistant" ||
      !entry.reportTurn.every(part => part.role !== "assistant" || hasCanonicalCoverage(part)))) return false
  return hasCanonicalCoverage(entry) &&
    Object.values(entry.pane.blocks).some(block => block.type === "text" && (block.images?.length || (block.assistantPhase !== "commentary" && block.content.trim())))
}

export type AssistantProcessGroup = {
  id: string
  nodeIds: ReadonlySet<string>
  autoCollapse: boolean
}

export type AssistantProcessLayout = {
  groups: AssistantProcessGroup[]
  membership: ReadonlyMap<string, AssistantProcessGroup>
  consolidated: boolean
}

type ProcessInjection = { nodeId: string; contextRecord: ContextRecord }
export type AssistantProcessItem = WebNodeView | ProcessInjection

/** Position public context events before the corresponding model step when it
 * is loaded. The record remains tied to its input even before that step renders. */
export function projectAssistantProcessItems(
  entry: AssistantEntry,
  nodes: readonly WebNodeView[],
  injections?: readonly ContextRecord[],
): readonly AssistantProcessItem[] {
  if (!injections?.length) return nodes

  const positions = new Map(nodes.map((node, index) => [node.nodeId, index]))
  const additions = new Map<number, ProcessInjection[]>()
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
    const own = injections.filter(record => contextInjectionOwner(record) === part.timelineUnitId)
    if (own.length) {
      const steps = new Map<string, number>()
      for (const segment of Object.values(part.segments ?? { current: part })) {
        const step = assistantStepKey(segment)
        const position = firstPosition(segment)
        if (step && position !== undefined) steps.set(step, position)
      }
      const fallback = part.status === "streaming" && steps.size ? nextSectionStart : start ?? nextSectionStart
      for (const record of own) {
        const { run_id: run, execution_epoch: epoch, data: { turn } } = record
        const step = run && epoch != null && turn != null ? modelStepKey(run, epoch, turn) : null
        const position = (step ? steps.get(step) : undefined) ?? fallback
        const row = { nodeId: `context-record/${record.id}`, contextRecord: record }
        const inserted = additions.get(position)
        if (inserted) inserted.push(row)
        else additions.set(position, [row])
      }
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
  if (!canAutoCollapseAssistantProcess(entry)) return new Set()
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

function canFoldProcessNode(node: WebNodeView, finalAnswerIds: ReadonlySet<string>, activeNeedId?: string | null) {
  if (node.pluginId !== DEFAULT_WEB_PLUGIN_ID || node.status === "waiting") return false
  if (node.renderer === "tool") {
    const tool = (node.payload as Partial<ToolWebNodePayload> | null)?.tool
    if (!tool || tool.images?.length || tool.operation?.status === "save_pending" || tool.settlementStatus === "outcome_unknown") return false
    if (activeNeedId && (tool.needId ?? tool.protocolId) === activeNeedId) return false
    // A failed attempt stays visible during execution and joins the process once the answer is confirmed.
    return tool.status === "succeeded" ||
      (finalAnswerIds.size > 0 && (tool.status === "failed" || tool.status === "cancelled"))
  }
  if (node.status === "failed" || node.status === "cancelled") return false
  if (node.renderer === "text") {
    const text = textPayload(node)
    return finalAnswerIds.size > 0 && text !== null && !text.images?.length && !finalAnswerIds.has(node.nodeId)
  }
  const payload = payloadObject(node.payload)
  if (node.renderer === "reasoning") {
    const block = payloadObject(payload?.block)
    return typeof block?.content === "string"
  }
  if (node.renderer === "update") return typeof payload?.content === "string"
  if (node.renderer === "agent-report") return node.status === "settled" && typeof payload?.content === "string"
  return false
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
  let answerIndex = (entry.reportTurn?.length ?? 1) - 1
  while (answerIndex > 0 && entry.reportTurn?.[answerIndex].role !== "assistant") answerIndex--
  const answer = entry.reportTurn?.[answerIndex]
  const finalBlockIds = allowConsolidation ? finalAssistantBlockIds(entry) : new Set<string>()
  const finalIds = answerIndex > 0 && answer?.role === "assistant"
    ? new Set([...finalBlockIds].map(id => reportSectionNodeId(answer, answerIndex, id))) : finalBlockIds
  const consolidated = finalIds.size > 0
  const scope = entry.timelineUnitId ?? `${entry.runId ?? "local"}:${entry.humanInputBoundarySeq ?? entry.id}`
  const groups: AssistantProcessGroup[] = []
  const membership = new Map<string, AssistantProcessGroup>()
  // Keep the disclosure anchored to the input or preceding reply as tools settle.
  let stageId = `${scope}:process`
  let pending: string[] = []
  const flush = (followedByReply: boolean) => {
    if (pending.length === 0) return
    const group: AssistantProcessGroup = {
      id: consolidated ? `${scope}:completed-process` : stageId,
      nodeIds: new Set(pending),
      autoCollapse: consolidated || followedByReply,
    }
    groups.push(group)
    for (const id of pending) membership.set(id, group)
    pending = []
  }
  for (const node of nodes) {
    if ("contextRecord" in node) {
      pending.push(node.nodeId)
      continue
    }
    if (!eligible(node)) continue
    // A tool can stay visible inside the stage without ending the process group.
    const text = consolidated ? null : textPayload(node)
    if (text && (text.content.trim() || text.images?.length)) {
      flush(true)
      stageId = `${scope}:process:after:${node.nodeId}`
    } else if (canFoldProcessNode(node, finalIds, activeNeedId)) {
      pending.push(node.nodeId)
    }
  }
  flush(false)
  return { groups, membership, consolidated }
}
