import { preserveHumanInputReceipts } from "./human-input-timeline"
import type { AssistantEntry } from "../gateway-chat-types"
import { createEmptyAgentPane, upsertToolInPane, type ToolCallView, type AgentPaneState } from "../chat-pane-state"

export type TranscriptSegment = { id: string; turn: number; execution_epoch: number }

export function transcriptSegment(metadata: Record<string, unknown> | null | undefined): TranscriptSegment | null {
  const value = metadata?.transcript_segment as TranscriptSegment | undefined
  return value && typeof value.id === "string" && value.id.length > 0 &&
    Number.isSafeInteger(value.turn) && value.turn >= 0 &&
    Number.isSafeInteger(value.execution_epoch) && value.execution_epoch >= 0 ? value : null
}

function preserveAssistantReceipts(next: AssistantEntry, previous?: AssistantEntry): AssistantEntry {
  if (!previous) return next
  const pane = preserveHumanInputReceipts(next.pane, previous.pane)
  let subagents = next.subagents
  for (const id of next.subagentOrder) {
    const subagent = next.subagents[id]
    if (!subagent) continue
    const resolved = preserveHumanInputReceipts(subagent, previous.subagents[id])
    if (resolved === subagent) continue
    if (subagents === next.subagents) subagents = { ...subagents }
    subagents[id] = resolved
  }
  return pane === next.pane && subagents === next.subagents ? next : { ...next, pane, subagents }
}

function joinPanes(panes: AgentPaneState[]): AgentPaneState {
  const joined = createEmptyAgentPane()
  for (const pane of panes) {
    joined.blockOrder.push(...pane.blockOrder)
    Object.assign(joined.blocks, pane.blocks)
    Object.assign(joined.tools, pane.tools)
    joined.receivedTextDelta ||= pane.receivedTextDelta
  }
  const last = panes.at(-1)
  if (last) {
    joined.activeThinkBlockId = last.activeThinkBlockId
    joined.activeThinkMode = last.activeThinkMode
    joined.pendingTagBuffer = last.pendingTagBuffer
  }
  return joined
}

type Step = Pick<TranscriptSegment, "turn" | "execution_epoch">

export function compareTranscriptSteps(a?: Step, b?: Step) {
  return (a?.turn ?? -1) - (b?.turn ?? -1) || (a?.execution_epoch ?? -1) - (b?.execution_epoch ?? -1)
}

export function orderedAssistantSegments(segments: Record<string, AssistantEntry>) {
  return Object.values(segments).sort((a, b) => compareTranscriptSteps(a.segmentIdentity, b.segmentIdentity))
}

export function mergeAssistantSegments(
  base: AssistantEntry,
  incoming: AssistantEntry,
  preferIncoming = true
): AssistantEntry {
  const baseSegments = base.segments ?? { legacy: { ...base, segments: undefined } }
  const incomingSegments = incoming.segments ?? {}
  const segments = preferIncoming ? { ...baseSegments, ...incomingSegments } : { ...incomingSegments, ...baseSegments }
  if (!preferIncoming) {
    for (const [key, segment] of Object.entries(incomingSegments)) {
      if (segment.canonicalMessageSeqEnd != null && segment.canonicalMessageSeqEnd > (baseSegments[key]?.canonicalMessageSeqEnd ?? -1)) segments[key] = segment
    }
  }
  for (const key of Object.keys(segments)) segments[key] = preserveAssistantReceipts(segments[key], baseSegments[key] ?? base)
  const ordered = orderedAssistantSegments(segments)
  const subagentOrder = [...new Set(ordered.flatMap(segment => segment.subagentOrder))]
  const subagents = Object.fromEntries(subagentOrder.map(id => {
    const occurrences = ordered.flatMap(segment => segment.subagents[id] ? [segment.subagents[id]] : [])
    return [id, { ...occurrences.at(-1)!, ...joinPanes(occurrences) }]
  }))
  // An older page owns missing segments, not the status, final reply or
  // coverage of the already displayed tail.
  const tail = preferIncoming ? { ...base, ...incoming } : base
  return { ...tail, segments, pane: joinPanes(ordered.map(segment => segment.pane)),
    subagentOrder, subagents, eventCoverage: preferIncoming ? Math.max(base.eventCoverage ?? 0, incoming.eventCoverage ?? 0) : base.eventCoverage }
}

function replacePaneSegment(root: AgentPaneState, previous: AgentPaneState | undefined, next: AgentPaneState): AgentPaneState {
  const blocks = { ...root.blocks, ...next.blocks }
  const tools = { ...root.tools, ...next.tools }
  for (const id of previous?.blockOrder ?? []) if (!next.blocks[id]) delete blocks[id]
  for (const id of Object.keys(previous?.tools ?? {})) if (!next.tools[id]) delete tools[id]
  let blockOrder = root.blockOrder
  if (previous?.blockOrder !== next.blockOrder) {
    const oldIds = new Set(previous?.blockOrder)
    const first = previous?.blockOrder[0]
    const position = first ? root.blockOrder.indexOf(first) : root.blockOrder.length
    const retained = root.blockOrder.filter(id => !oldIds.has(id))
    blockOrder = [...retained.slice(0, position), ...next.blockOrder, ...retained.slice(position)]
  }
  return { ...root, blocks, tools, blockOrder,
    receivedTextDelta: root.receivedTextDelta || next.receivedTextDelta,
    activeThinkBlockId: next.activeThinkBlockId, activeThinkMode: next.activeThinkMode,
    pendingTagBuffer: next.pendingTagBuffer }
}

/** Streaming mutates only one segment projection; other panes are never replayed. */
export function updateAssistantSegment(base: AssistantEntry, key: string, fragment: AssistantEntry): AssistantEntry {
  const previous = base.segments?.[key]
  fragment = preserveAssistantReceipts(fragment, previous ?? base)
  const segments = base.segments ?? (base.pane.blockOrder.length || base.subagentOrder.length
    ? { legacy: { ...base, segments: undefined } } : {})
  if (!previous?.pane.blockOrder.length && fragment.pane.blockOrder.length && fragment.segmentIdentity &&
      Object.values(segments).some(segment => compareTranscriptSteps(segment.segmentIdentity, fragment.segmentIdentity) > 0)) {
    return mergeAssistantSegments(base, { ...base, segments: { [key]: fragment } })
  }
  const subagents = { ...base.subagents }
  for (const id of fragment.subagentOrder) {
    if (fragment.subagents[id] === previous?.subagents[id]) continue
    subagents[id] = { ...fragment.subagents[id], ...replacePaneSegment(
      base.subagents[id] ?? createEmptyAgentPane(), previous?.subagents[id], fragment.subagents[id]) }
  }
  return { ...base, segments: { ...segments, [key]: fragment },
    status: fragment.status, eventCoverage: Math.max(base.eventCoverage ?? 0, fragment.eventCoverage ?? 0),
    pane: fragment.pane === previous?.pane ? base.pane : replacePaneSegment(base.pane, previous?.pane, fragment.pane),
    subagents, subagentOrder: [...new Set([...base.subagentOrder, ...fragment.subagentOrder])] }
}

export function updateUserInputTool(entry: AssistantEntry, tool: ToolCallView): AssistantEntry {
  const owner = Object.entries(entry.segments ?? {}).find(([, segment]) => segment.pane.tools[tool.id])
  return owner ? updateAssistantSegment(entry, owner[0], { ...owner[1], pane: upsertToolInPane(owner[1].pane, tool.id, tool) })
    : { ...entry, pane: upsertToolInPane(entry.pane, tool.id, tool) }
}
