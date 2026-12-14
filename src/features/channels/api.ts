import { isSocket, supportsAdapter } from "./adapters"
import { requestApiJson, toApiUrl } from "@/lib/api/base-client"
import type { AutomationRuntimeConfig } from "@/lib/api/api-client"
import type { SandboxAvailability } from "@/lib/app/sandbox-environments"

export type NotificationSource = "automation" | "task" | "subagent"

export type OwnerChat = {
  status: "pending" | "held" | "suspended" | "no_reply" | "awaiting_human" | "failed" | "model_authentication_failed" | "delivery_failed" | "reply_too_long" | "delivered" | "input_rejected" | "sandbox_unavailable"
  received_at: string
  current: boolean
}
export type ChannelConnection = {
  last_chat?: OwnerChat | null
  sandbox_availability?: SandboxAvailability | null
  id: string
  protocol: string
  package_revision: string | null
  credential_version: number
  adapter_active: boolean
  adapter_profile: "qqbot" | "lark" | "onebot_v11" | null
  owner_external_id: string | null
  webhook_verified_at: string | null
  last_received_at: string | null
  display_name: string
  account_id: string
  enabled: boolean
  connected: boolean
  transport_mode: "webhook" | "stream" | "reverse_ws"
  stream_error: string | null
  allowed_private_ids: string[]
  allowed_group_ids: string[]
  notification_sources: NotificationSource[]
  qq_stream_replies?: boolean
  runtime_config_json: Partial<AutomationRuntimeConfig> | null
}
export type ConnectionDraft = {
  client_secret?: string
  encrypt_key?: string
  verification_token?: string
  display_name: string
  account_id: string
  allowed_private_ids: string[]
  allowed_group_ids: string[]
  notification_sources: NotificationSource[]
  qq_stream_replies?: boolean
  enabled: boolean
  runtime_config: AutomationRuntimeConfig
}
export type IssuedConnection = { connection: ChannelConnection; token: string }
export type ConnectionDetails = {
  last_failure?: OwnerChat | null
  sandbox_availability?: SandboxAvailability | null
  last_delivered_at: string | null
  last_chat?: OwnerChat | null
  contacts: { chat_type: string; external_chat_id: string }[]
  chats: { chat_type: string; external_chat_id: string; conversation_id: string }[]
  deliveries: {
    status: string
    count: number
    error_category: string | null
    retryable: boolean
    recovery_action: string | null
  }[]
}
const root = "/gateway/v1/channel-connections"
export function listConnections(accessToken: string, expectedSessionId: string) {
  return requestApiJson<ChannelConnection[]>(root, { accessToken, expectedSessionId })
    .then(rows => rows.filter(row => row.package_revision && supportsAdapter(row.protocol, row.adapter_profile ?? undefined)))
}
export function connectionDetails(accessToken: string, expectedSessionId: string, id: string) {
  return requestApiJson<ConnectionDetails>(`${root}/${encodeURIComponent(id)}`, { accessToken, expectedSessionId })
}
export function createConnection(accessToken: string, expectedSessionId: string, draft: ConnectionDraft, protocol: string, revision: string, stream = false) {
  // New bots have no verified owner. Opt-in is only available on edit.
  const { enabled, notification_sources, qq_stream_replies, ...body } = draft
  void enabled
  void notification_sources
  void qq_stream_replies
  return requestApiJson<IssuedConnection>(stream ? root + "/stream" : root, { accessToken, expectedSessionId, method: "POST", body: { ...body, protocol, package_revision: revision } })
}
type ConnectionVersion = Pick<ChannelConnection, "id" | "credential_version" | "package_revision">
function versionFields(original: ConnectionVersion) {
  return { package_revision: original.package_revision, expected_credential_version: original.credential_version }
}
export function updateConnection(
  accessToken: string, expectedSessionId: string,
  original: ConnectionVersion, draft: ConnectionDraft,
) {
  const { account_id: _, ...body } = draft
  void _
  return requestApiJson<ChannelConnection>(`${root}/${encodeURIComponent(original.id)}`, {
    accessToken, expectedSessionId, method: "PATCH",
    body: { ...body, ...versionFields(original) },
  })
}
export function rotateConnection(accessToken: string, expectedSessionId: string, original: ConnectionVersion) {
  return requestApiJson<IssuedConnection>(`${root}/${encodeURIComponent(original.id)}/rotate-token`, {
    accessToken, expectedSessionId, method: "POST", body: versionFields(original),
  })
}
export function deleteConnection(accessToken: string, expectedSessionId: string, id: string) {
  return requestApiJson(`${root}/${encodeURIComponent(id)}`, { accessToken, expectedSessionId, method: "DELETE" })
}
export type OwnerBinding = { code: string; expires_in_seconds: number }
export function bindOwner(accessToken: string, expectedSessionId: string, id: string, revision: string, enableAtVersion?: number) {
  return requestApiJson<OwnerBinding>(`${root}/${encodeURIComponent(id)}/binding`, {
    accessToken, expectedSessionId, method: "POST", body: { package_revision: revision, enable_at_version: enableAtVersion },
  })
}
export function unbindOwner(accessToken: string, expectedSessionId: string, id: string) {
  return requestApiJson(`${root}/${encodeURIComponent(id)}/binding`, { accessToken, expectedSessionId, method: "DELETE" })
}
export function connectionUrl(connection: ChannelConnection) {
  const socket = isSocket(connection)
  const path = socket ? "onebot/ws" : "webhook"
  const url = new URL(toApiUrl(`${root}/${encodeURIComponent(connection.id)}/${path}`), window.location.origin)
  if (socket) url.protocol = url.protocol === "https:" ? "wss:" : "ws:"
  return url.toString()
}


export type ProvisionNotice = {
  id: string
  url: string
  code: string | null
  interval_seconds: number
  expires_in_seconds: number
}
type ProvisionState = { status: "pending" | "expired" | "denied" | "failed"; interval_seconds?: number; redeeming?: boolean }
  | { status: "created"; connection: ChannelConnection }

export type ChannelSession = { accessToken: string; expectedSessionId: string }

export function startProvision(session: ChannelSession, protocol: string, package_revision: string,
  display_name: string, runtime_config: AutomationRuntimeConfig) {
  return requestApiJson<ProvisionNotice>(root + "/provision", {
    ...session, method: "POST", cache: "no-store", signal: AbortSignal.timeout(30000),
    body: { protocol, package_revision, display_name, runtime_config, enable_for_owner: true },
  })
}
export function pollProvision(session: ChannelSession, id: string, signal: AbortSignal) {
  return requestApiJson<ProvisionState>(root + "/provision/" + encodeURIComponent(id), {
    ...session, method: "POST", cache: "no-store", signal,
  })
}
export function cancelProvision(session: ChannelSession, id: string) {
  return requestApiJson<{ cancelled: boolean }>(root + "/provision/" + encodeURIComponent(id), {
    ...session, method: "DELETE", cache: "no-store", signal: AbortSignal.timeout(10000),
  })
}

export type ReadinessIssue = { code: string; items: string[]; url: string | null }
export function checkConnection(session: ChannelSession, connection: ConnectionVersion, signal: AbortSignal) {
  return requestApiJson<{ issues: ReadinessIssue[] }>(root + "/" + encodeURIComponent(connection.id) + "/check", {
    ...session, method: "POST", cache: "no-store", signal, body: versionFields(connection),
  })
}
