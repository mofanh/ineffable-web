import { useCallback } from "react"
import { getConversationPreferences } from "@/lib/api/api-client"
import { i18n } from "@/lib/i18n/i18n"
import { useApiResource } from "./use-api-resource"

export function conversationPreferenceKey(session: string | null) {
  return ["conversation-preferences", session]
}

export function useConversationPreferences(token: string, session: string | null, enabled = true) {
  return useApiResource({
    enabled: !!token && !!session && enabled,
    cacheKey: conversationPreferenceKey(session),
    staleTime: 0,
    load: useCallback(async () => {
      const value = await getConversationPreferences(token, session ?? undefined)
      const mode = value?.defaults_json?.new_conversation_permission
      if (!value?.defaults_json || !Number.isSafeInteger(value.version) || value.version < 0 ||
        (mode !== undefined && (!["read_only", "standard", "full"].includes(mode) || value.version === 0))) {
        throw new Error(i18n.t("toolPermissions.unconfirmed"))
      }
      return value
    }, [token, session]),
  })
}
