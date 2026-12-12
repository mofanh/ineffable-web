import { requestApiJson, toApiUrl } from "@/lib/api/base-client"
import type { AutomationRuntimeConfig } from "@/lib/api/api-client"

export type ChannelConnection = {
  id: string
  protocol: string
  package_revision: string | null
  credential_version: number
  adapter_active: boolean
  adapter_profile: 'qqbot' | 'lark' | null
  owner_external_id: string | null
  webhook_verified_at: string | null
  last_received_at: string | null
  display_name: string
  account_id: string
  enabled: boolean
  connected: boolean
  allowed_private_ids: string[]
  allowed_group_ids: string[]
  runtime_config_json: AutomationRuntimeConfig
}
export type ConnectionDraft = {
  client_secret?: string
  encrypt_key?: string
  verification_token?: string
  package_revision?: string

  display_name: string
  account_id: string
  allowed_private_ids: string[]
  allowed_group_ids: string[]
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
}
export function connectionDetails(accessToken: string, expectedSessionId: string, id: string) {
  return requestApiJson<ConnectionDetails>(`${root}/${encodeURIComponent(id)}`, { accessToken, expectedSessionId })
}
export function createConnection(accessToken: string, expectedSessionId: string, draft: ConnectionDraft, protocol: string) {
  const { enabled: _, ...body } = draft
  void _
  return requestApiJson<IssuedConnection>(root, { accessToken, expectedSessionId, method: "POST", body: { ...body, protocol } })
}
export function updateConnection(
  accessToken: string, expectedSessionId: string,
  original: Pick<ChannelConnection, "id" | "credential_version" | "package_revision">, draft: ConnectionDraft,
) {
  const { account_id: _, ...body } = draft
  void _
  return requestApiJson<ChannelConnection>(`${root}/${encodeURIComponent(original.id)}`, {
    accessToken, expectedSessionId, method: "PATCH",
    body: { ...body, package_revision: original.package_revision ?? undefined, expected_credential_version: original.credential_version },
  })
}
export function rotateConnection(accessToken: string, expectedSessionId: string, id: string) {
  return requestApiJson<IssuedConnection>(`${root}/${encodeURIComponent(id)}/rotate-token`, { accessToken, expectedSessionId, method: "POST" })
}
export function deleteConnection(accessToken: string, expectedSessionId: string, id: string) {
  return requestApiJson(`${root}/${encodeURIComponent(id)}`, { accessToken, expectedSessionId, method: "DELETE" })
}
export type OwnerBinding = { code: string; expires_in_seconds: number }
export function bindOwner(accessToken: string, expectedSessionId: string, id: string, revision?: string) {
  return requestApiJson<OwnerBinding>(`${root}/${encodeURIComponent(id)}/binding`, {
    accessToken, expectedSessionId, method: "POST", body: { package_revision: revision },
  })
}
export function unbindOwner(accessToken: string, expectedSessionId: string, id: string) {
  return requestApiJson(`${root}/${encodeURIComponent(id)}/binding`, { accessToken, expectedSessionId, method: "DELETE" })
}
export function webhookUrl({ id, protocol }: ChannelConnection) {
  const url = new URL(toApiUrl(`${root}/${encodeURIComponent(id)}/${protocol === "qqbot" ? "qqbot/" : ""}webhook`), window.location.origin)
  return url.toString()
}
