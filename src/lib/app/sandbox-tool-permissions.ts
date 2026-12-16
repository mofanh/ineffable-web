import { useCallback } from "react"
import { requestApiJson } from "@/lib/api/base-client"
import { confirm } from "@/lib/app/confirm"
import { useActivePageRefresh } from "@/lib/app/page-activity"
import { useApiResource } from "@/lib/app/use-api-resource"
import { i18n } from "@/lib/i18n/i18n"

export type SandboxPermission = {
  environment_id: string
  full_access: boolean
  revision: number
}

const path = "/gateway/v1/sandbox/tool-permissions"

export function sandboxPermissionKey(session: string | null) {
  return ["sandbox-tool-permissions", session]
}

function valid(permission: SandboxPermission) {
  return typeof permission?.environment_id === "string" && !!permission.environment_id &&
    typeof permission.full_access === "boolean" && Number.isSafeInteger(permission.revision) && permission.revision >= 0
}

// Only these environments support a personal approval preference. A machine
// visible in the execution catalog can belong to a different person.
export function useSandboxPermissions(token: string, session: string | null, enabled: boolean) {
  const permissions = useApiResource({
    enabled: enabled && !!session,
    cacheKey: sandboxPermissionKey(session),
    staleTime: 0,
    load: useCallback(async () => {
      const result = await requestApiJson<{ environments: SandboxPermission[] }>(path, {
        accessToken: token, expectedSessionId: session ?? undefined,
      })
      if (!Array.isArray(result?.environments) || !result.environments.every(valid)) {
        throw new Error(i18n.t("toolPermissions.unconfirmed"))
      }
      return result.environments
    }, [token, session]),
  })
  useActivePageRefresh(async () => { await permissions.reload() }, { enabled: enabled && !!session })
  return permissions
}

export async function saveSandboxPermission(token: string, session: string, request: SandboxPermission) {
  const result = await requestApiJson<SandboxPermission>(path, {
    method: "PUT", accessToken: token, expectedSessionId: session, body: request,
  })
  if (!valid(result) || result.environment_id !== request.environment_id ||
    result.full_access !== request.full_access || result.revision <= request.revision) {
    throw new Error(i18n.t("toolPermissions.unconfirmed"))
  }
  return result
}

export function confirmFullAccess(machine: string, scope: "default" | "conversation") {
  return confirm({
    title: i18n.t("toolPermissions.confirmTitle"),
    description: i18n.t(scope === "default" ? "toolPermissions.confirmDefault" : "toolPermissions.confirmConversation", { machine }),
    confirmLabel: i18n.t("toolPermissions.enable"),
    variant: "destructive",
  })
}
