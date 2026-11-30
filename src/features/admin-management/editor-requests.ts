import { listAdminPlanModelAccess } from "@/lib/api/api-client"
import type { AppError } from "@/lib/app/api-errors"

type PlanAccessRead = {
  sessionId: string | null
  planId: string
  promise: ReturnType<typeof listAdminPlanModelAccess>
}

const accessReads = new Map<string, PlanAccessRead>()

// Share only concurrent reads, never reuse an editable snapshot as a cache.
export function readPlanAccess(token: string, sessionId: string | null, planId: string) {
  const key = JSON.stringify([sessionId, planId, token])
  const active = accessReads.get(key)
  if (active) return active.promise
  const isCurrent = () => accessReads.get(key)?.promise === promise
  const promise: PlanAccessRead["promise"] = listAdminPlanModelAccess(token, planId, sessionId ?? undefined).then(
    result => isCurrent() ? result : readPlanAccess(token, sessionId, planId),
    error => {
      if (isCurrent()) throw error
      return readPlanAccess(token, sessionId, planId)
    },
  )
  accessReads.set(key, { sessionId, planId, promise })
  const release = () => { if (isCurrent()) accessReads.delete(key) }
  void promise.then(release, release)
  return promise
}

export function invalidatePlanAccessReads(sessionId: string | null, planId?: string) {
  for (const [key, read] of accessReads) {
    if (read.sessionId === sessionId && (planId === undefined || read.planId === planId)) {
      accessReads.delete(key)
    }
  }
}

export function isWriteOutcomeUnknown(error: AppError) {
  return !error.status || error.status === 408 || error.status < 400 || error.status >= 500
}
