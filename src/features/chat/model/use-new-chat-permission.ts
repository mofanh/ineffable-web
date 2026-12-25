import type { PermissionDefault, SandboxPermissionOverride } from "@/lib/api/api-client"
import { useConversationPreferences } from "@/lib/app/conversation-preferences"
import { useConversationToolPermissions } from "@/lib/app/conversation-tool-permissions"
import { useActivePageRefresh } from "@/lib/app/page-activity"
import { useSandboxPermissions } from "@/lib/app/sandbox-tool-permissions"

// An account default previews the choice for this draft. Only the Gateway can
// resolve its version into the initial conversation permissions at creation.
export function useNewChatPermission(token: string, session: string | null, draft: boolean, environment: string,
  reserved: string | null, options: { readOnly?: boolean; sandboxPermission?: SandboxPermissionOverride; followMachine?: boolean }) {
  const manual = options.sandboxPermission?.sandbox_environment_id === environment ? options.sandboxPermission : undefined
  const follow = draft && !reserved && !options.readOnly && !manual && !options.followMachine
  const preferences = useConversationPreferences(token, session, draft)
  useActivePageRefresh(async () => { await preferences.reload() }, { enabled: draft && !!session })
  const mode = follow ? preferences.data?.defaults_json.new_conversation_permission : undefined
  const needsOwner = !!environment && (mode === "full" || mode === "standard")
  const machines = useSandboxPermissions(token, session, needsOwner || (!!reserved && !!environment))
  const owner = needsOwner && machines.data?.some(row => row.environment_id === environment)
  const readOnly = draft && (options.readOnly === true || mode === "read_only")
  const preview = owner ? { sandbox_environment_id: environment, full_access: mode === "full" } : manual
  const error = follow ? preferences.error ?? (needsOwner ? machines.error : null) : null
  const loading = follow && (!preferences.data || (needsOwner && !machines.data))
  const version = preferences.data?.version
  const permissionDefault: PermissionDefault | undefined = follow && version !== undefined
    ? { permission_default_version: version, ...(owner ? { sandbox_environment_id: environment } : {}) }
    : undefined
  const existing = useConversationToolPermissions(token, session, reserved)
  const stored = existing.data
  // The conversation already exists even when its first message failed.
  // Further edits to account defaults must not change this retry's preview.
  const persisted = stored?.sandbox_environment_id === environment && stored.full_access !== null
    ? { sandbox_environment_id: environment, full_access: stored.full_access } : undefined
  return {
    readOnly: reserved ? stored?.read_only === true : readOnly,
    preview: reserved ? persisted : preview,
    error: reserved ? existing.error : error,
    loading: reserved ? !stored : loading,
    blocked: reserved ? !stored || !!existing.error : loading || !!error,
    retry: reserved ? existing.reload : needsOwner && machines.error ? machines.reload : preferences.reload,
    async verifyRetry(id: string) {
      if (!reserved || id !== reserved) return false
      const [latest, targets] = await Promise.all([existing.reload(), environment ? machines.reload() : []])
      if (!latest || !targets || !stored || existing.error || (environment && machines.error)) return false
      if (latest.revision !== stored.revision) return false
      if (!environment || latest.read_only) return true
      const before = machines.data?.find(row => row.environment_id === environment)
      const after = targets.find(row => row.environment_id === environment)
      return !!machines.data && before?.revision === after?.revision
    },
    create: permissionDefault ? { permissionDefault } : { readOnly, sandboxPermission: manual },
    reload: preferences.reload,
  }
}
