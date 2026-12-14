import { isSocket, supportsAdapter } from "./adapters"
import { requestApiJson, toApiUrl } from "@/lib/api/base-client"
import type { AutomationRuntimeConfig } from "@/lib/api/api-client"

export type NotificationSource = "automation" | "task" | "subagent"

export type ChannelConnection = {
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
  allowed_private_ids: string[]
  allowed_group_ids: string[]
  notification_sources: NotificationSource[]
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
  enabled: boolean
  runtime_config: AutomationRuntimeConfig
}
export type IssuedConnection = { connection: ChannelConnection; token: string }
export type ConnectionDetails = {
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
export function createConnection(accessToken: string, expectedSessionId: string, draft: ConnectionDraft, protocol: string, revision: string) {
  // New bots have no verified owner. Opt-in is only available on edit.
  const { enabled, notification_sources, ...body } = draft
  void enabled
  void notification_sources
  return requestApiJson<IssuedConnection>(root, { accessToken, expectedSessionId, method: "POST", body: { ...body, protocol, package_revision: revision } })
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
export function bindOwner(accessToken: string, expectedSessionId: string, id: string, revision: string) {
  return requestApiJson<OwnerBinding>(`${root}/${encodeURIComponent(id)}/binding`, {
    accessToken, expectedSessionId, method: "POST", body: { package_revision: revision },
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
