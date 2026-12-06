import { getAutomation, type Automation, type AutomationRun } from "@/lib/api/api-client"
import { captureAuthSession } from "@/lib/api/auth-session-runtime"
import { normalizeAppError } from "@/lib/app/api-errors"
import { getApiResourceEntry } from "@/lib/app/api-resource-cache"

type Overview = { automations: Automation[]; runs: Record<string, AutomationRun[]> }
export const automationEntry = (session: string | null, id: string) => getApiResourceEntry(JSON.stringify(["automation", session, id]))
const overviewEntry = (session: string | null) => getApiResourceEntry(JSON.stringify(["automations", session]))

export async function readAutomation(token: string, session: string | null, id: string) {
  const entry = automationEntry(session, id)
  const revision = entry.revision
  const ownsSession = captureAuthSession(token)
  try {
    const { automation } = await getAutomation(token, id)
    const known = entry.getSnapshot().data as Automation | undefined
    return known && known.revision > automation.revision ? known : automation
  } catch (error) {
    const status = normalizeAppError(error).status
    if (ownsSession() && entry.revision === revision && [401, 403, 404].includes(status ?? 0))
      removeRule(session, id, error)
    throw error
  }
}

export function reconcileAutomationList(session: string | null, rows: Automation[]) {
  const known = overviewEntry(session).getSnapshot().data as Overview | undefined
  if (!known) return rows
  const byId = new Map(known.automations.map(row => [row.id, row]))
  return rows.map(row => {
    const last = byId.get(row.id)
    return last && last.revision > row.revision ? last : row
  })
}

export function applyRule(session: string | null, saved: Automation, revisionAtDispatch?: number) {
  const detail = automationEntry(session, saved.id)
  const list = overviewEntry(session)
  const snapshot = detail.getSnapshot()
  const denied = snapshot.error && [401, 403, 404].includes(normalizeAppError(snapshot.error).status ?? 0)
  const lostBaseline = revisionAtDispatch !== undefined && detail.revision !== revisionAtDispatch && !snapshot.data
  if (!denied && !lostBaseline) {
    const known = snapshot.data as Automation | undefined
    if (!known || known.revision <= saved.revision) {
      // A concurrent GET can still report a newer rule or deny access. A temporary
      // read failure leaves the successful write visible.
      if (detail.inFlight) detail.publish({ data: saved, error: undefined })
      else {
        detail.setData(saved)
        detail.invalidate()
      }
    }
    const overview = list.getSnapshot().data as Overview | undefined
    if (overview) {
      const row = overview.automations.find(rule => rule.id === saved.id)
      let rows
      if (row && row.revision <= saved.revision) rows = overview.automations.map(rule => rule.id === saved.id ? saved : rule)
      else if (!row && revisionAtDispatch === undefined) rows = [saved, ...overview.automations]
      if (rows) {
        const next = { ...overview, automations: rows }
        if (list.inFlight) list.publish({ data: next })
        else list.setData(next)
      }
    }
  }
  const pendingRead = list.inFlight
  if (pendingRead) void pendingRead.then(() => { if (!list.inFlight) list.invalidate() })
  else list.invalidate()
}

function removeFromOverview(session: string | null, id: string, upTo?: number) {
  const list = overviewEntry(session)
  const overview = list.getSnapshot().data as Overview | undefined
  const row = overview?.automations.find(rule => rule.id === id)
  if (overview && (upTo === undefined || (row && row.revision <= upTo))) {
    const runs = { ...overview.runs }
    delete runs[id]
    list.setData({ automations: overview.automations.filter(rule => rule.id !== id), runs })
  }
  list.invalidate()
}

export function removeRule(session: string | null, id: string, error: unknown) {
  const detail = automationEntry(session, id)
  detail.clear()
  detail.publish({ state: "error", error })
  removeFromOverview(session, id)
}

export function refreshConflictedRule(session: string | null, baseline: Automation) {
  const detail = automationEntry(session, baseline.id)
  const known = detail.getSnapshot().data as Automation | undefined
  if (known && known.revision <= baseline.revision) detail.clear()
  detail.invalidate()
  removeFromOverview(session, baseline.id, baseline.revision)
}
