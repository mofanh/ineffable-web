import type { ConversationAdmissionSummary, ConversationInputStatus } from "./chat/conversation-admission"
export type { ConversationAdmissionSummary } from "./chat/conversation-admission"
import { noteFreshRun, releaseFreshRun, trackTelemetry } from "../telemetry/events"
import {
  normalizeGatewayEnvelope,
  type GatewayChatStreamEnvelope,
  type GatewayChatStreamEvent,
} from "@/lib/api/chat/gateway-events"
import { parseSseStream } from "@/lib/api/chat/sse-stream"
import { ApiRequestError } from "@/lib/app/api-errors"
import { captureAuthSession, getCurrentAuthSessionId, type AuthTokenSet } from "@/lib/api/auth-session-runtime"
import {
  createApiError,
  createIdempotencyKey,
  getApiBaseUrl,
  parseApiError,
  parseApiRequestError,
  requestApi,
  requestApiJson,
} from "@/lib/api/base-client"

export {
  createApiError,
  getApiBaseUrl,
}

export type AppUser = {
  id: string
  email: string
  display_name: string
  avatar_url?: string | null
  phone?: string | null
  status: string
  role?: "user" | "admin" | string
}

export type Workspace = {
  id: string
  slug: string
  name: string
  owner_user_id: string
  workspace_type?: "personal" | "team" | string
  plan: string
  status: string
  settings_json?: Record<string, unknown> | null
}

export type WorkspaceObject = {
  id: string
  workspace_id: string
  parent_id?: string | null
  kind: "folder" | "file" | string
  name: string
  path: string
  mime_type?: string | null
  current_version_id?: string | null
  created_by_actor_type: "user" | "agent" | string
  created_by_actor_id: string
  updated_by_actor_type: "user" | "agent" | string
  updated_by_actor_id: string
  created_at: string
  updated_at: string
}

export type WorkspaceMembership = {
  id: string
  workspace_id: string
  user_id: string
  role: "owner" | "admin" | "member" | "viewer" | string
  status: "active" | "invited" | "removed" | string
  joined_at: string
  invited_by?: string | null
  created_at: string
  updated_at: string
}

export type WorkspaceUsage = {
  workspace_id: string
  plan_id: string
  storage_bytes: number
  storage_limit_bytes?: number | null
  storage_usage_ratio?: number | null
  object_count: number
  file_count: number
  folder_count: number
  version_count: number
  recalculated_at?: string
  updated_at?: string
}

export type AdminWorkspaceUsage = WorkspaceUsage & {
  workspace_name: string
  workspace_type: string
  owner_user_id: string
}

export type WorkspaceInvitation = {
  id: string
  workspace_id: string
  email: string
  role: "owner" | "admin" | "member" | "viewer" | string
  status: "pending" | "accepted" | "expired" | "revoked" | string
  invited_by: string
  accepted_by?: string | null
  expires_at: string
  created_at: string
  updated_at: string
}

export type IncomingWorkspaceInvitation = {
  invitation: WorkspaceInvitation
  workspace: Workspace
}

export type WorkspaceTreeResponse = {
  workspace_id: string
  user_id: string
  objects: WorkspaceObject[]
}

export type WorkspaceObjectVersion = {
  id: string
  object_id: string
  version_no: number
  mime_type?: string
  size_bytes: number
  created_by_actor_type: "user" | "agent" | string
  created_by_actor_id: string
  created_at: string
}

export type WorkspaceObjectContentResponse = {
  object: WorkspaceObject
  version: WorkspaceObjectVersion
  content: string
}

export type ConversationWorkingDirectory = {
  id: string
  environment_id: string
  path: string
  title: string
  created_at: string
}

export type ConversationCacheReading = {
  read_tokens: number | null
  input_tokens: number | null
  partial: boolean
  write_tokens?: number
  write_input_tokens?: number
  uncached_tokens?: number
}

export type ConversationInputEstimate = {
  system_tokens: number
  tool_tokens: number
  message_tokens: number
}

export type ConversationModelAttempt = {
  retry?: {
    phase: "waiting" | "started" | "ended"
    scheduledAt: number
    delayMs: number
    limit: number
    httpStatus?: number
  }
  elapsed_ms?: number
  run_id: string
  trigger_message_id?: string | null
  run_epoch?: number
  run_status?: string
  epoch: number
  turn: number | null
  request_id: string
  attempt: number
  status: "completed" | "failed" | "cancelled"
  latency_ms: number | null
  output_tokens: number | null
  error_code: string | null
  metrics: {
    turn: number
    started_at_ms: number
    elapsed_ms: number
    first_token_ms: number | null
    input_estimate?: ConversationInputEstimate
  } | null
}

export type ConversationTokenReading = {
  total_tokens: number
  estimated: boolean
  partial: boolean
  input_tokens?: number
  output_tokens?: number
  cache?: ConversationCacheReading | null
}

export type ConversationUsageStatistics = ConversationTokenReading & {
  as_of_seq?: number
  live_execution?: { run_id: string; execution_epoch: number } | null
  rounds: number
  steps: number
  input_tokens: number
  output_tokens: number
  average_output_tokens_per_second: number | null
  model_time_ms?: number | null
  tool_time_ms?: number | null
  average_first_token_ms?: number | null
  average_generation_tokens_per_second?: number | null
  context: { input_tokens: number; window_tokens: number | null; input_estimate?: ConversationInputEstimate } | null
  recent_runs: Record<string, ConversationTokenReading>
  recent_model_attempts?: ConversationModelAttempt[]
}

export type Conversation = {
  subagent_activity?: { running: number; queued: number; attention: number } | null
  subagent_parent_id?: string | null
  subagent_root_id?: string | null
  working_directory_id?: string | null
  sidebar_pinned?: boolean
  read_run_id?: string | null
  read_execution_epoch?: number | null
  admission?: ConversationAdmissionSummary | null
  id: string
  created_by: string
  title: string
  visibility: string
  status: string
  last_message_at?: string | null
  current_run_id?: string | null
  current_run?: ConversationRunSummary | null
  statistics?: ConversationUsageStatistics
  capability_exposure_selection?: CapabilityExposureSelection
  capability_exposure_policy?: ResolvedCapabilityExposurePolicy
  created_at: string
  updated_at: string
}

export type CapabilityExposureMode = "smart" | "clean" | "full" | "custom"

export type CapabilityExposureKey = {
  provider_id: string
  capability_id: string
}

export type CapabilityCatalogEntry = {
  key: CapabilityExposureKey
  provider_name: string
  model_tool_name: string
  name: string
  description: string
  kind: string | Record<string, string>
  family?: string | null
}

export type CapabilityCatalogSkill = {
  key: CapabilityExposureKey
  name: string
  description: string
  provider_name: string
  source: "local" | "remote" | { custom: string }
}

export type AdminCapabilityFamilyCatalogEntry = {
  family: string
  display_name: string
  description: string
}

export type CapabilityDiscoveryScope =
  | { kind: "disabled" }
  | { kind: "all_authorized" }
  | { kind: "families"; families: string[] }

export type CapabilityExposureSelection = {
  mode: CapabilityExposureMode
  custom?: {
    families: string[]
    capabilities: CapabilityExposureKey[]
    discovery_scope: CapabilityDiscoveryScope
  } | null
}

export type AgentCapabilityProfile = {
  required_capabilities: CapabilityExposureKey[]
  preferred_capabilities: CapabilityExposureKey[]
  discovery_scope: CapabilityDiscoveryScope
}

export type CapabilityExposurePolicy = {
  allowed_modes: CapabilityExposureMode[]
  allowed_families: string[]
  exposure_budget: {
    max_count: number
    max_schema_bytes: number
  }
  max_prefetched_tools: number
  max_dynamic_tools: number
  max_discovery_results: number
}

export type EffectiveCapabilityExposure = {
  mode: CapabilityExposureMode
  custom?: CapabilityExposureSelection["custom"]
  allowed_families: string[]
  exposure_budget: CapabilityExposurePolicy["exposure_budget"]
  max_prefetched_tools: number
  max_dynamic_tools: number
  max_discovery_results: number
}

export type ResolvedCapabilityExposurePolicy = {
  plan_id: string
  default_mode: CapabilityExposureMode
  policy: CapabilityExposurePolicy
}

export type CapabilityExposureDraft = {
  selection: CapabilityExposureSelection
  capability_exposure_policy: ResolvedCapabilityExposurePolicy
}

export type AutomationRuntimeConfig = {
  model_profile_id: string
  workspace_id: string | null
  sandbox: { environment_id: string; required?: boolean } | null
  capability_exposure: CapabilityExposureSelection
}

export type Automation = {
  revision: number
  pause_reason?: string | null
  updated_at?: string
  runtime_config: AutomationRuntimeConfig | null
  id: string
  user_id: string
  conversation_id: string
  fresh_conversation?: boolean
  name: string
  description?: string | null
  message: string
  trigger_kind: string
  trigger_spec: Record<string, unknown>
  status: string
  next_run_at?: string | null
  last_run_at?: string | null
}

export type AutomationRun = {
  created_at?: string
  updated_at?: string
  scheduled_for?: string | null
  execution_message_id?: string | null
  product_run_id?: string | null
  runtime_config?: AutomationRuntimeConfig | null
  id: string
  automation_id: string
  user_id: string
  conversation_id?: string | null
  status: string
  error?: string | null
}

export type ConversationRunSummary = {
  failure_code?: string | null
  id: string
  status: string
  version?: number
  execution_epoch?: number
  lifecycle_seq?: number
  resume_mode?: "automatic" | "none"
  pending_segments?: { segment_seq: number; attempt: number; status: string }[]
  started_at?: string | null
  completed_at?: string | null
  is_streaming: boolean
  is_live: boolean
  accepts_guided_input: boolean
  pending_need?: Record<string, unknown> | null
}

export type ConversationMessageRecord = {
  id: string
  conversation_id: string
  run_id?: string | null
  definition_fingerprint?: string | null
  agent_id?: string | null
  model_profile_id?: string | null
  sandbox_environment_id?: string | null
  run_started_at?: string | null
  run_completed_at?: string | null
  run_duration_ms?: number | null
  run_status?: string | null
  created_by?: string | null
  role: string
  message_type: string
  content: string
  content_json?: Record<string, unknown> | null
  metadata_json?: Record<string, unknown> | null
  created_at: string
  updated_at: string
  timeline_seq: number
  timeline_unit_id: string
  canonical_seq?: number | null
}

export type ConversationEventsResponse = {
  events: GatewayChatStreamEnvelope[]
  next_seq?: number | null
}

export type ConversationMessagesResponse = {
  model_retry_events?: GatewayChatStreamEvent[]
  model_retry_cursor?: string | null
  latest_input_runtime_preference?: {
    canonical_seq: number
    model_profile_id: string
    reasoning_effort: string | null
    sandbox_environment_id: string | null
  } | null
  run_activities?: Array<{ run_id: string; execution_epoch: number; seq: number; activity_seq: number; compacting: boolean }>
  context_records?: import("@/features/chat/model/context-records").ContextRecord[]
  context_record_cursor?: import("@/features/chat/model/context-records").ContextRecordCursor
  messages: ConversationMessageRecord[]
  next_seq?: number | null
  page?: {
    before?: string | null
    has_older: boolean
    payload_bytes?: number
    oversized_unit?: boolean
  }
}

export type ModelReasoningOptions = {
  efforts: string[]
  default_effort?: string | null
  wire_values?: Record<string, string | null>
}

export type ModelProfile = {
  service?: { id: string; name: string; scope: "personal" | "platform" } | null
  usable?: boolean
  id: string
  display_name: string
  context_window_tokens?: number | null
  context_window_source?: "profile" | "catalog" | "estimated" | null
  max_output_tokens?: number | null
  supports_tool_calls: boolean
  supports_reasoning: boolean
  reasoning?: ModelReasoningOptions | null
  supports_json_schema: boolean
  supports_vision: boolean
  usage_multiplier: number
  plan_id: string
  input_multiplier: number
  output_multiplier: number
  reasoning_multiplier: number
  cached_input_multiplier: number
  max_tokens_per_request?: number | null
}

export type AuthTokenPair = AuthTokenSet

export type AuthResponse = {
  user: AppUser
  tokens: AuthTokenPair
}

export type UserSessionRecord = {
  id: string
  user_id: string
  refresh_token_jti: string
  access_token_jti?: string | null
  device_info?: Record<string, unknown> | null
  ip_address?: string | null
  user_agent?: string | null
  status: string
  last_seen_at: string
  expires_at: string
  revoked_at?: string | null
  created_at: string
  updated_at: string
}

export type MeResponse = {
  user: AppUser
  current_workspace_id?: string | null
  roles?: string[]
  permissions?: string[]
  workspaces: Workspace[]
}

export type SandboxExecutionSessionStatus =
  | "created"
  | "queued"
  | "running"
  | "streaming"
  | "interrupted"
  | "failed"
  | "completed"
  | "recoverable_disconnected"

export type SandboxPreferenceMode =
  | "auto"
  | "local_daemon"
  | "cloud_runtime"
  | "specified_environment"

export type SandboxProviderStatus =
  | "unregistered"
  | "registered"
  | "online"
  | "busy"
  | "offline"
  | "error"
  | "revoked"

export type SandboxEnvironmentStatus =
  | "created"
  | "bound"
  | "ready"
  | "busy"
  | "offline"
  | "error"
  | "revoked"

export type SandboxProviderStatusView = {
  provider_id: string
  provider_type: "local_daemon" | "cloud_runtime"
  runtime_kind: "local_daemon" | "cloud_runtime"
  status: SandboxProviderStatus
  display_name: string
  version: string
  environment_id?: string | null
  bound_project_id?: string | null
  last_seen_at?: string | null
}

export type SandboxEnvironmentView = {
  environment_id: string
  provider_id: string
  workspace_id?: string | null
  project_id?: string | null
  environment_type: "local" | "cloud"
  status: SandboxEnvironmentStatus
  policy_profile?: string | null
  metadata_json?: Record<string, unknown> | null
}

export type SandboxProjectPreference = {
  workspace_id?: string | null
  project_id: string
  preference_mode: SandboxPreferenceMode
  environment_id?: string | null
  updated_at?: string | null
}

export type SandboxCapabilityHint = {
  file_read?: boolean
  file_write?: boolean
  command_exec?: boolean
  command_profile?: string | null
  mcp_server?: string | null
  mcp_tool?: string | null
}

export type SandboxEnvironmentSelection = {
  environment?: SandboxEnvironmentView | null
  provider?: SandboxProviderStatusView | null
  preference_mode: SandboxPreferenceMode
  selected: boolean
  reason: string
}

export type SandboxProjectEnvironmentSummary = {
  workspace_id?: string | null
  project_id: string
  preference: SandboxProjectPreference
  providers: SandboxProviderStatusView[]
  environments: SandboxEnvironmentView[]
  path_grants: SandboxPathGrant[]
  recommended: SandboxEnvironmentSelection
}

export type SandboxAvailability = "ready" | "offline" | "unavailable"

export type SandboxWorkspaceEnvironmentListResponse = {
  workspace_id?: string | null
  providers: SandboxProviderStatusView[]
  environments: SandboxEnvironmentView[]
  execution_availability?: Record<string, SandboxAvailability>
}

export type SandboxPathGrant = {
  grant_id: string
  environment_id: string
  project_id?: string | null
  path: string
  access_mode: "read_only" | "read_write"
  created_at: string
}

export type SandboxPathGrantListResponse = {
  environment_id: string
  grants: SandboxPathGrant[]
}

export type TerminalControlAction = {kind:"acquire";take_over:boolean} | {kind:"release"} | {kind:"resize";rows:number;cols:number} | {kind:"input";chars:string}
export type SandboxFileOperation =
  | { operation:"terminal_read"; session_id:string; cursor?:number; cursor_generation?:number; max_bytes:number; yield_time_ms:number }
  | { operation:"terminal_stop"; session_id:string }
  | { operation:"terminal_control"; session_id:string; controller:string; action:TerminalControlAction }
  | { operation: "list_dir"; path: string; cursor?: string; limit?: number }
  | { operation: "create_dir"; path: string }
  | { operation: "read_file"; path: string; offset?: number; line_byte_offset?: number; limit?: number }
  | { operation: "write_file"; path: string; content: string }

export type SandboxCommandOperation = {
  operation: "command"
  profile: "safe_readonly" | "safe_dev_basic" | string
  command: string
  args: string[]
  cwd: string
  timeout_seconds: number
}

export type SandboxExecutionRequestResponse = {
  execution_request_id: string
  execution_session_id: string
  environment_id: string
  provider_id: string
  status: SandboxExecutionSessionStatus
}

export type SandboxExecutionSession = {
  execution_session_id: string
  execution_request_id: string
  environment_id: string
  provider_id: string
  status: SandboxExecutionSessionStatus
  current_step?: string | null
  checkpoint_ref?: string | null
  failure_reason?: string | null
  metadata_json?: Record<string, unknown> | null
}

export type SandboxLogView = {
  log_id: string
  execution_session_id: string
  stream: string
  message: string
  metadata_json?: Record<string, unknown> | null
  created_at: string
}

export type SandboxArtifactView = {
  artifact_id: string
  execution_session_id: string
  artifact_type: string
  name: string
  uri: string
  metadata_json?: Record<string, unknown> | null
  created_at: string
}

export type SandboxCheckpointView = {
  checkpoint_id: string
  execution_session_id: string
  checkpoint_ref: string
  metadata_json?: Record<string, unknown> | null
  created_at: string
}

export type SandboxExecutionTimeline = {
  session: SandboxExecutionSession
  logs: SandboxLogView[]
  artifacts: SandboxArtifactView[]
  checkpoints: SandboxCheckpointView[]
}

export type SandboxToolCallSessionsResponse = {
  sessions: SandboxExecutionSession[]
}

export type SandboxApprovalStatus = "pending" | "approved" | "rejected"

export type SandboxApproval = {
  approval_id: string
  execution_request_id: string
  execution_session_id: string
  environment_id: string
  provider_id: string
  status: SandboxApprovalStatus
  reason?: string | null
  created_at: string
}

export type SandboxApprovalListResponse = {
  approvals: SandboxApproval[]
}

export type ResumeRunResponse = {
  conversation_id?: string
  need_id?: string
  execution_epoch?: number
  input_message?: ConversationMessageRecord | null
  output?: string
  session_key?: string
  agent_id?: string
  run_id?: string | null
  run_state?: string | null
  pending_need?: Record<string, unknown> | null
  checkpoint?: Record<string, unknown> | null
  resumable?: boolean | null
  forward_messages?: import("@/lib/api/chat/gateway-events").GatewayForwardMessage[]
}

function withRecoverableFlag(error: Error, recoverable: boolean) {
  return Object.assign(error, { recoverable })
}

export function registerUser(payload: {
  email: string
  display_name: string
  password: string
  email_verification_code: string
  avatar_url?: string | null
  phone?: string | null
}) {
  return requestApiJson<AuthResponse>("/gateway/v1/users/register", {
    method: "POST",
    body: payload,
  })
}

export function requestEmailVerificationCode(payload: {
  email: string
  purpose: "register"
}) {
  return requestApiJson<{
    status: "sent"
    purpose: "register"
    expires_at?: string | null
  }>("/gateway/v1/auth/email-verification/request", {
    method: "POST",
    body: payload,
  })
}

export function loginUser(payload: { email: string; password: string }) {
  return requestApiJson<AuthResponse>("/gateway/v1/auth/login", {
    method: "POST",
    body: payload,
  })
}

export function refreshToken(refresh_token: string) {
  return requestApiJson<{ tokens: AuthTokenPair }>("/gateway/v1/auth/refresh", {
    method: "POST",
    body: { refresh_token },
  })
}

export function fetchMe(accessToken: string, workspaceId?: string | null) {
  return requestApiJson<MeResponse>("/gateway/v1/auth/me", {
    accessToken,
    workspaceId,
  })
}

export function logoutUser(accessToken: string, workspaceId?: string | null) {
  return requestApiJson<{ session: unknown }>("/gateway/v1/auth/logout", {
    method: "POST",
    accessToken,
    workspaceId,
    body: {},
  })
}

export function requestPasswordChangeCode(accessToken: string, sessionId: string) {
  return requestApiJson<{ status: "sent"; retry_after_seconds: number }>("/gateway/v1/auth/password/code", {
    method: "POST", accessToken, expectedSessionId: sessionId, body: {},
  })
}

export function changeAccountPassword(accessToken: string, sessionId: string, payload: {
  current_password: string
  new_password: string
  email_verification_code: string
}) {
  return requestApiJson<{ status: "changed" }>("/gateway/v1/auth/password/change", {
    method: "POST", accessToken, expectedSessionId: sessionId, body: payload,
  })
}

export function fetchAuthSessions(accessToken: string, workspaceId?: string | null) {
  return requestApiJson<{ sessions: UserSessionRecord[] }>("/gateway/v1/auth/sessions", {
    accessToken,
    workspaceId,
  })
}

export function revokeAuthSession(
  accessToken: string,
  sessionId: string,
  workspaceId?: string | null
) {
  return requestApiJson<{ session: UserSessionRecord }>(
    "/gateway/v1/auth/sessions/revoke",
    {
      method: "POST",
      accessToken,
      workspaceId,
      body: { session_id: sessionId },
    }
  )
}

export function createWorkspace(
  accessToken: string,
  payload: {
    slug: string
    name: string
    plan?: string
    settings_json?: Record<string, unknown>
  }
) {
  return requestApiJson<{ workspace: Workspace; membership?: WorkspaceMembership }>(
    "/gateway/v1/workspaces/create",
    {
    method: "POST",
    accessToken,
    body: payload,
    }
  )
}

export function listWorkspaces(accessToken: string) {
  return requestApiJson<{ workspaces: Workspace[] }>("/gateway/v1/workspaces/list", {
    accessToken,
  })
}

export function listWorkspaceMembers(accessToken: string, workspaceId: string) {
  return requestApiJson<{ members: WorkspaceMembership[] }>(
    `/gateway/v1/workspaces/${workspaceId}/members`,
    {
      accessToken,
      workspaceId,
    }
  )
}

export function getWorkspaceUsage(accessToken: string, workspaceId: string) {
  return requestApiJson<{ usage: WorkspaceUsage }>(
    `/gateway/v1/workspaces/${workspaceId}/usage`,
    {
      accessToken,
      workspaceId,
    }
  )
}

export function updateWorkspaceMemberRole(
  accessToken: string,
  workspaceId: string,
  userId: string,
  role: string
) {
  return requestApiJson<{ membership: WorkspaceMembership }>(
    `/gateway/v1/workspaces/${workspaceId}/members/${userId}`,
    {
      method: "PATCH",
      accessToken,
      workspaceId,
      body: { role },
    }
  )
}

export function removeWorkspaceMember(
  accessToken: string,
  workspaceId: string,
  userId: string
) {
  return requestApiJson<{ membership: WorkspaceMembership }>(
    `/gateway/v1/workspaces/${workspaceId}/members/${userId}`,
    {
      method: "DELETE",
      accessToken,
      workspaceId,
    }
  )
}

export function inviteWorkspaceMember(
  accessToken: string,
  workspaceId: string,
  payload: { email: string; role: string; invite_base_url?: string }
) {
  return requestApiJson<{
    invitation: WorkspaceInvitation
    invite_token: string
    invite_url: string
    email_receipt_provider?: string | null
    email_error?: string | null
  }>(`/gateway/v1/workspaces/${workspaceId}/invitations`, {
    method: "POST",
    accessToken,
    workspaceId,
    body: payload,
  })
}

export function listWorkspaceInvitations(accessToken: string, workspaceId: string) {
  return requestApiJson<{ invitations: WorkspaceInvitation[] }>(
    `/gateway/v1/workspaces/${workspaceId}/invitations`,
    {
      accessToken,
      workspaceId,
    }
  )
}

export function listIncomingWorkspaceInvitations(accessToken: string) {
  return requestApiJson<{ invitations: IncomingWorkspaceInvitation[] }>(
    "/gateway/v1/workspace-invitations/incoming",
    {
      accessToken,
    }
  )
}

export function revokeWorkspaceInvitation(
  accessToken: string,
  workspaceId: string,
  invitationId: string
) {
  return requestApiJson<{ invitation: WorkspaceInvitation }>(
    `/gateway/v1/workspaces/${workspaceId}/invitations/${invitationId}`,
    {
      method: "DELETE",
      accessToken,
      workspaceId,
    }
  )
}

export function acceptWorkspaceInvitation(accessToken: string, token: string) {
  return requestApiJson<{
    workspace: Workspace
    membership: WorkspaceMembership
    invitation: WorkspaceInvitation
  }>(`/gateway/v1/workspace-invitations/${encodeURIComponent(token)}/accept`, {
    method: "POST",
    accessToken,
  })
}

export function acceptWorkspaceInvitationById(
  accessToken: string,
  invitationId: string
) {
  return requestApiJson<{
    workspace: Workspace
    membership: WorkspaceMembership
    invitation: WorkspaceInvitation
  }>(
    `/gateway/v1/workspace-invitations/${encodeURIComponent(invitationId)}/accept-by-id`,
    {
      method: "POST",
      accessToken,
    }
  )
}

export function statWorkspacePath(accessToken: string, workspaceId: string, path: string, signal?: AbortSignal) {
  return requestApiJson<{ object: WorkspaceObject | null }>(
    `/gateway/v1/workspaces/${workspaceId}/stat?${new URLSearchParams({ path })}`, { accessToken, workspaceId, signal })
}

/** Resolve exactly one authorized live or pinned version before reading any bytes. */
export async function statWorkspaceObject(
  accessToken: string,
  objectId: string,
  { workspaceId, versionId, signal }: { workspaceId?: string; versionId?: string; signal?: AbortSignal } = {},
) {
  const query = versionId !== undefined ? "?" + new URLSearchParams({ version_id: versionId }) : ""
  const result = await requestApiJson<{ object: WorkspaceObject; version: (WorkspaceObjectVersion & { mime_type: string }) | null }>(
    "/gateway/v1/workspace-objects/" + encodeURIComponent(objectId) + query,
    { accessToken, workspaceId, signal },
  )
  const expected = versionId ?? result.object?.current_version_id ?? null
  if (result.object?.id !== objectId || (workspaceId !== undefined && result.object.workspace_id !== workspaceId) ||
      (result.version?.id ?? null) !== expected || (result.version && result.version.object_id !== objectId)) {
    throw createApiError("workspace_reference_unavailable", 404)
  }
  return result
}

export function searchWorkspacePaths(accessToken: string, workspaceId: string, path: string, query: string, cursor?: string) {
  const params = new URLSearchParams({ path, query, limit: "100" })
  if (cursor) params.set("cursor", cursor)
  return requestApiJson<{ matches: { object: Pick<WorkspaceObject, "id" | "workspace_id" | "path" | "name" | "kind" | "current_version_id"> }[]; next_cursor: string | null }>(
    `/gateway/v1/workspaces/${workspaceId}/search?${params}`, { accessToken, workspaceId })
}

export function getLatestWorkspaceFile(accessToken: string, workspaceId: string, excludedId: string) {
  const query = new URLSearchParams({ excluded_id: excludedId })
  return requestApiJson<{ object: WorkspaceObject | null }>(
    `/gateway/v1/workspaces/${workspaceId}/latest-file?${query}`, { accessToken, workspaceId }
  )
}

export function listWorkspaceDirectory(accessToken: string, workspaceId: string, path = "", cursor?: string) {
  const query = new URLSearchParams({ path, limit: "100" })
  if (cursor) query.set("cursor", cursor)
  return requestApiJson<{ workspace_id: string; objects: WorkspaceObject[]; next_cursor: string | null }>(
    `/gateway/v1/workspaces/${workspaceId}/directory?${query}`, { accessToken, workspaceId }
  )
}

export function createWorkspaceFolder(
  accessToken: string,
  workspaceId: string,
  payload: { name: string; parent_id?: string | null }
) {
  return requestApiJson<{ object: WorkspaceObject }>(
    `/gateway/v1/workspaces/${workspaceId}/folders`,
    {
      method: "POST",
      accessToken,
      workspaceId,
      body: payload,
    }
  )
}

export function createWorkspaceFile(
  accessToken: string,
  workspaceId: string,
  payload: {
    name: string
    content: string
    parent_id?: string | null
    mime_type?: string | null
  }
) {
  return requestApiJson<{ object: WorkspaceObject; version: WorkspaceObjectVersion }>(
    `/gateway/v1/workspaces/${workspaceId}/files`,
    {
      method: "POST",
      accessToken,
      workspaceId,
      body: payload,
    }
  )
}

export function getWorkspaceObjectContent(
  accessToken: string,
  workspaceId: string,
  objectId: string
) {
  return requestApiJson<WorkspaceObjectContentResponse>(
    `/gateway/v1/workspace-objects/${objectId}/content`,
    {
      accessToken,
      workspaceId,
    }
  )
}

export function updateWorkspaceObjectContent(
  accessToken: string,
  workspaceId: string,
  objectId: string,
  payload: {
    content: string
    mime_type?: string | null
    expected_version_id?: string | null
  }
) {
  return requestApiJson<{
    object: WorkspaceObject
    version: WorkspaceObjectVersion
  }>(`/gateway/v1/workspace-objects/${objectId}/content`, {
    method: "PATCH",
    accessToken,
    workspaceId,
    body: payload,
  })
}

export function listWorkspaceObjectVersions(
  accessToken: string,
  workspaceId: string,
  objectId: string,
  pagination?: { limit?: number; cursor?: string },
) {
  const params = new URLSearchParams()
  if (pagination) {
    params.set("limit", String(pagination.limit ?? 30))
    if (pagination.cursor) params.set("cursor", pagination.cursor)
  }
  return requestApiJson<{
    object: WorkspaceObject
    versions: WorkspaceObjectVersion[]
    next_cursor?: string | null
  }>(`/gateway/v1/workspace-objects/${encodeURIComponent(objectId)}/versions${pagination ? "?" + params : ""}`, {
    accessToken, workspaceId,
  })
}

export function getWorkspaceObjectVersionContent(
  accessToken: string,
  workspaceId: string,
  versionId: string,
  signal?: AbortSignal
) {
  return requestApiJson<WorkspaceObjectContentResponse>(
    `/gateway/v1/workspace-object-versions/${versionId}/content`,
    {
      accessToken,
      workspaceId,
      signal,
    }
  )
}

export function restoreWorkspaceObjectVersion(
  accessToken: string,
  workspaceId: string,
  objectId: string,
  payload: {
    version_id: string
    expected_version_id?: string | null
  }
) {
  return requestApiJson<{
    object: WorkspaceObject
    version: WorkspaceObjectVersion
  }>(`/gateway/v1/workspace-objects/${objectId}/restore-version`, {
    method: "POST",
    accessToken,
    workspaceId,
    body: payload,
  })
}

export function renameMoveWorkspaceObject(
  accessToken: string,
  workspaceId: string,
  objectId: string,
  payload: { name?: string; parent_id?: string | null }
) {
  return requestApiJson<{ object: WorkspaceObject }>(
    `/gateway/v1/workspace-objects/${objectId}`,
    {
      method: "PATCH",
      accessToken,
      workspaceId,
      body: payload,
    }
  )
}

export function deleteWorkspaceObject(
  accessToken: string,
  workspaceId: string,
  objectId: string
) {
  return requestApiJson<{ object: WorkspaceObject }>(
    `/gateway/v1/workspace-objects/${objectId}`,
    {
      method: "DELETE",
      accessToken,
      workspaceId,
    }
  )
}

export function getAutomation(accessToken: string, automationId: string) {
  return requestApiJson<{ automation: Automation }>(
    `/gateway/v1/automations/${encodeURIComponent(automationId)}`, { accessToken }
  )
}

export function listAutomations(accessToken: string) {
  return requestApiJson<{
    automations: Automation[]
    runs: AutomationRun[]
  }>("/gateway/v1/automations?recent_run_limit=1", { accessToken })
}

export function createAutomation(
  accessToken: string,
  payload: {
    runtime_config: AutomationRuntimeConfig
    conversation_id?: string
    fresh_conversation?: boolean
    name: string
    description?: string | null
    message: string
    trigger_kind?: string | null
    trigger_spec?: Record<string, unknown>
  }
) {
  return requestApiJson<{ automation: Automation }>("/gateway/v1/automations", {
    method: "POST",
    accessToken,
    body: payload,
  })
}

export function updateAutomation(
  accessToken: string,
  automationId: string,
  payload: {
    expected_revision?: number
    runtime_config?: AutomationRuntimeConfig
    conversation_id?: string
    fresh_conversation?: boolean
    name?: string
    description?: string | null
    message?: string
    trigger_kind?: string | null
    trigger_spec?: Record<string, unknown>
    status?: string
  }
) {
  return requestApiJson<{ automation: Automation }>(
    `/gateway/v1/automations/${encodeURIComponent(automationId)}`,
    {
      method: "PATCH",
      accessToken,
      body: payload,
    }
  )
}

export function deleteAutomation(accessToken: string, automationId: string) {
  return requestApiJson<{ automation: Automation }>(
    `/gateway/v1/automations/${encodeURIComponent(automationId)}`,
    {
      method: "DELETE",
      accessToken,
    }
  )
}

export type ConversationInputReceipt = {
  queued_in_timeline?: boolean
  admission?: ConversationAdmissionSummary | null
  input_request_id?: string
  conversation_id: string
  message_id: string
  canonical_seq?: number
  pending_id: number
  status: ConversationInputStatus
  automation_run_id?: string
  operation_id?: string
}

export function runAutomation(accessToken: string, automationId: string) {
  return requestApiJson<{
    automation_run: AutomationRun
    conversation_id: string
    input_receipt: ConversationInputReceipt
  }>(`/gateway/v1/automations/${encodeURIComponent(automationId)}/run`, {
    method: "POST",
    accessToken,
    body: {},
  })
}

export function listAutomationRuns(accessToken: string, automationId: string) {
  return requestApiJson<{ runs: AutomationRun[] }>(
    `/gateway/v1/automations/${encodeURIComponent(automationId)}/runs`,
    {
      accessToken,
    }
  )
}

export function tickDueAutomations(accessToken: string) {
  return requestApiJson<{
    triggered: Array<{
      automation_run: AutomationRun
      conversation_id: string
      input_receipt: ConversationInputReceipt
    }>
    failed: Array<{ automation_id: string; status: number }>
  }>("/gateway/v1/automations/tick", {
    method: "POST",
    accessToken,
  })
}

export type PermissionDefault = { permission_default_version: number; sandbox_environment_id?: string }
export type SandboxPermissionOverride = { sandbox_environment_id: string; full_access: boolean }

export function createConversation(
  accessToken: string,
  payload: { title: string; working_directory_id?: string; read_only?: boolean } & Partial<SandboxPermissionOverride & PermissionDefault>
) {
  return requestApiJson<Conversation>("/gateway/v1/conversations/create", {
    method: "POST",
    accessToken,
    body: payload,
  })
}

const pendingConversationRenames = new Map<string, Promise<Conversation>>()

export function renameConversation(accessToken: string, conversationId: string, title: string) {
  const previous = pendingConversationRenames.get(conversationId)
  const request = (previous ? previous.catch(() => undefined) : Promise.resolve()).then(() =>
    requestApiJson<Conversation>("/gateway/v1/conversations/rename", {
      method: "POST",
      accessToken,
      body: { conversation_id: conversationId, title },
    })
  )
  pendingConversationRenames.set(conversationId, request)
  return request.finally(() => {
    if (pendingConversationRenames.get(conversationId) === request) pendingConversationRenames.delete(conversationId)
  })
}

export function listConversations(
  accessToken: string,
  options?: { limit?: number; offset?: number; cursor?: string; observedIds?: string[] }
) {
  const params = new URLSearchParams()
  if (options?.limit != null) {
    params.set("limit", String(options.limit))
  }
  if (options?.offset != null) {
    params.set("offset", String(options.offset))
  }
  if (options?.cursor) params.set("cursor", options.cursor)
  if (options?.observedIds?.length) params.set("observed_ids", options.observedIds.join(","))

  const suffix = params.toString() ? `?${params.toString()}` : ""

  return requestApiJson<{ conversations: Conversation[]; working_directories?: ConversationWorkingDirectory[];
    has_more?: boolean; has_more_active?: boolean; next_cursor?: string | null; observed_conversations?: Conversation[] }>(
    `/gateway/v1/conversations/list${suffix}`,
    {
      accessToken,
    }
  )
}

export function getConversation(
  accessToken: string,
  conversationId: string,
  options?: { includeStatistics?: boolean; signal?: AbortSignal; cache?: RequestCache },
) {
  const params = new URLSearchParams({
    conversation_id: conversationId,
  })
  if (options?.includeStatistics) params.set("include_statistics", "true")

  return requestApiJson<Conversation>(
    `/gateway/v1/conversations/get?${params.toString()}`,
    {
      accessToken,
      cache: options?.cache,
      signal: options?.signal,
    }
  )
}

export function setConversationCapabilityExposure(
  accessToken: string,
  conversationId: string,
  selection: CapabilityExposureSelection
) {
  return requestApiJson<{
    selection: CapabilityExposureSelection
    effective: EffectiveCapabilityExposure
  }>("/gateway/v1/conversations/capability-exposure", {
    method: "POST",
    accessToken,
    body: { conversation_id: conversationId, selection },
  })
}

export function getCapabilityExposureDraft(accessToken: string) {
  return requestApiJson<CapabilityExposureDraft>(
    "/gateway/v1/conversations/capability-exposure/policy",
    { accessToken }
  )
}

export function listConversationCapabilityCatalog(
  accessToken: string,
  conversationId: string | null,
  sandboxEnvironmentId?: string | null,
  workspaceId?: string | null,
  modelProfileId?: string | null
) {
  const params = new URLSearchParams()
  if (modelProfileId) params.set("model_profile_id", modelProfileId)
  if (conversationId) {
    params.set("conversation_id", conversationId)
  }
  if (sandboxEnvironmentId) {
    params.set("sandbox_environment_id", sandboxEnvironmentId)
  }
  return requestApiJson<{ items: CapabilityCatalogEntry[]; skills?: CapabilityCatalogSkill[] }>(
    `/gateway/v1/conversations/capability-catalog?${params.toString()}`,
    { accessToken, workspaceId }
  )
}

export function getConversationMessages(
  accessToken: string,
  conversationId: string,
  options?: {
    view?: "turns"
    limit?: number
    before?: string | null
    expectedSessionId?: string
    signal?: AbortSignal
  }
) {
  const params = new URLSearchParams({
    conversation_id: conversationId,
  })
  if (options?.limit != null) {
    params.set("limit", String(options.limit))
  }
  if (options?.before) {
    params.set("before", options.before)
  }

  if (options?.view) params.set("view", options.view)
  const owns = captureAuthSession(accessToken, options?.expectedSessionId)
  const session = getCurrentAuthSessionId()
  const read = () => requestApiJson<ConversationMessagesResponse>(
    `/gateway/v1/conversations/messages?${params.toString()}`,
    {
      accessToken,
      expectedSessionId: options?.expectedSessionId,
      signal: options?.signal,
    }
  )
  return read().then(async page => {
    // Retry facts have their own keyset. They never advance transcript/SSE coverage.
    let cursor = page.model_retry_cursor
    const seen = new Set<string>()
    while (cursor) {
      if (!owns() || options?.signal?.aborted) throw new DOMException("View changed", "AbortError")
      if (seen.has(cursor)) throw new Error("Model retry cursor did not advance")
      seen.add(cursor)
      params.set("before", cursor)
      const more = await read()
      if (!owns() || options?.signal?.aborted) throw new DOMException("View changed", "AbortError")
      ;(page.model_retry_events ??= []).push(...(more.model_retry_events ?? []))
      cursor = more.model_retry_cursor
    }
    return page
  }).catch(error => {
    if (!options?.signal?.aborted && owns() && error instanceof ApiRequestError &&
        [401, 403, 404].includes(error.status ?? 0) && typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("ineffable:conversation-denied", { detail: { session, conversation: conversationId } }))
    }
    throw error
  })
}

function isResponseRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
}

function isResponseIdentity(value: unknown) {
  return typeof value === "string" && value.trim().length > 0
}

function isOptionalResponseText(value: unknown) {
  return value == null || typeof value === "string"
}

export async function listModelProfiles(accessToken: string) {
  const response = await requestApiJson<unknown>(
    "/gateway/v1/models/profiles",
    {
      accessToken,
    }
  )
  if (!isResponseRecord(response) || !Array.isArray(response.profiles) ||
    response.profiles.some(profile => !isResponseRecord(profile) ||
      !isResponseIdentity(profile.id) || !isOptionalResponseText(profile.display_name) ||
      (profile.reasoning != null && (!isResponseRecord(profile.reasoning) ||
        !Array.isArray(profile.reasoning.efforts) ||
        profile.reasoning.efforts.some(effort => !isResponseIdentity(effort)) ||
        (profile.reasoning.default_effort != null &&
          !profile.reasoning.efforts.includes(profile.reasoning.default_effort)))) ||
      (profile.service != null && (!isResponseRecord(profile.service) ||
        !isResponseIdentity(profile.service.id) || typeof profile.service.name !== "string" ||
        (profile.service.scope !== "personal" && profile.service.scope !== "platform"))))) {
    throw createApiError("Invalid model catalog response")
  }
  return response as { profiles: ModelProfile[] }
}

export type AdminModelProfile = {
  service?: ModelProfile["service"]
  id: string
  display_name: string
  endpoint_kind: string
  upstream_model_name: string
  upstream_base_url?: string | null
  upstream_api_key_ref?: string | null
  default_temperature?: number | null
  default_top_p?: number | null
  default_frequency_penalty?: number | null
  default_presence_penalty?: number | null
  default_max_tokens?: number | null
  context_window_tokens?: number | null
  max_output_tokens?: number | null
  supports_tool_calls: boolean
  supports_reasoning: boolean
  supports_json_schema: boolean
  supports_vision: boolean
  usage_multiplier: number
  enabled: boolean
  sort_order: number
  metadata_json: Record<string, unknown>
  archived_at?: string | null
}

export type AdminPlan = {
  id: string
  name: string
  display_name: string
  monthly_credit_limit?: number | null
  workspace_storage_limit_bytes?: number | null
  max_workspace_count?: number | null
  max_members_per_workspace?: number | null
  workspace_object_count_limit?: number | null
  max_file_size_bytes?: number | null
  max_active_cloud_sandboxes?: number | null
  agent_evolution_policy: AdminAgentEvolutionPolicy
  capability_exposure_policy: AdminCapabilityExposurePolicy
  enabled: boolean
  archived_at?: string | null
}

export type AdminCapabilityExposurePolicy = {
  allowed_modes: CapabilityExposureMode[]
  default_mode: CapabilityExposureMode
  allowed_families: string[]
  max_exposed_tools: number
  max_schema_bytes: number
  max_prefetched_tools: number
  max_dynamic_tools: number
  max_discovery_results: number
}

export type AdminAgentEvolutionPolicy = {
  allow_definition_recomposition: boolean
  allow_artifact_nodes: boolean
  allow_runtime_lab: boolean
  max_definitions: number
  max_candidates_per_evaluation: number
  max_generation_depth: number
  max_parallel_evaluations: number
  max_evaluation_tokens: number
  max_evaluation_cost_credits: number
  max_evaluation_wall_ms: number
  runtime_lab_ttl_seconds?: number | null
  max_runtime_labs?: number | null
  max_runtime_lab_components: number
  runtime_lab_allowed_component_kinds: string[]
  runtime_lab_revocation_grace_seconds: number
}

export type AdminPlanModelAccess = {
  plan_id: string
  model_profile_id: string
  visible: boolean
  usable: boolean
  input_multiplier: number
  output_multiplier: number
  reasoning_multiplier: number
  cached_input_multiplier: number
  max_tokens_per_request?: number | null
  max_requests_per_day?: number | null
}

export type AdminLlmSecret = {
  secret_ref: string
  status: string
  has_secret: boolean
  metadata_json: unknown
  rotated_at?: string | null
}

export type AdminLlmSecretReference = {
  secret_ref: string
  service_id: string | null
  service_name: string | null
  model_profile_id: string | null
  model_name: string | null
  model_enabled: boolean
}

export type AdminLlmSecretPayload = {
  secret_ref: string
  secret: string
  status: string
  metadata_json: unknown
}

export type AdminUser = AppUser & {
  created_at?: string
  updated_at?: string
  archived_at?: string | null
}

export type ListedAdminUser = AdminUser & {
  assigned_plan_id: string | null
}

export type AdminUserPlanAssignment = {
  id: string
  user_id: string
  plan_id: string
  status: string
  effective_from: string
  effective_until?: string | null
}

export type AdminUserMonthlyUsage = {
  user_id: string
  period_yyyymm: string
  prompt_tokens: number
  completion_tokens: number
  reasoning_tokens: number
  cached_input_tokens: number
  raw_total_tokens: number
  charged_credits: number
  updated_at: string
}

export type AdminPlanInsight = {
  plan_id: string
  assigned_users: number
  current_credits: number
  storage_bytes: number
  workspace_count: number
}

export type AdminModelMonthlyUsage = {
  model_profile_id: string
  period_yyyymm: string
  request_count: number
  prompt_tokens: number
  completion_tokens: number
  reasoning_tokens: number
  cached_input_tokens: number
  raw_total_tokens: number
  charged_credits: number
  updated_at: string
}

export type AdminUsageRange = "24h" | "7d" | "30d" | "6m" | "12m"

export type AdminUsageGranularity = "hour" | "day" | "month"

export type AdminModelUsageTimeseriesPoint = {
  model_profile_id: string
  bucket_start: string
  request_count: number
  failed_request_count: number
  raw_total_tokens: number
  charged_credits: number
  average_latency_ms?: number | null
}

export type AdminModelUsageTimeseries = {
  range: AdminUsageRange
  granularity: AdminUsageGranularity
  has_data: boolean
  points: AdminModelUsageTimeseriesPoint[]
}

export type AdminUserUsageTimeseriesPoint = {
  user_id: string
  bucket_start: string
  request_count: number
  raw_total_tokens: number
  charged_credits: number
}

export type AdminUserUsageTimeseries = {
  range: AdminUsageRange
  granularity: AdminUsageGranularity
  has_data: boolean
  points: AdminUserUsageTimeseriesPoint[]
}

export type AdminModelProfilePayload = Omit<
  AdminModelProfile,
  "id" | "service" | "archived_at" | "upstream_base_url"
> & { upstream_base_url: string }

export type AdminPlanPayload = Omit<AdminPlan, "id" | "archived_at">

export function listAdminModelProfiles(accessToken: string, expectedSessionId?: string) {
  return requestApiJson<{ profiles: AdminModelProfile[] }>(
    "/gateway/v1/admin/models",
    { accessToken, expectedSessionId },
  )
}

export function getAdminModelProfile(accessToken: string, modelId: string, expectedSessionId?: string) {
  return requestApiJson<{ profile: AdminModelProfile }>(
    `/gateway/v1/admin/models/${encodeURIComponent(modelId)}`,
    { accessToken, expectedSessionId },
  )
}

export function createAdminModelProfile(
  accessToken: string,
  payload: Pick<AdminModelProfilePayload, "upstream_model_name" | "upstream_base_url"> & Partial<AdminModelProfilePayload>,
  expectedSessionId?: string,
) {
  return requestApiJson<{ profile: AdminModelProfile }>(
    "/gateway/v1/admin/models",
    {
      method: "POST",
      accessToken,
      expectedSessionId,
      body: payload,
    },
  )
}

export function updateAdminModelProfile(
  accessToken: string,
  modelId: string,
  payload: AdminModelProfilePayload,
  expectedSessionId?: string,
) {
  return requestApiJson<{ profile: AdminModelProfile }>(
    `/gateway/v1/admin/models/${encodeURIComponent(modelId)}`,
    {
      method: "PUT",
      accessToken,
      expectedSessionId,
      body: payload,
    },
  )
}

export function deleteAdminModelProfile(accessToken: string, modelId: string, expectedSessionId?: string) {
  return requestApiJson<{ profile: AdminModelProfile }>(
    `/gateway/v1/admin/models/${encodeURIComponent(modelId)}`,
    {
      method: "DELETE",
      accessToken,
      expectedSessionId,
    },
  )
}

export function listAdminModelMonthlyUsage(accessToken: string, limit = 6) {
  return requestApiJson<{ usage: AdminModelMonthlyUsage[] }>(
    `/gateway/v1/admin/models/usage/monthly?limit=${encodeURIComponent(String(limit))}`,
    { accessToken },
  )
}

export function listAdminModelUsageTimeseries(
  accessToken: string,
  range: AdminUsageRange,
) {
  return requestApiJson<AdminModelUsageTimeseries>(
    `/gateway/v1/admin/models/usage/timeseries?range=${encodeURIComponent(range)}`,
    { accessToken },
  )
}

export function listAdminPlans(accessToken: string) {
  return requestApiJson<{ plans: AdminPlan[] }>("/gateway/v1/admin/plans", {
    accessToken,
  })
}

export function listAdminCapabilityFamilies(accessToken: string) {
  return requestApiJson<{ items: AdminCapabilityFamilyCatalogEntry[] }>(
    "/gateway/v1/admin/capability-families",
    { accessToken },
  )
}

export function listAdminPlanInsights(accessToken: string) {
  return requestApiJson<{ insights: AdminPlanInsight[] }>(
    "/gateway/v1/admin/plans/insights",
    { accessToken },
  )
}

export function listAdminLlmSecrets(accessToken: string, expectedSessionId?: string) {
  return requestApiJson<{ secrets: AdminLlmSecret[]; references: AdminLlmSecretReference[] }>(
    "/gateway/v1/admin/llm/secrets",
    { accessToken, expectedSessionId },
  )
}

export function upsertAdminLlmSecret(
  accessToken: string,
  payload: AdminLlmSecretPayload,
  expectedSessionId?: string,
) {
  return requestApiJson<{ secret: AdminLlmSecret }>(
    "/gateway/v1/admin/llm/secrets",
    {
      method: "PUT",
      accessToken,
      expectedSessionId,
      body: payload,
    },
  )
}

export function createAdminPlan(accessToken: string, payload: AdminPlanPayload,
  sessionId?: string,
) {
  return requestApiJson<{ plan: AdminPlan }>("/gateway/v1/admin/plans", {
    method: "POST",
    accessToken,
    expectedSessionId: sessionId,
    body: payload,
  })
}

export function updateAdminPlan(
  accessToken: string,
  planId: string,
  payload: AdminPlanPayload,
  sessionId?: string,
) {
  return requestApiJson<{ plan: AdminPlan }>(
    `/gateway/v1/admin/plans/${encodeURIComponent(planId)}`,
    {
      method: "PUT",
      accessToken,
      expectedSessionId: sessionId,
      body: payload,
    },
  )
}

export function deleteAdminPlan(accessToken: string, planId: string, sessionId?: string) {
  return requestApiJson<{ plan: AdminPlan }>(
    `/gateway/v1/admin/plans/${encodeURIComponent(planId)}`,
    {
      method: "DELETE",
      accessToken,
      expectedSessionId: sessionId,
    },
  )
}

export function listAdminPlanModelAccess(
  accessToken: string,
  planId: string,
  sessionId?: string,
) {
  return requestApiJson<{ access: AdminPlanModelAccess[] }>(
    `/gateway/v1/admin/plans/${encodeURIComponent(planId)}/models`,
    { accessToken, expectedSessionId: sessionId },
  )
}

export function listAdminPlatformModelAccess(accessToken: string, sessionId?: string) {
  return requestApiJson<{ access: AdminPlanModelAccess[] }>(
    "/gateway/v1/admin/plan-model-access",
    { accessToken, expectedSessionId: sessionId },
  )
}

export function setAdminPlanModelAvailability(
  accessToken: string,
  { plan_id, model_profile_id, visible, usable }: Pick<AdminPlanModelAccess, "plan_id" | "model_profile_id" | "visible" | "usable">,
  sessionId?: string,
) {
  return requestApiJson<{ access: AdminPlanModelAccess }>(
    "/gateway/v1/admin/plan-model-access",
    {
      method: "PATCH",
      accessToken,
      expectedSessionId: sessionId,
      body: { plan_id, model_profile_id, visible, usable },
    },
  )
}

export function listAdminUsers(accessToken: string, limit = 100, offset = 0) {
  const params = new URLSearchParams({
    limit: String(limit),
    offset: String(offset),
  })
  return requestApiJson<{ users: ListedAdminUser[] }>(
    `/gateway/v1/admin/users?${params.toString()}`,
    { accessToken },
  )
}

export function setAdminUserRole(
  accessToken: string,
  payload: { user_id: string; role: "user" | "admin" },
  sessionId?: string,
) {
  return requestApiJson<{ user: AdminUser }>("/gateway/v1/admin/users/role", {
    method: "PUT",
    accessToken,
    expectedSessionId: sessionId,
    body: payload,
  })
}

export function listAdminUserPlanAssignments(
  accessToken: string,
  userId: string,
) {
  return requestApiJson<{ assignments: AdminUserPlanAssignment[] }>(
    `/gateway/v1/admin/users/${encodeURIComponent(userId)}/plans`,
    { accessToken },
  )
}

export function assignAdminUserPlan(
  accessToken: string,
  payload: {
    user_id: string
    plan_id: string
    status?: string
    effective_until?: string | null
  },
  sessionId?: string,
) {
  return requestApiJson<{ assignment: AdminUserPlanAssignment }>(
    "/gateway/v1/admin/user-plan-assignments",
    {
      method: "POST",
      accessToken,
      expectedSessionId: sessionId,
      body: {
        status: "active",
        effective_until: null,
        ...payload,
      },
    },
  )
}

export function listAdminUserMonthlyUsage(
  accessToken: string,
  userId: string,
  limit = 12,
) {
  return requestApiJson<{ usage: AdminUserMonthlyUsage[] }>(
    `/gateway/v1/admin/users/${encodeURIComponent(userId)}/usage/monthly?limit=${encodeURIComponent(String(limit))}`,
    { accessToken },
  )
}

export function listAdminUserUsageTimeseries(
  accessToken: string,
  userId: string,
  range: AdminUsageRange,
) {
  return requestApiJson<AdminUserUsageTimeseries>(
    `/gateway/v1/admin/users/${encodeURIComponent(userId)}/usage/timeseries?range=${encodeURIComponent(range)}`,
    { accessToken },
  )
}

export function listAdminWorkspaceUsage(accessToken: string, limit = 100) {
  return requestApiJson<{ usage: AdminWorkspaceUsage[] }>(
    `/gateway/v1/admin/workspaces/usage?limit=${encodeURIComponent(String(limit))}`,
    { accessToken },
  )
}

export function getSandboxProjectEnvironmentSummary(
  accessToken: string | null,
  workspaceId: string | null,
  projectId: string
) {
  const params = new URLSearchParams()
  if (workspaceId) {
    params.set("workspace_id", workspaceId)
  }
  const suffix = params.toString() ? `?${params.toString()}` : ""

  return requestApiJson<SandboxProjectEnvironmentSummary>(
    `/gateway/v1/sandbox/projects/${encodeURIComponent(projectId)}/environment-summary${suffix}`,
    {
      accessToken,
      workspaceId,
    }
  )
}

export async function listSandboxWorkspaceEnvironments(
  accessToken: string | null,
  workspaceId: string | null
) {
  const params = new URLSearchParams()
  if (workspaceId) {
    params.set("workspace_id", workspaceId)
  }
  const suffix = params.toString() ? `?${params.toString()}` : ""

  const response = await requestApiJson<unknown>(
    `/gateway/v1/sandbox/environments${suffix}`,
    {
      accessToken,
      workspaceId,
    }
  )
  if (!isResponseRecord(response) || !Array.isArray(response.providers) ||
    !Array.isArray(response.environments) ||
    response.providers.some(provider => !isResponseRecord(provider) ||
      !isResponseIdentity(provider.provider_id) || typeof provider.status !== "string" ||
      !isOptionalResponseText(provider.display_name)) ||
    response.environments.some(environment => !isResponseRecord(environment) ||
      !isResponseIdentity(environment.environment_id) || !isResponseIdentity(environment.provider_id) ||
      typeof environment.status !== "string" || !isOptionalResponseText(environment.environment_type))) {
    throw createApiError("Invalid Sandbox catalog response")
  }
  return response as SandboxWorkspaceEnvironmentListResponse
}

export function upsertSandboxProjectPreference(
  accessToken: string | null,
  workspaceId: string | null,
  payload: {
    workspace_id?: string | null
    project_id: string
    preference_mode: SandboxPreferenceMode
    environment_id?: string | null
  }
) {
  return requestApiJson<SandboxProjectPreference>(
    "/gateway/v1/sandbox/projects/preferences",
    {
      method: "POST",
      accessToken,
      workspaceId,
      body: payload,
    }
  )
}

export function selectSandboxEnvironment(
  accessToken: string | null,
  workspaceId: string | null,
  payload: {
    workspace_id?: string | null
    project_id: string
    preference_mode?: SandboxPreferenceMode
    environment_id?: string | null
    capability_hint?: SandboxCapabilityHint
  }
) {
  return requestApiJson<SandboxEnvironmentSelection>(
    "/gateway/v1/sandbox/environments/select",
    {
      method: "POST",
      accessToken,
      workspaceId,
      body: payload,
    }
  )
}

export function listSandboxPathGrants(
  accessToken: string | null,
  workspaceId: string | null,
  environmentId: string
) {
  return requestApiJson<SandboxPathGrantListResponse>(
    `/gateway/v1/sandbox/environments/${encodeURIComponent(environmentId)}/path-grants`,
    {
      accessToken,
      workspaceId,
    }
  )
}

export function createSandboxFileExecutionRequest(
  accessToken: string | null,
  workspaceId: string | null,
  payload: {
    environment_id?: string
    project_id?: string
    operation: SandboxFileOperation
    idempotency_key?: string
    replay_semantics?: "no_replay"
    metadata_json?: Record<string, unknown>
  },
  signal?: AbortSignal,
) {
  return requestApiJson<SandboxExecutionRequestResponse>(
    "/gateway/v1/sandbox/execution-requests/file",
    {
      method: "POST",
      accessToken,
      workspaceId,
      signal,
      body: payload,
    }
  )
}

export function createSandboxCommandExecutionRequest(
  accessToken: string | null,
  workspaceId: string | null,
  payload: {
    environment_id?: string
    project_id?: string
    operation: SandboxCommandOperation
    metadata_json?: Record<string, unknown>
  }
) {
  return requestApiJson<SandboxExecutionRequestResponse>(
    "/gateway/v1/sandbox/execution-requests/command",
    {
      method: "POST",
      accessToken,
      workspaceId,
      body: payload,
    }
  )
}

export function getSandboxExecutionSession(
  accessToken: string | null,
  workspaceId: string | null,
  executionSessionId: string,
  signal?: AbortSignal,
) {
  return requestApiJson<SandboxExecutionSession>(
    `/gateway/v1/sandbox/execution-sessions/${encodeURIComponent(executionSessionId)}`,
    {
      accessToken,
      workspaceId,
      signal,
    }
  )
}

export function getSandboxExecutionTimeline(
  accessToken: string | null,
  workspaceId: string | null,
  executionSessionId: string
) {
  return requestApiJson<SandboxExecutionTimeline>(
    `/gateway/v1/sandbox/execution-sessions/${encodeURIComponent(executionSessionId)}/timeline`,
    {
      accessToken,
      workspaceId,
    }
  )
}

export function listSandboxSessionsForToolCall(
  accessToken: string | null,
  workspaceId: string | null,
  toolCallId: string
) {
  return requestApiJson<SandboxToolCallSessionsResponse>(
    `/gateway/v1/sandbox/tool-calls/${encodeURIComponent(toolCallId)}/execution-sessions`,
    {
      accessToken,
      workspaceId,
    }
  )
}

export function interruptSandboxExecutionSession(
  accessToken: string | null,
  workspaceId: string | null,
  payload: {
    execution_session_id: string
    reason?: string
  }
) {
  return requestApiJson<{
    execution_session_id: string
    status: SandboxExecutionSessionStatus
  }>("/gateway/v1/sandbox/execution-sessions/interrupt", {
    method: "POST",
    accessToken,
    workspaceId,
    body: payload,
  })
}

export function listPendingSandboxApprovals(
  accessToken: string | null,
  workspaceId: string | null
) {
  return requestApiJson<SandboxApprovalListResponse>(
    "/gateway/v1/sandbox/approvals/pending",
    {
      accessToken,
      workspaceId,
    }
  )
}

export function approveSandboxApproval(
  accessToken: string | null,
  workspaceId: string | null,
  payload: {
    approval_id: string
    reason?: string
  }
) {
  return requestApiJson<SandboxApproval>("/gateway/v1/sandbox/approvals/approve", {
    method: "POST",
    accessToken,
    workspaceId,
    body: payload,
  })
}

export function rejectSandboxApproval(
  accessToken: string | null,
  workspaceId: string | null,
  payload: {
    approval_id: string
    reason?: string
  }
) {
  return requestApiJson<SandboxApproval>("/gateway/v1/sandbox/approvals/reject", {
    method: "POST",
    accessToken,
    workspaceId,
    body: payload,
  })
}

export function resumeRunWithApproval(
  accessToken: string | null,
  workspaceId: string | null,
  payload: {
    run_id?: string | null
    session_key?: string | null
    need_id: string
    approved: boolean
    plan_feedback?: string
  }
) {
  return requestApiJson<ResumeRunResponse>("/gateway/v1/runs/resume", {
    method: "POST",
    accessToken,
    workspaceId,
    body: {
      run_id: payload.run_id,
      session_key: payload.session_key,
      idempotency_key: `approval:${payload.run_id ?? payload.session_key ?? "unknown"}:${payload.need_id}:${payload.approved}`,
      resolution: payload.plan_feedback !== undefined ? {
        kind: "plan_feedback", need_id: payload.need_id, feedback: payload.plan_feedback,
      } : {
        kind: "approval",
        need_id: payload.need_id,
        approved: payload.approved,
      },
    },
  })
}

export function resumeRunWithUserInput(
  accessToken: string | null,
  workspaceId: string | null,
  payload: {
    run_id?: string | null
    session_key?: string | null
    need_id: string
    input: string
  }
) {
  return requestApiJson<ResumeRunResponse>("/gateway/v1/runs/resume", {
    method: "POST",
    accessToken,
    workspaceId,
    body: {
      run_id: payload.run_id,
      session_key: payload.session_key,
      idempotency_key: `user_input:${payload.run_id ?? payload.session_key ?? "unknown"}:${payload.need_id}`,
      resolution: {
        kind: "user_input",
        need_id: payload.need_id,
        input: payload.input,
      },
    },
  })
}

export async function getConversationEvents(
  accessToken: string,
  conversationId: string,
  options?: {
    afterSeq?: number
    max?: number
  }
) {
  const params = new URLSearchParams({
    conversation_id: conversationId,
  })
  if (options?.afterSeq != null) {
    params.set("after_seq", String(options.afterSeq))
  }
  if (options?.max != null) {
    params.set("max", String(options.max))
  }

  const response = await requestApiJson<{
    events: unknown[]
    next_seq?: number | null
  }>(`/gateway/v1/conversations/events?${params.toString()}`, {
    accessToken,
  })

  return {
    events: response.events
      .map((event) => normalizeGatewayEnvelope(event))
      .filter((event): event is GatewayChatStreamEnvelope => event !== null),
    next_seq: response.next_seq ?? null,
  } satisfies ConversationEventsResponse
}

export async function subscribeConversationEvents(
  accessToken: string,
  conversationId: string,
  options: {
    runId?: string | null
    afterSeq?: number | null
    signal?: AbortSignal
    onOpen?: () => void
    onEnvelope: (envelope: GatewayChatStreamEnvelope) => void
  }
) {
  const params = new URLSearchParams({
    conversation_id: conversationId,
  })
  if (options.runId) {
    params.set("run_id", options.runId)
  }
  if (options.afterSeq != null) {
    params.set("after_seq", String(options.afterSeq))
  }

  const response = await requestApi(
    `/gateway/v1/conversations/subscribe?${params.toString()}`,
    {
      method: "GET",
      accessToken,
      headers: {
        Accept: "text/event-stream, application/json",
      },
      signal: options.signal,
    }
  )

  if (!response.ok) {
    throw withRecoverableFlag(createApiError(await parseApiError(response)), true)
  }

  const contentType = response.headers.get("content-type")?.toLowerCase() ?? ""
  try {
    if (contentType.includes("text/event-stream")) {
      options.onOpen?.()
      await parseSseStream(
        response,
        normalizeGatewayEnvelope,
        options.onEnvelope
      )
      return
    }

    const parsed = normalizeGatewayEnvelope(await response.json())
    if (parsed) {
      options.onEnvelope(parsed)
    }
  } catch (error) {
    const next =
      error instanceof Error ? error : new Error("Failed to read gateway stream")
    throw withRecoverableFlag(next, true)
  }
}

export async function streamConversationSend(
  accessToken: string,
  payload: {
    input_request_id?: string
    conversation_id: string
    images?: import("./images").ImageReference[]
    content: string
    stream?: boolean
    channel?: string
    input_mode?: string
    model_profile_id?: string
    sandbox?: {
      environment_id?: string
      required?: boolean
    }
    agent_iteration_requested?: boolean
    runtime_overrides?: {
      workspace: { mode: "selected"; value: string } | { mode: "disabled" }
      reasoning_effort?: string
    }
    capability_exposure?: CapabilityExposureSelection
  },
  options: {
    signal?: AbortSignal
    idempotencyKey?: string
    expectedSessionId?: string
    onEnvelope: (envelope: GatewayChatStreamEnvelope) => void
  }
) {
  const onEnvelope = (envelope: GatewayChatStreamEnvelope) => {
    let freshRunId: string | null = null
    if (envelope.type === "event" && envelope.event.event === "run.started") {
      const runId = envelope.event.metadata?.conversation_run_id ?? envelope.event.run_id
      if (typeof runId === "string" && runId.trim()) freshRunId = runId.trim()
    }
    if (freshRunId) noteFreshRun(freshRunId)
    try { options.onEnvelope(envelope) }
    finally { if (freshRunId) releaseFreshRun(freshRunId) }
  }
  const telemetryStarted = performance.now()
  trackTelemetry({ name: "chat_send_requested", properties: { mode: payload.input_mode === "guided" ? "guided" : "ordinary" } })
  const response = await requestApi("/gateway/v1/conversations/send", {
    method: "POST",
    accessToken,
    expectedSessionId: options.expectedSessionId,
    headers: {
      Accept: "text/event-stream, application/json",
      "Content-Type": "application/json",
      "Idempotency-Key":
        options.idempotencyKey ?? payload.input_request_id ?? createIdempotencyKey("conversation-send"),
    },
    body: JSON.stringify(payload),
    signal: options.signal,
  }).then(response => {
    trackTelemetry({ name: "chat_send_response", properties: { status: response.status, duration_ms: performance.now() - telemetryStarted } })
    return response
  }, error => {
    trackTelemetry({ name: "chat_send_response", properties: { status: 0, duration_ms: performance.now() - telemetryStarted } })
    throw error
  })

  if (!response.ok) {
    throw withRecoverableFlag(await parseApiRequestError(response), false)
  }

  const contentType = response.headers.get("content-type")?.toLowerCase() ?? ""
  try {
    if (contentType.includes("text/event-stream")) {
      await parseSseStream(
        response,
        normalizeGatewayEnvelope,
        onEnvelope
      )
      return
    }

    const parsed = normalizeGatewayEnvelope(await response.json())
    if (parsed) {
      onEnvelope(parsed)
    }
  } catch (error) {
    const next =
      error instanceof Error ? error : new Error("Failed to read gateway stream")
    throw withRecoverableFlag(next, true)
  }
}

export type AgentIterationMode =
  | "disabled"
  | "declarative_only"
  | "artifact_allowed"
  | "runtime_lab_allowed"

export type AgentEvolutionProjection = {
  conversation_id: string
  workspace_id?: string | null
  requested: boolean
  effective_mode: AgentIterationMode
  unavailable_reason?: string | null
  definition_usage: number
  policy: { max_definitions: number; allow_definition_recomposition?: boolean }
  definitions: Array<{
    archived: boolean
    metadata_version: number
    retained_for_history: boolean
    fingerprint: string
    parent_fingerprint?: string | null
    display_name?: string | null
    agent_profile_id: string
    composition_json: {
      capability_profile?: AgentCapabilityProfile
      [key: string]: unknown
    }
    evaluation_count: number
    latest_verdict?: string | null
    admitted_for_future_selection: boolean
    created_at: string
  }>
  evaluations: Array<{
    id: string
    baseline_fingerprint: string
    candidate_fingerprint: string
    fixture_version: string
    verdict: string
    created_at: string
  }>
  suggestions: Array<{
    id: string
    conversation_id: string
    run_id?: string | null
    trigger_kind: string
    evidence_json: Record<string, unknown>
    status: string
    created_at: string
    updated_at: string
  }>
  default_binding?: {
    id: string
    fingerprint?: string | null
    version: number
    updated_at: string
  } | null
  default_history: Array<{
    id: string
    version: number
    fingerprint?: string | null
    change_kind: string
    created_at: string
  }>
  effective_selection: {
    fingerprint?: string | null
    owner_user_id: string
    workspace_id?: string | null
    source: "conversation_trial" | "conversation_stable" | "default" | "system"
  }
  trial_binding?: {
    id: string
    conversation_id: string
    active_fingerprint?: string | null
    fallback_fingerprint?: string | null
    workspace_id?: string | null
    fallback_workspace_id?: string | null
    mode: "stable" | "trial"
    version: number
    updated_at: string
  } | null
  trial_history: Array<{
    id: string
    version: number
    active_fingerprint?: string | null
    fallback_fingerprint?: string | null
    active_workspace_id?: string | null
    fallback_workspace_id?: string | null
    mode: "stable" | "trial"
    change_kind: "start_trial" | "accept_trial" | "rollback_trial"
    created_at: string
  }>
  runtime_labs: Array<{
    id: string
    status: string
    expires_at: string
    estimated_cost_credits: number
    risk_event_count: number
  }>
  runtime_lab_components: Array<{
    id: string
    runtime_lab_id: string
    logical_name: string
    artifact_digest: string
    component_kind: string
    schema_version: string
    config_json: Record<string, unknown>
    state: string
  }>
  runtime_lab_quote: {
    available: boolean
    unavailable_reason?: string | null
    requires_confirmation: true
    ttl_seconds?: number | null
    max_live_labs?: number | null
    max_components: number
    allowed_component_kinds: string[]
    max_estimated_credits?: number | null
    monthly_credit_limit?: number | null
    charged_credits: number
    reserved_credits: number
    remaining_credit_capacity?: number | null
    active_cloud_sandboxes: number
    max_active_cloud_sandboxes?: number | null
  }
  actions: Array<{
    action: string
    target_id?: string | null
    enabled: boolean
    requires_confirmation: boolean
    unavailable_reason?: string | null
  }>
}

export type AgentEvolutionReviewQueueProjection = {
  evaluations: Array<{
    id: string
    owner_user_id: string
    workspace_id?: string | null
    conversation_id: string
    baseline_fingerprint: string
    candidate_fingerprint: string
    verdict: string
    evidence_json: Record<string, unknown>
    created_at: string
  }>
}

export function getAgentEvolutionReviewQueue(
  accessToken: string,
  workspaceId?: string
) {
  const query = new URLSearchParams()
  if (workspaceId) query.set("workspace_id", workspaceId)
  const suffix = query.size ? `?${query.toString()}` : ""
  return requestApiJson<AgentEvolutionReviewQueueProjection>(
    `/gateway/v1/plugins/agent-evolution/review-queue${suffix}`,
    { accessToken }
  )
}

export function getAgentEvolutionProjection(
  accessToken: string,
  conversationId: string,
  workspaceId?: string
) {
  const query = new URLSearchParams({ conversation_id: conversationId })
  if (workspaceId) query.set("workspace_id", workspaceId)
  return requestApiJson<AgentEvolutionProjection>(
    `/gateway/v1/plugins/agent-evolution?${query.toString()}`,
    { accessToken }
  )
}

export function setAgentIterationRequested(
  accessToken: string,
  payload: {
    conversation_id: string
    workspace_id?: string
    requested: boolean
  }
) {
  return requestApiJson<AgentEvolutionProjection>(
    "/gateway/v1/plugins/agent-evolution/iteration",
    {
      method: "POST",
      accessToken,
      body: payload,
    }
  )
}

export async function evaluateAgentDefinition(
  accessToken: string,
  payload: {
    conversation_id: string
    workspace_id?: string
    baseline_fingerprint: string
    candidate_fingerprint: string
    fixture_version: string
    assertion:
      | { kind: "assistant_contains"; value: string }
      | { kind: "assistant_exact"; value: string }
    fixture_content: string
    model_profile_id?: string
    trigger: Record<string, unknown> & { kind: string }
  },
  idempotencyKey = createIdempotencyKey("agent-evaluation")
) {
  const response = await requestApi(
    "/gateway/v1/plugins/agent-evolution/evaluate",
    {
      method: "POST",
      accessToken,
      headers: {
        "Content-Type": "application/json",
        "Idempotency-Key": idempotencyKey,
      },
      body: JSON.stringify(payload),
    }
  )
  if (!response.ok) {
    throw createApiError(await parseApiError(response), response.status)
  }
  return (await response.json()) as Record<string, unknown>
}

export function admitAgentDefinition(
  accessToken: string,
  evaluationId: string,
  conversationId: string
) {
  return requestApiJson<{ admitted: boolean }>(
    "/gateway/v1/plugins/agent-evolution/admit",
    {
      method: "POST",
      accessToken,
      body: { evaluation_id: evaluationId, conversation_id: conversationId },
    }
  )
}

export function updateAgentDefinitionDefault(
  accessToken: string,
  payload:
    | {
        action: "set"
        conversation_id: string
        workspace_id?: string
        fingerprint?: string | null
        expected_version: number
      }
    | {
        action: "rollback"
        conversation_id: string
        workspace_id?: string
        expected_version: number
      }
) {
  return requestApiJson<{
    id: string
    fingerprint?: string | null
    version: number
    updated_at: string
  }>("/gateway/v1/plugins/agent-evolution/default", {
    method: "POST",
    accessToken,
    body: payload,
  })
}

export function rebuildAgentDefinition(
  accessToken: string,
  body: { conversation_id: string; workspace_id?: string; source_fingerprint: string }
) {
  return requestApiJson<{ fingerprint: string; parent_fingerprint: string | null }>(
    "/gateway/v1/plugins/agent-evolution/rebuild",
    { method: "POST", accessToken, body }
  )
}

export function updateAgentDefinitionTrial(
  accessToken: string,
  payload:
    | {
        action: "start"
        conversation_id: string
        workspace_id?: string
        definition_fingerprint: string
        expected_version?: number
      }
    | {
        action: "accept" | "rollback"
        conversation_id: string
        workspace_id?: string
        expected_version: number
      }
) {
  return requestApiJson<NonNullable<AgentEvolutionProjection["trial_binding"]>>(
    "/gateway/v1/plugins/agent-evolution/trial",
    { method: "POST", accessToken, body: payload }
  )
}

export function runRuntimeLabCommand(
  accessToken: string,
  command: Record<string, unknown> & { action: string }
) {
  return requestApiJson<Record<string, unknown>>(
    "/gateway/v1/plugins/agent-evolution/runtime-labs",
    {
      method: "POST",
      accessToken,
      body: command,
    }
  )
}

export function stopConversationRun(
  accessToken: string,
  conversationId: string
) {
  return requestApiJson<{
    ok: boolean
    cancelled: boolean
    conversation_id: string
    run_id?: string | null
  }>("/gateway/v1/conversations/stop", {
    method: "POST",
    accessToken,
    body: {
      conversation_id: conversationId,
    },
  })
}

export function stopConversationTree(accessToken: string, conversationId: string, signal?: AbortSignal) {
  return requestApiJson<{ stopped_runs: number }>("/gateway/v1/conversations/stop-tree", {
    method: "POST",
    accessToken,
    signal,
    body: { conversation_id: conversationId },
  })
}

// ── Pending Inputs API ──

export type PendingInputItem = {
  hold_reason?: string | null
  queued_in_timeline?: boolean
  run_id: string | null
  id: number
  conversation_id: string
  message_id: string
  session_key: string
  content: string
  kind: string
  seq: number
  status: string
  created_at: string
}

export function getPendingInputs(
  accessToken: string,
  conversationId: string,
  messageIds: string[] = [],
  options?: { expectedSessionId?: string; signal?: AbortSignal }
) {
  if (messageIds.length > 128) throw new Error("At most 128 message IDs are allowed")
  const query = messageIds.length ? `?message_ids=${encodeURIComponent(messageIds.join(","))}` : ""
  return requestApiJson<{
    input_progress?: unknown[]
    pending_inputs: PendingInputItem[]
    admission?: ConversationAdmissionSummary | null
    blocked_by_run_status: string | null
    blocked_by_run_id: string | null
    blocked_by_error_code: string | null
    can_resume: boolean
    hold_reason: string | null
  }>(
    `/gateway/v1/conversations/${conversationId}/pending-inputs${query}`,
    {
      accessToken,
      ...options,
    }
  )
}

export function resumePendingInputs(
  accessToken: string,
  conversationId: string,
  generation: number,
  headId: number,
  retryUnknown = false
) {
  return requestApiJson<{ ok: boolean; released: number }>(
    `/gateway/v1/conversations/${conversationId}/pending-inputs/resume?generation=${generation}&head_id=${headId}&retry_unknown=${retryUnknown}`,
    {
      method: "POST",
      accessToken,
    }
  )
}

export function clearPendingInputs(
  accessToken: string,
  conversationId: string
) {
  return requestApiJson<{ ok: boolean; cancelled: number }>(
    `/gateway/v1/conversations/${conversationId}/pending-inputs/clear`,
    {
      method: "DELETE",
      accessToken,
    }
  )
}

export function promotePendingInput(
  accessToken: string,
  conversationId: string,
  pendingId: number
) {
  return requestApiJson<{ ok: boolean; pending_input: PendingInputItem }>(
    `/gateway/v1/conversations/${conversationId}/pending-inputs/${pendingId}/promote`,
    {
      method: "PATCH",
      accessToken,
    }
  )
}

export function deletePendingInput(
  accessToken: string,
  conversationId: string,
  pendingId: number
) {
  return requestApiJson<{ ok: boolean }>(
    `/gateway/v1/conversations/${conversationId}/pending-inputs/${pendingId}`,
    {
      method: "DELETE",
      accessToken,
    }
  )
}

export function manageAgentCandidate(accessToken: string, payload: {
  conversation_id: string; workspace_id?: string; fingerprint: string; expected_version: number;
} & ({ action: "metadata"; display_name: string | null; archived: boolean } | { action: "delete" })) {
  const { conversation_id, workspace_id, fingerprint, expected_version, ...operation } = payload
  return requestApiJson<{ updated: boolean }>("/gateway/v1/plugins/agent-evolution/candidate-metadata", { method: "POST", accessToken, body: { conversation_id, workspace_id, fingerprint, expected_version, operation } })
}
export function createAgentCandidate(accessToken: string, payload: {
  conversation_id: string; workspace_id?: string; parent_fingerprint?: string; display_name?: string; composition: unknown;
}) {
  return requestApiJson<{ fingerprint: string }>("/gateway/v1/plugins/agent-evolution/candidates", { method: "POST", accessToken, body: payload })
}

export type RunObservation = {
  seq: number
  execution_epoch: number
  request_id: string
  stage: "prepared" | "dispatch" | "settled"
  attempt: number
  created_at: string
  data: {
    turn?: number
    total_items?: number
    truncated?: boolean
    items?: { id: string; kind: string; scope: string; content_hash: string; bytes: number }[]
    wire_hash?: string
    wire_bytes?: number
    message_count?: number
    tools?: string[]
    total_tools?: number
    tool_schema_hashes?: string[]
    tool_exposure?: { name: string; source: string; bytes: number; content_hash: string }[]
    diff?: { available: boolean; added?: number; removed?: number; changed?: number; unchanged?: number }
    record?: {
      status: string
      model?: string
      latency_ms: number
      usage: { prompt_tokens: number; completion_tokens: number; total_tokens: number }
      usage_source: string
      error_code?: string
    }
  }
}
export type RunObservationPage = {
  workspace_rule?: { workspace_id: string; object_id: string; version_id: string } | null
  workspace_rule_status?: "selected" | "not_configured" | "storage_not_configured" | "workspace_mismatch" | "audience_blocked" | "delegated" | null
  conversation_id: string
  run_id: string
  execution_epoch: number
  status: string
  coverage: "partial" | "not_recorded" | "expired"
  definition_fingerprint: string | null
  started_at: string | null
  completed_at: string | null
  watermark?: number | null
  detail_watermark?: number | null
  count_scope?: "latest_execution_segment"
  model_attempt_count?: number | null
  tool_count?: number | null
  wall_time_ms?: number | null
  records: RunObservation[]
  next_cursor: string | null
}
// A revocation changes the scope even if the token and URL stay identical.
// Older in-flight responses must never transfer to a reopened inspector.
const defaultObservationScope = {}
const runObservationRequests = new WeakMap<object, Map<string, Promise<RunObservationPage>>>()
export function getRunObservations(accessToken: string, conversationId: string, runId: string, cursor?: string, summary = false, scope: object = defaultObservationScope) {
  const pending = runObservationRequests.get(scope) ?? new Map<string, Promise<RunObservationPage>>()
  runObservationRequests.set(scope, pending)
  const query = new URLSearchParams({ conversation_id: conversationId, run_id: runId, limit: "40" })
  if (summary) query.set("summary", "true")
  if (cursor) query.set("cursor", cursor)
  const key = JSON.stringify([accessToken, query.toString()])
  const existing = pending.get(key)
  if (existing) return existing
  const promise = requestApiJson<RunObservationPage>(`/gateway/v1/conversations/run-observations?${query}`, { accessToken })
    .finally(() => { if (pending.get(key) === promise) pending.delete(key) })
  pending.set(key, promise)
  return promise
}

export type RunObservationDetailItem = {
  id: string; kind: string; source: string; content_hash: string; bytes: number
  body: string; truncated: boolean; redacted: boolean; restricted?: boolean; comparable?: boolean; status?: string | null; duration_ms?: number | null
  context_update?: {
    after_message_count: number
    sections: { id: string; start: number; end: number }[]
    removed_ids: string[]
    truncated: boolean
  }
}
export type RunObservationDetail = {
  request_id: string; execution_epoch: number; section: string; attempt: number
  coverage: "partial" | "not_recorded" | "expired"; items: RunObservationDetailItem[]
  total_items?: number; truncated?: boolean; partial?: boolean
  first_content_ms?: number | null; duration_ms?: number | null
  next_item_offset: number | null
  previous?: {request_id: string; truncated: boolean; comparison_incomplete?: boolean; items: RunObservationDetailItem[]} | null
}
export type RunObservationDetailQuery = {
  request_id: string; execution_epoch: number; section: string; attempt: number; item_offset: number
}
const observationDetailRequests = new Map<string, Promise<RunObservationDetail>>()
export function getRunObservationDetail(accessToken: string, conversationId: string, runId: string, selection: RunObservationDetailQuery, signal?: AbortSignal) {
  const query = new URLSearchParams({ conversation_id: conversationId, run_id: runId, ...Object.fromEntries(Object.entries(selection).map(([key,value]) => [key,String(value)])) })
  const path = `/gateway/v1/conversations/run-observations?${query}`
  if (signal) return requestApiJson<RunObservationDetail>(path, { accessToken, signal, cache: "no-store" })
  const key = JSON.stringify([accessToken,query.toString()])
  const existing = observationDetailRequests.get(key)
  if (existing) return existing
  const promise = requestApiJson<RunObservationDetail>(path, { accessToken, cache: "no-store" })
    .finally(() => { if (observationDetailRequests.get(key)===promise) observationDetailRequests.delete(key) })
  observationDetailRequests.set(key,promise)
  return promise
}
const observationAccessRequests = new Map<string, Promise<{conversation_id: string; allowed: boolean}>>()
export function getRunObservationAccess(accessToken: string, conversationId: string) {
  const key=JSON.stringify([accessToken,conversationId])
  const existing=observationAccessRequests.get(key)
  if (existing) return existing
  const query=new URLSearchParams({conversation_id:conversationId})
  const promise=requestApiJson<{conversation_id: string; allowed: boolean}>(`/gateway/v1/conversations/run-observations/access?${query}`,{accessToken,cache:"no-store"})
    .then(access => {
      if (access?.conversation_id !== conversationId || typeof access.allowed !== "boolean") {
        throw new Error("observation_access_scope_mismatch")
      }
      return access
    })
    .finally(()=>{if(observationAccessRequests.get(key)===promise) observationAccessRequests.delete(key)})
  observationAccessRequests.set(key,promise)
  return promise
}

export type WorkspaceRuleSelection = { workspace_id: string; object_id: string }

export type ConversationPreferences = {
  timezone: string
  version: number
  defaults_json: Partial<AutomationRuntimeConfig> & { new_conversation_permission?: "standard" | "read_only" | "full"; workspace_rule?: WorkspaceRuleSelection | null; workspace_notes_path?: string | null }
}
export function prepareDefaultWorkspaceRule(accessToken: string) {
  return requestApiJson<{ object: WorkspaceObject }>("/gateway/v1/conversations/preferences/default-rule", { accessToken, method: "POST" })
}
export function getConversationPreferences(accessToken: string, expectedSessionId?: string) {
  return requestApiJson<ConversationPreferences>("/gateway/v1/conversations/preferences", { expectedSessionId, accessToken })
}
export function saveConversationPreferences(accessToken: string, body: ConversationPreferences, expectedSessionId?: string) {
  return requestApiJson<ConversationPreferences>("/gateway/v1/conversations/preferences", { expectedSessionId, accessToken, method: "PUT", body })
}
