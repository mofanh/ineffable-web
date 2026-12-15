import type { ImageReference } from "@/lib/api/images"
import { requestApiJson } from "@/lib/api/base-client"
import type { CapabilityExposureSelection } from "@/lib/api/api-client"

export type GoalReference = { id: string; revision: number }
export type GoalPlan = {
  version: number
  steps: Array<{ title: string; status: "pending" | "in_progress" | "completed"; evidence?: string | null }>
}
export type ConversationGoal = GoalReference & {
  conversation_id: string
  objective: string
  state: "active" | "paused" | "blocked" | "completed"
  armed: boolean
  rounds_started: number
  round_limit: number
  agent_round_limit?: number | null
  continuation?: { next_action: string; focus?: string | null; evidence?: string | null } | null
  plan?: GoalPlan | null
  updated_at?: string
  active_run_id: string | null
  reason_code: string | null
  reason: string | null
}

export type GoalRuntime = {
  model_profile_id?: string
  runtime_overrides: { workspace: { mode: "disabled" }; reasoning_effort?: string }
  sandbox: { environment_id?: string }
  agent_iteration_requested?: boolean
  capability_exposure?: CapabilityExposureSelection
}

export type GoalChange =
  | { action: "start"; objective: string; runtime: GoalRuntime }
  | { action: "edit"; objective: string; round_limit: number; agent_round_limit?: number; runtime?: GoalRuntime }
  | { action: "resume"; runtime: GoalRuntime }
  | { action: "pause" | "clear" | "show" }

function goalPath(conversationId: string) {
  return `/gateway/v1/conversations/${encodeURIComponent(conversationId)}/goal`
}

export function getGoal(token: string, sessionId: string, conversationId: string, signal?: AbortSignal) {
  return requestApiJson<ConversationGoal | null>(goalPath(conversationId), {
    accessToken: token, expectedSessionId: sessionId, signal, cache: "no-store",
  })
}

export function getGoalCommandReceipt(token: string, sessionId: string, conversationId: string, commandId: string) {
  return requestApiJson<{ goal: ConversationGoal | null } | null>(
    `${goalPath(conversationId)}/commands/${encodeURIComponent(commandId)}`, {
      accessToken: token, expectedSessionId: sessionId, cache: "no-store",
    },
  )
}

export function updateGoal(token: string, sessionId: string, conversationId: string, goal: GoalReference | null, change: GoalChange,
  submission?: { commandId: string; images?: ImageReference[] }) {
  return requestApiJson<ConversationGoal | null>(goalPath(conversationId), {
    method: "PUT", accessToken: token, expectedSessionId: sessionId,
    body: { expected: goal && { id: goal.id, revision: goal.revision }, change, command_id: submission?.commandId, images: submission?.images },
  })
}

export type GoalCommandRecord = {
  text: string
  goal: (Pick<ConversationGoal, "objective" | "rounds_started" | "round_limit" | "reason" | "reason_code">
    & { state: ConversationGoal["state"] | "cleared"; armed?: boolean }) | null
}

export function readGoalCommandRecord(metadata: Record<string, unknown> | null | undefined): GoalCommandRecord | undefined {
  const command = metadata?.goal_command as { text?: unknown } | undefined
  if (typeof command?.text !== "string") return
  const goal = metadata?.goal_snapshot as GoalCommandRecord["goal"] | undefined
  if (goal && (typeof goal.objective !== "string" || typeof goal.rounds_started !== "number" ||
    typeof goal.round_limit !== "number" || !["active", "paused", "blocked", "completed", "cleared"].includes(goal.state))) return
  return { text: command.text, goal: goal ?? null }
}
