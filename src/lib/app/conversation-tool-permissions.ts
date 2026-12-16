import { useCallback } from "react"
import { requestApiJson } from "@/lib/api/base-client"
import { i18n } from "@/lib/i18n/i18n"
import { useActivePageRefresh } from "./page-activity"
import { useApiResource } from "./use-api-resource"

export type ConversationPermissions = {
  revision: number
  read_only: boolean
  sandbox_environment_id: string | null
  full_access: boolean | null
}

export function checkedConversationPermissions(value: ConversationPermissions) {
  const followsDefault = value?.sandbox_environment_id === null && value.full_access === null
  const specific = typeof value?.sandbox_environment_id === "string" && !!value.sandbox_environment_id &&
    typeof value.full_access === "boolean" && !value.read_only
  if ((!followsDefault && !specific) || typeof value.read_only !== "boolean" ||
      !Number.isSafeInteger(value.revision) || value.revision < 0) {
    throw new Error(i18n.t("toolPermissions.unconfirmed"))
  }
  return value
}

export function useConversationToolPermissions(
  accessToken: string | null, currentSessionId: string | null, conversation: string | null,
) {
  const path = `/gateway/v1/conversations/${encodeURIComponent(conversation ?? "")}/tool-permissions`
  const cacheKey = ["conversation-tool-permissions", currentSessionId, conversation]
  const permissions = useApiResource({
    enabled: !!accessToken && !!conversation,
    cacheKey,
    staleTime: 0,
    load: useCallback(async () => checkedConversationPermissions(await requestApiJson<ConversationPermissions>(path, {
      accessToken, expectedSessionId: currentSessionId ?? undefined,
    })), [path, accessToken, currentSessionId]),
  })
  useActivePageRefresh(async () => { await permissions.reload() }, { enabled: !!accessToken && !!conversation })
  return { ...permissions, path, cacheKey }
}
