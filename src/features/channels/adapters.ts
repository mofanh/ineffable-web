import type { ChannelConnection } from "./api"

export const qqPackage = "ineffable.qq"
export const onebotPackage = "ineffable.onebot"

// Only for explaining migration and including pending rows in the appropriate
// package's overview. Never substitute these IDs in a write or a callback URL.
export function migrationTarget(protocol: string) {
  if (protocol === "qqbot") return qqPackage
  if (protocol === "onebot_v11") return onebotPackage
}

export type ChannelAdapter = {
  revision: string
  name: string
  transport: string
  fields: ("encrypt_key" | "verification_token")[]
}

export function supportsAdapter(id: string, transport: string | undefined): transport is string {
  if (migrationTarget(id) || !transport) return false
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

export function canBindOwner(row: ChannelConnection) {
  return !row.owner_external_id && (!isSocket(row) || (row.enabled && row.allowed_private_ids.length > 0))
}
