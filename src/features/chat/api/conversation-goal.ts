import { requestApiJson } from "@/lib/api/base-client"
import type { CapabilityExposureSelection } from "@/lib/api/api-client"

type GoalReference = { id: string; revision: number }
export type ConversationGoal = GoalReference & {
  conversation_id: string
  objective: string
  state: "active" | "paused" | "blocked" | "completed"
  armed: boolean
  rounds_started: number
  round_limit: number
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
  | { action: "start"; objective: string; round_limit: number; runtime: GoalRuntime }
  | { action: "edit"; objective: string; round_limit: number }
  | { action: "resume"; runtime: GoalRuntime }
  | { action: "pause" | "clear" }

function goalPath(conversationId: string) {
  return `/gateway/v1/conversations/${encodeURIComponent(conversationId)}/goal`
}

export function getGoal(token: string, sessionId: string, conversationId: string, signal?: AbortSignal) {
  return requestApiJson<ConversationGoal | null>(goalPath(conversationId), {
    accessToken: token, expectedSessionId: sessionId, signal, cache: "no-store",
  })
}

export function updateGoal(token: string, sessionId: string, conversationId: string, goal: ConversationGoal | null, change: GoalChange) {
  return requestApiJson<ConversationGoal | null>(goalPath(conversationId), {
    method: "PUT", accessToken: token, expectedSessionId: sessionId,
    body: { expected: goal && { id: goal.id, revision: goal.revision }, change },
  })
}
