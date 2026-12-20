import { isWorkspaceResourceId } from "@/lib/workspace-file-reference"
import type { ApprovalEntry, ChatEntry } from "../gateway-chat-types"
import { deliveryOperation, objectValue } from "./chat-parsing"

function text(value: unknown): value is string {
  return typeof value === "string" && !!value.trim()
}

function permissions(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(text)
}

function confirmation(value: unknown, account: string | undefined) {
  const data = objectValue(value)
  if (!account || data?.kind !== "personal_plugin_install") return null
  const { id, source_id, name, description, version, digest, source_digest, revision, publisher, dependencies,
    permissions: requested, previous_version, previous_permissions } = data
  const source = objectValue(data.source)
  const tests = objectValue(data.author_tests)
  const passed = tests?.passed, total = tests?.total
  const authorTests = typeof passed === "number" && typeof total === "number" && Number.isInteger(passed) &&
    Number.isInteger(total) && passed >= 0 && passed <= total && total > 0 && total <= 65535 ? { passed, total } : null
  if (data.author_tests != null && !authorTests) return null
  if (!text(id) || !text(source_id) || !text(name) || typeof description !== "string" || !text(version) ||
      !text(publisher) || !publisher.startsWith("personal.") || !permissions(dependencies) ||
      !text(digest) || !/^[0-9a-f]{64}$/.test(digest) || !text(source_digest) || !/^[0-9a-f]{64}$/.test(source_digest) ||
      !(revision === null || text(revision)) ||
      !(previous_version === null || text(previous_version)) || !permissions(requested) || !permissions(previous_permissions) ||
      !source || !isWorkspaceResourceId(source.workspace_id) || !isWorkspaceResourceId(source.object_id) ||
      !isWorkspaceResourceId(source.version_id)) return null
  return { account, id, sourceId: source_id, name, description, version, digest, sourceDigest: source_digest,
    publisher, dependencies, authorTests, revision, permissions: requested, previousVersion: previous_version, previousPermissions: previous_permissions,
    source: { workspaceId: source.workspace_id, objectId: source.object_id, versionId: source.version_id } }
}

export type PersonalPluginInstall = NonNullable<ReturnType<typeof confirmation>>

// Project only the selected run's live need, never a historical tool, arguments or model output.
// A malformed or bundled delivery can be rejected, but cannot fall back to generic consent.
export function projectPluginApproval(entries: ChatEntry[], pending: ApprovalEntry | null, raw: unknown, account?: string): ChatEntry[] {
  if (!pending?.runId || pending.pluginInstall !== null) return entries
  const need = objectValue(raw)
  const operations = objectValue(need?.payload)?.operations
  if (need?.kind !== "approval" || need.need_id !== pending.needId || !Array.isArray(operations)) return entries
  const delivery = deliveryOperation(operations)
  if (!delivery) return entries
  const pluginInstall = operations.length === 1 ? confirmation(delivery.confirmation, account) : null
  return entries.map(entry => entry.role === "approval" && entry.runId === pending.runId && entry.needId === pending.needId
    ? { ...entry, ...pending, status: entry.status, error: entry.error, pluginInstall } : entry)
}
