import type {
  AgentPaneState,
  PaneBlock,
  ThinkBlock,
  ToolCallView,
} from "../chat-pane-state.ts"
import { hasAgentPaneContent, isRenderablePaneBlock } from "../chat-pane-state.ts"
import { subagentNodeId, type AssistantEntry, type SubagentView } from "../gateway-chat-types.ts"
import type { CommittedWorkspaceChange } from "../model/workspace-mutations.ts"
import { reportSectionNodeId } from "../model/agent-report-turns"
import {
  WEB_NODE_SCHEMA_VERSION,
  createDefaultWebNode,
  type WebNodeStatus,
  type WebNodeView,
} from "../web-node.ts"
import {
  extractWorkspaceArtifacts,
  WORKSPACE_WEB_PLUGIN_ID,
  type WorkspaceArtifactReference,
} from "./workspace-artifacts.ts"

export type TextWebNodePayload = {
  assistantPhase?: import("../chat-pane-state").AssistantPhase
  images?: import("@/lib/image-reference").ImageReference[]
  content: string
  streaming: boolean
}

export type ReasoningWebNodePayload = {
  block: ThinkBlock
  streaming: boolean
}

export type UpdateWebNodePayload = {
  content: string
}

export type ToolWebNodePayload = {
  tool: ToolCallView
  canRespondToUserInput: boolean
}

export type WorkspaceArtifactsWebNodePayload = {
  artifacts: WorkspaceArtifactReference[]
  changes?: CommittedWorkspaceChange[]
}

export type SubagentWebNodePayload = {
  subagent: SubagentView
}

export type SubagentProjection = {
  order: string[]
  records: Record<string, SubagentView>
}

export type ProjectPaneOptions = {
  streaming: boolean
  canRespondToUserInput: boolean
  showWorkspaceArtifacts?: boolean
}

export function showWorkspaceArtifactsForEntry(entry: AssistantEntry) {
  return entry.runId
    ? ["completed", "failed", "cancelled"].includes(entry.runStatus ?? "")
    : entry.status !== "streaming"
}

type CachedProjection = {
  block: PaneBlock
  tool: ToolCallView | undefined
  streaming: boolean
  canRespondToUserInput: boolean
  node: WebNodeView
}

// A returned call is a point-in-time observation. Only a later receipt for
// that exact operation in this pane can settle its earlier running rows.
// Keep the recorded output and call status intact for details and trajectory.
function reconcileOperationObservations(nodes: WebNodeView[], pane: AgentPaneState) {
  const outcomes = new Map<string, string>()
  for (let i = nodes.length - 1; i >= 0; i--) {
    const node = nodes[i]
    if (node.renderer !== "tool" || pane.blocks[node.nodeId]?.type !== "tool") continue
    const payload = node.payload as ToolWebNodePayload | null
    const tool = payload?.tool
    const operation = tool?.operation
    const id = operation?.executionIdentity
    if (!payload || !tool || !operation || !id?.trim() || !tool.runId) continue
    const key = JSON.stringify([tool.runId, id])
    if (tool.settlementStatus === "outcome_unknown" || !["succeeded", "failed", "cancelled"].includes(tool.status)) continue
    if (["completed", "failed", "timed_out", "cancelled"].includes(operation.status)) {
      if (!outcomes.has(key)) outcomes.set(key, operation.status)
      continue
    }
    const status = outcomes.get(key)
    if (!status || (operation.status !== "running" && operation.status !== "queued")) continue
    nodes[i] = { ...node, payload: { ...payload, tool: { ...tool, operation: { ...operation, status } } } }
  }
}

export class WebNodeProjectionCache {
  private readonly previousSections = new WeakMap<AssistantEntry, { first: boolean; canRespond: boolean; showArtifacts: boolean; nodes: WebNodeView[] }>()
  private readonly sectionSource = new WeakMap<WebNodeView, AssistantEntry>()
  answerSource(pane: AgentPaneState, node: WebNodeView, entry: AssistantEntry) {
    return this.isDeclaredNode(pane, node) ? null : this.sectionSource.get(node) ?? entry
  }

  private readonly sectionDeclaration = new WeakMap<WebNodeView, boolean>()

  isDeclaredNode(pane: AgentPaneState, node: WebNodeView) {
    return this.sectionDeclaration.get(node) ?? (pane.blocks[node.nodeId]?.type === "plugin")
  }
  private readonly cache = new Map<string, CachedProjection>()
  private artifactSignature = ""
  private artifactNode: WebNodeView<WorkspaceArtifactsWebNodePayload> | null = null
  private readonly subagentNodes = new Map<
    string,
    { subagent: SubagentView; node: WebNodeView<SubagentWebNodePayload> }
  >()

  project(
    pane: AgentPaneState,
    options: ProjectPaneOptions,
    subagents?: SubagentProjection,
    reportTurn?: AssistantEntry["reportTurn"]
  ): WebNodeView[] {
    const visibleBlockIds = pane.blockOrder.filter((blockId) =>
      isRenderablePaneBlock(pane.blocks[blockId])
    )
    const lastBlockId = visibleBlockIds.at(-1)
    const liveNodeIds = new Set(visibleBlockIds)
    const nodes = visibleBlockIds.flatMap((blockId) => {
      const block = pane.blocks[blockId]
      if (!block) return []
      const tool = block.type === "tool" ? pane.tools[block.toolId] : undefined
      const streaming = options.streaming && block.id === lastBlockId
      const cached = this.cache.get(block.id)
      if (
        cached?.block === block &&
        cached.tool === tool &&
        cached.streaming === streaming &&
        cached.canRespondToUserInput === options.canRespondToUserInput
      ) {
        return [cached.node]
      }

      const node = projectPaneBlockToWebNode(pane, block, {
        ...options,
        streaming,
      })
      this.cache.set(block.id, {
        block,
        tool,
        streaming,
        canRespondToUserInput: options.canRespondToUserInput,
        node,
      })
      return [node]
    })

    reconcileOperationObservations(nodes, pane)
    for (const nodeId of this.cache.keys()) {
      if (!liveNodeIds.has(nodeId)) this.cache.delete(nodeId)
    }
    const artifactsById = new Map<string, WorkspaceArtifactReference>()
    const changesByPath = new Map<string, CommittedWorkspaceChange>()
    for (const blockId of pane.blockOrder) {
      const block = pane.blocks[blockId]
      if (block?.type !== "tool") continue
      const tool = pane.tools[block.toolId]
      if (!tool || tool.status !== "succeeded") continue
      for (const artifact of extractWorkspaceArtifacts(tool)) artifactsById.set(artifact.artifactId, artifact)
      for (const change of tool.workspaceChanges ?? []) {
        if (change.action !== "write_file" && change.path) {
          changesByPath.set(JSON.stringify([change.workspaceId, change.objectId, change.action, change.path]), change)
        }
      }
    }
    const artifacts = [...artifactsById.values()]
    const changes = [...changesByPath.values()]
    const artifactSignature = JSON.stringify([artifacts, changes])
    if (artifactSignature !== this.artifactSignature) {
      this.artifactSignature = artifactSignature
      this.artifactNode = artifacts.length || changes.length
        ? {
            schemaVersion: WEB_NODE_SCHEMA_VERSION,
            pluginId: WORKSPACE_WEB_PLUGIN_ID,
            renderer: "artifact-stack",
            nodeId: `workspace-artifacts-${artifacts[0]?.artifactId ?? changesByPath.keys().next().value}`,
            status: "settled",
            payload: { artifacts, changes },
            fallback: {
              title: "Workspace artifacts",
              localizationKey: "workspaceArtifacts",
              summary: [...artifacts, ...changes].map((item) => item.path).join(", "),
            },
          }
        : null
    }
    const projectedSubagents = (subagents?.order ?? []).flatMap((subagentId) => {
      const subagent = subagents?.records[subagentId]
      if (!subagent || !hasAgentPaneContent(subagent)) return []
      const cached = this.subagentNodes.get(subagentId)
      if (cached?.subagent === subagent) return [cached.node]
      const node = createDefaultWebNode<SubagentWebNodePayload>({
        renderer: "subagent",
        nodeId: subagentNodeId(subagentId),
        status: subagent.status === "streaming" ? "running" : "settled",
        payload: { subagent },
        fallback: { title: subagent.name },
      })
      this.subagentNodes.set(subagentId, { subagent, node })
      return [node]
    })
    const liveSubagentIds = new Set(subagents?.order ?? [])
    for (const subagentId of this.subagentNodes.keys()) {
      if (!liveSubagentIds.has(subagentId)) this.subagentNodes.delete(subagentId)
    }
    const current = [
      ...nodes,
      ...projectedSubagents,
      ...(options.showWorkspaceArtifacts !== false && this.artifactNode ? [this.artifactNode] : []),
    ]
    if (!reportTurn) return current
    let answerIndex = reportTurn.length - 1
    while (answerIndex >= 0 && reportTurn[answerIndex].role !== "assistant") answerIndex--
    return reportTurn.flatMap((part, index) => {
      if (part.role === "agent-report") return [createDefaultWebNode({
        nodeId: `report:${part.id}`, renderer: "agent-report", status: "settled",
        payload: part.report, fallback: { title: part.report.name },
      })]
      const cached = index === answerIndex ? undefined : this.previousSections.get(part)
      const showArtifacts = options.showWorkspaceArtifacts !== false
      if (cached?.canRespond === options.canRespondToUserInput && cached.first === (index === 0) && cached.showArtifacts === showArtifacts) return cached.nodes
      const projected = index === answerIndex ? current : new WebNodeProjectionCache().project(part.pane,
        { streaming: false, canRespondToUserInput: options.canRespondToUserInput, showWorkspaceArtifacts: showArtifacts },
        { order: part.subagentOrder, records: part.subagents })
      const nodes = projected.map(node => {
        // Tool IDs may be reused under different input anchors. Scope display
        // keys only; protocol IDs and active human need identities stay intact.
        const nodeId = reportSectionNodeId(part, index, node.nodeId)
        const scoped = nodeId === node.nodeId ? node : { ...node, nodeId }
        this.sectionSource.set(scoped, part)
        this.sectionDeclaration.set(scoped, part.pane.blocks[node.nodeId]?.type === "plugin")
        return scoped
      })
      if (index !== answerIndex) this.previousSections.set(part, { first: index === 0, canRespond: options.canRespondToUserInput, showArtifacts, nodes })
      return nodes
    })
  }
}

function nodeStatus(streaming: boolean): WebNodeStatus {
  return streaming ? "running" : "settled"
}

export function projectPaneBlockToWebNode(
  pane: AgentPaneState,
  block: PaneBlock,
  options: ProjectPaneOptions
): WebNodeView {
  if (block.type === "plugin") {
    return block.node
  }
  if (block.type === "text") {
    return createDefaultWebNode<TextWebNodePayload>({
      renderer: "text",
      nodeId: block.id,
      status: nodeStatus(options.streaming),
      payload: { content: block.content, images: block.images, streaming: options.streaming, assistantPhase: block.assistantPhase },
      fallback: { title: "Text", summary: block.content.slice(0, 160) },
    })
  }

  if (block.type === "think") {
    return createDefaultWebNode<ReasoningWebNodePayload>({
      renderer: "reasoning",
      nodeId: block.id,
      status: block.open ? "running" : "settled",
      payload: { block, streaming: options.streaming && block.open },
      fallback: { title: "Reasoning", summary: block.content.slice(-160) },
    })
  }

  if (block.type === "update") {
    return createDefaultWebNode<UpdateWebNodePayload>({
      renderer: "update",
      nodeId: block.id,
      status: nodeStatus(options.streaming),
      payload: { content: block.content },
      fallback: { title: "Update", summary: block.content.slice(0, 160) },
    })
  }

  const tool = pane.tools[block.toolId]
  return createDefaultWebNode<ToolWebNodePayload | null>({
    renderer: "tool",
    nodeId: block.id,
    status: tool?.status === "preparing" ? "pending" : tool?.status ?? "failed",
    payload: tool
      ? { tool, canRespondToUserInput: options.canRespondToUserInput }
      : null,
    fallback: { title: tool?.name || "Tool" },
  })
}
