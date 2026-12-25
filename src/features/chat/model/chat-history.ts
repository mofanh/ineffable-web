import { readGoalCommandRecord } from "../api/conversation-goal"
import type { ApprovalEntry } from "../gateway-chat-types"
import { imageReferences } from "@/lib/image-reference"
import { mergeAssistantSegments, transcriptSegment, updateUserInputTool } from "./assistant-segments"
import { parseInputProgress } from "./input-progress"
import { contextRecordEntry, contextRecordPageEntry, type ContextRecord, type ContextRecordCursor } from "./context-records"
import { canonicalReplyTo } from "./agent-report-turns"
import { humanInputResponseIdentity, reconcileHumanInputAnswers, inputBoundaryForRun } from "./human-input-timeline"
import {
  applyCanonicalMessageToPane,
  applyMessageToPane,
  applyAssistantPhaseToPane,
  applyAssistantImagesToPane,
  applyReasoningDeltaToPane,
  applyTextDeltaToPane,
  appendUpdateToPane,
  buildToolView,
  findUserInputTool,
  createEmptyAgentPane,
  finalizePane,
  type AgentPaneState,
  upsertToolInPane,
} from "@/features/chat/chat-pane-state"
import {
  createEmptySubagent,
  createMessageId,
  getSubagentId,
  getSubagentName,
  getToolCallId,
  getToolName,
  isReasoningEvent,
  isSubScope,
  isTextDeltaEvent,
  isToolEvent,
} from "@/features/chat/gateway-chat-helpers"
import type {
  AssistantEntry,
  CapabilityExposureSummary,
  ChatEntry,
  SubagentView,
} from "@/features/chat/gateway-chat-types"
import {
  approvalNeedFromMessage,
  type UserInputNeed,
  readPlanReviewRecord,
} from "@/features/chat/model/chat-parsing"
import type {
  Conversation,
  ConversationMessageRecord,
  ConversationMessagesResponse,
} from "@/features/chat/api/chat-api"
import type { CanonicalComposerRuntimeSelection } from "@/features/chat/model/composer-runtime-selection"
import type { GatewayChatStreamEvent } from "@/lib/api/chat/gateway-events"
import { projectDeclaredWebNode } from "@/features/chat/runtime/plugin-web-node-projection"
import { canonicalMessagesToGatewayEvents } from "@/features/chat/model/canonical-message-event"

// History replay invariants:
// 1. Replay must rebuild the same structural blocks the live SSE path produced.
// 2. Distinct output segments must be preserved by their message identity.
// 3. Structural records such as tool_call/tool_result must be preserved verbatim so
//    tool blocks and their ordering survive the post-stream resync path.

export function findLatestConversationRuntimeSelection(
  messages: ConversationMessageRecord[],
  preference?: ConversationMessagesResponse["latest_input_runtime_preference"]
): CanonicalComposerRuntimeSelection | null {
  if (preference !== undefined) {
    if (!preference || !Number.isSafeInteger(preference.canonical_seq) || preference.canonical_seq <= 0 ||
        typeof preference.model_profile_id !== "string" || !preference.model_profile_id.trim()) return null
    return {
      canonicalSeq: preference.canonical_seq,
      modelProfileId: preference.model_profile_id,
      sandboxEnvironmentId: typeof preference.sandbox_environment_id === "string" ? preference.sandbox_environment_id : "",
      ...(typeof preference.reasoning_effort === "string" ? { reasoningEffort: preference.reasoning_effort } : {}),
    }
  }

  // Older transcript projections carry preferences on the input entry itself.
  const goalInputs = new Set<ConversationMessageRecord>()
  const goalRuns = new Set<string>()
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]
    if (message.role !== "user") continue

    const metadata = message.metadata_json
    const progress = metadata?.input_progress
    const input = parseInputProgress(progress)
    if (metadata?.goal_source || input?.goal_source) {
      goalInputs.add(message)
      const runId = input?.run_id ?? message.run_id
      if (runId) goalRuns.add(runId)
      continue
    }
    if (progress && typeof progress === "object" && "kind" in progress && progress.kind === "guided") continue
    const modelProfileId =
      typeof metadata?.model_profile_id === "string"
        ? metadata.model_profile_id.trim()
        : ""
    if (!modelProfileId) continue

    const sandbox = metadata?.sandbox
    const sandboxEnvironmentId =
      sandbox &&
      typeof sandbox === "object" &&
      !Array.isArray(sandbox) &&
      "environment_id" in sandbox &&
      typeof sandbox.environment_id === "string"
        ? sandbox.environment_id.trim()
        : ""

    const reasoning = metadata?.model_reasoning
    const effort = reasoning && typeof reasoning === "object" && "requested_effort" in reasoning
      ? reasoning.requested_effort : undefined
    return {
      modelProfileId,
      sandboxEnvironmentId,
      ...(message.canonical_seq != null ? { canonicalSeq: message.canonical_seq } : {}),
      ...(typeof effort === "string" ? { reasoningEffort: effort } : {}),
    }
  }

  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]
    if (goalInputs.has(message) || (message.run_id && goalRuns.has(message.run_id))) continue
    const projectedModelProfileId = message.model_profile_id?.trim()
    if (projectedModelProfileId) {
      return {
        modelProfileId: projectedModelProfileId,
        sandboxEnvironmentId: null,
      }
    }
  }

  return null
}

export function createAssistantEntry(
  status: AssistantEntry["status"],
  runId?: string | null
): AssistantEntry {
  return {
    id: createMessageId("assistant"),
    role: "assistant",
    runId: runId ?? null,
    definitionFingerprint: null,
    agentId: null,
    modelProfileId: null,
    sandboxEnvironmentId: null,
    runStartedAt: null,
    runCompletedAt: null,
    runDurationMs: null,
    capabilityExposure: null,
    createdAt: null,
    status,
    pane: createEmptyAgentPane(),
    subagentOrder: [],
    subagents: {},
  }
}

function parseCapabilityExposureSummary(
  metadata: ConversationMessageRecord["metadata_json"]
): CapabilityExposureSummary | null {
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) return null
  const value = metadata.capability_exposure
  if (!value || typeof value !== "object" || Array.isArray(value)) return null
  const summary = value as Record<string, unknown>

  const mode = summary.mode
  if (mode !== "smart" && mode !== "clean" && mode !== "full" && mode !== "custom") {
    return null
  }
  const count = (key: string) => {
    const candidate = summary[key]
    return typeof candidate === "number" && Number.isSafeInteger(candidate) && candidate >= 0
      ? candidate
      : null
  }
  const authorizedCount = count("authorized_count")
  const initialExposedCount = count("initial_exposed_count")
  const prefetchedCount = count("prefetched_count")
  const activatedCount = count("activated_count")
  const finalExposedCount = count("final_exposed_count")
  const deferredCount = count("deferred_count")
  const stableCount = count("stable_count")
  const dynamicCount = count("dynamic_count")
  const schemaBytes = count("schema_bytes")
  const planHash =
    typeof summary.plan_hash === "string" ? summary.plan_hash.trim() : ""
  if (
    authorizedCount == null ||
    initialExposedCount == null ||
    prefetchedCount == null ||
    activatedCount == null ||
    finalExposedCount == null ||
    deferredCount == null ||
    stableCount == null ||
    dynamicCount == null ||
    schemaBytes == null ||
    !planHash
  ) {
    return null
  }

  return {
    mode,
    authorizedCount,
    initialExposedCount,
    prefetchedCount,
    activatedCount,
    finalExposedCount,
    deferredCount,
    stableCount,
    dynamicCount,
    schemaBytes,
    planHash,
  }
}

export function findAssistantEntryIdForRun(
  entries: ChatEntry[],
  runId: string | null | undefined
) {
  const normalizedRunId = runId?.trim()
  if (!normalizedRunId) return null

  const boundary = inputBoundaryForRun(entries, normalizedRunId)
  const hasLaterInput = entries.some((entry) => entry.role === "user" &&
    (entry.humanInputResponse?.runId === normalizedRunId || (entry.inputProgress?.kind === "guided" &&
      entry.inputProgress.phase === "accepted" && entry.inputProgress.run_id === normalizedRunId)))
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const entry = entries[index]
    if (entry.role === "assistant" && entry.runId === normalizedRunId &&
        (boundary == null || (!hasLaterInput && !entry.timelineUnitId) || entry.timelineUnitId === `run:${normalizedRunId}:anchor:${boundary + 1}`)) {
      return entry.id
    }
  }

  return null
}

export function getLiveConversationRun(conversation: Pick<Conversation, "current_run"> | null) {
  if (!conversation?.current_run) {
    return null
  }

  return ["streaming", "queued", "running"].includes(conversation.current_run.status) ||
    (conversation.current_run.status === "suspended" && conversation.current_run.resume_mode === "automatic")
    ? conversation.current_run
    : null
}

export function applyEventToPaneState(
  pane: AgentPaneState,
  event: GatewayChatStreamEvent
) {
  const eventName = event.event
  const content = event.content ?? ""
  pane = applyAssistantPhaseToPane(pane, event)

  const nextPane = isTextDeltaEvent(eventName)
    ? applyTextDeltaToPane(pane, content)
    : isReasoningEvent(eventName)
      ? applyReasoningDeltaToPane(pane, content)
      : eventName === "assistant.snapshot"
        ? event.stream === "history"
          ? applyCanonicalMessageToPane(pane, content)
          : applyMessageToPane(pane, content)
        : appendUpdateToPane(pane, content)
  return projectDeclaredWebNode(applyAssistantImagesToPane(nextPane, event), event)
}

function getMessageReasoningContent(message: ConversationMessageRecord) {
  const contentJson =
    message.content_json && typeof message.content_json === "object"
      ? message.content_json
      : null
  const metadata =
    message.metadata_json && typeof message.metadata_json === "object"
      ? message.metadata_json
      : null

  const contentJsonReasoning = contentJson?.reasoning_content
  if (typeof contentJsonReasoning === "string" && contentJsonReasoning.trim()) {
    return contentJsonReasoning
  }

  const metadataReasoning = metadata?.reasoning_content
  if (typeof metadataReasoning === "string" && metadataReasoning.trim()) {
    return metadataReasoning
  }

  const matches = Array.from(
    message.content.matchAll(/<think>([\s\S]*?)<\/think>/g)
  )
    .map((match) => match[1]?.trim() ?? "")
    .filter(Boolean)

  return matches.length > 0 ? matches.join("\n\n") : ""
}

function hasRenderableConversationMessageContent(
  message: ConversationMessageRecord
) {
  if (message.message_type === "process_summary") return true
  if (message.message_type === "goal_control") {
    return Boolean(readGoalCommandRecord(message.metadata_json))
  }
  if (message.message_type === "plan_review") {
    return Boolean(readPlanReviewRecord(message.metadata_json?.plan_review))
  }
  if (
    message.message_type === "tool_call" ||
    message.message_type === "tool_call_draft" ||
    message.message_type === "tool_result"
  ) {
    return true
  }
  if (message.content.trim() || imageReferences(message.metadata_json?.images).length > 0) {
    return true
  }

  return Boolean(
    approvalNeedFromMessage(message) || getMessageReasoningContent(message).trim() ||
      (message.metadata_json &&
        typeof message.metadata_json === "object" &&
        message.metadata_json.web_view !== undefined)
  )
}

export function projectConversationMessageEvents(
  messages: ConversationMessageRecord[],
  runId?: string | null
): GatewayChatStreamEvent[] {
  return canonicalMessagesToGatewayEvents(
    messages.map((message) => ({
      role: message.role,
      messageType: message.message_type,
      content: message.content,
      reasoningContent:
        message.role === "assistant" || message.message_type === "output"
          ? getMessageReasoningContent(message)
          : null,
      metadata:
        message.metadata_json && typeof message.metadata_json === "object"
          ? { ...message.metadata_json }
          : null,
      runId: message.run_id,
      conversationId: message.conversation_id,
      createdAt: message.created_at,
    })),
    {
      stream: "history",
      phase: "history",
      defaultRunId: runId,
      conversationId: messages[0]?.conversation_id,
    }
  )
}

export function buildAssistantEntryFromMessages(
  messages: ConversationMessageRecord[],
  buildSegments = true
): AssistantEntry {
  if (buildSegments && messages.some(message => transcriptSegment(message.metadata_json))) {
    const groups = new Map<string, ConversationMessageRecord[]>()
    for (const message of messages) {
      const key = transcriptSegment(message.metadata_json)?.id ?? "legacy"
      const group = groups.get(key) ?? []
      group.push(message)
      groups.set(key, group)
    }
    const shell = buildAssistantEntryFromMessages(messages, false)
    shell.segments = {}
    for (const [key, group] of groups) {
      const fragment = buildAssistantEntryFromMessages(group, false)
      fragment.segmentIdentity = transcriptSegment(group[0].metadata_json) ?? undefined
      shell.segments[key] = fragment
    }
    return mergeAssistantSegments({ ...shell, segments: {} }, shell)
  }
  const first = messages[0]
  const runId =
    messages.find((message) => message.run_id)?.run_id ??
    null
  const definitionFingerprint =
    messages.find((message) => message.definition_fingerprint)
      ?.definition_fingerprint ??
    null
  const agentId = messages.find((message) => message.agent_id)?.agent_id ?? null
  const modelProfileId =
    messages.find((message) => message.model_profile_id)?.model_profile_id ?? null
  const sandboxEnvironmentId =
    messages.find((message) => message.sandbox_environment_id)
      ?.sandbox_environment_id ?? null
  const runStartedAt =
    messages.find((message) => message.run_started_at)?.run_started_at ?? null
  const runCompletedAt =
    messages.find((message) => message.run_completed_at)?.run_completed_at ?? null
  const runDurationMs =
    messages.find((message) => Number.isFinite(message.run_duration_ms))
      ?.run_duration_ms ?? null
  const capabilityExposure = messages.reduce<CapabilityExposureSummary | null>(
    (latest, message) =>
      parseCapabilityExposureSummary(message.metadata_json) ?? latest,
    null
  )
  const createdAt = messages.reduce<string | null>((latest, message) => {
    const timestamp = Date.parse(message.created_at)
    if (!Number.isFinite(timestamp)) return latest
    return latest == null || timestamp > Date.parse(latest) ? message.created_at : latest
  }, null)
  const timelineUnitId =
    messages.find((message) => message.timeline_unit_id)?.timeline_unit_id ?? null
  const timelineSeq = messages.reduce<number | null>(
    (earliest, message) =>
      Number.isSafeInteger(message.timeline_seq) &&
      (earliest == null || message.timeline_seq < earliest)
        ? message.timeline_seq
        : earliest,
    null
  )
  const canonicalTail = messages.reduce<ConversationMessageRecord | undefined>(
    (latest, message) => {
      const sequence = message.canonical_seq ?? Number.NaN
      return Number.isSafeInteger(sequence) && sequence > (latest?.canonical_seq ?? -1)
        ? message
        : latest
    },
    undefined
  )
  const canonicalReplyMessageSeq = canonicalTail?.role === "assistant" && canonicalTail.message_type === "output" &&
    canonicalTail.metadata_json?.assistant_phase !== "commentary" &&
    (canonicalTail.content.trim() || imageReferences(canonicalTail.metadata_json?.images).length > 0)
    ? canonicalTail.canonical_seq ?? undefined : undefined
  let pane = createEmptyAgentPane()
  const subagents: Record<string, SubagentView> = {}
  const subagentOrder: string[] = []


  const historyProcess = messages.find(message => message.message_type === "process_summary")
  const historyEvents = projectConversationMessageEvents(historyProcess
    ? messages.filter(message => message !== historyProcess) : messages, runId)

  historyEvents.forEach((event) => {
    // Each canonical/projected message is an independent segment. Never collapse
    // different identities by scope or infer cumulative content from a prefix.
    if (isSubScope(event)) {
      const subagentId = getSubagentId(event) || `subagent-${event.seq}`
      const subagentName = getSubagentName(event)
      const existing =
        subagents[subagentId] ?? createEmptySubagent(subagentId, subagentName)
      const nextSubagent = isToolEvent(event.event)
        ? (() => {
            const { toolId, tool } = buildToolView(
              existing,
              event,
              getToolCallId,
              getToolName
            )
            return projectDeclaredWebNode(
              upsertToolInPane(existing, toolId, tool),
              event
            ) as SubagentView
          })()
        : ({
            ...applyEventToPaneState(existing, event),
            id: existing.id,
            name: subagentName,
            status: existing.status,
          } as SubagentView)

      subagents[subagentId] = {
        ...nextSubagent,
        id: subagentId,
        name: subagentName,
        status: "done",
      }
      if (!subagentOrder.includes(subagentId)) {
        subagentOrder.push(subagentId)
      }
      return
    }

    if (isToolEvent(event.event)) {
      const { toolId, tool } = buildToolView(pane, event, getToolCallId, getToolName)
      pane = projectDeclaredWebNode(upsertToolInPane(pane, toolId, tool), event)
      return
    }

    pane = applyEventToPaneState(pane, event)
  })

  const finalizedSubagents = Object.fromEntries(
    subagentOrder.map((subagentId) => {
      const subagent =
        subagents[subagentId] ?? createEmptySubagent(subagentId, subagentId)
      return [
        subagentId,
        {
          ...finalizePane(subagent),
          id: subagent.id,
          name: subagent.name,
          status: "done" as const,
        },
      ]
    })
  ) as Record<string, SubagentView>

  return {
    id: timelineUnitId ?? first?.id ?? createMessageId("assistant"),
    role: "assistant",
    runId,
    definitionFingerprint,
    agentId,
    modelProfileId,
    sandboxEnvironmentId,
    runStartedAt,
    runCompletedAt,
    runDurationMs,
    runStatus: messages.find(message => message.run_status)?.run_status ?? null,
    capabilityExposure,
    createdAt: canonicalReplyMessageSeq !== undefined ? canonicalTail?.created_at ?? createdAt : createdAt,
    canonicalMessageSeqEnd: canonicalTail?.canonical_seq ?? null,
    canonicalReplyMessageSeq,
    canonicalReplyTo: canonicalReplyTo(messages.find(message => Number.isSafeInteger(message.canonical_seq) &&
      message.metadata_json?.response_to_message_seq != null)?.metadata_json),
    historyMessages: messages,
    ...(historyProcess ? { historyProcess } : {}),
    timelineSeq,
    timelineUnitId,
    status: "done",
    pane: finalizePane(pane),
    subagentOrder,
    subagents: finalizedSubagents,
  }
}

function rawHistorySegment(entry: AssistantEntry): AssistantEntry | undefined {
  return entry.segments ? entry.segments.legacy : entry
}

/** A tail refresh owns its covered rows. Preserve the previously loaded raw
 * prefix even when the same page also contains identified model segments. */
export function patchAssistantHistory(previous: AssistantEntry, next: AssistantEntry): AssistantEntry {
  // A later live handoff can overlap an older, settled turn. Its raw tail
  // must not overwrite a whole-turn locator, nor can a locator erase a live pane.
  if (next.historyProcess && !previous.historyProcess) return previous
  if (previous.historyProcess && !next.historyProcess && previous.runStatus === next.runStatus &&
    (previous.canonicalMessageSeqEnd ?? -1) >= (next.canonicalMessageSeqEnd ?? 0)) return previous
  const prior = rawHistorySegment(previous)
  const incoming = rawHistorySegment(next)
  if (prior?.historyMessages?.length && incoming?.historyMessages?.length) {
    const ids = new Set(incoming.historyMessages.map(message => message.id))
    const overlap = prior.historyMessages.findIndex(message => ids.has(message.id))
    const first = Math.min(...incoming.historyMessages.map(message => message.canonical_seq ?? Infinity))
    const prefix = overlap >= 0 ? prior.historyMessages.slice(0, overlap)
      : prior.historyMessages.filter(message => message.canonical_seq != null &&
          Number.isFinite(first) && message.canonical_seq < first)
    const legacy = prependUnsegmentedHistory(incoming, { ...prior, historyMessages: prefix })
    if (!previous.segments && !next.segments) return legacy
    next = { ...next, segments: { ...next.segments, legacy } }
  }
  return previous.segments || next.segments ? mergeAssistantSegments(previous, next) : next
}

/** Prepend only unseen message identities; preserve the current live pane tail. */
export function prependAssistantHistory(current: AssistantEntry, older: AssistantEntry): AssistantEntry {
  if (!current.segments && !older.segments) return prependUnsegmentedHistory(current, older)
  // A page containing only raw canonical rows has no segments object. Merge
  // these rows into the same slot used by an unsplit mixed history page.
  const prefix = rawHistorySegment(older)
  if (!prefix) return mergeAssistantSegments(current, older, false)
  const tail = rawHistorySegment(current)
  const legacy = tail ? prependUnsegmentedHistory(tail, prefix) : prefix
  return mergeAssistantSegments({ ...current, segments: { ...current.segments, legacy } }, older, false)
}

function prependUnsegmentedHistory(current: AssistantEntry, older: AssistantEntry) {
  const loaded = new Set(current.historyMessages?.map(message => message.id))
  const missing = older.historyMessages?.filter(message => !loaded.has(message.id)) ?? []
  if (!missing.length) return current
  const prefix = buildAssistantEntryFromMessages(missing)
  const prependPane = (before: AgentPaneState, after: AgentPaneState): AgentPaneState => {
    const prefixOrder = before.blockOrder.filter(id => {
      const block = before.blocks[id]
      return block.type !== "tool" || !after.tools[block.toolId]
    })
    return { ...after, blockOrder: [...prefixOrder, ...after.blockOrder],
      blocks: { ...before.blocks, ...after.blocks }, tools: { ...before.tools, ...after.tools } }
  }
  const subagentOrder = [...new Set([...prefix.subagentOrder, ...current.subagentOrder])]
  const subagents = { ...current.subagents }
  for (const id of prefix.subagentOrder) {
    const existing = current.subagents[id]
    subagents[id] = existing
      ? { ...existing, ...prependPane(prefix.subagents[id], existing) }
      : prefix.subagents[id]
  }
  return { ...current, pane: prependPane(prefix.pane, current.pane), subagentOrder, subagents,
    historyMessages: [...missing, ...(current.historyMessages ?? [])] }
}

export function mapConversationMessagesToEntries(
  messages: ConversationMessageRecord[],
  contextRecords: ContextRecord[] = [],
  contextRecordCursor?: ContextRecordCursor,
): ChatEntry[] {
  const entries: ChatEntry[] = []
  let pendingAssistantMessages: ConversationMessageRecord[] = []
  let pendingAssistantRunId: string | null = null
  let pendingAssistantTimelineUnitId: string | null = null
  let pendingApprovals: ApprovalEntry[] = []
  const seenApprovals = new Set<string>()

  const appendApproval = (target: ChatEntry[], approval: ApprovalEntry, message: ConversationMessageRecord) => {
    if (seenApprovals.has(approval.id)) return
    seenApprovals.add(approval.id)
    if (message.message_type === "process_summary") {
      const need = message.metadata_json?.blocking_need as { first_result_seq?: number; payload?: { batch_size?: number } }
      const first = need?.first_result_seq
      const size = need?.payload?.batch_size ?? 1
      const replay = message.run_id && message.metadata_json?.history_replay_run === message.run_id ? message.run_id : undefined
      const end = replay ? Number(message.metadata_json?.history_position) : message.canonical_seq
      // A canonical message contains all calls. Event replay emits one
      // occurrence per call before the first settlement.
      const start = first && first - (replay ? size : 1)
      if (start && first && Number.isSafeInteger(first) && Number.isSafeInteger(size) && size > 0 &&
          start >= Number(message.metadata_json?.history_first_seq) && first + size - 1 <= (end ?? 0)) {
        approval.historyBatch = { view: "process", conversation: message.conversation_id,
          marker: message.id, replay, from: start, through: first + size - 1, detail: true }
      }
    }
    target.push({ ...approval, timelineSeq: message.timeline_seq })
  }

  const flushAssistantMessages = () => {
    if (!pendingAssistantMessages.length) {
      return
    }

    entries.push(buildAssistantEntryFromMessages(pendingAssistantMessages), ...pendingApprovals)
    pendingAssistantMessages = []
    pendingApprovals = []
    pendingAssistantRunId = null
    pendingAssistantTimelineUnitId = null
  }

  messages
    .filter(hasRenderableConversationMessageContent)
    .forEach((message) => {
      if (message.role === "user" || message.message_type === "input") {
        flushAssistantMessages()
        entries.push({
          id: message.timeline_unit_id || message.id,
          role: "user",
          createdAt: message.created_at,
          images: imageReferences(message.metadata_json?.images),
          inputRequestId: typeof message.metadata_json?.input_request_id === "string" ? message.metadata_json.input_request_id : undefined,
          inputProgress: parseInputProgress(message.metadata_json?.input_progress),
          humanInputResponse: humanInputResponseIdentity(message.run_id, message.metadata_json),
          content: message.content,
          timelineSeq: message.timeline_seq,
          timelineUnitId: message.timeline_unit_id,
        })
        return
      }

      // The first settlement in an approval batch also carries the human need.
      // Keep the complete batch in its reply and give the approval its own row.
      const approvalEntry = approvalNeedFromMessage(message)
      const carriesTool = message.message_type === "process_summary" || message.message_type === "tool_call" ||
        ((message.role === "tool" || message.message_type === "tool_result") &&
          Boolean(message.metadata_json?.tool_call_id || message.metadata_json?.transcript_occurrence_id))
      if (approvalEntry && !carriesTool) {
        if (message.timeline_unit_id && message.timeline_unit_id === pendingAssistantTimelineUnitId) {
          appendApproval(pendingApprovals, approvalEntry, message)
        } else {
          flushAssistantMessages()
          appendApproval(entries, approvalEntry, message)
        }
        return
      }

      if (
        message.role === "assistant" ||
        message.role === "tool" ||
        message.message_type === "output" ||
        message.message_type === "tool_call" ||
        message.message_type === "tool_result"
      ) {
        const messageRunId = message.run_id ?? null
        const messageTimelineUnitId = message.timeline_unit_id || null
        if (
          pendingAssistantMessages.length > 0 &&
          ((pendingAssistantTimelineUnitId &&
            messageTimelineUnitId &&
            pendingAssistantTimelineUnitId !== messageTimelineUnitId) ||
            (!pendingAssistantTimelineUnitId &&
              pendingAssistantRunId &&
              messageRunId &&
              pendingAssistantRunId !== messageRunId))
        ) {
          flushAssistantMessages()
        }

        pendingAssistantMessages.push(message)
        if (approvalEntry) appendApproval(pendingApprovals, approvalEntry, message)
        pendingAssistantRunId = messageRunId
        pendingAssistantTimelineUnitId = messageTimelineUnitId
        return
      }

      const goalCommand = message.message_type === "goal_control"
        ? readGoalCommandRecord(message.metadata_json)
        : undefined
      if (message.message_type === "goal_control" && !goalCommand) return
      if (message.message_type === "plan_control") return
      const planReview = message.message_type === "plan_review"
        ? readPlanReviewRecord(message.metadata_json?.plan_review) : undefined

      flushAssistantMessages()
      entries.push({
        id: message.timeline_unit_id || message.id,
        role: "system",
        goalCommand,
        planReview,
        planReviewDismissed: planReview && message.metadata_json?.plan_review_dismissed === true,
        taskResult: parseTaskResult(message.metadata_json?.task_result),
        content: goalCommand?.text ?? message.content,
        timelineSeq: message.timeline_seq,
        timelineUnitId: message.timeline_unit_id,
      })
    })

  flushAssistantMessages()
  for (const record of contextRecords) {
    const entry = contextRecordEntry(record)
    if (entry) entries.push(entry)
  }
  if (contextRecordCursor) entries.push(contextRecordPageEntry(contextRecordCursor))
  return reconcileHumanInputAnswers(entries)
}

export function reconcilePendingUserInput(
  entries: ChatEntry[],
  need: UserInputNeed
): ChatEntry[] {
  let targetIndex = -1
  let targetToolId: string | null = null
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const entry = entries[index]
    if (entry.role === "assistant" && entry.runId === need.runId) {
      if (targetIndex < 0) targetIndex = index
      const matchingTool = findUserInputTool(entry.pane, need.needId, need.runId)
      if (matchingTool) {
        targetIndex = index
        targetToolId = matchingTool.id
        break
      }
    }
  }

  const candidate = targetIndex >= 0 ? entries[targetIndex] : null
  const current =
    candidate?.role === "assistant"
      ? candidate
      : createAssistantEntry("done", need.runId)
  const toolId = targetToolId ?? `need:${need.runId}:${need.needId}`
  const existing = current.pane.tools[toolId]
  const nextEntry: AssistantEntry = {
    ...current,
    runId: current.runId ?? need.runId,
    pane: upsertToolInPane(current.pane, toolId, {
      id: toolId,
      protocolId: existing?.protocolId ?? need.needId,
      needId: need.needId,
      name: "request_user_input",
      input: existing?.input || JSON.stringify({ questions: need.questions }),
      output: existing?.output || "",
      status: "waiting",
      runId: need.runId,
      sessionKey: need.sessionKey,
      responseMessageId: existing?.responseMessageId,
    }),
  }

  if (targetIndex < 0) {
    return [...entries, updateUserInputTool(nextEntry, nextEntry.pane.tools[toolId])]
  }
  const next = [...entries]
  next[targetIndex] = updateUserInputTool(nextEntry, nextEntry.pane.tools[toolId])
  return next
}

function parseTaskResult(value: unknown) {
  if (!value || typeof value !== "object") return undefined
  const result = value as Record<string, unknown>
  if (typeof result.conversation_id !== "string" || typeof result.run_id !== "string" ||
    typeof result.title !== "string" || !["completed", "failed", "cancelled"].includes(String(result.outcome))) return undefined
  return { conversationId: result.conversation_id, runId: result.run_id, outcome: String(result.outcome), title: result.title }
}

export function reconcilePendingApproval(entries: ChatEntry[], approval: ApprovalEntry): ChatEntry[] {
  const index = entries.findIndex(entry => entry.role === "approval" && entry.runId === approval.runId && entry.needId === approval.needId)
  if (index < 0) return [...entries, approval]
  const existing = entries[index] as ApprovalEntry
  const merged = { ...existing, ...approval,
    status: existing.status === "pending" ? approval.status : existing.status,
    error: existing.error ?? approval.error }
  if (JSON.stringify(existing) === JSON.stringify(merged)) return entries
  return entries.map((entry, position) => position === index ? merged : entry)
}
