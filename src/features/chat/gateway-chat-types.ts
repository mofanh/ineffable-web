import type { AgentReport, InputProgress } from "./model/input-progress"
import type { AgentPaneState } from "@/features/chat/chat-pane-state"

export type StreamStatus = "idle" | "streaming" | "recovering" | "completed" | "error"

export type UserEntry = {
  createdAt?: string | null
  awaitingReportSource?: boolean
  inputRequestId?: string
  images?: import("@/lib/api/images").ImageReference[]
  id: string
  role: "user"
  inputMode?: "guided"
  inputProgress?: InputProgress
  deliveryStatus?: "sending" | "received"
  humanInputResponse?: { runId: string; needId: string; kind?: "user_input" | "approval"; approved?: boolean }
  content: string
  timelineSeq?: number | null
  timelineUnitId?: string | null
}

export type SystemEntry = {
  planReview?: import("./api/conversation-planning").PlanReview
  planReviewDismissed?: boolean
  goalCommand?: import("./api/conversation-goal").GoalCommandRecord
  taskResult?: { conversationId: string; runId: string; outcome: string; title: string }
  contextRecord?: import("./model/context-records").ContextRecord
  contextRecordPage?: { cursor: import("./model/context-records").ContextRecordCursor | null }
  id: string
  role: "system"
  content: string
  timelineSeq?: number | null
  timelineUnitId?: string | null
}

export type ApprovalEntryStatus =
  | "pending"
  | "approving"
  | "rejecting"
  | "approved"
  | "rejected"
  | "dismissed"
  | "error"

export type ApprovalEntry = {
  id: string
  role: "approval"
  historyBatch?: import("./model/history-process").ProcessRange
  needId: string
  action: string
  pluginInstall?: import("./model/personal-plugin-install").PersonalPluginInstall | null
  packageTarget?: { id: string; digest: string }
  operations?: { callId: string; action: string; name: string; input: string; providerId?: string; capabilityId?: string }[]
  planReview?: import("./api/conversation-planning").PlanReview
  approvalId?: string | null
  executionSessionId?: string | null
  environmentId?: string | null
  providerId?: string | null
  runId?: string | null
  sessionKey?: string | null
  status: ApprovalEntryStatus
  error?: string | null
  timelineSeq?: number | null
  timelineUnitId?: string | null
}

export type SubagentView = AgentPaneState & {
  id: string
  name: string
  status: "streaming" | "done"
}

export type CapabilityExposureSummary = {
  mode: "smart" | "clean" | "full" | "custom"
  authorizedCount: number
  initialExposedCount: number
  prefetchedCount: number
  activatedCount: number
  finalExposedCount: number
  deferredCount: number
  stableCount: number
  dynamicCount: number
  schemaBytes: number
  planHash: string
}

export type AssistantEntry = {
  canonicalReplyTo?: { id: string; seq: number }
  /** Dialogue only. An approval boundary exists even before its answer is loaded. */
  approvalProcess?: { answeredToolIds: ReadonlySet<string> }
  reportTurn?: readonly (AssistantEntry | { role: "agent-report"; id: string; report: AgentReport })[]
  processContextRecords?: readonly import("./model/context-records").ContextRecord[]
  segmentIdentity?: import("./model/assistant-segments").TranscriptSegment
  segments?: Record<string, AssistantEntry>
  canonicalDraft?: AssistantEntry
  historyReceipts?: UserEntry[]
  historyProcess?: import("./api/chat-api").ConversationMessageRecord
  historyMessages?: import("./api/chat-api").ConversationMessageRecord[]
  eventCoverage?: number
  humanInputBoundarySeq?: number

  id: string
  role: "assistant"
  runId?: string | null
  definitionFingerprint?: string | null
  agentId?: string | null
  modelProfileId?: string | null
  sandboxEnvironmentId?: string | null
  runStartedAt?: string | null
  runCompletedAt?: string | null
  runDurationMs?: number | null
  runStatus?: string | null
  capabilityExposure?: CapabilityExposureSummary | null
  createdAt?: string | null
  canonicalMessageSeqEnd?: number | null
  canonicalReplyMessageSeq?: number
  timelineSeq?: number | null
  timelineUnitId?: string | null
  status: "streaming" | "done" | "error"
  pane: AgentPaneState
  subagentOrder: string[]
  subagents: Record<string, SubagentView>
}

export type ChatEntry = UserEntry | SystemEntry | ApprovalEntry | AssistantEntry

export function chatEntryIdentity(entry: ChatEntry) {
  return entry.role === "approval" ? entry.id : entry.timelineUnitId?.trim() || entry.id
}

export function subagentNodeId(id: string) {
  return `subagent-${id}`
}

export function subagentToolNodeId(subagent: string, tool: string) {
  return JSON.stringify([subagent, tool])
}
