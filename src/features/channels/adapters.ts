import type { ChannelConnection } from "./api"

export const imPackage = "ineffable.im"
export const feishuPackage = "ineffable.feishu"
export const qqPackage = "ineffable.qq"
export const onebotPackage = "ineffable.onebot"

export const botPlatforms = [qqPackage, feishuPackage, onebotPackage]
export function isBotPackage(id: string) {
  return id === imPackage || botPlatforms.includes(id)
}

export function isTransportId(id: string) {
  return id === "qqbot" || id === "onebot_v11"
}

export type ChannelAdapter = {
  revision: string
  name: string
  transport: string
  platformSetup?: boolean
  fields: ("encrypt_key" | "verification_token")[]
}

export function supportsAdapter(id: string, transport: string | undefined): transport is string {
  if (isTransportId(id) || !transport) return false
  if (id === feishuPackage) return transport === "lark"
  if (id === qqPackage) return transport === "qqbot"
  if (id === onebotPackage || transport === "onebot_v11") return id === onebotPackage && transport === "onebot_v11"
  return true
}

export function matchesAdapter(row: ChannelConnection, adapter?: Pick<ChannelAdapter, "revision" | "transport">) {
  return Boolean(adapter && row.adapter_active && row.package_revision && row.package_revision === adapter.revision &&
    row.adapter_profile === adapter.transport && supportsAdapter(row.protocol, adapter.transport))
}

export function isSocket(row: ChannelConnection) {
  return row.adapter_profile === "onebot_v11"
}

// Auto-start is an explicit, versioned request for an empty grant set.
// Never replace custom access or enable a managed connection on refresh.
export function canStartOnBinding(row: ChannelConnection) {
  return botPlatforms.includes(row.protocol) && !row.enabled && !row.owner_external_id &&
    !row.allowed_private_ids.length && !row.allowed_group_ids.length && !!row.runtime_config_json?.model_profile_id &&
    (!isWebhook(row) || !!row.webhook_verified_at)
}

export function canBindOwner(row: ChannelConnection) {
  if (canStartOnBinding(row)) return true
  return !row.owner_external_id && (!isSocket(row) || (row.enabled && row.allowed_private_ids.length > 0))
}


export function isStream(row: ChannelConnection) {
  return row.transport_mode === "stream"
}

export function isWebhook(row: ChannelConnection) {
  return !isStream(row) && !isSocket(row)
}

// Only the server-verified official publisher can use hosted platform endpoints.
export function supportsScan(id: string, publisher: string) {
  return publisher === "ineffable-im-local" && (id === qqPackage || id === feishuPackage)
}

export function botPath(id = "") {
  return id ? "/channels?adapter=" + encodeURIComponent(id) : "/channels"
}
