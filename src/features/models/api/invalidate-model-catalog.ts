import { invalidatePlanAccessReads } from "@/features/admin-management/editor-requests"
import { getSessionAccessToken } from "@/lib/api/auth-session-runtime"
import { invalidateApiResourceCache } from "@/lib/app/use-api-resource"

export function invalidateModelCatalog(sessionId: string | null, fallbackToken: string) {
  const token = getSessionAccessToken(sessionId) ?? fallbackToken
  invalidateApiResourceCache(["chat-model-profiles", sessionId, token])
  invalidateApiResourceCache(["model-center-profiles", sessionId])
  invalidateApiResourceCache(["automation-runtime-choices", token, true])
  invalidateApiResourceCache(["automation-runtime-choices", token, false])
}

export function invalidatePlanModelAccess(sessionId: string | null, token: string, planId: string) {
  invalidatePlanAccessReads(sessionId, planId)
  invalidateApiResourceCache(["platform-model-settings", sessionId])
  invalidateModelCatalog(sessionId, token)
}
