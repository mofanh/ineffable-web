import { committedWorkspaceChanges, type CommittedWorkspaceChange } from "./model/workspace-mutations.ts"
import { imageReferences, type ImageReference } from "@/lib/image-reference"
import type { GatewayChatStreamEvent } from "@/lib/api/chat/gateway-events"
import type { WebNodeView } from "@/features/chat/web-node"

// Pane invariants:
// 1. A think block may only contain contiguous reasoning or tagged-think content.
// 2. Any structural block boundary such as tool/update must terminate the active
//    think block before the structural block is appended.
// 3. Once a think block is terminated, later reasoning must open a fresh think block
//    instead of mutating the previous one.

export type ToolCallStatus =
  | "preparing"
  | "pending"
  | "running"
  | "waiting"
  | "succeeded"
  | "failed"
  | "cancelled"

export type ToolCallView = {
  workspaceChanges?: CommittedWorkspaceChange[]
  settlementStatus?: string
  durationMs?: number
  operation?: { model?: { profileId: string; displayName: string }; executionIdentity?: string; status: string; replayable: boolean }
  images?: ImageReference[]
  id: string
  protocolId?: string
  needId?: string
  approval?: { needId: string; batchSize?: number }
  name: string
  input: string
  output: string
  status: ToolCallStatus
  runId?: string | null
  sessionKey?: string | null
  responseMessageId?: string | null
}

export type AssistantPhase = "commentary" | "partial_answer" | "final_answer"

export type TextBlock = {
  assistantPhase?: AssistantPhase
  images?: ImageReference[]
  id: string
  type: "text"
  content: string
}

export type ThinkBlock = {
  id: string
  type: "think"
  content: string
  open: boolean
}

export type UpdateBlock = {
  id: string
  type: "update"
  content: string
}

export type ToolBlock = {
  id: string
  type: "tool"
  toolId: string
}

export type PluginBlock = {
  id: string
  type: "plugin"
  node: WebNodeView
}

export type PaneBlock = TextBlock | ThinkBlock | UpdateBlock | ToolBlock | PluginBlock

export type AgentPaneState = {
  assistantPhase?: AssistantPhase
  activeThinkBlockId: string | null
  activeThinkMode: "reasoning" | "tagged" | null
  pendingTagBuffer: string
  blockOrder: string[]
  blocks: Record<string, PaneBlock>
  tools: Record<string, ToolCallView>
  receivedTextDelta: boolean
}

function createBlockId(prefix: string) {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
}

function appendChunk(current: string, next: string) {
  if (!next) {
    return current
  }

  return `${current}${next}`
}

function getMetadataValue(
  metadata: Record<string, unknown> | null | undefined,
  key: string
) {
  const value = metadata?.[key]
  return typeof value === "string" ? value : ""
}

function getMetadataBoolean(
  metadata: Record<string, unknown> | null | undefined,
  key: string
) {
  const value = metadata?.[key]
  return typeof value === "boolean" ? value : null
}

function toolSettlementStatus(metadata: GatewayChatStreamEvent["metadata"]) {
  return (
    getMetadataValue(metadata, "settlement_status") ||
    getMetadataValue(metadata, "status") ||
    getMetadataValue(metadata, "tool_status") ||
    getMetadataValue(metadata, "result_status")
  ).toLowerCase()
}

function toolCallStatus(normalizedStatus: string, success: boolean | null): ToolCallStatus {
  if (normalizedStatus === "waiting" || normalizedStatus === "awaiting_human") {
    return "waiting"
  }
  if (normalizedStatus === "cancelled" || normalizedStatus === "canceled") {
    return "cancelled"
  }
  if (
    normalizedStatus === "failed" ||
    normalizedStatus === "error" ||
    normalizedStatus === "denied" ||
    normalizedStatus === "timed_out" ||
    normalizedStatus === "not_started" ||
    normalizedStatus === "outcome_unknown" ||
    normalizedStatus === "unsupported"
  ) {
    return "failed"
  }
  if (
    normalizedStatus === "succeeded" ||
    normalizedStatus === "success" ||
    normalizedStatus === "completed"
  ) {
    return "succeeded"
  }

  if (success === true) {
    return "succeeded"
  }
  if (success === false) {
    return "failed"
  }

  return "failed"
}

function getLastBlock(pane: AgentPaneState) {
  const lastBlockId = pane.blockOrder[pane.blockOrder.length - 1]
  return lastBlockId ? pane.blocks[lastBlockId] : undefined
}

function getTrailingPartialTagLength(source: string, tag: string) {
  const maxLength = Math.min(source.length, tag.length - 1)

  for (let length = maxLength; length > 0; length -= 1) {
    if (source.slice(-length) === tag.slice(0, length)) {
      return length
    }
  }

  return 0
}

function appendTextBlock(pane: AgentPaneState, content: string) {
  if (!content) {
    return pane
  }

  const lastBlock = getLastBlock(pane)
  if (lastBlock?.type === "text" && lastBlock.assistantPhase === pane.assistantPhase) {
    return {
      ...pane,
      blocks: {
        ...pane.blocks,
        [lastBlock.id]: {
          ...lastBlock,
          content: appendChunk(lastBlock.content, content),
        },
      },
    }
  }

  const blockId = createBlockId("text")
  return {
    ...pane,
    blockOrder: [...pane.blockOrder, blockId],
    blocks: {
      ...pane.blocks,
      [blockId]: {
        assistantPhase: pane.assistantPhase,
        id: blockId,
        type: "text",
        content,
      } satisfies TextBlock,
    },
  }
}

export function appendUpdateToPane(pane: AgentPaneState, content: string) {
  const next = content.trim()
  if (!next) {
    return pane
  }

  const basePane = endThinkSegmentBeforeStructuralBlock(pane)
  const lastBlock = getLastBlock(basePane)
  if (lastBlock?.type === "update" && lastBlock.content === next) {
    return basePane
  }

  const blockId = createBlockId("update")
  return {
    ...basePane,
    blockOrder: [...basePane.blockOrder, blockId],
    blocks: {
      ...basePane.blocks,
      [blockId]: {
        id: blockId,
        type: "update",
        content: next,
      } satisfies UpdateBlock,
    },
  }
}

export function appendPluginNodeToPane(
  pane: AgentPaneState,
  node: WebNodeView
) {
  const basePane = endThinkSegmentBeforeStructuralBlock(pane)
  const existing = basePane.blocks[node.nodeId]
  return {
    ...basePane,
    blockOrder: existing
      ? basePane.blockOrder
      : [...basePane.blockOrder, node.nodeId],
    blocks: {
      ...basePane.blocks,
      [node.nodeId]: {
        id: node.nodeId,
        type: "plugin",
        node,
      } satisfies PluginBlock,
    },
  }
}

function ensureOpenThinkBlock(
  pane: AgentPaneState,
  mode: AgentPaneState["activeThinkMode"]
) {
  if (pane.activeThinkBlockId) {
    const activeBlock = pane.blocks[pane.activeThinkBlockId]
    if (activeBlock?.type === "think") {
      if (pane.activeThinkMode === mode) {
        return pane
      }

      return {
        ...pane,
        activeThinkMode: mode,
      }
    }
  }

  const blockId = createBlockId("think")
  return {
    ...pane,
    activeThinkBlockId: blockId,
    activeThinkMode: mode,
    blockOrder: [...pane.blockOrder, blockId],
    blocks: {
      ...pane.blocks,
      [blockId]: {
        id: blockId,
        type: "think",
        content: "",
        open: true,
      } satisfies ThinkBlock,
    },
  }
}

function appendThinkBlockContent(
  pane: AgentPaneState,
  content: string,
  mode: AgentPaneState["activeThinkMode"]
) {
  const nextPane = ensureOpenThinkBlock(pane, mode)
  const blockId = nextPane.activeThinkBlockId
  if (!blockId) {
    return nextPane
  }

  const activeBlock = nextPane.blocks[blockId]
  if (!activeBlock || activeBlock.type !== "think") {
    return nextPane
  }

  return {
    ...nextPane,
    blocks: {
      ...nextPane.blocks,
      [blockId]: {
        ...activeBlock,
        content: appendChunk(activeBlock.content, content),
        open: true,
      },
    },
  }
}

function closeActiveThinkBlock(pane: AgentPaneState) {
  const blockId = pane.activeThinkBlockId
  if (!blockId) {
    return pane
  }

  const activeBlock = pane.blocks[blockId]
  if (!activeBlock || activeBlock.type !== "think") {
    return {
      ...pane,
      activeThinkBlockId: null,
      activeThinkMode: null,
    }
  }

  return {
    ...pane,
    activeThinkBlockId: null,
    activeThinkMode: null,
    blocks: {
      ...pane.blocks,
      [blockId]: {
        ...activeBlock,
        open: false,
      },
    },
  }
}

function endThinkSegmentBeforeStructuralBlock(pane: AgentPaneState) {
  const nextPane = pane.activeThinkBlockId ? closeActiveThinkBlock(pane) : pane

  if (!nextPane.pendingTagBuffer) {
    return nextPane
  }

  return {
    ...nextPane,
    pendingTagBuffer: "",
  }
}

function consumeTaggedText(pane: AgentPaneState, chunk: string) {
  const openTag = "<think>"
  const closeTag = "</think>"

  let nextPane: AgentPaneState = {
    ...pane,
    pendingTagBuffer: "",
  }
  let rest = `${pane.pendingTagBuffer}${chunk}`

  while (rest.length > 0) {
    if (nextPane.activeThinkBlockId) {
      const closeIndex = rest.indexOf(closeTag)

      if (closeIndex < 0) {
        const trailingLength = getTrailingPartialTagLength(rest, closeTag)
        nextPane = appendThinkBlockContent(
          nextPane,
          rest.slice(0, rest.length - trailingLength),
          "tagged"
        )
        return {
          ...nextPane,
          pendingTagBuffer: rest.slice(rest.length - trailingLength),
        }
      }

      nextPane = appendThinkBlockContent(nextPane, rest.slice(0, closeIndex), "tagged")
      nextPane = closeActiveThinkBlock(nextPane)
      rest = rest.slice(closeIndex + closeTag.length)
      continue
    }

    const openIndex = rest.indexOf(openTag)
    if (openIndex < 0) {
      const trailingLength = getTrailingPartialTagLength(rest, openTag)
      nextPane = appendTextBlock(nextPane, rest.slice(0, rest.length - trailingLength))
      return {
        ...nextPane,
        pendingTagBuffer: rest.slice(rest.length - trailingLength),
      }
    }

    nextPane = appendTextBlock(nextPane, rest.slice(0, openIndex))
    nextPane = ensureOpenThinkBlock(nextPane, "tagged")
    rest = rest.slice(openIndex + openTag.length)
  }

  return nextPane
}

function consumeReasoningText(pane: AgentPaneState, chunk: string) {
  const openTag = "<think>"
  const closeTag = "</think>"

  let nextPane: AgentPaneState = {
    ...pane,
    pendingTagBuffer: "",
  }
  let rest = `${pane.pendingTagBuffer}${chunk}`

  while (rest.length > 0) {
    const openIndex = rest.indexOf(openTag)
    const closeIndex = rest.indexOf(closeTag)

    if (openIndex === 0) {
      nextPane = ensureOpenThinkBlock(nextPane, "tagged")
      rest = rest.slice(openTag.length)
      continue
    }

    if (closeIndex === 0) {
      nextPane = closeActiveThinkBlock(nextPane)
      rest = rest.slice(closeTag.length)
      continue
    }

    const hasOpenTag = openIndex >= 0
    const hasCloseTag = closeIndex >= 0
    const nextTagIndex =
      hasOpenTag && hasCloseTag
        ? Math.min(openIndex, closeIndex)
        : hasOpenTag
          ? openIndex
          : hasCloseTag
            ? closeIndex
            : -1

    if (nextTagIndex < 0) {
      const trailingLength = Math.max(
        getTrailingPartialTagLength(rest, openTag),
        getTrailingPartialTagLength(rest, closeTag)
      )

      nextPane = appendThinkBlockContent(
        nextPane,
        rest.slice(0, rest.length - trailingLength),
        "reasoning"
      )

      return {
        ...nextPane,
        pendingTagBuffer: rest.slice(rest.length - trailingLength),
      }
    }

    nextPane = appendThinkBlockContent(nextPane, rest.slice(0, nextTagIndex), "reasoning")
    rest = rest.slice(nextTagIndex)
  }

  return nextPane
}

export function createEmptyAgentPane(): AgentPaneState {
  return {
    activeThinkBlockId: null,
    activeThinkMode: null,
    pendingTagBuffer: "",
    blockOrder: [],
    blocks: {},
    tools: {},
    receivedTextDelta: false,
  }
}

export function isRenderablePaneBlock(block: PaneBlock | undefined): block is PaneBlock {
  if (!block) return false
  if (block.type !== "text") return true
  return block.content.trim().length > 0 || (block.images?.length ?? 0) > 0
}

export function getPaneBlocks(pane: AgentPaneState) {
  return pane.blockOrder
    .map((blockId) => pane.blocks[blockId])
    .filter(isRenderablePaneBlock)
}

export function getLatestToolByName(pane: AgentPaneState, name: string) {
  for (let index = pane.blockOrder.length - 1; index >= 0; index -= 1) {
    const block = pane.blocks[pane.blockOrder[index]]
    if (block?.type !== "tool") continue
    const tool = pane.tools[block.toolId]
    if (tool?.name === name) return tool
  }
  return null
}

export function hasAgentPaneContent(pane: AgentPaneState) {
  return pane.blockOrder.some((blockId) => isRenderablePaneBlock(pane.blocks[blockId]))
}

export function applyTextDeltaToPane(pane: AgentPaneState, chunk: string) {
  const basePane =
    pane.activeThinkBlockId && pane.activeThinkMode === "reasoning"
      ? closeActiveThinkBlock(pane)
      : pane

  return consumeTaggedText(
    {
      ...basePane,
      receivedTextDelta: true,
    },
    chunk
  )
}

/** Same typed metadata gate for stream, canonical handoff and historical pages. */
export function applyAssistantPhaseToPane(pane: AgentPaneState, event: GatewayChatStreamEvent) {
  const value = event.metadata?.assistant_phase
  const phase: AssistantPhase | undefined = value === "commentary" || value === "partial_answer" || value === "final_answer" ? value : undefined
  if (!phase && event.event !== "assistant.snapshot") return pane
  if (phase === pane.assistantPhase) return pane
  let blocks = pane.blocks
  // A native phase frame belongs to one fixed segment, even if it follows text.
  // Independent history snapshots must never relabel previous messages.
  if (phase && event.event === "model.stream.other" && event.metadata?.transcript_segment) {
    blocks = { ...blocks }
    for (const id of pane.blockOrder) {
      const block = blocks[id]
      if (block?.type === "text") blocks[id] = { ...block, assistantPhase: phase }
    }
  }
  return { ...pane, blocks, assistantPhase: phase }
}

/** Shared by live image events and canonical snapshots. Bytes never enter pane state. */
export function applyAssistantImagesToPane(pane: AgentPaneState, event: GatewayChatStreamEvent) {
  if (event.event !== "model.images" && event.event !== "assistant.snapshot") return pane
  const images = imageReferences(event.metadata?.images)
  if (!images.length) return pane
  const known = new Set(Object.values(pane.blocks).flatMap(block => block.type === "text" ? (block.images ?? []).map(image => image.version_id) : []))
  const additions = images.filter(image => !known.has(image.version_id))
  if (!additions.length) return pane
  const base = closeActiveThinkBlock(pane)
  const lastId = base.blockOrder.at(-1)
  const last = lastId ? base.blocks[lastId] : undefined
  if (last?.type === "text") {
    return { ...base, blocks: { ...base.blocks, [last.id]: { ...last, images: [...(last.images ?? []), ...additions] } } }
  }
  const id = `images-${additions.map(image => image.version_id).join("-")}`
  return { ...base, blockOrder: [...base.blockOrder, id], blocks: { ...base.blocks, [id]: { id, type: "text" as const, content: "", images: additions } } }
}

export function applyMessageToPane(pane: AgentPaneState, content: string) {
  if (pane.receivedTextDelta) {
    return pane
  }

  const basePane =
    pane.activeThinkBlockId && pane.activeThinkMode === "reasoning"
      ? closeActiveThinkBlock(pane)
      : pane

  return consumeTaggedText(basePane, content)
}

/**
 * Apply an independent canonical history segment. Unlike a live fallback
 * snapshot, a new canonical segment must not be suppressed merely
 * because an earlier segment in the same assistant pane emitted text deltas.
 */
export function applyCanonicalMessageToPane(
  pane: AgentPaneState,
  content: string
) {
  const basePane =
    pane.activeThinkBlockId && pane.activeThinkMode === "reasoning"
      ? closeActiveThinkBlock(pane)
      : pane

  return consumeTaggedText(basePane, content)
}

export function applyReasoningDeltaToPane(pane: AgentPaneState, chunk: string) {
  const nextPane = ensureOpenThinkBlock(pane, "reasoning")

  return consumeReasoningText(nextPane, chunk)
}

/**
 * Re-arm only a trailing history think block when the same live run reconnects.
 * History hydration closes every block because it cannot itself prove liveness;
 * the live event projector calls this at the first continued reasoning/text delta.
 */
export function resumeTrailingThinkBlock(pane: AgentPaneState) {
  if (pane.activeThinkBlockId || pane.activeThinkMode) {
    return pane
  }

  const trailingBlock = getLastBlock(pane)
  if (!trailingBlock || trailingBlock.type !== "think" || trailingBlock.open) {
    return pane
  }

  return {
    ...pane,
    activeThinkBlockId: trailingBlock.id,
    activeThinkMode: "tagged" as const,
    blocks: {
      ...pane.blocks,
      [trailingBlock.id]: {
        ...trailingBlock,
        open: true,
      },
    },
  }
}

export function finalizePane(pane: AgentPaneState, fallback?: string) {
  const basePane =
    fallback && !pane.receivedTextDelta ? consumeTaggedText(pane, fallback) : pane

  return {
    ...closeActiveThinkBlock({
      ...basePane,
      pendingTagBuffer: "",
    }),
    pendingTagBuffer: "",
  }
}

/** A blocking need is attached by its result fact, never a reused protocol ID. */
export function findUserInputTool(pane: AgentPaneState, needId: string, runId: string | null) {
  const matches = Object.values(pane.tools).filter(tool => tool.needId === needId &&
    (!runId || !tool.runId || tool.runId === runId) && !tool.responseMessageId)
  return matches.length === 1 ? matches[0] : undefined
}

export function buildToolView(
  pane: AgentPaneState,
  event: GatewayChatStreamEvent,
  getToolId: (event: GatewayChatStreamEvent) => string,
  getToolName: (event: GatewayChatStreamEvent) => string
) {
  let toolId = getToolId(event)
  // A stream resumed midway through an existing call only carries its protocol
  // ID. Join that unfinished canonical occurrence; never join a settled peer.
  if (!getMetadataValue(event.metadata, "transcript_occurrence_id") && !pane.tools[toolId]) {
    const active = Object.values(pane.tools).filter(tool => tool.protocolId === toolId &&
      ["preparing", "pending", "running", "waiting"].includes(tool.status))
    if (active.length === 1) toolId = active[0].id
  }
  const existing =
    pane.tools[toolId] ??
    ({
      id: toolId,
      name: getToolName(event),
      input: "",
      output: "",
      status: "preparing",
    } satisfies ToolCallView)

  const nextTool: ToolCallView = {
    ...existing,
    protocolId:
      getMetadataValue(event.metadata, "tool_call_id") ||
      existing.protocolId ||
      toolId,
    name: getToolName(event) || existing.name,
    runId: event.run_id ?? existing.runId ?? null,
    sessionKey:
      getMetadataValue(event.metadata, "session_key") ||
      existing.sessionKey ||
      null,
  }

  if (event.event === "tool.call.delta" && nextTool.status === "preparing") {
    nextTool.input = appendChunk(
      nextTool.input,
      getMetadataValue(event.metadata, "arguments_delta") || event.content || ""
    )
  } else if (event.event === "tool.call.completed") {
    if (nextTool.status === "preparing") nextTool.status = "pending"
    if (nextTool.status === "pending" && event.metadata?.dispatch_observed === true) {
      nextTool.status = "running"
    }
    nextTool.input =
      getMetadataValue(event.metadata, "full_arguments") || nextTool.input || event.content || ""
  } else if (event.event === "tool.call.dispatched" && nextTool.status === "pending") {
    nextTool.status = "running"
  } else if (event.event === "tool.result") {
    nextTool.workspaceChanges = committedWorkspaceChanges(event.metadata)
    const settlementStatus = toolSettlementStatus(event.metadata)
    nextTool.status = toolCallStatus(settlementStatus, getMetadataBoolean(event.metadata, "success"))
    nextTool.settlementStatus = settlementStatus || existing.settlementStatus
    const duration = event.metadata?.duration_ms
    if (settlementStatus !== "not_started" && typeof duration === "number" && Number.isSafeInteger(duration) && duration >= 0) {
      nextTool.durationMs = duration
    }
    const operation = event.metadata?.tool_operation
    if (operation && typeof operation === "object" && !Array.isArray(operation)) {
      const value = operation as Record<string, unknown>
      if (typeof value.status === "string") nextTool.operation = { status: value.status, replayable: value.replayable === true, executionIdentity: typeof value.execution_identity === "string" ? value.execution_identity : undefined }
      if (nextTool.operation && value.model && typeof value.model === "object") {
        const model = value.model as Record<string, unknown>
        if (typeof model.profile_id === "string" && typeof model.display_name === "string") nextTool.operation.model = { profileId: model.profile_id, displayName: model.display_name }
      }
    }
    if (event.event === "tool.result" && event.metadata?.images !== undefined) nextTool.images = imageReferences(event.metadata.images)
    nextTool.output = appendChunk(nextTool.output, event.content ?? "")
    // Only Gateway settlement metadata can associate an unstarted occurrence
    // with an approval. Tool output itself may contain arbitrary JSON.
    let need = event.metadata?.blocking_need as { kind?: unknown; need_id?: unknown; payload?: { batch_size?: unknown } } | undefined
    if (nextTool.approval) delete nextTool.approval
    if (settlementStatus === "not_started" && need?.kind === "approval" && typeof need.need_id === "string" && need.need_id) {
      const size = need.payload?.batch_size
      nextTool.approval = { needId: need.need_id,
        batchSize: typeof size === "number" && Number.isSafeInteger(size) && size > 0 ? size : undefined }
    }
    if (!need && event.content) {
      try { need = JSON.parse(event.content)?.blocking_need } catch { /* Plain tool output. */ }
    }
    if (need?.kind === "user_input" && typeof need.need_id === "string") nextTool.needId = need.need_id
  }

  return { toolId, tool: nextTool }
}

export function upsertToolInPane(
  pane: AgentPaneState,
  toolId: string,
  tool: ToolCallView
) {
  const hasToolBlock = pane.blockOrder.some((blockId) => {
    const block = pane.blocks[blockId]
    return block?.type === "tool" && block.toolId === toolId
  })

  if (hasToolBlock) {
    return {
      ...pane,
      tools: {
        ...pane.tools,
        [toolId]: tool,
      },
    }
  }

  const basePane = endThinkSegmentBeforeStructuralBlock(pane)
  // One canonical tool occurrence keeps its React identity across history reads.
  const blockId = `tool:${toolId}`
  return {
    ...basePane,
    blockOrder: [...basePane.blockOrder, blockId],
    blocks: {
      ...basePane.blocks,
      [blockId]: {
        id: blockId,
        type: "tool",
        toolId,
      } satisfies ToolBlock,
    },
    tools: {
      ...basePane.tools,
      [toolId]: tool,
    },
  }
}
