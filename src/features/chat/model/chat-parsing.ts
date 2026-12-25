import type { ConversationMessageRecord } from "@/features/chat/api/chat-api"
import type { GatewayChatStreamEvent } from "@/lib/api/chat/gateway-events"
import type { ApprovalEntry } from "@/features/chat/gateway-chat-types"
import type { PlanReview } from "../api/conversation-planning"
import { i18n } from "@/lib/i18n/i18n"
import { chatInputPreview } from "./chat-input-references"

export function objectValue(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

export function stringValue(value: unknown) {
  return typeof value === "string" ? value : ""
}

export function parseJsonObject(value: string | null | undefined) {
  if (!value?.trim()) {
    return null
  }

  try {
    return objectValue(JSON.parse(value))
  } catch {
    return null
  }
}

export function readPlanReviewRecord(value: unknown): PlanReview | undefined {
  const record = objectValue(value)
  if (typeof record?.id !== "string" || typeof record.markdown !== "string" ||
    typeof record.plan_revision !== "number" || !Number.isSafeInteger(record.plan_revision)) return
  return { id: record.id, markdown: record.markdown, plan_revision: record.plan_revision }
}

export function deliveryOperation(raw: unknown) {
  if (!Array.isArray(raw)) return
  return raw.map(objectValue).find(op => op?.provider_id === "gateway-plugin-delivery" && op.operation === "plugin.submit_draft")
}

// The slim history index only carries a pointer. It cannot authorize a
// decision, mark a tool successful or supply the name of an installed plugin.
function packageTarget(payload: Record<string, unknown> | null) {
  const ops = payload?.operations
  const target = objectValue(ops === undefined ? payload?.package_target :
    Array.isArray(ops) && ops.length === 1 ? deliveryOperation(ops)?.confirmation : null)
  const id = stringValue(target?.id), digest = stringValue(target?.digest)
  if (/^personal\.[0-9a-f]{32}$/.test(id) && /^[0-9a-f]{64}$/.test(digest)) return { id, digest }
}

// The need contains only the operations that require a decision. Do not infer
// them from the first settlement, the agent's description or the batch order.
function approvalOperations(raw: unknown): ApprovalEntry["operations"] {
  if (!Array.isArray(raw) || !raw.length) return
  const ids = new Set<string>()
  const operations = []
  for (const item of raw) {
    const record = objectValue(item)
    const callId = stringValue(record?.call_id)
    const name = stringValue(record?.operation)
    const args = objectValue(record?.operation_arguments)
    if (!callId || !name || !args || ids.has(callId)) return
    ids.add(callId)
    operations.push({
      callId, name, action: stringValue(record?.action), input: JSON.stringify(args, null, 2),
      providerId: stringValue(record?.provider_id) || undefined,
      capabilityId: stringValue(record?.capability_id) || undefined,
    })
  }
  return operations
}

// Older approvals omitted the resolved provider. Distinguish an empty
// placeholder for a routing envelope from a direct call with no parameters.
export function hasOriginalApprovalTarget(action: string, input: string, resolvedInput: string) {
  const args = parseJsonObject(input)
  if (!args) return false
  if (action === "tools" && (args.command !== "call" || !stringValue(args.name).trim())) return false
  if (action === "capability.call_mcp_tool" || (action === "tools" && args.name === "capability.call_mcp_tool")) {
    const route = action === "tools" ? objectValue(args.arguments) : args
    return !!stringValue(route?.provider_id).trim()
  }
  return Object.keys(args).length > 0 || resolvedInput === "{}"
}

export function approvalNeedFromRaw(
  raw: unknown,
  context?: {
    runId?: string | null
    sessionKey?: string | null
  }
): ApprovalEntry | null {
  const need = objectValue(raw)
  if (!need || need.kind !== "approval") {
    return null
  }

  const payload = objectValue(need.payload)
  const needId = stringValue(need.need_id)
  const approvalId = stringValue(payload?.approval_id)
  const executionSessionId = stringValue(payload?.execution_session_id)
  const action =
    stringValue(need.action) ||
    stringValue(payload?.action) ||
    "Approve tool operation"

  if (!needId && !approvalId && !executionSessionId) {
    return null
  }

  return {
    id: `approval-${context?.runId ?? "unbound"}:${needId || approvalId || executionSessionId}`,
    role: "approval",
    needId: needId || approvalId || executionSessionId,
    action,
    operations: approvalOperations(payload?.operations),
    // A settlement can precede the authoritative run lifecycle. Reserve the
    // approval for that projection; never render a generic Allow in between.
    pluginInstall: deliveryOperation(payload?.operations) || payload?.package_target ? null : undefined,
    packageTarget: packageTarget(payload),
    planReview: action === "plan_review" ? readPlanReviewRecord(payload) : undefined,
    approvalId: approvalId || null,
    executionSessionId: executionSessionId || null,
    environmentId: stringValue(payload?.environment_id) || null,
    providerId: stringValue(payload?.provider_id) || null,
    runId: context?.runId ?? null,
    sessionKey: context?.sessionKey ?? null,
    status: "pending",
  }
}

export type UserInputNeed = {
  needId: string
  questions: unknown[]
  runId: string | null
  sessionKey: string | null
}

export function userInputNeedFromRaw(
  raw: unknown,
  context?: {
    runId?: string | null
    sessionKey?: string | null
  }
): UserInputNeed | null {
  const need = objectValue(raw)
  if (!need || need.kind !== "user_input") return null
  const needId = stringValue(need.need_id)
  const questions = Array.isArray(need.questions) ? need.questions : []
  if (!needId || questions.length === 0) return null
  return {
    needId,
    questions,
    runId: context?.runId ?? null,
    sessionKey: context?.sessionKey ?? null,
  }
}

export function userInputNeedFromEvent(
  event: GatewayChatStreamEvent
): UserInputNeed | null {
  const metadata = objectValue(event.metadata)
  const runId = event.run_id || stringValue(metadata?.run_id) || null
  const sessionKey = stringValue(metadata?.session_key) || null
  const context = { runId, sessionKey }
  const metadataPayload = objectValue(metadata?.payload)
  const fromMetadata = userInputNeedFromRaw(
    objectValue(metadata?.pending_need) ??
      objectValue(metadata?.blocking_need) ??
      objectValue(metadataPayload?.pending_need),
    context
  )
  if (fromMetadata) return fromMetadata

  const resolutionSchema = objectValue(metadata?.resolution_schema)
  if (resolutionSchema?.kind === "user_input") {
    return userInputNeedFromRaw(
      {
        kind: "user_input",
        need_id: stringValue(metadata?.need_id),
        questions: resolutionSchema.questions,
      },
      context
    )
  }

  const parsedContent = parseJsonObject(event.content)
  return userInputNeedFromRaw(
    objectValue(parsedContent?.blocking_need) ??
      objectValue(parsedContent?.pending_need),
    context
  )
}

export function approvalNeedFromEvent(
  event: GatewayChatStreamEvent
): ApprovalEntry | null {
  const metadata = objectValue(event.metadata)
  const runId = event.run_id || stringValue(metadata?.run_id) || null
  const sessionKey = stringValue(metadata?.session_key) || null
  const context = { runId, sessionKey }
  const metadataPayload = objectValue(metadata?.payload)
  const fromMetadata = approvalNeedFromRaw(
    objectValue(metadata?.pending_need) ??
      objectValue(metadata?.blocking_need) ??
      objectValue(metadataPayload?.pending_need),
    context
  )
  if (fromMetadata) {
    return fromMetadata
  }

  // A tool result or assistant text may contain examples of a blocking need.
  // Only the lifecycle envelope may carry the need in its body.
  if (event.event !== "run.awaiting_human") return null
  const parsedContent = parseJsonObject(event.content)
  return approvalNeedFromRaw(
    objectValue(parsedContent?.blocking_need) ??
      objectValue(parsedContent?.pending_need),
    context
  )
}

export function approvalNeedFromMessage(
  message: ConversationMessageRecord
): ApprovalEntry | null {
  const metadata = objectValue(message.metadata_json)
  const runId = message.run_id || stringValue(metadata?.run_id) || null
  const sessionKey = stringValue(metadata?.session_key) || null
  const context = { runId, sessionKey }
  return approvalNeedFromRaw(
    objectValue(metadata?.pending_need) ?? objectValue(metadata?.blocking_need),
    context
  )
}

export function parsePendingInputContent(
  event: GatewayChatStreamEvent
): string | null {
  try {
    const meta =
      event.metadata && typeof event.metadata === "object"
        ? event.metadata
        : event.content
          ? JSON.parse(event.content)
          : null
    if (meta && typeof meta === "object" && "content" in meta) {
      return String(meta.content).trim() || null
    }
  } catch {
    // ignore parse errors
  }
  return null
}

export function parsePendingInputId(event: GatewayChatStreamEvent): number | null {
  try {
    const meta =
      event.metadata && typeof event.metadata === "object"
        ? event.metadata
        : event.content
          ? JSON.parse(event.content)
          : null
    if (meta && typeof meta === "object" && "id" in meta) {
      return Number(meta.id) || null
    }
  } catch {
    // ignore parse errors
  }
  return null
}

export function buildConversationTitle(content: string) {
  const normalized = chatInputPreview(content, i18n.t("chat.composer.skillReference")).replace(/\s+/g, " ")
  if (!normalized) {
    return i18n.t("chat.header.newChat")
  }

  return normalized.length > 36 ? `${normalized.slice(0, 36)}...` : normalized
}
