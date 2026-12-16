import type { PermissionDefault, SandboxPermissionOverride } from "@/lib/api/api-client"
import { useConversationPreferences } from "@/lib/app/conversation-preferences"
import { useActivePageRefresh } from "@/lib/app/page-activity"
import { useSandboxPermissions } from "@/lib/app/sandbox-tool-permissions"

// An account default previews the choice for this draft. Only the Gateway can
// resolve its version into the initial conversation permissions at creation.
export function useNewChatPermission(token: string, session: string | null, draft: boolean, environment: string,
  options: { readOnly?: boolean; sandboxPermission?: SandboxPermissionOverride; followMachine?: boolean }) {
  const manual = options.sandboxPermission?.sandbox_environment_id === environment ? options.sandboxPermission : undefined
  const follow = draft && !options.readOnly && !manual && !options.followMachine
  const preferences = useConversationPreferences(token, session, draft)
  useActivePageRefresh(async () => { await preferences.reload() }, { enabled: draft && !!session })
  const mode = follow ? preferences.data?.defaults_json.new_conversation_permission : undefined
  const needsOwner = !!environment && (mode === "full" || mode === "standard")
  const machines = useSandboxPermissions(token, session, needsOwner)
  const owner = needsOwner && machines.data?.some(row => row.environment_id === environment)
  const readOnly = draft && (options.readOnly === true || mode === "read_only")
  const preview = owner ? { sandbox_environment_id: environment, full_access: mode === "full" } : manual
  const error = follow ? preferences.error ?? (needsOwner ? machines.error : null) : null
  const loading = follow && (!preferences.data || (needsOwner && !machines.data))
  const version = preferences.data?.version
  const permissionDefault: PermissionDefault | undefined = version && (mode === "read_only" || owner)
    ? { permission_default_version: version, ...(owner ? { sandbox_environment_id: environment } : {}) }
    : undefined
  return {
    readOnly, preview, error, loading, blocked: loading || !!error,
    create: permissionDefault ? { permissionDefault } : { readOnly, sandboxPermission: manual },
    reload: preferences.reload,
  }
}
