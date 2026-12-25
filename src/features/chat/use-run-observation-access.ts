import * as React from "react"
import { getRunObservationAccess } from "@/features/chat/api/chat-api"
import { useApiResource } from "@/lib/app/use-api-resource"

/** Viewing observations never requires the full evolution management projection. */
export function useRunObservationAccess(accessToken: string | null | undefined, conversationId: string | null | undefined) {
  const identity = JSON.stringify([accessToken,conversationId])
  const load = React.useCallback(async () => ({identity, value: await getRunObservationAccess(accessToken!,conversationId!)}),[accessToken,conversationId,identity])
  const resource=useApiResource({enabled:Boolean(accessToken && conversationId),load})
  const current = resource.data?.identity === identity && resource.data.value.conversation_id === conversationId
  const failed = resource.error && ![401, 403, 404].includes(resource.error.status ?? 0)
  const status = failed ? "unavailable"
    : resource.error ? "forbidden"
    : !current ? "loading"
    : resource.data?.value.allowed ? "allowed" : "forbidden"
  return { status, retry: resource.reload } as const
}
